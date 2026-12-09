import { supabase } from '@/lib/supabase';
import {
  assertValidUuid,
  mapSupabaseStrengthError,
  normalizeNumericField,
  requireAuthenticatedUserId,
  StrengthServiceError,
  validateOptionalNotes,
  validatePositiveOrder,
  validateReps,
  validateRpe,
  validateSetType,
  validateWeightKg,
} from '@/services/strength/strength-errors';
import type {
  AddSetToWorkoutInput,
  StrengthSetInput,
  StrengthSetRow,
  UpdateStrengthSetInput,
} from '@/types/strength';

const SET_SELECT_COLUMNS =
  'id, workout_id, user_id, exercise_id, exercise_order, set_number, set_type, reps, weight_kg, rpe, notes, created_at, updated_at';

function normalizeSetRow(raw: Record<string, unknown>): StrengthSetRow {
  return {
    id: String(raw.id),
    workout_id: String(raw.workout_id),
    user_id: String(raw.user_id),
    exercise_id: String(raw.exercise_id),
    exercise_order: Number(raw.exercise_order),
    set_number: Number(raw.set_number),
    set_type: raw.set_type as StrengthSetRow['set_type'],
    reps: Number(raw.reps),
    weight_kg: normalizeNumericField(raw.weight_kg),
    rpe: normalizeNumericField(raw.rpe),
    notes: typeof raw.notes === 'string' ? raw.notes : null,
    created_at: String(raw.created_at),
    updated_at: String(raw.updated_at),
  };
}

function validateSingleSetInput(input: StrengthSetInput) {
  return {
    reps: validateReps(input.reps),
    weight_kg: validateWeightKg(input.weightKg),
    set_type: validateSetType(input.setType),
    rpe: validateRpe(input.rpe),
    notes: validateOptionalNotes(input.notes, 300, 'Satznotiz'),
  };
}

/**
 * Laedt alle Saetze eines Workouts sortiert nach exercise_order und set_number.
 */
export async function fetchSetsForWorkout(workoutId: string): Promise<StrengthSetRow[]> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanWorkoutId = assertValidUuid(workoutId, 'Workout-ID');

    const { data, error } = await supabase
      .from('strength_sets')
      .select(SET_SELECT_COLUMNS)
      .eq('workout_id', cleanWorkoutId)
      .eq('user_id', userId)
      .order('exercise_order', { ascending: true })
      .order('set_number', { ascending: true });

    if (error) {
      throw mapSupabaseStrengthError(error, 'Trainingssätze konnten nicht geladen werden.');
    }

    return (data ?? []).map((row) => normalizeSetRow(row as Record<string, unknown>));
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Trainingssätze konnten nicht geladen werden.');
  }
}

/**
 * Laedt alle Saetze fuer mehrere eigene Workouts in einer einzigen RLS-Abfrage
 * (vermeidet N+1-Queries fuer Krafttrainings-Statistiken).
 */
export async function fetchSetsForWorkouts(
  workoutIds: readonly string[]
): Promise<StrengthSetRow[]> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanIds = Array.from(
      new Set(
        workoutIds
          .map((id) => (typeof id === 'string' ? id.trim() : ''))
          .filter((id) => id.length > 0)
      )
    ).map((id) => assertValidUuid(id, 'Workout-ID'));

    if (cleanIds.length === 0) {
      return [];
    }

    const { data, error } = await supabase
      .from('strength_sets')
      .select(SET_SELECT_COLUMNS)
      .eq('user_id', userId)
      .in('workout_id', cleanIds)
      .order('exercise_order', { ascending: true })
      .order('set_number', { ascending: true });

    if (error) {
      throw mapSupabaseStrengthError(error, 'Trainingssätze konnten nicht geladen werden.');
    }

    return (data ?? []).map((row) => normalizeSetRow(row as Record<string, unknown>));
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Trainingssätze konnten nicht geladen werden.');
  }
}

/**
 * Fuegt einem Workout einen einzelnen Satz hinzu.
 * Wenn exerciseOrder oder setNumber nicht angegeben werden, werden die naechste
 * eindeutige Satznummer bzw. Uebungsreihenfolge automatisch berechnet.
 * `weightKg = null` / `undefined` bleibt `null` (kein kuenstliches 0 kg).
 */
export async function addSetToWorkout(input: AddSetToWorkoutInput): Promise<StrengthSetRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const workoutId = assertValidUuid(input.workoutId, 'Workout-ID');
    const exerciseId = assertValidUuid(input.exerciseId, 'Übungs-ID');
    const validated = validateSingleSetInput(input);

    let exerciseOrder =
      input.exerciseOrder !== undefined
        ? validatePositiveOrder(input.exerciseOrder, 'Übungsreihenfolge', 200)
        : undefined;
    let setNumber =
      input.setNumber !== undefined
        ? validatePositiveOrder(input.setNumber, 'Satznummer', 100)
        : undefined;

    if (exerciseOrder === undefined || setNumber === undefined) {
      const existingSets = await fetchSetsForWorkout(workoutId);
      const sameExerciseSets = existingSets.filter((s) => s.exercise_id === exerciseId);

      if (exerciseOrder === undefined) {
        if (sameExerciseSets.length > 0) {
          exerciseOrder = sameExerciseSets[0].exercise_order;
        } else {
          const maxOrder = existingSets.reduce(
            (max, s) => (s.exercise_order > max ? s.exercise_order : max),
            0
          );
          exerciseOrder = validatePositiveOrder(maxOrder + 1, 'Übungsreihenfolge', 200);
        }
      }

      if (setNumber === undefined) {
        const maxSetNum = sameExerciseSets.reduce(
          (max, s) => (s.set_number > max ? s.set_number : max),
          0
        );
        setNumber = validatePositiveOrder(maxSetNum + 1, 'Satznummer', 100);
      }
    }

    const { data, error } = await supabase
      .from('strength_sets')
      .insert({
        workout_id: workoutId,
        user_id: userId,
        exercise_id: exerciseId,
        exercise_order: exerciseOrder,
        set_number: setNumber,
        set_type: validated.set_type,
        reps: validated.reps,
        weight_kg: validated.weight_kg,
        rpe: validated.rpe,
        notes: validated.notes,
      })
      .select(SET_SELECT_COLUMNS)
      .single();

    if (error || !data) {
      throw mapSupabaseStrengthError(error, 'Satz konnte nicht gespeichert werden.');
    }

    return normalizeSetRow(data as Record<string, unknown>);
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Satz konnte nicht gespeichert werden.');
  }
}

/**
 * Fuegt eine Uebung mit einem oder mehreren Saetzen zu einem Workout hinzu.
 * Alle Saetze werden vorab vollstaendig validiert, sodass keine halben Daten entstehen.
 */
export async function addExerciseToWorkout(input: {
  workoutId: string;
  exerciseId: string;
  sets: StrengthSetInput[];
  exerciseOrder?: number;
}): Promise<StrengthSetRow[]> {
  try {
    const userId = await requireAuthenticatedUserId();
    const workoutId = assertValidUuid(input.workoutId, 'Workout-ID');
    const exerciseId = assertValidUuid(input.exerciseId, 'Übungs-ID');

    if (!Array.isArray(input.sets) || input.sets.length === 0) {
      throw new StrengthServiceError(
        'VALIDATION_ERROR',
        'Bitte gib mindestens einen Satz für die Übung ein.'
      );
    }

    const validatedSets = input.sets.map((s) => validateSingleSetInput(s));
    const existingSets = await fetchSetsForWorkout(workoutId);
    const sameExerciseSets = existingSets.filter((s) => s.exercise_id === exerciseId);

    const exerciseOrder =
      input.exerciseOrder !== undefined
        ? validatePositiveOrder(input.exerciseOrder, 'Übungsreihenfolge', 200)
        : sameExerciseSets.length > 0
          ? sameExerciseSets[0].exercise_order
          : validatePositiveOrder(
              existingSets.reduce((max, s) => Math.max(max, s.exercise_order), 0) + 1,
              'Übungsreihenfolge',
              200
            );

    const startingSetNumber =
      sameExerciseSets.reduce((max, s) => Math.max(max, s.set_number), 0) + 1;

    const rowsToInsert = validatedSets.map((s, idx) => ({
      workout_id: workoutId,
      user_id: userId,
      exercise_id: exerciseId,
      exercise_order: exerciseOrder,
      set_number: validatePositiveOrder(startingSetNumber + idx, 'Satznummer', 100),
      set_type: s.set_type,
      reps: s.reps,
      weight_kg: s.weight_kg,
      rpe: s.rpe,
      notes: s.notes,
    }));

    const { data, error } = await supabase
      .from('strength_sets')
      .insert(rowsToInsert)
      .select(SET_SELECT_COLUMNS);

    if (error) {
      throw mapSupabaseStrengthError(error, 'Übung konnte nicht zum Workout hinzugefügt werden.');
    }

    return (data ?? [])
      .map((row) => normalizeSetRow(row as Record<string, unknown>))
      .sort((a, b) => a.set_number - b.set_number);
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Übung konnte nicht zum Workout hinzugefügt werden.');
  }
}

/**
 * Speichert alle Saetze einer Uebung innerhalb eines Workouts mit eindeutigen,
 * fortlaufenden Satznummern (1..N).
 * Verwendet Upsert vor dem Entfernen ueberzaehliger Saetze, sodass bei einem
 * Netzwerk- oder Validierungsfehler niemals bestehende Saetze still verloren gehen.
 */
export async function saveSetsForExerciseInWorkout(input: {
  workoutId: string;
  exerciseId: string;
  exerciseOrder: number;
  sets: StrengthSetInput[];
}): Promise<StrengthSetRow[]> {
  try {
    const userId = await requireAuthenticatedUserId();
    const workoutId = assertValidUuid(input.workoutId, 'Workout-ID');
    const exerciseId = assertValidUuid(input.exerciseId, 'Übungs-ID');
    const exerciseOrder = validatePositiveOrder(
      input.exerciseOrder,
      'Übungsreihenfolge',
      200
    );

    if (!Array.isArray(input.sets)) {
      throw new StrengthServiceError('VALIDATION_ERROR', 'Ungültige Satzliste.');
    }

    if (input.sets.length === 0) {
      await removeExerciseFromWorkout(workoutId, exerciseId);
      return [];
    }

    const validatedSets = input.sets.map((s) => validateSingleSetInput(s));

    const payload = validatedSets.map((s, idx) => ({
      workout_id: workoutId,
      user_id: userId,
      exercise_id: exerciseId,
      exercise_order: exerciseOrder,
      set_number: validatePositiveOrder(idx + 1, 'Satznummer', 100),
      set_type: s.set_type,
      reps: s.reps,
      weight_kg: s.weight_kg,
      rpe: s.rpe,
      notes: s.notes,
    }));

    const { data, error } = await supabase
      .from('strength_sets')
      .upsert(payload, { onConflict: 'workout_id,exercise_id,set_number' })
      .select(SET_SELECT_COLUMNS);

    if (error) {
      throw mapSupabaseStrengthError(error, 'Sätze konnten nicht gespeichert werden.');
    }

    // Ueberzaehlige alte Saetze (set_number > N) erst NACH erfolgreichem Upsert entfernen
    const { error: cleanupError } = await supabase
      .from('strength_sets')
      .delete()
      .eq('workout_id', workoutId)
      .eq('user_id', userId)
      .eq('exercise_id', exerciseId)
      .gt('set_number', payload.length);

    if (cleanupError) {
      throw mapSupabaseStrengthError(
        cleanupError,
        'Überzählige Sätze konnten nicht bereinigt werden.'
      );
    }

    return (data ?? [])
      .map((row) => normalizeSetRow(row as Record<string, unknown>))
      .sort((a, b) => a.set_number - b.set_number);
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Sätze konnten nicht gespeichert werden.');
  }
}

/**
 * Bearbeitet einen einzelnen Satz. `weightKg: null` entfernt das Gewicht bewusst.
 */
export async function updateStrengthSet(
  setId: string,
  input: UpdateStrengthSetInput
): Promise<StrengthSetRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanSetId = assertValidUuid(setId, 'Satz-ID');

    const patch: Record<string, unknown> = {};
    if (input.reps !== undefined) {
      patch.reps = validateReps(input.reps);
    }
    if (input.weightKg !== undefined) {
      patch.weight_kg = validateWeightKg(input.weightKg);
    }
    if (input.setType !== undefined) {
      patch.set_type = validateSetType(input.setType);
    }
    if (input.rpe !== undefined) {
      patch.rpe = validateRpe(input.rpe);
    }
    if (input.notes !== undefined) {
      patch.notes = validateOptionalNotes(input.notes, 300, 'Satznotiz');
    }
    if (input.exerciseOrder !== undefined) {
      patch.exercise_order = validatePositiveOrder(
        input.exerciseOrder,
        'Übungsreihenfolge',
        200
      );
    }

    if (Object.keys(patch).length === 0) {
      const { data: existing, error: fetchErr } = await supabase
        .from('strength_sets')
        .select(SET_SELECT_COLUMNS)
        .eq('id', cleanSetId)
        .eq('user_id', userId)
        .maybeSingle();
      if (fetchErr) {
        throw mapSupabaseStrengthError(fetchErr, 'Satz konnte nicht geladen werden.');
      }
      if (!existing) {
        throw new StrengthServiceError('NOT_FOUND', 'Der Satz wurde nicht gefunden.');
      }
      return normalizeSetRow(existing as Record<string, unknown>);
    }

    const { data, error } = await supabase
      .from('strength_sets')
      .update(patch)
      .eq('id', cleanSetId)
      .eq('user_id', userId)
      .select(SET_SELECT_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapSupabaseStrengthError(error, 'Satz konnte nicht aktualisiert werden.');
    }
    if (!data) {
      throw new StrengthServiceError('NOT_FOUND', 'Der Satz wurde nicht gefunden.');
    }

    return normalizeSetRow(data as Record<string, unknown>);
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Satz konnte nicht aktualisiert werden.');
  }
}

/**
 * Loescht einen einzelnen Satz und verdichtet auf Wunsch die verbleibenden Satznummern
 * derselben Uebung im Workout lueckenlos (1..N).
 */
export async function deleteStrengthSet(
  setId: string,
  options?: { compactSetNumbers?: boolean }
): Promise<void> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanSetId = assertValidUuid(setId, 'Satz-ID');
    const compact = options?.compactSetNumbers ?? true;

    const { data: target, error: lookupError } = await supabase
      .from('strength_sets')
      .select('id, workout_id, exercise_id, set_number')
      .eq('id', cleanSetId)
      .eq('user_id', userId)
      .maybeSingle();

    if (lookupError) {
      throw mapSupabaseStrengthError(lookupError, 'Satz konnte nicht geprüft werden.');
    }
    if (!target) {
      throw new StrengthServiceError('NOT_FOUND', 'Der Satz wurde nicht gefunden.');
    }

    const { error: deleteError } = await supabase
      .from('strength_sets')
      .delete()
      .eq('id', cleanSetId)
      .eq('user_id', userId);

    if (deleteError) {
      throw mapSupabaseStrengthError(deleteError, 'Satz konnte nicht gelöscht werden.');
    }

    if (compact) {
      const { data: remaining, error: remErr } = await supabase
        .from('strength_sets')
        .select('id, set_number')
        .eq('workout_id', target.workout_id)
        .eq('user_id', userId)
        .eq('exercise_id', target.exercise_id)
        .gt('set_number', target.set_number)
        .order('set_number', { ascending: true });

      if (remErr) {
        throw mapSupabaseStrengthError(
          remErr,
          'Verbleibende Satznummern konnten nicht aktualisiert werden.'
        );
      }

      for (const row of remaining ?? []) {
        const { error: renumErr } = await supabase
          .from('strength_sets')
          .update({ set_number: Number(row.set_number) - 1 })
          .eq('id', row.id)
          .eq('user_id', userId);
        if (renumErr) {
          throw mapSupabaseStrengthError(
            renumErr,
            'Satznummerierung konnte nicht aktualisiert werden.'
          );
        }
      }
    }
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Satz konnte nicht gelöscht werden.');
  }
}

/**
 * Entfernt alle Saetze einer Uebung aus einem Workout und normalisiert die
 * Reihenfolge der verbleibenden Uebungen lueckenlos (1..M).
 */
export async function removeExerciseFromWorkout(
  workoutId: string,
  exerciseId: string
): Promise<void> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanWorkoutId = assertValidUuid(workoutId, 'Workout-ID');
    const cleanExerciseId = assertValidUuid(exerciseId, 'Übungs-ID');

    const { error: deleteError } = await supabase
      .from('strength_sets')
      .delete()
      .eq('workout_id', cleanWorkoutId)
      .eq('user_id', userId)
      .eq('exercise_id', cleanExerciseId);

    if (deleteError) {
      throw mapSupabaseStrengthError(
        deleteError,
        'Übung konnte nicht aus dem Workout entfernt werden.'
      );
    }

    const remainingSets = await fetchSetsForWorkout(cleanWorkoutId);
    const orderedUniqueExerciseIds: string[] = [];
    for (const setRow of remainingSets) {
      if (!orderedUniqueExerciseIds.includes(setRow.exercise_id)) {
        orderedUniqueExerciseIds.push(setRow.exercise_id);
      }
    }

    if (orderedUniqueExerciseIds.length > 0) {
      await reorderWorkoutExercises(cleanWorkoutId, orderedUniqueExerciseIds);
    }
  } catch (err) {
    throw mapSupabaseStrengthError(
      err,
      'Übung konnte nicht aus dem Workout entfernt werden.'
    );
  }
}

/**
 * Aktualisiert die Reihenfolge (exercise_order = 1..M) der Uebungen in einem Workout.
 */
export async function reorderWorkoutExercises(
  workoutId: string,
  orderedExerciseIds: readonly string[]
): Promise<void> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanWorkoutId = assertValidUuid(workoutId, 'Workout-ID');

    const seen = new Set<string>();
    const cleanIds: string[] = [];
    for (const rawId of orderedExerciseIds) {
      const cleanId = assertValidUuid(rawId, 'Übungs-ID');
      if (seen.has(cleanId)) {
        throw new StrengthServiceError(
          'VALIDATION_ERROR',
          'Die Übungsreihenfolge enthält doppelte Übungs-IDs.'
        );
      }
      seen.add(cleanId);
      cleanIds.push(cleanId);
    }

    for (let i = 0; i < cleanIds.length; i += 1) {
      const nextOrder = validatePositiveOrder(i + 1, 'Übungsreihenfolge', 200);
      const { error } = await supabase
        .from('strength_sets')
        .update({ exercise_order: nextOrder })
        .eq('workout_id', cleanWorkoutId)
        .eq('user_id', userId)
        .eq('exercise_id', cleanIds[i]);

      if (error) {
        throw mapSupabaseStrengthError(
          error,
          'Übungsreihenfolge konnte nicht gespeichert werden.'
        );
      }
    }
  } catch (err) {
    throw mapSupabaseStrengthError(
      err,
      'Übungsreihenfolge konnte nicht gespeichert werden.'
    );
  }
}
