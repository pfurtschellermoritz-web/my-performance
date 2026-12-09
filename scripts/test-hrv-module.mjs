/**
 * Automatisierte Unit- und Service-Tests fuer das My Performance HRV-Modul (Phase 2).
 *
 * Prueft:
 * 1.  Tageswert speichern und laden
 * 2.  Einzelmessungen speichern und laden
 * 3.  Mehrere Messungen an einem Tag (chronologische Sortierung)
 * 4.  Medianberechnung (ungerade & gerade Anzahl)
 * 5.  Tageswert hat Vorrang vor Einzelmessungen (Originalmessungen bleiben erhalten)
 * 6.  Baseline mit weniger als 14 Messtagen ("Baseline wird aufgebaut")
 * 7.  Baseline ab 14 gueltigen Messtagen (robuster 30-Tage-Median)
 * 8.  Ausschluss des aktuellen Tages aus der Vergleichs-Baseline
 * 9.  7-/30-/90-Tage-Verlaeufe (fehlende Tage niemals als 0)
 * 10. Bearbeiten und Loeschen (Tageswert & Einzelmessung)
 * 11. Fehlende Daten & KI-Laufcoach-Vorbereitung
 * 12. Ungueltige Eingaben & Duplikat-Konflikte
 * 13. Benutzertrennung und Datenzugriff (User A vs. User B)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadTsModule(relPath, customStubs = {}) {
  const fullPath = path.resolve(projectRoot, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
    reportDiagnostics: true,
  });

  if (transpiled.diagnostics && transpiled.diagnostics.length > 0) {
    throw new Error(`TS diagnostics in ${relPath}: ${JSON.stringify(transpiled.diagnostics)}`);
  }

  const mod = { exports: {} };
  const stubRequire = (id) => {
    if (id in customStubs) return customStubs[id];
    return {};
  };
  new Function('exports', 'require', 'module', transpiled.outputText)(
    mod.exports,
    stubRequire,
    mod
  );
  return mod.exports;
}

// --- In-Memory Supabase Stub mit strikter Benutzertrennung (RLS-Simulation) ---
let activeUserId = 'user-a';
let nextId = 1;
const db = {
  hrv_daily_entries: [],
  hrv_measurements: [],
};

function resetDb() {
  db.hrv_daily_entries = [];
  db.hrv_measurements = [];
  nextId = 1;
}

function createQueryBuilder(table) {
  const state = {
    action: 'select',
    filters: [],
    orders: [],
    payload: null,
    onConflict: null,
    wantSingle: false,
  };

  const execute = async () => {
    const rows = db[table];
    if (!rows) {
      return { data: null, error: { code: 'PGRST205', message: `table ${table} missing` } };
    }

    const applyFilters = (list) =>
      list.filter((row) => {
        // RLS-Enforcement: nur Zeilen des aktuellen Nutzers
        if (row.user_id !== activeUserId) return false;
        return state.filters.every((f) => {
          if (f.op === 'eq') return row[f.col] === f.val;
          if (f.op === 'gte') return String(row[f.col]) >= String(f.val);
          return true;
        });
      });

    if (state.action === 'select') {
      const matched = applyFilters(rows).slice();
      for (let i = state.orders.length - 1; i >= 0; i -= 1) {
        const { col, ascending } = state.orders[i];
        matched.sort((a, b) => {
          const cmp = String(a[col]).localeCompare(String(b[col]));
          return ascending ? cmp : -cmp;
        });
      }
      return { data: state.wantSingle ? (matched[0] ?? null) : matched, error: null };
    }

    if (state.action === 'upsert') {
      const item = state.payload;
      if (item.user_id !== activeUserId) {
        return { data: null, error: { code: '42501', message: 'RLS violation' } };
      }
      const existingIdx = rows.findIndex(
        (r) => r.user_id === item.user_id && r.metric_date === item.metric_date
      );
      const nowIso = new Date().toISOString();
      if (existingIdx >= 0) {
        const updated = { ...rows[existingIdx], ...item, updated_at: nowIso };
        rows[existingIdx] = updated;
        return { data: updated, error: null };
      }
      const inserted = {
        id: `id-${nextId++}`,
        created_at: nowIso,
        updated_at: nowIso,
        ...item,
      };
      rows.push(inserted);
      return { data: inserted, error: null };
    }

    if (state.action === 'insert') {
      const items = Array.isArray(state.payload) ? state.payload : [state.payload];
      const nowIso = new Date().toISOString();
      const inserted = [];
      for (const item of items) {
        if (item.user_id !== activeUserId) {
          return { data: null, error: { code: '42501', message: 'RLS violation' } };
        }
        if (table === 'hrv_measurements') {
          const dup = rows.find(
            (r) =>
              r.user_id === item.user_id &&
              r.metric_date === item.metric_date &&
              r.measured_time === item.measured_time
          );
          if (dup) {
            return { data: null, error: { code: '23505', message: 'duplicate key value' } };
          }
        }
        const row = {
          id: `id-${nextId++}`,
          created_at: nowIso,
          updated_at: nowIso,
          ...item,
        };
        rows.push(row);
        inserted.push(row);
      }
      return { data: state.wantSingle ? inserted[0] : inserted, error: null };
    }

    if (state.action === 'update') {
      const matched = applyFilters(rows);
      if (matched.length === 0) {
        return { data: null, error: { code: '42501', message: 'not found or unauthorized' } };
      }
      const target = matched[0];
      if (table === 'hrv_measurements') {
        const dup = rows.find(
          (r) =>
            r.id !== target.id &&
            r.user_id === activeUserId &&
            r.metric_date === state.payload.metric_date &&
            r.measured_time === state.payload.measured_time
        );
        if (dup) {
          return { data: null, error: { code: '23505', message: 'duplicate key value' } };
        }
      }
      Object.assign(target, state.payload, { updated_at: new Date().toISOString() });
      return { data: state.wantSingle ? target : [target], error: null };
    }

    if (state.action === 'delete') {
      const matchedIds = new Set(applyFilters(rows).map((r) => r.id));
      db[table] = rows.filter((r) => !matchedIds.has(r.id));
      return { data: null, error: null };
    }

    return { data: null, error: null };
  };

  const builder = {
    select() {
      return builder;
    },
    upsert(payload, opts) {
      state.action = 'upsert';
      state.payload = payload;
      state.onConflict = opts?.onConflict ?? null;
      return builder;
    },
    insert(payload) {
      state.action = 'insert';
      state.payload = payload;
      return builder;
    },
    update(payload) {
      state.action = 'update';
      state.payload = payload;
      return builder;
    },
    delete() {
      state.action = 'delete';
      return builder;
    },
    eq(col, val) {
      state.filters.push({ op: 'eq', col, val });
      return builder;
    },
    gte(col, val) {
      state.filters.push({ op: 'gte', col, val });
      return builder;
    },
    order(col, opts) {
      state.orders.push({ col, ascending: opts?.ascending !== false });
      return builder;
    },
    single() {
      state.wantSingle = true;
      return execute();
    },
    then(resolve, reject) {
      return execute().then(resolve, reject);
    },
  };

  return builder;
}

const supabaseStub = {
  auth: {
    getUser: async () => ({ data: { user: { id: activeUserId } }, error: null }),
  },
  from: (table) => createQueryBuilder(table),
};

const hrvAnalytics = loadTsModule('src/services/hrv-analytics.ts');
const hrvService = loadTsModule('src/services/hrv.ts', {
  '@/lib/supabase': { supabase: supabaseStub },
  '@/services/hrv-analytics': hrvAnalytics,
  '@/services/strava': { getTodayIsoVienna: () => '2026-12-01' },
});

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1. Tageswert speichern und laden', async () => {
  resetDb();
  activeUserId = 'user-a';

  const saved = await hrvService.saveHrvDailyEntry({
    metricDate: '2026-12-01',
    rmssdMs: '64,5',
    source: 'Zepp/Amazfit',
  });
  assert.equal(saved.rmssd_ms, 64.5);
  assert.equal(saved.source, 'Zepp/Amazfit');
  assert.equal(saved.entry_mode, 'manual_daily');

  const loaded = await hrvService.fetchHrvDataset(120);
  assert.equal(loaded.dailyEntries.length, 1);
  assert.equal(loaded.dailyEntries[0].rmssd_ms, 64.5);
});

test('2 & 3. Einzelmessungen speichern, laden und chronologisch sortieren', async () => {
  resetDb();
  activeUserId = 'user-a';

  await hrvService.saveHrvMeasurements([
    { metricDate: '2026-12-01', measuredTime: '21:15', rmssdMs: 58, source: 'Zepp/Amazfit' },
    { metricDate: '2026-12-01', measuredTime: '06:45', rmssdMs: 70, source: 'Zepp/Amazfit' },
    { metricDate: '2026-12-01', measuredTime: '13:30', rmssdMs: 62, source: 'Zepp/Amazfit' },
  ]);

  const loaded = await hrvService.fetchHrvDataset(120);
  const resolved = hrvAnalytics.resolveDailyHrvRecords(loaded);
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].measurements.length, 3);
  assert.deepEqual(
    resolved[0].measurements.map((m) => m.measured_time),
    ['06:45', '13:30', '21:15']
  );
  // Median von [58, 62, 70] = 62
  assert.equal(resolved[0].representativeMs, 62);
  assert.equal(resolved[0].representativeKind, 'measurements_median');
});

test('4. Medianberechnung (ungerade und gerade Anzahl)', () => {
  assert.equal(hrvAnalytics.calculateMedian([50, 70, 60]), 60);
  assert.equal(hrvAnalytics.calculateMedian([50, 60, 70, 80]), 65);
  assert.equal(hrvAnalytics.calculateMedian([42, 42, 120]), 42); // robust gegen Ausreisser
  assert.equal(hrvAnalytics.calculateMedian([]), null);
});

test('5. Tageswert hat Vorrang vor Einzelmessungen (Originalmessungen bleiben erhalten)', async () => {
  resetDb();
  activeUserId = 'user-a';

  await hrvService.saveHrvMeasurements([
    { metricDate: '2026-12-01', measuredTime: '07:00', rmssdMs: 54 },
    { metricDate: '2026-12-01', measuredTime: '19:00', rmssdMs: 60 },
  ]);
  await hrvService.saveHrvDailyEntry({
    metricDate: '2026-12-01',
    rmssdMs: 72,
    source: 'Zepp/Amazfit',
  });

  const loaded = await hrvService.fetchHrvDataset(120);
  const resolved = hrvAnalytics.resolveDailyHrvRecords(loaded);
  assert.equal(resolved[0].representativeMs, 72);
  assert.equal(resolved[0].representativeKind, 'daily_entry_with_measurements');
  assert.equal(resolved[0].measurements.length, 2);
  assert.equal(resolved[0].measurementsMedianMs, 57);
});

test('6. Baseline mit weniger als 14 Messtagen -> "Baseline wird aufgebaut"', () => {
  const dailyEntries = [];
  for (let i = 1; i <= 13; i += 1) {
    dailyEntries.push({
      id: `d-${i}`,
      user_id: 'user-a',
      metric_date: hrvAnalytics.shiftIsoDate('2026-12-01', -i),
      rmssd_ms: 55 + i,
      source: 'Zepp/Amazfit',
      entry_mode: 'manual_daily',
      created_at: '',
      updated_at: '',
    });
  }

  const resolved = hrvAnalytics.resolveDailyHrvRecords({ dailyEntries, measurements: [] });
  const baseline = hrvAnalytics.calculatePersonalHrvBaseline(resolved, '2026-12-01', 64);

  assert.equal(baseline.status, 'building');
  assert.equal(baseline.baselineMs, null);
  assert.equal(baseline.daysCollected, 13);
  assert.equal(baseline.daysRequired, 14);
  assert.match(baseline.statusLabel, /Baseline wird aufgebaut/);
});

test('7 & 8. Baseline ab 14 Messtagen (30T-Median) & Ausschluss des aktuellen Tages', () => {
  const dailyEntries = [];
  // 14 historische Tage vor 2026-12-01 mit Werten 60 ms
  for (let i = 1; i <= 14; i += 1) {
    dailyEntries.push({
      id: `hist-${i}`,
      user_id: 'user-a',
      metric_date: hrvAnalytics.shiftIsoDate('2026-12-01', -i),
      rmssd_ms: 60,
      source: 'Zepp/Amazfit',
      entry_mode: 'manual_daily',
      created_at: '',
      updated_at: '',
    });
  }
  // Aktueller Tag 2026-12-01 hat einen Extremwert von 120 ms – darf NICHT in die Baseline!
  dailyEntries.push({
    id: 'today',
    user_id: 'user-a',
    metric_date: '2026-12-01',
    rmssd_ms: 120,
    source: 'Zepp/Amazfit',
    entry_mode: 'manual_daily',
    created_at: '',
    updated_at: '',
  });

  const resolved = hrvAnalytics.resolveDailyHrvRecords({ dailyEntries, measurements: [] });
  const baseline = hrvAnalytics.calculatePersonalHrvBaseline(resolved, '2026-12-01');

  assert.equal(baseline.status, 'ready');
  assert.equal(baseline.daysCollected, 14);
  assert.equal(baseline.baselineMs, 60);
  assert.equal(baseline.deltaMs, 60);
  assert.equal(baseline.deltaPct, 100);
  assert.equal(baseline.direction, 'above');
});

test('9. 7-/30-/90-Tage-Verlaeufe ohne kuenstliche Nullwerte fuer fehlende Tage', () => {
  const dailyEntries = [
    { id: '1', user_id: 'user-a', metric_date: '2026-12-01', rmssd_ms: 65, source: 'Zepp', entry_mode: 'manual_daily', created_at: '', updated_at: '' },
    { id: '2', user_id: 'user-a', metric_date: '2026-11-28', rmssd_ms: 59, source: 'Zepp', entry_mode: 'manual_daily', created_at: '', updated_at: '' },
    { id: '3', user_id: 'user-a', metric_date: '2026-11-10', rmssd_ms: 61, source: 'Zepp', entry_mode: 'manual_daily', created_at: '', updated_at: '' },
    { id: '4', user_id: 'user-a', metric_date: '2026-09-20', rmssd_ms: 55, source: 'Zepp', entry_mode: 'manual_daily', created_at: '', updated_at: '' },
  ];

  const resolved = hrvAnalytics.resolveDailyHrvRecords({ dailyEntries, measurements: [] });
  const t7 = hrvAnalytics.buildHrvTrendSummary(resolved, 7, '2026-12-01');
  const t30 = hrvAnalytics.buildHrvTrendSummary(resolved, 30, '2026-12-01');
  const t90 = hrvAnalytics.buildHrvTrendSummary(resolved, 90, '2026-12-01');

  assert.equal(t7.trackedDays, 2);
  assert.equal(t30.trackedDays, 3);
  assert.equal(t90.trackedDays, 4);
  assert.ok(t90.points.every((p) => p.valueMs > 0));
});

test('10. Bearbeiten und Loeschen von Tageswert und Einzelmessung', async () => {
  resetDb();
  activeUserId = 'user-a';

  const daily = await hrvService.saveHrvDailyEntry({ metricDate: '2026-12-01', rmssdMs: 60 });
  const updatedDaily = await hrvService.saveHrvDailyEntry({ metricDate: '2026-12-01', rmssdMs: 68 });
  assert.equal(updatedDaily.id, daily.id);
  assert.equal(updatedDaily.rmssd_ms, 68);

  const [m1] = await hrvService.saveHrvMeasurements([
    { metricDate: '2026-12-01', measuredTime: '07:00', rmssdMs: 55 },
  ]);
  const updatedMeas = await hrvService.updateHrvMeasurement(m1.id, {
    metricDate: '2026-12-01',
    measuredTime: '07:30',
    rmssdMs: 63,
  });
  assert.equal(updatedMeas.rmssd_ms, 63);

  await hrvService.deleteHrvDailyEntry(updatedDaily.id);
  await hrvService.deleteHrvMeasurement(updatedMeas.id);

  const afterDelete = await hrvService.fetchHrvDataset(120);
  assert.equal(afterDelete.dailyEntries.length, 0);
  assert.equal(afterDelete.measurements.length, 0);
});

test('11. Fehlende Daten & KI-Laufcoach-Kontext ohne Schaetzwerte', () => {
  const ctx = hrvAnalytics.buildHrvCoachContext(
    { dailyEntries: [], measurements: [] },
    '2026-12-01'
  );
  assert.equal(ctx.hasData, false);
  assert.equal(ctx.isManualData, true);
  assert.equal(ctx.latestRepresentativeMs, null);
  assert.equal(ctx.baselineMs, null);
  assert.match(ctx.coachNote, /Keine manuell erfassten HRV-Daten/);
});

test('12. Ungueltige Eingaben & Duplikat-Konflikte werden sauber abgewiesen', async () => {
  resetDb();
  activeUserId = 'user-a';

  await assert.rejects(
    () => hrvService.saveHrvDailyEntry({ metricDate: '2026-12-01', rmssdMs: -10 }),
    /größer als 0/
  );
  await assert.rejects(
    () => hrvService.saveHrvDailyEntry({ metricDate: '2026-12-01', rmssdMs: 0 }),
    /größer als 0/
  );
  await assert.rejects(
    () => hrvService.saveHrvDailyEntry({ metricDate: '2026-12-01', rmssdMs: 450 }),
    /zwischen 1 und 300/
  );
  await assert.rejects(
    () => hrvService.saveHrvDailyEntry({ metricDate: '2026-02-31', rmssdMs: 60 }),
    /existiert nicht/
  );
  await assert.rejects(
    () =>
      hrvService.saveHrvMeasurements([
        { metricDate: '2026-12-01', measuredTime: '25:99', rmssdMs: 60 },
      ]),
    /zwischen 00:00 und 23:59/
  );
  await assert.rejects(
    () =>
      hrvService.saveHrvMeasurements([
        { metricDate: '2026-12-01', measuredTime: '07:00', rmssdMs: 60 },
        { metricDate: '2026-12-01', measuredTime: '07:00', rmssdMs: 62 },
      ]),
    /Doppelte Uhrzeit/
  );
});

test('13. Benutzertrennung und Datenzugriff (User A vs. User B)', async () => {
  resetDb();
  activeUserId = 'user-a';
  const entryA = await hrvService.saveHrvDailyEntry({
    metricDate: '2026-12-01',
    rmssdMs: 66,
  });
  const [measA] = await hrvService.saveHrvMeasurements([
    { metricDate: '2026-12-01', measuredTime: '07:10', rmssdMs: 64 },
  ]);

  // Wechsel zu User B: darf Daten von User A weder lesen noch bearbeiten oder loeschen
  activeUserId = 'user-b';
  const loadedB = await hrvService.fetchHrvDataset(120);
  assert.equal(loadedB.dailyEntries.length, 0);
  assert.equal(loadedB.measurements.length, 0);

  await assert.rejects(
    () =>
      hrvService.updateHrvMeasurement(measA.id, {
        metricDate: '2026-12-01',
        measuredTime: '07:10',
        rmssdMs: 99,
      }),
    /Kein Zugriff/
  );

  // Loeschversuch von User B darf Eintrag von User A nicht entfernen
  await hrvService.deleteHrvDailyEntry(entryA.id);
  activeUserId = 'user-a';
  const loadedA = await hrvService.fetchHrvDataset(120);
  assert.equal(loadedA.dailyEntries.length, 1);
  assert.equal(loadedA.dailyEntries[0].rmssd_ms, 66);
});

test('14. Realistisches Szenario: Bezugstag-Wechsel fuer 30T-Baseline & gemischte Tage mit Luecken', () => {
  // 16 gueltige Messtage verteilt ueber 28 Tage (mit fehlenden Tagen dazwischen):
  // - Tage 1..14 vor 2026-12-01: gemischt aus Tageswerten und Einzelmessungs-Medianen
  // - Tag 2026-12-01: Tageswert 74 + 3 Einzelmessungen (58, 60, 62) -> Tageswert 74 gewinnt
  // - Tag 2026-11-29: nur 4 Einzelmessungen (50, 56, 64, 70) -> Median 60
  const dailyEntries = [];
  const measurements = [];

  // Historische Tage -20 bis -7 (14 Tage mit stabilen 60 ms)
  for (let d = 7; d <= 20; d += 1) {
    dailyEntries.push({
      id: `mix-d-${d}`,
      user_id: 'user-a',
      metric_date: hrvAnalytics.shiftIsoDate('2026-12-01', -d),
      rmssd_ms: 60,
      source: 'Zepp/Amazfit',
      entry_mode: 'manual_daily',
      created_at: '',
      updated_at: '',
    });
  }

  // Tag -2 (2026-11-29): nur 4 Einzelmessungen ohne Tageswert -> Median (56+64)/2 = 60
  for (const [idx, [time, val]] of [
    ['06:30', 50],
    ['07:00', 56],
    ['14:00', 64],
    ['22:00', 70],
  ].entries()) {
    measurements.push({
      id: `mix-m2-${idx}`,
      user_id: 'user-a',
      metric_date: '2026-11-29',
      measured_time: time,
      rmssd_ms: val,
      source: 'Zepp/Amazfit',
      entry_mode: 'manual_measurement',
      created_at: '',
      updated_at: '',
    });
  }

  // Tag 0 (2026-12-01): Tageswert 74 + 3 Einzelmessungen
  dailyEntries.push({
    id: 'mix-today',
    user_id: 'user-a',
    metric_date: '2026-12-01',
    rmssd_ms: 74,
    source: 'Zepp/Amazfit',
    entry_mode: 'manual_daily',
    created_at: '',
    updated_at: '',
  });
  for (const [idx, [time, val]] of [
    ['06:45', 58],
    ['12:30', 60],
    ['21:00', 62],
  ].entries()) {
    measurements.push({
      id: `mix-m0-${idx}`,
      user_id: 'user-a',
      metric_date: '2026-12-01',
      measured_time: time,
      rmssd_ms: val,
      source: 'Zepp/Amazfit',
      entry_mode: 'manual_measurement',
      created_at: '',
      updated_at: '',
    });
  }

  const resolved = hrvAnalytics.resolveDailyHrvRecords({ dailyEntries, measurements });

  // 2026-12-01: Tageswert 74 hat Vorrang, 3 Einzelmessungen bleiben erhalten
  const dec1 = resolved.find((r) => r.metricDate === '2026-12-01');
  assert.equal(dec1.representativeMs, 74);
  assert.equal(dec1.measurements.length, 3);
  assert.equal(dec1.measurementsMedianMs, 60);

  // 2026-11-29: nur Einzelmessungen -> Median 60
  const nov29 = resolved.find((r) => r.metricDate === '2026-11-29');
  assert.equal(nov29.representativeMs, 60);
  assert.equal(nov29.representativeKind, 'measurements_median');

  // Bezugstag 2026-12-01: 15 gueltige historische Tage (14 + 2026-11-29) -> Baseline ready (60 ms)
  const baseDec1 = hrvAnalytics.calculatePersonalHrvBaseline(resolved, '2026-12-01');
  assert.equal(baseDec1.status, 'ready');
  assert.equal(baseDec1.daysCollected, 15);
  assert.equal(baseDec1.baselineMs, 60);
  assert.equal(baseDec1.deltaMs, 14);

  // Wechsel des Bezugstages auf 2026-11-29: genau 14 Tage davor -> Baseline ready (60 ms), 2026-11-29 ausgeschlossen
  const baseNov29 = hrvAnalytics.calculatePersonalHrvBaseline(resolved, '2026-11-29');
  assert.equal(baseNov29.status, 'ready');
  assert.equal(baseNov29.daysCollected, 14);
  assert.equal(baseNov29.baselineMs, 60);
  assert.equal(baseNov29.deltaMs, 0);

  // Wechsel des Bezugstages auf 2026-11-24 (Tag -7): nur 13 Tage davor -> Baseline wird aufgebaut!
  const baseNov24 = hrvAnalytics.calculatePersonalHrvBaseline(resolved, '2026-11-24');
  assert.equal(baseNov24.status, 'building');
  assert.equal(baseNov24.daysCollected, 13);
  assert.equal(baseNov24.baselineMs, null);
});

let passed = 0;
let failed = 0;

for (const t of tests) {
  try {
    await t.fn();
    console.log(`PASS  ${t.name}`);
    passed += 1;
  } catch (err) {
    console.error(`FAIL  ${t.name}`);
    console.error(err);
    failed += 1;
  }
}

console.log(`\nErgebnis: ${passed}/${tests.length} HRV-Tests bestanden (${failed} fehlgeschlagen).`);
if (failed > 0) {
  process.exit(1);
}
