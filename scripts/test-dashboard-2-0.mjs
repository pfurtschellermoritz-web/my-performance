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
const stravaSvc = loadTsModule('src/services/strava.ts', {
  '@/lib/supabase': { supabase: {} },
  'expo-web-browser': {},
  'expo-linking': {},
});
const runningCoachSvc = loadTsModule('src/services/running-coach.ts', {
  '@/lib/supabase': { supabase: {} },
  '@/services/strava': stravaSvc,
});
const fitnessTheme = loadTsModule('src/constants/fitness-theme.ts', {
  'react-native': { Platform: { select: (o) => o?.default ?? o?.ios ?? '' } },
});
const mockDashboard = loadTsModule('src/data/mock-dashboard.ts', {
  '@/constants/fitness-theme': fitnessTheme,
});
const dashboardVm = loadTsModule('src/data/dashboard-viewmodel.ts', {
  '@/constants/fitness-theme': fitnessTheme,
  '@/data/mock-dashboard': mockDashboard,
  '@/services/daily-health-metrics': dailyHealth,
  '@/services/running-coach': runningCoachSvc,
  '@/services/strava': stravaSvc,
});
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

function makeCoachSession(overrides) {
  return {
    id: 'sess-1',
    plan_id: 'plan-1',
    week_id: 'week-1',
    user_id: 'user-1',
    session_date: '2026-12-12',
    weekday: 'Sa',
    title: 'Lockerer Dauerlauf',
    workout_type: 'easy_run',
    workout_type_label: 'Lockerer Lauf',
    intensity: 'low',
    target_duration_min: 55,
    target_distance_km: 10,
    target_pace_range: '5:25–5:45 min/km',
    target_hr_hint: '135–145 bpm',
    notes: 'Ruhig anlaufen und entspannt bleiben.',
    plan_locked: false,
    status: 'open',
    completion_source: null,
    sync_uncertain: false,
    status_reason: null,
    manual_completed_at: null,
    manual_note: null,
    matched_strava_activity_id: null,
    actual_distance_km: null,
    actual_duration_min: null,
    actual_avg_pace_sec_per_km: null,
    actual_avg_hr: null,
    compliance_rating: null,
    created_at: '',
    updated_at: '',
    ...overrides,
  };
}

function makeActivePlanBundle(sessions, planOverrides = {}) {
  return {
    plan: {
      id: 'plan-1',
      user_id: 'user-1',
      status: 'active',
      plan_scope: 'marathon_block',
      start_date: '2026-12-07',
      end_date: '2027-04-18',
      total_weeks: 19,
      title: '19-Wochen-Marathonplan',
      summary: 'Strukturierter Aufbau',
      goal_type: 'marathon',
      goal_target_date: '2027-04-18',
      goal_target_time_sec: 13800,
      runs_per_week: 4,
      peak_weekly_km: 65,
      source_recommendation_id: null,
      last_evaluated_at: null,
      last_evaluated_strava_sync_at: null,
      last_evaluated_health_date: null,
      created_at: '',
      updated_at: '',
      ...planOverrides,
    },
    weeks: [
      {
        id: 'week-1',
        plan_id: 'plan-1',
        user_id: 'user-1',
        week_number: 1,
        start_date: '2026-12-07',
        end_date: '2026-12-13',
        phase: 'base',
        week_type: 'build',
        target_weekly_km: 38,
        target_run_days: 4,
        target_long_run_km: 14,
        focus_summary: 'Grundlagenausdauer & Rhythmus finden',
        is_detailed_generated: true,
        created_at: '',
        updated_at: '',
      },
    ],
    currentWeek: null,
    allSessions: sessions,
    currentWeekSessions: sessions,
    pendingAdaptation: null,
  };
}

test('5. KI-Laufcoach Dashboard-Karte: heutiger Trainingstag zeigt Datum, Einheit, Intensitaet & Beschreibung von heute', () => {
  const bundle = makeActivePlanBundle([
    makeCoachSession({
      id: 's-today',
      session_date: '2026-12-12',
      title: 'Aerober Dauerlauf',
      workout_type: 'easy_run',
      workout_type_label: 'Dauerlauf',
      intensity: 'moderate',
      target_distance_km: 10.5,
      target_duration_min: 55,
      notes: 'Konstantes aerobes Tempo halten.',
    }),
  ]);

  const res = dashboardVm.buildTodayCoachPlanPreview({
    activePlan: bundle,
    todayIso: '2026-12-12',
  });

  assert.equal(res.recommendation.badge, 'KI-LAUFCOACH · HEUTE (12.12.)');
  assert.equal(res.recommendation.workoutType, 'Woche 1 · Dauerlauf');
  assert.equal(res.recommendation.title, 'Aerober Dauerlauf');
  assert.match(res.recommendation.description, /Konstantes aerobes Tempo halten/);
  assert.deepEqual(res.recommendation.targets, [
    { label: 'Distanz', value: '10,5 km' },
    { label: 'Dauer', value: '55 Min.' },
    { label: 'Intensität', value: 'Moderat' },
  ]);
  assert.equal(res.coachHint, 'Aerober Dauerlauf');
});

test('6. KI-Laufcoach Dashboard-Karte: expliziter Ruhetag heute wird als Ruhetag angezeigt', () => {
  const bundle = makeActivePlanBundle([
    makeCoachSession({
      id: 's-rest',
      session_date: '2026-12-12',
      title: 'Geplanter Ruhetag',
      workout_type: 'rest',
      workout_type_label: 'Ruhetag',
      intensity: 'rest',
      target_distance_km: 0,
      target_duration_min: 0,
      target_pace_range: 'Kein Tempo-Ziel',
      target_hr_hint: null,
      notes: 'Beine erholen vor dem langen Sonntagslauf.',
    }),
  ]);

  const res = dashboardVm.buildTodayCoachPlanPreview({
    activePlan: bundle,
    todayIso: '2026-12-12',
  });

  assert.equal(res.recommendation.badge, 'KI-LAUFCOACH · HEUTE (12.12.)');
  assert.equal(res.recommendation.workoutType, 'Woche 1 · Ruhetag');
  assert.equal(res.recommendation.title, 'Geplanter Ruhetag');
  assert.match(res.recommendation.description, /Beine erholen/);
  assert.deepEqual(res.recommendation.targets, [
    { label: 'Einheit', value: 'Ruhetag' },
    { label: 'Intensität', value: 'Ruhetag' },
    { label: 'Fokus', value: 'Erholung' },
  ]);
});

test('7. KI-Laufcoach Dashboard-Karte: ohne aktiven Plan erscheint kein veralteter Eintrag', () => {
  const resNull = dashboardVm.buildTodayCoachPlanPreview({
    activePlan: null,
    todayIso: '2026-12-12',
  });
  assert.equal(resNull.recommendation.title, 'Kein aktiver Laufplan');
  assert.equal(resNull.coachHint, null);
  assert.doesNotMatch(resNull.recommendation.badge, /06\.12/);

  const archived = makeActivePlanBundle(
    [makeCoachSession({ session_date: '2026-12-12', title: 'Alter Lauf' })],
    { status: 'archived' }
  );
  const resArchived = dashboardVm.buildTodayCoachPlanPreview({
    activePlan: archived,
    todayIso: '2026-12-12',
  });
  assert.equal(resArchived.recommendation.title, 'Kein aktiver Laufplan');
  assert.equal(resArchived.coachHint, null);
});

test('8. KI-Laufcoach Dashboard-Karte: veralteter 06.12.-Eintrag sowie gestrige/morgige Einheit erscheinen nicht als heute', () => {
  const bundle = makeActivePlanBundle([
    makeCoachSession({
      id: 's-old-0612',
      session_date: '2026-12-06',
      title: 'Ruhetag vor Woche 1',
      workout_type: 'rest',
      intensity: 'rest',
    }),
    makeCoachSession({
      id: 's-yesterday',
      session_date: '2026-12-11',
      title: 'Gestriger Lauf',
    }),
    makeCoachSession({
      id: 's-tomorrow',
      session_date: '2026-12-13',
      title: 'Langer Sonntagslauf',
    }),
  ]);

  const res = dashboardVm.buildTodayCoachPlanPreview({
    activePlan: bundle,
    todayIso: '2026-12-12',
  });

  assert.equal(res.recommendation.badge, 'KI-LAUFCOACH · HEUTE (12.12.)');
  assert.equal(res.recommendation.title, 'Heute keine Einheit im Plan');
  assert.doesNotMatch(res.recommendation.description, /06\.12/);
  assert.doesNotMatch(res.recommendation.title, /Gestriger|Sonntagslauf|Woche 1/);
  assert.equal(res.coachHint, null);
});

test('9. KI-Laufcoach Dashboard-Karte: Europe/Vienna-Tageswechsel ueber Mitternacht & Vordergrund-Aktualisierung', () => {
  // 22:59 UTC am 12.12.2026 = 23:59 MEZ (12.12.); 23:01 UTC = 00:01 MEZ (13.12.)
  const beforeMidnightIso = stravaSvc.getTodayIsoVienna(new Date('2026-12-12T22:59:00Z'));
  const afterMidnightIso = stravaSvc.getTodayIsoVienna(new Date('2026-12-12T23:01:00Z'));
  assert.equal(beforeMidnightIso, '2026-12-12');
  assert.equal(afterMidnightIso, '2026-12-13');

  const bundle = makeActivePlanBundle([
    makeCoachSession({
      id: 's-12',
      session_date: '2026-12-12',
      title: 'Samstags-Ruhetag',
      workout_type: 'rest',
      intensity: 'rest',
      target_distance_km: 0,
      target_duration_min: 0,
      notes: 'Regeneration am Samstag.',
    }),
    makeCoachSession({
      id: 's-13',
      session_date: '2026-12-13',
      title: 'Langer Sonntagslauf 14 km',
      workout_type: 'long_run',
      workout_type_label: 'Langer Lauf',
      intensity: 'low',
      target_distance_km: 14,
      target_duration_min: 80,
      notes: 'Gleichmaessig locker im Grundlagenbereich.',
    }),
  ]);

  const resBefore = dashboardVm.buildTodayCoachPlanPreview({
    activePlan: bundle,
    todayIso: beforeMidnightIso,
  });
  const resAfter = dashboardVm.buildTodayCoachPlanPreview({
    activePlan: bundle,
    todayIso: afterMidnightIso,
  });

  assert.equal(resBefore.recommendation.badge, 'KI-LAUFCOACH · HEUTE (12.12.)');
  assert.equal(resBefore.recommendation.title, 'Samstags-Ruhetag');
  assert.equal(resAfter.recommendation.badge, 'KI-LAUFCOACH · HEUTE (13.12.)');
  assert.equal(resAfter.recommendation.title, 'Langer Sonntagslauf 14 km');
  assert.equal(resAfter.recommendation.targets[0].value, '14,0 km');

  // Pruefen, dass DashboardScreen dieselbe Datenquelle (fetchActiveAdaptivePlan) + AppState/Intervall nutzt
  const indexSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'app', '(tabs)', 'index.tsx'),
    'utf8'
  );
  assert.match(indexSrc, /fetchActiveAdaptivePlan/);
  assert.doesNotMatch(indexSrc, /fetchLatestRunningCoachRecommendations/);
  assert.match(indexSrc, /AppState\.addEventListener/);
  assert.match(indexSrc, /setInterval/);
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
