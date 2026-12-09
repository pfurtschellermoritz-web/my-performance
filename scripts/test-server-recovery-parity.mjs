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
