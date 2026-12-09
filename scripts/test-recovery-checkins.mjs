/**
 * Automatisierte Unit- und Integrations-Tests fuer das Recovery Check-in Modul (Phase 3.2).
 *
 * Prueft:
 * 1. Alle Eingabewerte und Constraints (feeling_level 1-5, soreness_level 0-3, Laengen, Datum)
 * 2. Speichern, Tagesabruf und Bearbeiten (Upsert & Update)
 * 3. Loeschen
 * 4. Strikte Benutzertrennung (User A vs. User B)
 * 5. Mehrere Tage (Abruf & Indexierung nach Datum)
 * 6. Uebergabe an recovery-engine.ts:
 *    - Schmerz-Override -> recommendedIntensity = 'rest'
 *    - Krankheits-Override -> recommendedIntensity = 'rest'
 *    - Muskelkater-/Befinden-Override -> recommendedIntensity = 'low'
 *    - Keine Beschwerden -> normale Bewertung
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

// --- In-Memory Supabase Stub mit RLS-Simulation (auth.uid() = user_id) ---
let activeUserId = 'user-a';
let nextId = 1;
const db = {
  recovery_checkins: [],
};

function resetDb() {
  db.recovery_checkins = [];
  nextId = 1;
}

function createQueryBuilder(table) {
  const state = {
    action: 'select',
    filters: [],
    orders: [],
    payload: null,
    wantSingle: false,
    wantMaybeSingle: false,
  };

  const execute = async () => {
    const rows = db[table];
    if (!rows) {
      return { data: null, error: { code: 'PGRST205', message: `table ${table} missing` } };
    }

    const applyFilters = (list) =>
      list.filter((row) => {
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
      if (state.wantMaybeSingle) return { data: matched[0] ?? null, error: null };
      if (state.wantSingle) return { data: matched[0] ?? null, error: null };
      return { data: matched, error: null };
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
        id: `chk-${nextId++}`,
        created_at: nowIso,
        updated_at: nowIso,
        ...item,
      };
      rows.push(inserted);
      return { data: inserted, error: null };
    }

    if (state.action === 'update') {
      const matched = applyFilters(rows);
      if (matched.length === 0) {
        return { data: null, error: { code: '42501', message: 'not found or unauthorized' } };
      }
      const target = matched[0];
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
    upsert(payload) {
      state.action = 'upsert';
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
    maybeSingle() {
      state.wantMaybeSingle = true;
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
const recoveryEngine = loadTsModule('src/services/recovery-engine.ts', {
  '@/services/hrv-analytics': hrvAnalytics,
});
const checkInService = loadTsModule('src/services/recovery-checkins.ts', {
  '@/lib/supabase': { supabase: supabaseStub },
  '@/services/hrv-analytics': hrvAnalytics,
  '@/services/recovery-engine': recoveryEngine,
  '@/services/strava': { getTodayIsoVienna: () => '2026-12-01' },
});
const runningCoach = loadTsModule('src/services/running-coach.ts', {
  '@/lib/supabase': { supabase: supabaseStub },
  '@/services/hrv-analytics': hrvAnalytics,
  '@/services/recovery-checkins': checkInService,
  '@/services/recovery-engine': recoveryEngine,
  '@/services/strava': { getTodayIsoVienna: () => '2026-12-01' },
});

function makeHealthRow(metricDate, overrides = {}) {
  return {
    id: `row-${metricDate}`,
    user_id: 'user-a',
    metric_date: metricDate,
    timezone: 'Europe/Vienna',
    resting_hr_bpm: 50,
    hr_avg_bpm: 62,
    hr_min_bpm: 45,
    hr_max_bpm: 145,
    hr_sample_count: 1000,
    sleep_total_minutes: 470,
    sleep_score: 86,
    sleep_deep_minutes: 95,
    sleep_rem_minutes: 95,
    sleep_light_minutes: 260,
    sleep_wake_minutes: 20,
    sleep_start_minute: 1380,
    sleep_end_minute: 420,
    nap_total_minutes: null,
    stress_avg: 28,
    stress_max: 55,
    stress_latest: 26,
    stress_sample_count: 24,
    spo2_avg_pct: 97.5,
    spo2_min_pct: 95,
    spo2_latest_pct: 98,
    spo2_sample_count: 16,
    steps: 10000,
    steps_target: 10000,
    calories_kcal: 650,
    calories_target_kcal: 600,
    vo2_max: 52,
    training_load: 65,
    full_recovery_time_raw: '24',
    hrv_rmssd_ms: null,
    hrv_source: null,
    strava_workout_count: null,
    strava_duration_sec: null,
    strava_distance_m: null,
    strava_elevation_gain_m: null,
    data_sources: ['amazfit'],
    first_recorded_at: `${metricDate}T07:00:00Z`,
    last_recorded_at: `${metricDate}T21:00:00Z`,
    snapshot_count: 2,
    created_at: `${metricDate}T07:00:00Z`,
    updated_at: `${metricDate}T21:00:00Z`,
    ...overrides,
  };
}

function buildStrongHistory(refDate) {
  const healthRows = [];
  const dailyEntries = [];
  for (let i = 1; i <= 16; i += 1) {
    const d = hrvAnalytics.shiftIsoDate(refDate, -i);
    healthRows.push(makeHealthRow(d));
    dailyEntries.push({
      id: `hrv-${d}`,
      user_id: 'user-a',
      metric_date: d,
      rmssd_ms: 60,
      source: 'Zepp/Amazfit',
      entry_mode: 'manual_daily',
      created_at: `${d}T07:00:00Z`,
      updated_at: `${d}T07:00:00Z`,
    });
  }
  healthRows.push(makeHealthRow(refDate, { resting_hr_bpm: 48, sleep_total_minutes: 500, sleep_score: 92, training_load: 50 }));
  dailyEntries.push({
    id: `hrv-${refDate}`,
    user_id: 'user-a',
    metric_date: refDate,
    rmssd_ms: 68,
    source: 'Zepp/Amazfit',
    entry_mode: 'manual_daily',
    created_at: `${refDate}T07:00:00Z`,
    updated_at: `${refDate}T07:00:00Z`,
  });
  return { healthRows, hrvDataset: { dailyEntries, measurements: [] } };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1. Eingabevalidierung und Constraints (feeling 1-5, soreness 0-3, Datum, Laengen)', async () => {
  resetDb();
  activeUserId = 'user-a';

  await assert.rejects(
    () =>
      checkInService.saveRecoveryCheckIn({
        metricDate: '2026-12-01',
        feelingLevel: 0,
        sorenessLevel: 0,
        hasPain: false,
        feelsSick: false,
      }),
    /zwischen 1 und 5/
  );

  await assert.rejects(
    () =>
      checkInService.saveRecoveryCheckIn({
        metricDate: '2026-12-01',
        feelingLevel: 6,
        sorenessLevel: 0,
        hasPain: false,
        feelsSick: false,
      }),
    /zwischen 1 und 5/
  );

  await assert.rejects(
    () =>
      checkInService.saveRecoveryCheckIn({
        metricDate: '2026-12-01',
        feelingLevel: 4,
        sorenessLevel: 4,
        hasPain: false,
        feelsSick: false,
      }),
    /zwischen 0 und 3/
  );

  await assert.rejects(
    () =>
      checkInService.saveRecoveryCheckIn({
        metricDate: '2026-02-30',
        feelingLevel: 4,
        sorenessLevel: 1,
        hasPain: false,
        feelsSick: false,
      }),
    /existiert nicht/
  );

  await assert.rejects(
    () =>
      checkInService.saveRecoveryCheckIn({
        metricDate: '2026-12-01',
        feelingLevel: 4,
        sorenessLevel: 1,
        hasPain: true,
        painArea: 'x'.repeat(121),
        feelsSick: false,
      }),
    /maximal 120 Zeichen/
  );

  await assert.rejects(
    () =>
      checkInService.saveRecoveryCheckIn({
        metricDate: '2026-12-01',
        feelingLevel: 4,
        sorenessLevel: 1,
        hasPain: false,
        feelsSick: false,
        notes: 'n'.repeat(501),
      }),
    /maximal 500 Zeichen/
  );

  // Wenn hasPain = false, wird pain_area sauber auf null gesetzt
  const clean = await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-12-01',
    feelingLevel: 4,
    sorenessLevel: 1,
    hasPain: false,
    painArea: 'Wird ignoriert',
    feelsSick: false,
    notes: 'Gut geschlafen',
  });
  assert.equal(clean.pain_area, null);
  assert.equal(clean.timezone, 'Europe/Vienna');
});

test('2. Speichern, Tagesabruf und Bearbeiten (Upsert & Update)', async () => {
  resetDb();
  activeUserId = 'user-a';

  const created = await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-12-01',
    feelingLevel: 4,
    sorenessLevel: 1,
    hasPain: false,
    feelsSick: false,
    notes: 'Erster Check-in',
  });

  const fetched = await checkInService.fetchRecoveryCheckInForDate('2026-12-01');
  assert.equal(fetched.id, created.id);
  assert.equal(fetched.feeling_level, 4);

  // Upsert am selben Tag aktualisiert bestehenden Eintrag (max. 1 je Tag)
  const upserted = await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-12-01',
    feelingLevel: 3,
    sorenessLevel: 2,
    hasPain: true,
    painArea: 'Wade links',
    feelsSick: false,
  });
  assert.equal(upserted.id, created.id);
  assert.equal(upserted.pain_area, 'Wade links');

  // Explizites Update ueber ID
  const updated = await checkInService.updateRecoveryCheckIn(created.id, {
    metricDate: '2026-12-01',
    feelingLevel: 5,
    sorenessLevel: 0,
    hasPain: false,
    feelsSick: false,
    notes: 'Alles wieder fit',
  });
  assert.equal(updated.feeling_level, 5);
  assert.equal(updated.has_pain, false);
  assert.equal(updated.pain_area, null);
});

test('3. Loeschen eines Check-ins', async () => {
  resetDb();
  activeUserId = 'user-a';

  const row = await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-12-01',
    feelingLevel: 4,
    sorenessLevel: 0,
    hasPain: false,
    feelsSick: false,
  });

  await checkInService.deleteRecoveryCheckIn(row.id);
  const after = await checkInService.fetchRecoveryCheckInForDate('2026-12-01');
  assert.equal(after, null);
});

test('4. Benutzertrennung (User A vs. User B)', async () => {
  resetDb();
  activeUserId = 'user-a';

  const rowA = await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-12-01',
    feelingLevel: 5,
    sorenessLevel: 0,
    hasPain: false,
    feelsSick: false,
  });

  activeUserId = 'user-b';
  const fetchedB = await checkInService.fetchRecoveryCheckIns(60);
  assert.equal(fetchedB.rows.length, 0);
  assert.equal(await checkInService.fetchRecoveryCheckInForDate('2026-12-01'), null);

  await assert.rejects(
    () =>
      checkInService.updateRecoveryCheckIn(rowA.id, {
        metricDate: '2026-12-01',
        feelingLevel: 1,
        sorenessLevel: 3,
        hasPain: true,
        feelsSick: true,
      }),
    /Kein Zugriff/
  );

  // Loeschversuch von User B darf Eintrag von User A nicht entfernen
  await checkInService.deleteRecoveryCheckIn(rowA.id);
  activeUserId = 'user-a';
  const fetchedA = await checkInService.fetchRecoveryCheckInForDate('2026-12-01');
  assert.ok(fetchedA !== null && fetchedA.id === rowA.id);
});

test('5. Mehrere Tage laden und fuer die Recovery Engine indexieren', async () => {
  resetDb();
  activeUserId = 'user-a';

  await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-11-29',
    feelingLevel: 4,
    sorenessLevel: 1,
    hasPain: false,
    feelsSick: false,
  });
  await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-12-01',
    feelingLevel: 5,
    sorenessLevel: 0,
    hasPain: false,
    feelsSick: false,
  });
  await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-11-30',
    feelingLevel: 3,
    sorenessLevel: 2,
    hasPain: false,
    feelsSick: false,
  });

  const { rows } = await checkInService.fetchRecoveryCheckIns(60);
  assert.deepEqual(
    rows.map((r) => r.metric_date),
    ['2026-12-01', '2026-11-30', '2026-11-29']
  );

  const byDate = checkInService.indexCheckInsByDate(rows);
  assert.equal(byDate['2026-11-30'].sorenessLevel, 2);
  assert.equal(byDate['2026-12-01'].feelingLevel, 5);
});

test('6. Uebergabe an recovery-engine.ts: Schmerz-, Krankheits-, Muskelkater-Override & Normalfall', async () => {
  resetDb();
  activeUserId = 'user-a';
  const refDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildStrongHistory(refDate);

  // A. Schmerzen -> rest (trotz hohem Wearable-Score)
  const painRow = await checkInService.saveRecoveryCheckIn({
    metricDate: refDate,
    feelingLevel: 4,
    sorenessLevel: 0,
    hasPain: true,
    painArea: 'Schienbein rechts',
    feelsSick: false,
  });
  const evalPain = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    checkIn: checkInService.mapCheckInRowToEngineInput(painRow),
  });
  assert.ok(evalPain.score >= 85);
  assert.equal(evalPain.safetyOverride.active, true);
  assert.equal(evalPain.recommendedIntensity, 'rest');

  // B. Krankheitsgefuehl -> rest
  const sickRow = await checkInService.saveRecoveryCheckIn({
    metricDate: refDate,
    feelingLevel: 3,
    sorenessLevel: 0,
    hasPain: false,
    feelsSick: true,
  });
  const evalSick = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    checkIn: checkInService.mapCheckInRowToEngineInput(sickRow),
  });
  assert.equal(evalSick.safetyOverride.active, true);
  assert.equal(evalSick.recommendedIntensity, 'rest');

  // C. Deutlicher Muskelkater ohne Schmerzen -> maximal low
  const soreRow = await checkInService.saveRecoveryCheckIn({
    metricDate: refDate,
    feelingLevel: 4,
    sorenessLevel: 2,
    hasPain: false,
    feelsSick: false,
  });
  const evalSore = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    checkIn: checkInService.mapCheckInRowToEngineInput(soreRow),
  });
  assert.equal(evalSore.safetyOverride.active, true);
  assert.equal(evalSore.recommendedIntensity, 'low');

  // D. Keine Beschwerden -> normale Bewertung (high)
  const normalRow = await checkInService.saveRecoveryCheckIn({
    metricDate: refDate,
    feelingLevel: 5,
    sorenessLevel: 0,
    hasPain: false,
    feelsSick: false,
  });
  const evalNormal = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    checkIn: checkInService.mapCheckInRowToEngineInput(normalRow),
  });
  assert.equal(evalNormal.safetyOverride.active, false);
  assert.equal(evalNormal.recommendedIntensity, 'high');
});

test('7. Phase 3.3: Schlechtes Befinden (<= 2) -> LOW & pain_area Reset bei Schmerz = Nein', async () => {
  resetDb();
  activeUserId = 'user-a';
  const refDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildStrongHistory(refDate);

  // Zuerst Schmerzen mit Region speichern
  await checkInService.saveRecoveryCheckIn({
    metricDate: refDate,
    feelingLevel: 2,
    sorenessLevel: 0,
    hasPain: true,
    painArea: 'Sprunggelenk',
    feelsSick: false,
  });

  // Danach Schmerzen auf Nein aendern -> pain_area MUSS auf null zurueckgesetzt werden
  const updated = await checkInService.saveRecoveryCheckIn({
    metricDate: refDate,
    feelingLevel: 2,
    sorenessLevel: 0,
    hasPain: false,
    painArea: 'Sprunggelenk',
    feelsSick: false,
  });
  assert.equal(updated.has_pain, false);
  assert.equal(updated.pain_area, null);

  // Schlechtes Befinden (2/5) ohne Schmerz/Krankheit -> LOW-Uebersteuerung
  const evalLow = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    checkIn: checkInService.mapCheckInRowToEngineInput(updated),
  });
  assert.equal(evalLow.safetyOverride.active, true);
  assert.equal(evalLow.recommendedIntensity, 'low');
});

test('8. Phase 3.3: Historische 7-Tage-Check-ins (fehlende = "Keine Angabe", heutiger bleibt unberuehrt)', async () => {
  resetDb();
  activeUserId = 'user-a';

  await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-12-01',
    feelingLevel: 5,
    sorenessLevel: 0,
    hasPain: false,
    feelsSick: false,
    notes: 'Heute top',
  });

  // Historischen Vortag 2026-11-28 bearbeiten -> darf 2026-12-01 niemals ueberschreiben!
  await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-11-28',
    feelingLevel: 2,
    sorenessLevel: 2,
    hasPain: true,
    painArea: 'Wade',
    feelsSick: false,
  });

  const { rows } = await checkInService.fetchRecoveryCheckIns(30);
  const history = checkInService.buildRecentCheckInHistory(rows, '2026-12-01', 7);

  assert.equal(history.length, 7);
  assert.equal(history[0].metricDate, '2026-12-01');
  assert.equal(history[0].statusLabel, 'Sehr gut');
  assert.equal(history[0].entry.notes, 'Heute top');

  // Fehlende Tage (z. B. 2026-11-30) muessen "Keine Angabe" sein und entry = null
  const nov30 = history.find((d) => d.metricDate === '2026-11-30');
  assert.equal(nov30.entry, null);
  assert.equal(nov30.statusLabel, 'Keine Angabe');

  const nov28 = history.find((d) => d.metricDate === '2026-11-28');
  assert.equal(nov28.statusLabel, 'Schmerzen (Wade)');
});

test('9. Phase 3.3: Running-Coach-Kontext kennzeichnet subjektive Eingaben & blockiert intensives Training bei Schmerz', async () => {
  resetDb();
  activeUserId = 'user-a';

  // Fehlender Check-in
  const emptyCtx = runningCoach.buildRunningCoachCheckInContext(null, null);
  assert.equal(emptyCtx.isSubjectiveUserInput, true);
  assert.equal(emptyCtx.hasCheckIn, false);
  assert.equal(emptyCtx.recommendedIntensity, 'unknown');

  // Check-in mit Schmerzen + Notiz
  const painRow = await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-12-01',
    feelingLevel: 4,
    sorenessLevel: 1,
    hasPain: true,
    painArea: 'Achillessehne links',
    feelsSick: false,
    notes: 'Ziehen beim Treppensteigen',
  });
  const painCtx = runningCoach.buildRunningCoachCheckInContext(painRow, null);
  assert.equal(painCtx.isSubjectiveUserInput, true);
  assert.equal(painCtx.hasCheckIn, true);
  assert.equal(painCtx.painArea, 'Achillessehne links');
  assert.equal(painCtx.notes, 'Ziehen beim Treppensteigen');
  assert.equal(painCtx.recommendedIntensity, 'rest');
  assert.match(painCtx.coachSafetyGuidance, /keine medizinische Diagnose/);
});

test('10. Phase 3.3: Fehler beim Speichern (z. B. fehlende Auth) laesst bestehende Daten unberuehrt', async () => {
  resetDb();
  activeUserId = 'user-a';

  await checkInService.saveRecoveryCheckIn({
    metricDate: '2026-12-01',
    feelingLevel: 4,
    sorenessLevel: 0,
    hasPain: false,
    feelsSick: false,
  });

  // Simuliere ungueltige Eingabe -> bestehender Eintrag bleibt unveraendert
  await assert.rejects(
    () =>
      checkInService.saveRecoveryCheckIn({
        metricDate: '2026-12-01',
        feelingLevel: 9,
        sorenessLevel: 0,
        hasPain: false,
        feelsSick: false,
      }),
    /zwischen 1 und 5/
  );

  const stillThere = await checkInService.fetchRecoveryCheckInForDate('2026-12-01');
  assert.equal(stillThere.feeling_level, 4);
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

console.log(
  `\nErgebnis: ${passed}/${tests.length} Recovery-Check-in-Tests bestanden (${failed} fehlgeschlagen).`
);
if (failed > 0) {
  process.exit(1);
}
