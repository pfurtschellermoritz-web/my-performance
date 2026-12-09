import type { SvgBarPoint, SvgSparklinePoint } from '@/components/charts/svg-charts';
import {
  STATS_PERIOD_OPTIONS,
  type StatsTimePeriod,
} from '@/data/stats-analytics';
import {
  formatDecimalDe,
  formatStrengthDuration,
} from '@/data/strength-viewmodel';
import { getTodayIsoVienna, type StravaActivityRow } from '@/services/strava';
import { mergeStravaAndStrengthWorkouts } from '@/services/strength/strength-linking';
import {
  MUSCLE_GROUP_LABELS,
  STRENGTH_MUSCLE_GROUPS,
  type MergedStrengthEntry,
  type StrengthEquipment,
  type StrengthExerciseRow,
  type StrengthMuscleGroup,
  type StrengthSetRow,
  type StrengthWorkoutRow,
} from '@/types/strength';

export interface StrengthFrequencyStats {
  sessionCount: number;
  sessionsWithDetailsCount: number;
  stravaOnlyCount: number;
  enrichedCount: number;
  manualLinkedCount: number;
  manualOnlyCount: number;
  detachedCount: number;
  sessionsPerWeek: number | null;
  sessionsPerWeekText: string;
  sessionsPerMonth: number | null;
  sessionsPerMonthText: string;
  totalDurationMin: number | null;
  totalDurationText: string;
  avgDurationMin: number | null;
  avgDurationText: string;
  activeWeeksCount: number;
  totalWeeksInPeriod: number;
  consistencyPct: number | null;
  consistencyText: string;
  weeklySessionBars: SvgBarPoint[];
  monthlySessionBars: SvgBarPoint[];
}

export interface StrengthVolumeStats {
  totalVolumeKg: number | null;
  totalVolumeText: string;
  avgVolumePerWorkoutKg: number | null;
  avgVolumePerWorkoutText: string;
  weightedWorkoutsCount: number;
  weightedSetsCount: number;
  unweightedSetsCount: number;
  totalDocumentedSets: number;
  totalDocumentedReps: number;
  weeklyVolumeBars: SvgBarPoint[];
  monthlyVolumeBars: SvgBarPoint[];
  volumeSparkline: SvgSparklinePoint[];
}

export interface ExerciseProgressionPoint {
  date: string;
  label: string;
  maxWeightKg: number | null;
  maxReps: number;
  volumeKg: number | null;
}

export interface ExerciseStatsEntry {
  exerciseId: string;
  name: string;
  muscleGroup: StrengthMuscleGroup | null;
  equipment: StrengthEquipment | null;
  isBodyweight: boolean;
  workoutCount: number;
  setCount: number;
  totalReps: number;
  bestWeightKg: number | null;
  bestWeightReps: number | null;
  bestWeightDate: string | null;
  bestWeightText: string;
  bestReps: number;
  bestRepsDate: string | null;
  totalVolumeKg: number | null;
  totalVolumeText: string;
  weightDeltaKg: number | null;
  weightDeltaText: string | null;
  progressionPoints: ExerciseProgressionPoint[];
  weightSparkline: SvgSparklinePoint[];
  repsSparkline: SvgSparklinePoint[];
}

export interface ExercisePersonalBest {
  exerciseId: string;
  name: string;
  isBodyweight: boolean;
  valueText: string;
  date: string;
  dateText: string;
}

export interface MuscleGroupStatsEntry {
  muscleGroup: StrengthMuscleGroup;
  label: string;
  workoutCount: number;
  setCount: number;
  totalReps: number;
  volumeKg: number | null;
  volumeText: string;
  setSharePct: number;
  volumeSharePct: number | null;
}

export interface StrengthStatsDashboardViewModel {
  period: StatsTimePeriod;
  periodLabel: string;
  hasAnyData: boolean;
  hasExerciseDetails: boolean;
  frequency: StrengthFrequencyStats;
  volume: StrengthVolumeStats;
  exercises: {
    topExercises: ExerciseStatsEntry[];
    personalBests: ExercisePersonalBest[];
    trackedExercisesCount: number;
  };
  muscleGroups: {
    all: MuscleGroupStatsEntry[];
    active: MuscleGroupStatsEntry[];
    topMuscleGroupLabel: string | null;
  };
}

export interface BuildStrengthStatsInput {
  period: StatsTimePeriod;
  stravaActivities: readonly StravaActivityRow[];
  strengthWorkouts: readonly StrengthWorkoutRow[];
  strengthSets: readonly StrengthSetRow[];
  exercises: readonly StrengthExerciseRow[];
  todayIso?: string;
}

// --- Reine Datums- & Formatierungshelfer ---

function isoDateToUtcMs(isoDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(ms) ? ms : null;
}

function utcMsToIsoDate(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const ms = isoDateToUtcMs(isoDate);
  if (ms === null) return isoDate;
  return utcMsToIsoDate(ms + deltaDays * 86_400_000);
}

function getIsoWeekStart(isoDate: string): string {
  const ms = isoDateToUtcMs(isoDate);
  if (ms === null) return isoDate;
  const d = new Date(ms);
  const dow = d.getUTCDay(); // 0=So..6=Sa
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  return utcMsToIsoDate(ms + offsetToMonday * 86_400_000);
}

function formatShortDayMonth(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  return `${match[3]}.${match[2]}.`;
}

function formatShortMonth(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const labels = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const idx = Number(match[2]) - 1;
  return labels[idx] ?? monthKey;
}

export function formatVolumeKg(volumeKg: number | null | undefined): string {
  if (volumeKg === null || volumeKg === undefined || !Number.isFinite(volumeKg) || volumeKg <= 0) {
    return '—';
  }
  const rounded = Math.round(volumeKg);
  const formatted = rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${formatted} kg`;
}

function resolvePeriodStartIso(period: StatsTimePeriod, todayIso: string): string | null {
  const opt = STATS_PERIOD_OPTIONS.find((o) => o.id === period);
  if (!opt || opt.days === null) return null;
  return shiftIsoDate(todayIso, -(opt.days - 1));
}

/**
 * Filtert gemergte Krafttrainings-Eintraege auf den gewaehlten Statistik-Zeitraum.
 */
export function filterMergedStrengthByStatsPeriod(
  entries: readonly MergedStrengthEntry[],
  period: StatsTimePeriod,
  todayIso: string
): MergedStrengthEntry[] {
  const startIso = resolvePeriodStartIso(period, todayIso);
  if (!startIso) {
    return [...entries];
  }
  return entries.filter((entry) => entry.date >= startIso && entry.date <= todayIso);
}

/**
 * Hauptfunktion fuer AP 3.4: Berechnet alle Krafttrainings-Statistiken (Haeufigkeit,
 * Volumen, Uebungsfortschritt, Muskelgruppen) ehrlich aus Hybrid-Daten ohne Doppelzaehlung.
 */
export function buildStrengthStatsViewModel(
  input: BuildStrengthStatsInput
): StrengthStatsDashboardViewModel {
  const todayIso = input.todayIso ?? getTodayIsoVienna();
  const periodOption =
    STATS_PERIOD_OPTIONS.find((o) => o.id === input.period) ?? STATS_PERIOD_OPTIONS[1];

  // 1. Zentrale Hybrid-Zusammenfuehrung (verhindert jede Doppelzaehlung verknuepfter Strava-Workouts)
  const allMerged = mergeStravaAndStrengthWorkouts(
    input.stravaActivities,
    input.strengthWorkouts
  );
  const entriesInPeriod = filterMergedStrengthByStatsPeriod(allMerged, input.period, todayIso);

  const exerciseMap = new Map<string, StrengthExerciseRow>();
  for (const ex of input.exercises) {
    exerciseMap.set(ex.id, ex);
  }

  // Saetze den in diesem Zeitraum enthaltenen Workouts zuordnen
  const workoutDateById = new Map<string, string>();
  for (const entry of entriesInPeriod) {
    if (entry.strengthWorkout?.id) {
      workoutDateById.set(entry.strengthWorkout.id, entry.date);
    }
  }

  const setsByWorkoutId = new Map<string, StrengthSetRow[]>();
  const periodSets: StrengthSetRow[] = [];
  for (const s of input.strengthSets) {
    if (!workoutDateById.has(s.workout_id)) continue;
    periodSets.push(s);
    const list = setsByWorkoutId.get(s.workout_id);
    if (list) list.push(s);
    else setsByWorkoutId.set(s.workout_id, [s]);
  }

  // --- A. Trainingshaeufigkeit & Dauer ---
  let stravaOnlyCount = 0;
  let enrichedCount = 0;
  let manualLinkedCount = 0;
  let manualOnlyCount = 0;
  let detachedCount = 0;
  let sessionsWithDetailsCount = 0;

  let durationSum = 0;
  let durationCount = 0;

  const weekSessionsMap = new Map<string, number>();
  const monthSessionsMap = new Map<string, number>();

  for (const entry of entriesInPeriod) {
    if (entry.origin === 'strava_only') stravaOnlyCount += 1;
    else if (entry.origin === 'strava_enriched') enrichedCount += 1;
    else if (entry.origin === 'manual_linked_strava') manualLinkedCount += 1;
    else if (entry.origin === 'manual_only') manualOnlyCount += 1;
    else if (entry.origin === 'strava_detached') detachedCount += 1;

    const workoutId = entry.strengthWorkout?.id;
    const workoutSets = workoutId ? (setsByWorkoutId.get(workoutId) ?? []) : [];
    if (workoutSets.length > 0) {
      sessionsWithDetailsCount += 1;
    }

    if (
      typeof entry.durationMin === 'number' &&
      Number.isFinite(entry.durationMin) &&
      entry.durationMin > 0
    ) {
      durationSum += entry.durationMin;
      durationCount += 1;
    }

    if (entry.date) {
      const wk = getIsoWeekStart(entry.date);
      weekSessionsMap.set(wk, (weekSessionsMap.get(wk) ?? 0) + 1);
      const mk = entry.date.slice(0, 7);
      monthSessionsMap.set(mk, (monthSessionsMap.get(mk) ?? 0) + 1);
    }
  }

  // Zeitraum-Wochen bestimmen fuer Konstanz & Durchschnitt
  const periodStartIso = resolvePeriodStartIso(input.period, todayIso);
  let effectiveStartIso = periodStartIso;
  if (!effectiveStartIso && entriesInPeriod.length > 0) {
    effectiveStartIso = entriesInPeriod.reduce(
      (min, e) => (e.date && e.date < min ? e.date : min),
      entriesInPeriod[0].date
    );
  }

  const startMs = effectiveStartIso ? isoDateToUtcMs(effectiveStartIso) : null;
  const endMs = isoDateToUtcMs(todayIso);
  const spanDays =
    startMs !== null && endMs !== null && endMs >= startMs
      ? Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1)
      : periodOption.days ?? 0;

  const spanWeeks = spanDays > 0 ? Math.max(1, spanDays / 7) : 0;
  const spanMonths = spanDays > 0 ? Math.max(1, spanDays / 30.4375) : 0;

  // Wochen-Buckets generieren (bis max. 12 juengste Wochen fuer saubere Darstellung)
  const weekBuckets: string[] = [];
  if (effectiveStartIso) {
    const firstWeek = getIsoWeekStart(effectiveStartIso);
    const lastWeek = getIsoWeekStart(todayIso);
    let cursor = firstWeek;
    let safety = 0;
    while (cursor <= lastWeek && safety < 200) {
      weekBuckets.push(cursor);
      cursor = shiftIsoDate(cursor, 7);
      safety += 1;
    }
  }

  const totalWeeksInPeriod = weekBuckets.length;
  const activeWeeksCount = weekBuckets.filter((wk) => (weekSessionsMap.get(wk) ?? 0) > 0).length;
  const consistencyPct =
    entriesInPeriod.length > 0 && totalWeeksInPeriod > 0
      ? Math.round((activeWeeksCount / totalWeeksInPeriod) * 100)
      : null;

  const recentWeekBuckets = weekBuckets.slice(-10);
  const weeklySessionBars: SvgBarPoint[] = recentWeekBuckets.map((wk) => ({
    key: `wk-sess-${wk}`,
    label: formatShortDayMonth(wk),
    value: weekSessionsMap.get(wk) ?? 0,
  }));

  const sortedMonthKeys = Array.from(monthSessionsMap.keys()).sort();
  const recentMonthKeys = sortedMonthKeys.slice(-8);
  const monthlySessionBars: SvgBarPoint[] = recentMonthKeys.map((mk) => ({
    key: `mo-sess-${mk}`,
    label: formatShortMonth(mk),
    value: monthSessionsMap.get(mk) ?? 0,
  }));

  const sessionsPerWeek =
    entriesInPeriod.length > 0 && spanWeeks > 0
      ? Math.round((entriesInPeriod.length / spanWeeks) * 10) / 10
      : null;
  const sessionsPerMonth =
    entriesInPeriod.length > 0 && spanMonths > 0
      ? Math.round((entriesInPeriod.length / spanMonths) * 10) / 10
      : null;
  const totalDurationMin = durationCount > 0 ? Math.round(durationSum) : null;
  const avgDurationMin = durationCount > 0 ? Math.round(durationSum / durationCount) : null;

  const frequency: StrengthFrequencyStats = {
    sessionCount: entriesInPeriod.length,
    sessionsWithDetailsCount,
    stravaOnlyCount,
    enrichedCount,
    manualLinkedCount,
    manualOnlyCount,
    detachedCount,
    sessionsPerWeek,
    sessionsPerWeekText:
      sessionsPerWeek !== null ? `${formatDecimalDe(sessionsPerWeek)} / Wo.` : '—',
    sessionsPerMonth,
    sessionsPerMonthText:
      sessionsPerMonth !== null ? `${formatDecimalDe(sessionsPerMonth)} / Mon.` : '—',
    totalDurationMin,
    totalDurationText: formatStrengthDuration(totalDurationMin),
    avgDurationMin,
    avgDurationText: formatStrengthDuration(avgDurationMin),
    activeWeeksCount,
    totalWeeksInPeriod,
    consistencyPct,
    consistencyText:
      consistencyPct !== null
        ? `${activeWeeksCount}/${totalWeeksInPeriod} Wo. (${consistencyPct} %)`
        : '—',
    weeklySessionBars,
    monthlySessionBars,
  };

  // --- B. Trainingsvolumen (strikt nur echte weight_kg > 0 * reps; weight_kg = null niemals als 0) ---
  let totalVolumeKgSum = 0;
  let weightedSetsCount = 0;
  let unweightedSetsCount = 0;
  let totalDocumentedReps = 0;

  const volumeByWorkoutId = new Map<string, number>();
  const volumeByWeek = new Map<string, number>();
  const volumeByMonth = new Map<string, number>();

  for (const s of periodSets) {
    totalDocumentedReps += s.reps;
    if (s.weight_kg !== null && Number.isFinite(s.weight_kg) && s.weight_kg > 0) {
      const setVol = s.weight_kg * s.reps;
      totalVolumeKgSum += setVol;
      weightedSetsCount += 1;

      volumeByWorkoutId.set(
        s.workout_id,
        (volumeByWorkoutId.get(s.workout_id) ?? 0) + setVol
      );
      const wDate = workoutDateById.get(s.workout_id);
      if (wDate) {
        const wk = getIsoWeekStart(wDate);
        volumeByWeek.set(wk, (volumeByWeek.get(wk) ?? 0) + setVol);
        const mk = wDate.slice(0, 7);
        volumeByMonth.set(mk, (volumeByMonth.get(mk) ?? 0) + setVol);
      }
    } else {
      unweightedSetsCount += 1;
    }
  }

  const weightedWorkoutsCount = volumeByWorkoutId.size;
  const totalVolumeKg = weightedSetsCount > 0 ? Math.round(totalVolumeKgSum * 10) / 10 : null;
  const avgVolumePerWorkoutKg =
    weightedWorkoutsCount > 0
      ? Math.round((totalVolumeKgSum / weightedWorkoutsCount) * 10) / 10
      : null;

  const weeklyVolumeBars: SvgBarPoint[] = recentWeekBuckets.map((wk) => {
    const vol = volumeByWeek.get(wk);
    return {
      key: `wk-vol-${wk}`,
      label: formatShortDayMonth(wk),
      value: vol !== undefined && vol > 0 ? Math.round(vol) : null,
    };
  });

  const monthlyVolumeBars: SvgBarPoint[] = recentMonthKeys.map((mk) => {
    const vol = volumeByMonth.get(mk);
    return {
      key: `mo-vol-${mk}`,
      label: formatShortMonth(mk),
      value: vol !== undefined && vol > 0 ? Math.round(vol) : null,
    };
  });

  // Chronologische Volumen-Sparkline je Workout mit dokumentiertem Gewicht
  const weightedWorkoutsChrono = entriesInPeriod
    .filter((e) => e.strengthWorkout?.id && volumeByWorkoutId.has(e.strengthWorkout.id))
    .sort((a, b) => a.sortTimestampMs - b.sortTimestampMs);

  const volumeSparkline: SvgSparklinePoint[] = weightedWorkoutsChrono.map((e) => ({
    key: `vol-${e.id}`,
    label: formatShortDayMonth(e.date),
    value: Math.round(volumeByWorkoutId.get(e.strengthWorkout!.id) ?? 0),
  }));

  const volume: StrengthVolumeStats = {
    totalVolumeKg,
    totalVolumeText: formatVolumeKg(totalVolumeKg),
    avgVolumePerWorkoutKg,
    avgVolumePerWorkoutText: formatVolumeKg(avgVolumePerWorkoutKg),
    weightedWorkoutsCount,
    weightedSetsCount,
    unweightedSetsCount,
    totalDocumentedSets: periodSets.length,
    totalDocumentedReps,
    weeklyVolumeBars,
    monthlyVolumeBars,
    volumeSparkline,
  };

  // --- C. Uebungen & Fortschritt ---
  const exerciseBuckets = new Map<
    string,
    {
      workoutIds: Set<string>;
      sets: StrengthSetRow[];
      byDate: Map<string, { maxWeightKg: number | null; maxReps: number; volumeKg: number }>;
    }
  >();

  for (const s of periodSets) {
    const wDate = workoutDateById.get(s.workout_id) ?? '';
    let bucket = exerciseBuckets.get(s.exercise_id);
    if (!bucket) {
      bucket = { workoutIds: new Set(), sets: [], byDate: new Map() };
      exerciseBuckets.set(s.exercise_id, bucket);
    }
    bucket.workoutIds.add(s.workout_id);
    bucket.sets.push(s);

    if (wDate) {
      let dayEntry = bucket.byDate.get(wDate);
      if (!dayEntry) {
        dayEntry = { maxWeightKg: null, maxReps: 0, volumeKg: 0 };
        bucket.byDate.set(wDate, dayEntry);
      }
      if (s.reps > dayEntry.maxReps) {
        dayEntry.maxReps = s.reps;
      }
      if (s.weight_kg !== null && s.weight_kg > 0) {
        if (dayEntry.maxWeightKg === null || s.weight_kg > dayEntry.maxWeightKg) {
          dayEntry.maxWeightKg = s.weight_kg;
        }
        dayEntry.volumeKg += s.weight_kg * s.reps;
      }
    }
  }

  const exerciseStatsList: ExerciseStatsEntry[] = [];
  const personalBests: ExercisePersonalBest[] = [];

  for (const [exerciseId, bucket] of exerciseBuckets.entries()) {
    const meta = exerciseMap.get(exerciseId) ?? null;
    const isBodyweight = Boolean(meta?.is_bodyweight);
    const name = meta?.name ?? 'Übung (nicht im Katalog)';

    let totalReps = 0;
    let totalExVolume = 0;
    let hasWeighted = false;
    let bestWeightKg: number | null = null;
    let bestWeightReps: number | null = null;
    let bestWeightDate: string | null = null;
    let bestReps = 0;
    let bestRepsDate: string | null = null;

    for (const s of bucket.sets) {
      const wDate = workoutDateById.get(s.workout_id) ?? '';
      totalReps += s.reps;

      if (s.reps > bestReps) {
        bestReps = s.reps;
        bestRepsDate = wDate || null;
      }

      if (s.weight_kg !== null && s.weight_kg > 0) {
        hasWeighted = true;
        totalExVolume += s.weight_kg * s.reps;
        if (
          bestWeightKg === null ||
          s.weight_kg > bestWeightKg ||
          (s.weight_kg === bestWeightKg && s.reps > (bestWeightReps ?? 0))
        ) {
          bestWeightKg = s.weight_kg;
          bestWeightReps = s.reps;
          bestWeightDate = wDate || null;
        }
      }
    }

    const sortedDates = Array.from(bucket.byDate.keys()).sort();
    const progressionPoints: ExerciseProgressionPoint[] = sortedDates.map((d) => {
      const day = bucket.byDate.get(d)!;
      return {
        date: d,
        label: formatShortDayMonth(d),
        maxWeightKg: day.maxWeightKg,
        maxReps: day.maxReps,
        volumeKg: day.volumeKg > 0 ? Math.round(day.volumeKg) : null,
      };
    });

    const weightedDates = progressionPoints.filter((p) => p.maxWeightKg !== null);
    let weightDeltaKg: number | null = null;
    let weightDeltaText: string | null = null;
    if (weightedDates.length >= 2) {
      const firstW = weightedDates[0].maxWeightKg!;
      const lastW = weightedDates[weightedDates.length - 1].maxWeightKg!;
      weightDeltaKg = Math.round((lastW - firstW) * 10) / 10;
      const sign = weightDeltaKg > 0 ? '+' : '';
      weightDeltaText = `${sign}${formatDecimalDe(weightDeltaKg)} kg`;
    }

    const bestWeightText =
      bestWeightKg !== null
        ? `${formatDecimalDe(bestWeightKg)} kg${bestWeightReps ? ` × ${bestWeightReps}` : ''}`
        : isBodyweight
          ? `${bestReps} Wdh. (KG)`
          : '—';

    exerciseStatsList.push({
      exerciseId,
      name,
      muscleGroup: meta?.muscle_group ?? null,
      equipment: meta?.equipment ?? null,
      isBodyweight,
      workoutCount: bucket.workoutIds.size,
      setCount: bucket.sets.length,
      totalReps,
      bestWeightKg,
      bestWeightReps,
      bestWeightDate,
      bestWeightText,
      bestReps,
      bestRepsDate,
      totalVolumeKg: hasWeighted ? Math.round(totalExVolume * 10) / 10 : null,
      totalVolumeText: formatVolumeKg(hasWeighted ? totalExVolume : null),
      weightDeltaKg,
      weightDeltaText,
      progressionPoints,
      weightSparkline: progressionPoints.map((p) => ({
        key: `w-${exerciseId}-${p.date}`,
        label: p.label,
        value: p.maxWeightKg,
      })),
      repsSparkline: progressionPoints.map((p) => ({
        key: `r-${exerciseId}-${p.date}`,
        label: p.label,
        value: p.maxReps,
      })),
    });

    // Persoenliche Bestleistung: ausschliesslich reale gespeicherte Bestwerte (niemals geschaetztes 1RM)
    if (bestWeightKg !== null && bestWeightDate) {
      personalBests.push({
        exerciseId,
        name,
        isBodyweight,
        valueText: `${formatDecimalDe(bestWeightKg)} kg × ${bestWeightReps ?? 1}`,
        date: bestWeightDate,
        dateText: formatShortDayMonth(bestWeightDate),
      });
    } else if (isBodyweight && bestReps > 0 && bestRepsDate) {
      personalBests.push({
        exerciseId,
        name,
        isBodyweight: true,
        valueText: `${bestReps} Wdh. (Körpergewicht)`,
        date: bestRepsDate,
        dateText: formatShortDayMonth(bestRepsDate),
      });
    }
  }

  exerciseStatsList.sort((a, b) => {
    if (b.workoutCount !== a.workoutCount) return b.workoutCount - a.workoutCount;
    if (b.setCount !== a.setCount) return b.setCount - a.setCount;
    return a.name.localeCompare(b.name, 'de');
  });

  personalBests.sort((a, b) => b.date.localeCompare(a.date));

  // --- D. Muskelgruppen (ausschliesslich hinterlegte muscle_group aus strength_exercises) ---
  const mgAccum = new Map<
    StrengthMuscleGroup,
    { workoutIds: Set<string>; setCount: number; totalReps: number; volumeKg: number; hasWeighted: boolean }
  >();
  for (const mg of STRENGTH_MUSCLE_GROUPS) {
    mgAccum.set(mg, {
      workoutIds: new Set(),
      setCount: 0,
      totalReps: 0,
      volumeKg: 0,
      hasWeighted: false,
    });
  }

  let classifiedSetsTotal = 0;
  for (const s of periodSets) {
    const meta = exerciseMap.get(s.exercise_id);
    if (!meta) continue;
    const acc = mgAccum.get(meta.muscle_group);
    if (!acc) continue;
    classifiedSetsTotal += 1;
    acc.workoutIds.add(s.workout_id);
    acc.setCount += 1;
    acc.totalReps += s.reps;
    if (s.weight_kg !== null && s.weight_kg > 0) {
      acc.hasWeighted = true;
      acc.volumeKg += s.weight_kg * s.reps;
    }
  }

  const allMuscleGroups: MuscleGroupStatsEntry[] = STRENGTH_MUSCLE_GROUPS.map((mg) => {
    const acc = mgAccum.get(mg)!;
    const vol = acc.hasWeighted ? Math.round(acc.volumeKg * 10) / 10 : null;
    return {
      muscleGroup: mg,
      label: MUSCLE_GROUP_LABELS[mg],
      workoutCount: acc.workoutIds.size,
      setCount: acc.setCount,
      totalReps: acc.totalReps,
      volumeKg: vol,
      volumeText: formatVolumeKg(vol),
      setSharePct:
        classifiedSetsTotal > 0 ? Math.round((acc.setCount / classifiedSetsTotal) * 100) : 0,
      volumeSharePct:
        vol !== null && totalVolumeKg !== null && totalVolumeKg > 0
          ? Math.round((vol / totalVolumeKg) * 100)
          : null,
    };
  }).sort((a, b) => {
    if (b.setCount !== a.setCount) return b.setCount - a.setCount;
    return (b.volumeKg ?? 0) - (a.volumeKg ?? 0);
  });

  const activeMuscleGroups = allMuscleGroups.filter((m) => m.setCount > 0);

  return {
    period: input.period,
    periodLabel: periodOption.label,
    hasAnyData: entriesInPeriod.length > 0,
    hasExerciseDetails: periodSets.length > 0,
    frequency,
    volume,
    exercises: {
      topExercises: exerciseStatsList,
      personalBests: personalBests.slice(0, 8),
      trackedExercisesCount: exerciseStatsList.length,
    },
    muscleGroups: {
      all: allMuscleGroups,
      active: activeMuscleGroups,
      topMuscleGroupLabel: activeMuscleGroups[0]?.label ?? null,
    },
  };
}
