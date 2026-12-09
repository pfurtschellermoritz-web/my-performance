import { supabase } from '@/lib/supabase';
import {
  assertValidUuid,
  mapSupabaseStrengthError,
  requireAuthenticatedUserId,
  StrengthServiceError,
  validateEquipment,
  validateExerciseName,
  validateMuscleGroup,
  validateOptionalNotes,
} from '@/services/strength/strength-errors';
import type {
  CreateCustomExerciseInput,
  ExerciseFilterOptions,
  StrengthExerciseRow,
  UpdateCustomExerciseInput,
} from '@/types/strength';

const EXERCISE_SELECT_COLUMNS =
  'id, user_id, is_system, name, muscle_group, equipment, is_bodyweight, notes, created_at, updated_at';

/**
 * Reine Hilfsfunktion zum lokalen Filtern und Sortieren der Uebungsbibliothek.
 */
export function filterExercises(
  exercises: readonly StrengthExerciseRow[],
  filter?: ExerciseFilterOptions
): StrengthExerciseRow[] {
  const muscleGroup = filter?.muscleGroup ?? 'all';
  const equipment = filter?.equipment ?? 'all';
  const scope = filter?.scope ?? 'all';
  const query = filter?.searchQuery?.trim().toLowerCase() ?? '';

  return exercises
    .filter((exercise) => {
      if (scope === 'system' && !exercise.is_system) return false;
      if (scope === 'custom' && exercise.is_system) return false;
      if (muscleGroup !== 'all' && exercise.muscle_group !== muscleGroup) return false;
      if (equipment !== 'all' && exercise.equipment !== equipment) return false;
      if (query.length > 0) {
        const hayName = exercise.name.toLowerCase();
        const hayNotes = (exercise.notes ?? '').toLowerCase();
        if (!hayName.includes(query) && !hayNotes.includes(query)) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }));
}

/**
 * Fuehrt Systemuebungen und eigene Uebungen deterministisch und duplikatfrei zusammen.
 */
export function mergeExerciseLists(
  systemExercises: readonly StrengthExerciseRow[],
  userExercises: readonly StrengthExerciseRow[],
  filter?: ExerciseFilterOptions
): StrengthExerciseRow[] {
  const byId = new Map<string, StrengthExerciseRow>();
  for (const ex of systemExercises) {
    byId.set(ex.id, ex);
  }
  for (const ex of userExercises) {
    byId.set(ex.id, ex);
  }
  return filterExercises(Array.from(byId.values()), filter);
}

/**
 * Laedt alle kuratierten Systemuebungen (is_system = true, fuer alle angemeldeten Benutzer lesbar).
 */
export async function fetchSystemExercises(
  filter?: Omit<ExerciseFilterOptions, 'scope'>
): Promise<StrengthExerciseRow[]> {
  try {
    await requireAuthenticatedUserId();

    let query = supabase
      .from('strength_exercises')
      .select(EXERCISE_SELECT_COLUMNS)
      .eq('is_system', true)
      .order('name', { ascending: true });

    if (filter?.muscleGroup && filter.muscleGroup !== 'all') {
      query = query.eq('muscle_group', validateMuscleGroup(filter.muscleGroup));
    }
    if (filter?.equipment && filter.equipment !== 'all') {
      query = query.eq('equipment', validateEquipment(filter.equipment));
    }

    const { data, error } = await query;
    if (error) {
      throw mapSupabaseStrengthError(error, 'Systemübungen konnten nicht geladen werden.');
    }

    return filterExercises((data ?? []) as StrengthExerciseRow[], {
      ...filter,
      scope: 'system',
    });
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Systemübungen konnten nicht geladen werden.');
  }
}

/**
 * Laedt alle eigenen benutzerdefinierten Uebungen des angemeldeten Benutzers.
 */
export async function fetchUserExercises(
  filter?: Omit<ExerciseFilterOptions, 'scope'>
): Promise<StrengthExerciseRow[]> {
  try {
    const userId = await requireAuthenticatedUserId();

    let query = supabase
      .from('strength_exercises')
      .select(EXERCISE_SELECT_COLUMNS)
      .eq('is_system', false)
      .eq('user_id', userId)
      .order('name', { ascending: true });

    if (filter?.muscleGroup && filter.muscleGroup !== 'all') {
      query = query.eq('muscle_group', validateMuscleGroup(filter.muscleGroup));
    }
    if (filter?.equipment && filter.equipment !== 'all') {
      query = query.eq('equipment', validateEquipment(filter.equipment));
    }

    const { data, error } = await query;
    if (error) {
      throw mapSupabaseStrengthError(error, 'Eigene Übungen konnten nicht geladen werden.');
    }

    return filterExercises((data ?? []) as StrengthExerciseRow[], {
      ...filter,
      scope: 'custom',
    });
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Eigene Übungen konnten nicht geladen werden.');
  }
}

/**
 * Laedt Systemuebungen und eigene Uebungen gemeinsam per RLS.
 */
export async function fetchAllExercises(
  filter?: ExerciseFilterOptions
): Promise<StrengthExerciseRow[]> {
  try {
    await requireAuthenticatedUserId();

    let query = supabase
      .from('strength_exercises')
      .select(EXERCISE_SELECT_COLUMNS)
      .order('name', { ascending: true });

    if (filter?.scope === 'system') {
      query = query.eq('is_system', true);
    } else if (filter?.scope === 'custom') {
      query = query.eq('is_system', false);
    }

    if (filter?.muscleGroup && filter.muscleGroup !== 'all') {
      query = query.eq('muscle_group', validateMuscleGroup(filter.muscleGroup));
    }
    if (filter?.equipment && filter.equipment !== 'all') {
      query = query.eq('equipment', validateEquipment(filter.equipment));
    }

    const { data, error } = await query;
    if (error) {
      throw mapSupabaseStrengthError(error, 'Übungsbibliothek konnte nicht geladen werden.');
    }

    return filterExercises((data ?? []) as StrengthExerciseRow[], filter);
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Übungsbibliothek konnte nicht geladen werden.');
  }
}

/**
 * Erstellt eine neue benutzerdefinierte Uebung (immer is_system = false, user_id = auth.uid()).
 * Doppelte Namen innerhalb der eigenen Uebungen werden sauber abgefangen.
 */
export async function createCustomExercise(
  input: CreateCustomExerciseInput
): Promise<StrengthExerciseRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const name = validateExerciseName(input.name);
    const muscleGroup = validateMuscleGroup(input.muscleGroup);
    const equipment = validateEquipment(input.equipment);
    const isBodyweight =
      input.isBodyweight !== undefined ? Boolean(input.isBodyweight) : equipment === 'bodyweight';
    const notes = validateOptionalNotes(input.notes, 500, 'Übungsnotizen');

    const { data, error } = await supabase
      .from('strength_exercises')
      .insert({
        user_id: userId,
        is_system: false,
        name,
        muscle_group: muscleGroup,
        equipment,
        is_bodyweight: isBodyweight,
        notes,
      })
      .select(EXERCISE_SELECT_COLUMNS)
      .single();

    if (error || !data) {
      throw mapSupabaseStrengthError(error, 'Eigene Übung konnte nicht erstellt werden.');
    }

    return data as StrengthExerciseRow;
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Eigene Übung konnte nicht erstellt werden.');
  }
}

/**
 * Bearbeitet eine eigene Uebung. Systemuebungen werden sowohl clientseitig als auch
 * durch Datenbank-RLS strikt geschuetzt.
 */
export async function updateCustomExercise(
  exerciseId: string,
  input: UpdateCustomExerciseInput
): Promise<StrengthExerciseRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanId = assertValidUuid(exerciseId, 'Übungs-ID');

    const { data: existing, error: lookupError } = await supabase
      .from('strength_exercises')
      .select(EXERCISE_SELECT_COLUMNS)
      .eq('id', cleanId)
      .maybeSingle();

    if (lookupError) {
      throw mapSupabaseStrengthError(lookupError, 'Übung konnte nicht geprüft werden.');
    }
    if (!existing) {
      throw new StrengthServiceError('NOT_FOUND', 'Die ausgewählte Übung wurde nicht gefunden.');
    }
    if ((existing as StrengthExerciseRow).is_system) {
      throw new StrengthServiceError(
        'SYSTEM_EXERCISE_IMMUTABLE',
        'Systemübungen sind geschützt und können nicht bearbeitet werden.'
      );
    }
    if ((existing as StrengthExerciseRow).user_id !== userId) {
      throw new StrengthServiceError(
        'FORBIDDEN',
        'Du kannst nur deine eigenen Übungen bearbeiten.'
      );
    }

    const patch: Record<string, unknown> = {};
    if (input.name !== undefined) {
      patch.name = validateExerciseName(input.name);
    }
    if (input.muscleGroup !== undefined) {
      patch.muscle_group = validateMuscleGroup(input.muscleGroup);
    }
    if (input.equipment !== undefined) {
      patch.equipment = validateEquipment(input.equipment);
    }
    if (input.isBodyweight !== undefined) {
      patch.is_bodyweight = Boolean(input.isBodyweight);
    }
    if (input.notes !== undefined) {
      patch.notes = validateOptionalNotes(input.notes, 500, 'Übungsnotizen');
    }

    if (Object.keys(patch).length === 0) {
      return existing as StrengthExerciseRow;
    }

    const { data, error } = await supabase
      .from('strength_exercises')
      .update(patch)
      .eq('id', cleanId)
      .eq('user_id', userId)
      .eq('is_system', false)
      .select(EXERCISE_SELECT_COLUMNS)
      .single();

    if (error || !data) {
      throw mapSupabaseStrengthError(error, 'Übung konnte nicht aktualisiert werden.');
    }

    return data as StrengthExerciseRow;
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Übung konnte nicht aktualisiert werden.');
  }
}

/**
 * Loescht eine eigene Uebung, sofern sie nicht in Vorlagen oder Saetzen verwendet wird.
 * Systemuebungen koennen niemals geloescht werden.
 */
export async function deleteCustomExercise(exerciseId: string): Promise<void> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanId = assertValidUuid(exerciseId, 'Übungs-ID');

    const { data: existing, error: lookupError } = await supabase
      .from('strength_exercises')
      .select('id, user_id, is_system')
      .eq('id', cleanId)
      .maybeSingle();

    if (lookupError) {
      throw mapSupabaseStrengthError(lookupError, 'Übung konnte nicht geprüft werden.');
    }
    if (!existing) {
      throw new StrengthServiceError('NOT_FOUND', 'Die ausgewählte Übung wurde nicht gefunden.');
    }
    if (existing.is_system) {
      throw new StrengthServiceError(
        'SYSTEM_EXERCISE_IMMUTABLE',
        'Systemübungen sind geschützt und können nicht gelöscht werden.'
      );
    }
    if (existing.user_id !== userId) {
      throw new StrengthServiceError(
        'FORBIDDEN',
        'Du kannst nur deine eigenen Übungen löschen.'
      );
    }

    const { error } = await supabase
      .from('strength_exercises')
      .delete()
      .eq('id', cleanId)
      .eq('user_id', userId)
      .eq('is_system', false);

    if (error) {
      throw mapSupabaseStrengthError(error, 'Übung konnte nicht gelöscht werden.');
    }
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Übung konnte nicht gelöscht werden.');
  }
}
