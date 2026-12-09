/**
 * Automatisierte Tests fuer My Performance 2.0 – Phase 3, AP 3.2 (Datenservice & Hybrid-Logik)
 *
 * WICHTIG:
 * - Laeuft vollstaendig lokal gegen einen In-Memory-Supabase-Mock mit realistischen
 *   RLS-, Unique-Index-, Foreign-Key- und Trigger-Regeln aus AP 3.1.
 * - Keine Netzwerkaufrufe, keine Schreib- oder Loeschvorgaenge auf Produktionsdaten.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// --- In-Memory Supabase Mock (simuliert Postgres-Schema, RLS & Trigger aus AP 3.1) ---

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function createMockSupabase() {
  let currentUserId = USER_A;
  let forceNetworkError = false;
  let seq = 1;

  const tables = {
    strength_exercises: [],
    strength_templates: [],
    strength_workouts: [],
    strength_sets: [],
    strava_activities: [],
  };

  function nextUuid() {
    return crypto.randomUUID();
  }

  function nowIso() {
    seq += 1;
    return new Date(Date.UTC(2026, 11, 8, 12, 0, seq)).toISOString();
  }

  function clone(val) {
    return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
  }

  function applyFilters(rows, filters) {
    return rows.filter((row) =>
      filters.every((f) => {
        if (f.op === 'eq') return row[f.col] === f.val;
        if (f.op === 'gt') return row[f.col] > f.val;
        if (f.op === 'gte') return row[f.col] >= f.val;
        if (f.op === 'lte') return row[f.col] <= f.val;
        if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(row[f.col]);
        return true;
      })
    );
  }

  function applyRlsRead(table, rows) {
    if (!currentUserId) return [];
    if (table === 'strength_exercises') {
      return rows.filter((r) => (r.is_system && r.user_id === null) || r.user_id === currentUserId);
    }
    return rows.filter((r) => r.user_id === currentUserId);
  }

  function executeQuery(state) {
    if (forceNetworkError) {
      return Promise.resolve({
        data: null,
        error: { message: 'TypeError: Network request failed' },
      });
    }

    const tableRows = tables[state.table];
    if (!tableRows) {
      return Promise.resolve({
        data: null,
        error: { code: '42P01', message: `relation "${state.table}" does not exist` },
      });
    }

    if (state.action === 'select') {
      let rows = applyFilters(applyRlsRead(state.table, tableRows), state.filters);
      for (let i = state.orders.length - 1; i >= 0; i -= 1) {
        const { col, ascending } = state.orders[i];
        rows.sort((a, b) => {
          const av = a[col] ?? '';
          const bv = b[col] ?? '';
          if (av === bv) return 0;
          const cmp = av < bv ? -1 : 1;
          return ascending ? cmp : -cmp;
        });
      }
      if (state.limit !== null) {
        rows = rows.slice(0, state.limit);
      }
      if (state.expectSingle === 'single') {
        if (rows.length !== 1) {
          return Promise.resolve({
            data: null,
            error: { code: 'PGRST116', message: 'Row not found' },
          });
        }
        return Promise.resolve({ data: clone(rows[0]), error: null });
      }
      if (state.expectSingle === 'maybeSingle') {
        return Promise.resolve({ data: rows[0] ? clone(rows[0]) : null, error: null });
      }
      return Promise.resolve({ data: clone(rows), error: null });
    }

    if (state.action === 'insert' || state.action === 'upsert') {
      const incoming = Array.isArray(state.payload) ? state.payload : [state.payload];
      const inserted = [];

      for (const item of incoming) {
        const tsNow = nowIso();
        const row = {
          id: item.id ?? nextUuid(),
          created_at: tsNow,
          updated_at: tsNow,
          ...clone(item),
        };

        if (state.table === 'strength_exercises') {
          if (row.is_system) {
            return Promise.resolve({
              data: null,
              error: { code: '42501', message: 'Systemuebung darf nicht angelegt werden.' },
            });
          }
          const dup = tableRows.find(
            (r) =>
              !r.is_system &&
              r.user_id === row.user_id &&
              r.name.trim().toLowerCase() === String(row.name).trim().toLowerCase()
          );
          if (dup) {
            return Promise.resolve({
              data: null,
              error: {
                code: '23505',
                message: 'duplicate key value violates unique constraint "uq_strength_exercises_user_name"',
              },
            });
          }
        }

        if (state.table === 'strength_workouts') {
          if (row.strava_activity_id) {
            const dup = tableRows.find(
              (r) => r.user_id === row.user_id && r.strava_activity_id === row.strava_activity_id
            );
            if (dup) {
              return Promise.resolve({
                data: null,
                error: {
                  code: '23505',
                  message:
                    'duplicate key value violates unique constraint "uq_strength_workouts_user_strava_activity"',
                },
              });
            }
          }
        }

        if (state.table === 'strength_sets') {
          const existingIdx = tableRows.findIndex(
            (r) =>
              r.workout_id === row.workout_id &&
              r.exercise_id === row.exercise_id &&
              r.set_number === row.set_number
          );
          if (existingIdx >= 0) {
            if (state.action === 'upsert') {
              const updated = {
                ...tableRows[existingIdx],
                ...row,
                id: tableRows[existingIdx].id,
                created_at: tableRows[existingIdx].created_at,
                updated_at: nowIso(),
              };
              tableRows[existingIdx] = updated;
              inserted.push(updated);
              continue;
            }
            return Promise.resolve({
              data: null,
              error: {
                code: '23505',
                message:
                  'duplicate key value violates unique constraint "uq_strength_sets_workout_exercise_set"',
              },
            });
          }
        }

        tableRows.push(row);
        inserted.push(row);
      }

      if (state.expectSingle === 'single') {
        return Promise.resolve({ data: clone(inserted[0]), error: null });
      }
      if (state.expectSingle === 'maybeSingle') {
        return Promise.resolve({ data: inserted[0] ? clone(inserted[0]) : null, error: null });
      }
      return Promise.resolve({ data: clone(inserted), error: null });
    }

    if (state.action === 'update') {
      const matched = applyFilters(applyRlsRead(state.table, tableRows), state.filters);
      const updatedRows = [];

      for (const row of matched) {
        const nextRow = { ...row, ...clone(state.payload), updated_at: nowIso() };

        if (state.table === 'strength_exercises') {
          if (row.is_system) {
            return Promise.resolve({
              data: null,
              error: { code: '42501', message: 'Systemuebung darf nicht bearbeitet werden.' },
            });
          }
          const dup = tableRows.find(
            (r) =>
              r.id !== row.id &&
              !r.is_system &&
              r.user_id === nextRow.user_id &&
              r.name.trim().toLowerCase() === String(nextRow.name).trim().toLowerCase()
          );
          if (dup) {
            return Promise.resolve({
              data: null,
              error: {
                code: '23505',
                message: 'duplicate key value violates unique constraint "uq_strength_exercises_user_name"',
              },
            });
          }
        }

        if (state.table === 'strength_workouts') {
          // Simuliert BEFORE UPDATE Trigger aus AP 3.1: source='strava' -> 'strava_detached'
          if (
            row.strava_activity_id !== null &&
            nextRow.strava_activity_id === null &&
            nextRow.source === 'strava'
          ) {
            nextRow.source = 'strava_detached';
          }
          if (nextRow.strava_activity_id !== null) {
            const dup = tableRows.find(
              (r) =>
                r.id !== row.id &&
                r.user_id === nextRow.user_id &&
                r.strava_activity_id === nextRow.strava_activity_id
            );
            if (dup) {
              return Promise.resolve({
                data: null,
                error: {
                  code: '23505',
                  message:
                    'duplicate key value violates unique constraint "uq_strength_workouts_user_strava_activity"',
                },
              });
            }
          }
        }

        Object.assign(row, nextRow);
        updatedRows.push(row);
      }

      if (state.expectSingle === 'single') {
        if (updatedRows.length !== 1) {
          return Promise.resolve({
            data: null,
            error: { code: 'PGRST116', message: 'Row not found' },
          });
        }
        return Promise.resolve({ data: clone(updatedRows[0]), error: null });
      }
      if (state.expectSingle === 'maybeSingle') {
        return Promise.resolve({ data: updatedRows[0] ? clone(updatedRows[0]) : null, error: null });
      }
      return Promise.resolve({ data: clone(updatedRows), error: null });
    }

    if (state.action === 'delete') {
      const matched = applyFilters(applyRlsRead(state.table, tableRows), state.filters);

      for (const row of matched) {
        if (state.table === 'strength_exercises') {
          if (row.is_system) {
            return Promise.resolve({
              data: null,
              error: { code: '42501', message: 'Systemuebung darf nicht geloescht werden.' },
            });
          }
          const inSet = tables.strength_sets.some((s) => s.exercise_id === row.id);
          if (inSet) {
            return Promise.resolve({
              data: null,
              error: {
                code: '23503',
                message: 'update or delete on table "strength_exercises" violates foreign key constraint on "strength_sets"',
              },
            });
          }
          const inTemplate = tables.strength_templates.some(
            (t) =>
              t.user_id === row.user_id &&
              Array.isArray(t.exercises_json) &&
              t.exercises_json.some((item) => item.exerciseId === row.id)
          );
          if (inTemplate) {
            return Promise.resolve({
              data: null,
              error: {
                code: '23503',
                message:
                  'Uebung kann nicht geloescht werden, solange sie in einer Trainingsvorlage verwendet wird.',
              },
            });
          }
        }

        if (state.table === 'strength_workouts') {
          // ON DELETE CASCADE fuer strength_sets
          tables.strength_sets = tables.strength_sets.filter((s) => s.workout_id !== row.id);
        }

        if (state.table === 'strength_templates') {
          // ON DELETE SET NULL fuer strength_workouts.template_id
          for (const w of tables.strength_workouts) {
            if (w.template_id === row.id) w.template_id = null;
          }
        }
      }

      const idsToDelete = new Set(matched.map((r) => r.id));
      tables[state.table] = tableRows.filter((r) => !idsToDelete.has(r.id));
      return Promise.resolve({ data: null, error: null });
    }

    return Promise.resolve({ data: null, error: null });
  }

  function makeBuilder(table) {
    const state = {
      table,
      action: 'select',
      payload: null,
      filters: [],
      orders: [],
      limit: null,
      expectSingle: null,
    };

    const builder = {
      select() {
        return builder;
      },
      insert(payload) {
        state.action = 'insert';
        state.payload = payload;
        return builder;
      },
      upsert(payload) {
        state.action = 'upsert';
        state.payload = payload;
        return builder;
      },
      update(payload) {
        state.action = 'update';
        state.payload = payload;
        return builder;
      },
      delete() {
        state.action = 'delete';
        return builder;
      },
      eq(col, val) {
        state.filters.push({ op: 'eq', col, val });
        return builder;
      },
      gt(col, val) {
        state.filters.push({ op: 'gt', col, val });
        return builder;
      },
      gte(col, val) {
        state.filters.push({ op: 'gte', col, val });
        return builder;
      },
      lte(col, val) {
        state.filters.push({ op: 'lte', col, val });
        return builder;
      },
      in(col, val) {
        state.filters.push({ op: 'in', col, val });
        return builder;
      },
      order(col, opts = {}) {
        state.orders.push({ col, ascending: opts.ascending !== false });
        return builder;
      },
      limit(n) {
        state.limit = n;
        return builder;
      },
      single() {
        state.expectSingle = 'single';
        return executeQuery(state);
      },
      maybeSingle() {
        state.expectSingle = 'maybeSingle';
        return executeQuery(state);
      },
      then(resolve, reject) {
        return executeQuery(state).then(resolve, reject);
      },
    };
    return builder;
  }

  /**
   * Simuliert das Loeschen einer Strava-Aktivitaet in Postgres (ON DELETE SET NULL + Trigger).
   */
  function simulateStravaActivityDeleted(stravaActivityId) {
    tables.strava_activities = tables.strava_activities.filter((a) => a.id !== stravaActivityId);
    for (const w of tables.strength_workouts) {
      if (w.strava_activity_id === stravaActivityId) {
        w.strava_activity_id = null;
        if (w.source === 'strava') {
          w.source = 'strava_detached';
        }
        w.updated_at = nowIso();
      }
    }
  }

  return {
    tables,
    setUser(uid) {
      currentUserId = uid;
    },
    setForceNetworkError(flag) {
      forceNetworkError = flag;
    },
    simulateStravaActivityDeleted,
    client: {
      auth: {
        async getSession() {
          if (forceNetworkError) {
            return { data: { session: null }, error: { message: 'Failed to fetch' } };
          }
          return {
            data: {
              session: currentUserId ? { user: { id: currentUserId } } : null,
            },
            error: null,
          };
        },
        async getUser() {
          if (forceNetworkError) {
            return { data: { user: null }, error: { message: 'Failed to fetch' } };
          }
          return {
            data: {
              user: currentUserId ? { id: currentUserId } : null,
            },
            error: null,
          };
        },
      },
      from: makeBuilder,
    },
  };
}

// --- TypeScript-Module mit Mock-Supabase laden ---

const mock = createMockSupabase();
const moduleCache = new Map();

function loadTsModule(relPath) {
  if (moduleCache.has(relPath)) {
    return moduleCache.get(relPath);
  }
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
      return { supabase: mock.client };
    }
    if (specifier.startsWith('@/')) {
      const targetRel = `src/${specifier.slice(2)}.ts`;
      return loadTsModule(targetRel);
    }
    throw new Error(`Unerwarteter Import "${specifier}" in ${relPath}`);
  };

  const fn = new Function('exports', 'require', 'module', transpiled.outputText);
  fn(mod.exports, localRequire, mod);
  moduleCache.set(relPath, mod.exports);
  return mod.exports;
}

const strength = loadTsModule('src/services/strength/index.ts');

// --- Seed-Helfer ---

const SYS_BENCH_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const SYS_PULLUPS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const SYS_SQUAT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const SYS_PLANK_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';

function seedSystemExercises() {
  const tsNow = '2026-12-08T10:00:00.000Z';
  mock.tables.strength_exercises.push(
    {
      id: SYS_BENCH_ID,
      user_id: null,
      is_system: true,
      name: 'Bankdrücken',
      muscle_group: 'chest',
      equipment: 'barbell',
      is_bodyweight: false,
      notes: null,
      created_at: tsNow,
      updated_at: tsNow,
    },
    {
      id: SYS_PULLUPS_ID,
      user_id: null,
      is_system: true,
      name: 'Klimmzüge',
      muscle_group: 'back',
      equipment: 'bodyweight',
      is_bodyweight: true,
      notes: null,
      created_at: tsNow,
      updated_at: tsNow,
    },
    {
      id: SYS_SQUAT_ID,
      user_id: null,
      is_system: true,
      name: 'Kniebeugen',
      muscle_group: 'legs',
      equipment: 'barbell',
      is_bodyweight: false,
      notes: null,
      created_at: tsNow,
      updated_at: tsNow,
    },
    {
      id: SYS_PLANK_ID,
      user_id: null,
      is_system: true,
      name: 'Plank',
      muscle_group: 'core',
      equipment: 'bodyweight',
      is_bodyweight: true,
      notes: null,
      created_at: tsNow,
      updated_at: tsNow,
    }
  );
}

function makeStravaStrengthActivity(overrides = {}) {
  return {
    id: crypto.randomUUID(),
    user_id: USER_A,
    strava_activity_id: Math.floor(Math.random() * 1_000_000_000),
    name: 'Oberkörper Krafttraining',
    sport_type: 'WeightTraining',
    legacy_type: 'WeightTraining',
    activity_category: 'strength',
    start_date: '2026-12-07T17:00:00.000Z',
    activity_date: '2026-12-07',
    timezone: '(GMT+01:00) Europe/Vienna',
    moving_time_sec: 3180, // 53 Min
    elapsed_time_sec: 3300,
    distance_m: 0,
    total_elevation_gain_m: 0,
    average_speed_mps: null,
    max_speed_mps: null,
    average_pace_sec_per_km: null,
    has_heartrate: true,
    average_heartrate: 118,
    max_heartrate: 146,
    calories_kcal: 340,
    is_private: false,
    is_manual: false,
    trainer: true,
    synced_at: '2026-12-07T18:05:00.000Z',
    ...overrides,
  };
}

function resetState() {
  mock.setUser(USER_A);
  mock.setForceNetworkError(false);
  mock.tables.strength_exercises = [];
  mock.tables.strength_templates = [];
  mock.tables.strength_workouts = [];
  mock.tables.strength_sets = [];
  mock.tables.strava_activities = [];
  seedSystemExercises();
}

// --- Test-Runner ---

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1. Systemuebungen und eigene Uebungen werden korrekt zusammengefuehrt und gefiltert', async () => {
  resetState();
  const custom = await strength.createCustomExercise({
    name: 'Bulgarian Split Squat (Smith)',
    muscleGroup: 'legs',
    equipment: 'machine',
    notes: 'Langsam absenken',
  });

  const all = await strength.fetchAllExercises();
  assert.equal(all.length, 5);
  assert.ok(all.some((e) => e.id === SYS_BENCH_ID && e.is_system));
  assert.ok(all.some((e) => e.id === custom.id && !e.is_system));

  const legsOnly = await strength.fetchAllExercises({ muscleGroup: 'legs' });
  assert.equal(legsOnly.length, 2);

  const bodyweightOnly = await strength.fetchAllExercises({ equipment: 'bodyweight' });
  assert.equal(bodyweightOnly.length, 2);

  const customOnly = await strength.fetchUserExercises();
  assert.equal(customOnly.length, 1);
  assert.equal(customOnly[0].id, custom.id);

  const sysOnly = await strength.fetchSystemExercises();
  assert.equal(sysOnly.length, 4);
});

test('2. Eigene Uebungen koennen angelegt, bearbeitet, duplikatgeschuetzt und geloescht werden', async () => {
  resetState();
  const created = await strength.createCustomExercise({
    name: 'Kabel-Seitheben',
    muscleGroup: 'shoulders',
    equipment: 'cable',
  });
  assert.equal(created.is_system, false);
  assert.equal(created.user_id, USER_A);

  // Doppelter Name (case-insensitive) im selben Benutzerbereich -> DUPLICATE_NAME
  await assert.rejects(
    () =>
      strength.createCustomExercise({
        name: '  kabel-seitheben ',
        muscleGroup: 'shoulders',
        equipment: 'cable',
      }),
    (err) => strength.isStrengthServiceError(err) && err.code === 'DUPLICATE_NAME'
  );

  // Bearbeiten
  const updated = await strength.updateCustomExercise(created.id, {
    name: 'Einarmiges Kabel-Seitheben',
    notes: 'Konstante Spannung',
  });
  assert.equal(updated.name, 'Einarmiges Kabel-Seitheben');
  assert.equal(updated.notes, 'Konstante Spannung');

  // Unbenutzte eigene Uebung loeschen
  await strength.deleteCustomExercise(created.id);
  const remaining = await strength.fetchUserExercises();
  assert.equal(remaining.length, 0);
});

test('3. Systemuebungen koennen weder veraendert noch geloescht werden', async () => {
  resetState();
  await assert.rejects(
    () => strength.updateCustomExercise(SYS_BENCH_ID, { name: 'Manipuliert' }),
    (err) => strength.isStrengthServiceError(err) && err.code === 'SYSTEM_EXERCISE_IMMUTABLE'
  );

  await assert.rejects(
    () => strength.deleteCustomExercise(SYS_BENCH_ID),
    (err) => strength.isStrengthServiceError(err) && err.code === 'SYSTEM_EXERCISE_IMMUTABLE'
  );
});

test('4. Manuelle Workouts werden korrekt erstellt, bearbeitet, chronologisch geladen und gefiltert', async () => {
  resetState();
  const w1 = await strength.createManualWorkout({
    title: 'Ganzkörper A',
    workoutDate: '2026-12-01',
    durationMin: 55,
    notes: 'Guter Fokus',
  });
  const w2 = await strength.createManualWorkout({
    title: 'Core & Stabilität',
    workoutDate: '2026-12-06',
    durationMin: 30,
  });

  assert.equal(w1.source, 'manual');
  assert.equal(w1.strava_activity_id, null);

  const edited = await strength.updateStrengthWorkout(w1.id, {
    title: 'Ganzkörper A (angepasst)',
    durationMin: 60,
  });
  assert.equal(edited.title, 'Ganzkörper A (angepasst)');
  assert.equal(edited.duration_min, 60);

  const list = await strength.fetchStrengthWorkouts();
  assert.deepEqual(
    list.map((w) => w.id),
    [w2.id, w1.id]
  );

  const filteredDate = await strength.fetchStrengthWorkouts({
    fromDate: '2026-12-05',
    toDate: '2026-12-08',
  });
  assert.equal(filteredDate.length, 1);
  assert.equal(filteredDate[0].id, w2.id);

  const filteredSource = await strength.fetchStrengthWorkouts({ source: 'strava' });
  assert.equal(filteredSource.length, 0);
});

test('5. Mehrere Uebungen und Saetze werden mit Reihenfolge, Satznummern, Satztyp & RPE gespeichert', async () => {
  resetState();
  const workout = await strength.createManualWorkout({
    title: 'Push & Beine',
    workoutDate: '2026-12-07',
  });

  const benchSets = await strength.addExerciseToWorkout({
    workoutId: workout.id,
    exerciseId: SYS_BENCH_ID,
    sets: [
      { reps: 10, weightKg: 40, setType: 'warmup' },
      { reps: 8, weightKg: 70, setType: 'normal', rpe: 8.0 },
      { reps: 6, weightKg: 75, setType: 'failure', rpe: 9.5 },
    ],
  });
  assert.deepEqual(
    benchSets.map((s) => s.set_number),
    [1, 2, 3]
  );
  assert.equal(benchSets[0].exercise_order, 1);

  const squatSets = await strength.addExerciseToWorkout({
    workoutId: workout.id,
    exerciseId: SYS_SQUAT_ID,
    sets: [
      { reps: 8, weightKg: 80, setType: 'normal', rpe: 7.5 },
      { reps: 8, weightKg: 85, setType: 'dropset', rpe: 9 },
    ],
  });
  assert.equal(squatSets[0].exercise_order, 2);

  // Ungueltige Werte werden strikt abgelehnt (negatives Gewicht, RPE ausserhalb 1-10, 0 Wdh.)
  await assert.rejects(
    () =>
      strength.addSetToWorkout({
        workoutId: workout.id,
        exerciseId: SYS_BENCH_ID,
        reps: 8,
        weightKg: -5,
      }),
    (err) => strength.isStrengthServiceError(err) && err.code === 'VALIDATION_ERROR'
  );
  await assert.rejects(
    () =>
      strength.addSetToWorkout({
        workoutId: workout.id,
        exerciseId: SYS_BENCH_ID,
        reps: 8,
        weightKg: 60,
        rpe: 10.5,
      }),
    (err) => strength.isStrengthServiceError(err) && err.code === 'VALIDATION_ERROR'
  );
  await assert.rejects(
    () =>
      strength.addSetToWorkout({
        workoutId: workout.id,
        exerciseId: SYS_BENCH_ID,
        reps: 0,
        weightKg: 60,
      }),
    (err) => strength.isStrengthServiceError(err) && err.code === 'VALIDATION_ERROR'
  );

  // Reihenfolge umkehren
  await strength.reorderWorkoutExercises(workout.id, [SYS_SQUAT_ID, SYS_BENCH_ID]);
  const full = await strength.fetchStrengthWorkoutWithSets(workout.id);
  assert.equal(full.exercises.length, 2);
  assert.equal(full.exercises[0].exerciseId, SYS_SQUAT_ID);
  assert.equal(full.exercises[1].exerciseId, SYS_BENCH_ID);

  // Satz loeschen verdichtet Satznummern lueckenlos
  await strength.deleteStrengthSet(benchSets[1].id);
  const afterDelete = await strength.fetchSetsForWorkout(workout.id);
  const remainingBench = afterDelete.filter((s) => s.exercise_id === SYS_BENCH_ID);
  assert.deepEqual(
    remainingBench.map((s) => s.set_number),
    [1, 2]
  );
});

test('6. Koerpergewichtsuebungen funktionieren ohne kuenstliches Gewicht (weight_kg bleibt null)', async () => {
  resetState();
  const workout = await strength.createManualWorkout({
    title: 'Bodyweight Core & Zug',
    workoutDate: '2026-12-07',
  });

  const pullupSet = await strength.addSetToWorkout({
    workoutId: workout.id,
    exerciseId: SYS_PULLUPS_ID,
    reps: 10,
    weightKg: null,
    rpe: 8,
  });
  assert.strictEqual(pullupSet.weight_kg, null);

  const plankSet = await strength.addSetToWorkout({
    workoutId: workout.id,
    exerciseId: SYS_PLANK_ID,
    reps: 1,
  });
  assert.strictEqual(plankSet.weight_kg, null);

  const loaded = await strength.fetchSetsForWorkout(workout.id);
  assert.strictEqual(loaded[0].weight_kg, null);
  assert.strictEqual(loaded[1].weight_kg, null);
});

test('7. Fall A: Strava-Aktivitaet ohne Krafttrainingseintrag wird korrekt dargestellt und kann angereichert werden', async () => {
  resetState();
  const stravaAct = makeStravaStrengthActivity({ name: 'Abend-Gym Strava' });

  const mergedBefore = strength.mergeStravaAndStrengthWorkouts([stravaAct], []);
  assert.equal(mergedBefore.length, 1);
  assert.equal(mergedBefore[0].origin, 'strava_only');
  assert.equal(mergedBefore[0].hasStravaActivity, true);
  assert.equal(mergedBefore[0].hasStrengthWorkout, false);
  assert.equal(mergedBefore[0].canAddStrengthDetails, true);
  assert.equal(mergedBefore[0].displayTitle, 'Abend-Gym Strava');

  // Jetzt Uebungsdetails ergaenzen -> verknuepftes Workout entsteht genau einmal
  const first = await strength.ensureWorkoutForStravaActivity(stravaAct);
  assert.equal(first.created, true);
  assert.equal(first.workout.source, 'strava');
  assert.equal(first.workout.strava_activity_id, stravaAct.id);

  // Idempotenter Zweitaufruf erzeugt kein Duplikat
  const second = await strength.ensureWorkoutForStravaActivity(stravaAct);
  assert.equal(second.created, false);
  assert.equal(second.workout.id, first.workout.id);
});

test('8. Verknuepftes Strava-Workout erscheint nur einmal; kein Auto-Linking nach gleichem Datum', async () => {
  resetState();
  const stravaLinked = makeStravaStrengthActivity({
    name: 'Strava Kraft',
    activity_date: '2026-12-07',
    start_date: '2026-12-07T18:00:00.000Z',
  });
  const stravaUnlinkedSameDay = makeStravaStrengthActivity({
    name: 'Strava Zweite Einheit',
    activity_date: '2026-12-07',
    start_date: '2026-12-07T10:00:00.000Z',
  });
  const runningAct = makeStravaStrengthActivity({
    name: 'Lauf 10 km',
    sport_type: 'Run',
    activity_category: 'running',
  });

  const enrichedWorkout = await strength.createWorkoutFromStravaActivity(stravaLinked);
  const manualSameDay = await strength.createManualWorkout({
    title: 'Manuelles Workout am selben Tag',
    workoutDate: '2026-12-07',
    startedAt: '2026-12-07T10:05:00.000Z',
  });

  const merged = strength.mergeStravaAndStrengthWorkouts(
    [stravaLinked, stravaUnlinkedSameDay, runningAct],
    [enrichedWorkout, manualSameDay]
  );

  // Erwartet: 3 Eintraege (1x strava_enriched, 1x strava_only, 1x manual_only) – Lauf wird ignoriert, kein Auto-Link!
  assert.equal(merged.length, 3);
  assert.equal(merged.filter((m) => m.origin === 'strava_enriched').length, 1);
  assert.equal(merged.filter((m) => m.origin === 'strava_only').length, 1);
  assert.equal(merged.filter((m) => m.origin === 'manual_only').length, 1);

  // Kandidaten-Hilfe schlaegt nur die unverknuepfte Strava-Kraftaktivitaet vor (manuelle Auswahl)
  const candidates = strength.findStravaLinkCandidates(
    manualSameDay,
    [stravaLinked, stravaUnlinkedSameDay, runningAct],
    [enrichedWorkout, manualSameDay]
  );
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].activity.id, stravaUnlinkedSameDay.id);
  assert.equal(candidates[0].sameDay, true);
});

test('9. Fall C: Manuelles Workout kann spaeter mit Strava verknuepft werden (source bleibt manual, kein zweites Workout)', async () => {
  resetState();
  const stravaAct = makeStravaStrengthActivity({ name: 'Gym Strava Import' });
  const manual = await strength.createManualWorkout({
    title: 'Mein Beintraining',
    workoutDate: '2026-12-07',
    notes: 'Vor Strava erfasst',
  });

  const linked = await strength.linkManualWorkoutToStrava(manual.id, stravaAct.id);
  assert.equal(linked.id, manual.id);
  assert.equal(linked.source, 'manual');
  assert.equal(linked.strava_activity_id, stravaAct.id);

  // Kein zweites Workout entstanden
  const allWorkouts = await strength.fetchStrengthWorkouts();
  assert.equal(allWorkouts.length, 1);

  // Merge zeigt genau 1 Eintrag als manual_linked_strava
  const merged = strength.mergeStravaAndStrengthWorkouts([stravaAct], allWorkouts);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].origin, 'manual_linked_strava');
  assert.equal(merged[0].hasStravaActivity, true);
  assert.equal(merged[0].hasStrengthWorkout, true);
  assert.equal(merged[0].canLinkToStrava, false);
});

test('10. Beim Verknuepfen eines manuellen Workouts mit Strava bleiben alle vorhandenen Saetze vollstaendig erhalten', async () => {
  resetState();
  const stravaAct = makeStravaStrengthActivity({ name: 'Gym Strava Nachtrag' });
  const manual = await strength.createManualWorkout({
    title: 'Beine + Core',
    workoutDate: '2026-12-07',
  });

  await strength.addExerciseToWorkout({
    workoutId: manual.id,
    exerciseId: SYS_SQUAT_ID,
    sets: [
      { reps: 8, weightKg: 90, rpe: 8 },
      { reps: 8, weightKg: 95, rpe: 9 },
    ],
  });
  await strength.addExerciseToWorkout({
    workoutId: manual.id,
    exerciseId: SYS_PLANK_ID,
    sets: [{ reps: 1, weightKg: null }],
  });

  await strength.linkManualWorkoutToStrava(manual.id, stravaAct.id);

  const full = await strength.fetchStrengthWorkoutWithSets(manual.id);
  assert.equal(full.workout.source, 'manual');
  assert.equal(full.workout.strava_activity_id, stravaAct.id);
  assert.equal(full.sets.length, 3);
  assert.equal(full.exercises.length, 2);
  assert.equal(full.exercises[0].sets[0].weight_kg, 90);
  assert.equal(full.exercises[0].sets[1].weight_kg, 95);
  assert.strictEqual(full.exercises[1].sets[0].weight_kg, null);
});

test('11. Fall E: Doppelte Strava-Verknuepfungen werden sauber ohne Datenverlust abgefangen', async () => {
  resetState();
  const stravaAct = makeStravaStrengthActivity({ name: 'Strava Krafteinheit' });
  const w1 = await strength.createManualWorkout({
    title: 'Workout 1',
    workoutDate: '2026-12-07',
  });
  const w2 = await strength.createManualWorkout({
    title: 'Workout 2',
    workoutDate: '2026-12-07',
  });

  await strength.addSetToWorkout({
    workoutId: w2.id,
    exerciseId: SYS_BENCH_ID,
    reps: 10,
    weightKg: 60,
  });

  await strength.linkManualWorkoutToStrava(w1.id, stravaAct.id);

  // Zweites Workout auf dieselbe Strava-Aktivitaet verknuepfen -> DUPLICATE_STRAVA_LINK
  await assert.rejects(
    () => strength.linkManualWorkoutToStrava(w2.id, stravaAct.id),
    (err) => strength.isStrengthServiceError(err) && err.code === 'DUPLICATE_STRAVA_LINK'
  );

  // Direktes createWorkoutFromStravaActivity auf bereits verknuepfte Strava-Aktivitaet -> DUPLICATE_STRAVA_LINK
  await assert.rejects(
    () => strength.createWorkoutFromStravaActivity(stravaAct),
    (err) => strength.isStrengthServiceError(err) && err.code === 'DUPLICATE_STRAVA_LINK'
  );

  // W2 und seine Saetze bleiben komplett unveraendert erhalten
  const w2Full = await strength.fetchStrengthWorkoutWithSets(w2.id);
  assert.equal(w2Full.workout.strava_activity_id, null);
  assert.equal(w2Full.sets.length, 1);
});

test('12. Fall D: strava_detached-Workouts bleiben nach Strava-Loeschung inkl. aller Saetze sichtbar', async () => {
  resetState();
  const stravaAct = makeStravaStrengthActivity({ name: 'Strava Oberkörper' });
  mock.tables.strava_activities.push(stravaAct);

  const stravaWorkout = await strength.createWorkoutFromStravaActivity(stravaAct);
  await strength.addExerciseToWorkout({
    workoutId: stravaWorkout.id,
    exerciseId: SYS_BENCH_ID,
    sets: [
      { reps: 8, weightKg: 72.5 },
      { reps: 8, weightKg: 72.5 },
    ],
  });

  // Simuliert Strava-Loeschung in Postgres (ON DELETE SET NULL + BEFORE UPDATE Trigger)
  mock.simulateStravaActivityDeleted(stravaAct.id);

  const afterDetach = await strength.fetchStrengthWorkoutWithSets(stravaWorkout.id);
  assert.equal(afterDetach.workout.source, 'strava_detached');
  assert.equal(afterDetach.workout.strava_activity_id, null);
  assert.equal(afterDetach.sets.length, 2);

  // Merge zeigt das Workout weiterhin an
  const merged = strength.mergeStravaAndStrengthWorkouts([], [afterDetach.workout]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].origin, 'strava_detached');
  assert.equal(merged[0].hasStrengthWorkout, true);
  assert.equal(merged[0].hasStravaActivity, false);
});

test('13. Geloeschte oder ungueltige Uebungen verursachen keine stillen Datenverluste', async () => {
  resetState();
  const customEx = await strength.createCustomExercise({
    name: 'Kettlebell Goblet Squat',
    muscleGroup: 'legs',
    equipment: 'kettlebell',
  });
  const workout = await strength.createManualWorkout({
    title: 'Test Integrität',
    workoutDate: '2026-12-07',
  });
  await strength.addSetToWorkout({
    workoutId: workout.id,
    exerciseId: customEx.id,
    reps: 12,
    weightKg: 24,
  });

  // Loeschen einer im Workout verwendeten Uebung wird sauber mit EXERCISE_IN_USE abgefangen
  await assert.rejects(
    () => strength.deleteCustomExercise(customEx.id),
    (err) => strength.isStrengthServiceError(err) && err.code === 'EXERCISE_IN_USE'
  );

  // Auch wenn ein Katalog-Lookup eine Uebung nicht findet, bleiben alle Saetze erhalten
  const missingExId = '99999999-9999-4999-8999-999999999999';
  const grouped = strength.groupWorkoutSetsByExercise(
    [
      {
        id: 'set-1',
        workout_id: workout.id,
        user_id: USER_A,
        exercise_id: missingExId,
        exercise_order: 1,
        set_number: 1,
        set_type: 'normal',
        reps: 10,
        weight_kg: 50,
        rpe: null,
        notes: null,
        created_at: '2026-12-07T10:00:00.000Z',
        updated_at: '2026-12-07T10:00:00.000Z',
      },
    ],
    []
  );
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].isMissingExercise, true);
  assert.equal(grouped[0].sets.length, 1);
  assert.equal(grouped[0].sets[0].weight_kg, 50);
});

test('14. Trainingsvorlagen werden validiert, geladen, bearbeitet und korrekt in ein Workout uebernommen', async () => {
  resetState();

  // Ungueltige exercises_json (ungueltige UUID / 0 Saetze) wird abgelehnt
  await assert.rejects(
    () =>
      strength.createStrengthTemplate({
        name: 'Fehlerhafte Vorlage',
        exercises: [{ exerciseId: 'not-a-uuid', order: 1, targetSets: 3, targetReps: 10 }],
      }),
    (err) => strength.isStrengthServiceError(err) && err.code === 'VALIDATION_ERROR'
  );

  const tpl = await strength.createStrengthTemplate({
    name: 'Läufer-Kraft Basis',
    description: 'Beine + Core fuer Marathonvorbereitung',
    exercises: [
      { exerciseId: SYS_SQUAT_ID, order: 2, targetSets: 3, targetReps: 8 },
      { exerciseId: SYS_PLANK_ID, order: 1, targetSets: 2, targetReps: 1, notes: '60 Sek halten' },
    ],
  });

  // Reihenfolge wird normalisiert (order 1 vor order 2)
  assert.equal(tpl.exercises_json[0].exerciseId, SYS_PLANK_ID);
  assert.equal(tpl.exercises_json[0].order, 1);
  assert.equal(tpl.exercises_json[1].exerciseId, SYS_SQUAT_ID);
  assert.equal(tpl.exercises_json[1].order, 2);

  const loadedList = await strength.fetchStrengthTemplates();
  assert.equal(loadedList.length, 1);

  const applied = await strength.createWorkoutFromTemplate(tpl.id, {
    workoutDate: '2026-12-08',
    prefillSets: true,
  });

  assert.equal(applied.workout.template_id, tpl.id);
  assert.equal(applied.workout.source, 'manual');
  assert.equal(applied.plan.missingExerciseIds.length, 0);
  // 2 Saetze Plank + 3 Saetze Kniebeugen = 5 vorbefuellte Saetze mit weight_kg = null
  assert.equal(applied.createdSets.length, 5);
  assert.ok(applied.createdSets.every((s) => s.weight_kg === null));

  const full = await strength.fetchStrengthWorkoutWithSets(applied.workout.id);
  assert.equal(full.exercises[0].exerciseId, SYS_PLANK_ID);
  assert.equal(full.exercises[0].sets.length, 2);
  assert.equal(full.exercises[1].exerciseId, SYS_SQUAT_ID);
  assert.equal(full.exercises[1].sets.length, 3);
  assert.equal(full.exercises[1].sets[0].reps, 8);
});

test('15. Leere Daten, fehlende Authentifizierung und Netzwerkfehler werden sauber behandelt', async () => {
  resetState();

  // Leere/null Eingaben in Merge-Funktion
  assert.deepEqual(strength.mergeStravaAndStrengthWorkouts([], []), []);
  assert.deepEqual(strength.mergeStravaAndStrengthWorkouts(null, undefined), []);

  // Netzwerkfehler -> retryable NETWORK_ERROR mit klarer deutscher Meldung
  mock.setForceNetworkError(true);
  await assert.rejects(
    () => strength.fetchAllExercises(),
    (err) =>
      strength.isStrengthServiceError(err) &&
      err.code === 'NETWORK_ERROR' &&
      err.retryable === true &&
      err.message.includes('Netzwerkfehler')
  );

  // Fehlende Authentifizierung -> UNAUTHENTICATED
  mock.setForceNetworkError(false);
  mock.setUser(null);
  await assert.rejects(
    () => strength.fetchStrengthWorkouts(),
    (err) => strength.isStrengthServiceError(err) && err.code === 'UNAUTHENTICATED'
  );

  // Fremder Benutzer sieht keine Workouts von USER_A (RLS)
  mock.setUser(USER_A);
  const wA = await strength.createManualWorkout({
    title: 'Privat User A',
    workoutDate: '2026-12-08',
  });
  mock.setUser(USER_B);
  const bWorkouts = await strength.fetchStrengthWorkouts();
  assert.equal(bWorkouts.length, 0);
  const bLookup = await strength.fetchStrengthWorkoutById(wA.id);
  assert.equal(bLookup, null);
});

test('16. Zusatz: Upsert-sicheres Satz-Speichern, manuelles Trennen und asynchrone Ladezustaende im Merge', async () => {
  resetState();
  const stravaAct = makeStravaStrengthActivity({ name: 'Strava Ganzkörper' });
  const wStrava = await strength.createWorkoutFromStravaActivity(stravaAct);

  // Upsert-Speichern reduziert sauber von 3 auf 2 Saetze ohne Zwischenverlust
  await strength.saveSetsForExerciseInWorkout({
    workoutId: wStrava.id,
    exerciseId: SYS_BENCH_ID,
    exerciseOrder: 1,
    sets: [
      { reps: 10, weightKg: 50 },
      { reps: 8, weightKg: 60 },
      { reps: 6, weightKg: 65 },
    ],
  });
  const savedTwo = await strength.saveSetsForExerciseInWorkout({
    workoutId: wStrava.id,
    exerciseId: SYS_BENCH_ID,
    exerciseOrder: 1,
    sets: [
      { reps: 10, weightKg: 52.5 },
      { reps: 8, weightKg: 62.5 },
    ],
  });
  assert.equal(savedTwo.length, 2);
  assert.deepEqual(
    savedTwo.map((s) => s.set_number),
    [1, 2]
  );
  assert.equal(savedTwo[0].weight_kg, 52.5);

  // Asynchroner Ladezustand: Strava-Liste noch leer, verknuepftes Workout bleibt trotzdem sichtbar
  const partialMerge = strength.mergeStravaAndStrengthWorkouts([], [wStrava]);
  assert.equal(partialMerge.length, 1);
  assert.equal(partialMerge[0].origin, 'strava_enriched');
  assert.equal(partialMerge[0].hasStrengthWorkout, true);
  assert.equal(partialMerge[0].hasStravaActivity, false);

  // Explizites Trennen eines Strava-Workouts schaltet sauber auf strava_detached um und bewahrt Saetze
  const detached = await strength.unlinkWorkoutFromStrava(wStrava.id);
  assert.equal(detached.source, 'strava_detached');
  assert.equal(detached.strava_activity_id, null);
  const setsAfterUnlink = await strength.fetchSetsForWorkout(wStrava.id);
  assert.equal(setsAfterUnlink.length, 2);
});

test('17. Trennen eines manuellen, mit Strava verknuepften Workouts bewahrt source=manual und alle Daten', async () => {
  resetState();
  const stravaAct = makeStravaStrengthActivity({ name: 'Gym Strava Session' });
  mock.tables.strava_activities.push(stravaAct);

  const manual = await strength.createManualWorkout({
    title: 'Ganzkörper Manuell',
    workoutDate: '2026-12-08',
    durationMin: 50,
    notes: 'Wichtige Workout-Notiz',
  });

  await strength.addExerciseToWorkout({
    workoutId: manual.id,
    exerciseId: SYS_SQUAT_ID,
    sets: [
      { reps: 8, weightKg: 85, rpe: 8.0, notes: 'Saubere Tiefe' },
      { reps: 8, weightKg: 90, rpe: 8.5, notes: 'Stark gedrückt' },
    ],
  });
  await strength.addExerciseToWorkout({
    workoutId: manual.id,
    exerciseId: SYS_PULLUPS_ID,
    sets: [{ reps: 10, weightKg: null, rpe: 8.5, notes: 'Körpergewicht' }],
  });

  // Verknuepfen (Fall C) -> source bleibt manual
  const linked = await strength.linkManualWorkoutToStrava(manual.id, stravaAct.id);
  assert.equal(linked.source, 'manual');
  assert.equal(linked.strava_activity_id, stravaAct.id);

  // 1) Manuelles Trennen via unlinkWorkoutFromStrava() -> source MUSS 'manual' bleiben!
  const unlinked = await strength.unlinkWorkoutFromStrava(manual.id);
  assert.equal(unlinked.source, 'manual');
  assert.equal(unlinked.strava_activity_id, null);
  assert.equal(unlinked.notes, 'Wichtige Workout-Notiz');

  // Alle Uebungen, Saetze, Gewichte, RPE & Notizen vollstaendig erhalten
  const fullAfterUnlink = await strength.fetchStrengthWorkoutWithSets(manual.id);
  assert.equal(fullAfterUnlink.workout.source, 'manual');
  assert.equal(fullAfterUnlink.workout.notes, 'Wichtige Workout-Notiz');
  assert.equal(fullAfterUnlink.exercises.length, 2);
  assert.equal(fullAfterUnlink.sets.length, 3);
  assert.equal(fullAfterUnlink.exercises[0].sets[0].weight_kg, 85);
  assert.equal(fullAfterUnlink.exercises[0].sets[0].rpe, 8);
  assert.equal(fullAfterUnlink.exercises[0].sets[0].notes, 'Saubere Tiefe');
  assert.equal(fullAfterUnlink.exercises[0].sets[1].weight_kg, 90);
  assert.strictEqual(fullAfterUnlink.exercises[1].sets[0].weight_kg, null);
  assert.equal(fullAfterUnlink.exercises[1].sets[0].notes, 'Körpergewicht');

  // Merge zeigt das Workout wieder als manual_only (erneut verknuepfbar) und Strava als strava_only
  const merged = strength.mergeStravaAndStrengthWorkouts([stravaAct], [fullAfterUnlink.workout]);
  assert.equal(merged.length, 2);
  const manualEntry = merged.find((e) => e.strengthWorkout?.id === manual.id);
  const stravaEntry = merged.find((e) => e.stravaActivity?.id === stravaAct.id);
  assert.equal(manualEntry?.origin, 'manual_only');
  assert.equal(manualEntry?.canLinkToStrava, true);
  assert.equal(stravaEntry?.origin, 'strava_only');

  // 2) Erneut verknuepfen und anschliessend Strava-Aktivitaet loeschen -> source bleibt ebenfalls 'manual'
  await strength.linkManualWorkoutToStrava(manual.id, stravaAct.id);
  mock.simulateStravaActivityDeleted(stravaAct.id);
  const afterStravaDelete = await strength.fetchStrengthWorkoutWithSets(manual.id);
  assert.equal(afterStravaDelete.workout.source, 'manual');
  assert.equal(afterStravaDelete.workout.strava_activity_id, null);
  assert.equal(afterStravaDelete.sets.length, 3);
});

test('18. Trennen eines urspruenglich aus Strava angelegten Workouts schaltet sauber auf strava_detached um und bewahrt alle Daten', async () => {
  resetState();
  const stravaAct = makeStravaStrengthActivity({ name: 'Strava Oberkörper Pull' });
  mock.tables.strava_activities.push(stravaAct);

  const stravaWorkout = await strength.createWorkoutFromStravaActivity(stravaAct, {
    notes: 'Sehr gutes Gefühl im Rücken',
  });
  assert.equal(stravaWorkout.source, 'strava');
  assert.equal(stravaWorkout.strava_activity_id, stravaAct.id);

  await strength.addExerciseToWorkout({
    workoutId: stravaWorkout.id,
    exerciseId: SYS_BENCH_ID,
    sets: [
      { reps: 8, weightKg: 70, rpe: 7.5, notes: 'Kontrolliert' },
      { reps: 6, weightKg: 77.5, rpe: 9.0, notes: 'Top-Satz' },
    ],
  });
  await strength.addExerciseToWorkout({
    workoutId: stravaWorkout.id,
    exerciseId: SYS_PLANK_ID,
    sets: [{ reps: 1, weightKg: null, notes: '90 Sekunden' }],
  });

  // Trennen via unlinkWorkoutFromStrava() -> Trigger setzt source='strava_detached'
  const detached = await strength.unlinkWorkoutFromStrava(stravaWorkout.id);
  assert.equal(detached.source, 'strava_detached');
  assert.equal(detached.strava_activity_id, null);
  assert.equal(detached.notes, 'Sehr gutes Gefühl im Rücken');

  // Alle Uebungen, Saetze, Gewichte, RPE & Notizen bleiben 100% erhalten
  const full = await strength.fetchStrengthWorkoutWithSets(stravaWorkout.id);
  assert.equal(full.workout.source, 'strava_detached');
  assert.equal(full.workout.notes, 'Sehr gutes Gefühl im Rücken');
  assert.equal(full.exercises.length, 2);
  assert.equal(full.sets.length, 3);
  assert.equal(full.exercises[0].sets[0].weight_kg, 70);
  assert.equal(full.exercises[0].sets[1].weight_kg, 77.5);
  assert.equal(full.exercises[0].sets[1].rpe, 9);
  assert.equal(full.exercises[0].sets[1].notes, 'Top-Satz');
  assert.strictEqual(full.exercises[1].sets[0].weight_kg, null);
  assert.equal(full.exercises[1].sets[0].notes, '90 Sekunden');

  // Merge zeigt das getrennte Workout als strava_detached sichtbar an
  const merged = strength.mergeStravaAndStrengthWorkouts([stravaAct], [full.workout]);
  assert.equal(merged.length, 2);
  const detachedEntry = merged.find((e) => e.strengthWorkout?.id === stravaWorkout.id);
  assert.equal(detachedEntry?.origin, 'strava_detached');
  assert.equal(detachedEntry?.hasStrengthWorkout, true);
  assert.equal(detachedEntry?.hasStravaActivity, false);
});

test('19. Vorlagen-Workflow: Mehrere Uebungen hinzufuegen, Ziel-Saetze/-Wdh. bearbeiten, entfernen, speichern & neu laden', async () => {
  resetState();

  // 1) Neue Vorlage mit 3 Uebungen anlegen (Push-Beispiel)
  const created = await strength.createStrengthTemplate({
    name: 'TEST - Push Day',
    description: 'Brust, Schultern & Core',
    exercises: [
      { exerciseId: SYS_BENCH_ID, order: 1, targetSets: 4, targetReps: 8 },
      { exerciseId: SYS_PULLUPS_ID, order: 2, targetSets: 3, targetReps: 10 },
      { exerciseId: SYS_PLANK_ID, order: 3, targetSets: 3, targetReps: 1, notes: '60 Sek' },
    ],
  });

  assert.equal(created.name, 'TEST - Push Day');
  assert.equal(created.exercises_json.length, 3);
  assert.deepEqual(
    created.exercises_json.map((e) => ({
      id: e.exerciseId,
      order: e.order,
      sets: e.targetSets,
      reps: e.targetReps,
    })),
    [
      { id: SYS_BENCH_ID, order: 1, sets: 4, reps: 8 },
      { id: SYS_PULLUPS_ID, order: 2, sets: 3, reps: 10 },
      { id: SYS_PLANK_ID, order: 3, sets: 3, reps: 1 },
    ]
  );

  // 2) Vorlage bearbeiten: mittlere Uebung entfernen, Ziel-Saetze & Ziel-Wdh. anpassen, Reihenfolge tauschen
  const updated = await strength.updateStrengthTemplate(created.id, {
    exercises: [
      { exerciseId: SYS_PLANK_ID, order: 1, targetSets: 2, targetReps: 2 },
      { exerciseId: SYS_BENCH_ID, order: 2, targetSets: 5, targetReps: 6 },
    ],
  });
  assert.equal(updated.exercises_json.length, 2);

  // 3) Erneut aus dem Service laden und vollstaendige Persistenz pruefen
  const reloaded = await strength.fetchStrengthTemplateById(created.id);
  assert.ok(reloaded);
  assert.equal(reloaded.name, 'TEST - Push Day');
  assert.deepEqual(
    reloaded.exercises_json.map((e) => ({
      id: e.exerciseId,
      order: e.order,
      sets: e.targetSets,
      reps: e.targetReps,
    })),
    [
      { id: SYS_PLANK_ID, order: 1, sets: 2, reps: 2 },
      { id: SYS_BENCH_ID, order: 2, sets: 5, reps: 6 },
    ]
  );

  const list = await strength.fetchStrengthTemplates();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, created.id);
  assert.equal(list[0].exercises_json.length, 2);
});

// --- Ausfuehrung ---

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
  `\nErgebnis: ${tests.length - failed}/${tests.length} AP-3.2-Strength-Service-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
