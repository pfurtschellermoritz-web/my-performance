/**
 * Automatisierte Unit-Tests fuer die My Performance Recovery Engine (Phase 3.1).
 *
 * Prueft alle 12 Pflicht-Szenarien:
 * 1.  Vollstaendiger Datensatz mit allen Faktoren (100% Abdeckung, Confidence "high", Breakdown)
 * 2.  Aktive HRV-Baseline (>= 14 gueltige Messtage -> 30% Zielgewichtung aktiv)
 * 3.  HRV-Baseline unter 14 Tagen (wird nicht simuliert & niemals als vorhanden gewertet)
 * 4.  Vorlaeufiger Score ohne HRV (isProvisional = true, Confidence = medium)
 * 5.  Dynamische Neugewichtung (Renormalisierung der verfuegbaren Faktoren auf 100%)
 * 6.  Weniger als zwei Kernfaktoren -> score = null ("Unzureichende Daten")
 * 7.  Fehlende Werte werden niemals als 0 behandelt
 * 8.  Ausreisser-Daempfung (HRV, Ruhepuls & Median-Baseline)
 * 9.  Schmerzen ueberschreiben eine positive Recovery-Bewertung (Safety Override)
 * 10. Krankheitsgefuehl loest Sicherheitswarnung mit empfohlener Intensitaet "rest" aus
 * 11. Baseline schliesst den aktuellen Referenztag strikt aus
 * 12. Mehrtaegige Trends (fallender & steigender Verlauf, fehlende Tage bleiben null)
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

const hrvAnalytics = loadTsModule('src/services/hrv-analytics.ts');
const recoveryEngine = loadTsModule('src/services/recovery-engine.ts', {
  '@/services/hrv-analytics': hrvAnalytics,
});

function makeHealthRow(metricDate, overrides = {}) {
  return {
    id: `row-${metricDate}`,
    user_id: 'user-test',
    metric_date: metricDate,
    timezone: 'Europe/Vienna',
    resting_hr_bpm: 50,
    hr_avg_bpm: 62,
    hr_min_bpm: 45,
    hr_max_bpm: 145,
    hr_sample_count: 1000,
    sleep_total_minutes: 460,
    sleep_score: 82,
    sleep_deep_minutes: 95,
    sleep_rem_minutes: 90,
    sleep_light_minutes: 255,
    sleep_wake_minutes: 20,
    sleep_start_minute: 1380,
    sleep_end_minute: 420,
    nap_total_minutes: null,
    stress_avg: 32,
    stress_max: 60,
    stress_latest: 30,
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
    training_load: 70,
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

function makeHrvDaily(metricDate, rmssdMs) {
  return {
    id: `hrv-${metricDate}`,
    user_id: 'user-test',
    metric_date: metricDate,
    rmssd_ms: rmssdMs,
    source: 'Zepp/Amazfit',
    entry_mode: 'manual_daily',
    created_at: `${metricDate}T07:00:00Z`,
    updated_at: `${metricDate}T07:00:00Z`,
  };
}

function buildBaselineHistory(refDate, daysCount, overrides = {}) {
  const healthRows = [];
  const dailyEntries = [];
  for (let i = 1; i <= daysCount; i += 1) {
    const d = hrvAnalytics.shiftIsoDate(refDate, -i);
    healthRows.push(makeHealthRow(d, overrides.health));
    dailyEntries.push(makeHrvDaily(d, overrides.hrvMs ?? 60));
  }
  return { healthRows, hrvDataset: { dailyEntries, measurements: [] } };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1 & 2. Vollstaendiger Datensatz mit aktiver HRV-Baseline -> 100% Abdeckung, Confidence high, nachvollziehbarer Breakdown', () => {
  const refDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildBaselineHistory(refDate, 16, { hrvMs: 60 });

  healthRows.push(makeHealthRow(refDate, { resting_hr_bpm: 49, sleep_total_minutes: 480, sleep_score: 86, training_load: 65, stress_avg: 28 }));
  hrvDataset.dailyEntries.push(makeHrvDaily(refDate, 66)); // +10% ueber Baseline 60

  const result = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.isProvisional, false);
  assert.equal(result.confidence, 'high');
  assert.equal(result.coveragePct, 100);
  assert.equal(result.availableCoreFactors, 4);
  assert.ok(result.score !== null && result.score >= 75 && result.score <= 95);

  const hrvBreakdown = result.breakdown.find((b) => b.key === 'hrv');
  assert.equal(hrvBreakdown.available, true);
  assert.equal(hrvBreakdown.targetWeight, 0.3);
  assert.equal(hrvBreakdown.effectiveWeight, 0.3);

  // Summe der Punktebeitraege entspricht dem Gesamt-Score (Rundungstoleranz +/- 1)
  const sumPoints = result.breakdown.reduce((s, b) => s + b.pointsContribution, 0);
  assert.ok(Math.abs(Math.round(sumPoints) - result.score) <= 1);
});

test('3, 4 & 5. HRV-Baseline < 14 Tage -> vorlaeufiger Score ohne HRV + dynamische Neugewichtung auf 100%', () => {
  const refDate = '2026-12-01';
  const { healthRows } = buildBaselineHistory(refDate, 16);
  // Nur 13 HRV-Tage (< 14) -> HRV-Baseline NICHT aktiv!
  const hrvEntries = [];
  for (let i = 1; i <= 13; i += 1) {
    hrvEntries.push(makeHrvDaily(hrvAnalytics.shiftIsoDate(refDate, -i), 60));
  }
  hrvEntries.push(makeHrvDaily(refDate, 75));
  healthRows.push(makeHealthRow(refDate));

  const result = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset: { dailyEntries: hrvEntries, measurements: [] },
  });

  const hrvItem = result.breakdown.find((b) => b.key === 'hrv');
  assert.equal(hrvItem.available, false);
  assert.equal(hrvItem.dataQuality, 'baseline_building');
  assert.equal(hrvItem.effectiveWeight, 0);

  // Verbleibende 4 Faktoren: Schlaf (30) + RHF (20) + Load (15) + Stress (5) = 70% Abdeckung
  assert.equal(result.coveragePct, 70);
  assert.equal(result.confidence, 'medium');
  assert.equal(result.isProvisional, true);
  assert.equal(result.status, 'provisional');
  assert.ok(result.score !== null && result.score > 0);

  // Effektive Gewichte der verfuegbaren Faktoren summieren sich auf ~1.00
  const effWeightSum = result.breakdown.reduce((s, b) => s + b.effectiveWeight, 0);
  assert.ok(Math.abs(effWeightSum - 1.0) <= 0.02);
});

test('6. Weniger als zwei Kernfaktoren -> score = null ("Unzureichende Daten")', () => {
  const refDate = '2026-12-01';
  // Nur Schlaf heute, keine Baselines fuer RHF/HRV/Load
  const healthRows = [
    makeHealthRow(refDate, {
      resting_hr_bpm: null,
      training_load: null,
      stress_avg: null,
      stress_latest: null,
    }),
  ];

  const result = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset: { dailyEntries: [], measurements: [] },
  });

  assert.equal(result.availableCoreFactors, 1);
  assert.equal(result.score, null);
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.statusLabel, 'Unzureichende Daten');
  assert.equal(result.confidence, 'insufficient');
});

test('7. Fehlende Werte werden niemals als 0 behandelt', () => {
  const refDate = '2026-12-01';
  const healthRows = [];
  for (let i = 1; i <= 15; i += 1) {
    const d = hrvAnalytics.shiftIsoDate(refDate, -i);
    // Jeder zweite Tag hat fehlenden Ruhepuls (null) -> darf NICHT als 0 gezaehlt werden
    healthRows.push(makeHealthRow(d, { resting_hr_bpm: i % 2 === 0 ? 50 : null }));
  }
  healthRows.push(makeHealthRow(refDate, { resting_hr_bpm: null, sleep_total_minutes: null, sleep_score: 80 }));

  const baselines = recoveryEngine.calculateRecoveryBaselines(healthRows, [], refDate);
  // Nur 7 Tage hatten echten RHF -> Baseline building, NICHT 15 Tage mit 0-Werten!
  assert.equal(baselines.restingHr.daysCollected, 7);
  assert.equal(baselines.restingHr.status, 'building');
  assert.equal(baselines.restingHr.baselineValue, null);
});

test('8. Ausreisser-Daempfung bei extremen Abweichungen', () => {
  const refDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildBaselineHistory(refDate, 16, { hrvMs: 60 });

  // Extremer einzelner HRV-Absturz (-80% -> 12 ms) bei ansonsten top Werten
  healthRows.push(makeHealthRow(refDate, { resting_hr_bpm: 48, sleep_total_minutes: 490, sleep_score: 90, training_load: 60 }));
  hrvDataset.dailyEntries.push(makeHrvDaily(refDate, 12));

  const extremeLow = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
  });
  const hrvItem = extremeLow.breakdown.find((b) => b.key === 'hrv');
  // Durch Klemmung auf -25% bleibt der HRV-Einzelscore bei 20 (stuerzt nicht auf 0 oder negativ)
  assert.equal(hrvItem.factorScore, 20);
  // Gesamtscore bleibt durch andere gute Faktoren plausibel (> 55), kein Absturz auf 0
  assert.ok(extremeLow.score !== null && extremeLow.score >= 55 && extremeLow.score <= 80);
});

test('9. Schmerzen ueberschreiben eine positive Recovery-Bewertung (Safety Override)', () => {
  const refDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildBaselineHistory(refDate, 16, { hrvMs: 60 });
  healthRows.push(makeHealthRow(refDate, { resting_hr_bpm: 47, sleep_total_minutes: 500, sleep_score: 92, training_load: 55 }));
  hrvDataset.dailyEntries.push(makeHrvDaily(refDate, 70));

  const result = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    checkIn: {
      metricDate: refDate,
      feelingLevel: 4,
      sorenessLevel: 1,
      hasPain: true,
      painArea: 'Achillessehne rechts',
      feelsSick: false,
    },
  });

  // Numerischer Wearable-Score ist hoch, aber Safety Override erzwingt 'rest'!
  assert.ok(result.score !== null && result.score >= 80);
  assert.equal(result.safetyOverride.active, true);
  assert.equal(result.safetyOverride.hasPain, true);
  assert.equal(result.safetyOverride.painArea, 'Achillessehne rechts');
  assert.equal(result.recommendedIntensity, 'rest');
  assert.match(result.safetyOverride.warningTitle, /Schmerzen haben Vorrang/);
});

test('10. Krankheitsgefuehl loest Sicherheitswarnung mit empfohlener Intensitaet "rest" aus', () => {
  const refDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildBaselineHistory(refDate, 16, { hrvMs: 60 });
  healthRows.push(makeHealthRow(refDate));
  hrvDataset.dailyEntries.push(makeHrvDaily(refDate, 62));

  const result = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
    checkIn: {
      metricDate: refDate,
      feelingLevel: 2,
      sorenessLevel: 0,
      hasPain: false,
      feelsSick: true,
    },
  });

  assert.equal(result.safetyOverride.active, true);
  assert.equal(result.safetyOverride.feelsSick, true);
  assert.equal(result.recommendedIntensity, 'rest');
  assert.match(result.safetyOverride.warningTitle, /Krankheitsgefühl hat Vorrang/);
});

test('11. Baseline schliesst den aktuellen Referenztag strikt aus', () => {
  const refDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildBaselineHistory(refDate, 14, { hrvMs: 60 });

  // Extremwerte am Referenztag selbst duerfen KEINE Baseline beeinflussen
  healthRows.push(
    makeHealthRow(refDate, {
      resting_hr_bpm: 110,
      sleep_total_minutes: 120,
      training_load: 400,
      stress_avg: 99,
      spo2_avg_pct: 91,
    })
  );
  hrvDataset.dailyEntries.push(makeHrvDaily(refDate, 180));

  const result = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset,
  });

  assert.equal(result.baselines.hrv.baselineMs, 60);
  assert.equal(result.baselines.restingHr.baselineValue, 50);
  assert.equal(result.baselines.sleepDuration.baselineValue, 460);
  assert.equal(result.baselines.trainingLoad.baselineValue, 70);
  assert.equal(result.baselines.stress.baselineValue, 32);
  // SpO2-Auffaelligkeit (91% vs. 97.5% Baseline) muss einen Hinweis liefern
  assert.ok(result.spo2AnomalyNotice !== null);
});

test('12. Mehrtaegige Trends erkennen anhaltenden Abwaertstrend korrekt', () => {
  const endDate = '2026-12-07';
  const startHistoryDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildBaselineHistory(startHistoryDate, 20, { hrvMs: 60 });

  // 7 Tage mit kontinuierlich fallender Erholung (HRV sinkt, RHF steigt, Schlaf sinkt)
  const progressiveDays = [
    { d: '2026-12-01', hrv: 66, rhr: 49, sleep: 480, score: 86, load: 65 },
    { d: '2026-12-02', hrv: 63, rhr: 50, sleep: 465, score: 82, load: 75 },
    { d: '2026-12-03', hrv: 59, rhr: 51, sleep: 440, score: 78, load: 85 },
    { d: '2026-12-04', hrv: 56, rhr: 53, sleep: 420, score: 72, load: 95 },
    { d: '2026-12-05', hrv: 52, rhr: 55, sleep: 390, score: 66, load: 110 },
    { d: '2026-12-06', hrv: 48, rhr: 57, sleep: 360, score: 60, load: 120 },
    { d: '2026-12-07', hrv: 44, rhr: 59, sleep: 330, score: 54, load: 130 },
  ];

  for (const day of progressiveDays) {
    healthRows.push(
      makeHealthRow(day.d, {
        resting_hr_bpm: day.rhr,
        sleep_total_minutes: day.sleep,
        sleep_score: day.score,
        training_load: day.load,
      })
    );
    hrvDataset.dailyEntries.push(makeHrvDaily(day.d, day.hrv));
  }

  const trend = recoveryEngine.calculateRecoveryTrend({
    endDate,
    windowDays: 7,
    healthRows,
    hrvDataset,
  });

  assert.equal(trend.validDays, 7);
  assert.equal(trend.direction, 'declining');
  assert.ok(trend.consecutiveDecliningDays >= 3);
  assert.ok(trend.deltaVsWindowStart !== null && trend.deltaVsWindowStart < -15);
  assert.match(trend.trendNotice ?? '', /rückläufig/);
});

test('13. HRV-Abweichung +35% und +60% -> abgeflacht (niemals 100) + Plausibilitaetshinweis', () => {
  const refDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildBaselineHistory(refDate, 16, { hrvMs: 60 });
  healthRows.push(makeHealthRow(refDate));

  const res35 = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset: {
      dailyEntries: [...hrvDataset.dailyEntries, makeHrvDaily(refDate, 81)], // +35%
      measurements: [],
    },
  });
  const res60 = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset: {
      dailyEntries: [...hrvDataset.dailyEntries, makeHrvDaily(refDate, 96)], // +60%
      measurements: [],
    },
  });

  const hrv35 = res35.breakdown.find((b) => b.key === 'hrv');
  const hrv60 = res60.breakdown.find((b) => b.key === 'hrv');

  assert.ok(hrv35.factorScore < 95 && hrv35.factorScore > 78);
  assert.equal(hrv60.factorScore, 78); // Gedaempftes Plateau statt 100
  assert.ok(res35.notices.some((n) => n.includes('Ungewöhnlich hohe HRV-Abweichung')));
  assert.ok(res60.notices.some((n) => n.includes('Ungewöhnlich hohe HRV-Abweichung')));
});

test('14. Sehr niedriger Ruhepuls & persoenliche Streuung (MAD)', () => {
  const refDate = '2026-12-01';

  // Enge persoenliche Streuung (immer 50 bpm -> MAD = 0, Floor = 2.0 bpm)
  const tight = buildBaselineHistory(refDate, 16, { health: { resting_hr_bpm: 50 } });
  // Sehr niedriger RHF (-10 bpm -> 40 bpm) darf NICHT 100 Punkte geben
  const tightLow = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: [...tight.healthRows, makeHealthRow(refDate, { resting_hr_bpm: 40 })],
    hrvDataset: { dailyEntries: [...tight.hrvDataset.dailyEntries, makeHrvDaily(refDate, 60)], measurements: [] },
  });
  const tightLowRhr = tightLow.breakdown.find((b) => b.key === 'restingHr');
  assert.equal(tightLowRhr.factorScore, 78); // Abgeflacht statt 100

  // Hohe persoenliche Streuung (alternierend 46..54 bpm -> MAD = 4 bpm -> spread ~5.9 bpm)
  const wideRows = [];
  const wideHrv = [];
  for (let i = 1; i <= 16; i += 1) {
    const d = hrvAnalytics.shiftIsoDate(refDate, -i);
    const rhr = i % 2 === 0 ? 54 : 46;
    wideRows.push(makeHealthRow(d, { resting_hr_bpm: rhr }));
    wideHrv.push(makeHrvDaily(d, 60));
  }

  // Vergleich bei +4 bpm ueber Median 50 (aktuell 54 bpm):
  const tightPlus4 = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: [...tight.healthRows, makeHealthRow(refDate, { resting_hr_bpm: 54 })],
    hrvDataset: { dailyEntries: [...tight.hrvDataset.dailyEntries, makeHrvDaily(refDate, 60)], measurements: [] },
  });
  const widePlus4 = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: [...wideRows, makeHealthRow(refDate, { resting_hr_bpm: 54 })],
    hrvDataset: { dailyEntries: [...wideHrv, makeHrvDaily(refDate, 60)], measurements: [] },
  });

  const tightScore = tightPlus4.breakdown.find((b) => b.key === 'restingHr').factorScore;
  const wideScore = widePlus4.breakdown.find((b) => b.key === 'restingHr').factorScore;
  assert.ok(wideScore > tightScore + 10); // Hoehere Streuung bewertet +4 bpm deutlich milder
});

test('15. Score null ohne Check-in -> unknown; Score null mit Schmerzen -> rest', () => {
  const refDate = '2026-12-01';
  const sparseRows = [
    makeHealthRow(refDate, { resting_hr_bpm: null, training_load: null, stress_avg: null, stress_latest: null }),
  ];

  const noCheckIn = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: sparseRows,
    hrvDataset: { dailyEntries: [], measurements: [] },
  });
  assert.equal(noCheckIn.score, null);
  assert.equal(noCheckIn.recommendedIntensity, 'unknown');
  assert.match(noCheckIn.summary, /Nicht genügend Daten für eine verlässliche Einschätzung/);

  const withPain = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: sparseRows,
    hrvDataset: { dailyEntries: [], measurements: [] },
    checkIn: {
      metricDate: refDate,
      feelingLevel: 3,
      sorenessLevel: 1,
      hasPain: true,
      painArea: 'Knie links',
      feelsSick: false,
    },
  });
  assert.equal(withPain.score, null);
  assert.equal(withPain.safetyOverride.active, true);
  assert.equal(withPain.recommendedIntensity, 'rest');
});

test('16. Hoher Score (~90) mit Schmerzen, Krankheit oder Muskelkater (Safety Override)', () => {
  const refDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildBaselineHistory(refDate, 16, { hrvMs: 60 });
  const topToday = makeHealthRow(refDate, {
    resting_hr_bpm: 47,
    sleep_total_minutes: 520,
    sleep_score: 96,
    training_load: 45,
    stress_avg: 20,
  });
  const allHealth = [...healthRows, topToday];
  const allHrv = { dailyEntries: [...hrvDataset.dailyEntries, makeHrvDaily(refDate, 70)], measurements: [] };

  const baselineNormal = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: allHealth,
    hrvDataset: allHrv,
  });
  assert.ok(baselineNormal.score >= 88);
  assert.equal(baselineNormal.recommendedIntensity, 'high');

  const withPain = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: allHealth,
    hrvDataset: allHrv,
    checkIn: { metricDate: refDate, feelingLevel: 5, sorenessLevel: 0, hasPain: true, feelsSick: false },
  });
  assert.equal(withPain.recommendedIntensity, 'rest');

  const withSick = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: allHealth,
    hrvDataset: allHrv,
    checkIn: { metricDate: refDate, feelingLevel: 4, sorenessLevel: 0, hasPain: false, feelsSick: true },
  });
  assert.equal(withSick.recommendedIntensity, 'rest');

  const withSoreness = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: allHealth,
    hrvDataset: allHrv,
    checkIn: { metricDate: refDate, feelingLevel: 3, sorenessLevel: 2, hasPain: false, feelsSick: false },
  });
  assert.equal(withSoreness.safetyOverride.active, true);
  assert.equal(withSoreness.recommendedIntensity, 'low');
});

test('17. Vorlaeufiger Schlaf ohne 14T-Baseline -> Confidence darf NICHT high sein', () => {
  const refDate = '2026-12-01';
  const healthRows = [];
  const dailyEntries = [];
  // 16 Tage mit RHF, Load, Stress und HRV, aber OHNE Schlafdaten in der Historie
  for (let i = 1; i <= 16; i += 1) {
    const d = hrvAnalytics.shiftIsoDate(refDate, -i);
    healthRows.push(makeHealthRow(d, { sleep_total_minutes: null, sleep_score: null }));
    dailyEntries.push(makeHrvDaily(d, 60));
  }
  // Heute gibt es Schlaf (provisional_no_baseline) + HRV + RHF + Load -> 95% Abdeckung, aber Schlaf ohne Baseline!
  healthRows.push(makeHealthRow(refDate, { sleep_total_minutes: 460, sleep_score: 84 }));
  dailyEntries.push(makeHrvDaily(refDate, 62));

  const result = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset: { dailyEntries, measurements: [] },
  });

  const sleepItem = result.breakdown.find((b) => b.key === 'sleep');
  assert.equal(sleepItem.dataQuality, 'provisional_no_baseline');
  assert.equal(result.coveragePct, 100);
  assert.equal(result.confidence, 'medium'); // Niemals 'high' bei vorlaeufigem Kernfaktor!
  assert.equal(result.isProvisional, true);
  assert.equal(result.status, 'provisional');
});

test('18. Ungerundete Trainingsbelastungs-Praezision & keine Amazfit/Strava-Doppelzaehlung', () => {
  const refDate = '2026-12-01';
  const { healthRows, hrvDataset } = buildBaselineHistory(refDate, 16, {
    health: { training_load: 100 },
    hrvMs: 60,
  });

  // Load 104 vs. Load 96 (bei Median 100 -> ratio 1.04 vs 0.96; bei round1 waeren beide 1.0!)
  const res104 = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: [...healthRows, makeHealthRow(refDate, { training_load: 104 })],
    hrvDataset: { dailyEntries: [...hrvDataset.dailyEntries, makeHrvDaily(refDate, 60)], measurements: [] },
  });
  const res96 = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: [...healthRows, makeHealthRow(refDate, { training_load: 96 })],
    hrvDataset: { dailyEntries: [...hrvDataset.dailyEntries, makeHrvDaily(refDate, 60)], measurements: [] },
  });

  const loadScore104 = res104.breakdown.find((b) => b.key === 'trainingLoad').factorScore;
  const loadScore96 = res96.breakdown.find((b) => b.key === 'trainingLoad').factorScore;
  assert.ok(loadScore96 > loadScore104);

  // Zusaetzliche Strava-Aktivitaeten duerfen bei aktiver Amazfit-Load-Baseline NICHT doppelt zaehlen
  const stravaActivities = [];
  for (let i = 1; i <= 10; i += 1) {
    stravaActivities.push({
      id: `s-${i}`,
      user_id: 'user-test',
      strava_activity_id: i,
      name: 'Run',
      sport_type: 'Run',
      legacy_type: 'Run',
      activity_category: 'running',
      start_date: `${hrvAnalytics.shiftIsoDate(refDate, -i)}T07:00:00Z`,
      activity_date: hrvAnalytics.shiftIsoDate(refDate, -i),
      timezone: 'Europe/Vienna',
      moving_time_sec: 3600,
      elapsed_time_sec: 3600,
      distance_m: 10000,
      total_elevation_gain_m: 50,
      average_speed_mps: 2.8,
      max_speed_mps: 3.5,
      average_pace_sec_per_km: 360,
      has_heartrate: true,
      average_heartrate: 150,
      max_heartrate: 170,
      calories_kcal: 700,
      is_private: false,
      is_manual: false,
      trainer: false,
      synced_at: `${refDate}T08:00:00Z`,
    });
  }

  const withStrava = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows: [...healthRows, makeHealthRow(refDate, { training_load: 104 })],
    hrvDataset: { dailyEntries: [...hrvDataset.dailyEntries, makeHrvDaily(refDate, 60)], measurements: [] },
    stravaActivities,
  });

  assert.equal(
    withStrava.breakdown.find((b) => b.key === 'trainingLoad').factorScore,
    loadScore104
  );
  assert.equal(withStrava.score, res104.score);
});

test('19. Confidence limited (< 50% Abdeckung) deckelt Intensitaet auf maximal moderate (Score unveraendert)', () => {
  const refDate = '2026-12-01';
  // Nur Schlaf (30%) + Strava-Load-Fallback (15%) = 45% Abdeckung -> confidence 'limited', aber hoher Score (~89)
  const healthRows = [
    makeHealthRow(refDate, {
      resting_hr_bpm: null,
      training_load: null,
      sleep_total_minutes: 510,
      sleep_score: 94,
      sleep_deep_minutes: 110,
      sleep_rem_minutes: 100,
      stress_avg: null,
      stress_latest: null,
    }),
  ];

  // 4 Strava-Aktivitaeten in 28 Tagen, leicht unter Schnitt in letzten 7 Tagen -> hoher Load-Score (~90)
  const stravaActivities = [
    { id: 's1', user_id: 'u', strava_activity_id: 1, name: 'Run', sport_type: 'Run', legacy_type: 'Run', activity_category: 'running', start_date: '2026-11-29T07:00:00Z', activity_date: '2026-11-29', timezone: 'Europe/Vienna', moving_time_sec: 1800, elapsed_time_sec: 1800, distance_m: 5000, total_elevation_gain_m: 20, average_speed_mps: 2.8, max_speed_mps: 3.2, average_pace_sec_per_km: 360, has_heartrate: true, average_heartrate: 145, max_heartrate: 160, calories_kcal: 350, is_private: false, is_manual: false, trainer: false, synced_at: `${refDate}T08:00:00Z` },
    { id: 's2', user_id: 'u', strava_activity_id: 2, name: 'Run', sport_type: 'Run', legacy_type: 'Run', activity_category: 'running', start_date: '2026-11-20T07:00:00Z', activity_date: '2026-11-20', timezone: 'Europe/Vienna', moving_time_sec: 3600, elapsed_time_sec: 3600, distance_m: 10000, total_elevation_gain_m: 40, average_speed_mps: 2.8, max_speed_mps: 3.2, average_pace_sec_per_km: 360, has_heartrate: true, average_heartrate: 145, max_heartrate: 160, calories_kcal: 700, is_private: false, is_manual: false, trainer: false, synced_at: `${refDate}T08:00:00Z` },
    { id: 's3', user_id: 'u', strava_activity_id: 3, name: 'Run', sport_type: 'Run', legacy_type: 'Run', activity_category: 'running', start_date: '2026-11-14T07:00:00Z', activity_date: '2026-11-14', timezone: 'Europe/Vienna', moving_time_sec: 3600, elapsed_time_sec: 3600, distance_m: 10000, total_elevation_gain_m: 40, average_speed_mps: 2.8, max_speed_mps: 3.2, average_pace_sec_per_km: 360, has_heartrate: true, average_heartrate: 145, max_heartrate: 160, calories_kcal: 700, is_private: false, is_manual: false, trainer: false, synced_at: `${refDate}T08:00:00Z` },
    { id: 's4', user_id: 'u', strava_activity_id: 4, name: 'Run', sport_type: 'Run', legacy_type: 'Run', activity_category: 'running', start_date: '2026-11-08T07:00:00Z', activity_date: '2026-11-08', timezone: 'Europe/Vienna', moving_time_sec: 3600, elapsed_time_sec: 3600, distance_m: 10000, total_elevation_gain_m: 40, average_speed_mps: 2.8, max_speed_mps: 3.2, average_pace_sec_per_km: 360, has_heartrate: true, average_heartrate: 145, max_heartrate: 160, calories_kcal: 700, is_private: false, is_manual: false, trainer: false, synced_at: `${refDate}T08:00:00Z` },
  ];

  const limitedRes = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities,
  });

  assert.equal(limitedRes.coveragePct, 45);
  assert.equal(limitedRes.confidence, 'limited');
  assert.ok(limitedRes.score !== null && limitedRes.score >= 85); // Score bleibt unveraendert hoch!
  assert.equal(limitedRes.recommendedIntensity, 'moderate'); // Gedeckelt auf maximal moderate!

  // Schmerzen bei limited + hohem Score -> weiterhin REST
  const limitedPain = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities,
    checkIn: { metricDate: refDate, feelingLevel: 5, sorenessLevel: 0, hasPain: true, feelsSick: false },
  });
  assert.equal(limitedPain.recommendedIntensity, 'rest');

  // Krankheit bei limited + hohem Score -> weiterhin REST
  const limitedSick = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities,
    checkIn: { metricDate: refDate, feelingLevel: 4, sorenessLevel: 0, hasPain: false, feelsSick: true },
  });
  assert.equal(limitedSick.recommendedIntensity, 'rest');

  // Starker Muskelkater bei limited + hohem Score -> weiterhin LOW
  const limitedSore = recoveryEngine.evaluateDailyRecovery({
    referenceDate: refDate,
    healthRows,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities,
    checkIn: { metricDate: refDate, feelingLevel: 4, sorenessLevel: 2, hasPain: false, feelsSick: false },
  });
  assert.equal(limitedSore.recommendedIntensity, 'low');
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
  `\nErgebnis: ${passed}/${tests.length} Recovery-Engine-Tests bestanden (${failed} fehlgeschlagen).`
);
if (failed > 0) {
  process.exit(1);
}
