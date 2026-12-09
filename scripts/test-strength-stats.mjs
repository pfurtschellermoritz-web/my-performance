/**
 * Automatisierte Tests fuer My Performance 2.0 – Phase 3, AP 3.4 (Krafttrainings-Statistiken)
 * Rein lokal, 0 Zugriffe auf Produktionsdaten.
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
    if (specifier === 'expo-linking' || specifier === 'expo-web-browser') return {};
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

const strengthStats = loadTsModule('src/data/strength-stats-analytics.ts');
const runningStats = loadTsModule('src/data/stats-analytics.ts');

// --- Testdaten-Fabriken ---

const EX_BENCH = {
  id: 'ex-bench',
  user_id: null,
  is_system: true,
  name: 'Bankdrücken',
  muscle_group: 'chest',
  equipment: 'barbell',
  is_bodyweight: false,
  notes: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const EX_SQUAT = {
  id: 'ex-squat',
  user_id: null,
  is_system: true,
  name: 'Kniebeugen',
  muscle_group: 'legs',
  equipment: 'barbell',
  is_bodyweight: false,
  notes: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const EX_PULLUPS = {
  id: 'ex-pullups',
  user_id: null,
  is_system: true,
  name: 'Klimmzüge',
  muscle_group: 'back',
  equipment: 'bodyweight',
  is_bodyweight: true,
  notes: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const ALL_EXERCISES = [EX_BENCH, EX_SQUAT, EX_PULLUPS];

function makeStravaAct(overrides = {}) {
  return {
    id: 'strava-1',
    user_id: 'u1',
    strava_activity_id: 1001,
    name: 'Strava Kraft',
    sport_type: 'WeightTraining',
    legacy_type: 'WeightTraining',
    activity_category: 'strength',
    start_date: '2026-12-06T17:00:00.000Z',
    activity_date: '2026-12-06',
    timezone: 'Europe/Vienna',
    moving_time_sec: 3000, // 50 Min
    elapsed_time_sec: 3100,
    distance_m: 0,
    total_elevation_gain_m: 0,
    average_speed_mps: null,
    max_speed_mps: null,
    average_pace_sec_per_km: null,
    has_heartrate: true,
    average_heartrate: 120,
    max_heartrate: 148,
    calories_kcal: 300,
    is_private: false,
    is_manual: false,
    trainer: true,
    synced_at: '2026-12-06T18:00:00.000Z',
    ...overrides,
  };
}

function makeWorkout(overrides = {}) {
  return {
    id: 'w-1',
    user_id: 'u1',
    source: 'manual',
    strava_activity_id: null,
    template_id: null,
    title: 'Krafttraining',
    workout_date: '2026-12-07',
    started_at: '2026-12-07T17:00:00.000Z',
    duration_min: 55,
    notes: null,
    created_at: '2026-12-07T17:00:00.000Z',
    updated_at: '2026-12-07T17:55:00.000Z',
    ...overrides,
  };
}

function makeSet(overrides = {}) {
  return {
    id: `s-${Math.random().toString(36).slice(2, 8)}`,
    workout_id: 'w-1',
    user_id: 'u1',
    exercise_id: EX_BENCH.id,
    exercise_order: 1,
    set_number: 1,
    set_type: 'normal',
    reps: 10,
    weight_kg: 60,
    rpe: 7.5,
    notes: null,
    created_at: '2026-12-07T17:10:00.000Z',
    updated_at: '2026-12-07T17:10:00.000Z',
    ...overrides,
  };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1. Zeitraumfilter (7T / 30T / 90T / Gesamt) filtert Einheiten & Saetze korrekt', () => {
  const w7 = makeWorkout({ id: 'w7', workout_date: '2026-12-06', duration_min: 45 });
  const w30 = makeWorkout({ id: 'w30', workout_date: '2026-11-20', duration_min: 50 });
  const w90 = makeWorkout({ id: 'w90', workout_date: '2026-10-01', duration_min: 60 });
  const wOld = makeWorkout({ id: 'wOld', workout_date: '2026-05-10', duration_min: 40 });

  const sets = [
    makeSet({ workout_id: 'w7', weight_kg: 70, reps: 10 }), // 700
    makeSet({ workout_id: 'w30', weight_kg: 60, reps: 10 }), // 600
    makeSet({ workout_id: 'w90', weight_kg: 50, reps: 10 }), // 500
    makeSet({ workout_id: 'wOld', weight_kg: 40, reps: 10 }), // 400
  ];

  const base = {
    stravaActivities: [],
    strengthWorkouts: [w7, w30, w90, wOld],
    strengthSets: sets,
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  };

  const r7 = strengthStats.buildStrengthStatsViewModel({ ...base, period: '7d' });
  const r30 = strengthStats.buildStrengthStatsViewModel({ ...base, period: '30d' });
  const r90 = strengthStats.buildStrengthStatsViewModel({ ...base, period: '90d' });
  const rAll = strengthStats.buildStrengthStatsViewModel({ ...base, period: 'all' });

  assert.equal(r7.frequency.sessionCount, 1);
  assert.equal(r7.volume.totalVolumeKg, 700);
  assert.equal(r30.frequency.sessionCount, 2);
  assert.equal(r30.volume.totalVolumeKg, 1300);
  assert.equal(r90.frequency.sessionCount, 3);
  assert.equal(r90.volume.totalVolumeKg, 1800);
  assert.equal(rAll.frequency.sessionCount, 4);
  assert.equal(rAll.volume.totalVolumeKg, 2200);
});

test('2. Trainingshaeufigkeit, Dauer und Konstanz werden ehrlich berechnet', () => {
  const workouts = [
    makeWorkout({ id: 'w1', workout_date: '2026-12-08', duration_min: 60 }),
    makeWorkout({ id: 'w2', workout_date: '2026-12-04', duration_min: 40 }),
    makeWorkout({ id: 'w3', workout_date: '2026-11-26', duration_min: 50 }),
  ];

  const res = strengthStats.buildStrengthStatsViewModel({
    period: '30d',
    stravaActivities: [],
    strengthWorkouts: workouts,
    strengthSets: [],
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  });

  assert.equal(res.frequency.sessionCount, 3);
  assert.equal(res.frequency.totalDurationMin, 150);
  assert.equal(res.frequency.totalDurationText, '2 Std. 30 Min.');
  assert.equal(res.frequency.avgDurationMin, 50);
  assert.equal(res.frequency.avgDurationText, '50 Min.');
  assert.ok(res.frequency.sessionsPerWeek !== null && res.frequency.sessionsPerWeek > 0);
  assert.ok(res.frequency.sessionsPerMonth !== null && res.frequency.sessionsPerMonth > 0);
  assert.ok(res.frequency.activeWeeksCount >= 2);
  assert.ok(res.frequency.consistencyPct !== null && res.frequency.consistencyPct > 0);
});

test('3. Volumenberechnung: Gewicht x Wiederholungen, Durchschnitt nur ueber gewichtete Trainings', () => {
  const w1 = makeWorkout({ id: 'w1', workout_date: '2026-12-05' });
  const w2 = makeWorkout({ id: 'w2', workout_date: '2026-12-07' });
  const sets = [
    makeSet({ workout_id: 'w1', exercise_id: EX_BENCH.id, weight_kg: 60, reps: 10 }), // 600
    makeSet({ workout_id: 'w1', exercise_id: EX_BENCH.id, weight_kg: 70, reps: 8, set_number: 2 }), // 560 -> w1 = 1160
    makeSet({ workout_id: 'w2', exercise_id: EX_SQUAT.id, weight_kg: 80, reps: 8 }), // 640 -> w2 = 640
  ];

  const res = strengthStats.buildStrengthStatsViewModel({
    period: '30d',
    stravaActivities: [],
    strengthWorkouts: [w1, w2],
    strengthSets: sets,
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  });

  assert.equal(res.volume.totalVolumeKg, 1800);
  assert.equal(res.volume.totalVolumeText, '1.800 kg');
  assert.equal(res.volume.avgVolumePerWorkoutKg, 900);
  assert.equal(res.volume.avgVolumePerWorkoutText, '900 kg');
  assert.equal(res.volume.totalDocumentedSets, 3);
  assert.equal(res.volume.totalDocumentedReps, 26);
  assert.equal(res.volume.volumeSparkline.length, 2);
});

test('4. & 5. Fehlende Gewichte & Koerpergewichtsuebungen: weight_kg = null niemals als 0 kg gewertet', () => {
  const w1 = makeWorkout({ id: 'w1', workout_date: '2026-12-07' });
  const sets = [
    makeSet({ workout_id: 'w1', exercise_id: EX_PULLUPS.id, weight_kg: null, reps: 10, set_number: 1 }),
    makeSet({ workout_id: 'w1', exercise_id: EX_PULLUPS.id, weight_kg: null, reps: 12, set_number: 2 }),
  ];

  const res = strengthStats.buildStrengthStatsViewModel({
    period: '30d',
    stravaActivities: [],
    strengthWorkouts: [w1],
    strengthSets: sets,
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  });

  assert.strictEqual(res.volume.totalVolumeKg, null);
  assert.equal(res.volume.totalVolumeText, '—');
  assert.strictEqual(res.volume.avgVolumePerWorkoutKg, null);
  assert.equal(res.volume.unweightedSetsCount, 2);
  assert.equal(res.volume.totalDocumentedSets, 2);
  assert.equal(res.volume.totalDocumentedReps, 22);

  // Koerpergewichts-Uebung erscheint ehrlich mit besten Wdh., nicht 0 kg
  const pullups = res.exercises.topExercises[0];
  assert.equal(pullups.name, 'Klimmzüge');
  assert.strictEqual(pullups.bestWeightKg, null);
  assert.equal(pullups.bestReps, 12);
  assert.equal(pullups.bestWeightText, '12 Wdh. (KG)');
  assert.equal(res.exercises.personalBests[0].valueText, '12 Wdh. (Körpergewicht)');
});

test('6. Muskelgruppenaggregation nutzt ausschliesslich hinterlegte muscle_group', () => {
  const w1 = makeWorkout({ id: 'w1', workout_date: '2026-12-07' });
  const sets = [
    makeSet({ workout_id: 'w1', exercise_id: EX_BENCH.id, weight_kg: 60, reps: 10, set_number: 1 }), // chest 600
    makeSet({ workout_id: 'w1', exercise_id: EX_BENCH.id, weight_kg: 60, reps: 10, set_number: 2 }), // chest 600
    makeSet({ workout_id: 'w1', exercise_id: EX_SQUAT.id, weight_kg: 80, reps: 10, set_number: 1 }), // legs 800
    makeSet({ workout_id: 'w1', exercise_id: EX_PULLUPS.id, weight_kg: null, reps: 10, set_number: 1 }), // back null
  ];

  const res = strengthStats.buildStrengthStatsViewModel({
    period: '30d',
    stravaActivities: [],
    strengthWorkouts: [w1],
    strengthSets: sets,
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  });

  assert.equal(res.muscleGroups.all.length, 8);
  assert.equal(res.muscleGroups.active.length, 3);
  const chest = res.muscleGroups.active.find((m) => m.muscleGroup === 'chest');
  const legs = res.muscleGroups.active.find((m) => m.muscleGroup === 'legs');
  const back = res.muscleGroups.active.find((m) => m.muscleGroup === 'back');

  assert.equal(chest.setCount, 2);
  assert.equal(chest.setSharePct, 50);
  assert.equal(chest.volumeKg, 1200);
  assert.equal(legs.setCount, 1);
  assert.equal(legs.volumeKg, 800);
  assert.equal(back.setCount, 1);
  assert.strictEqual(back.volumeKg, null);
  assert.equal(back.volumeText, '—');
});

test('7. Uebungsfortschritt: Entwicklung ueber die Zeit & reale Bestleistungen ohne 1RM-Schaetzung', () => {
  const w1 = makeWorkout({ id: 'w1', workout_date: '2026-11-25' });
  const w2 = makeWorkout({ id: 'w2', workout_date: '2026-12-05' });
  const sets = [
    makeSet({ workout_id: 'w1', exercise_id: EX_BENCH.id, weight_kg: 70, reps: 8 }),
    makeSet({ workout_id: 'w2', exercise_id: EX_BENCH.id, weight_kg: 77.5, reps: 6 }),
  ];

  const res = strengthStats.buildStrengthStatsViewModel({
    period: '30d',
    stravaActivities: [],
    strengthWorkouts: [w1, w2],
    strengthSets: sets,
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  });

  const bench = res.exercises.topExercises[0];
  assert.equal(bench.bestWeightKg, 77.5);
  assert.equal(bench.bestWeightReps, 6);
  assert.equal(bench.weightDeltaKg, 7.5);
  assert.equal(bench.weightDeltaText, '+7,5 kg');
  assert.equal(bench.progressionPoints.length, 2);
  assert.equal(res.exercises.personalBests[0].valueText, '77,5 kg × 6');
});

test('8. Strava-only-Aktivitaeten zaehlen als Einheit & Dauer, aber ohne erfundenes Volumen', () => {
  const stravaOnly = makeStravaAct({
    id: 'strava-only-1',
    activity_date: '2026-12-06',
    moving_time_sec: 2700, // 45 Min
  });

  const res = strengthStats.buildStrengthStatsViewModel({
    period: '30d',
    stravaActivities: [stravaOnly],
    strengthWorkouts: [],
    strengthSets: [],
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  });

  assert.equal(res.frequency.sessionCount, 1);
  assert.equal(res.frequency.stravaOnlyCount, 1);
  assert.equal(res.frequency.sessionsWithDetailsCount, 0);
  assert.equal(res.frequency.totalDurationMin, 45);
  assert.strictEqual(res.volume.totalVolumeKg, null);
  assert.equal(res.volume.totalVolumeText, '—');
  assert.equal(res.hasExerciseDetails, false);
});

test('9. Manuell verknuepfte Workouts & strava_enriched werden niemals doppelt gezaehlt', () => {
  const sLinked = makeStravaAct({ id: 'strava-link-1', activity_date: '2026-12-06' });
  const sEnriched = makeStravaAct({ id: 'strava-enr-1', activity_date: '2026-12-04' });

  const wManualLinked = makeWorkout({
    id: 'w-ml',
    source: 'manual',
    strava_activity_id: 'strava-link-1',
    workout_date: '2026-12-06',
    duration_min: 50,
  });
  const wStravaEnriched = makeWorkout({
    id: 'w-se',
    source: 'strava',
    strava_activity_id: 'strava-enr-1',
    workout_date: '2026-12-04',
    duration_min: 45,
  });

  const sets = [
    makeSet({ workout_id: 'w-ml', weight_kg: 80, reps: 10 }), // 800
    makeSet({ workout_id: 'w-se', weight_kg: 60, reps: 10 }), // 600
  ];

  const res = strengthStats.buildStrengthStatsViewModel({
    period: '30d',
    stravaActivities: [sLinked, sEnriched],
    strengthWorkouts: [wManualLinked, wStravaEnriched],
    strengthSets: sets,
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  });

  // Exakt 2 Einheiten (nicht 4!)
  assert.equal(res.frequency.sessionCount, 2);
  assert.equal(res.frequency.manualLinkedCount, 1);
  assert.equal(res.frequency.enrichedCount, 1);
  assert.equal(res.frequency.stravaOnlyCount, 0);
  assert.equal(res.volume.totalVolumeKg, 1400);
});

test('10. strava_detached-Workouts bleiben in Haeufigkeit, Volumen & Muskelgruppen vollstaendig enthalten', () => {
  const wDetached = makeWorkout({
    id: 'w-det',
    source: 'strava_detached',
    strava_activity_id: null,
    workout_date: '2026-12-05',
    duration_min: 52,
  });
  const sets = [
    makeSet({ workout_id: 'w-det', exercise_id: EX_SQUAT.id, weight_kg: 100, reps: 5 }), // 500
  ];

  const res = strengthStats.buildStrengthStatsViewModel({
    period: '30d',
    stravaActivities: [],
    strengthWorkouts: [wDetached],
    strengthSets: sets,
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  });

  assert.equal(res.frequency.sessionCount, 1);
  assert.equal(res.frequency.detachedCount, 1);
  assert.equal(res.volume.totalVolumeKg, 500);
  assert.equal(res.muscleGroups.active[0].muscleGroup, 'legs');
});

test('11. Leere Datenbestaende liefern ehrliche Platzhalter ohne erfundene 0-Werte', () => {
  const res = strengthStats.buildStrengthStatsViewModel({
    period: '30d',
    stravaActivities: [],
    strengthWorkouts: [],
    strengthSets: [],
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  });

  assert.equal(res.hasAnyData, false);
  assert.equal(res.frequency.sessionCount, 0);
  assert.equal(res.frequency.totalDurationText, '—');
  assert.equal(res.frequency.sessionsPerWeekText, '—');
  assert.equal(res.frequency.consistencyText, '—');
  assert.equal(res.volume.totalVolumeText, '—');
  assert.equal(res.volume.avgVolumePerWorkoutText, '—');
  assert.equal(res.exercises.topExercises.length, 0);
  assert.equal(res.muscleGroups.active.length, 0);
});

test('12. Regression bestehender Laufstatistiken & UI-Integration in stats.tsx', () => {
  const runAct = makeStravaAct({
    id: 'run-1',
    name: 'Grundlagenlauf',
    sport_type: 'Run',
    activity_category: 'running',
    distance_m: 10000,
    moving_time_sec: 3200,
    total_elevation_gain_m: 90,
    average_pace_sec_per_km: 320,
    trainer: false,
    is_manual: false,
  });

  const runningVm = runningStats.buildStatsDashboardViewModel({
    period: '30d',
    activities: [runAct],
    healthRows: [],
    hrvDataset: { dailyEntries: [], measurements: [] },
    todayIso: '2026-12-08',
  });

  assert.equal(runningVm.running.runCount, 1);
  assert.equal(runningVm.running.totalDistanceKm, 10);

  // Laufaktivitaet wird von Kraftstatistiken strikt ignoriert
  const strengthVm = strengthStats.buildStrengthStatsViewModel({
    period: '30d',
    stravaActivities: [runAct],
    strengthWorkouts: [],
    strengthSets: [],
    exercises: ALL_EXERCISES,
    todayIso: '2026-12-08',
  });
  assert.equal(strengthVm.frequency.sessionCount, 0);

  // UI-Verdrahtung in stats.tsx
  const statsScreenSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'app', '(tabs)', 'stats.tsx'),
    'utf8'
  );
  assert.match(statsScreenSrc, /StrengthStatsContainer/);
  assert.match(statsScreenSrc, /buildStrengthStatsViewModel/);
  assert.match(statsScreenSrc, /RunningStatsSection/);
  assert.match(statsScreenSrc, /fetchStrengthWorkouts/);
  assert.match(statsScreenSrc, /fetchSetsForWorkouts/);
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
  `\nErgebnis: ${tests.length - failed}/${tests.length} AP-3.4-Kraftstatistiken-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
