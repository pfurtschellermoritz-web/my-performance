/**
 * Automatisierte Tests fuer My Performance 2.0 – Phase 5.3 (Fitness Age & Fitness Score)
 * Rein lokal, deterministisch, 0 Zugriffe auf Produktionsdaten.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// In-Memory AsyncStorage Mock fuer lokale Profil-Tests
const storageMap = new Map();
const mockAsyncStorage = {
  async getItem(key) {
    return storageMap.has(key) ? storageMap.get(key) : null;
  },
  async setItem(key, val) {
    storageMap.set(key, String(val));
  },
  async removeItem(key) {
    storageMap.delete(key);
  },
};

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
    if (specifier === '@react-native-async-storage/async-storage') {
      return { default: mockAsyncStorage, ...mockAsyncStorage };
    }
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

const profileSvc = loadTsModule('src/services/fitness-profile.ts');
const engine = loadTsModule('src/data/fitness-age-engine.ts');

// --- Testdaten-Fabriken ---

function makeAmazfitRow(metricDate, overrides = {}) {
  return {
    id: `row-${metricDate}`,
    user_id: 'user-1',
    metric_date: metricDate,
    timezone: 'Europe/Vienna',
    resting_hr_bpm: 48,
    hr_avg_bpm: 62,
    hr_min_bpm: 44,
    hr_max_bpm: 145,
    hr_sample_count: 150,
    sleep_total_minutes: 470,
    sleep_score: 80,
    sleep_deep_minutes: 80,
    sleep_rem_minutes: 110,
    sleep_light_minutes: 250,
    sleep_wake_minutes: 10,
    sleep_start_minute: null,
    sleep_end_minute: null,
    nap_total_minutes: null,
    stress_avg: 30,
    stress_max: 60,
    stress_latest: 28,
    stress_sample_count: 40,
    spo2_avg_pct: 97,
    spo2_min_pct: 95,
    spo2_latest_pct: 97,
    spo2_sample_count: 15,
    steps: 8600,
    steps_target: 10000,
    calories_kcal: 520,
    calories_target_kcal: 600,
    vo2_max: 50,
    training_load: 250,
    full_recovery_time_raw: '14h',
    hrv_rmssd_ms: null,
    hrv_source: null,
    strava_workout_count: null,
    strava_duration_sec: null,
    strava_distance_m: null,
    strava_elevation_gain_m: null,
    data_sources: ['zepp_os'],
    first_recorded_at: `${metricDate}T07:00:00.000Z`,
    last_recorded_at: `${metricDate}T19:00:00.000Z`,
    snapshot_count: 2,
    created_at: `${metricDate}T07:00:00.000Z`,
    updated_at: `${metricDate}T19:00:00.000Z`,
    ...overrides,
  };
}

function makeStravaOnlyRow(metricDate) {
  return {
    ...makeAmazfitRow(metricDate, {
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
      data_sources: ['strava'],
      snapshot_count: 0,
    }),
  };
}

function makeStravaActivity(dateIso, overrides = {}) {
  return {
    id: `act-${dateIso}-${Math.random().toString(36).slice(2, 6)}`,
    user_id: 'user-1',
    strava_activity_id: Math.floor(Math.random() * 1_000_000),
    name: 'Lauf',
    sport_type: 'Run',
    legacy_type: 'Run',
    activity_category: 'running',
    start_date: `${dateIso}T07:30:00.000Z`,
    activity_date: dateIso,
    timezone: 'Europe/Vienna',
    moving_time_sec: 3000,
    elapsed_time_sec: 3100,
    distance_m: 10000,
    total_elevation_gain_m: 80,
    average_speed_mps: 3.3,
    max_speed_mps: 4.1,
    average_pace_sec_per_km: 300,
    has_heartrate: true,
    average_heartrate: 145,
    max_heartrate: 168,
    calories_kcal: 650,
    is_private: false,
    is_manual: false,
    trainer: false,
    synced_at: `${dateIso}T09:00:00.000Z`,
    ...overrides,
  };
}

function buildConsecutiveAmazfitDays(endIso, count, overrides = {}) {
  const rows = [];
  const [y, m, d] = endIso.split('-').map(Number);
  const endMs = Date.UTC(y, m - 1, d);
  for (let i = 0; i < count; i += 1) {
    const dt = new Date(endMs - i * 86_400_000);
    const iso = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
      dt.getUTCDate()
    ).padStart(2, '0')}`;
    rows.push(makeAmazfitRow(iso, overrides));
  }
  return rows;
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1. & 2. HUNT3-Referenzwerte (Mean ± SD), z-Wert und Perzentil-Naeherung', () => {
  // Maenner 30-39: Mean 49.1 ± 7.5
  const profile = { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' }; // 35 J. am 2026-12-08
  const rows = buildConsecutiveAmazfitDays('2026-12-08', 28, { vo2_max: 49.1 });

  const vm = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rows,
    stravaActivities: [
      makeStravaActivity('2026-12-07'),
      makeStravaActivity('2026-12-03'),
      makeStravaActivity('2026-11-29'),
      makeStravaActivity('2026-11-22'),
    ],
    strengthWorkouts: [],
  });

  assert.equal(vm.modelVersion, '1.1.0');
  assert.equal(vm.fitnessAge.status, 'in_reference_range');
  assert.equal(vm.fitnessAge.ageBandLabel, '30–39');
  assert.equal(vm.fitnessAge.referenceMean, 49.1);
  assert.equal(vm.fitnessAge.referenceSd, 7.5);
  assert.equal(vm.fitnessAge.zScore, 0);
  assert.equal(vm.fitnessAge.estimatedPercentile, 50);
  assert.equal(vm.fitnessAge.fitnessAgeYears, 35);
  assert.match(vm.fitnessAge.primaryHeadlineText, /50\. Perzentil/);
  assert.match(vm.fitnessAge.secondaryAgeText, /35,0 Jahre/);
  // 28 unveraenderte Tage mit konstantem VO2max -> vo2Freshness ist verzoegert/veraltet (nicht kuenstlich aktuell)
  assert.ok(
    vm.fitnessAge.vo2Freshness === 'verzoegert' || vm.fitnessAge.vo2Freshness === 'veraltet',
    `Konstante 28T-Syncs duerfen nicht als aktuell gelten (war ${vm.fitnessAge.vo2Freshness})`
  );

  // Perzentil-Naeherung fuer z = +1.05 (~85. Perzentil) und z = -1.0 (~16. Perzentil)
  assert.equal(engine.approximateNormalPercentile(1.05), 85);
  assert.equal(engine.approximateNormalPercentile(-1.0), 16);
});

test('3. Werte oberhalb (VO2max 57 > 54.4) und unterhalb des HUNT3-Referenzbereichs erzeugen keine kuenstliche Alterszahl', () => {
  const profile = { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' };

  // Oberhalb 20-29 Mean (54.4) -> aktueller Live-Fall mit 12 Tagen & VO2max 57
  const rowsAbove = buildConsecutiveAmazfitDays('2026-12-08', 12, { vo2_max: 57 });
  const vmAbove = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rowsAbove,
    stravaActivities: [],
    strengthWorkouts: [],
  });
  assert.equal(vmAbove.fitnessAge.status, 'above_reference_range');
  assert.strictEqual(vmAbove.fitnessAge.fitnessAgeYears, null);
  assert.strictEqual(vmAbove.fitnessAge.ageDeltaYears, null);
  assert.equal(vmAbove.fitnessAge.confidence, 'provisional');
  assert.equal(vmAbove.fitnessAge.zScore, 1.1);
  assert.equal(vmAbove.fitnessAge.estimatedPercentile, 86);
  assert.match(vmAbove.fitnessAge.primaryHeadlineText, /86\. Perzentil/);
  assert.match(vmAbove.fitnessAge.secondaryAgeText, /Über 20–29-Referenzmittelwert/);

  // Unterhalb 60-69 Mean (39.2)
  const rowsBelow = buildConsecutiveAmazfitDays('2026-12-08', 12, { vo2_max: 34 });
  const vmBelow = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rowsBelow,
    stravaActivities: [],
    strengthWorkouts: [],
  });
  assert.equal(vmBelow.fitnessAge.status, 'below_reference_range');
  assert.strictEqual(vmBelow.fitnessAge.fitnessAgeYears, null);
});

test('4. & 5. Fehlendes/ungueltiges Geburtsdatum, lokales AsyncStorage-Profil pro User & neutrale Referenzgruppe', async () => {
  storageMap.clear();

  // Ungueltige Geburtsdaten werden abgelehnt
  assert.equal(profileSvc.validateBirthDate('2027-01-01', '2026-12-08').ok, false);
  assert.equal(profileSvc.validateBirthDate('1991-02-30', '2026-12-08').ok, false);
  assert.equal(profileSvc.validateBirthDate('not-a-date', '2026-12-08').ok, false);

  // Lokale Speicherung strikt getrennt pro Benutzer
  await profileSvc.saveLocalFitnessProfile(
    'user-a',
    { birthDate: '1991-05-14', referenceGroup: 'male' },
    '2026-12-08'
  );
  const loadedA = await profileSvc.loadLocalFitnessProfile('user-a');
  const loadedB = await profileSvc.loadLocalFitnessProfile('user-b');
  assert.equal(loadedA?.birthDate, '1991-05-14');
  assert.equal(loadedA?.referenceGroup, 'male');
  assert.strictEqual(loadedB, null);

  // Fehlendes Geburtsdatum -> missing_profile
  const vmNoBirth = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: null,
    healthRows: buildConsecutiveAmazfitDays('2026-12-08', 12, { vo2_max: 52 }),
    stravaActivities: [],
    strengthWorkouts: [],
  });
  assert.equal(vmNoBirth.fitnessAge.status, 'missing_profile');
  assert.equal(vmNoBirth.fitnessAge.confidence, 'unavailable');

  // Neutrale Referenzgruppe -> bleibt provisional (groessere Streuung)
  const vmNeutral = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '1991-05-14', referenceGroup: 'neutral', updatedAt: '' },
    healthRows: buildConsecutiveAmazfitDays('2026-12-08', 28, { vo2_max: 45 }),
    stravaActivities: [
      makeStravaActivity('2026-12-07'),
      makeStravaActivity('2026-12-03'),
      makeStravaActivity('2026-11-29'),
      makeStravaActivity('2026-11-22'),
    ],
    strengthWorkouts: [],
  });
  assert.equal(vmNeutral.fitnessAge.confidence, 'provisional');
  assert.equal(vmNeutral.fitnessAge.referenceGroup, 'neutral');
});

test('6. VO2max-Deduplizierung unterscheidet Wertänderungen sauber von Rohzeilen', () => {
  const rows = [
    makeAmazfitRow('2026-11-26', { vo2_max: 56 }),
    makeAmazfitRow('2026-11-28', { vo2_max: 56 }),
    makeAmazfitRow('2026-12-06', { vo2_max: 56 }),
    makeAmazfitRow('2026-12-07', { vo2_max: 57 }),
    makeAmazfitRow('2026-12-08', { vo2_max: 57 }),
  ];

  const dedup = engine.extractDeduplicatedVo2Series(rows);
  assert.equal(dedup.latestVo2, 57);
  assert.equal(dedup.distinctValuesCount, 2);
  assert.equal(dedup.valueChangesCount, 1);
  assert.equal(dedup.milestones.length, 2);
});

test('7. Fitness Score: 5 Saeulen (25/20/20/20/15), dynamische Gewichtung, RHR-Korridor & Spitzenwochen-Schutz', () => {
  // Nur 3 aktive Saeulen (kein Strava -> Ausdauer & Kraft insufficient_data), 10 Amazfit-Tage -> dynamische Gewichtung auf 100 %
  const rows = buildConsecutiveAmazfitDays('2026-12-08', 10, {
    resting_hr_bpm: 41, // < 45 bpm -> KEIN Extra-Bonus ueber 95!
    vo2_max: null,
    sleep_total_minutes: 480,
    steps: 8500,
  });

  const vmPartial = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '1991-05-14', referenceGroup: 'male', updatedAt: '' },
    healthRows: rows,
    stravaActivities: [],
    strengthWorkouts: [],
  });

  assert.equal(vmPartial.fitnessScore.modelVersion, '1.1.0');
  assert.equal(vmPartial.fitnessScore.available, true);
  assert.equal(vmPartial.fitnessScore.activePillarsCount, 3);
  const targetWeights = vmPartial.fitnessScore.pillars.map((p) => p.targetWeightPct);
  assert.deepEqual(targetWeights, [25, 20, 20, 20, 15]);
  const effWeightSum = vmPartial.fitnessScore.pillars.reduce(
    (sum, p) => sum + p.effectiveWeightPct,
    0
  );
  assert.equal(effWeightSum, 100);
  const cardio = vmPartial.fitnessScore.pillars.find((p) => p.key === 'cardio');
  assert.equal(cardio.score, 95); // < 45 bpm gedeckelt bei 95
  assert.equal(cardio.category, 'capacity');
  assert.equal(vmPartial.fitnessScore.capacityScore, 95);
  assert.ok(typeof vmPartial.fitnessScore.habitsScore === 'number');

  // Spitzenwochen-Schutz: 1 Woche mit 300 Min. und 3 inaktive Wochen -> Wochen-Median ist 0!
  const vmSpike = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '1991-05-14', referenceGroup: 'male', updatedAt: '' },
    healthRows: rows,
    stravaActivities: [makeStravaActivity('2026-12-07', { moving_time_sec: 18000 })],
    strengthWorkouts: [],
  });
  const endurance = vmSpike.fitnessScore.pillars.find((p) => p.key === 'endurance');
  assert.ok(endurance.score < 50, `Spitzenwoche darf keinen hohen Score ergeben (war ${endurance.score})`);
});

test('8. & 9. Strava-only-Ausschluss & duplikatfreie Hybrid-Krafttrainingsdaten', () => {
  const stravaStrength = makeStravaActivity('2026-12-06', {
    id: 'strava-str-1',
    sport_type: 'WeightTraining',
    activity_category: 'strength',
    moving_time_sec: 3000,
  });
  const linkedManualWorkout = {
    id: 'w-manual-linked',
    user_id: 'user-1',
    source: 'manual',
    strava_activity_id: 'strava-str-1', // verknuepft -> darf nur 1x zaehlen!
    template_id: null,
    title: 'Oberkörper',
    workout_date: '2026-12-06',
    started_at: '2026-12-06T17:00:00Z',
    duration_min: 50,
    notes: null,
    created_at: '2026-12-06T17:00:00Z',
    updated_at: '2026-12-06T17:50:00Z',
  };

  const rows = [
    ...buildConsecutiveAmazfitDays('2026-12-08', 8),
    makeStravaOnlyRow('2026-11-15'),
    makeStravaOnlyRow('2026-11-10'),
  ];

  const vm = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '1991-05-14', referenceGroup: 'male', updatedAt: '' },
    healthRows: rows,
    stravaActivities: [stravaStrength],
    strengthWorkouts: [linkedManualWorkout],
  });

  assert.equal(vm.dataReadiness.stravaOnlyExcluded, 2);
  const strengthPillar = vm.fitnessScore.pillars.find((p) => p.key === 'strength');
  assert.match(strengthPillar.valueSummary, /^1 Einh\./);
});

test('10. & 11. Historische Berechnung ohne Zukunftsdaten & ehrliche Luecken bei fehlenden Messwerten', () => {
  const rows = [
    ...buildConsecutiveAmazfitDays('2026-11-10', 8, { vo2_max: 50 }),
    ...buildConsecutiveAmazfitDays('2026-12-08', 8, { vo2_max: 55 }),
  ];

  const vm = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '1991-05-14', referenceGroup: 'male', updatedAt: '' },
    healthRows: rows,
    stravaActivities: [],
    strengthWorkouts: [],
    historyWindowDays: 90,
  });

  // Punkt vor dem 2026-11-03 darf noch keinen VO2max aus der Zukunft (55) sehen!
  const earlyPoint = vm.history.points.find((p) => p.dateIso < '2026-11-01');
  assert.ok(earlyPoint);
  assert.strictEqual(earlyPoint.vo2Max, null);
  assert.strictEqual(earlyPoint.fitnessScore, null);

  // Punkt um Mitte November darf nur 50 sehen, niemals die 55 aus Dezember!
  const midPoint = vm.history.points.find(
    (p) => p.dateIso >= '2026-11-10' && p.dateIso < '2026-12-01'
  );
  assert.ok(midPoint);
  assert.equal(midPoint.vo2Max, 50);

  // Letzter Punkt sieht 55
  const lastPoint = vm.history.points[vm.history.points.length - 1];
  assert.equal(lastPoint.vo2Max, 55);
});

test('12. UI-Integration & Regression: recovery.tsx, 6 Segmente & kein Geburtsdatum an Supabase', () => {
  const recoverySrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'app', '(tabs)', 'recovery.tsx'),
    'utf8'
  );
  const viewSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'components', 'health', 'health-fitness-age-view.tsx'),
    'utf8'
  );
  const profileSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'services', 'fitness-profile.ts'),
    'utf8'
  );

  assert.match(recoverySrc, /id:\s*'fitness_age',\s*label:\s*'Fitness Age'/);
  assert.match(recoverySrc, /<HealthFitnessAgeView/);
  assert.match(recoverySrc, /<RecoveryHero/);
  assert.match(recoverySrc, /<HealthVitalsView/);
  assert.match(recoverySrc, /<HealthSleepView/);
  assert.match(recoverySrc, /<HealthActivityView/);
  assert.match(recoverySrc, /<HealthDataQualityView/);

  assert.match(viewSrc, /buildFitnessAgeDashboardViewModel/);
  assert.match(viewSrc, /Eigene My-Performance-Produktmethodik/);
  assert.match(viewSrc, /primaryHeadlineText/);
  assert.match(viewSrc, /secondaryAgeText/);
  assert.match(viewSrc, /capacityScore/);
  assert.match(viewSrc, /habitsScore/);
  assert.match(viewSrc, /medicalDisclaimer/);
  assert.doesNotMatch(profileSrc, /@\/lib\/supabase/);
});

test('13. Kontinuierliche HUNT3-Altersinterpolation ohne Geburtstagssprung (29 vs. 30 Jahre)', () => {
  const ref25 = engine.interpolateHunt3ReferenceForAge(25, 'male');
  const ref35 = engine.interpolateHunt3ReferenceForAge(35, 'male');
  assert.equal(ref25?.mean, 54.4);
  assert.equal(ref25?.sd, 8.4);
  assert.equal(ref35?.mean, 49.1);
  assert.equal(ref35?.sd, 7.5);

  const ref29 = engine.interpolateHunt3ReferenceForAge(29, 'male');
  const ref30 = engine.interpolateHunt3ReferenceForAge(30, 'male');
  assert.ok(ref29 && ref30);
  const delta = Math.abs(ref29.mean - ref30.mean);
  assert.ok(
    delta > 0 && delta < 0.7,
    `Alterswechsel 29->30 muss stetig sein (erwartet ~0,53, war ${delta})`
  );
});

test('14. Ehrliche VO2max-Aktualitaet: unveraenderte Syncs verlaengern Aktualitaet NICHT', () => {
  const profile = { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' };

  // Fall A: Letzte Wertaenderung vor 2 Tagen -> aktuell
  const rowsFresh = [
    ...buildConsecutiveAmazfitDays('2026-12-05', 10, { vo2_max: 50 }),
    makeAmazfitRow('2026-12-06', { vo2_max: 51 }),
    makeAmazfitRow('2026-12-07', { vo2_max: 51 }),
    makeAmazfitRow('2026-12-08', { vo2_max: 51 }),
  ];
  const vmFresh = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rowsFresh,
    stravaActivities: [],
    strengthWorkouts: [],
  });
  assert.equal(vmFresh.fitnessAge.vo2LastChangeDate, '2026-12-06');
  assert.equal(vmFresh.fitnessAge.vo2DaysSinceLastChange, 2);
  assert.equal(vmFresh.fitnessAge.vo2Freshness, 'aktuell');

  // Fall B: 20 Tage taeglich unveraendert synchronisiert -> verzoegert (nicht aktuell!)
  const rowsDelayed = buildConsecutiveAmazfitDays('2026-12-08', 20, { vo2_max: 50 });
  const vmDelayed = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rowsDelayed,
    stravaActivities: [],
    strengthWorkouts: [],
  });
  assert.equal(vmDelayed.fitnessAge.vo2DaysSinceLastChange, 19);
  assert.equal(vmDelayed.fitnessAge.vo2Freshness, 'verzoegert');

  // Fall C: 35 Tage unveraendert synchronisiert -> veraltet
  const rowsStale = buildConsecutiveAmazfitDays('2026-12-08', 35, { vo2_max: 50 });
  const vmStale = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rowsStale,
    stravaActivities: [],
    strengthWorkouts: [],
  });
  assert.equal(vmStale.fitnessAge.vo2DaysSinceLastChange, 34);
  assert.equal(vmStale.fitnessAge.vo2Freshness, 'veraltet');
});

test('15. Striktes 3-Stufen-Datenmodell: valid vs. true_zero vs. insufficient_data', () => {
  const rows = buildConsecutiveAmazfitDays('2026-12-08', 14);
  const profile = { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' };

  // Fall A: Aktives Strava-Lauftracking im 28T-Fenster, aber 0 Krafttrainings -> Kraft ist true_zero (Score 0, im Nenner!)
  const vmTrueZero = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rows,
    stravaActivities: [
      makeStravaActivity('2026-12-07'),
      makeStravaActivity('2026-12-01'),
    ],
    strengthWorkouts: [],
  });
  const strengthTrueZero = vmTrueZero.fitnessScore.pillars.find((p) => p.key === 'strength');
  assert.equal(strengthTrueZero.dataStatus, 'true_zero');
  assert.equal(strengthTrueZero.available, true);
  assert.equal(strengthTrueZero.score, 0);
  assert.equal(strengthTrueZero.effectiveWeightPct, 20);

  // Fall B: Kein Strava-Tracking im 28T-Fenster, keine Bestaetigung -> Ausdauer & Kraft sind insufficient_data (ausgeschlossen!)
  const vmInsufficient = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rows,
    stravaActivities: [],
    strengthWorkouts: [],
  });
  const strengthInsuff = vmInsufficient.fitnessScore.pillars.find((p) => p.key === 'strength');
  const enduranceInsuff = vmInsufficient.fitnessScore.pillars.find((p) => p.key === 'endurance');
  assert.equal(strengthInsuff.dataStatus, 'insufficient_data');
  assert.equal(strengthInsuff.available, false);
  assert.strictEqual(strengthInsuff.score, null);
  assert.equal(enduranceInsuff.dataStatus, 'insufficient_data');
  assert.equal(enduranceInsuff.available, false);

  // Fall C: Explizite Nutzerbestaetigung ohne Strava -> true_zero
  const vmConfirmed = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rows,
    stravaActivities: [],
    strengthWorkouts: [],
    confirmations: { confirmedNoStrengthInWindow: true },
  });
  const strengthConfirmed = vmConfirmed.fitnessScore.pillars.find((p) => p.key === 'strength');
  assert.equal(strengthConfirmed.dataStatus, 'true_zero');
  assert.equal(strengthConfirmed.score, 0);
});

test('16. Alltagsaktivitaet bevorzugt Median lauf-freier Amazfit-Tage (>= 4) & Fallback mit Hinweis', () => {
  const profile = { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' };
  // 10 Tage: 6 lauf-freie Tage mit 6.000 Schritten, 4 Lauftage mit 18.000 Schritten
  const rows = [
    makeAmazfitRow('2026-12-08', { steps: 18000 }),
    makeAmazfitRow('2026-12-07', { steps: 6000 }),
    makeAmazfitRow('2026-12-06', { steps: 18000 }),
    makeAmazfitRow('2026-12-05', { steps: 6000 }),
    makeAmazfitRow('2026-12-04', { steps: 18000 }),
    makeAmazfitRow('2026-12-03', { steps: 6000 }),
    makeAmazfitRow('2026-12-02', { steps: 18000 }),
    makeAmazfitRow('2026-12-01', { steps: 6000 }),
    makeAmazfitRow('2026-11-30', { steps: 6000 }),
    makeAmazfitRow('2026-11-29', { steps: 6000 }),
  ];
  const runs = [
    makeStravaActivity('2026-12-08'),
    makeStravaActivity('2026-12-06'),
    makeStravaActivity('2026-12-04'),
    makeStravaActivity('2026-12-02'),
  ];

  const vmNonRun = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rows,
    stravaActivities: runs,
    strengthWorkouts: [],
  });
  const activityNonRun = vmNonRun.fitnessScore.pillars.find((p) => p.key === 'activity');
  assert.match(activityNonRun.valueSummary, /6\.000 Schr\. \(6 lauf-freie T\.\)/);
  assert.ok(activityNonRun.score < 85, 'Lauf-freie 6.000 Schritte duerfen nicht durch 18.000er Lauftage auf 100 verzerrt werden');

  // Fallback: nur 2 lauf-freie Tage -> alle Schritttage mit ehrlichem Hinweis
  const rowsFewNonRun = [
    makeAmazfitRow('2026-12-08', { steps: 14000 }),
    makeAmazfitRow('2026-12-07', { steps: 14000 }),
    makeAmazfitRow('2026-12-06', { steps: 14000 }),
    makeAmazfitRow('2026-12-05', { steps: 14000 }),
    makeAmazfitRow('2026-12-04', { steps: 5000 }),
    makeAmazfitRow('2026-12-03', { steps: 5000 }),
  ];
  const runsMany = [
    makeStravaActivity('2026-12-08'),
    makeStravaActivity('2026-12-07'),
    makeStravaActivity('2026-12-06'),
    makeStravaActivity('2026-12-05'),
  ];
  const vmFallback = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rowsFewNonRun,
    stravaActivities: runsMany,
    strengthWorkouts: [],
  });
  const activityFallback = vmFallback.fitnessScore.pillars.find((p) => p.key === 'activity');
  assert.match(activityFallback.valueSummary, /alle 6 T\./);
  assert.match(activityFallback.explanation, /Laufschritte/);
});

test('17. Historische Vergleichbarkeit (isComparable) & Modellversion v1.1.0 auf Verlaufspunkten', () => {
  const rows = buildConsecutiveAmazfitDays('2026-12-08', 28);
  const vm = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' },
    healthRows: rows,
    stravaActivities: [makeStravaActivity('2026-12-07')],
    strengthWorkouts: [],
    historyWindowDays: 30,
  });

  const last = vm.history.points[vm.history.points.length - 1];
  assert.equal(last.modelVersion, '1.1.0');
  assert.equal(last.isComparable, true);
  assert.ok(typeof last.capacityScore === 'number');
  assert.ok(typeof last.habitsScore === 'number');
});

test('18. Identische 7-Tage-Stichtagsabstaende rueckwaerts vom Referenzdatum (30T, 90T, 365T)', () => {
  const ref = '2026-12-08';
  for (const win of [30, 90, 365]) {
    const dates = engine.buildBackwardWeeklySnapshotDates(ref, win);
    assert.equal(dates[dates.length - 1], ref, `${win}T muss am Referenzdatum enden`);
    for (let i = 1; i < dates.length; i += 1) {
      const msPrev = Date.parse(`${dates[i - 1]}T00:00:00Z`);
      const msCurr = Date.parse(`${dates[i]}T00:00:00Z`);
      const diffDays = Math.round((msCurr - msPrev) / 86_400_000);
      assert.equal(diffDays, 7, `${win}T Abstand zwischen ${dates[i - 1]} und ${dates[i]} muss exakt 7 Tage sein`);
    }
  }
});

test('19. Gemeinsames Wochenraster zwischen 30T und 90T', () => {
  const ref = '2026-12-08';
  const dates30 = engine.buildBackwardWeeklySnapshotDates(ref, 30);
  const dates90 = engine.buildBackwardWeeklySnapshotDates(ref, 90);
  const tail90 = dates90.slice(dates90.length - dates30.length);
  assert.deepEqual(dates30, tail90);
});

test('20. Proportionale X-Achsenpositionen anhand echter Kalenderdaten', () => {
  const vm = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' },
    healthRows: buildConsecutiveAmazfitDays('2026-12-08', 12),
    stravaActivities: [makeStravaActivity('2026-12-07')],
    strengthWorkouts: [],
    historyWindowDays: 30,
  });

  // 30T startet am 2026-11-08; erster 7T-Stichtag ist 2026-11-10 (2 Tage nach Start -> 2/30 = 0.0667, NICHT 0!)
  const firstPt = vm.history.points[0];
  const lastPt = vm.history.points[vm.history.points.length - 1];
  assert.equal(firstPt.dateIso, '2026-11-10');
  assert.ok(Math.abs(firstPt.xPosition - 2 / 30) < 0.001, `Erwartet ~0.0667, war ${firstPt.xPosition}`);
  assert.equal(lastPt.dateIso, '2026-12-08');
  assert.equal(lastPt.xPosition, 1);

  // Achsenbeschriftung exakt auf tatsaechlichem 30T-Kalenderfenster
  assert.equal(vm.history.axisStartLabel, '08.11.');
  assert.equal(vm.history.axisMidLabel, '23.11.');
  assert.equal(vm.history.axisEndLabel, '08.12.');
});

test('21. Korrekte Jahresbeschriftung im 365T-Modus', () => {
  const vm365 = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' },
    healthRows: buildConsecutiveAmazfitDays('2026-12-08', 12),
    stravaActivities: [],
    strengthWorkouts: [],
    historyWindowDays: 365,
  });

  assert.equal(vm365.history.axisStartLabel, '08.12.25');
  assert.equal(vm365.history.axisEndLabel, '08.12.26');
  assert.match(vm365.history.axisMidLabel, /^\d{2}\.\d{2}\.26$/);
});

test('22. & 23. Ehrliche Anzeige bei nur einem Score-Punkt & keine kuenstliche Auffuellung fehlender Scores', () => {
  // 12 Amazfit-Tage (27.11. bis 08.12.): am 01.12. erst 5 Tage (< 7) -> nur 08.12. ist gueltig!
  const vm30 = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' },
    healthRows: buildConsecutiveAmazfitDays('2026-12-08', 12),
    stravaActivities: [makeStravaActivity('2026-12-07')],
    strengthWorkouts: [],
    historyWindowDays: 30,
  });

  assert.equal(vm30.history.comparableScoreCount, 1);
  const nonNullScores = vm30.history.scoreSparkline.filter((p) => p.value !== null);
  assert.equal(nonNullScores.length, 1);
  assert.equal(nonNullScores[0].key, 'fscore-2026-12-08');

  // Alle frueheren Punkte muessen strikt null bleiben (keine Uebernahme des heutigen Scores!)
  const earlierScores = vm30.history.scoreSparkline.slice(0, -1);
  assert.ok(earlierScores.every((p) => p.value === null));

  // UI enthaelt den ehrlichen Aufbauhinweis bei < 2 Punkten
  const viewSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'components', 'health', 'health-fitness-age-view.tsx'),
    'utf8'
  );
  assert.match(viewSrc, /comparableScoreCount < 2/);
  assert.match(viewSrc, /Deine historische Datenbasis wird noch aufgebaut/);
  assert.match(viewSrc, /stepLine/);
});

test('24. Keine unbegrenzte VO2max-Carry-Forward-Darstellung ueber das 30T-Aktualitaetsfenster hinaus', () => {
  const profile = { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' };
  // Zwei Beobachtungen mit 61 Tagen Abstand (> 30T Aktualitaetsfenster): 01.10. (52) und 01.12. (55)
  const rows = [
    makeAmazfitRow('2026-10-01', { vo2_max: 52 }),
    makeAmazfitRow('2026-12-01', { vo2_max: 55 }),
  ];

  // Im 90T-Verlauf muss zwischen 01.10. und 01.12. eine explizite null-Luecke liegen
  const vm90 = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: rows,
    stravaActivities: [],
    strengthWorkouts: [],
    historyWindowDays: 90,
  });
  assert.equal(vm90.history.vo2MilestoneCount, 2);
  assert.equal(vm90.history.vo2Sparkline.length, 3); // 01.10., null-gap, 01.12.
  assert.equal(vm90.history.vo2Sparkline[0].value, 52);
  assert.strictEqual(vm90.history.vo2Sparkline[1].value, null);
  assert.equal(vm90.history.vo2Sparkline[2].value, 55);

  // Im 30T-Verlauf (08.11.–08.12.) darf der veraltete Wert vom 01.10. NICHT als Carry-Forward erscheinen
  const vm30OnlyOld = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile,
    healthRows: [makeAmazfitRow('2026-10-01', { vo2_max: 52 })],
    stravaActivities: [],
    strengthWorkouts: [],
    historyWindowDays: 30,
  });
  assert.equal(vm30OnlyOld.history.vo2MilestoneCount, 0);
  assert.equal(vm30OnlyOld.history.vo2Sparkline.length, 0);
  assert.ok(vm30OnlyOld.history.points.every((p) => p.vo2Max === null));
});

test('25. Keine zusaetzlichen VO2max-Messpunkte durch unveraenderte Synchronisierungen', () => {
  // 10 Tage unveraendert 56 (27.11.–06.12.) + 2 Tage unveraendert 57 (07.12.–08.12.) -> exakt 2 Messpunkte!
  const rows = [
    ...buildConsecutiveAmazfitDays('2026-12-06', 10, { vo2_max: 56 }),
    makeAmazfitRow('2026-12-07', { vo2_max: 57 }),
    makeAmazfitRow('2026-12-08', { vo2_max: 57 }),
  ];

  const vm30 = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '1991-06-01', referenceGroup: 'male', updatedAt: '' },
    healthRows: rows,
    stravaActivities: [],
    strengthWorkouts: [],
    historyWindowDays: 30,
  });

  assert.equal(vm30.history.vo2MilestoneCount, 2);
  assert.equal(vm30.history.vo2Sparkline.length, 2);
  assert.equal(vm30.history.vo2Sparkline[0].key, 'fvo2-2026-11-27');
  assert.equal(vm30.history.vo2Sparkline[0].value, 56);
  assert.equal(vm30.history.vo2Sparkline[1].key, 'fvo2-2026-12-07');
  assert.equal(vm30.history.vo2Sparkline[1].value, 57);
  // Kalenderproportionale X-Position: 27.11. liegt 19/30 hinter 08.11., 07.12. liegt 29/30 hinter 08.11.
  assert.ok(Math.abs(vm30.history.vo2Sparkline[0].xPosition - 19 / 30) < 0.001);
  assert.ok(Math.abs(vm30.history.vo2Sparkline[1].xPosition - 29 / 30) < 0.001);
});

test('26. Hero-Aequivalenz (1 & 2): VO2max exakt auf Referenzmittelwert & linear interpoliert dazwischen', () => {
  // Exakt auf Maenner 35 J. Mittelwert (49.1)
  const exact = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 49.1,
    chronologicalAge: 35,
    referenceGroup: 'male',
  });
  assert.equal(exact.status, 'determinable');
  assert.equal(exact.fitnessAgeYears, 35);
  assert.equal(exact.ageDeltaYears, 0);
  assert.equal(exact.reason, null);

  // Exakt mittig zwischen 25 J. (54.4) und 35 J. (49.1) -> 51.75 => 30.0 Jahre
  const mid = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 51.75,
    chronologicalAge: 35,
    referenceGroup: 'male',
  });
  assert.equal(mid.status, 'determinable');
  assert.equal(mid.fitnessAgeYears, 30);
  assert.equal(mid.ageDeltaYears, -5);
  assert.equal(mid.referenceUsed.upperBand.midAge, 25);
  assert.equal(mid.referenceUsed.lowerBand.midAge, 35);
});

test('27. Hero-Aequivalenz (3 & 4): Negatives Altersdelta (juenger) & positives Altersdelta (aelter)', () => {
  const younger = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 49.1, // 35 J.
    chronologicalAge: 42,
    referenceGroup: 'male',
  });
  assert.equal(younger.status, 'determinable');
  assert.equal(younger.fitnessAgeYears, 35);
  assert.equal(younger.ageDeltaYears, -7);

  const older = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 42.6, // 55 J.
    chronologicalAge: 40,
    referenceGroup: 'male',
  });
  assert.equal(older.status, 'determinable');
  assert.equal(older.fitnessAgeYears, 55);
  assert.equal(older.ageDeltaYears, 15);
});

test('28. Hero-Aequivalenz (5 & 6): Oberhalb juengster & unterhalb aeltester HUNT3-Referenz -> kein numerisches Alter', () => {
  const above = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 60,
    chronologicalAge: 30,
    referenceGroup: 'male',
  });
  assert.equal(above.status, 'above_reference_range');
  assert.strictEqual(above.fitnessAgeYears, null);
  assert.strictEqual(above.ageDeltaYears, null);
  assert.match(above.reason, /jüngsten verfügbaren HUNT3-Referenzgruppe/);

  const below = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 30,
    chronologicalAge: 50,
    referenceGroup: 'male',
  });
  assert.equal(below.status, 'below_reference_range');
  assert.strictEqual(below.fitnessAgeYears, null);
  assert.strictEqual(below.ageDeltaYears, null);
  assert.match(below.reason, /ältesten verfügbaren HUNT3-Referenzgruppe/);
});

test('29. Hero-Aequivalenz (7 & 8): Fehlender VO2max & fehlendes chronologisches Alter', () => {
  const noVo2 = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: null,
    chronologicalAge: 24,
    referenceGroup: 'male',
  });
  assert.equal(noVo2.status, 'missing_vo2max');
  assert.strictEqual(noVo2.fitnessAgeYears, null);
  assert.strictEqual(noVo2.ageDeltaYears, null);
  assert.ok(noVo2.reason);

  const noAge = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 50,
    chronologicalAge: null,
    referenceGroup: 'male',
  });
  assert.equal(noAge.status, 'missing_chronological_age');
  assert.strictEqual(noAge.fitnessAgeYears, null);
  assert.strictEqual(noAge.ageDeltaYears, null);
  assert.ok(noAge.reason);
});

test('30. Hero-Aequivalenz (9): Unterschiedliche Referenzgruppen (maennlich, weiblich, neutral)', () => {
  // Weiblich: 40.0 = exakt 35 J.; 45.0 liegt oberhalb juengster Referenz (43.0)
  const femExact = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 40.0,
    chronologicalAge: 35,
    referenceGroup: 'female',
  });
  assert.equal(femExact.status, 'determinable');
  assert.equal(femExact.fitnessAgeYears, 35);
  assert.equal(femExact.referenceGroup, 'female');

  const femAbove = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 45.0,
    chronologicalAge: 30,
    referenceGroup: 'female',
  });
  assert.equal(femAbove.status, 'above_reference_range');
  assert.strictEqual(femAbove.fitnessAgeYears, null);

  // Neutral: 44.6 = exakt 35 J. (bestehende Phase-5.3-Referenzlogik)
  const neutralExact = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 44.6,
    chronologicalAge: 35,
    referenceGroup: 'neutral',
  });
  assert.equal(neutralExact.status, 'determinable');
  assert.equal(neutralExact.fitnessAgeYears, 35);
  assert.equal(neutralExact.referenceGroup, 'neutral');
});

test('31. Hero-Aequivalenz (10 – verpflichtender Nutzerfall): 57 ml/kg/min, maennlich, 24 Jahre -> keine kuenstliche Alterszahl', () => {
  // Direkt ueber pure Funktion
  const eq = engine.calculateVo2EquivalentFitnessAge({
    vo2Max: 57,
    chronologicalAge: 24,
    referenceGroup: 'male',
  });
  assert.equal(eq.status, 'above_reference_range');
  assert.strictEqual(eq.fitnessAgeYears, null);
  assert.strictEqual(eq.ageDeltaYears, null);
  assert.equal(eq.referenceUsed.youngestMidAge, 25);
  assert.equal(eq.referenceUsed.youngestMean, 54.4);
  assert.match(eq.reason, /über dem Mittelwert der jüngsten verfügbaren HUNT3-Referenzgruppe/);

  // End-to-End ueber ViewModel (Geburtsdatum 2002-06-01 -> 24 Jahre am 2026-12-08)
  const vm = engine.buildFitnessAgeDashboardViewModel({
    referenceDate: '2026-12-08',
    profile: { birthDate: '2002-06-01', referenceGroup: 'male', updatedAt: '' },
    healthRows: buildConsecutiveAmazfitDays('2026-12-08', 12, { vo2_max: 57 }),
    stravaActivities: [],
    strengthWorkouts: [],
  });
  assert.equal(vm.fitnessAge.chronologicalAge, 24);
  assert.equal(vm.fitnessAge.vo2Max, 57);
  assert.equal(vm.fitnessAge.status, 'above_reference_range');
  assert.strictEqual(vm.fitnessAge.fitnessAgeYears, null);
  assert.strictEqual(vm.fitnessAge.ageDeltaYears, null);
  assert.equal(vm.fitnessAge.vo2Equivalence.status, 'above_reference_range');
  assert.equal(vm.fitnessAge.confidence, 'provisional');

  // UI rendert Hauptkarte "Kardiorespiratorische Fitness" + ehrliche Erklaerung + modellbasierte HUNT3-Detailkarte
  const viewSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'components', 'health', 'health-fitness-age-view.tsx'),
    'utf8'
  );
  assert.match(viewSrc, /KARDIORESPIRATORISCHE FITNESS/);
  assert.match(viewSrc, /VO₂MAX-SCHÄTZUNG · AMAZFIT/);
  assert.match(viewSrc, /kein seriöses/);
  assert.match(viewSrc, /Datenbasis wird aufgebaut/);
  assert.match(viewSrc, /HUNT3-DETAILREFERENZ \(MODELLBASIERT\)/);
  assert.match(viewSrc, /MODELLBASIERTES PERZENTIL \(NORMALVERTEILUNGSANNAHME\)/);
});

test('32. FRIEND 2022 (RER >= 1.10, Laufband): Nutzerfall 57 ml/kg/min, 24 J., maennlich -> Ueberdurchschnittlich & P85-P90', () => {
  const res = engine.classifyFriend2022TreadmillVo2({
    vo2Max: 57,
    chronologicalAge: 24,
    referenceGroup: 'male',
  });
  assert.equal(res.status, 'classified');
  assert.equal(res.category, 'überdurchschnittlich');
  assert.equal(res.categoryLabel, 'Überdurchschnittlich');
  assert.equal(res.bandLabel, 'ungefähr im Bereich P85–P90');
  assert.equal(res.ageDecadeLabel, '20–29');
  assert.equal(res.referenceLabel, 'FRIEND 2022 · Laufband-CPET · Männer 20–29');
  assert.strictEqual(res.reason, null);
});

test('33. FRIEND 2022 (RER >= 1.10): Kategorien (unter-/durchschnittlich/ueberdurchschnittlich), Grenzen & keine Extrapolation ueber P95', () => {
  // Durchschnittlich (P50 = 45.4 -> im Bereich P50-P55)
  const avg = engine.classifyFriend2022TreadmillVo2({
    vo2Max: 46,
    chronologicalAge: 24,
    referenceGroup: 'male',
  });
  assert.equal(avg.categoryLabel, 'Durchschnittlich');
  assert.equal(avg.bandLabel, 'ungefähr im Bereich P50–P55');

  // Unterdurchschnittlich (< P25 = 37.3)
  const low = engine.classifyFriend2022TreadmillVo2({
    vo2Max: 33,
    chronologicalAge: 24,
    referenceGroup: 'male',
  });
  assert.equal(low.categoryLabel, 'Unterdurchschnittlich');
  assert.equal(low.bandLabel, 'ungefähr im Bereich P15–P20');

  // Oberhalb P95 (62.1) -> keine Extrapolation, explizite Grenze
  const aboveP95 = engine.classifyFriend2022TreadmillVo2({
    vo2Max: 65,
    chronologicalAge: 24,
    referenceGroup: 'male',
  });
  assert.equal(aboveP95.status, 'above_p95');
  assert.equal(aboveP95.categoryLabel, 'Überdurchschnittlich');
  assert.match(aboveP95.bandLabel, /oberhalb von P95/);

  // Neutral -> keine erfundene neutrale FRIEND-Tabelle
  const neutral = engine.classifyFriend2022TreadmillVo2({
    vo2Max: 57,
    chronologicalAge: 24,
    referenceGroup: 'neutral',
  });
  assert.equal(neutral.status, 'needs_sex_group');
  assert.strictEqual(neutral.bandLabel, null);
  assert.ok(neutral.reason);
});

let failed = 0;
for (const t of tests) {
  try {
    await t.fn();
    console.log(`PASS  ${t.name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${t.name}\n`, err);
  }
}

console.log(
  `\nErgebnis: ${tests.length - failed}/${tests.length} Phase-5.3-Fitness-Age-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
