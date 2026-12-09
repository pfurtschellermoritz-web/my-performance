import { supabase } from '@/lib/supabase';
import type { StravaActivityRow } from '@/services/strava';
import {
  assertValidUuid,
  isStrengthServiceError,
  mapSupabaseStrengthError,
  requireAuthenticatedUserId,
  StrengthServiceError,
} from '@/services/strength/strength-errors';
import {
  createWorkoutFromStravaActivity,
  fetchStrengthWorkoutById,
  fetchStrengthWorkoutByStravaActivityId,
} from '@/services/strength/strength-workouts';
import type {
  CreateStravaWorkoutOverrides,
  MergedStrengthEntry,
  MergedStrengthOrigin,
  MergeStrengthOptions,
  StravaLinkCandidate,
  StrengthWorkoutRow,
} from '@/types/strength';

const WORKOUT_SELECT_COLUMNS =
  'id, user_id, source, strava_activity_id, template_id, title, workout_date, started_at, duration_min, notes, created_at, updated_at';

function toUtcDayNumber(isoDate: string): number | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!parts) return null;
  const ms = Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null;
}

function resolveTimestampMs(
  startedAt: string | null | undefined,
  dateIso: string | null | undefined,
  fallbackIso?: string | null
): number {
  if (startedAt) {
    const parsed = Date.parse(startedAt);
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (dateIso) {
    const parsedDate = Date.parse(`${dateIso}T12:00:00.000Z`);
    if (!Number.isNaN(parsedDate)) return parsedDate;
  }
  if (fallbackIso) {
    const parsedFallback = Date.parse(fallbackIso);
    if (!Number.isNaN(parsedFallback)) return parsedFallback;
  }
  return 0;
}

function deriveStravaDurationMin(activity: StravaActivityRow): number | null {
  if (
    typeof activity.moving_time_sec === 'number' &&
    Number.isFinite(activity.moving_time_sec) &&
    activity.moving_time_sec > 0
  ) {
    return Math.max(1, Math.round(activity.moving_time_sec / 60));
  }
  if (
    typeof activity.elapsed_time_sec === 'number' &&
    Number.isFinite(activity.elapsed_time_sec) &&
    activity.elapsed_time_sec > 0
  ) {
    return Math.max(1, Math.round(activity.elapsed_time_sec / 60));
  }
  return null;
}

/**
 * Zentrale Hybrid-Merge-Funktion fuer Strava-Kraftaktivitaeten und eigene Krafttrainings.
 *
 * Deckt alle fuenf Hybrid-Faelle deterministisch ab:
 * - Fall A (strava_only / strava_enriched): Strava-Aktivitaet ohne oder mit verknuepftem Workout.
 * - Fall B (manual_only): Eigenstaendiges manuelles Workout ohne Strava.
 * - Fall C (manual_linked_strava): Manuelles Workout, spaeter explizit mit Strava verknuepft -> erscheint exakt einmal.
 * - Fall D (strava_detached): Urspruenglich aus Strava, nach Loeschung der Strava-Aktivitaet erhalten -> bleibt sichtbar.
 * - Fall E (Duplikat-Schutz): Verknuepfte Aktivitaeten werden ausschliesslich ueber `strava_activity_id`
 *   zusammengefuehrt (niemals automatisches Matching nach Datum/Uhrzeit).
 *
 * Bestehende Strava-Aktivitaeten werden niemals veraendert oder geloescht.
 */
export function mergeStravaAndStrengthWorkouts(
  stravaActivities: readonly StravaActivityRow[] | null | undefined,
  strengthWorkouts: readonly StrengthWorkoutRow[] | null | undefined,
  options?: MergeStrengthOptions
): MergedStrengthEntry[] {
  const safeStrava = Array.isArray(stravaActivities) ? stravaActivities : [];
  const safeWorkouts = Array.isArray(strengthWorkouts) ? strengthWorkouts : [];
  const includeAll = Boolean(options?.includeAllStravaCategories);

  const relevantStrava = includeAll
    ? safeStrava
    : safeStrava.filter((activity) => activity.activity_category === 'strength');

  const stravaById = new Map<string, StravaActivityRow>();
  for (const activity of relevantStrava) {
    if (activity && typeof activity.id === 'string' && activity.id.length > 0) {
      stravaById.set(activity.id, activity);
    }
  }

  const matchedStravaIds = new Set<string>();
  const entries: MergedStrengthEntry[] = [];

  for (const workout of safeWorkouts) {
    if (!workout || typeof workout.id !== 'string') continue;

    const linkedStravaId = workout.strava_activity_id;
    const matchedStrava =
      linkedStravaId && stravaById.has(linkedStravaId)
        ? stravaById.get(linkedStravaId)!
        : null;

    if (matchedStrava) {
      matchedStravaIds.add(matchedStrava.id);
    }

    let origin: MergedStrengthOrigin;
    if (workout.source === 'strava_detached') {
      origin = 'strava_detached';
    } else if (workout.source === 'strava') {
      origin = 'strava_enriched';
    } else if (linkedStravaId !== null) {
      origin = 'manual_linked_strava';
    } else {
      origin = 'manual_only';
    }

    const startedAt = workout.started_at ?? matchedStrava?.start_date ?? null;
    const date = workout.workout_date || matchedStrava?.activity_date || '';
    const durationMin =
      workout.duration_min ?? (matchedStrava ? deriveStravaDurationMin(matchedStrava) : null);

    entries.push({
      id: workout.id,
      origin,
      displayTitle: workout.title || matchedStrava?.name || 'Krafttraining',
      date,
      startedAt,
      sortTimestampMs: resolveTimestampMs(startedAt, date, workout.created_at),
      durationMin,
      hasStravaActivity: matchedStrava !== null,
      hasStrengthWorkout: true,
      canAddStrengthDetails: false,
      canLinkToStrava: origin === 'manual_only',
      stravaActivity: matchedStrava,
      strengthWorkout: workout,
    });
  }

  // Fall A: Strava-Kraftaktivitaeten ohne verknuepftes Krafttraining
  for (const activity of relevantStrava) {
    if (!activity || typeof activity.id !== 'string' || matchedStravaIds.has(activity.id)) {
      continue;
    }

    entries.push({
      id: `strava:${activity.id}`,
      origin: 'strava_only',
      displayTitle: activity.name || 'Krafttraining',
      date: activity.activity_date,
      startedAt: activity.start_date ?? null,
      sortTimestampMs: resolveTimestampMs(activity.start_date, activity.activity_date),
      durationMin: deriveStravaDurationMin(activity),
      hasStravaActivity: true,
      hasStrengthWorkout: false,
      canAddStrengthDetails: true,
      canLinkToStrava: false,
      stravaActivity: activity,
      strengthWorkout: null,
    });
  }

  return entries.sort((a, b) => {
    if (b.sortTimestampMs !== a.sortTimestampMs) {
      return b.sortTimestampMs - a.sortTimestampMs;
    }
    return a.id.localeCompare(b.id);
  });
}

/**
 * Liefert unverknuepfte Strava-Kraftaktivitaeten als unverbindliche Auswahlkandidaten
 * fuer eine bewusste manuelle Verknuepfung durch den Benutzer.
 * Fuehrt niemals eine automatische Verknuepfung durch!
 */
export function findStravaLinkCandidates(
  manualWorkout: StrengthWorkoutRow,
  stravaActivities: readonly StravaActivityRow[] | null | undefined,
  existingWorkouts: readonly StrengthWorkoutRow[] | null | undefined,
  options?: { maxDayDifference?: number }
): StravaLinkCandidate[] {
  if (manualWorkout.source !== 'manual' || manualWorkout.strava_activity_id !== null) {
    return [];
  }

  const maxDays = Math.max(0, Math.min(30, options?.maxDayDifference ?? 3));
  const workoutDay = toUtcDayNumber(manualWorkout.workout_date);
  if (workoutDay === null) return [];

  const linkedStravaIds = new Set<string>();
  for (const w of existingWorkouts ?? []) {
    if (w.strava_activity_id) {
      linkedStravaIds.add(w.strava_activity_id);
    }
  }

  const candidates: StravaLinkCandidate[] = [];
  for (const activity of stravaActivities ?? []) {
    if (activity.activity_category !== 'strength') continue;
    if (linkedStravaIds.has(activity.id)) continue;

    const actDay = toUtcDayNumber(activity.activity_date);
    if (actDay === null) continue;

    const diff = Math.abs(actDay - workoutDay);
    if (diff <= maxDays) {
      candidates.push({
        activity,
        dayDifference: diff,
        sameDay: diff === 0,
      });
    }
  }

  return candidates.sort((a, b) => {
    if (a.dayDifference !== b.dayDifference) {
      return a.dayDifference - b.dayDifference;
    }
    return Date.parse(b.activity.start_date) - Date.parse(a.activity.start_date);
  });
}

/**
 * Fall A: Stellt sicher, dass fuer eine Strava-Kraftaktivitaet genau ein
 * verknuepftes `strength_workouts`-Objekt existiert (idempotent, ohne Duplikat).
 */
export async function ensureWorkoutForStravaActivity(
  activity: Pick<
    StravaActivityRow,
    'id' | 'name' | 'activity_date' | 'start_date' | 'moving_time_sec'
  >,
  overrides?: CreateStravaWorkoutOverrides
): Promise<{ workout: StrengthWorkoutRow; created: boolean }> {
  try {
    const cleanStravaId = assertValidUuid(activity?.id, 'Strava-Aktivitäts-ID');

    const existing = await fetchStrengthWorkoutByStravaActivityId(cleanStravaId);
    if (existing) {
      return { workout: existing, created: false };
    }

    try {
      const createdWorkout = await createWorkoutFromStravaActivity(activity, overrides);
      return { workout: createdWorkout, created: true };
    } catch (createErr) {
      // Nebenlaeufigkeitsschutz: Falls parallel angelegt, bestehenden Datensatz liefern
      if (isStrengthServiceError(createErr) && createErr.code === 'DUPLICATE_STRAVA_LINK') {
        const raced = await fetchStrengthWorkoutByStravaActivityId(cleanStravaId);
        if (raced) {
          return { workout: raced, created: false };
        }
      }
      throw createErr;
    }
  } catch (err) {
    throw mapSupabaseStrengthError(
      err,
      'Krafttraining konnte nicht mit der Strava-Aktivität verknüpft werden.'
    );
  }
}

/**
 * Fall C & Fall E: Verknuepft ein bestehendes manuelles Workout nachtraeglich
 * mit einer Strava-Aktivitaet.
 * - `source` bleibt `'manual'`.
 * - Alle bereits gespeicherten Uebungen und Saetze bleiben vollstaendig erhalten.
 * - Es entsteht kein zweites Workout.
 * - Doppelte Verknuepfungen (Fall E) werden sauber ohne Datenverlust abgefangen.
 */
export async function linkManualWorkoutToStrava(
  workoutId: string,
  stravaActivityId: string
): Promise<StrengthWorkoutRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanWorkoutId = assertValidUuid(workoutId, 'Workout-ID');
    const cleanStravaId = assertValidUuid(stravaActivityId, 'Strava-Aktivitäts-ID');

    const workout = await fetchStrengthWorkoutById(cleanWorkoutId);
    if (!workout) {
      throw new StrengthServiceError('NOT_FOUND', 'Das Krafttraining wurde nicht gefunden.');
    }

    if (workout.source !== 'manual') {
      throw new StrengthServiceError(
        'VALIDATION_ERROR',
        'Nur manuelle Krafttrainings können nachträglich mit einer Strava-Aktivität verknüpft werden.'
      );
    }

    // Idempotent: bereits mit exakt dieser Strava-Aktivitaet verknuepft
    if (workout.strava_activity_id === cleanStravaId) {
      return workout;
    }

    if (workout.strava_activity_id !== null) {
      throw new StrengthServiceError(
        'DUPLICATE_STRAVA_LINK',
        'Dieses Krafttraining ist bereits mit einer anderen Strava-Aktivität verknüpft.'
      );
    }

    // Vorabpruefung gegen Fall E (zusaetzlich zum partiellen Unique-Index in PostgreSQL)
    const existingForStrava = await fetchStrengthWorkoutByStravaActivityId(cleanStravaId);
    if (existingForStrava && existingForStrava.id !== cleanWorkoutId) {
      throw new StrengthServiceError(
        'DUPLICATE_STRAVA_LINK',
        'Diese Strava-Aktivität ist bereits mit einem anderen Krafttraining verknüpft.'
      );
    }

    const { data, error } = await supabase
      .from('strength_workouts')
      .update({
        strava_activity_id: cleanStravaId,
      })
      .eq('id', cleanWorkoutId)
      .eq('user_id', userId)
      .eq('source', 'manual')
      .select(WORKOUT_SELECT_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapSupabaseStrengthError(
        error,
        'Krafttraining konnte nicht mit Strava verknüpft werden.'
      );
    }
    if (!data) {
      throw new StrengthServiceError(
        'NOT_FOUND',
        'Das Krafttraining konnte nicht aktualisiert werden.'
      );
    }

    return data as StrengthWorkoutRow;
  } catch (err) {
    throw mapSupabaseStrengthError(
      err,
      'Krafttraining konnte nicht mit Strava verknüpft werden.'
    );
  }
}

/**
 * Loest eine bestehende Strava-Verknuepfung von einem Krafttraining ohne Datenverlust.
 * - Bei `source = 'manual'` bleibt `source = 'manual'`.
 * - Bei `source = 'strava'` schaltet der Datenbank-Trigger automatisch auf `source = 'strava_detached'` um.
 * Alle Uebungen, Saetze, Gewichte und Notizen bleiben vollstaendig erhalten.
 */
export async function unlinkWorkoutFromStrava(
  workoutId: string
): Promise<StrengthWorkoutRow> {
  try {
    const userId = await requireAuthenticatedUserId();
    const cleanWorkoutId = assertValidUuid(workoutId, 'Workout-ID');

    const { data, error } = await supabase
      .from('strength_workouts')
      .update({ strava_activity_id: null })
      .eq('id', cleanWorkoutId)
      .eq('user_id', userId)
      .select(WORKOUT_SELECT_COLUMNS)
      .maybeSingle();

    if (error) {
      throw mapSupabaseStrengthError(
        error,
        'Die Strava-Verknüpfung konnte nicht gelöst werden.'
      );
    }
    if (!data) {
      throw new StrengthServiceError('NOT_FOUND', 'Das Krafttraining wurde nicht gefunden.');
    }

    return data as StrengthWorkoutRow;
  } catch (err) {
    throw mapSupabaseStrengthError(
      err,
      'Die Strava-Verknüpfung konnte nicht gelöst werden.'
    );
  }
}
