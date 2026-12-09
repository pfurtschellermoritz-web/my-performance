import type { TrainingOverviewPeriod } from '@/data/training-viewmodel';
import {
  MERGED_ORIGIN_LABELS,
  SET_TYPE_LABELS,
  WORKOUT_SOURCE_LABELS,
  type MergedStrengthEntry,
  type MergedStrengthOrigin,
  type StrengthSetRow,
  type StrengthWorkoutSource,
  type StrengthWorkoutWithSets,
} from '@/types/strength';

export interface StrengthOverviewSummary {
  count: number;
  totalDurationMin: number;
  durationText: string;
  stravaCount: number;
  manualCount: number;
  detachedCount: number;
  enrichedCount: number;
}

export interface ExercisePreviousPerformance {
  exerciseId: string;
  workoutDate: string;
  workoutTitle: string;
  setCount: number;
  summaryText: string;
}

export interface OriginBadgeMeta {
  label: string;
  tone: 'green' | 'blue' | 'violet' | 'yellow' | 'neutral';
}

function isoDateToUtcDay(isoDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null;
}

/**
 * Filtert gemergte Krafttrainings-Eintraege nach dem gewaehlten Zeitraum (7T / 30T / Gesamt).
 */
export function filterMergedStrengthByPeriod(
  entries: readonly MergedStrengthEntry[],
  period: TrainingOverviewPeriod,
  todayIso: string
): MergedStrengthEntry[] {
  if (period === 'all') return [...entries];
  const todayDay = isoDateToUtcDay(todayIso);
  if (todayDay === null) return [...entries];

  const windowDays = period === '7d' ? 7 : 30;
  const minDay = todayDay - (windowDays - 1);

  return entries.filter((entry) => {
    const entryDay = isoDateToUtcDay(entry.date);
    return entryDay !== null && entryDay >= minDay;
  });
}

/**
 * Berechnet ehrliche Kennzahlen fuer die Krafttrainings-Uebersicht (keine erfundenen 0-Werte).
 */
export function computeStrengthOverviewSummary(
  entries: readonly MergedStrengthEntry[]
): StrengthOverviewSummary {
  let totalDurationMin = 0;
  let stravaCount = 0;
  let manualCount = 0;
  let detachedCount = 0;
  let enrichedCount = 0;

  for (const entry of entries) {
    if (
      typeof entry.durationMin === 'number' &&
      Number.isFinite(entry.durationMin) &&
      entry.durationMin > 0
    ) {
      totalDurationMin += entry.durationMin;
    }

    if (entry.origin === 'strava_only') {
      stravaCount += 1;
    } else if (entry.origin === 'strava_enriched') {
      stravaCount += 1;
      enrichedCount += 1;
    } else if (entry.origin === 'manual_linked_strava') {
      manualCount += 1;
      enrichedCount += 1;
    } else if (entry.origin === 'manual_only') {
      manualCount += 1;
    } else if (entry.origin === 'strava_detached') {
      detachedCount += 1;
    }
  }

  return {
    count: entries.length,
    totalDurationMin,
    durationText: formatStrengthDuration(totalDurationMin > 0 ? totalDurationMin : null),
    stravaCount,
    manualCount,
    detachedCount,
    enrichedCount,
  };
}

export function formatStrengthDuration(durationMin: number | null | undefined): string {
  if (
    durationMin === null ||
    durationMin === undefined ||
    !Number.isFinite(durationMin) ||
    durationMin <= 0
  ) {
    return '—';
  }
  const rounded = Math.round(durationMin);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins} Min.`;
  return `${hours} Std. ${String(mins).padStart(2, '0')} Min.`;
}

export function formatStrengthDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekdays = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const wd = weekdays[date.getUTCDay()] ?? '';
  return `${wd}, ${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`;
}

export function formatDecimalDe(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded)
    ? String(rounded)
    : String(rounded).replace('.', ',');
}

/**
 * Formatiert optionales Gewicht ehrlich: `null` ergibt niemals "0 kg".
 */
export function formatSetWeight(
  weightKg: number | null | undefined,
  isBodyweight = false
): string {
  if (weightKg === null || weightKg === undefined) {
    return isBodyweight ? 'Körpergewicht' : '—';
  }
  return `${formatDecimalDe(weightKg)} kg`;
}

export function formatSetSummaryLine(
  setRow: Pick<StrengthSetRow, 'weight_kg' | 'reps' | 'rpe' | 'set_type'>,
  isBodyweight = false
): string {
  const weightPart =
    setRow.weight_kg !== null && setRow.weight_kg !== undefined
      ? `${formatDecimalDe(setRow.weight_kg)} kg × ${setRow.reps}`
      : isBodyweight
        ? `${setRow.reps} Wdh. · Körpergewicht`
        : `${setRow.reps} Wdh.`;

  const extras: string[] = [];
  if (setRow.set_type !== 'normal') {
    extras.push(SET_TYPE_LABELS[setRow.set_type]);
  }
  if (setRow.rpe !== null && setRow.rpe !== undefined) {
    extras.push(`RPE ${formatDecimalDe(setRow.rpe)}`);
  }

  return extras.length > 0 ? `${weightPart} · ${extras.join(' · ')}` : weightPart;
}

/**
 * Parst optionale Dezimal-Eingaben (akzeptiert deutsches Komma und Punkt).
 * Leere Zeichenkette liefert explizit `null` (kein kuenstliches 0).
 */
export function parseOptionalDecimalInput(
  raw: string
): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  const normalized = trimmed.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    return { ok: false, error: 'Bitte gib eine gültige Zahl ein (z. B. 62,5).' };
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    return { ok: false, error: 'Ungültiger Zahlenwert.' };
  }
  return { ok: true, value: parsed };
}

export function parsePositiveIntInput(
  raw: string,
  fieldLabel: string
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: `${fieldLabel} muss eine ganze Zahl größer als 0 sein.` };
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return { ok: false, error: `${fieldLabel} muss größer als 0 sein.` };
  }
  return { ok: true, value: parsed };
}

export function buildStrengthOriginBadge(origin: MergedStrengthOrigin): OriginBadgeMeta {
  switch (origin) {
    case 'strava_enriched':
      return { label: MERGED_ORIGIN_LABELS[origin], tone: 'green' };
    case 'manual_linked_strava':
      return { label: MERGED_ORIGIN_LABELS[origin], tone: 'green' };
    case 'strava_only':
      return { label: MERGED_ORIGIN_LABELS[origin], tone: 'blue' };
    case 'manual_only':
      return { label: MERGED_ORIGIN_LABELS[origin], tone: 'violet' };
    case 'strava_detached':
      return { label: MERGED_ORIGIN_LABELS[origin], tone: 'yellow' };
  }
}

export function buildWorkoutSourceBadge(
  source: StrengthWorkoutSource,
  hasStravaLink: boolean
): OriginBadgeMeta {
  if (source === 'manual' && hasStravaLink) {
    return { label: 'Manuell + Strava', tone: 'green' };
  }
  if (source === 'strava') {
    return { label: WORKOUT_SOURCE_LABELS.strava, tone: 'blue' };
  }
  if (source === 'strava_detached') {
    return { label: WORKOUT_SOURCE_LABELS.strava_detached, tone: 'yellow' };
  }
  return { label: WORKOUT_SOURCE_LABELS.manual, tone: 'violet' };
}

/**
 * Ermittelt fuer jede Uebung den echten letzten Trainingswert aus frueheren Workouts.
 * Berechnet niemals kuenstlichen Fortschritt, wenn keine frueheren Saetze vorliegen.
 */
export function buildExercisePreviousPerformanceMap(
  currentWorkoutId: string,
  currentWorkoutDate: string,
  historicalWorkouts: readonly StrengthWorkoutWithSets[]
): Record<string, ExercisePreviousPerformance> {
  const sortedEarlier = [...historicalWorkouts]
    .filter(
      (item) =>
        item.workout.id !== currentWorkoutId &&
        item.workout.workout_date <= currentWorkoutDate
    )
    .sort((a, b) => {
      if (a.workout.workout_date !== b.workout.workout_date) {
        return b.workout.workout_date.localeCompare(a.workout.workout_date);
      }
      return b.workout.created_at.localeCompare(a.workout.created_at);
    });

  const result: Record<string, ExercisePreviousPerformance> = {};

  for (const item of sortedEarlier) {
    for (const group of item.exercises) {
      if (result[group.exerciseId] || group.sets.length === 0) continue;

      const workingSets = group.sets.filter((s) => s.set_type !== 'warmup');
      const relevant = workingSets.length > 0 ? workingSets : group.sets;
      const isBw = Boolean(group.exercise?.is_bodyweight);

      // Besten dokumentierten Satz ermitteln (hoechstes Gewicht, sonst hoechste Wdh.)
      let bestSet = relevant[0];
      for (const s of relevant) {
        const bestW = bestSet.weight_kg ?? -1;
        const currW = s.weight_kg ?? -1;
        if (currW > bestW || (currW === bestW && s.reps > bestSet.reps)) {
          bestSet = s;
        }
      }

      const bestText =
        bestSet.weight_kg !== null
          ? `${formatDecimalDe(bestSet.weight_kg)} kg × ${bestSet.reps}`
          : isBw
            ? `${bestSet.reps} Wdh. (Körpergewicht)`
            : `${bestSet.reps} Wdh.`;

      result[group.exerciseId] = {
        exerciseId: group.exerciseId,
        workoutDate: item.workout.workout_date,
        workoutTitle: item.workout.title,
        setCount: group.sets.length,
        summaryText: `${group.sets.length} ${group.sets.length === 1 ? 'Satz' : 'Sätze'} · Bester: ${bestText}`,
      };
    }
  }

  return result;
}

/**
 * Bestimmt das sichere Navigationsziel fuer einen gemergten Krafttrainings-Eintrag.
 */
export function buildStrengthEntryRoute(
  entry: MergedStrengthEntry
):
  | { pathname: '/strength/[id]'; params: { id: string } }
  | { pathname: '/activity/[id]'; params: { id: string } }
  | null {
  if (entry.strengthWorkout?.id) {
    return {
      pathname: '/strength/[id]',
      params: { id: entry.strengthWorkout.id },
    };
  }
  if (entry.stravaActivity?.id) {
    return {
      pathname: '/activity/[id]',
      params: { id: entry.stravaActivity.id },
    };
  }
  return null;
}
