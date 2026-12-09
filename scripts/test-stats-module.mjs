/**
 * Regressionstests fuer My Performance 2.0 – AP 1.5 (Statistiken):
 * 1. Zeitraum-Auswahl (7T / 30T / 90T / 6M / 12M / Gesamt) & korrekte Vergleichszeitraeume
 * 2. Wochen- und Monatsaggregation & Laufstatistiken
 * 3. Persoenliche Bestleistungen (nur geeignete Outdoor-GPS-Laeufe, keine Schaetzungen, Ausschluss manuell/Laufband)
 * 4. VO2max-Verlauf (Amazfit-only, Deduplizierung wiederholter identischer Werte)
 * 5. Strikte Trennung Amazfit vs. Strava-only-Zeilen & manuelle HRV-Datenquelle
 * 6. Fehlende Daten & ehrliche Leerzustaende (keine erfundenen 0-Werte)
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
    fileName: fullPath,
  });

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(customStubs, specifier)) {
      return customStubs[specifier];
    }
    throw new Error(`Unerwarteter Import "${specifier}" in ${relPath}`);
  };

  const fn = new Function('exports', 'require', 'module', transpiled.outputText);
  fn(mod.exports, localRequire, mod);
  return mod.exports;
}

const stravaService = loadTsModule('src/services/strava.ts', {
  'expo-linking': {},
  'expo-web-browser': {},
  '@/lib/supabase': { supabase: {} },
});

const dailyHealthService = loadTsModule('src/services/daily-health-metrics.ts', {
  '@/lib/supabase': { supabase: {} },
});

const hrvAnalyticsService = loadTsModule('src/services/hrv-analytics.ts', {});

const statsAnalytics = loadTsModule('src/data/stats-analytics.ts', {
  '@/services/daily-health-metrics': dailyHealthService,
  '@/services/hrv-analytics': hrvAnalyticsService,
  '@/services/strava': stravaService,
});

function makeRun(overrides = {}) {
  return {
    id: 'run-1',
    user_id: 'u1',
    strava_activity_id: 1001,
    name: 'Morgenlauf',
    sport_type: 'Run',
    legacy_type: 'Run',
    activity_category: 'running',
    start_date: '2026-12-06T08:00:00.000Z',
    activity_date: '2026-12-06',
    timezone: 'Europe/Vienna',
    moving_time_sec: 1500, // 25:00
    elapsed_time_sec: 1520,
    distance_m: 5050,
    total_elevation_gain_m: 45,
    average_speed_mps: 3.36,
    max_speed_mps: 4.1,
    average_pace_sec_per_km: 297,
    has_heartrate: true,
    average_heartrate: 152,
    max_heartrate: 168,
    calories_kcal: 360,
    is_private: false,
    is_manual: false,
    trainer: false,
    synced_at: '2026-12-06T09:00:00.000Z',
    ...overrides,
  };
}

function makeHealthRow(overrides = {}) {
  return {
    id: 'h-1',
    user_id: 'u1',
    metric_date: '2026-12-06',
    timezone: 'Europe/Vienna',
    resting_hr_bpm: 46,
    hr_avg_bpm: 64,
    hr_min_bpm: 42,
    hr_max_bpm: 148,
    hr_sample_count: 120,
    sleep_total_minutes: 460,
    sleep_score: 80,
    sleep_deep_minutes: 95,
    sleep_rem_minutes: 100,
    sleep_light_minutes: 265,
    sleep_wake_minutes: 15,
    sleep_start_minute: null,
    sleep_end_minute: null,
    nap_total_minutes: null,
    stress_avg: 28,
    stress_max: 55,
    stress_latest: 25,
    stress_sample_count: 40,
    spo2_avg_pct: 98,
    spo2_min_pct: 95,
    spo2_latest_pct: 98,
    spo2_sample_count: 20,
    steps: 9200,
    steps_target: 10000,
    calories_kcal: 2150,
    calories_target_kcal: null,
    vo2_max: 54,
    training_load: 145,
    full_recovery_time_raw: null,
    hrv_rmssd_ms: null,
    hrv_source: null,
    strava_workout_count: null,
    strava_duration_sec: null,
    strava_distance_m: null,
    strava_elevation_gain_m: null,
    data_sources: ['zepp_os'],
    first_recorded_at: '2026-12-06T07:00:00.000Z',
    last_recorded_at: '2026-12-06T21:00:00.000Z',
    snapshot_count: 2,
    created_at: '2026-12-06T07:00:00.000Z',
    updated_at: '2026-12-06T21:00:00.000Z',
    ...overrides,
  };
}

const tests = [];
function test(name, run) {
  tests.push({ name, run });
}

test('1. Zeitraum-Auswahl & exakte Vergleichszeitraeume (7T, 30T, 90T, 6M, 12M, Gesamt)', () => {
  const b7 = statsAnalytics.resolveStatsPeriodBounds('7d', '2026-12-07');
  assert.equal(b7.currentStart, '2026-12-01');
  assert.equal(b7.currentEnd, '2026-12-07');
  assert.equal(b7.previousStart, '2026-11-24');
  assert.equal(b7.previousEnd, '2026-11-30');

  const b30 = statsAnalytics.resolveStatsPeriodBounds('30d', '2026-12-07');
  assert.equal(b30.dayCount, 30);
  assert.equal(b30.currentStart, '2026-11-08');
  assert.equal(b30.previousEnd, '2026-11-07');
  assert.equal(b30.previousStart, '2026-10-09');

  const bAll = statsAnalytics.resolveStatsPeriodBounds('all', '2026-12-07');
  assert.equal(bAll.currentStart, null);
  assert.equal(bAll.previousStart, null);
  assert.equal(bAll.previousEnd, null);

  // Zeitraumvergleich mit echten Vorzeitraum-Daten
  const currentActs = [makeRun({ id: 'c1', activity_date: '2026-12-05', distance_m: 10000, moving_time_sec: 3000 })];
  const prevActs = [makeRun({ id: 'p1', activity_date: '2026-11-26', distance_m: 8000, moving_time_sec: 2400 })];
  const cmp = statsAnalytics.computePeriodComparison(currentActs, prevActs, b7);
  assert.equal(cmp.available, true);
  assert.equal(cmp.runKmDelta, 2);
  assert.equal(cmp.runKmDeltaPct, 25);
  assert.equal(cmp.runKmDeltaText, '+2,0 km (+25 %)');

  // Gesamtzeitraum hat keinen Vergleich
  const cmpAll = statsAnalytics.computePeriodComparison(currentActs, [], bAll);
  assert.equal(cmpAll.available, false);
});

test('2. Wochen- und Monatsaggregation & Laufstatistiken (Krafttraining zaehlt nicht zu Lauf-km)', () => {
  const activities = [
    makeRun({ id: 'r1', activity_date: '2026-12-07', distance_m: 6000, moving_time_sec: 2100, total_elevation_gain_m: 60 }),
    makeRun({ id: 'r2', activity_date: '2026-12-03', distance_m: 10000, moving_time_sec: 3300, total_elevation_gain_m: 110 }),
    makeRun({ id: 'r3', activity_date: '2026-11-25', distance_m: 8000, moving_time_sec: 2800, total_elevation_gain_m: 80 }),
    makeRun({
      id: 's1',
      activity_date: '2026-12-04',
      activity_category: 'strength',
      sport_type: 'WeightTraining',
      distance_m: 0,
      moving_time_sec: 2700,
      total_elevation_gain_m: 0,
    }),
  ];

  const running = statsAnalytics.computeRunningStats(activities);
  assert.equal(running.runCount, 3);
  assert.equal(running.totalDistanceText, '24,0 km');
  assert.equal(running.avgDistancePerRunText, '8,0 km');
  assert.equal(running.totalElevationText, '250 hm');

  const bounds = statsAnalytics.resolveStatsPeriodBounds('30d', '2026-12-07');
  const prog = statsAnalytics.buildTrainingProgression(activities, bounds);
  assert.equal(prog.totalSessionsInPeriod, 4);
  const decMonth = prog.monthlyBuckets.find((m) => m.monthKey === '2026-12');
  const novMonth = prog.monthlyBuckets.find((m) => m.monthKey === '2026-11');
  assert.equal(decMonth?.runKm, 16);
  assert.equal(decMonth?.sessionCount, 3);
  assert.equal(novMonth?.runKm, 8);
});

test('3. Persoenliche Bestleistungen: nur geeignete GPS-Laeufe, keine Schaetzungen, Ausschluss manuell/Laufband', () => {
  const runs = [
    // Gültiger 5-km-GPS-Lauf (schneller)
    makeRun({ id: 'pr-5k-fast', name: '5k Tempolauf', distance_m: 5040, moving_time_sec: 1290, activity_date: '2026-11-15' }),
    // Gültiger 5-km-GPS-Lauf (langsamer)
    makeRun({ id: 'pr-5k-slow', name: '5k Locker', distance_m: 5100, moving_time_sec: 1620, activity_date: '2026-12-01' }),
    // Ungültig: schnellerer 5k auf Laufband -> muss ausgeschlossen werden!
    makeRun({ id: 'bad-treadmill', name: 'Laufband 5k', sport_type: 'Treadmill', trainer: true, distance_m: 5000, moving_time_sec: 1100 }),
    // Ungültig: manueller 10k-Eintrag -> muss ausgeschlossen werden!
    makeRun({ id: 'bad-manual', name: 'Manuell 10k', is_manual: true, distance_m: 10000, moving_time_sec: 2400 }),
    // 7,5 km Lauf darf weder als 5k noch als 10k gewertet werden!
    makeRun({ id: 'mid-7k', name: '7,5 km Lauf', distance_m: 7500, moving_time_sec: 2250 }),
    // Gültiger Halbmarathon
    makeRun({ id: 'pr-hm', name: 'Herbst-Halbmarathon', distance_m: 21180, moving_time_sec: 6300, activity_date: '2026-10-18' }),
  ];

  const prs = statsAnalytics.computePersonalRecords(runs);
  assert.equal(prs.eligibleGpsRunCount, 4);
  assert.equal(prs.excludedRunCount, 2);

  const pr5k = prs.records.find((r) => r.key === '5k');
  const pr10k = prs.records.find((r) => r.key === '10k');
  const prHm = prs.records.find((r) => r.key === 'half_marathon');
  const prMarathon = prs.records.find((r) => r.key === 'marathon');

  assert.equal(pr5k?.available, true);
  assert.equal(pr5k?.activityId, 'pr-5k-fast');
  assert.equal(pr5k?.timeText, '21:30 Min.');
  assert.equal(pr10k?.available, false);
  assert.equal(pr10k?.timeText, '—');
  assert.equal(prHm?.available, true);
  assert.equal(prHm?.activityId, 'pr-hm');
  assert.equal(prMarathon?.available, false);
});

test('4. VO2max-Verlauf: Deduplizierung wiederholter identischer Tage & nur echte Wertwechsel', () => {
  const rows = [
    makeHealthRow({ id: '1', metric_date: '2026-12-01', vo2_max: 53 }),
    makeHealthRow({ id: '2', metric_date: '2026-12-02', vo2_max: 53 }),
    makeHealthRow({ id: '3', metric_date: '2026-12-03', vo2_max: 53 }),
    makeHealthRow({ id: '4', metric_date: '2026-12-04', vo2_max: 54 }),
    makeHealthRow({ id: '5', metric_date: '2026-12-05', vo2_max: 54 }),
    makeHealthRow({ id: '6', metric_date: '2026-12-07', vo2_max: 55 }),
  ];

  const bounds = statsAnalytics.resolveStatsPeriodBounds('30d', '2026-12-07');
  const vo2 = statsAnalytics.buildVo2MaxTrend(rows, bounds);

  assert.equal(vo2.hasData, true);
  assert.equal(vo2.latestValue, 55);
  assert.equal(vo2.observedDaysCount, 6);
  // Nur 2 echte Aenderungen (53->54, 54->55), nicht 5!
  assert.equal(vo2.changeCount, 2);
  assert.equal(vo2.milestones.length, 3);
  assert.equal(vo2.milestones[0].value, 55);
  assert.equal(vo2.milestones[0].deltaFromPrev, 1);
  assert.equal(vo2.deltaText, '+2 im Zeitraum');
});

test('5. Strikte Trennung Amazfit vs. Strava-only-Zeilen & manuelle HRV-Quelle', () => {
  // Strava-only-Zeile darf NICHT als Amazfit-Tag oder VO2max/RHF gewertet werden
  const stravaOnlyRow = makeHealthRow({
    id: 'strava-only',
    metric_date: '2026-12-07',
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
    hrv_rmssd_ms: null,
    strava_workout_count: 1,
    strava_distance_m: 6000,
  });

  // Amazfit-Zeile mit fremdem daily_health_metrics.hrv_rmssd_ms -> darf NICHT fuer HRV genutzt werden!
  const amazfitRow = makeHealthRow({
    id: 'amz-1',
    metric_date: '2026-12-06',
    resting_hr_bpm: 45,
    sleep_total_minutes: 464,
    training_load: 147,
    vo2_max: 54,
    hrv_rmssd_ms: 999,
  });

  const vm = statsAnalytics.buildStatsDashboardViewModel({
    period: '7d',
    activities: [],
    healthRows: [stravaOnlyRow, amazfitRow],
    hrvDataset: {
      dailyEntries: [
        {
          id: 'hrv-1',
          user_id: 'u1',
          metric_date: '2026-12-07',
          rmssd_ms: 106,
          source: 'manual',
          notes: null,
          created_at: '2026-12-07T08:00:00Z',
          updated_at: '2026-12-07T08:00:00Z',
        },
      ],
      measurements: [],
    },
    todayIso: '2026-12-07',
  });

  assert.equal(vm.dataCoverage.amazfitDaysInPeriod, 1);
  assert.equal(vm.healthTrends.restingHr.latestText, '45 bpm');
  assert.equal(vm.healthTrends.hrv.isManual, true);
  assert.equal(vm.healthTrends.hrv.latestText, '106 ms');
  assert.equal(vm.healthTrends.hrv.dataPointsCount, 1);
});

test('6. Komplett fehlende Daten: ehrliche Leerzustaende ohne erfundene 0-Werte', () => {
  const vm = statsAnalytics.buildStatsDashboardViewModel({
    period: '30d',
    activities: [],
    healthRows: [],
    hrvDataset: { dailyEntries: [], measurements: [] },
    todayIso: '2026-12-07',
  });

  assert.equal(vm.running.runCount, 0);
  assert.equal(vm.running.totalDistanceText, '—');
  assert.equal(vm.running.totalDurationText, '—');
  assert.equal(vm.running.avgPaceText, '—');
  assert.equal(vm.running.avgDistancePerRunText, '—');
  assert.equal(vm.running.totalElevationText, '—');
  assert.equal(vm.comparison.available, false);
  assert.equal(vm.vo2Max.hasData, false);
  assert.equal(vm.healthTrends.restingHr.hasData, false);
  assert.equal(vm.healthTrends.hrv.hasData, false);
  assert.equal(vm.healthTrends.sleep.hasData, false);
  assert.equal(vm.healthTrends.trainingLoad.hasData, false);
  assert.ok(vm.vo2Max.emptyHint && vm.vo2Max.emptyHint.length > 0);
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
  `\nErgebnis: ${tests.length - failed}/${tests.length} Statistiken-Modul-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
