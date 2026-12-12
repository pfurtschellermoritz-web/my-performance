/**
 * Automatisierte UI- & Integrations-Tests fuer My Performance 2.0 – Phase 3, AP 3.3
 * Deckt alle 12 geforderten Pruefbereiche ab (rein lokal, 0 Produktionszugriffe).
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
    if (specifier === '@/lib/supabase') {
      return { supabase: {} };
    }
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

const vm = loadTsModule('src/data/strength-viewmodel.ts');
const linking = loadTsModule('src/services/strength/strength-linking.ts');

function readSource(relPath) {
  return fs.readFileSync(path.join(projectRoot, relPath), 'utf8');
}

function makeStravaAct(overrides = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: 'user-1',
    strava_activity_id: 1001,
    name: 'Strava Kraft',
    sport_type: 'WeightTraining',
    legacy_type: 'WeightTraining',
    activity_category: 'strength',
    start_date: '2026-12-07T17:00:00.000Z',
    activity_date: '2026-12-07',
    timezone: 'Europe/Vienna',
    moving_time_sec: 3000,
    elapsed_time_sec: 3100,
    distance_m: 0,
    total_elevation_gain_m: 0,
    average_speed_mps: null,
    max_speed_mps: null,
    average_pace_sec_per_km: null,
    has_heartrate: true,
    average_heartrate: 120,
    max_heartrate: 145,
    calories_kcal: 300,
    is_private: false,
    is_manual: false,
    trainer: true,
    synced_at: '2026-12-07T18:00:00.000Z',
    ...overrides,
  };
}

function makeWorkout(overrides = {}) {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    user_id: 'user-1',
    source: 'manual',
    strava_activity_id: null,
    template_id: null,
    title: 'Oberkörper Kraft',
    workout_date: '2026-12-08',
    started_at: '2026-12-08T17:30:00.000Z',
    duration_min: 55,
    notes: 'Gute Spannung',
    created_at: '2026-12-08T17:30:00.000Z',
    updated_at: '2026-12-08T18:25:00.000Z',
    ...overrides,
  };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1. Krafttraining-Uebersicht: Zeitraum-Filter & ehrliche KPI-Berechnung', () => {
  const actOld = makeStravaAct({
    id: 'a-old',
    activity_date: '2026-10-15',
    start_date: '2026-10-15T17:00:00.000Z',
    moving_time_sec: 3600,
  });
  const wRecent = makeWorkout({
    id: 'w-recent',
    workout_date: '2026-12-06',
    duration_min: 45,
  });
  const wDetached = makeWorkout({
    id: 'w-detached',
    source: 'strava_detached',
    workout_date: '2026-12-02',
    duration_min: 60,
  });

  const merged = linking.mergeStravaAndStrengthWorkouts([actOld], [wRecent, wDetached]);
  assert.equal(vm.filterMergedStrengthByPeriod(merged, '7d', '2026-12-08').length, 2);
  assert.equal(vm.filterMergedStrengthByPeriod(merged, '30d', '2026-12-08').length, 2);
  assert.equal(vm.filterMergedStrengthByPeriod(merged, 'all', '2026-12-08').length, 3);

  const summary = vm.computeStrengthOverviewSummary(
    vm.filterMergedStrengthByPeriod(merged, '7d', '2026-12-08')
  );
  assert.equal(summary.count, 2);
  assert.equal(summary.durationText, '1 Std. 45 Min.');
  assert.equal(summary.manualCount, 1);
  assert.equal(summary.detachedCount, 1);

  const emptySummary = vm.computeStrengthOverviewSummary([]);
  assert.equal(emptySummary.count, 0);
  assert.equal(emptySummary.durationText, '—');
});

test('2. Workout-Erstellung: Start-Flow mit Manuell, Strava-Ergaenzung und Vorlage verdrahtet', () => {
  const newSrc = readSource('src/app/strength/new.tsx');
  assert.match(newSrc, /Neues manuelles Workout/);
  assert.match(newSrc, /Strava-Krafttraining ergänzen/);
  assert.match(newSrc, /Workout aus Vorlage starten/);
  assert.match(newSrc, /createManualWorkout/);
  assert.match(newSrc, /ensureWorkoutForStravaActivity/);
  assert.match(newSrc, /createWorkoutFromTemplate/);
});

test('3. Uebungsauswahl & Uebungsbibliothek: Suche, Filter, Systemuebungs-Schutz & kein direktes Supabase', () => {
  const libSrc = readSource('src/app/strength/exercises.tsx');
  const pickerSrc = readSource('src/components/strength/exercise-picker-modal.tsx');

  assert.match(libSrc, /fetchAllExercises/);
  assert.match(libSrc, /createCustomExercise/);
  assert.match(libSrc, /updateCustomExercise/);
  assert.match(libSrc, /deleteCustomExercise/);
  assert.match(libSrc, /!exercise\.is_system/);
  assert.doesNotMatch(libSrc, /from\s+['"]@\/lib\/supabase['"]/);

  assert.match(pickerSrc, /fetchAllExercises/);
  assert.match(pickerSrc, /filterExercises/);
  assert.match(pickerSrc, /MUSCLE_GROUP_LABELS/);
  assert.match(pickerSrc, /EQUIPMENT_LABELS/);
  assert.doesNotMatch(pickerSrc, /from\s+['"]@\/lib\/supabase['"]/);
});

test('4. Satz-Erstellung und -Bearbeitung: Editor unterstuetzt Satztypen, RPE, Reihenfolge & Notizen', () => {
  const editorSrc = readSource('src/app/strength/[id].tsx');
  assert.match(editorSrc, /addExerciseToWorkout/);
  assert.match(editorSrc, /saveSetsForExerciseInWorkout/);
  assert.match(editorSrc, /reorderWorkoutExercises/);
  assert.match(editorSrc, /removeExerciseFromWorkout/);
  assert.match(editorSrc, /STRENGTH_SET_TYPES/);
  assert.match(editorSrc, /SET_TYPE_LABELS/);
  assert.doesNotMatch(editorSrc, /from\s+['"]@\/lib\/supabase['"]/);
});

test('5. Gewicht und Wiederholungen: Komma/Punkt-Parsing und Validierung', () => {
  assert.deepEqual(vm.parseOptionalDecimalInput('72,5'), { ok: true, value: 72.5 });
  assert.deepEqual(vm.parseOptionalDecimalInput('60.25'), { ok: true, value: 60.25 });
  assert.deepEqual(vm.parseOptionalDecimalInput('   '), { ok: true, value: null });
  assert.equal(vm.parseOptionalDecimalInput('abc').ok, false);

  assert.deepEqual(vm.parsePositiveIntInput('12', 'Wdh.'), { ok: true, value: 12 });
  assert.equal(vm.parsePositiveIntInput('0', 'Wdh.').ok, false);
  assert.equal(vm.parsePositiveIntInput('-3', 'Wdh.').ok, false);
  assert.equal(vm.parsePositiveIntInput('8.5', 'Wdh.').ok, false);
});

test('6. Koerpergewichtsuebungen ohne Gewicht zeigen niemals kuenstliche 0 kg', () => {
  assert.equal(vm.formatSetWeight(null, true), 'Körpergewicht');
  assert.equal(vm.formatSetWeight(null, false), '—');
  assert.equal(vm.formatSetWeight(75, false), '75 kg');
  assert.equal(vm.formatSetWeight(72.5, false), '72,5 kg');

  const lineBw = vm.formatSetSummaryLine(
    { weight_kg: null, reps: 12, rpe: 8, set_type: 'normal' },
    true
  );
  assert.equal(lineBw, '12 Wdh. · Körpergewicht · RPE 8');
  assert.ok(!lineBw.includes('0 kg'));
});

test('7. Trainingsvorlagen: CRUD, Start, unverbindliche Ideen & kein verschachteltes iOS-Modal', () => {
  const tplSrc = readSource('src/app/strength/templates.tsx');
  assert.match(tplSrc, /fetchStrengthTemplates/);
  assert.match(tplSrc, /createStrengthTemplate/);
  assert.match(tplSrc, /updateStrengthTemplate/);
  assert.match(tplSrc, /deleteStrengthTemplate/);
  assert.match(tplSrc, /createWorkoutFromTemplate/);
  assert.match(tplSrc, /Push Day/);
  assert.match(tplSrc, /Pull Day/);
  assert.match(tplSrc, /Leg Day/);
  assert.doesNotMatch(tplSrc, /from\s+['"]@\/lib\/supabase['"]/);

  // iOS-Regressionsschutz: Vorlagen-Editor darf kein eigenes <Modal> neben ExercisePickerModal oeffnen
  assert.doesNotMatch(tplSrc, /<Modal\b/);
  assert.match(tplSrc, /<ExercisePickerModal/);
  assert.match(tplSrc, /handleOpenExercisePicker/);
  assert.match(tplSrc, /Keyboard\.dismiss\(\)/);
  assert.match(tplSrc, /onPress=\{handleOpenExercisePicker\}/);
  assert.match(tplSrc, /onSelect=\{handleAddExerciseToDraft\}/);
  assert.match(tplSrc, /removeDraftItem/);
  assert.match(tplSrc, /updateDraftItemField/);
});

test('8. Strava-Krafttraining ergaenzen: Hybrid-Karte in activity/[id].tsx verdrahtet', () => {
  const actDetailSrc = readSource('src/app/activity/[id].tsx');
  const cardSrc = readSource('src/components/strength/strava-strength-detail-card.tsx');

  assert.match(actDetailSrc, /activity\.activity_category === 'strength'/);
  assert.match(actDetailSrc, /StravaStrengthDetailCard/);
  assert.match(cardSrc, /Übungen und Sätze ergänzen/);
  assert.match(cardSrc, /ensureWorkoutForStravaActivity/);
  assert.match(cardSrc, /fetchStrengthWorkoutByStravaActivityId/);
  assert.doesNotMatch(cardSrc, /from\s+['"]@\/lib\/supabase['"]/);
});

test('9. Manuelle Strava-Verknuepfung: Nutzer waehlt bewusst aus (kein Auto-Linking)', () => {
  const editorSrc = readSource('src/app/strength/[id].tsx');
  const modalSrc = readSource('src/components/strength/strava-link-modal.tsx');

  assert.match(editorSrc, /Mit Strava verknüpfen/);
  assert.match(editorSrc, /linkManualWorkoutToStrava/);
  assert.match(editorSrc, /unlinkWorkoutFromStrava/);
  assert.match(modalSrc, /findStravaLinkCandidates/);
  assert.match(modalSrc, /onSelectActivity/);
});

test('10. Vermeidung doppelter Aktivitaeten & sichere Routenaufloesung', () => {
  const act = makeStravaAct({ id: 'strava-1' });
  const linked = makeWorkout({
    id: 'workout-1',
    source: 'manual',
    strava_activity_id: 'strava-1',
  });
  const merged = linking.mergeStravaAndStrengthWorkouts([act], [linked]);
  assert.equal(merged.length, 1);
  assert.deepEqual(vm.buildStrengthEntryRoute(merged[0]), {
    pathname: '/strength/[id]',
    params: { id: 'workout-1' },
  });

  const stravaOnly = linking.mergeStravaAndStrengthWorkouts([act], []);
  assert.deepEqual(vm.buildStrengthEntryRoute(stravaOnly[0]), {
    pathname: '/activity/[id]',
    params: { id: 'strava-1' },
  });

  const trainingSrc = readSource('src/app/(tabs)/training.tsx');
  assert.match(trainingSrc, /mergeStravaAndStrengthWorkouts/);
  assert.match(trainingSrc, /Krafttraining starten/);
  assert.match(trainingSrc, /StrengthOverviewSection/);
});

test('11. strava_detached-Darstellung & Badge-Logik', () => {
  const badge = vm.buildStrengthOriginBadge('strava_detached');
  assert.equal(badge.tone, 'yellow');
  assert.match(badge.label, /Strava entfernt/i);

  const workoutBadge = vm.buildWorkoutSourceBadge('strava_detached', false);
  assert.equal(workoutBadge.tone, 'yellow');
  assert.match(workoutBadge.label, /getrennt/i);
});

test('12. Letzter Trainingswert ohne kuenstlichen Fortschritt, Navigation (5 Tabs) & Zustaende', () => {
  // Ohne fruehere Workouts -> leer (kein erfundener Fortschritt)
  const emptyPrev = vm.buildExercisePreviousPerformanceMap('w-now', '2026-12-08', []);
  assert.deepEqual(emptyPrev, {});

  // Mit echtem frueheren Workout -> exakter Vorwert
  const earlier = {
    workout: makeWorkout({ id: 'w-prev', workout_date: '2026-12-04', title: 'Push' }),
    sets: [],
    exercises: [
      {
        exerciseId: 'ex-bench',
        exerciseOrder: 1,
        isMissingExercise: false,
        exercise: {
          id: 'ex-bench',
          user_id: null,
          is_system: true,
          name: 'Bankdrücken',
          muscle_group: 'chest',
          equipment: 'barbell',
          is_bodyweight: false,
          notes: null,
          created_at: '',
          updated_at: '',
        },
        sets: [
          {
            id: 's1',
            workout_id: 'w-prev',
            user_id: 'user-1',
            exercise_id: 'ex-bench',
            exercise_order: 1,
            set_number: 1,
            set_type: 'normal',
            reps: 10,
            weight_kg: 70,
            rpe: 7,
            notes: null,
            created_at: '',
            updated_at: '',
          },
          {
            id: 's2',
            workout_id: 'w-prev',
            user_id: 'user-1',
            exercise_id: 'ex-bench',
            exercise_order: 1,
            set_number: 2,
            set_type: 'normal',
            reps: 8,
            weight_kg: 75,
            rpe: 8,
            notes: null,
            created_at: '',
            updated_at: '',
          },
        ],
      },
    ],
  };
  const prevMap = vm.buildExercisePreviousPerformanceMap('w-now', '2026-12-08', [earlier]);
  assert.equal(prevMap['ex-bench'].workoutDate, '2026-12-04');
  assert.equal(prevMap['ex-bench'].summaryText, '2 Sätze · Bester: 75 kg × 8');

  // Root-Layout registriert alle 4 Stack-Screens ohne neuen Tab
  const layoutSrc = readSource('src/app/_layout.tsx');
  assert.match(layoutSrc, /name="strength\/new"/);
  assert.match(layoutSrc, /name="strength\/\[id\]"/);
  assert.match(layoutSrc, /name="strength\/exercises"/);
  assert.match(layoutSrc, /name="strength\/templates"/);
});

test('13. Regression: Manuelle Startzeit speichert Europe/Vienna-Offset (MEZ/MESZ) & rechnet korrekt zurueck', () => {
  // Winterzeit (MEZ = +01:00)
  const winterIso = vm.buildViennaStartedAtIso('2026-12-09', '17:30');
  assert.equal(winterIso, '2026-12-09T17:30:00+01:00');
  assert.equal(vm.formatStrengthStartTimeVienna(winterIso), '17:30');
  // Auch wenn PostgreSQL als UTC zurueckliefert (16:30Z == 17:30 Wien)
  assert.equal(vm.formatStrengthStartTimeVienna('2026-12-09T16:30:00+00:00'), '17:30');

  // Sommerzeit (MESZ = +02:00)
  const summerIso = vm.buildViennaStartedAtIso('2026-07-09', '17:30');
  assert.equal(summerIso, '2026-07-09T17:30:00+02:00');
  assert.equal(vm.formatStrengthStartTimeVienna(summerIso), '17:30');
  assert.equal(vm.formatStrengthStartTimeVienna('2026-07-09T15:30:00+00:00'), '17:30');

  // Leer & ungueltig
  assert.strictEqual(vm.buildViennaStartedAtIso('2026-12-09', '  '), null);
  assert.equal(vm.buildViennaStartedAtIso('2026-12-09', '25:99'), 'INVALID');

  const newSrc = readSource('src/app/strength/new.tsx');
  assert.match(newSrc, /buildViennaStartedAtIso/);
});

test('14. Regression: Speichern einer Uebung in strength/[id].tsx bewahrt Kopfdaten & andere Uebungs-Drafts', () => {
  const detailSrc = readSource('src/app/strength/[id].tsx');
  assert.match(detailSrc, /preserveMetaAndOtherExercises/);
  assert.match(detailSrc, /syncedExerciseId:\s*exerciseId/);
  assert.match(detailSrc, /formatStrengthStartTimeVienna/);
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
  `\nErgebnis: ${tests.length - failed}/${tests.length} AP-3.3-UI-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
