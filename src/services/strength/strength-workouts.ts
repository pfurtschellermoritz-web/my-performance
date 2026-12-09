import { supabase } from '@/lib/supabase';
import type { StravaActivityRow } from '@/services/strava';
import {
  assertValidIsoDate,
  assertValidUuid,
  mapSupabaseStrengthError,
  normalizeNumericField,
  requireAuthenticatedUserId,
  StrengthServiceError,
  validateDurationMin,
  validateOptionalIsoTimestamp,
  validateOptionalNotes,
  validateWorkoutTitle,
} from '@/services/strength/strength-errors';
import {
  STRENGTH_WORKOUT_SOURCES,
  type CreateManualWorkoutInput,
  type CreateStravaWorkoutOverrides,
  type StrengthExerciseRow,
  type StrengthSetRow,
  type StrengthWorkoutExerciseGroup,
  type StrengthWorkoutRow,
  type StrengthWorkoutSource,
  type StrengthWorkoutWithSets,
  type UpdateStrengthWorkoutInput,
  type WorkoutFilterOptions,
} from '@/types/strength';

const WORKOUT_SELECT_COLUMNS =
  'id, user_id, source, strava_activity_id, template_id, title, workout_date, started_at, duration_min, notes, created_at, updated_at';

const SET_SELECT_COLUMNS =
  'id, workout_id, user_id, exercise_id, exercise_order, set_number, set_type, reps, weight_kg, rpe, notes, created_at, updated_at';

const EXERCISE_SELECT_COLUMNS =
  'id, user_id, is_system, name, muscle_group, equipment, is_bodyweight, notes, created_at, updated_at';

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

/**
 * Gruppiert Saetze eines Workouts geordnet nach exercise_order und set_number.
 * Fehlende oder geloeschte Uebungen werden sauber markiert (`isMissingExercise: true`),
 * ohne jemals Saetze still zu verlieren.
 */
export function groupWorkoutSetsByExercise(
  sets: readonly StrengthSetRow[],
  exerciseCatalog: ReadonlyMap<string, StrengthExerciseRow> | readonly StrengthExerciseRow[]
): StrengthWorkoutExerciseGroup[] {
  const exerciseMap =
    exerciseCatalog instanceof Map
      ? exerciseCatalog
      : new Map(
          (exerciseCatalog as readonly StrengthExerciseRow[]).map((ex) => [ex.id, ex])
        );

  const sortedSets = [...sets].sort((a, b) => {
    if (a.exercise_order !== b.exercise_order) {
      return a.exercise_order - b.exercise_order;
    }
    if (a.exercise_id !== b.exercise_id) {
      return a.exercise_id.localeCompare(b.exercise_id);
    }
    return a.set_number - b.set_number;
  });

  const groups = new Map<string, StrengthWorkoutExerciseGroup>();

  for (const setRow of sortedSets) {
    const key = `${setRow.exercise_order}:${setRow.exercise_id}`;
    let group = groups.get(key);
    if (!group) {
      const exercise = exerciseMap.get(setRow.exercise_id) ?? null;
      group = {
        exerciseId: setRow.exercise_id,
        exerciseOrder: setRow.exercise_order,
        exercise,
        isMissingExercise: exercise === null,
        sets: [],
      };
      groups.set(key, group);
    }
    group.sets.push(setRow);
  }

  return Array.from(groups.values()).sort((a, b) => a.exerciseOrder - b.exerciseOrder);
}

/**
 * Erstellt ein manuelles Krafttraining (`source = 'manual'`).
 */
export async function createManualWorkout(
  input: CreateManualWorkoutInput
): Promise<StrengthWorkoutRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const title = validateWorkoutTitle(input.title);
    const workoutDate = assertValidIsoDate(input.workoutDate, 'Workout-Datum');
    const startedAt = validateOptionalIsoTimestamp(input.startedAt, 'Startzeit');
    const durationMin = validateDurationMin(input.durationMin);
    const notes = validateOptionalNotes(input.notes, 1000, 'Workout-Notizen');
    const templateId =
      input.templateId !== undefined && input.templateId !== null
        ? assertValidUuid(input.templateId, 'Vorlagen-ID')
        : null;

    const { data, error } = await supabase
      .from('strength_workouts')
      .insert({
        user_id: userId,
        source: 'manual',
        strava_activity_id: null,
        template_id: templateId,
        title,
        workout_date: workoutDate,
        started_at: startedAt,
        duration_min: durationMin,
        notes,
      })
      .select(WORKOUT_SELECT_COLUMNS)
      .single();

    if (error || !data) {
      throw mapSupabaseStrengthError(error, 'Manuelles Workout konnte nicht erstellt werden.');
    }

    return data as StrengthWorkoutRow;
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Manuelles Workout konnte nicht erstellt werden.');
  }
}

/**
 * Erstellt ein verknuepftes Krafttraining aus einer vorhandenen Strava-Aktivitaet (`source = 'strava'`).
 * Bestehende Strava-Aktivitaeten werden niemals veraendert.
 */
export async function createWorkoutFromStravaActivity(
  activity: Pick<
    StravaActivityRow,
    'id' | 'name' | 'activity_date' | 'start_date' | 'moving_time_sec'
  >,
  overrides?: CreateStravaWorkoutOverrides
): Promise<StrengthWorkoutRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const stravaActivityId = assertValidUuid(activity?.id, 'Strava-Aktivitäts-ID');

    const derivedDurationMin =
      typeof activity.moving_time_sec === 'number' &&
      Number.isFinite(activity.moving_time_sec) &&
      activity.moving_time_sec > 0
        ? Math.min(600, Math.max(1, Math.round(activity.moving_time_sec / 60)))
        : null;

    const title = validateWorkoutTitle(overrides?.title ?? activity.name ?? 'Krafttraining');
    const workoutDate = assertValidIsoDate(
      overrides?.workoutDate ?? activity.activity_date,
      'Workout-Datum'
    );
    const startedAt = validateOptionalIsoTimestamp(
      overrides?.startedAt !== undefined ? overrides.startedAt : activity.start_date,
      'Startzeit'
    );
    const durationMin = validateDurationMin(
      overrides?.durationMin !== undefined ? overrides.durationMin : derivedDurationMin
    );
    const notes = validateOptionalNotes(overrides?.notes, 1000, 'Workout-Notizen');
    const templateId =
      overrides?.templateId !== undefined && overrides.templateId !== null
        ? assertValidUuid(overrides.templateId, 'Vorlagen-ID')
        : null;

    const { data, error } = await supabase
      .from('strength_workouts')
      .insert({
        user_id: userId,
        source: 'strava',
        strava_activity_id: stravaActivityId,
        template_id: templateId,
        title,
        workout_date: workoutDate,
        started_at: startedAt,
        duration_min: durationMin,
        notes,
      })
      .select(WORKOUT_SELECT_COLUMNS)
      .single();

    if (error || !data) {
      throw mapSupabaseStrengthError(
        error,
        'Strava-Krafttraining konnte nicht angelegt werden.'
      );
    }

    return data as StrengthWorkoutRow;
  } catch (err) {
    throw mapSupabaseStrengthError(
      err,
      'Strava-Krafttraining konnte nicht angelegt werden.'
    );
  }
}

/**
 * Laedt ein einzelnes Krafttraining des angemeldeten Benutzers anhand der UUID.
 */
export async function fetchStrengthWorkoutById(
  workoutId: string
): Promise<StrengthWorkoutRow | null> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanId = assertValidUuid(workoutId, 'Workout-ID');

    const { data, error } = await supabase
      .from('strength_workouts')
      .select(WORKOUT_SELECT_COLUMNS)
      .eq('id', cleanId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      throw mapSupabaseStrengthError(error, 'Workout konnte nicht geladen werden.');
    }

    return (data as StrengthWorkoutRow | null) ?? null;
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Workout konnte nicht geladen werden.');
  }
}

/**
 * Laedt das mit einer bestimmten Strava-Aktivitaet verknuepfte Krafttraining (falls vorhanden).
 */
export async function fetchStrengthWorkoutByStravaActivityId(
  stravaActivityId: string
): Promise<StrengthWorkoutRow | null> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanId = assertValidUuid(stravaActivityId, 'Strava-Aktivitäts-ID');

    const { data, error } = await supabase
      .from('strength_workouts')
      .select(WORKOUT_SELECT_COLUMNS)
      .eq('user_id', userId)
      .eq('strava_activity_id', cleanId)
      .maybeSingle();

    if (error) {
      throw mapSupabaseStrengthError(
        error,
        'Verknüpftes Krafttraining konnte nicht geladen werden.'
      );
    }

    return (data as StrengthWorkoutRow | null) ?? null;
  } catch (err) {
    throw mapSupabaseStrengthError(
      err,
      'Verknüpftes Krafttraining konnte nicht geladen werden.'
    );
  }
}

/**
 * Laedt Krafttrainings chronologisch absteigend mit optionalem Zeitraum- und Quellenfilter.
 */
export async function fetchStrengthWorkouts(
  filter?: WorkoutFilterOptions
): Promise<StrengthWorkoutRow[]> {
  try {
    const userId = await requireAuthenticatedUserId();
    const limit = Math.max(1, Math.min(500, Math.round(filter?.limit ?? 200)));

    let query = supabase
      .from('strength_workouts')
      .select(WORKOUT_SELECT_COLUMNS)
      .eq('user_id', userId)
      .order('workout_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(limit);

    if (filter?.fromDate) {
      query = query.gte('workout_date', assertValidIsoDate(filter.fromDate, 'Startdatum'));
    }
    if (filter?.toDate) {
      query = query.lte('workout_date', assertValidIsoDate(filter.toDate, 'Enddatum'));
    }
    if (filter?.source && filter.source !== 'all') {
      if (!(STRENGTH_WORKOUT_SOURCES as readonly string[]).includes(filter.source)) {
        throw new StrengthServiceError('VALIDATION_ERROR', 'Ungültige Workout-Quelle.');
      }
      query = query.eq('source', filter.source as StrengthWorkoutSource);
    }

    const { data, error } = await query;
    if (error) {
      throw mapSupabaseStrengthError(error, 'Krafttrainings konnten nicht geladen werden.');
    }

    return (data ?? []) as StrengthWorkoutRow[];
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Krafttrainings konnten nicht geladen werden.');
  }
}

/**
 * Laedt ein einzelnes Workout inklusive aller zugehoerigen Saetze und Uebungs-Metadaten.
 */
export async function fetchStrengthWorkoutWithSets(
  workoutId: string
): Promise<StrengthWorkoutWithSets | null> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanId = assertValidUuid(workoutId, 'Workout-ID');

    const workout = await fetchStrengthWorkoutById(cleanId);
    if (!workout) {
      return null;
    }

    const { data: rawSets, error: setsError } = await supabase
      .from('strength_sets')
      .select(SET_SELECT_COLUMNS)
      .eq('workout_id', cleanId)
      .eq('user_id', userId)
      .order('exercise_order', { ascending: true })
      .order('set_number', { ascending: true });

    if (setsError) {
      throw mapSupabaseStrengthError(setsError, 'Trainingssätze konnten nicht geladen werden.');
    }

    const sets = (rawSets ?? []).map((row) => normalizeSetRow(row as Record<string, unknown>));
    const exerciseIds = Array.from(new Set(sets.map((s) => s.exercise_id)));

    const exerciseMap = new Map<string, StrengthExerciseRow>();
    if (exerciseIds.length > 0) {
      const { data: exerciseRows, error: exError } = await supabase
        .from('strength_exercises')
        .select(EXERCISE_SELECT_COLUMNS)
        .in('id', exerciseIds);

      if (exError) {
        throw mapSupabaseStrengthError(
          exError,
          'Übungsdetails zum Workout konnten nicht geladen werden.'
        );
      }

      for (const row of (exerciseRows ?? []) as StrengthExerciseRow[]) {
        exerciseMap.set(row.id, row);
      }
    }

    return {
      workout,
      sets,
      exercises: groupWorkoutSetsByExercise(sets, exerciseMap),
    };
  } catch (err) {
    throw mapSupabaseStrengthError(
      err,
      'Workout mit Trainingssätzen konnte nicht geladen werden.'
    );
  }
}

/**
 * Bearbeitet Metadaten (Titel, Datum, Startzeit, Dauer, Notizen) eines eigenen Workouts.
 * `source` und `strava_activity_id` werden hier bewusst nicht veraendert (siehe strength-linking.ts).
 */
export async function updateStrengthWorkout(
  workoutId: string,
  input: UpdateStrengthWorkoutInput
): Promise<StrengthWorkoutRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanId = assertValidUuid(workoutId, 'Workout-ID');

    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) {
      patch.title = validateWorkoutTitle(input.title);
    }
    if (input.workoutDate !== undefined) {
      patch.workout_date = assertValidIsoDate(input.workoutDate, 'Workout-Datum');
    }
    if (input.startedAt !== undefined) {
      patch.started_at = validateOptionalIsoTimestamp(input.startedAt, 'Startzeit');
    }
    if (input.durationMin !== undefined) {
      patch.duration_min = validateDurationMin(input.durationMin);
    }
    if (input.notes !== undefined) {
      patch.notes = validateOptionalNotes(input.notes, 1000, 'Workout-Notizen');
    }

    if (Object.keys(patch).length === 0) {
      const existing = await fetchStrengthWorkoutById(cleanId);
      if (!existing) {
        throw new StrengthServiceError('NOT_FOUND', 'Das Workout wurde nicht gefunden.');
      }
      return existing;
    }

    const { data, error } = await supabase
      .from('strength_workouts')
      .update(patch)
      .eq('id', cleanId)
      .eq('user_id', userId)
      .select(WORKOUT_SELECT_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapSupabaseStrengthError(error, 'Workout konnte nicht aktualisiert werden.');
    }
    if (!data) {
      throw new StrengthServiceError('NOT_FOUND', 'Das Workout wurde nicht gefunden.');
    }

    return data as StrengthWorkoutRow;
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Workout konnte nicht aktualisiert werden.');
  }
}

/**
 * Loescht ein eigenes Krafttraining (zugehoerige Saetze werden per ON DELETE CASCADE entfernt;
 * eine eventuell verknuepfte Strava-Aktivitaet bleibt vollstaendig unveraendert).
 */
export async function deleteStrengthWorkout(workoutId: string): Promise<void> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanId = assertValidUuid(workoutId, 'Workout-ID');

    const { error } = await supabase
      .from('strength_workouts')
      .delete()
      .eq('id', cleanId)
      .eq('user_id', userId);

    if (error) {
      throw mapSupabaseStrengthError(error, 'Workout konnte nicht gelöscht werden.');
    }
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Workout konnte nicht gelöscht werden.');
  }
}
