/**
 * Automatisierte Tests fuer My Performance 2.0 – Phase 4 / AP 4.2 (Health Center Analytics)
 * Rein lokal, deterministisch, 0 Zugriffe auf Produktionsdaten.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const moduleCache = new Map();
function loadTsModule(relPath) {
  if (moduleCache.has(relPath)) return moduleCache.get(relPath);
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
  moduleCache.set(relPath, mod.exports);

  const localRequire = (specifier) => {
    if (specifier === '@/lib/supabase') return { supabase: {} };
    if (specifier.startsWith('@/')) {
      return loadTsModule(`src/${specifier.slice(2)}.ts`);
    }
    throw new Error(`Unerwarteter Import "${specifier}" in ${relPath}`);
  };

  const fn = new Function('exports', 'require', 'module', transpiled.outputText);
  fn(mod.exports, localRequire, mod);
  moduleCache.set(relPath, mod.exports);
  return mod.exports;
}

const healthCenter = loadTsModule('src/data/health-center-analytics.ts');

// --- Testdaten-Fabriken ---

function makeAmazfitRow(overrides = {}) {
  return {
    id: `row-${Math.random().toString(36).slice(2, 8)}`,
    user_id: 'user-1',
    metric_date: '2026-12-08',
    timezone: 'Europe/Vienna',
    resting_hr_bpm: 51,
    hr_avg_bpm: 64,
    hr_min_bpm: 46,
    hr_max_bpm: 142,
    hr_sample_count: 180,
    sleep_total_minutes: 450, // 7h 30m
    sleep_score: 84,
    sleep_deep_minutes: 90,
    sleep_rem_minutes: 108,
    sleep_light_minutes: 225,
    sleep_wake_minutes: 27,
    sleep_start_minute: 1380, // 23:00
    sleep_end_minute: 390, // 06:30
    nap_total_minutes: null,
    stress_avg: 32,
    stress_max: 68,
    stress_latest: 28,
    stress_sample_count: 42,
    spo2_avg_pct: 97,
    spo2_min_pct: 94,
    spo2_latest_pct: 98,
    spo2_sample_count: 18,
    steps: 9450,
    steps_target: 10000,
    calories_kcal: 540,
    calories_target_kcal: 600,
    vo2_max: 52,
    training_load: 68,
    full_recovery_time_raw: '18h',
    hrv_rmssd_ms: null,
    hrv_source: null,
    strava_workout_count: null,
    strava_duration_sec: null,
    strava_distance_m: null,
    strava_elevation_gain_m: null,
    data_sources: ['zepp_os'],
    first_recorded_at: '2026-12-08T06:30:00.000Z',
    last_recorded_at: '2026-12-08T19:00:00.000Z',
    snapshot_count: 5,
    created_at: '2026-12-08T06:30:00.000Z',
    updated_at: '2026-12-08T19:00:00.000Z',
    ...overrides,
  };
}

function makeStravaOnlyRow(metricDate) {
  return {
    id: `strava-only-${metricDate}`,
    user_id: 'user-1',
    metric_date: metricDate,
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
    strava_distance_m: 10000,
    strava_elevation_gain_m: 80,
    data_sources: ['strava'],
    first_recorded_at: `${metricDate}T08:00:00.000Z`,
    last_recorded_at: `${metricDate}T08:00:00.000Z`,
    snapshot_count: 0,
    created_at: `${metricDate}T08:00:00.000Z`,
    updated_at: `${metricDate}T08:00:00.000Z`,
  };
}

const EMPTY_HRV = { dailyEntries: [], measurements: [] };

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1. & 2. Schlafphasen und prozentuale Verteilung werden exakt aus realen Werten berechnet', () => {
  // Summe Phasen: 90 + 108 + 225 + 27 = 450 Min -> 20% / 24% / 50% / 6%
  const row = makeAmazfitRow({
    metric_date: '2026-12-08',
    sleep_total_minutes: 450,
    sleep_score: 86,
    sleep_deep_minutes: 90,
    sleep_rem_minutes: 108,
    sleep_light_minutes: 225,
    sleep_wake_minutes: 27,
    nap_total_minutes: 25,
  });

  const res = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [row],
  });

  assert.equal(res.latestNight.hasData, true);
  assert.equal(res.latestNight.totalMinutes, 450);
  assert.equal(res.latestNight.totalDisplay, '7 Std. 30 Min.');
  assert.equal(res.latestNight.sleepScore, 86);
  assert.equal(res.latestNight.sleepQualityLabel, 'Sehr gut');
  assert.equal(res.latestNight.stages.deep.minutes, 90);
  assert.equal(res.latestNight.stages.deep.pct, 20);
  assert.equal(res.latestNight.stages.rem.minutes, 108);
  assert.equal(res.latestNight.stages.rem.pct, 24);
  assert.equal(res.latestNight.stages.light.minutes, 225);
  assert.equal(res.latestNight.stages.light.pct, 50);
  assert.equal(res.latestNight.stages.wake.minutes, 27);
  assert.equal(res.latestNight.stages.wake.pct, 6);
  assert.equal(res.latestNight.napMinutes, 25);
  assert.equal(res.latestNight.napDisplay, '25 Min.');
  assert.equal(res.latestNight.bedtimeDisplay, '23:00 Uhr');
  assert.equal(res.latestNight.wakeTimeDisplay, '06:30 Uhr');
});

test('3. & 4. Fehlende Schlafzeiten und ungueltiges sleep_end_minute = 0 werden strikt als null behandelt', () => {
  const rowInvalidTimes = makeAmazfitRow({
    metric_date: '2026-12-08',
    sleep_start_minute: 0,
    sleep_end_minute: 0,
    nap_total_minutes: null,
  });

  const res = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [rowInvalidTimes],
  });

  assert.strictEqual(res.latestNight.wakeTimeMinute, null);
  assert.strictEqual(res.latestNight.wakeTimeDisplay, null);
  assert.strictEqual(res.latestNight.bedtimeMinute, null);
  assert.strictEqual(res.latestNight.bedtimeDisplay, null);
  assert.strictEqual(res.latestNight.napMinutes, null);
  assert.equal(res.latestNight.napDisplay, '—');

  // Direkter Check des Validators
  assert.strictEqual(healthCenter.parseValidSleepClockMinute(0, 'end'), null);
  assert.strictEqual(healthCenter.parseValidSleepClockMinute(-5, 'start'), null);
  assert.strictEqual(healthCenter.parseValidSleepClockMinute(1440, 'end'), null);
  assert.equal(healthCenter.parseValidSleepClockMinute(415, 'end'), 415);
});

test('5. Fehlende Kalendertage im Verlauf bleiben strikt null (niemals 0) und werden explizit gemeldet', () => {
  const rows = [
    makeAmazfitRow({ metric_date: '2026-12-08', sleep_total_minutes: 480, sleep_score: 88 }),
    makeAmazfitRow({ metric_date: '2026-12-06', sleep_total_minutes: 420, sleep_score: 76 }),
  ];

  const res = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: rows,
  });

  assert.equal(res.history.expectedNights, 7);
  assert.equal(res.history.validNightsCount, 2);
  assert.equal(res.history.missingNightsCount, 5);
  assert.equal(res.history.missingDateIsos.length, 5);
  assert.ok(res.history.missingDateIsos.includes('2026-12-07'));

  // Tag 2026-12-07 muss in durationPoints & scorePoints strikt null sein (niemals 0)
  const gapDurationPt = res.history.durationPoints.find((p) => p.key === 'sleep-dur-2026-12-07');
  const gapScorePt = res.history.scorePoints.find((p) => p.key === 'sleep-score-2026-12-07');
  assert.strictEqual(gapDurationPt?.value, null);
  assert.strictEqual(gapScorePt?.value, null);

  // Durchschnitt nur ueber die 2 echten Naechte (450 Min = 7 Std. 30 Min., nicht durch 7 geteilt!)
  assert.equal(res.history.avgDurationMinutes, 450);
  assert.equal(res.history.avgSleepScore, 82);
});

test('6. 7T-, 30T- und 90T-Abdeckung werden fuer Schlaf und Datenqualitaet exakt berechnet', () => {
  const rows = [
    makeAmazfitRow({ metric_date: '2026-12-08' }),
    makeAmazfitRow({ metric_date: '2026-12-07' }),
    makeAmazfitRow({ metric_date: '2026-12-05' }),
    makeAmazfitRow({ metric_date: '2026-11-20' }),
    makeAmazfitRow({ metric_date: '2026-10-01' }),
  ];

  const sleepRes = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 30,
    healthRows: rows,
  });

  assert.equal(sleepRes.coverageByWindow[7].validNights, 3);
  assert.equal(sleepRes.coverageByWindow[7].expectedNights, 7);
  assert.equal(sleepRes.coverageByWindow[30].validNights, 4);
  assert.equal(sleepRes.coverageByWindow[30].expectedNights, 30);
  assert.equal(sleepRes.coverageByWindow[90].validNights, 5);
  assert.equal(sleepRes.coverageByWindow[90].expectedNights, 90);

  const dqRes = healthCenter.buildHealthDataQualityViewData({
    referenceDate: '2026-12-08',
    windowDays: 30,
    healthRows: rows,
    hrvDataset: EMPTY_HRV,
    nowIso: '2026-12-08T20:00:00.000Z',
  });

  const sleepCov7 = dqRes.coverage.byWindow[7].find((m) => m.key === 'sleep');
  const sleepCov30 = dqRes.coverage.byWindow[30].find((m) => m.key === 'sleep');
  const sleepCov90 = dqRes.coverage.byWindow[90].find((m) => m.key === 'sleep');
  assert.equal(sleepCov7.validDays, 3);
  assert.equal(sleepCov30.validDays, 4);
  assert.equal(sleepCov90.validDays, 5);
});

test('7. Strava-only-Zeilen werden strikt ausgeschlossen und transparent gezaehlt', () => {
  const rows = [
    makeAmazfitRow({ metric_date: '2026-12-08' }),
    makeStravaOnlyRow('2026-12-07'),
    makeStravaOnlyRow('2026-12-06'),
    makeStravaOnlyRow('2026-12-05'),
  ];

  const sleepRes = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: rows,
  });
  assert.equal(sleepRes.history.validNightsCount, 1);

  const dqRes = healthCenter.buildHealthDataQualityViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: rows,
    hrvDataset: EMPTY_HRV,
    nowIso: '2026-12-08T20:00:00.000Z',
  });
  assert.equal(dqRes.diagnostics.stravaOnlyRowsExcluded, 3);
  assert.equal(dqRes.sources.strava.stravaOnlyRowsExcluded, 3);
  assert.equal(dqRes.sources.amazfit.totalDays, 1);
});

test('8. HRV stammt ausschliesslich aus dem manuellen HRV-Datensatz (ignoriert daily_health_metrics.hrv_rmssd_ms)', () => {
  // daily_health_metrics hat kuenstliches hrv_rmssd_ms, aber manueller HRV-Datensatz hat nur 2026-12-08
  const rows = [
    makeAmazfitRow({ metric_date: '2026-12-08', hrv_rmssd_ms: 65 }),
    makeAmazfitRow({ metric_date: '2026-12-07', hrv_rmssd_ms: 72 }),
    makeAmazfitRow({ metric_date: '2026-12-06', hrv_rmssd_ms: 70 }),
  ];

  const manualHrvDataset = {
    dailyEntries: [
      {
        id: 'hrv-1',
        user_id: 'user-1',
        metric_date: '2026-12-08',
        rmssd_ms: 64,
        source: 'Zepp/Amazfit',
        entry_mode: 'manual_daily',
        notes: null,
        created_at: '2026-12-08T07:00:00Z',
        updated_at: '2026-12-08T07:00:00Z',
      },
    ],
    measurements: [],
  };

  const dqRes = healthCenter.buildHealthDataQualityViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: rows,
    hrvDataset: manualHrvDataset,
    nowIso: '2026-12-08T20:00:00.000Z',
  });

  const hrvCov = dqRes.coverage.metrics.find((m) => m.key === 'hrv');
  assert.equal(hrvCov.sourceLabel, 'Manuell');
  assert.equal(hrvCov.validDays, 1);
  assert.equal(hrvCov.missingDays, 6);
  assert.equal(dqRes.sources.manualHrv.totalDays, 1);
});

test('9. Fehlende Messwerte werden nicht als 0-Messung gezaehlt und in missingFieldsSummary gemeldet', () => {
  const partialRow = makeAmazfitRow({
    metric_date: '2026-12-08',
    sleep_end_minute: 0, // ungueltig
    sleep_start_minute: null,
    stress_avg: null,
    stress_max: null,
    stress_latest: null,
    spo2_avg_pct: null,
    spo2_min_pct: null,
    spo2_latest_pct: null,
  });

  const dqRes = healthCenter.buildHealthDataQualityViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [partialRow],
    hrvDataset: EMPTY_HRV,
    nowIso: '2026-12-08T20:00:00.000Z',
  });

  const stressCov = dqRes.coverage.metrics.find((m) => m.key === 'stress');
  const spo2Cov = dqRes.coverage.metrics.find((m) => m.key === 'spo2');
  const rhrCov = dqRes.coverage.metrics.find((m) => m.key === 'resting_hr');
  assert.equal(stressCov.validDays, 0);
  assert.equal(spo2Cov.validDays, 0);
  assert.equal(rhrCov.validDays, 1);

  const missingKeys = dqRes.diagnostics.missingFieldsSummary.map((f) => f.fieldKey);
  assert.ok(missingKeys.includes('sleep_end_minute'));
  assert.ok(missingKeys.includes('sleep_start_minute'));
  assert.ok(missingKeys.includes('stress_avg'));
  assert.ok(missingKeys.includes('spo2_avg_pct'));
});

test('10. Leere Datenbestaende liefern ehrliche Leerzustaende und niemals Status "aktuell"', () => {
  const sleepRes = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [],
  });
  assert.equal(sleepRes.hasAnyData, false);
  assert.equal(sleepRes.latestNight.hasData, false);
  assert.equal(sleepRes.latestNight.totalDisplay, '—');
  assert.equal(sleepRes.history.validNightsCount, 0);
  assert.equal(sleepRes.history.avgDurationDisplay, '—');

  const dqRes = healthCenter.buildHealthDataQualityViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [],
    hrvDataset: EMPTY_HRV,
    nowIso: '2026-12-08T20:00:00.000Z',
  });
  assert.equal(dqRes.syncStatus.hasValidTimestamp, false);
  assert.equal(dqRes.syncStatus.status, 'unbekannt');
  assert.equal(dqRes.syncStatus.ageLabel, '—');
  assert.equal(dqRes.sources.amazfit.active, false);
});

test('11. Doppelte Tagesdatensaetze fuer dasselbe Datum werden deterministisch dedupliziert', () => {
  const olderDup = makeAmazfitRow({
    id: 'old',
    metric_date: '2026-12-08',
    sleep_total_minutes: 390,
    last_recorded_at: '2026-12-08T07:00:00.000Z',
    snapshot_count: 1,
  });
  const newerDup = makeAmazfitRow({
    id: 'new',
    metric_date: '2026-12-08',
    sleep_total_minutes: 460,
    last_recorded_at: '2026-12-08T19:00:00.000Z',
    snapshot_count: 4,
  });

  const sleepRes = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [olderDup, newerDup],
  });
  assert.equal(sleepRes.history.validNightsCount, 1);
  assert.equal(sleepRes.latestNight.totalMinutes, 460);

  const dqRes = healthCenter.buildHealthDataQualityViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [olderDup, newerDup],
    hrvDataset: EMPTY_HRV,
    nowIso: '2026-12-08T20:00:00.000Z',
  });
  assert.equal(dqRes.diagnostics.duplicateAmazfitRowsCollapsed, 1);
  assert.equal(dqRes.diagnostics.amazfitRowsDeduplicated, 1);
});

test('12. Unterschiedliche Datenabdeckung je Metrik & Synchronisations-Frischestatus (aktuell / verzoegert / veraltet)', () => {
  const rows = [
    makeAmazfitRow({
      metric_date: '2026-12-08',
      last_recorded_at: '2026-12-08T18:00:00.000Z',
      steps: 10000,
      sleep_total_minutes: 440,
      resting_hr_bpm: 50,
      stress_avg: 30,
      spo2_avg_pct: 97,
    }),
    makeAmazfitRow({
      metric_date: '2026-12-07',
      last_recorded_at: '2026-12-07T18:00:00.000Z',
      steps: 8500,
      sleep_total_minutes: null,
      sleep_score: null,
      resting_hr_bpm: 52,
      stress_avg: null,
      stress_max: null,
      stress_latest: null,
      spo2_avg_pct: 96,
    }),
  ];

  // Aktuell (2 Std. alt)
  const fresh = healthCenter.buildHealthDataQualityViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: rows,
    hrvDataset: EMPTY_HRV,
    nowIso: '2026-12-08T20:00:00.000Z',
  });
  assert.equal(fresh.syncStatus.status, 'aktuell');
  assert.equal(fresh.coverage.metrics.find((m) => m.key === 'activity').validDays, 2);
  assert.equal(fresh.coverage.metrics.find((m) => m.key === 'sleep').validDays, 1);
  assert.equal(fresh.coverage.metrics.find((m) => m.key === 'resting_hr').validDays, 2);
  assert.equal(fresh.coverage.metrics.find((m) => m.key === 'stress').validDays, 1);
  assert.equal(fresh.coverage.metrics.find((m) => m.key === 'spo2').validDays, 2);
  assert.equal(fresh.coverage.metrics.find((m) => m.key === 'hrv').validDays, 0);

  // Verzoegert (26 Std. alt)
  const delayed = healthCenter.buildHealthDataQualityViewData({
    referenceDate: '2026-12-09',
    windowDays: 7,
    healthRows: rows,
    hrvDataset: EMPTY_HRV,
    nowIso: '2026-12-09T20:00:00.000Z',
  });
  assert.equal(delayed.syncStatus.status, 'verzoegert');

  // Veraltet (72 Std. alt)
  const stale = healthCenter.buildHealthDataQualityViewData({
    referenceDate: '2026-12-11',
    windowDays: 7,
    healthRows: rows,
    hrvDataset: EMPTY_HRV,
    nowIso: '2026-12-11T18:00:00.000Z',
  });
  assert.equal(stale.syncStatus.status, 'veraltet');
});

test('13. AP 4.3 UI-Verdrahtung: HealthSleepView nutzt ausschliesslich health-center-analytics ohne direktes Supabase', () => {
  const sleepViewSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'components', 'health', 'health-sleep-view.tsx'),
    'utf8'
  );
  assert.match(sleepViewSrc, /HealthSleepViewData/);
  assert.match(sleepViewSrc, /SvgMiniBarChart/);
  assert.match(sleepViewSrc, /SvgSparkline/);
  assert.match(sleepViewSrc, /Tiefschlaf/);
  assert.match(sleepViewSrc, /REM/);
  assert.match(sleepViewSrc, /Leichtschlaf/);
  assert.match(sleepViewSrc, /Wach/);
  assert.match(sleepViewSrc, /latestNight\.bedtimeDisplay !== null/);
  assert.match(sleepViewSrc, /latestNight\.wakeTimeDisplay !== null/);
  assert.match(sleepViewSrc, /latestNight\.napMinutes !== null/);
  assert.match(sleepViewSrc, /Noch keine Schlafdaten vorhanden/);
  assert.doesNotMatch(sleepViewSrc, /from\s+['"]@\/lib\/supabase['"]/);
});

test('14. AP 4.3 UI-Verdrahtung: HealthDataQualityView zeigt Quellen, Status, Abdeckung & fehlende Felder ohne direktes Supabase', () => {
  const dqViewSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'components', 'health', 'health-data-quality-view.tsx'),
    'utf8'
  );
  assert.match(dqViewSrc, /HealthDataQualityViewData/);
  assert.match(dqViewSrc, /SYNCHRONISATIONSSTATUS/);
  assert.match(dqViewSrc, /DATENQUELLEN/);
  assert.match(dqViewSrc, /DATENABDECKUNG/);
  assert.match(dqViewSrc, /FEHLENDE MESSFELDER/);
  assert.match(dqViewSrc, /stravaOnlyRowsExcluded/);
  assert.match(dqViewSrc, /missingFieldsSummary/);
  assert.doesNotMatch(dqViewSrc, /from\s+['"]@\/lib\/supabase['"]/);
});

test('15. AP 4.3 Integration: recovery.tsx bietet 5 horizontal scrollbare Segmente & bewahrt Recovery + Vitalwerte unveraendert', () => {
  const recoverySrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'app', '(tabs)', 'recovery.tsx'),
    'utf8'
  );
  // Alle 5 Segmente vorhanden
  assert.match(recoverySrc, /id:\s*'recovery',\s*label:\s*'Recovery'/);
  assert.match(recoverySrc, /id:\s*'vitals',\s*label:\s*'Vitalwerte'/);
  assert.match(recoverySrc, /id:\s*'sleep',\s*label:\s*'Schlaf'/);
  assert.match(recoverySrc, /id:\s*'activity',\s*label:\s*'Aktivität'/);
  assert.match(recoverySrc, /id:\s*'quality',\s*label:\s*'Datenqualität'/);

  // Horizontal scrollbare Bereichsleiste
  assert.match(recoverySrc, /<ScrollView[\s\S]*?horizontal[\s\S]*?healthSectionBar/);

  // Neue Views eingebunden ueber health-center-analytics (keine neuen Supabase-Abfragen)
  assert.match(recoverySrc, /buildHealthSleepViewData/);
  assert.match(recoverySrc, /buildHealthDataQualityViewData/);
  assert.match(recoverySrc, /<HealthSleepView/);
  assert.match(recoverySrc, /<HealthDataQualityView/);

  // Bestehende geschuetzte Recovery- & Vitalwerte-Komponenten unveraendert erhalten
  assert.match(recoverySrc, /<RecoveryHero/);
  assert.match(recoverySrc, /<RecoveryTrendChart/);
  assert.match(recoverySrc, /<RecoveryFactorsList/);
  assert.match(recoverySrc, /<HrvSection/);
  assert.match(recoverySrc, /<HealthVitalsView/);
  assert.match(recoverySrc, /<HealthActivityView/);
  assert.doesNotMatch(recoverySrc, /from\s+['"]@\/lib\/supabase['"]/);
});

test('16. Schlafphasen-Differenz (08.12.2026): 500 Min Gesamt, 482 Min Phasensumme, 18 Min nicht zugeordnet = 100 %', () => {
  const rowDec8 = makeAmazfitRow({
    metric_date: '2026-12-08',
    sleep_total_minutes: 500,
    sleep_score: 79,
    sleep_deep_minutes: 87,
    sleep_rem_minutes: 146,
    sleep_light_minutes: 249,
    sleep_wake_minutes: 0,
  });

  const res = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [rowDec8],
  });

  assert.equal(res.latestNight.totalMinutes, 500);
  assert.equal(res.latestNight.stageSumMinutes, 482);
  assert.equal(res.latestNight.hasUnclassified, true);
  assert.equal(res.latestNight.unclassified.minutes, 18);
  assert.equal(res.latestNight.unclassified.minutesDisplay, '18 Min.');

  // Prozentwerte auf Basis 500 Min ergeben exakt 100 %
  assert.equal(res.latestNight.stages.deep.pct, 17);
  assert.equal(res.latestNight.stages.rem.pct, 29);
  assert.equal(res.latestNight.stages.light.pct, 50);
  assert.equal(res.latestNight.stages.wake.pct, 0);
  assert.equal(res.latestNight.unclassified.pct, 4);
  const pctSum =
    res.latestNight.stages.deep.pct +
    res.latestNight.stages.rem.pct +
    res.latestNight.stages.light.pct +
    res.latestNight.stages.wake.pct +
    res.latestNight.unclassified.pct;
  assert.equal(pctSum, 100);

  // UI-Komponente zeigt nicht zugeordnete Zeit nur bedingt an
  const sleepViewSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'components', 'health', 'health-sleep-view.tsx'),
    'utf8'
  );
  assert.match(sleepViewSrc, /latestNight\.hasUnclassified/);
  assert.match(sleepViewSrc, /keiner Schlafphase zugeordnet/);
});

test('17. Schlafphasen-Randfaelle: Differenz 0, fehlende Gesamtdauer & Phasensumme > Gesamtdauer', () => {
  // A) Differenz = 0 -> keine Kategorie "Nicht zugeordnet"
  const exactRow = makeAmazfitRow({
    metric_date: '2026-12-08',
    sleep_total_minutes: 450,
    sleep_deep_minutes: 90,
    sleep_rem_minutes: 108,
    sleep_light_minutes: 225,
    sleep_wake_minutes: 27,
  });
  const exactRes = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [exactRow],
  });
  assert.equal(exactRes.latestNight.hasUnclassified, false);
  assert.equal(exactRes.latestNight.unclassified.minutes, 0);
  assert.strictEqual(exactRes.latestNight.unclassified.pct, null);

  // B) Fehlende Gesamtschlafdauer (null), aber Phasen vorhanden -> Basis = stageSum, kein unclassified
  const noTotalRow = makeAmazfitRow({
    metric_date: '2026-12-08',
    sleep_total_minutes: null,
    sleep_score: 75,
    sleep_deep_minutes: 100,
    sleep_rem_minutes: 100,
    sleep_light_minutes: 200,
    sleep_wake_minutes: 0,
  });
  const noTotalRes = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [noTotalRow],
  });
  assert.equal(noTotalRes.latestNight.hasUnclassified, false);
  assert.strictEqual(noTotalRes.latestNight.unclassified.minutes, null);
  assert.equal(noTotalRes.latestNight.stages.deep.pct, 25);
  assert.equal(noTotalRes.latestNight.stages.rem.pct, 25);
  assert.equal(noTotalRes.latestNight.stages.light.pct, 50);

  // C) Phasensumme > Gesamtschlafdauer -> kein negativer Wert, denominator = stageSum (400)
  const overStageRow = makeAmazfitRow({
    metric_date: '2026-12-08',
    sleep_total_minutes: 380,
    sleep_deep_minutes: 100,
    sleep_rem_minutes: 100,
    sleep_light_minutes: 200,
    sleep_wake_minutes: 0,
  });
  const overRes = healthCenter.buildHealthSleepViewData({
    referenceDate: '2026-12-08',
    windowDays: 7,
    healthRows: [overStageRow],
  });
  assert.equal(overRes.latestNight.hasUnclassified, false);
  assert.equal(overRes.latestNight.unclassified.minutes, 0);
  assert.equal(overRes.latestNight.stages.deep.pct, 25);
  assert.equal(overRes.latestNight.stages.rem.pct, 25);
  assert.equal(overRes.latestNight.stages.light.pct, 50);
  assert.equal(
    overRes.latestNight.stages.deep.pct +
      overRes.latestNight.stages.rem.pct +
      overRes.latestNight.stages.light.pct +
      overRes.latestNight.stages.wake.pct,
    100
  );
});

let failed = 0;
for (const t of tests) {
  try {
    t.fn();
    console.log(`PASS  ${t.name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${t.name}\n`, err);
  }
}

console.log(
  `\nErgebnis: ${tests.length - failed}/${tests.length} AP-4.2-Health-Center-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
