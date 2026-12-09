import { supabase } from '@/lib/supabase';
import {
  assertValidIsoDate,
  assertValidUuid,
  mapSupabaseStrengthError,
  parseStoredTemplateExercisesJson,
  requireAuthenticatedUserId,
  StrengthServiceError,
  validateDurationMin,
  validateOptionalIsoTimestamp,
  validateOptionalNotes,
  validateTemplateExercisesJson,
  validateTemplateName,
  validateWorkoutTitle,
} from '@/services/strength/strength-errors';
import { fetchAllExercises } from '@/services/strength/strength-exercises';
import { addExerciseToWorkout } from '@/services/strength/strength-sets';
import { createManualWorkout } from '@/services/strength/strength-workouts';
import type {
  CreateStrengthTemplateInput,
  ResolvedStrengthTemplatePlan,
  ResolvedTemplateExerciseItem,
  StrengthExerciseRow,
  StrengthSetRow,
  StrengthTemplateRow,
  StrengthWorkoutRow,
  UpdateStrengthTemplateInput,
} from '@/types/strength';

const TEMPLATE_SELECT_COLUMNS =
  'id, user_id, name, description, exercises_json, created_at, updated_at';

function normalizeTemplateRow(raw: Record<string, unknown>): StrengthTemplateRow {
  return {
    id: String(raw.id),
    user_id: String(raw.user_id),
    name: String(raw.name),
    description: typeof raw.description === 'string' ? raw.description : null,
    exercises_json: parseStoredTemplateExercisesJson(raw.exercises_json),
    created_at: String(raw.created_at),
    updated_at: String(raw.updated_at),
  };
}

/**
 * Reine Hilfsfunktion: Loest eine Trainingsvorlage gegen den Uebungskatalog auf,
 * behaelt Reihenfolge sowie Ziel-Saetze und Ziel-Wiederholungen bei und kennzeichnet
 * eventuell fehlende/ungueltige Uebungen ehrlich statt sie still zu verlieren.
 */
export function buildTemplateWorkoutPlan(
  template: StrengthTemplateRow,
  exerciseCatalog: readonly StrengthExerciseRow[] | ReadonlyMap<string, StrengthExerciseRow>
): ResolvedStrengthTemplatePlan {
  const exerciseMap =
    exerciseCatalog instanceof Map
      ? exerciseCatalog
      : new Map(
          (exerciseCatalog as readonly StrengthExerciseRow[]).map((ex) => [ex.id, ex])
        );

  const sortedItems = [...template.exercises_json].sort((a, b) => a.order - b.order);
  const missingExerciseIds: string[] = [];

  const items: ResolvedTemplateExerciseItem[] = sortedItems.map((item, idx) => {
    const exercise = exerciseMap.get(item.exerciseId) ?? null;
    const isMissingExercise = exercise === null;
    if (isMissingExercise) {
      missingExerciseIds.push(item.exerciseId);
    }
    return {
      ...item,
      order: idx + 1,
      exercise,
      isMissingExercise,
    };
  });

  return {
    template,
    items,
    missingExerciseIds,
  };
}

/**
 * Laedt alle eigenen Trainingsvorlagen des angemeldeten Benutzers.
 */
export async function fetchStrengthTemplates(): Promise<StrengthTemplateRow[]> {
  try {
    const userId = await requireAuthenticatedUserId();

    const { data, error } = await supabase
      .from('strength_templates')
      .select(TEMPLATE_SELECT_COLUMNS)
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (error) {
      throw mapSupabaseStrengthError(error, 'Trainingsvorlagen konnten nicht geladen werden.');
    }

    return (data ?? []).map((row) => normalizeTemplateRow(row as Record<string, unknown>));
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Trainingsvorlagen konnten nicht geladen werden.');
  }
}

/**
 * Laedt eine einzelne eigene Trainingsvorlage anhand ihrer UUID.
 */
export async function fetchStrengthTemplateById(
  templateId: string
): Promise<StrengthTemplateRow | null> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanId = assertValidUuid(templateId, 'Vorlagen-ID');

    const { data, error } = await supabase
      .from('strength_templates')
      .select(TEMPLATE_SELECT_COLUMNS)
      .eq('id', cleanId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      throw mapSupabaseStrengthError(error, 'Trainingsvorlage konnte nicht geladen werden.');
    }

    return data ? normalizeTemplateRow(data as Record<string, unknown>) : null;
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Trainingsvorlage konnte nicht geladen werden.');
  }
}

/**
 * Erstellt eine neue Trainingsvorlage mit validiertem `exercises_json`.
 */
export async function createStrengthTemplate(
  input: CreateStrengthTemplateInput
): Promise<StrengthTemplateRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const name = validateTemplateName(input.name);
    const description = validateOptionalNotes(input.description, 500, 'Vorlagenbeschreibung');
    const exercisesJson = validateTemplateExercisesJson(input.exercises);

    const { data, error } = await supabase
      .from('strength_templates')
      .insert({
        user_id: userId,
        name,
        description,
        exercises_json: exercisesJson,
      })
      .select(TEMPLATE_SELECT_COLUMNS)
      .single();

    if (error || !data) {
      throw mapSupabaseStrengthError(error, 'Trainingsvorlage konnte nicht erstellt werden.');
    }

    return normalizeTemplateRow(data as Record<string, unknown>);
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Trainingsvorlage konnte nicht erstellt werden.');
  }
}

/**
 * Bearbeitet eine eigene Trainingsvorlage.
 */
export async function updateStrengthTemplate(
  templateId: string,
  input: UpdateStrengthTemplateInput
): Promise<StrengthTemplateRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanId = assertValidUuid(templateId, 'Vorlagen-ID');

    const patch: Record<string, unknown> = {};
    if (input.name !== undefined) {
      patch.name = validateTemplateName(input.name);
    }
    if (input.description !== undefined) {
      patch.description = validateOptionalNotes(
        input.description,
        500,
        'Vorlagenbeschreibung'
      );
    }
    if (input.exercises !== undefined) {
      patch.exercises_json = validateTemplateExercisesJson(input.exercises);
    }

    if (Object.keys(patch).length === 0) {
      const existing = await fetchStrengthTemplateById(cleanId);
      if (!existing) {
        throw new StrengthServiceError(
          'NOT_FOUND',
          'Die Trainingsvorlage wurde nicht gefunden.'
        );
      }
      return existing;
    }

    const { data, error } = await supabase
      .from('strength_templates')
      .update(patch)
      .eq('id', cleanId)
      .eq('user_id', userId)
      .select(TEMPLATE_SELECT_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapSupabaseStrengthError(error, 'Trainingsvorlage konnte nicht aktualisiert werden.');
    }
    if (!data) {
      throw new StrengthServiceError(
        'NOT_FOUND',
        'Die Trainingsvorlage wurde nicht gefunden.'
      );
    }

    return normalizeTemplateRow(data as Record<string, unknown>);
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Trainingsvorlage konnte nicht aktualisiert werden.');
  }
}

/**
 * Loescht eine eigene Trainingsvorlage. Bestehende Workouts, die aus ihr erstellt wurden,
 * bleiben vollstaendig erhalten (`template_id ON DELETE SET NULL`).
 */
export async function deleteStrengthTemplate(templateId: string): Promise<void> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanId = assertValidUuid(templateId, 'Vorlagen-ID');

    const { error } = await supabase
      .from('strength_templates')
      .delete()
      .eq('id', cleanId)
      .eq('user_id', userId);

    if (error) {
      throw mapSupabaseStrengthError(error, 'Trainingsvorlage konnte nicht gelöscht werden.');
    }
  } catch (err) {
    throw mapSupabaseStrengthError(err, 'Trainingsvorlage konnte nicht gelöscht werden.');
  }
}

/**
 * Uebernimmt eine Trainingsvorlage in ein neues manuelles Workout.
 * Beruecksichtigt Reihenfolge, Ziel-Saetze und Ziel-Wiederholungen.
 * Bei `prefillSets = true` (Standard) werden die Ziel-Saetze direkt mit `weight_kg = null`
 * (kein kuenstliches 0 kg) fuer alle verfuegbaren Uebungen angelegt.
 */
export async function createWorkoutFromTemplate(
  templateId: string,
  options: {
    workoutDate: string;
    title?: string;
    startedAt?: string | null;
    durationMin?: number | null;
    notes?: string | null;
    prefillSets?: boolean;
  }
): Promise<{
  workout: StrengthWorkoutRow;
  plan: ResolvedStrengthTemplatePlan;
  createdSets: StrengthSetRow[];
}> {
  try {
    const cleanTemplateId = assertValidUuid(templateId, 'Vorlagen-ID');
    const workoutDate = assertValidIsoDate(options.workoutDate, 'Workout-Datum');
    const startedAt = validateOptionalIsoTimestamp(options.startedAt, 'Startzeit');
    const durationMin = validateDurationMin(options.durationMin);
    const notes = validateOptionalNotes(options.notes, 1000, 'Workout-Notizen');

    const template = await fetchStrengthTemplateById(cleanTemplateId);
    if (!template) {
      throw new StrengthServiceError(
        'NOT_FOUND',
        'Die ausgewählte Trainingsvorlage wurde nicht gefunden.'
      );
    }

    const catalog = await fetchAllExercises();
    const plan = buildTemplateWorkoutPlan(template, catalog);

    const workout = await createManualWorkout({
      title: validateWorkoutTitle(options.title ?? template.name),
      workoutDate,
      startedAt,
      durationMin,
      notes,
      templateId: template.id,
    });

    const createdSets: StrengthSetRow[] = [];
    const shouldPrefill = options.prefillSets ?? true;

    if (shouldPrefill) {
      let nextOrder = 1;
      for (const item of plan.items) {
        if (item.isMissingExercise) {
          continue;
        }
        const initialSets = Array.from({ length: item.targetSets }, () => ({
          reps: item.targetReps,
          weightKg: null,
          setType: 'normal' as const,
          rpe: null,
          notes: item.notes ?? null,
        }));

        const inserted = await addExerciseToWorkout({
          workoutId: workout.id,
          exerciseId: item.exerciseId,
          exerciseOrder: nextOrder,
          sets: initialSets,
        });
        createdSets.push(...inserted);
        nextOrder += 1;
      }
    }

    return { workout, plan, createdSets };
  } catch (err) {
    throw mapSupabaseStrengthError(
      err,
      'Workout konnte nicht aus der Trainingsvorlage erstellt werden.'
    );
  }
}
