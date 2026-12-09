/**
 * Automatisierte Tests fuer das Recovery Dashboard ViewModel (Phase 3.4 – Schritt 1).
 *
 * Prueft alle Pflicht-Szenarien:
 * 1.  Aktueller Recovery Score (Status, Konfidenz, Datenqualitaet, Transparenzhinweis)
 * 2.  7-Tage-Verlauf (chronologisch)
 * 3.  30-Tage-Verlauf (chronologisch)
 * 4.  90-Tage-Verlauf inkl. 30T-Baseline-Vorlauf
 * 5.  Historische Baselines & keine Zukunftsdaten
 * 6.  Datenluecken (null statt 0!)
 * 7.  Dynamische Gewichtung (targetWeightPct vs. effectiveWeightPct & pointsContribution)
 * 8.  HRV-Daten (Tageswert, Baseline, Einzelmessungen)
 * 9.  Schlafdaten (Dauer, Score, reale Schlafphasen ohne Schaetzung)
 * 10. Ruhepuls (Baseline, MAD, keine allgemeinen Grenzwerte)
 * 11. Training Load & Strava ohne Doppelzaehlung
 * 12. Check-in-Uebersteuerungen REST & LOW (aktuell & historisch)
 * 13. Fehlende Messwerte (leeres Dataset)
 * 14. Nachtraeglich ergaenzte historische Werte (rueckwirkende Aktualisierung)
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

const fitnessThemeStub = {
  FitnessColors: {
    recoveryGreen: '#16E07B',
    recoveryGreenSoft: 'rgba(22, 224, 123, 0.12)',
    recoveryYellow: '#F5B731',
    recoveryYellowSoft: 'rgba(245, 183, 49, 0.12)',
    recoveryRed: '#FF4D5E',
    recoveryRedSoft: 'rgba(255, 77, 94, 0.12)',
    sleepDeep: '#6C7BFF',
    sleepRem: '#4CC9F0',
    sleepLight: '#64748B',
    sleepAwake: '#FF8A5B',
    textMuted: '#5C6678',
    surfaceElevated: '#13171F',
  },
  getRecoveryColor: (s) => (s >= 67 ? '#16E07B' : s >= 34 ? '#F5B731' : '#FF4D5E'),
  getRecoverySoftColor: (s) => (s >= 67 ? 'green-soft' : s >= 34 ? 'yellow-soft' : 'red-soft'),
  getRecoveryLabel: (s) => (s >= 67 ? 'OPTIMAL' : s >= 34 ? 'MODERAT' : 'NIEDRIG'),
};

const dailyHealth = loadTsModule('src/services/daily-health-metrics.ts', {
  '@/lib/supabase': { supabase: {} },
});
const hrvAnalytics = loadTsModule('src/services/hrv-analytics.ts');
const recoveryEngine = loadTsModule('src/services/recovery-engine.ts', {
  '@/services/hrv-analytics': hrvAnalytics,
});
const recoveryCheckIns = loadTsModule('src/services/recovery-checkins.ts', {
  '@/lib/supabase': { supabase: {} },
  '@/services/hrv-analytics': hrvAnalytics,
  '@/services/recovery-engine': recoveryEngine,
  '@/services/strava': { getTodayIsoVienna: () => '2026-12-02' },
});
const recoveryVm = loadTsModule('src/data/recovery-viewmodel.ts', {
  '@/constants/fitness-theme': fitnessThemeStub,
  '@/services/daily-health-metrics': dailyHealth,
  '@/services/hrv-analytics': hrvAnalytics,
  '@/services/recovery-checkins': recoveryCheckIns,
  '@/services/recovery-engine': recoveryEngine,
  '@/services/strava': { getTodayIsoVienna: () => '2026-12-02' },
});
const recoveryStore = loadTsModule('src/context/recovery-data-store.ts');
const coachRecoveryVm = loadTsModule('src/data/coach-recovery-viewmodel.ts', {
  '@/constants/fitness-theme': fitnessThemeStub,
});

function makeHealthRow(metricDate, overrides = {}) {
  return {
    id: `h-${metricDate}`,
    user_id: 'u1',
    metric_date: metricDate,
    timezone: 'Europe/Vienna',
    resting_hr_bpm: 50,
    hr_avg_bpm: 62,
    hr_min_bpm: 45,
    hr_max_bpm: 145,
    hr_sample_count: 1000,
    sleep_total_minutes: 465,
    sleep_score: 84,
    sleep_deep_minutes: 95,
    sleep_rem_minutes: 90,
    sleep_light_minutes: 260,
    sleep_wake_minutes: 20,
    sleep_start_minute: 1380,
    sleep_end_minute: 425,
    nap_total_minutes: null,
    stress_avg: 30,
    stress_max: 58,
    stress_latest: 28,
    stress_sample_count: 24,
    spo2_avg_pct: 97.6,
    spo2_min_pct: 95,
    spo2_latest_pct: 98,
    spo2_sample_count: 16,
    steps: 9800,
    steps_target: 10000,
    calories_kcal: 640,
    calories_target_kcal: 600,
    vo2_max: 52,
    training_load: 70,
    full_recovery_time_raw: '20',
    hrv_rmssd_ms: null,
    hrv_source: null,
    strava_workout_count: null,
    strava_duration_sec: null,
    strava_distance_m: null,
    strava_elevation_gain_m: null,
    data_sources: ['zepp_os'],
    first_recorded_at: `${metricDate}T07:00:00Z`,
    last_recorded_at: `${metricDate}T21:00:00Z`,
    snapshot_count: 2,
    created_at: `${metricDate}T07:00:00Z`,
    updated_at: `${metricDate}T21:00:00Z`,
    ...overrides,
  };
}

function makeHrvDaily(metricDate, rmssdMs) {
  return {
    id: `hrv-${metricDate}`,
    user_id: 'u1',
    metric_date: metricDate,
    rmssd_ms: rmssdMs,
    source: 'Zepp/Amazfit',
    entry_mode: 'manual_daily',
    created_at: `${metricDate}T07:00:00Z`,
    updated_at: `${metricDate}T07:00:00Z`,
  };
}

function makeStravaActivity(activityDate, idNum, category = 'running') {
  return {
    id: `strava-${idNum}`,
    user_id: 'u1',
    strava_activity_id: idNum,
    name: category === 'running' ? 'Dauerlauf' : 'Krafttraining',
    sport_type: category === 'running' ? 'Run' : 'WeightTraining',
    legacy_type: category === 'running' ? 'Run' : 'WeightTraining',
    activity_category: category,
    start_date: `${activityDate}T07:30:00Z`,
    activity_date: activityDate,
    timezone: 'Europe/Vienna',
    moving_time_sec: 3600,
    elapsed_time_sec: 3660,
    distance_m: category === 'running' ? 10500 : 0,
    total_elevation_gain_m: category === 'running' ? 85 : 0,
    average_speed_mps: 2.9,
    max_speed_mps: 3.6,
    average_pace_sec_per_km: 343,
    has_heartrate: true,
    average_heartrate: 148,
    max_heartrate: 168,
    calories_kcal: 680,
    is_private: false,
    is_manual: false,
    trainer: false,
    synced_at: `${activityDate}T09:00:00Z`,
  };
}

function makeCheckIn(metricDate, overrides = {}) {
  return {
    id: `chk-${metricDate}`,
    user_id: 'u1',
    metric_date: metricDate,
    timezone: 'Europe/Vienna',
    feeling_level: 4,
    soreness_level: 0,
    has_pain: false,
    pain_area: null,
    feels_sick: false,
    notes: null,
    created_at: `${metricDate}T08:00:00Z`,
    updated_at: `${metricDate}T08:00:00Z`,
    ...overrides,
  };
}

function buildLongHistory(refDate, totalDays) {
  const healthRows = [];
  const dailyEntries = [];
  for (let i = 0; i < totalDays; i += 1) {
    const d = hrvAnalytics.shiftIsoDate(refDate, -i);
    healthRows.push(makeHealthRow(d));
    dailyEntries.push(makeHrvDaily(d, 60));
  }
  return { healthRows, hrvDataset: { dailyEntries, measurements: [] } };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1 & 2. Aktueller Recovery Score, 7-Tage-Verlauf & Transparenzhinweis', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 25);

  const vm = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
    lastUpdatedAt: '2026-12-02T08:30:00Z',
  });

  assert.equal(vm.hero.status, 'ready');
  assert.equal(vm.hero.confidence, 'high');
  assert.equal(vm.hero.coveragePct, 100);
  assert.ok(vm.hero.score !== null && vm.hero.score >= 70 && vm.hero.score <= 90);
  assert.equal(vm.trend.windowDays, 7);
  assert.equal(vm.trend.points.length, 7);
  assert.equal(vm.trend.points[0].metricDate, '2026-11-26');
  assert.equal(vm.trend.points[6].metricDate, '2026-12-02');
  assert.equal(vm.trend.isRetroactivelyCalculated, true);
  assert.equal(vm.trend.transparencyNote, recoveryVm.RECOVERY_HISTORICAL_TRANSPARENCY_NOTE);
});

test('3 & 4. 30-Tage- und 90-Tage-Verlauf inkl. 30T-Baseline-Vorlauf', () => {
  const refDate = '2026-12-02';
  // 125 Tage Historie -> 90T-Verlauf hat auch am Tag -90 volle 30T-Baselines
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 125);

  const vm30 = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 30,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  assert.equal(vm30.trend.points.length, 30);
  assert.equal(vm30.trend.validDays, 30);
  assert.equal(vm30.trend.gapDays, 0);

  const vm90 = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 90,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  assert.equal(vm90.trend.points.length, 90);
  assert.equal(vm90.trend.validDays, 90);
  assert.equal(vm90.trend.points[0].metricDate, hrvAnalytics.shiftIsoDate(refDate, -89));
  assert.equal(vm90.trend.points[89].metricDate, refDate);
});

test('5. Historische Baselines & keine Zukunftsdaten-Kontamination', () => {
  const refDate = '2026-12-02';
  const targetDay = '2026-11-28';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 35);

  const vmBefore = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  const scoreBefore = vmBefore.trend.points.find((p) => p.metricDate === targetDay).score;

  // Zukuenftige Extremwerte NACH targetDay (am 2026-11-30, 2026-12-01, 2026-12-02)
  const mutatedHealth = healthRows.map((r) =>
    r.metric_date > targetDay ? { ...r, resting_hr_bpm: 95, sleep_total_minutes: 180, training_load: 250 } : r
  );
  const mutatedHrv = {
    dailyEntries: hrvDataset.dailyEntries.map((e) =>
      e.metric_date > targetDay ? { ...e, rmssd_ms: 150 } : e
    ),
    measurements: [],
  };

  const vmAfter = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows: mutatedHealth,
    hrvDataset: mutatedHrv,
    stravaActivities: [],
    checkInRows: [],
  });
  const scoreAfter = vmAfter.trend.points.find((p) => p.metricDate === targetDay).score;

  // Tag 2026-11-28 darf von spaeteren Kalendertagen absolut nicht beeinflusst werden!
  assert.equal(scoreAfter, scoreBefore);
});

test('6. Datenluecken werden als null/isGap dargestellt (niemals 0!)', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 25);

  // Entferne alle Daten fuer 2026-11-30
  const withGapHealth = healthRows.filter((r) => r.metric_date !== '2026-11-30');
  const withGapHrv = {
    dailyEntries: hrvDataset.dailyEntries.filter((e) => e.metric_date !== '2026-11-30'),
    measurements: [],
  };

  const vm = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows: withGapHealth,
    hrvDataset: withGapHrv,
    stravaActivities: [],
    checkInRows: [],
  });

  const gapPoint = vm.trend.points.find((p) => p.metricDate === '2026-11-30');
  assert.equal(gapPoint.score, null);
  assert.equal(gapPoint.isGap, true);
  assert.equal(vm.trend.gapDays, 1);

  const sleepGap = vm.sleep.points.find((p) => p.metricDate === '2026-11-30');
  assert.equal(sleepGap.value, null);
  assert.equal(sleepGap.isGap, true);
});

test('7. Dynamische Gewichtung unterscheidet Zielgewicht vs. effektives Gewicht', () => {
  const refDate = '2026-12-02';
  const { healthRows } = buildLongHistory(refDate, 20);
  // Keine HRV -> verbleibende 70% muessen auf 100% effektiv renormalisiert werden
  const vm = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [],
  });

  const hrvF = vm.factors.find((f) => f.key === 'hrv');
  const sleepF = vm.factors.find((f) => f.key === 'sleep');
  const rhrF = vm.factors.find((f) => f.key === 'restingHr');

  assert.equal(hrvF.targetWeightPct, 30);
  assert.equal(hrvF.effectiveWeightPct, 0);
  assert.equal(hrvF.pointsContribution, 0);

  // Schlaf: Ziel 30%, effektiv 30/70 = 43%
  assert.equal(sleepF.targetWeightPct, 30);
  assert.equal(sleepF.effectiveWeightPct, 43);
  assert.ok(sleepF.pointsContribution > 0);

  // Ruhepuls: Ziel 20%, effektiv 20/70 = 29%
  assert.equal(rhrF.targetWeightPct, 20);
  assert.equal(rhrF.effectiveWeightPct, 29);
});

test('8, 9 & 10. HRV, Schlaf (inkl. realer Phasen ohne Schaetzung) & Ruhepuls', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 20);
  // Einzelmessungen am aktuellen Tag ergaenzen
  hrvDataset.measurements = [
    {
      id: 'm1',
      user_id: 'u1',
      metric_date: refDate,
      measured_time: '07:00',
      rmssd_ms: 58,
      source: 'Zepp/Amazfit',
      entry_mode: 'manual_measurement',
      created_at: '',
      updated_at: '',
    },
  ];

  const vm = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });

  assert.equal(vm.hrv.hasData, true);
  assert.equal(vm.hrv.baselineStatus, 'ready');
  assert.equal(vm.hrv.latestMeasurements.length, 1);

  assert.equal(vm.sleep.hasData, true);
  assert.equal(vm.sleep.phasesAvailable, true);
  assert.equal(vm.sleep.phases.length, 4);

  assert.equal(vm.restingHr.hasData, true);
  assert.equal(vm.restingHr.baselineStatus, 'ready');
  assert.equal(vm.restingHr.baselineBpm, 50);

  // Pruefen, dass fehlende Schlafphasen NICHT geschaetzt werden
  const noPhasesRows = healthRows.map((r) =>
    r.metric_date === refDate
      ? { ...r, sleep_deep_minutes: null, sleep_rem_minutes: null, sleep_light_minutes: null, sleep_wake_minutes: null }
      : r
  );
  const vmNoPhases = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows: noPhasesRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  assert.equal(vmNoPhases.sleep.phasesAvailable, false);
  assert.equal(vmNoPhases.sleep.phases.length, 0);
});

test('11. Training Load & Strava ohne Doppelzaehlung', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 20);
  const stravaActs = [
    makeStravaActivity('2026-12-01', 1, 'running'),
    makeStravaActivity('2026-11-29', 2, 'strength'),
  ];

  const vmAmazfit = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: stravaActs,
    checkInRows: [],
  });
  // Amazfit Load Baseline aktiv -> sourceUsed = 'amazfit' (keine Doppelzaehlung mit Strava!)
  assert.equal(vmAmazfit.trainingLoad.sourceUsed, 'amazfit');
  assert.equal(vmAmazfit.trainingLoad.stravaSummary.activityCount, 2);
  assert.equal(vmAmazfit.trainingLoad.stravaSummary.runCount, 1);
  assert.equal(vmAmazfit.trainingLoad.stravaSummary.strengthCount, 1);

  const vmWithoutStrava = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  assert.equal(vmAmazfit.hero.score, vmWithoutStrava.hero.score);
});

test('12. Check-in-Uebersteuerungen REST & LOW (heute & historisch)', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 20);

  const vmPain = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [
      makeCheckIn(refDate, { has_pain: true, pain_area: 'Knie rechts' }),
      makeCheckIn('2026-11-30', { soreness_level: 2 }),
    ],
  });

  assert.equal(vmPain.hero.recommendedIntensity, 'rest');
  assert.equal(vmPain.checkIn.safetyOverrideActive, true);
  assert.equal(
    vmPain.trend.points.find((p) => p.metricDate === '2026-11-30').safetyOverrideActive,
    true
  );

  const vmLow = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [makeCheckIn(refDate, { soreness_level: 3 })],
  });
  assert.equal(vmLow.hero.recommendedIntensity, 'low');
});

test('13. Fehlende Messwerte (komplett leeres Dataset)', () => {
  const vm = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: '2026-12-02',
    windowDays: 7,
    healthRows: [],
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [],
  });

  assert.equal(vm.hero.score, null);
  assert.equal(vm.hero.status, 'insufficient_data');
  assert.equal(vm.hero.recommendedIntensity, 'unknown');
  assert.equal(vm.trend.validDays, 0);
  assert.equal(vm.trend.gapDays, 7);
  assert.equal(vm.hrv.hasData, false);
  assert.equal(vm.sleep.hasData, false);
  assert.equal(vm.restingHr.hasData, false);
  assert.equal(vm.trainingLoad.sourceUsed, 'none');
});

test('14. Nachtraeglich ergaenzte historische Werte aktualisieren Verlauf rueckwirkend', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 25);

  // Zuerst fehlt 2026-11-29 komplett
  const withoutNov29 = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows: healthRows.filter((r) => r.metric_date !== '2026-11-29'),
    hrvDataset: {
      dailyEntries: hrvDataset.dailyEntries.filter((e) => e.metric_date !== '2026-11-29'),
      measurements: [],
    },
    stravaActivities: [],
    checkInRows: [],
  });
  assert.equal(
    withoutNov29.trend.points.find((p) => p.metricDate === '2026-11-29').score,
    null
  );

  // Nach nachtraeglicher Ergaenzung von 2026-11-29 wird der historische Score rueckwirkend berechnet
  const withNov29 = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  const nov29Score = withNov29.trend.points.find((p) => p.metricDate === '2026-11-29').score;
  assert.ok(nov29Score !== null && nov29Score >= 70);
  assert.equal(withNov29.trend.isRetroactivelyCalculated, true);
});

test('15. Phase 3.4 Schritt 3: Dashboard-Kreis & Recovery-Tab zeigen exakt denselben Score, Status, Farbe & Aussagekraft (inkl. limited vorlaeufig)', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 25);

  // Fall A: Hohe Aussagekraft (100% Abdeckung)
  const vmHigh = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  const ringHigh = recoveryVm.buildDashboardRecoveryRingData(vmHigh.hero);

  assert.equal(ringHigh.state, 'ready');
  assert.equal(ringHigh.score, vmHigh.hero.score);
  assert.equal(ringHigh.valueText, String(Math.round(vmHigh.hero.score)));
  assert.equal(ringHigh.ringColor, vmHigh.hero.ringColor);
  assert.equal(ringHigh.confidence, vmHigh.hero.confidence);
  assert.equal(ringHigh.confidence, 'high');
  assert.equal(ringHigh.isProvisional, false);
  assert.equal(ringHigh.confidenceText, 'Hoch');

  // Fall B: Eingeschraenkte Aussagekraft (limited < 50% Abdeckung) -> echter Score, klar vorlaeufig, Intensitaet max moderate
  // 14 Vortage fuer Training-Load-Baseline + heute Schlaf (30%) & Training Load (15%) = 45% Abdeckung (< 50% -> limited)
  const limitedHistory = [];
  for (let i = 15; i >= 1; i -= 1) {
    limitedHistory.push(
      makeHealthRow(hrvAnalytics.shiftIsoDate(refDate, -i), {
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
  const vmLimited = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows: limitedHistory,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [],
  });
  const ringLimited = recoveryVm.buildDashboardRecoveryRingData(vmLimited.hero);

  assert.equal(vmLimited.hero.confidence, 'limited');
  assert.equal(vmLimited.hero.recommendedIntensity, 'moderate');
  assert.equal(ringLimited.state, 'ready');
  assert.equal(ringLimited.score, vmLimited.hero.score);
  assert.equal(ringLimited.ringColor, vmLimited.hero.ringColor);
  assert.equal(ringLimited.confidence, 'limited');
  assert.equal(ringLimited.isProvisional, true);
  assert.equal(ringLimited.innerSubText, 'VORLÄUFIG');
  assert.ok(ringLimited.confidenceText.includes('Vorläufig'));
  assert.equal(ringLimited.recommendedIntensity, 'moderate');
});

test('16. Phase 3.4 Schritt 3: insufficient zeigt keinen erfundenen Score & Sicherheits-Overrides bleiben unveraendert', () => {
  const refDate = '2026-12-02';
  const vmEmpty = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows: [],
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [],
  });
  const ringEmpty = recoveryVm.buildDashboardRecoveryRingData(vmEmpty.hero);

  assert.equal(ringEmpty.state, 'insufficient');
  assert.equal(ringEmpty.score, null);
  assert.equal(ringEmpty.progress, null);
  assert.equal(ringEmpty.valueText, '—');
  assert.equal(ringEmpty.isPlaceholder, true);
  assert.equal(ringEmpty.statusText, 'Datenbasis unzureichend');
  assert.equal(ringEmpty.recommendedIntensity, 'unknown');

  // Sicherheits-Override bei hohem Score: Schmerz -> rest, Muskelkater -> low
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 25);
  const vmPain = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [makeCheckIn(refDate, { has_pain: true, pain_area: 'Knie' })],
  });
  const ringPain = recoveryVm.buildDashboardRecoveryRingData(vmPain.hero);
  assert.equal(ringPain.score, vmPain.hero.score);
  assert.equal(ringPain.safetyOverrideActive, true);
  assert.equal(ringPain.recommendedIntensity, 'rest');
  assert.equal(ringPain.innerSubText, 'PAUSE');

  const vmSore = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [makeCheckIn(refDate, { soreness_level: 3 })],
  });
  const ringSore = recoveryVm.buildDashboardRecoveryRingData(vmSore.hero);
  assert.equal(ringSore.safetyOverrideActive, true);
  assert.equal(ringSore.recommendedIntensity, 'low');
  assert.equal(ringSore.innerSubText, 'NIEDRIG');
});

test('17. Phase 3.4 Schritt 3: HRV-Eingabe, Check-in & Amazfit-Sync aktualisieren Dashboard-Kreis synchron', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 25);

  // 1) Vor heutigem Amazfit-Sync (nur Vortage vorhanden) -> insufficient
  const withoutTodayHealth = healthRows.filter((r) => r.metric_date !== refDate);
  const withoutTodayHrv = {
    dailyEntries: hrvDataset.dailyEntries.filter((e) => e.metric_date !== refDate),
    measurements: [],
  };
  const vmBeforeSync = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows: withoutTodayHealth,
    hrvDataset: withoutTodayHrv,
    stravaActivities: [],
    checkInRows: [],
  });
  assert.equal(recoveryVm.buildDashboardRecoveryRingData(vmBeforeSync.hero).state, 'insufficient');

  // 2) Nach Amazfit-Sync (heutige Schlaf-/RHR-/Load-Daten da, noch ohne heutige HRV) -> vorlaeufiger Score
  const vmAfterAmazfit = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset: withoutTodayHrv,
    stravaActivities: [],
    checkInRows: [],
  });
  const ringAfterAmazfit = recoveryVm.buildDashboardRecoveryRingData(vmAfterAmazfit.hero);
  assert.equal(ringAfterAmazfit.state, 'ready');
  assert.equal(ringAfterAmazfit.confidence, 'medium');
  assert.equal(ringAfterAmazfit.isProvisional, true);

  // 3) Nach HRV-Eingabe fuer heute -> Confidence springt auf high
  const vmAfterHrv = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  const ringAfterHrv = recoveryVm.buildDashboardRecoveryRingData(vmAfterHrv.hero);
  assert.equal(ringAfterHrv.confidence, 'high');
  assert.equal(ringAfterHrv.isProvisional, false);
  assert.equal(ringAfterHrv.score, vmAfterHrv.hero.score);

  // 4) Nach Check-in mit Krankheitsgefuehl -> Safety Override sofort aktiv
  const vmAfterCheckIn = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [makeCheckIn(refDate, { feels_sick: true })],
  });
  const ringAfterCheckIn = recoveryVm.buildDashboardRecoveryRingData(vmAfterCheckIn.hero);
  assert.equal(ringAfterCheckIn.safetyOverrideActive, true);
  assert.equal(ringAfterCheckIn.recommendedIntensity, 'rest');
});

test('18. Phase 3.4 Schritt 3: Lade-, Fehler- und Demo-Zustaende (ohne erfundenen Score)', () => {
  const ringLoading = recoveryVm.buildDashboardRecoveryRingData(null, { isLoading: true });
  assert.equal(ringLoading.state, 'loading');
  assert.equal(ringLoading.score, null);
  assert.equal(ringLoading.valueText, '…');

  const ringError = recoveryVm.buildDashboardRecoveryRingData(null, {
    errorMessage: 'Netzwerkfehler',
  });
  assert.equal(ringError.state, 'error');
  assert.equal(ringError.score, null);
  assert.equal(ringError.valueText, '!');
  assert.equal(ringError.statusText, 'Ladefehler');

  const ringDemo = recoveryVm.buildDashboardRecoveryRingData(null, { isDemoMode: true });
  assert.equal(ringDemo.state, 'demo');
  assert.equal(ringDemo.score, null);
  assert.equal(ringDemo.valueText, '—');
});

test('19. QA-Regression: HRV-Tageswert aendern & Einzelmessung hinzufuegen aktualisieren beide Screens sofort (auch < 14T Baseline)', () => {
  const refDate = '2026-12-02';
  // Nur 3 HRV-Tage (< 14T Baseline im Aufbau!) + regulaere Gesundheitsdaten
  const { healthRows } = buildLongHistory(refDate, 20);
  let hrvDataset = {
    dailyEntries: [
      makeHrvDaily(refDate, 55),
      makeHrvDaily(hrvAnalytics.shiftIsoDate(refDate, -1), 52),
      makeHrvDaily(hrvAnalytics.shiftIsoDate(refDate, -2), 54),
    ],
    measurements: [],
  };

  // 1) HRV-Tageswert fuer heute von 55 ms auf 68 ms aendern
  const updatedDaily = makeHrvDaily(refDate, 68);
  hrvDataset = recoveryStore.upsertHrvDailyEntryInDataset(hrvDataset, updatedDaily);

  const vmAfterDaily = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  assert.equal(vmAfterDaily.hrv.latestValueMs, 68);
  assert.equal(vmAfterDaily.hrv.baselineStatus, 'building');
  assert.equal(hrvDataset.dailyEntries.filter((d) => d.metric_date === refDate).length, 1);

  // 2) Einzelmessung hinzufuegen -> sofort in measurements & ViewModel sichtbar
  const newMeas = {
    id: 'meas-new-1',
    user_id: 'u1',
    metric_date: refDate,
    measured_time: '07:30:00',
    rmssd_ms: 71,
    source: 'Zepp/Amazfit',
    entry_mode: 'manual_measurement',
    created_at: `${refDate}T07:30:00Z`,
    updated_at: `${refDate}T07:30:00Z`,
  };
  hrvDataset = recoveryStore.upsertHrvMeasurementsInDataset(hrvDataset, [newMeas]);
  const vmAfterMeas = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  assert.equal(vmAfterMeas.hrv.latestMeasurements.length, 1);
  assert.equal(vmAfterMeas.hrv.latestMeasurements[0].rmssd_ms, 71);
});

test('20. QA-Regression: Check-in 4/5 -> 2/5 (LOW), Schmerz (REST) & Krankheit (REST) aktualisieren Dashboard & Recovery-Tab synchron', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 25);

  // Ausgangszustand: Befinden 4/5, keine Beschwerden -> high
  let checkInRows = [makeCheckIn(refDate, { feeling_level: 4, soreness_level: 0 })];
  const vmNormal = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows,
  });
  const ringNormal = recoveryVm.buildDashboardRecoveryRingData(vmNormal.hero);
  assert.equal(vmNormal.hero.recommendedIntensity, 'high');
  assert.equal(ringNormal.recommendedIntensity, 'high');

  // 3) Check-in von 4/5 auf 2/5 aendern -> LOW
  checkInRows = recoveryStore.upsertRecoveryCheckInInRows(
    checkInRows,
    makeCheckIn(refDate, { feeling_level: 2, soreness_level: 0 })
  );
  assert.equal(checkInRows.filter((c) => c.metric_date === refDate).length, 1);

  const vmLow = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows,
  });
  const ringLow = recoveryVm.buildDashboardRecoveryRingData(vmLow.hero);
  assert.equal(vmLow.checkIn.todayEntry.feeling_level, 2);
  assert.equal(vmLow.hero.recommendedIntensity, 'low');
  assert.equal(ringLow.recommendedIntensity, 'low');
  assert.equal(ringLow.safetyOverrideActive, true);
  assert.equal(ringLow.score, vmLow.hero.score);

  // 4) Schmerzen aktivieren -> REST
  checkInRows = recoveryStore.upsertRecoveryCheckInInRows(
    checkInRows,
    makeCheckIn(refDate, { feeling_level: 4, has_pain: true, pain_area: 'Achillessehne' })
  );
  const vmPain = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows,
  });
  const ringPain = recoveryVm.buildDashboardRecoveryRingData(vmPain.hero);
  assert.equal(vmPain.hero.recommendedIntensity, 'rest');
  assert.equal(ringPain.recommendedIntensity, 'rest');
  assert.equal(ringPain.innerSubText, 'PAUSE');

  // 5) Krankheit aktivieren -> REST
  checkInRows = recoveryStore.upsertRecoveryCheckInInRows(
    checkInRows,
    makeCheckIn(refDate, { feeling_level: 4, has_pain: false, feels_sick: true })
  );
  const vmSick = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows,
  });
  const ringSick = recoveryVm.buildDashboardRecoveryRingData(vmSick.hero);
  assert.equal(vmSick.hero.recommendedIntensity, 'rest');
  assert.equal(ringSick.recommendedIntensity, 'rest');
  assert.equal(ringSick.score, vmSick.hero.score);
});

test('21. QA-Regression: Keine doppelten Abfragen innerhalb minAgeMs, aber force & nach Teilfehler sofortiger Abruf', () => {
  const now = 1_000_000;

  // Innerhalb 15s nach vollstaendig erfolgreichem Abruf -> stillen Focus-Refresh ueberspringen
  assert.equal(
    recoveryStore.shouldSkipRecoveryRefresh({
      force: false,
      mode: 'silent',
      hasLoadedOnce: true,
      lastSuccessfulFetchAtMs: now - 3_000,
      minAgeMs: 15_000,
      nowMs: now,
    }),
    true
  );

  // force: true (nach HRV- oder Check-in-Speicherung) -> NIEMALS ueberspringen
  assert.equal(
    recoveryStore.shouldSkipRecoveryRefresh({
      force: true,
      mode: 'silent',
      hasLoadedOnce: true,
      lastSuccessfulFetchAtMs: now - 100,
      minAgeMs: 15_000,
      nowMs: now,
    }),
    false
  );

  // Nach Teilfehler / Mutation (lastSuccessfulFetchAtMs === 0) -> NIEMALS ueberspringen
  assert.equal(
    recoveryStore.shouldSkipRecoveryRefresh({
      force: false,
      mode: 'silent',
      hasLoadedOnce: true,
      lastSuccessfulFetchAtMs: 0,
      minAgeMs: 15_000,
      nowMs: now,
    }),
    false
  );
});

test('22. Phase 4.2.3: Coach-Recovery-Uebersicht bei vollstaendigen Daten, limited, insufficient & Transparenz-Trennung', () => {
  const refDate = '2026-12-02';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 25);

  // A) Vollstaendige Daten (high) + noch KEIN Backend-recoverySummary -> strikt "LOKALE ANSICHT"
  const vmHigh = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [makeCheckIn(refDate, { feeling_level: 4 })],
  });
  const cardLocalOnly = coachRecoveryVm.buildCoachRecoveryOverviewData({
    viewModel: vmHigh,
    latestDataContextSummary: { generatedForDate: refDate },
  });
  assert.equal(cardLocalOnly.state, 'ready');
  assert.equal(cardLocalOnly.score, vmHigh.hero.score);
  assert.equal(cardLocalOnly.confidence, 'high');
  assert.equal(cardLocalOnly.hrv.tag, 'MANUELL');
  assert.equal(cardLocalOnly.hrv.isAvailable, true);
  assert.equal(cardLocalOnly.sleep.isAvailable, true);
  assert.equal(cardLocalOnly.restingHr.isAvailable, true);
  assert.equal(cardLocalOnly.trainingLoad.isAvailable, true);
  assert.equal(cardLocalOnly.backendSyncStatus, 'local_only');
  assert.equal(cardLocalOnly.backendBadgeText, 'LOKALE ANSICHT');

  // B) Mit exakt passendem Backend-recoverySummary -> "IM COACH-KONTEXT"
  const cardSynced = coachRecoveryVm.buildCoachRecoveryOverviewData({
    viewModel: vmHigh,
    latestDataContextSummary: {
      generatedForDate: refDate,
      recoverySummary: {
        score: vmHigh.hero.score,
        status: vmHigh.hero.status,
        confidence: vmHigh.hero.confidence,
        coveragePct: vmHigh.hero.coveragePct,
        recommendedMaxIntensity: vmHigh.hero.recommendedIntensity,
        hrvBaselineStatus: vmHigh.hrv.baselineStatus,
        hasTodayCheckIn: true,
        safetyOverrideActive: false,
      },
    },
  });
  assert.equal(cardSynced.backendSyncStatus, 'synced');
  assert.equal(cardSynced.backendBadgeText, 'IM COACH-KONTEXT');

  // C) Confidence limited -> vorlaeufig + Hinweis auf max. Moderat
  const limitedHistory = [];
  for (let i = 15; i >= 1; i -= 1) {
    limitedHistory.push(
      makeHealthRow(hrvAnalytics.shiftIsoDate(refDate, -i), {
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
  const vmLimited = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows: limitedHistory,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [],
  });
  const cardLimited = coachRecoveryVm.buildCoachRecoveryOverviewData({ viewModel: vmLimited });
  assert.equal(cardLimited.confidence, 'limited');
  assert.equal(cardLimited.isProvisional, true);
  assert.equal(cardLimited.safetyNotice?.severity, 'limited');
  assert.equal(cardLimited.hrv.isAvailable, false);
  assert.equal(cardLimited.hrv.valueDisplay, 'Nicht verfügbar');

  // D) Insufficient -> kein erfundener Score
  const vmEmpty = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows: [],
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [],
  });
  const cardEmpty = coachRecoveryVm.buildCoachRecoveryOverviewData({ viewModel: vmEmpty });
  assert.equal(cardEmpty.score, null);
  assert.equal(cardEmpty.scoreDisplay, '—');
  assert.equal(cardEmpty.statusLabel, 'Datenbasis unzureichend');
});

test('23. Phase 4.2.3: Coach-Recovery-Karte zeigt Schmerz-/Krankheits-Overrides, HRV-Baseline im Aufbau & aktualisiert nach HRV/Check-in', () => {
  const refDate = '2026-12-02';
  const { healthRows } = buildLongHistory(refDate, 20);
  let hrvDataset = {
    dailyEntries: [
      makeHrvDaily(refDate, 56),
      makeHrvDaily(hrvAnalytics.shiftIsoDate(refDate, -1), 54),
      makeHrvDaily(hrvAnalytics.shiftIsoDate(refDate, -2), 55),
    ],
    measurements: [],
  };

  // HRV-Baseline im Aufbau (2/14 Tage) + neue HRV-Eingabe (69 ms)
  hrvDataset = recoveryStore.upsertHrvDailyEntryInDataset(hrvDataset, makeHrvDaily(refDate, 69));
  const vmBuilding = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [],
  });
  const cardBuilding = coachRecoveryVm.buildCoachRecoveryOverviewData({ viewModel: vmBuilding });
  assert.equal(cardBuilding.hrv.isAvailable, true);
  assert.ok(cardBuilding.hrv.valueDisplay.includes('69'));
  assert.ok(cardBuilding.hrv.subDisplay.includes('Baseline im Aufbau'));
  assert.equal(cardBuilding.hrv.tag, 'MANUELL');

  // Schmerz-Override & Krankheits-Override -> REST + LOKAL AKTUELLER gegenueber altem Backend-Stand
  for (const chk of [
    makeCheckIn(refDate, { has_pain: true, pain_area: 'Knie' }),
    makeCheckIn(refDate, { feels_sick: true }),
  ]) {
    const updatedCheckIns = recoveryStore.upsertRecoveryCheckInInRows([], chk);
    const vmOverride = recoveryVm.buildRecoveryDashboardViewModel({
      referenceDate: refDate,
      windowDays: 7,
      healthRows,
      hrvDataset,
      stravaActivities: [],
      checkInRows: updatedCheckIns,
    });
    const cardOverride = coachRecoveryVm.buildCoachRecoveryOverviewData({
      viewModel: vmOverride,
      latestDataContextSummary: {
        generatedForDate: refDate,
        recoverySummary: {
          score: vmOverride.hero.score,
          status: vmOverride.hero.status,
          confidence: vmOverride.hero.confidence,
          coveragePct: vmOverride.hero.coveragePct,
          recommendedMaxIntensity: 'high',
          hrvBaselineStatus: 'building',
          hasTodayCheckIn: false,
          safetyOverrideActive: false,
        },
      },
    });
    assert.equal(cardOverride.safetyNotice?.severity, 'rest');
    assert.equal(cardOverride.badgeText, 'SCHUTZ: REST');
    assert.equal(cardOverride.backendSyncStatus, 'outdated');
    assert.equal(cardOverride.backendBadgeText, 'LOKAL AKTUALISIERT');
  }
});

test('24. Phase 4.3.18: Serverseitige Evaluate-Bestaetigung (IM COACH-KONTEXT / LOKAL AKTUALISIERT / LOKALE ANSICHT, skipped & Fehler)', () => {
  const refDate = '2026-12-05';
  const { healthRows, hrvDataset } = buildLongHistory(refDate, 22);
  const baseCheckIns = [makeCheckIn(refDate, { feeling_level: 4 })];

  const vmInitial = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: baseCheckIns,
  });

  // 1. Erfolgreiche Evaluierung mit passendem recoveryContext -> IM COACH-KONTEXT (trotz alter Empfehlung ohne recoverySummary!)
  const serverEvaluated = {
    referenceDate: refDate,
    score: vmInitial.hero.score,
    status: vmInitial.hero.status,
    confidence: vmInitial.hero.confidence,
    coveragePct: vmInitial.hero.coveragePct,
    recommendedMaxIntensity: vmInitial.hero.recommendedIntensity,
    safetyOverrideActive: vmInitial.hero.safetyOverride.active,
    safetyOverrideMaxIntensity: vmInitial.hero.safetyOverride.maxRecommendedIntensity,
    hasTodayCheckIn: true,
    hrvLatestMs: vmInitial.hrv.latestValueMs,
    hrvBaselineStatus: vmInitial.hrv.baselineStatus,
    evaluatedAtIso: '2026-12-05T17:00:00.000Z',
  };
  const cardSynced = coachRecoveryVm.buildCoachRecoveryOverviewData({
    viewModel: vmInitial,
    latestDataContextSummary: { generatedForDate: '2026-11-30' }, // alte Empfehlung ohne recoverySummary
    lastEvaluatedRecoverySummary: serverEvaluated,
  });
  assert.equal(cardSynced.backendSyncStatus, 'synced');
  assert.equal(cardSynced.backendBadgeText, 'IM COACH-KONTEXT');

  // 2. Neuer Check-in nach Evaluierung (Schmerz -> Override aktiv) -> LOKAL AKTUALISIERT
  const vmAfterCheckIn = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
    stravaActivities: [],
    checkInRows: [makeCheckIn(refDate, { feeling_level: 2, has_pain: true, pain_area: 'Knie' })],
  });
  const cardAfterCheckIn = coachRecoveryVm.buildCoachRecoveryOverviewData({
    viewModel: vmAfterCheckIn,
    lastEvaluatedRecoverySummary: serverEvaluated,
  });
  assert.equal(cardAfterCheckIn.backendSyncStatus, 'outdated');
  assert.equal(cardAfterCheckIn.backendBadgeText, 'LOKAL AKTUALISIERT');

  // 3. Neue HRV-Eingabe nach Evaluierung -> LOKAL AKTUALISIERT
  const updatedHrvDataset = recoveryStore.upsertHrvDailyEntryInDataset(
    hrvDataset,
    makeHrvDaily(refDate, (vmInitial.hrv.latestValueMs ?? 60) + 18)
  );
  const vmAfterHrv = recoveryVm.buildRecoveryDashboardViewModel({
    referenceDate: refDate,
    windowDays: 7,
    healthRows,
    hrvDataset: updatedHrvDataset,
    stravaActivities: [],
    checkInRows: baseCheckIns,
  });
  const cardAfterHrv = coachRecoveryVm.buildCoachRecoveryOverviewData({
    viewModel: vmAfterHrv,
    lastEvaluatedRecoverySummary: serverEvaluated,
  });
  assert.equal(cardAfterHrv.backendSyncStatus, 'outdated');
  assert.equal(cardAfterHrv.backendBadgeText, 'LOKAL AKTUALISIERT');

  // 4. Fehlender Recovery-Kontext (keine Evaluierung & alte Empfehlung ohne recoverySummary) -> LOKALE ANSICHT
  const cardLocalOnly = coachRecoveryVm.buildCoachRecoveryOverviewData({
    viewModel: vmInitial,
    latestDataContextSummary: { generatedForDate: '2026-11-30' },
    lastEvaluatedRecoverySummary: null,
  });
  assert.equal(cardLocalOnly.backendSyncStatus, 'local_only');
  assert.equal(cardLocalOnly.backendBadgeText, 'LOKALE ANSICHT');

  // 5. Fehlender/unvollstaendiger Vergleichswert darf niemals faelschlich IM COACH-KONTEXT erzeugen
  const cardMalformed = coachRecoveryVm.buildCoachRecoveryOverviewData({
    viewModel: vmInitial,
    lastEvaluatedRecoverySummary: {
      ...serverEvaluated,
      coveragePct: vmInitial.hero.coveragePct - 10,
    },
  });
  assert.equal(cardMalformed.backendSyncStatus, 'outdated');
  assert.equal(cardMalformed.backendBadgeText, 'LOKAL AKTUALISIERT');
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
  `\nErgebnis: ${passed}/${tests.length} Recovery-Dashboard-Tests bestanden (${failed} fehlgeschlagen).`
);
if (failed > 0) {
  process.exit(1);
}
