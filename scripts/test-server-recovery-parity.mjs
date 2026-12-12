/**
 * Phase 4.2.1 – Automatisierte Frontend-/Backend-Paritaets- & Loader-Tests
 *
 * Laedt sowohl die Frontend-Recovery-Engine (src/services/recovery-engine.ts)
 * als auch das neue serverseitige Modul (supabase/functions/_shared/recovery-context.ts)
 * und prueft fachlich exakte Uebereinstimmung sowie strikte Benutzerisolation und Datenschutz.
 *
 * Ausfuehrung:
 *   node ./scripts/test-server-recovery-parity.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(projectRoot, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const moduleObj = { exports: {} };
  const sandbox = {
    module: moduleObj,
    exports: moduleObj.exports,
    require: (specifier) => {
      if (specifier in mocks) return mocks[specifier];
      throw new Error(`Unexpected require("${specifier}") while loading ${relPath}`);
    },
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Promise,
    Error,
    Intl,
    JSON,
    RegExp,
  };

  vm.runInNewContext(transpiled, sandbox, { filename: fullPath });
  return moduleObj.exports;
}

// 1. Frontend-Module laden
const feHrvAnalytics = loadTsModule('src/services/hrv-analytics.ts');
const feRecoveryEngine = loadTsModule('src/services/recovery-engine.ts', {
  '@/services/hrv-analytics': feHrvAnalytics,
});

// 2. Backend-Module (_shared) laden
const beHrvAnalytics = loadTsModule('supabase/functions/_shared/hrv-analytics.ts');
const beRecoveryEngine = loadTsModule('supabase/functions/_shared/recovery-engine.ts', {
  './hrv-analytics.ts': beHrvAnalytics,
});
const beRecoveryContext = loadTsModule('supabase/functions/_shared/recovery-context.ts', {
  './hrv-analytics.ts': beHrvAnalytics,
  './recovery-engine.ts': beRecoveryEngine,
});

// --- Testdaten-Fabrik ---

function makeHealthRow(metricDate, overrides = {}) {
  return {
    id: `h-${metricDate}`,
    user_id: 'user-jwt-123',
    metric_date: metricDate,
    timezone: 'Europe/Vienna',
    resting_hr_bpm: 49,
    hr_avg_bpm: 61,
    hr_min_bpm: 44,
    hr_max_bpm: 145,
    hr_sample_count: 240,
    sleep_total_minutes: 465,
    sleep_score: 84,
    sleep_deep_minutes: 95,
    sleep_rem_minutes: 90,
    sleep_light_minutes: 260,
    sleep_wake_minutes: 20,
    stress_avg: 30,
    stress_max: 55,
    stress_latest: 28,
    stress_sample_count: 20,
    spo2_avg_pct: 97.5,
    spo2_min_pct: 95,
    spo2_latest_pct: 98,
    spo2_sample_count: 14,
    steps: 9600,
    calories_kcal: 620,
    vo2_max: 52,
    training_load: 70,
    full_recovery_time_raw: '18',
    hrv_rmssd_ms: null,
    data_sources: ['zepp_os'],
    last_snapshot_id: `snap-${metricDate}`,
    snapshot_count: 2,
    ...overrides,
  };
}

function makeHrvDaily(metricDate, rmssdMs) {
  return {
    id: `hrv-${metricDate}`,
    user_id: 'user-jwt-123',
    metric_date: metricDate,
    rmssd_ms: rmssdMs,
    source: 'Zepp/Amazfit',
    entry_mode: 'manual_daily',
    created_at: `${metricDate}T07:00:00Z`,
    updated_at: `${metricDate}T07:00:00Z`,
  };
}

function makeCheckIn(metricDate, overrides = {}) {
  return {
    id: `chk-${metricDate}`,
    user_id: 'user-jwt-123',
    metric_date: metricDate,
    timezone: 'Europe/Vienna',
    feeling_level: 4,
    soreness_level: 0,
    has_pain: false,
    pain_area: null,
    feels_sick: false,
    notes: 'Streng vertrauliche private Freitextnotiz',
    created_at: `${metricDate}T07:30:00Z`,
    updated_at: `${metricDate}T07:30:00Z`,
    ...overrides,
  };
}

function buildHistory(refDate, totalDays = 25) {
  const healthRows = [];
  const dailyEntries = [];
  for (let i = 0; i < totalDays; i += 1) {
    const d = feHrvAnalytics.shiftIsoDate(refDate, -i);
    healthRows.push(
      makeHealthRow(d, {
        resting_hr_bpm: 48 + (i % 3),
        sleep_total_minutes: 455 + (i % 4) * 10,
        sleep_score: 80 + (i % 7),
        training_load: 68 + (i % 6) * 2,
      })
    );
    dailyEntries.push(makeHrvDaily(d, 58 + (i % 5) * 2));
  }
  return {
    healthRows,
    hrvDataset: { dailyEntries, measurements: [] },
  };
}

function toPlain(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertExactEvaluationParity(feEval, beEval) {
  assert.equal(beEval.referenceDate, feEval.referenceDate);
  assert.equal(beEval.score, feEval.score);
  assert.equal(beEval.status, feEval.status);
  assert.equal(beEval.statusLabel, feEval.statusLabel);
  assert.equal(beEval.zone, feEval.zone);
  assert.equal(beEval.isProvisional, feEval.isProvisional);
  assert.equal(beEval.confidence, feEval.confidence);
  assert.equal(beEval.confidenceLabel, feEval.confidenceLabel);
  assert.equal(beEval.coveragePct, feEval.coveragePct);
  assert.equal(beEval.availableCoreFactors, feEval.availableCoreFactors);
  assert.equal(beEval.recommendedIntensity, feEval.recommendedIntensity);
  assert.deepEqual(toPlain(beEval.safetyOverride), toPlain(feEval.safetyOverride));
  assert.deepEqual(toPlain(beEval.baselines), toPlain(feEval.baselines));
  assert.deepEqual(toPlain(beEval.breakdown), toPlain(feEval.breakdown));
}

/** Minimaler Mock-Supabase-Admin-Client zur Pruefung von Query-Filtern & Spalten */
function createMockAdminClient(tableData) {
  const queryLog = [];

  return {
    queryLog,
    from(table) {
      const entry = {
        table,
        selectCols: null,
        filters: [],
        orders: [],
        limitVal: null,
      };
      queryLog.push(entry);

      const builder = {
        select(cols) {
          entry.selectCols = cols;
          return builder;
        },
        eq(col, val) {
          entry.filters.push({ op: 'eq', col, val });
          return builder;
        },
        gte(col, val) {
          entry.filters.push({ op: 'gte', col, val });
          return builder;
        },
        lte(col, val) {
          entry.filters.push({ op: 'lte', col, val });
          return builder;
        },
        order(col, opts) {
          entry.orders.push({ col, opts });
          return builder;
        },
        limit(n) {
          entry.limitVal = n;
          return builder;
        },
        then(resolve, reject) {
          try {
            let rows = [...(tableData[table] ?? [])];
            for (const f of entry.filters) {
              if (f.op === 'eq') rows = rows.filter((r) => r[f.col] === f.val);
              if (f.op === 'gte') rows = rows.filter((r) => r[f.col] >= f.val);
              if (f.op === 'lte') rows = rows.filter((r) => r[f.col] <= f.val);
            }
            if (entry.limitVal !== null) {
              rows = rows.slice(0, entry.limitVal);
            }
            resolve({ data: rows, error: null });
          } catch (err) {
            reject(err);
          }
        },
      };
      return builder;
    },
  };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1. Paritaet: Vollstaendiger Datensatz (high, 100 % Abdeckung, 7T-Trend) ist exakt identisch', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildHistory(refDate, 25);
  const checkInRow = makeCheckIn(refDate);

  const feEval = feRecoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkIn: {
      metricDate: checkInRow.metric_date,
      feelingLevel: checkInRow.feeling_level,
      sorenessLevel: checkInRow.soreness_level,
      hasPain: checkInRow.has_pain,
      painArea: checkInRow.pain_area,
      feelsSick: checkInRow.feels_sick,
      notes: null,
    },
  });
  const feTrend = feRecoveryEngine.calculateRecoveryTrend({
    endDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInsByDate: { [refDate]: beRecoveryContext.mapCheckInRowToEngineInput(checkInRow) },
  });

  const beRes = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [checkInRow],
  });

  assertExactEvaluationParity(feEval, beRes.evaluation);
  assert.deepEqual(toPlain(beRes.trend7d), toPlain(feTrend));
  assert.equal(beRes.context.score, feEval.score);
  assert.equal(beRes.context.confidence, 'high');
  assert.equal(beRes.context.recommendedMaxIntensity, feEval.recommendedIntensity);
  // Datenschutz: Keine Check-in-Freitextnotiz in CoachRecoveryContext!
  assert.equal('notes' in beRes.context.checkIn, false);
});

test('2. Paritaet: HRV-Baseline im Aufbau (< 14 Tage) -> vorlaeufiger Score & dynamische Neugewichtung identisch', () => {
  const refDate = '2026-12-02';
  const { healthRows } = buildHistory(refDate, 20);
  const hrvDataset = {
    dailyEntries: [
      makeHrvDaily(refDate, 62),
      makeHrvDaily('2026-12-01', 59),
      makeHrvDaily('2026-11-30', 61),
    ],
    measurements: [],
  };

  const feEval = feRecoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkIn: null,
  });
  const beRes = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });

  assertExactEvaluationParity(feEval, beRes.evaluation);
  assert.equal(beRes.context.isProvisional, true);
  assert.equal(beRes.context.factors.hrv.baselineStatus, 'building');
  assert.equal(beRes.context.factors.hrv.baselineMs, null);
  assert.equal(beRes.context.factors.hrv.daysCollected, 2);
});

test('3. Paritaet: Fehlende Daten (insufficient) -> score null, unknown, keine erfundenen Werte', () => {
  const refDate = '2026-12-02';
  const feEval = feRecoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: [],
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkIn: null,
  });
  const beRes = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: refDate,
    healthRows: [],
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [],
  });

  assertExactEvaluationParity(feEval, beRes.evaluation);
  assert.equal(beRes.context.score, null);
  assert.equal(beRes.context.confidence, 'insufficient');
  assert.equal(beRes.context.recommendedMaxIntensity, 'unknown');
});

test('4. Paritaet: Confidence limited (< 50 % Abdeckung, hoher Score) -> maximal moderate', () => {
  const refDate = '2026-12-02';
  const limitedHistory = [];
  for (let i = 15; i >= 1; i -= 1) {
    limitedHistory.push(
      makeHealthRow(feHrvAnalytics.shiftIsoDate(refDate, -i), {
        sleep_total_minutes: null,
        sleep_score: null,
        resting_hr_bpm: null,
        training_load: 70,
        stress_avg: null,
        stress_latest: null,
        spo2_avg_pct: null,
        spo2_latest_pct: null,
      })
    );
  }
  limitedHistory.push(
    makeHealthRow(refDate, {
      sleep_total_minutes: 495,
      sleep_score: 90,
      resting_hr_bpm: null,
      training_load: 65,
      stress_avg: null,
      stress_latest: null,
      spo2_avg_pct: null,
      spo2_latest_pct: null,
    })
  );

  const feEval = feRecoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: limitedHistory,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkIn: null,
  });
  const beRes = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: refDate,
    healthRows: limitedHistory,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [],
  });

  assertExactEvaluationParity(feEval, beRes.evaluation);
  assert.equal(beRes.context.confidence, 'limited');
  assert.ok(beRes.context.score !== null && beRes.context.score >= 80);
  assert.equal(beRes.context.recommendedMaxIntensity, 'moderate');
});

test('5. Paritaet: Sicherheits-Overrides (Schmerzen -> REST, Krankheit -> REST, Muskelkater/Befinden -> LOW)', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildHistory(refDate, 25);

  const cases = [
    { label: 'Schmerz', checkIn: makeCheckIn(refDate, { has_pain: true, pain_area: 'Knie' }), expected: 'rest' },
    { label: 'Krankheit', checkIn: makeCheckIn(refDate, { feels_sick: true }), expected: 'rest' },
    { label: 'Muskelkater', checkIn: makeCheckIn(refDate, { soreness_level: 3 }), expected: 'low' },
    { label: 'Befinden <= 2', checkIn: makeCheckIn(refDate, { feeling_level: 2 }), expected: 'low' },
  ];

  for (const c of cases) {
    const feEval = feRecoveryEngine.evaluateDailyRecovery({
      referenceDate: refDate,
      healthRows,
      hrvDataset,
      stravaActivities: [],
      checkIn: beRecoveryContext.mapCheckInRowToEngineInput(c.checkIn),
    });
    const beRes = beRecoveryContext.buildServerCoachRecoveryContext({
      referenceDate: refDate,
      healthRows,
      hrvDataset,
      stravaActivities: [],
      checkInRows: [c.checkIn],
    });
    assertExactEvaluationParity(feEval, beRes.evaluation);
    assert.equal(beRes.context.recommendedMaxIntensity, c.expected, c.label);
    assert.equal(beRes.context.safetyOverride.active, true, c.label);
  }
});

test('6. Datenschutz & Zukunftsdaten-Schutz in buildServerCoachRecoveryContext', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildHistory(refDate, 20);
  // Zukuenftige Daten (2026-12-05) und Strava-only-Zeile duerfen keinen Einfluss haben
  const futureHealth = makeHealthRow('2026-12-05', { resting_hr_bpm: 85, sleep_score: 20 });
  const stravaOnly = {
    id: 'strava-only-today',
    user_id: 'user-jwt-123',
    metric_date: refDate,
    resting_hr_bpm: null,
    sleep_total_minutes: null,
    sleep_score: null,
    sleep_deep_minutes: null,
    sleep_rem_minutes: null,
    sleep_light_minutes: null,
    sleep_wake_minutes: null,
    stress_avg: null,
    stress_latest: null,
    spo2_avg_pct: null,
    spo2_min_pct: null,
    spo2_latest_pct: null,
    training_load: null,
    data_sources: ['strava'],
    snapshot_count: 0,
  };

  const cleanRes = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  const pollutedRes = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: refDate,
    healthRows: [futureHealth, stravaOnly, ...healthRows],
    hrvDataset: {
      dailyEntries: [makeHrvDaily('2026-12-05', 15), ...hrvDataset.dailyEntries],
      measurements: [],
    },
    stravaActivities: [],
    checkInRows: [makeCheckIn('2026-12-05', { has_pain: true, feels_sick: true })],
  });

  assertExactEvaluationParity(cleanRes.evaluation, pollutedRes.evaluation);
});

test('7. loadServerRecoveryContext: Strikte JWT-User-Isolation, Datumsfenster & kein notes-SELECT', async () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildHistory(refDate, 25);
  const myCheckIn = makeCheckIn(refDate, { feeling_level: 4 });
  const otherUserCheckIn = makeCheckIn(refDate, {
    id: 'other-user-chk',
    user_id: 'other-user-999',
    has_pain: true,
    feels_sick: true,
  });

  const mockAdmin = createMockAdminClient({
    daily_health_metrics: healthRows,
    hrv_daily_entries: hrvDataset.dailyEntries,
    hrv_measurements: [],
    recovery_checkins: [myCheckIn, otherUserCheckIn],
    strava_activities: [],
  });

  const loaded = await beRecoveryContext.loadServerRecoveryContext(
    mockAdmin,
    'user-jwt-123',
    refDate
  );

  // Alle 5 Tabellen wurden abgefragt
  const queriedTables = mockAdmin.queryLog.map((q) => q.table).sort();
  assert.deepEqual(queriedTables, [
    'daily_health_metrics',
    'hrv_daily_entries',
    'hrv_measurements',
    'recovery_checkins',
    'strava_activities',
  ]);

  // Jede einzelne Abfrage filtert strikt auf user_id === 'user-jwt-123' und lte(todayIso)
  for (const q of mockAdmin.queryLog) {
    assert.ok(
      q.filters.some((f) => f.op === 'eq' && f.col === 'user_id' && f.val === 'user-jwt-123'),
      `Fehlender user_id-Filter auf ${q.table}`
    );
    assert.ok(
      q.filters.some((f) => f.op === 'lte' && f.val === refDate),
      `Fehlender <= todayIso-Filter auf ${q.table}`
    );
  }

  // recovery_checkins darf die Freitextspalte `notes` gar nicht erst aus der DB selektieren
  const checkInQuery = mockAdmin.queryLog.find((q) => q.table === 'recovery_checkins');
  assert.equal(checkInQuery.selectCols.includes('notes'), false);

  // Fremder Benutzer (other-user-999 mit Schmerz/Krankheit) hat keinerlei Einfluss
  assert.equal(loaded.context.safetyOverride.active, false);
  assert.equal(loaded.context.checkIn.hasPain, false);

  // Exakte Paritaet mit Frontend-Engine
  const feEval = feRecoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkIn: beRecoveryContext.mapCheckInRowToEngineInput(myCheckIn),
  });
  assertExactEvaluationParity(feEval, loaded.evaluation);

  // Ungueltige userId oder ungueltiges Datum werden strikt abgewiesen
  await assert.rejects(() =>
    beRecoveryContext.loadServerRecoveryContext(mockAdmin, '', refDate)
  );
  await assert.rejects(() =>
    beRecoveryContext.loadServerRecoveryContext(mockAdmin, 'user-jwt-123', '2026-02-30')
  );
});

test('8. Regression (H4): madBpm ist gesetzt (kein undefined) & Strava-only-Zeilen mit undefined-Feldern bleiben false', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildHistory(refDate, 25);
  const beRes = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  assert.equal(typeof beRes.context.factors.restingHr.madBpm, 'number');

  // Teilobjekt ohne sleep_deep_minutes (wie in loadLatestRecoveryInputUpdatedAt) darf NICHT true ergeben!
  const stravaOnlyPartial = {
    metric_date: '2026-12-02',
    resting_hr_bpm: null,
    hr_avg_bpm: null,
    sleep_total_minutes: null,
    sleep_score: null,
    stress_avg: null,
    spo2_avg_pct: null,
    steps: null,
    calories_kcal: null,
    vo2_max: null,
    training_load: null,
    data_sources: ['strava'],
    snapshot_count: 0,
    last_snapshot_id: null,
  };
  assert.equal(beRecoveryContext.hasAnyHealthMetricValue(stravaOnlyPartial), false);
  assert.equal(beRecoveryContext.isAmazfitHealthRow(stravaOnlyPartial), false);
});

const beCoachRules = loadTsModule('supabase/functions/_shared/coach-rules.ts', {
  './recovery-context.ts': beRecoveryContext,
});
const beSessionActions = loadTsModule('supabase/functions/running-coach-session-action/actions.ts', {
  'npm:@supabase/supabase-js@2': {},
  '../_shared/coach-rules.ts': beCoachRules,
  '../_shared/recovery-context.ts': beRecoveryContext,
  '../running-coach-generate/gemini.ts': { GEMINI_MODEL: 'gemini-2.5-flash' },
});
const beCoachContext = loadTsModule('supabase/functions/running-coach-generate/context.ts', {
  'npm:@supabase/supabase-js@2': {},
  '../_shared/coach-rules.ts': beCoachRules,
  '../_shared/recovery-context.ts': beRecoveryContext,
});

function createActionMockAdmin(initialTables) {
  const tables = Object.fromEntries(
    Object.entries(initialTables).map(([k, rows]) => [k, rows.map((r) => ({ ...r }))])
  );
  const updateLog = [];

  return {
    tables,
    updateLog,
    from(table) {
      const filters = [];
      let op = 'select';
      let updatePatch = null;
      let orderCol = null;
      let orderAsc = true;
      let limitVal = null;

      const applyFilters = (rows) => {
        let out = [...rows];
        for (const f of filters) {
          if (f.op === 'eq') out = out.filter((r) => r[f.col] === f.val);
          if (f.op === 'gte') out = out.filter((r) => r[f.col] >= f.val);
          if (f.op === 'lte') out = out.filter((r) => r[f.col] <= f.val);
        }
        if (orderCol) {
          out.sort((a, b) => {
            const av = String(a[orderCol] ?? '');
            const bv = String(b[orderCol] ?? '');
            return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (limitVal !== null) out = out.slice(0, limitVal);
        return out;
      };

      const execute = () => {
        const rows = tables[table] ?? [];
        if (op === 'select') {
          return { data: applyFilters(rows).map((r) => ({ ...r })), error: null };
        }
        if (op === 'update') {
          const matched = applyFilters(rows);
          for (const row of matched) {
            Object.assign(row, updatePatch);
          }
          updateLog.push({ table, patch: { ...updatePatch }, matchedCount: matched.length });
          return { data: matched.map((r) => ({ ...r })), error: null };
        }
        if (op === 'upsert') {
          return { data: [updatePatch], error: null };
        }
        return { data: [], error: null };
      };

      const builder = {
        select() {
          return builder;
        },
        update(patch) {
          op = 'update';
          updatePatch = patch;
          return builder;
        },
        upsert(patch) {
          op = 'upsert';
          updatePatch = patch;
          return builder;
        },
        eq(col, val) {
          filters.push({ op: 'eq', col, val });
          return builder;
        },
        gte(col, val) {
          filters.push({ op: 'gte', col, val });
          return builder;
        },
        lte(col, val) {
          filters.push({ op: 'lte', col, val });
          return builder;
        },
        order(col, opts) {
          orderCol = col;
          orderAsc = opts?.ascending !== false;
          return builder;
        },
        limit(n) {
          limitVal = n;
          return builder;
        },
        maybeSingle() {
          const res = execute();
          return Promise.resolve({ data: res.data[0] ?? null, error: res.error });
        },
        then(resolve, reject) {
          try {
            resolve(execute());
          } catch (err) {
            reject(err);
          }
        },
      };
      return builder;
    },
  };
}

function buildAdaptationScenario({ todayIso, tomorrowIso, proposedChanges, triggerType = 'missed_session' }) {
  return createActionMockAdmin({
    training_plans: [
      {
        id: 'plan-1',
        user_id: 'user-1',
        status: 'active',
        runs_per_week: 4,
      },
    ],
    training_plan_weeks: [
      {
        id: 'week-1',
        plan_id: 'plan-1',
        user_id: 'user-1',
        target_weekly_km: 40,
        target_run_days: 4,
        target_long_run_km: 16,
      },
    ],
    training_plan_sessions: [
      {
        id: 'sess-today',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: todayIso,
        weekday: 'Mi',
        title: 'Lockerer Lauf',
        workout_type: 'easy_run',
        workout_type_label: 'Lockerer Lauf',
        intensity: 'low',
        target_duration_min: 45,
        target_distance_km: 8,
        target_pace_range: '5:30-5:50 min/km',
        target_hr_hint: null,
        notes: null,
        plan_locked: false,
        status: 'open',
      },
      {
        id: 'sess-tomorrow',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: tomorrowIso,
        weekday: 'Do',
        title: 'Lockerer Dauerlauf',
        workout_type: 'easy_run',
        workout_type_label: 'Lockerer Lauf',
        intensity: 'low',
        target_duration_min: 45,
        target_distance_km: 8,
        target_pace_range: '5:30-5:50 min/km',
        target_hr_hint: null,
        notes: null,
        plan_locked: false,
        status: 'open',
      },
      {
        id: 'sess-day2',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-12-04',
        weekday: 'Fr',
        title: 'Lockerer Lauf Fr',
        workout_type: 'easy_run',
        workout_type_label: 'Lockerer Lauf',
        intensity: 'low',
        target_duration_min: 40,
        target_distance_km: 7,
        target_pace_range: '5:30-5:50 min/km',
        target_hr_hint: null,
        notes: null,
        plan_locked: false,
        status: 'open',
      },
      {
        id: 'sess-easy-later',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-12-05',
        weekday: 'Sa',
        title: 'Regenerationslauf',
        workout_type: 'easy_run',
        workout_type_label: 'Lockerer Lauf',
        intensity: 'low',
        target_duration_min: 35,
        target_distance_km: 6,
        target_pace_range: '5:45-6:05 min/km',
        target_hr_hint: null,
        notes: null,
        plan_locked: false,
        status: 'open',
      },
    ],
    training_plan_adaptations: [
      {
        id: 'adapt-1',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        status: 'pending',
        trigger_type: triggerType,
        overall_reasoning: 'Plan-Anpassung nach verpasster Einheit',
        data_context_summary: { avgWeeklyRunKm4Weeks: 40 },
        proposed_changes: proposedChanges,
      },
    ],
  });
}

function buildPainRecoveryResult(refDate) {
  const { healthRows, hrvDataset } = buildHistory(refDate, 20);
  return beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [makeCheckIn(refDate, { has_pain: true, pain_area: 'Achillessehne' })],
  });
}

test('9. Verhaltenstest (H1): accept_adaptation blockiert heutige Nicht-Ruhetag-Einheit bei akutem Schmerz', async () => {
  const todayIso = '2026-12-02';
  const mockAdmin = buildAdaptationScenario({
    todayIso,
    tomorrowIso: '2026-12-03',
    proposedChanges: [
      {
        sessionId: 'sess-today',
        sessionDate: todayIso,
        changeSummary: 'Heutigen Lauf auf 9 km anpassen',
        reason: 'Ausgleich nach ausgelassenem Lauf am Vortag.',
        after: {
          title: 'Moderater Dauerlauf',
          workoutType: 'easy_run',
          workoutTypeLabel: 'Lockerer Lauf',
          intensity: 'moderate',
          targetDurationMin: 50,
          targetDistanceKm: 9,
          targetPaceRange: '5:15-5:30 min/km',
          targetHrHint: null,
          notes: null,
        },
      },
    ],
  });

  await assert.rejects(
    () =>
      beSessionActions.executeSessionAction({
        adminClient: mockAdmin,
        userId: 'user-1',
        now: new Date('2026-12-02T10:00:00Z'),
        request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
        loadRecoveryFn: async () => buildPainRecoveryResult(todayIso),
      }),
    (err) => err?.code === 'adaptation_stale_or_invalid' && err?.statusCode === 409
  );

  // Adaptation als expired geschlossen, Session unveraendert!
  assert.equal(mockAdmin.tables.training_plan_adaptations[0].status, 'expired');
  assert.equal(mockAdmin.tables.training_plan_sessions[0].target_distance_km, 8);
});

test('10. Verhaltenstest (H1): accept_adaptation blockiert harte Einheit morgen bei akutem Schmerz/Krankheit heute', async () => {
  const todayIso = '2026-12-02';
  const tomorrowIso = '2026-12-03';
  const mockAdmin = buildAdaptationScenario({
    todayIso,
    tomorrowIso,
    proposedChanges: [
      {
        sessionId: 'sess-tomorrow',
        sessionDate: tomorrowIso,
        changeSummary: 'Morgigen Lauf auf harte Intervalle hochstufen',
        reason: 'Nachholen der verpassten Tempoeinheit am Folgetag.',
        after: {
          title: '6x1000m Intervalle',
          workoutType: 'intervals',
          workoutTypeLabel: 'Intervalle',
          intensity: 'high',
          targetDurationMin: 55,
          targetDistanceKm: 10,
          targetPaceRange: '4:15-4:25 min/km',
          targetHrHint: null,
          notes: null,
        },
      },
    ],
  });

  await assert.rejects(
    () =>
      beSessionActions.executeSessionAction({
        adminClient: mockAdmin,
        userId: 'user-1',
        now: new Date('2026-12-02T10:00:00Z'),
        request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
        loadRecoveryFn: async () => buildPainRecoveryResult(todayIso),
      }),
    (err) =>
      err?.code === 'adaptation_stale_or_invalid' &&
      err?.statusCode === 409 &&
      /naechsten zwei Kalendertagen/.test(err.message)
  );

  assert.equal(mockAdmin.tables.training_plan_adaptations[0].status, 'expired');
  assert.equal(mockAdmin.tables.training_plan_sessions[1].workout_type, 'easy_run');
});

test('10b. Verhaltenstest (H1): harte Einheit an Tag +2 (daysAhead 0–2) wird blockiert; Tag +3 bleibt ohne Pauschalsperre', async () => {
  const todayIso = '2026-12-02';
  const tomorrowIso = '2026-12-03';

  // Fall A: Harte Tempoeinheit an Tag +2 (2026-12-04, daysAhead === 2) -> blockiert!
  const mockDay2 = buildAdaptationScenario({
    todayIso,
    tomorrowIso,
    proposedChanges: [
      {
        sessionId: 'sess-day2',
        sessionDate: '2026-12-04',
        changeSummary: 'Freitagslauf auf Tempolauf umstellen',
        reason: 'Nachholen der verpassten Qualitaetseinheit an Tag +2.',
        after: {
          title: 'Tempolauf 8 km',
          workoutType: 'tempo',
          workoutTypeLabel: 'Tempolauf',
          intensity: 'moderate',
          targetDurationMin: 42,
          targetDistanceKm: 8,
          targetPaceRange: '4:40-4:50 min/km',
          targetHrHint: null,
          notes: null,
        },
      },
    ],
  });

  await assert.rejects(
    () =>
      beSessionActions.executeSessionAction({
        adminClient: mockDay2,
        userId: 'user-1',
        now: new Date('2026-12-02T10:00:00Z'),
        request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
        loadRecoveryFn: async () => buildPainRecoveryResult(todayIso),
      }),
    (err) =>
      err?.code === 'adaptation_stale_or_invalid' &&
      err?.statusCode === 409 &&
      /naechsten zwei Kalendertagen/.test(err.message)
  );
  assert.equal(mockDay2.tables.training_plan_adaptations[0].status, 'expired');
  assert.equal(mockDay2.tables.training_plan_sessions[2].workout_type, 'easy_run');

  // Fall B: Einheit an Tag +3 (2026-12-05, daysAhead === 3, ausserhalb daysAhead 0–2) -> keine pauschale Sperre
  const mockDay3 = buildAdaptationScenario({
    todayIso,
    tomorrowIso,
    proposedChanges: [
      {
        sessionId: 'sess-easy-later',
        sessionDate: '2026-12-05',
        changeSummary: 'Samstagslauf als Tempolauf planen',
        reason: 'Geplante Qualitaetseinheit am Wochenende ausserhalb von daysAhead 0–2.',
        after: {
          title: 'Tempolauf 7 km',
          workoutType: 'tempo',
          workoutTypeLabel: 'Tempolauf',
          intensity: 'moderate',
          targetDurationMin: 38,
          targetDistanceKm: 7,
          targetPaceRange: '4:40-4:50 min/km',
          targetHrHint: null,
          notes: null,
        },
      },
    ],
  });

  const resDay3 = await beSessionActions.executeSessionAction({
    adminClient: mockDay3,
    userId: 'user-1',
    now: new Date('2026-12-02T10:00:00Z'),
    request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
    loadRecoveryFn: async () => buildPainRecoveryResult(todayIso),
  });
  assert.equal(resDay3.ok, true);
  assert.equal(mockDay3.tables.training_plan_adaptations[0].status, 'accepted');
  assert.equal(mockDay3.tables.training_plan_sessions[3].workout_type, 'tempo');
});

test('11. Verhaltenstest (H1): leichte Einheit morgen & unveraenderte leichte Einheiten werden nicht faelschlich blockiert', async () => {
  const todayIso = '2026-12-02';
  const tomorrowIso = '2026-12-03';
  const mockAdmin = buildAdaptationScenario({
    todayIso,
    tomorrowIso,
    proposedChanges: [
      {
        sessionId: 'sess-tomorrow',
        sessionDate: tomorrowIso,
        changeSummary: 'Morgigen lockeren Lauf auf 6 km verkuerzen',
        reason: 'Behutsame Reduktion zur Schonung ohne Intensitaetsreiz.',
        after: {
          title: 'Kurzer lockerer Lauf',
          workoutType: 'easy_run',
          workoutTypeLabel: 'Lockerer Lauf',
          intensity: 'low',
          targetDurationMin: 35,
          targetDistanceKm: 6,
          targetPaceRange: '5:45-6:05 min/km',
          targetHrHint: null,
          notes: null,
        },
      },
    ],
  });

  const res = await beSessionActions.executeSessionAction({
    adminClient: mockAdmin,
    userId: 'user-1',
    now: new Date('2026-12-02T10:00:00Z'),
    request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
    loadRecoveryFn: async () => buildPainRecoveryResult(todayIso),
  });

  assert.equal(res.ok, true);
  assert.equal(mockAdmin.tables.training_plan_adaptations[0].status, 'accepted');
  assert.equal(mockAdmin.tables.training_plan_sessions[1].target_distance_km, 6);
  // Unveraenderte leichte Einheit am Samstag bleibt unangetastet
  assert.equal(mockAdmin.tables.training_plan_sessions[3].title, 'Regenerationslauf');
  assert.equal(mockAdmin.tables.training_plan_sessions[3].target_distance_km, 6);
});

test('12. Verhaltenstest (H1): Fehlerhafter oder fehlender Recovery-Kontext blockiert accept_adaptation (Fail-Closed)', async () => {
  const todayIso = '2026-12-02';
  const tomorrowIso = '2026-12-03';
  const changes = [
    {
      sessionId: 'sess-tomorrow',
      sessionDate: tomorrowIso,
      changeSummary: 'Morgigen Lauf auf 7 km verkuerzen',
      reason: 'Anpassung des Wochenumfangs nach Rueckmeldung.',
      after: {
        title: 'Lockerer Lauf',
        workoutType: 'easy_run',
        workoutTypeLabel: 'Lockerer Lauf',
        intensity: 'low',
        targetDurationMin: 40,
        targetDistanceKm: 7,
        targetPaceRange: '5:35-5:55 min/km',
        targetHrHint: null,
        notes: null,
      },
    },
  ];

  // Fall A: loadRecoveryFn wirft Fehler
  const mockAdminErr = buildAdaptationScenario({ todayIso, tomorrowIso, proposedChanges: changes });
  await assert.rejects(
    () =>
      beSessionActions.executeSessionAction({
        adminClient: mockAdminErr,
        userId: 'user-1',
        now: new Date('2026-12-02T10:00:00Z'),
        request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
        loadRecoveryFn: async () => {
          throw new Error('DB timeout');
        },
      }),
    (err) => err?.code === 'recovery_context_unavailable' && err?.statusCode === 503
  );
  assert.equal(mockAdminErr.tables.training_plan_adaptations[0].status, 'pending');
  assert.equal(mockAdminErr.tables.training_plan_sessions[1].target_distance_km, 8);

  // Fall B: loadRecoveryFn liefert null / fehlenden Kontext
  const mockAdminNull = buildAdaptationScenario({ todayIso, tomorrowIso, proposedChanges: changes });
  await assert.rejects(
    () =>
      beSessionActions.executeSessionAction({
        adminClient: mockAdminNull,
        userId: 'user-1',
        now: new Date('2026-12-02T10:00:00Z'),
        request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
        loadRecoveryFn: async () => null,
      }),
    (err) => err?.code === 'recovery_context_unavailable' && err?.statusCode === 503
  );
  assert.equal(mockAdminNull.tables.training_plan_adaptations[0].status, 'pending');
  assert.equal(mockAdminNull.tables.training_plan_sessions[1].target_distance_km, 8);
});

test('13. Verhaltenstest (H3): loadCoachInputContext filtert neuere Strava-only-Zeile heraus & nutzt echte Amazfit-Daten', async () => {
  const mockAdmin = createActionMockAdmin({
    running_coach_profiles: [
      {
        user_id: 'user-1',
        goal_type: 'marathon',
        goal_target_date: '2027-04-18',
        goal_target_time_sec: 13800,
        runs_per_week: 4,
        experience_level: 'intermediate',
        notes: null,
      },
    ],
    strava_activities: [
      {
        id: 'act-1',
        user_id: 'user-1',
        name: 'Morgenlauf',
        sport_type: 'Run',
        activity_category: 'running',
        activity_date: '2026-12-09',
        start_date: '2026-12-09T07:00:00Z',
        moving_time_sec: 3000,
        elapsed_time_sec: 3050,
        distance_m: 10000,
        total_elevation_gain_m: 60,
        average_pace_sec_per_km: 300,
        has_heartrate: true,
        average_heartrate: 145,
        max_heartrate: 165,
        is_manual: false,
        trainer: false,
        raw_summary: null,
      },
    ],
    daily_health_metrics: [
      // Neuere Strava-only-Zeile (2026-12-09) -> darf NICHT als Amazfit-Gesundheitsmessung zaehlen!
      {
        id: 'hm-strava-only',
        user_id: 'user-1',
        metric_date: '2026-12-09',
        resting_hr_bpm: null,
        hr_avg_bpm: null,
        sleep_total_minutes: null,
        sleep_score: null,
        stress_avg: null,
        spo2_avg_pct: null,
        steps: null,
        vo2_max: null,
        training_load: null,
        full_recovery_time_raw: null,
        hrv_rmssd_ms: null,
        data_sources: ['strava'],
        snapshot_count: 0,
        last_snapshot_id: null,
      },
      // Echte Amazfit-Zeile (2026-12-08) -> muss im Coach-Kontext ankommen!
      {
        id: 'hm-amazfit',
        user_id: 'user-1',
        metric_date: '2026-12-08',
        resting_hr_bpm: 47,
        hr_avg_bpm: 61,
        sleep_total_minutes: 465,
        sleep_score: 84,
        stress_avg: 28,
        spo2_avg_pct: 97,
        steps: 9400,
        vo2_max: 57,
        training_load: 280,
        full_recovery_time_raw: '16h',
        hrv_rmssd_ms: null,
        data_sources: ['zepp_os'],
        snapshot_count: 3,
        last_snapshot_id: 'snap-1',
      },
    ],
    hrv_daily_entries: [],
    hrv_measurements: [],
    recovery_checkins: [],
  });

  const ctx = await beCoachContext.loadCoachInputContext(
    mockAdmin,
    'user-1',
    new Date('2026-12-09T10:00:00Z')
  );

  assert.equal(ctx.healthStats.trackedDaysLast14Days, 1);
  assert.equal(ctx.healthStats.latestDate, '2026-12-08');
  assert.equal(ctx.healthStats.latestRestingHrBpm, 47);
  assert.equal(ctx.healthStats.latestSleepMinutes, 465);
  assert.equal(ctx.healthStats.latestVo2Max, 57);
  assert.equal(ctx.healthStats.latestTrainingLoad, 280);
});

test('14. Verhaltenstest (Evaluate-Projektion): isAmazfitHealthRow akzeptiert Projektion ohne kuenstliche null-Felder', () => {
  const stravaProjection = {
    metric_date: '2026-12-09',
    resting_hr_bpm: null,
    sleep_total_minutes: null,
    sleep_score: null,
    stress_avg: null,
    spo2_avg_pct: null,
    spo2_sample_count: 0,
    training_load: null,
    hrv_rmssd_ms: null,
    data_sources: ['strava'],
    snapshot_count: 0,
    last_snapshot_id: null,
  };
  const amazfitProjection = {
    ...stravaProjection,
    metric_date: '2026-12-08',
    resting_hr_bpm: 48,
    data_sources: ['zepp_os'],
    snapshot_count: 2,
  };

  assert.equal(beRecoveryContext.isAmazfitHealthRow(stravaProjection), false);
  assert.equal(beRecoveryContext.isAmazfitHealthRow(amazfitProjection), true);
  assert.equal(
    beRecoveryContext.filterAmazfitHealthRows([stravaProjection, amazfitProjection]).length,
    1
  );
});

test('15. Verhaltenstest (Evaluate): computeAdaptedNewWeekTargets verarbeitet longestRunKmLast8Weeks = null sauber', () => {
  const res = beCoachRules.computeAdaptedNewWeekTargets({
    plannedWeek: {
      weekNumber: 2,
      phase: 'base',
      weekType: 'build',
      targetWeeklyKm: 32,
      targetRunDays: 4,
      targetLongRunKm: 12,
      focusSummary: 'Grundlagenaufbau',
    },
    previousWeeks: [],
    fatigueAnalysis: null,
    profileNotes: null,
    avgWeeklyRunKm4Weeks: 0,
    runsLast28Days: 0,
    longestRunKmLast8Weeks: null,
    experienceLevel: 'intermediate',
    totalWeeks: 19,
  });

  assert.ok(res);
  assert.equal(typeof res.targetWeeklyKm, 'number');
  assert.ok(res.targetWeeklyKm > 0);
  assert.equal(res.allowQualityWorkouts, false);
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
  `\nErgebnis: ${passed}/${tests.length} Server-Recovery-Paritaetstests bestanden (${failed} fehlgeschlagen).`
);
if (failed > 0) {
  process.exit(1);
}
