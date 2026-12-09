/**
 * Unit-Tests fuer My Performance 2.0 Dashboard-Analytics (Phase 1, AP 1.2).
 * Prueft insbesondere: fehlende Daten, Strava-only-Filterung, Wochenuebersicht,
 * Wochenvergleich und VO2max-Sparklines ohne erfundene Messwerte.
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
  const stubRequire = (id) => (id in customStubs ? customStubs[id] : {});
  new Function('exports', 'require', 'module', transpiled.outputText)(
    mod.exports,
    stubRequire,
    mod
  );
  return mod.exports;
}

const dailyHealth = loadTsModule('src/services/daily-health-metrics.ts', {
  '@/lib/supabase': { supabase: {} },
});
const hrvAnalytics = loadTsModule('src/services/hrv-analytics.ts');
const dashAnalytics = loadTsModule('src/data/dashboard-summary-analytics.ts', {
  '@/services/daily-health-metrics': dailyHealth,
  '@/services/hrv-analytics': hrvAnalytics,
});

const tests = [];
const test = (name, run) => tests.push({ name, run });

test('1. Komplett leere Daten: stabil, keine erfundenen Werte, hasEnoughData=false', () => {
  const week = dashAnalytics.buildCurrentWeekTrainingSummary([], '2026-12-06');
  assert.equal(week.activityCount, 0);
  assert.equal(week.totalDistanceKm, 0);
  assert.equal(week.dailyBars.length, 7);
  assert.ok(week.dailyBars.every((b) => b.value === null));

  const comp = dashAnalytics.buildWeekOverWeekComparison([], [], '2026-12-06');
  assert.equal(comp.hasEnoughData, false);
  assert.equal(comp.metrics.length, 0);

  const sparks = dashAnalytics.buildDashboardSparklines([], '2026-12-06');
  assert.equal(sparks.latestVo2Max, null);
  assert.equal(sparks.vo2MaxDelta30d, null);
  assert.ok(sparks.sleep7d.every((p) => p.value === null));
  assert.ok(sparks.restingHr7d.every((p) => p.value === null));
  assert.ok(sparks.steps7d.every((p) => p.value === null));
});

test('2. Strava-only-Zeilen in daily_health_metrics werden strikt ausgefiltert', () => {
  const stravaOnlyRows = [
    {
      metric_date: '2026-12-06',
      data_sources: ['strava'],
      snapshot_count: 0,
      resting_hr_bpm: null,
      hr_avg_bpm: null,
      hr_min_bpm: null,
      hr_max_bpm: null,
      hr_sample_count: 0,
      sleep_total_minutes: null,
      sleep_score: null,
      sleep_deep_minutes: null,
      sleep_rem_minutes: null,
      sleep_light_minutes: null,
      sleep_wake_minutes: null,
      stress_avg: null,
      stress_max: null,
      stress_latest: null,
      stress_sample_count: 0,
      spo2_avg_pct: null,
      spo2_min_pct: null,
      spo2_latest_pct: null,
      spo2_sample_count: 0,
      steps: null,
      calories_kcal: null,
      vo2_max: null,
      training_load: null,
      full_recovery_time_raw: null,
      hrv_rmssd_ms: null,
    },
  ];

  const sparks = dashAnalytics.buildDashboardSparklines(stravaOnlyRows, '2026-12-06');
  assert.equal(sparks.latestVo2Max, null);
  assert.ok(sparks.sleep7d.every((p) => p.value === null));
});

test('3. Aktuelle Kalenderwoche (Mo-So): aggregiert Laeufe & Krafttraining korrekt ohne Kraft-Distanz', () => {
  const acts = [
    {
      activity_date: '2026-12-01',
      activity_category: 'running',
      moving_time_sec: 3000,
      distance_m: 10000,
      total_elevation_gain_m: 120,
    },
    {
      activity_date: '2026-12-03',
      activity_category: 'strength',
      moving_time_sec: 2700,
      distance_m: 0,
      total_elevation_gain_m: 0,
    },
    {
      // Vorwoche -> darf nicht mitgezaehlt werden
      activity_date: '2026-11-29',
      activity_category: 'running',
      moving_time_sec: 3600,
      distance_m: 12000,
      total_elevation_gain_m: 150,
    },
  ];

  const week = dashAnalytics.buildCurrentWeekTrainingSummary(acts, '2026-12-06');
  assert.equal(week.weekStartIso, '2026-11-30');
  assert.equal(week.weekEndIso, '2026-12-06');
  assert.equal(week.activityCount, 2);
  assert.equal(week.runCount, 1);
  assert.equal(week.strengthCount, 1);
  assert.equal(week.totalDistanceKm, 10);
  assert.equal(week.totalDurationSec, 5700);
  assert.equal(week.totalElevationM, 120);
});

test('4. Wochenvergleich & VO2max-Trend bei echten 14-Tage-Daten', () => {
  const makeRow = (date, sleepMin, rhr, steps, vo2) => ({
    metric_date: date,
    data_sources: ['zepp_os'],
    snapshot_count: 1,
    resting_hr_bpm: rhr,
    hr_avg_bpm: 62,
    hr_min_bpm: 45,
    hr_max_bpm: 140,
    hr_sample_count: 100,
    sleep_total_minutes: sleepMin,
    sleep_score: 82,
    sleep_deep_minutes: 90,
    sleep_rem_minutes: 95,
    sleep_light_minutes: 250,
    sleep_wake_minutes: 15,
    stress_avg: 30,
    stress_max: 60,
    stress_latest: 28,
    stress_sample_count: 12,
    spo2_avg_pct: 97.5,
    spo2_min_pct: 95,
    spo2_latest_pct: 98,
    spo2_sample_count: 8,
    steps,
    calories_kcal: 650,
    vo2_max: vo2,
    training_load: 72,
    full_recovery_time_raw: '18',
    hrv_rmssd_ms: null,
  });

  const rows = [
    makeRow('2026-12-06', 480, 48, 10000, 53),
    makeRow('2026-12-05', 460, 50, 9000, 53),
    makeRow('2026-11-28', 420, 52, 8000, 51),
    makeRow('2026-11-27', 420, 52, 8000, 51),
  ];

  const comp = dashAnalytics.buildWeekOverWeekComparison(rows, [], '2026-12-06');
  assert.equal(comp.hasEnoughData, true);
  assert.equal(comp.metrics.length, 3); // sleep, resting_hr, steps (no running km)

  const sparks = dashAnalytics.buildDashboardSparklines(rows, '2026-12-06');
  assert.equal(sparks.latestVo2Max, 53);
  assert.equal(sparks.vo2MaxDelta30d, 2);
});

let failed = 0;
for (const t of tests) {
  try {
    t.run();
    console.log(`PASS  ${t.name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${t.name}\n`, err);
  }
}

console.log(
  `\nErgebnis: ${tests.length - failed}/${tests.length} Dashboard-2.0-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
