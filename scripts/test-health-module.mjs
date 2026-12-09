/**
 * Unit-Tests fuer My Performance 2.0 – AP 1.3: Health-Bereich (Vitalwerte & Aktivitaet).
 *
 * Prueft:
 * 1. Komplett leere Datenbasis (transparente Leerzustaende, keine erfundenen Werte)
 * 2. Strikte Trennung Amazfit vs. Strava (Strava-only-Zeilen werden niemals gezaehlt)
 * 3. Manuelle HRV-Datenquelle (nur hrv_daily_entries / hrv_measurements, isManual=true,
 *    ignoriert daily_health_metrics.hrv_rmssd_ms, Tageswert hat Vorrang vor Einzelmessungen)
 * 4. 7T-, 30T- und 90T-Verlaeufe mit echten null-Datenluecken (niemals 0!)
 * 5. Aktivitaet: Tagesuebersicht, Wochenuebersicht (Mo-So), Zielzaehlung & Verlauf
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
const healthVm = loadTsModule('src/data/health-viewmodel.ts', {
  '@/data/dashboard-summary-analytics': dashAnalytics,
  '@/services/daily-health-metrics': dailyHealth,
  '@/services/hrv-analytics': hrvAnalytics,
});

function makeAmazfitRow(date, overrides = {}) {
  return {
    id: `row-${date}`,
    user_id: 'user-1',
    metric_date: date,
    timezone: 'Europe/Vienna',
    resting_hr_bpm: 49,
    hr_avg_bpm: 64,
    hr_min_bpm: 44,
    hr_max_bpm: 148,
    hr_sample_count: 1200,
    sleep_total_minutes: 460,
    sleep_score: 84,
    sleep_deep_minutes: 95,
    sleep_rem_minutes: 100,
    sleep_light_minutes: 250,
    sleep_wake_minutes: 15,
    sleep_start_minute: 1380,
    sleep_end_minute: 420,
    nap_total_minutes: null,
    stress_avg: 31,
    stress_max: 68,
    stress_latest: 27,
    stress_sample_count: 24,
    spo2_avg_pct: 97.6,
    spo2_min_pct: 95,
    spo2_latest_pct: 98,
    spo2_sample_count: 14,
    steps: 9420,
    steps_target: 10000,
    calories_kcal: 640,
    calories_target_kcal: 600,
    vo2_max: 52,
    training_load: 75,
    full_recovery_time_raw: '16',
    hrv_rmssd_ms: null,
    hrv_source: null,
    strava_workout_count: null,
    strava_duration_sec: null,
    strava_distance_m: null,
    strava_elevation_gain_m: null,
    data_sources: ['zepp_os'],
    first_recorded_at: `${date}T06:30:00.000Z`,
    last_recorded_at: `${date}T19:15:00.000Z`,
    snapshot_count: 2,
    created_at: `${date}T06:30:00.000Z`,
    updated_at: `${date}T19:15:00.000Z`,
    ...overrides,
  };
}

function makeStravaOnlyRow(date) {
  return {
    id: `strava-row-${date}`,
    user_id: 'user-1',
    metric_date: date,
    timezone: 'Europe/Vienna',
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
    sleep_start_minute: null,
    sleep_end_minute: null,
    nap_total_minutes: null,
    stress_avg: null,
    stress_max: null,
    stress_latest: null,
    stress_sample_count: 0,
    spo2_avg_pct: null,
    spo2_min_pct: null,
    spo2_latest_pct: null,
    spo2_sample_count: 0,
    steps: null,
    steps_target: null,
    calories_kcal: null,
    calories_target_kcal: null,
    vo2_max: null,
    training_load: null,
    full_recovery_time_raw: null,
    hrv_rmssd_ms: null,
    hrv_source: null,
    strava_workout_count: 1,
    strava_duration_sec: 3200,
    strava_distance_m: 10200,
    strava_elevation_gain_m: 110,
    data_sources: ['strava'],
    first_recorded_at: `${date}T08:00:00.000Z`,
    last_recorded_at: `${date}T09:00:00.000Z`,
    snapshot_count: 0,
    created_at: `${date}T09:00:00.000Z`,
    updated_at: `${date}T09:00:00.000Z`,
  };
}

const tests = [];
const test = (name, run) => tests.push({ name, run });

test('1. Komplett leere Daten: alle Vitalwerte & Aktivitaet zeigen ehrlichen Leerzustand ohne 0-Werte', () => {
  const vm = healthVm.buildHealthViewModel({
    referenceDate: '2026-12-06',
    windowDays: 7,
    healthRows: [],
    hrvDataset: { dailyEntries: [], measurements: [] },
  });

  assert.equal(vm.vitals.amazfitDaysTotal, 0);
  for (const m of [
    vm.vitals.restingHr,
    vm.vitals.avgHr,
    vm.vitals.hrv,
    vm.vitals.spo2,
    vm.vitals.stress,
  ]) {
    assert.equal(m.hasData, false);
    assert.equal(m.latestValue, null);
    assert.equal(m.latestDisplay, '—');
    assert.equal(m.trackedDays, 0);
    assert.equal(m.gapDays, 7);
    assert.ok(m.points.every((p) => p.value === null));
  }

  assert.equal(vm.activity.hasAnyData, false);
  assert.equal(vm.activity.today.steps, null);
  assert.equal(vm.activity.today.calories, null);
  assert.equal(vm.activity.currentWeek.trackedDays, 0);
  assert.ok(vm.activity.currentWeek.dailyStepsBars.every((b) => b.value === null));
});

test('2. Strikte Trennung Amazfit vs. Strava: Strava-only-Zeilen verfaelschen weder Vitalwerte noch Aktivitaet', () => {
  const vm = healthVm.buildHealthViewModel({
    referenceDate: '2026-12-06',
    windowDays: 7,
    healthRows: [
      makeStravaOnlyRow('2026-12-06'),
      makeAmazfitRow('2026-12-05', { resting_hr_bpm: 51, steps: 11200, calories_kcal: 710 }),
    ],
    hrvDataset: { dailyEntries: [], measurements: [] },
  });

  assert.equal(vm.vitals.amazfitDaysTotal, 1);
  assert.equal(vm.vitals.restingHr.latestDateIso, '2026-12-05');
  assert.equal(vm.vitals.restingHr.latestValue, 51);
  assert.equal(vm.vitals.restingHr.trackedDays, 1);
  assert.equal(vm.vitals.restingHr.gapDays, 6);

  assert.equal(vm.activity.today.dateIso, '2026-12-05');
  assert.equal(vm.activity.today.isToday, false);
  assert.equal(vm.activity.today.steps, 11200);
});

test('3. Manuelle HRV-Datenquelle: eindeutig als manuell markiert, Tageswert vor Einzelmessung, ignoriert daily_health_metrics.hrv_rmssd_ms', () => {
  const vm = healthVm.buildHealthViewModel({
    referenceDate: '2026-12-06',
    windowDays: 30,
    healthRows: [
      makeAmazfitRow('2026-12-06', { hrv_rmssd_ms: 99.9 }), // darf NICHT verwendet werden!
    ],
    hrvDataset: {
      dailyEntries: [
        {
          id: 'd1',
          user_id: 'user-1',
          metric_date: '2026-12-06',
          rmssd_ms: 61.5,
          source: 'Zepp/Amazfit',
          entry_mode: 'manual_daily',
          notes: null,
          created_at: '2026-12-06T07:10:00.000Z',
          updated_at: '2026-12-06T07:10:00.000Z',
        },
      ],
      measurements: [
        {
          id: 'm1',
          user_id: 'user-1',
          metric_date: '2026-12-06',
          measured_time: '06:30:00',
          rmssd_ms: 55.0,
          source: 'Zepp/Amazfit',
          entry_mode: 'manual_measurement',
          notes: null,
          created_at: '2026-12-06T06:30:00.000Z',
          updated_at: '2026-12-06T06:30:00.000Z',
        },
        {
          id: 'm2',
          user_id: 'user-1',
          metric_date: '2026-12-04',
          measured_time: '06:45:00',
          rmssd_ms: 58.0,
          source: 'Zepp/Amazfit',
          entry_mode: 'manual_measurement',
          notes: null,
          created_at: '2026-12-04T06:45:00.000Z',
          updated_at: '2026-12-04T06:45:00.000Z',
        },
      ],
    },
  });

  assert.equal(vm.vitals.hrv.isManual, true);
  assert.equal(vm.vitals.hrv.sourceLabel, 'Manuell erfasst');
  assert.equal(vm.vitals.hrv.latestValue, 61.5); // Tageswert schlaegt 55.0 und ignoriert 99.9!
  assert.equal(vm.vitals.hrv.trackedDays, 2);
  assert.equal(vm.vitals.hrv.gapDays, 28);
  assert.equal(vm.vitals.hrv.points.length, 30);
});

test('4. 7T, 30T & 90T Verlaeufe: exakte Laenge und echte null-Luecken bei fehlenden Tagen', () => {
  const rows = [
    makeAmazfitRow('2026-12-06', { spo2_avg_pct: 98.0, stress_avg: 28 }),
    makeAmazfitRow('2026-12-02', { spo2_avg_pct: 97.2, stress_avg: 42 }),
  ];

  for (const win of [7, 30, 90]) {
    const vm = healthVm.buildHealthViewModel({
      referenceDate: '2026-12-06',
      windowDays: win,
      healthRows: rows,
      hrvDataset: { dailyEntries: [], measurements: [] },
    });

    assert.equal(vm.vitals.spo2.points.length, win);
    assert.equal(vm.vitals.spo2.trackedDays, 2);
    assert.equal(vm.vitals.spo2.gapDays, win - 2);
    assert.equal(vm.vitals.stress.points.length, win);
    assert.equal(vm.vitals.stress.extra.categoryLabel, 'Entspannt');
    assert.equal(vm.activity.history.steps.points.length, win);
  }
});

test('5. Aktivitaet Wochenuebersicht (Mo-So): Summen, Durchschnitt & Zielzaehlung korrekt', () => {
  const rows = [
    makeAmazfitRow('2026-12-06', { steps: 12000, steps_target: 10000, calories_kcal: 700 }),
    makeAmazfitRow('2026-12-04', { steps: 8000, steps_target: 10000, calories_kcal: 500 }),
    makeAmazfitRow('2026-11-29', { steps: 15000, steps_target: 10000, calories_kcal: 900 }), // Vorwoche
  ];

  const vm = healthVm.buildHealthViewModel({
    referenceDate: '2026-12-06',
    windowDays: 7,
    healthRows: rows,
    hrvDataset: { dailyEntries: [], measurements: [] },
  });

  assert.equal(vm.activity.currentWeek.weekRangeLabel, '30.11. – 06.12.');
  assert.equal(vm.activity.currentWeek.trackedDays, 2);
  assert.equal(vm.activity.currentWeek.stepsTotal, 20000);
  assert.equal(vm.activity.currentWeek.caloriesTotal, 1200);
  assert.equal(vm.activity.currentWeek.goalDaysEvaluated, 2);
  assert.equal(vm.activity.currentWeek.goalHitDays, 1);
  assert.equal(vm.activity.currentWeek.days.length, 7);
  // Fehlender Tag (z. B. Montag 30.11.) ist ehrlich '—'
  assert.equal(vm.activity.currentWeek.days[0].stepsDisplay, '—');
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
  `\nErgebnis: ${tests.length - failed}/${tests.length} Health-Modul-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
