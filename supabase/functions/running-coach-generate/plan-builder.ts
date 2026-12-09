import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  buildAerobicEffortHint,
  countConcreteRunDays,
  diffDaysIso,
  ensureEffortGuidanceHint,
  evaluateMarathonGoalReadiness,
  getWeekdayDe,
  reconcileWeeklyKmTextMentions,
  validatePlanBeforeActivation,
  type AerobicPaceContext,
  type MarathonGoalReadinessAssessment,
  type PeriodizationPlanBlueprint,
  type PlanQualityValidationReport,
  type PlanScope,
  type WeekdayDe,
  type WeekPhase,
  type WeekType,
  type WorkoutIntensity,
  type WorkoutType,
} from '../_shared/coach-rules.ts';
import type { CoachInputContext } from './context.ts';
import type { GeneratedCoachResult } from './gemini.ts';

export const MAX_PLAN_CORRECTION_RETRIES = 1;

/**
 * Erstellt die deterministische A-/B-/C-Zielbewertung fuer running-coach-generate
 * inklusive Weitergabe der verifizierten Strava-Wettkampfergebnisse (`raceBenchmarks`).
 */
export function buildCoachGoalAssessment(
  ctx: CoachInputContext,
  blueprint: PeriodizationPlanBlueprint
): MarathonGoalReadinessAssessment {
  const maxTrainingLongRunKm = blueprint.weeks
    .filter((w) => w.weekType !== 'race')
    .reduce((max, w) => Math.max(max, w.targetLongRunKm), 0);

  return evaluateMarathonGoalReadiness({
    profile: {
      goalType: ctx.profile.goalType,
      goalTargetDate: ctx.profile.goalTargetDate,
      goalTargetTimeSec: ctx.profile.goalTargetTimeSec,
      runsPerWeek: ctx.profile.runsPerWeek,
      experienceLevel: ctx.profile.experienceLevel,
    },
    history: {
      avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
      runKmLast7Days: ctx.runningStats.runKmLast7Days,
      longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
      runsLast28Days: ctx.runningStats.runsLast28Days,
      avgRunPaceSecPerKm: ctx.runningStats.avgRunPaceSecPerKm,
    },
    fitnessSignals: {
      vo2Max: ctx.healthStats.latestVo2Max,
      restingHrBpm:
        ctx.healthStats.avgRestingHrBpm7d ?? ctx.healthStats.latestRestingHrBpm,
      latestRestingHrBpm: ctx.healthStats.latestRestingHrBpm,
      avgRestingHrBpm7d: ctx.healthStats.avgRestingHrBpm7d,
      trainingLoad: ctx.healthStats.latestTrainingLoad,
      avgSleepMinutes7d: ctx.healthStats.avgSleepMinutes7d,
      avgStress7d: ctx.healthStats.avgStress7d,
      strengthSessionsLast28Days: ctx.runningStats.strengthSessionsLast28Days,
      profileNotes: ctx.profile.notes,
    },
    raceBenchmarks: ctx.raceBenchmarks,
    weeksRemaining: blueprint.totalWeeks,
    projectedPeakWeeklyKm: blueprint.peakWeeklyKm,
    projectedMaxLongRunKm: maxTrainingLongRunKm,
    currentWeekNumber: 1,
    recovery: ctx.recovery ?? null,
  });
}

export class PlanQualityValidationError extends Error {
  readonly validationErrors: string[];
  readonly attempts: number;

  constructor(validationErrors: string[], attempts: number) {
    const headline =
      validationErrors[0] ?? 'Der erzeugte Trainingsplan hat die Qualitaetspruefung nicht bestanden.';
    super(
      `Der generierte Trainingsplan entsprach nicht den sportlichen Qualitaets- und Konsistenzregeln und wurde nicht aktiviert (${headline}). Bitte versuche es erneut.`
    );
    this.name = 'PlanQualityValidationError';
    this.validationErrors = validationErrors;
    this.attempts = attempts;
  }
}

/**
 * Erzeugt einen KI-Trainingsplan und prueft ihn serverseitig VOR jeder Speicherung oder Aktivierung.
 * Bei Verstoss gegen Qualitaets- oder Konsistenzregeln erfolgt hoechstens EIN begrenzter
 * Korrektur-Wiederholungsversuch (kein Endlos-Loop). Bleibt der Plan ungueltig, wird ein
 * klarer Fehler geworfen und kein bestehender aktiver Plan veraendert.
 */
export async function generateValidatedCoachPlanWithBoundedRetry(params: {
  ctx: CoachInputContext;
  blueprint: PeriodizationPlanBlueprint;
  goalAssessment?: MarathonGoalReadinessAssessment;
  generateFn: (
    ctx: CoachInputContext,
    blueprint: PeriodizationPlanBlueprint,
    correctionFeedback?: string[],
    goalAssessment?: MarathonGoalReadinessAssessment
  ) => Promise<GeneratedCoachResult>;
  maxRetries?: number;
}): Promise<{
  generated: GeneratedCoachResult;
  validation: PlanQualityValidationReport;
  attempts: number;
}> {
  const maxRetries = Math.max(0, Math.min(1, params.maxRetries ?? MAX_PLAN_CORRECTION_RETRIES));
  let feedback: string[] | undefined;
  let lastReport: PlanQualityValidationReport | null = null;
  let attempts = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    attempts = attempt + 1;
    const generated = await params.generateFn(
      params.ctx,
      params.blueprint,
      feedback,
      params.goalAssessment
    );

    const week1Bp = params.blueprint.weeks[0];
    const week1SumKm =
      Math.round(
        (week1Bp
          ? generated.weeklyPlan.days.filter(
              (d) => d.date >= week1Bp.startDate && d.date <= week1Bp.endDate
            )
          : generated.weeklyPlan.days
        ).reduce((sum, d) => sum + d.targetDistanceKm, 0) * 10
      ) / 10;
    const candidatePeakKm =
      Math.round(Math.max(params.blueprint.peakWeeklyKm, week1SumKm) * 10) / 10;
    const candidateTransitionHint = params.blueprint.transitionPeriod
      ? ` ${params.blueprint.transitionPeriod.summaryDe}`
      : '';
    const candidatePlanSummary =
      params.blueprint.planScope === 'marathon_block'
        ? `${params.blueprint.totalWeeks}-Wochen-Aufbau auf Basis deiner echten Trainingshistorie (Start ${week1SumKm.toFixed(1).replace('.', ',')} km/Wo., Spitze ca. ${candidatePeakKm.toFixed(1).replace('.', ',')} km/Wo.).${candidateTransitionHint} ${generated.weeklyPlan.summary}`
        : generated.weeklyPlan.summary;

    const report = validatePlanBeforeActivation({
      blueprint: params.blueprint,
      profile: {
        goalType: params.ctx.profile.goalType,
        goalTargetDate: params.ctx.profile.goalTargetDate,
        goalTargetTimeSec: params.ctx.profile.goalTargetTimeSec,
        runsPerWeek: params.ctx.profile.runsPerWeek,
        experienceLevel: params.ctx.profile.experienceLevel,
      },
      history: {
        avgWeeklyRunKm4Weeks: params.ctx.runningStats.avgWeeklyRunKm4Weeks,
        runKmLast7Days: params.ctx.runningStats.runKmLast7Days,
        longestRunKmLast8Weeks: params.ctx.runningStats.longestRunKmLast8Weeks,
        runsLast28Days: params.ctx.runningStats.runsLast28Days,
        avgRunPaceSecPerKm: params.ctx.runningStats.avgRunPaceSecPerKm,
      },
      unavailableMetrics: params.ctx.unavailableMetrics,
      raceBenchmarks: params.ctx.raceBenchmarks,
      daily: generated.daily,
      weeklyPlan: generated.weeklyPlan,
      planSummary: candidatePlanSummary,
    });

    if (report.isValid) {
      return { generated, validation: report, attempts };
    }

    lastReport = report;
    feedback = report.errors;
    console.warn(
      `[running-coach-generate] Qualitaetspruefung Versuch ${attempts} fehlgeschlagen:`,
      report.errors.join(' | ')
    );
  }

  throw new PlanQualityValidationError(lastReport?.errors ?? [], attempts);
}

export type GeneratePlanMode = 'preview' | 'activate';

export interface GeneratePlanRequestInput {
  planScope: PlanScope;
  totalWeeks?: number;
  mode?: GeneratePlanMode;
  /** Optionales Wettkampfdatum YYYY-MM-DD (Vorschau oder explizites Ziel; Profil-Datum bleibt Standard). */
  targetDate?: string;
  /** Optionaler geplanter Trainingsbeginn YYYY-MM-DD (>= heute, z. B. Montag 2026-11-30). */
  startDate?: string;
  /** Phase 4.3.19: Ausdrueckliche Nutzerentscheidung, alte W01 zu ueberspringen (alte W02 -> neue W01, 19 Wochen). */
  skipInitialPartialWeek?: boolean;
  /** Optionaler Event-Name (z. B. "Vienna City Marathon 2027"). */
  eventName?: string;
  /** Optionaler zuvor geprüfter Vorschau-Entwurf zur direkten Aktivierung nach erneuter Server-Pruefung. */
  approvedPreview?: unknown;
}

export interface TrainingPlanInsertRow {
  user_id: string;
  status: 'active' | 'completed' | 'archived';
  plan_scope: PlanScope;
  start_date: string;
  end_date: string;
  total_weeks: number;
  title: string;
  summary: string;
  goal_type: CoachInputContext['profile']['goalType'];
  goal_target_date: string | null;
  goal_target_time_sec: number | null;
  runs_per_week: number;
  peak_weekly_km: number;
  source_recommendation_id: string | null;
}

export interface TrainingPlanWeekInsertRow {
  plan_id: string;
  user_id: string;
  week_number: number;
  start_date: string;
  end_date: string;
  phase: WeekPhase;
  week_type: WeekType;
  target_weekly_km: number;
  target_run_days: number;
  target_long_run_km: number;
  focus_summary: string;
  is_detailed_generated: boolean;
}

export interface TrainingPlanSessionInsertRow {
  plan_id: string;
  week_id: string;
  user_id: string;
  session_date: string;
  weekday: WeekdayDe;
  title: string;
  workout_type: WorkoutType;
  workout_type_label: string;
  intensity: WorkoutIntensity;
  target_duration_min: number;
  target_distance_km: number;
  target_pace_range: string;
  target_hr_hint: string | null;
  notes: string | null;
  plan_locked: boolean;
  status: 'open' | 'rest';
  completion_source: null;
  sync_uncertain: boolean;
  status_reason: string;
}

export interface PreparedAdaptivePlanPayload {
  planRow: TrainingPlanInsertRow;
  weekRowsWithoutPlanId: Omit<TrainingPlanWeekInsertRow, 'plan_id'>[];
  week1SessionsWithoutIds: Omit<TrainingPlanSessionInsertRow, 'plan_id' | 'week_id'>[];
}

export interface PersistedAdaptivePlanResult {
  plan: Record<string, unknown>;
  weeks: Record<string, unknown>[];
  currentWeekSessions: Record<string, unknown>[];
  dailyRecommendation: Record<string, unknown> | null;
  weeklyRecommendation: Record<string, unknown> | null;
}

/**
 * Validiert den optionalen JSON-Request-Body von running-coach-generate serverseitig.
 * Ohne Body oder mit `{}` bleibt der bestehende Wochenmodus (`planScope: 'weekly'`) aktiv.
 */
export function parseGenerateRequestBody(rawText: string): GeneratePlanRequestInput {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return { planScope: 'weekly' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('Ungueltiger JSON-Request-Body.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Request-Body muss ein JSON-Objekt sein.');
  }

  const body = parsed as Record<string, unknown>;
  let planScope: PlanScope = 'weekly';

  if (body.planScope !== undefined && body.planScope !== null) {
    if (body.planScope !== 'weekly' && body.planScope !== 'marathon_block') {
      throw new Error('planScope muss "weekly" oder "marathon_block" sein.');
    }
    planScope = body.planScope;
  }

  let totalWeeks: number | undefined;
  if (body.totalWeeks !== undefined && body.totalWeeks !== null) {
    if (typeof body.totalWeeks !== 'number' || !Number.isInteger(body.totalWeeks)) {
      throw new Error('totalWeeks muss eine ganze Zahl zwischen 8 und 20 sein.');
    }
    if (planScope === 'marathon_block' && (body.totalWeeks < 8 || body.totalWeeks > 20)) {
      throw new Error('totalWeeks muss fuer einen Marathonblock zwischen 8 und 20 Wochen liegen.');
    }
    if (planScope === 'weekly' && body.totalWeeks !== 1) {
      throw new Error('Im Wochenmodus (planScope = "weekly") darf totalWeeks nur 1 oder leer sein.');
    }
    totalWeeks = body.totalWeeks;
  }

  let mode: GeneratePlanMode | undefined;
  if (body.mode !== undefined && body.mode !== null) {
    if (body.mode !== 'preview' && body.mode !== 'activate') {
      throw new Error('mode muss "preview" oder "activate" sein.');
    }
    mode = body.mode;
  }

  let targetDate: string | undefined;
  if (body.targetDate !== undefined && body.targetDate !== null && body.targetDate !== '') {
    if (typeof body.targetDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.targetDate.trim())) {
      throw new Error('targetDate muss im Format YYYY-MM-DD angegeben werden.');
    }
    targetDate = body.targetDate.trim();
  }

  let startDate: string | undefined;
  if (body.startDate !== undefined && body.startDate !== null && body.startDate !== '') {
    if (typeof body.startDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.startDate.trim())) {
      throw new Error('startDate muss im Format YYYY-MM-DD angegeben werden.');
    }
    startDate = body.startDate.trim();
  }

  let eventName: string | undefined;
  if (body.eventName !== undefined && body.eventName !== null && body.eventName !== '') {
    if (typeof body.eventName !== 'string') {
      throw new Error('eventName muss ein Text sein.');
    }
    const clean = body.eventName.trim().slice(0, 120);
    if (clean.length > 0) eventName = clean;
  }

  let skipInitialPartialWeek: boolean | undefined;
  if (body.skipInitialPartialWeek !== undefined && body.skipInitialPartialWeek !== null) {
    if (typeof body.skipInitialPartialWeek !== 'boolean') {
      throw new Error('skipInitialPartialWeek muss ein Boolean sein.');
    }
    skipInitialPartialWeek = body.skipInitialPartialWeek;
  }

  const result: GeneratePlanRequestInput = { planScope, totalWeeks };
  if (mode !== undefined) result.mode = mode;
  if (targetDate !== undefined) result.targetDate = targetDate;
  if (startDate !== undefined) result.startDate = startDate;
  if (skipInitialPartialWeek !== undefined) result.skipInitialPartialWeek = skipInitialPartialWeek;
  if (eventName !== undefined) result.eventName = eventName;
  if (body.approvedPreview !== undefined && body.approvedPreview !== null) {
    result.approvedPreview = body.approvedPreview;
  }
  return result;
}

function clampText(value: string, fallback: string, maxLen: number): string {
  const trimmed = value.trim();
  return (trimmed.length > 0 ? trimmed : fallback).slice(0, maxLen);
}

/**
 * Bereitet die exakt DB-konformen Datensaetze fuer training_plans, training_plan_weeks
 * und die konkreten Einheiten der aktuellen Woche 1 (training_plan_sessions) vor.
 *
 * Prueft saemtliche Phase-9.1-Invarianten bereits vor jedem Datenbankzugriff:
 * - Keine vergangenen Einheiten in Woche 1 (session_date >= todayVienna).
 * - Jede Einheit liegt strikt innerhalb [week1.startDate, week1.endDate].
 * - goal_target_time_sec stammt ausschliesslich aus dem Nutzerprofil (sonst NULL).
 * - completion_source ist bei offenen/Ruhetag-Einheiten zwingend NULL.
 */
export function prepareAdaptivePlanPayload(params: {
  userId: string;
  ctx: CoachInputContext;
  blueprint: PeriodizationPlanBlueprint;
  generated: GeneratedCoachResult;
}): PreparedAdaptivePlanPayload {
  const { userId, ctx, blueprint, generated } = params;

  if (blueprint.weeks.length === 0 || blueprint.weeks.length > 30) {
    throw new Error('Ungueltige Wochenanzahl im Periodisierungsplan.');
  }

  const week1 = blueprint.weeks[0];
  if (diffDaysIso(week1.startDate, ctx.todayDateVienna) < 0) {
    throw new Error('Woche 1 darf nicht vor dem heutigen Datum (Europe/Vienna) beginnen.');
  }

  // Konkrete Tageseinheiten ausschliesslich fuer Woche 1 (session_date innerhalb [week1.startDate, week1.endDate])
  const week1Days = generated.weeklyPlan.days.filter(
    (day) =>
      diffDaysIso(day.date, ctx.todayDateVienna) >= 0 &&
      day.date >= week1.startDate &&
      day.date <= week1.endDate
  );

  if (week1Days.length === 0) {
    throw new Error('Fuer Woche 1 konnten keine gueltigen Trainingseinheiten ab heute erzeugt werden.');
  }

  // Pruefen auf eindeutige Daten innerhalb von Woche 1
  const seenDates = new Set<string>();
  const week1SessionsWithoutIds: Omit<TrainingPlanSessionInsertRow, 'plan_id' | 'week_id'>[] = [];

  const hasElevatedLoadSignals =
    (typeof ctx.healthStats.latestRestingHrBpm === 'number' &&
      typeof ctx.healthStats.avgRestingHrBpm7d === 'number' &&
      ctx.healthStats.latestRestingHrBpm - ctx.healthStats.avgRestingHrBpm7d >= 5) ||
    (typeof ctx.healthStats.avgSleepMinutes7d === 'number' &&
      ctx.healthStats.avgSleepMinutes7d > 0 &&
      ctx.healthStats.avgSleepMinutes7d < 390) ||
    (typeof ctx.healthStats.avgStress7d === 'number' && ctx.healthStats.avgStress7d >= 55);

  const aerobicContext: AerobicPaceContext = {
    avgRunHrBpm: ctx.runningStats.avgRunHrBpm,
    restingHrBpm:
      ctx.healthStats.avgRestingHrBpm7d ?? ctx.healthStats.latestRestingHrBpm,
    hasElevatedLoadSignals,
    avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
    longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
    raceBenchmarks: ctx.raceBenchmarks,
  };

  for (const day of week1Days) {
    if (seenDates.has(day.date)) {
      throw new Error(`Doppeltes Trainingsdatum (${day.date}) in Woche 1 erkannt.`);
    }
    seenDates.add(day.date);

    const isRest = day.workoutType === 'rest';
    const isNonRun =
      isRest || day.workoutType === 'strength' || day.workoutType === 'cross_training';
    const isToday = day.date === ctx.todayDateVienna;
    const defaultHrHint = isNonRun
      ? null
      : buildAerobicEffortHint(day.workoutType, aerobicContext);

    week1SessionsWithoutIds.push({
      user_id: userId,
      session_date: day.date,
      weekday: getWeekdayDe(day.date),
      title: clampText(day.title, isRest ? 'Ruhetag' : 'Lauftraining', 180),
      workout_type: day.workoutType,
      workout_type_label: clampText(day.workoutTypeLabel, isRest ? 'Ruhetag' : 'Lauf', 80),
      intensity: isRest ? 'rest' : day.intensity,
      target_duration_min: isRest
        ? 0
        : Math.max(0, Math.min(600, Math.round(day.targetDurationMin))),
      target_distance_km: isNonRun
        ? 0
        : Math.round(Math.max(0, Math.min(100, day.targetDistanceKm)) * 10) / 10,
      target_pace_range: isNonRun
        ? 'Kein Tempo-Ziel'
        : clampText(day.targetPaceRange, 'Lockeres Gespraechstempo', 80),
      target_hr_hint: isNonRun
        ? null
        : isToday
          ? ensureEffortGuidanceHint(generated.daily.targetHrHint, day.workoutType, aerobicContext)
          : defaultHrHint,
      notes: day.notes.trim() ? day.notes.trim().slice(0, 400) : null,
      plan_locked: false,
      status: isRest ? 'rest' : 'open',
      completion_source: null,
      sync_uncertain: false,
      status_reason: isRest
        ? 'Geplanter Ruhetag zur Regeneration.'
        : isToday
          ? 'Fuer heute geplant.'
          : 'Geplante kommende Einheit.',
    });
  }

  // Woche-1-Kennzahlen konsistent aus den tatsaechlich generierten Woche-1-Einheiten ableiten
  const week1PlannedKm =
    Math.round(
      week1SessionsWithoutIds.reduce((sum, s) => sum + s.target_distance_km, 0) * 10
    ) / 10;
  const week1PlannedRunDays = countConcreteRunDays(
    week1SessionsWithoutIds.map((s) => ({
      workoutType: s.workout_type,
      targetDistanceKm: s.target_distance_km,
    })),
    week1.weekType
  );
  const week1LongestRunKm =
    Math.round(
      week1SessionsWithoutIds.reduce(
        (max, s) => (s.target_distance_km > max ? s.target_distance_km : max),
        0
      ) * 10
    ) / 10;

  const weekRowsWithoutPlanId: Omit<TrainingPlanWeekInsertRow, 'plan_id'>[] = blueprint.weeks.map(
    (w, idx) => {
      const isWeek1 = idx === 0;
      return {
        user_id: userId,
        week_number: w.weekNumber,
        start_date: w.startDate,
        end_date: w.endDate,
        phase: w.phase,
        week_type: w.weekType,
        target_weekly_km: isWeek1 ? week1PlannedKm : w.targetWeeklyKm,
        target_run_days: isWeek1 ? week1PlannedRunDays : w.targetRunDays,
        target_long_run_km: isWeek1 ? week1LongestRunKm : w.targetLongRunKm,
        focus_summary: clampText(w.focusSummary, 'Strukturierte Trainingswoche.', 500),
        is_detailed_generated: isWeek1,
      };
    }
  );

  // Spitzenwoche konsistent ueber alle tatsaechlichen Trainingswochen (exkl. Wettkampfwoche) berechnen
  const effectivePeakKm =
    Math.round(
      Math.max(
        blueprint.peakWeeklyKm,
        week1PlannedKm,
        ...weekRowsWithoutPlanId
          .filter((w) => w.week_type !== 'race')
          .map((w) => w.target_weekly_km)
      ) * 10
    ) / 10;

  const planTitle =
    blueprint.planScope === 'marathon_block'
      ? clampText(
          blueprint.eventName
            ? `${blueprint.eventName} (${blueprint.totalWeeks} Wochen)`
            : `${blueprint.totalWeeks}-Wochen-Marathonplan (${ctx.profile.runsPerWeek}x/Woche)`,
          'Persoenlicher Marathon-Trainingsplan',
          200
        )
      : clampText(generated.weeklyPlan.title, 'Dein 7-Tage-Laufplan', 200);

  const transitionHint = blueprint.transitionPeriod ? ` ${blueprint.transitionPeriod.summaryDe}` : '';
  // WICHTIG (Phase 10.2): Immer tatsaechliche Woche-1-Summe (week1PlannedKm) und konsistente Spitze verwenden!
  // Zusaetzlich synchronisieren wir eventuelle widerspruechliche Wochen-km-Nennungen im KI-Summary-Text.
  const syncedWeeklySummary = reconcileWeeklyKmTextMentions(
    generated.weeklyPlan.summary,
    week1PlannedKm,
    week1.targetWeeklyKm
  );
  const planSummary =
    blueprint.planScope === 'marathon_block'
      ? clampText(
          `${blueprint.totalWeeks}-Wochen-Aufbau auf Basis deiner echten Trainingshistorie (Start ${week1PlannedKm.toFixed(1).replace('.', ',')} km/Wo., Spitze ca. ${effectivePeakKm.toFixed(1).replace('.', ',')} km/Wo.).${transitionHint} ${syncedWeeklySummary}`,
          syncedWeeklySummary,
          2000
        )
      : clampText(
          syncedWeeklySummary,
          'Individueller 7-Tage-Plan abgestimmt auf dein Laufziel und deine realen Daten.',
          2000
        );

  const planRow: TrainingPlanInsertRow = {
    user_id: userId,
    // Wird im ersten Schritt als 'archived' gestaged und erst nach vollstaendiger Anlage aktiviert!
    status: 'archived',
    plan_scope: blueprint.planScope,
    start_date: blueprint.startDate,
    end_date: blueprint.endDate,
    total_weeks: blueprint.totalWeeks,
    title: planTitle,
    summary: planSummary,
    goal_type: ctx.profile.goalType,
    goal_target_date: blueprint.raceDate ?? ctx.profile.goalTargetDate,
    // WICHTIG: Niemals eine Zielzeit erfinden oder Sub-4h annehmen!
    goal_target_time_sec: ctx.profile.goalTargetTimeSec,
    runs_per_week: ctx.profile.runsPerWeek,
    peak_weekly_km: effectivePeakKm,
    source_recommendation_id: null,
  };

  return {
    planRow,
    weekRowsWithoutPlanId,
    week1SessionsWithoutIds,
  };
}

/**
 * Speichert den neuen Plan inkl. aller Wochen, Woche-1-Einheiten und Empfehlungen
 * mittels sicherem Staged-Activation-Verfahren mit kompensierendem Rollback:
 *
 * 1. Der neue Plan wird zunaechst mit `status = 'archived'` angelegt, sodass ein
 *    bestehender aktiver Plan waehrend des Aufbaus komplett unberuehrt bleibt.
 * 2. Alle Wochen (`training_plan_weeks`) und Woche-1-Einheiten (`training_plan_sessions`)
 *    werden eingefuegt. Bei jedem Fehler loescht ein Rollback (`ON DELETE CASCADE`)
 *    die halbfertige Anlage rueckstandslos – der bisherige aktive Plan und bestehende
 *    Empfehlungen bleiben 100 % erhalten.
 * 3. Erst nach vollstaendigem Aufbau werden die kompatiblen Zeilen in
 *    `running_coach_recommendations` aktualisiert, offene `pending`-Vorschlaege des alten
 *    Plans mit `status = 'expired'` + `resolved_at` geschlossen, der alte Plan archiviert
 *    und der neue Plan atomar auf `status = 'active'` geschaltet.
 */
export async function persistAdaptivePlanSafely(params: {
  adminClient: SupabaseClient;
  userId: string;
  prepared: PreparedAdaptivePlanPayload;
  recommendationDate: string;
  modelName: string;
  generated: GeneratedCoachResult;
  dataContextSummary: Record<string, unknown>;
}): Promise<PersistedAdaptivePlanResult> {
  const {
    adminClient,
    userId,
    prepared,
    recommendationDate,
    modelName,
    generated,
    dataContextSummary,
  } = params;

  let stagedPlanId: string | null = null;
  let archivedOldPlanId: string | null = null;

  const cleanupStagedPlan = async () => {
    if (!stagedPlanId) return;
    await adminClient.from('training_plans').delete().eq('id', stagedPlanId).eq('user_id', userId);
  };

  try {
    // Schritt 1: Neuen Plan zunaechst inaktiv ('archived') anlegen -> alter aktiver Plan bleibt geschuetzt
    const { data: insertedPlan, error: planInsertError } = await adminClient
      .from('training_plans')
      .insert(prepared.planRow)
      .select('*')
      .single();

    if (planInsertError || !insertedPlan) {
      console.error('[running-coach-generate] training_plans Insert fehlgeschlagen:', planInsertError?.code);
      throw new Error('Neuer Trainingsplan konnte nicht vorbereitet werden.');
    }

    stagedPlanId = String(insertedPlan.id);

    // Schritt 2: Alle Periodisierungs-Wochen einfuegen
    const weekInserts: TrainingPlanWeekInsertRow[] = prepared.weekRowsWithoutPlanId.map((w) => ({
      ...w,
      plan_id: stagedPlanId!,
    }));

    const { data: insertedWeeks, error: weeksInsertError } = await adminClient
      .from('training_plan_weeks')
      .insert(weekInserts)
      .select('*')
      .order('week_number', { ascending: true });

    if (weeksInsertError || !insertedWeeks || insertedWeeks.length !== weekInserts.length) {
      console.error('[running-coach-generate] training_plan_weeks Insert fehlgeschlagen:', weeksInsertError?.code);
      throw new Error('Trainingswochen konnten nicht gespeichert werden.');
    }

    const week1Row = insertedWeeks.find((w) => Number(w.week_number) === 1);
    if (!week1Row) {
      throw new Error('Woche 1 konnte nach dem Speichern nicht zugeordnet werden.');
    }

    // Schritt 3: Konkrete Trainingseinheiten fuer Woche 1 einfuegen
    const sessionInserts: TrainingPlanSessionInsertRow[] = prepared.week1SessionsWithoutIds.map(
      (s) => ({
        ...s,
        plan_id: stagedPlanId!,
        week_id: String(week1Row.id),
      })
    );

    const { data: insertedSessions, error: sessionsInsertError } = await adminClient
      .from('training_plan_sessions')
      .insert(sessionInserts)
      .select('*')
      .order('session_date', { ascending: true });

    if (
      sessionsInsertError ||
      !insertedSessions ||
      insertedSessions.length !== sessionInserts.length
    ) {
      console.error(
        '[running-coach-generate] training_plan_sessions Insert fehlgeschlagen:',
        sessionsInsertError?.code
      );
      throw new Error('Trainingseinheiten fuer Woche 1 konnten nicht gespeichert werden.');
    }

    // Schritt 4: Vorhandenen aktiven Plan ermitteln, offene Vorschlaege sauber schliessen und archivieren
    const { data: existingActivePlan, error: activeFetchError } = await adminClient
      .from('training_plans')
      .select('id')
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle();

    if (activeFetchError) {
      console.error('[running-coach-generate] Aktiver Plan nicht abrufbar:', activeFetchError.code);
      throw new Error('Bestehender aktiver Plan konnte nicht geprueft werden.');
    }

    const nowIso = new Date().toISOString();

    if (existingActivePlan?.id) {
      const oldPlanId = String(existingActivePlan.id);

      // Offene Anpassungsvorschlaege des alten Plans mit resolved_at auf 'expired' setzen (DB-CHECK!)
      const { error: expireError } = await adminClient
        .from('training_plan_adaptations')
        .update({
          status: 'expired',
          resolved_at: nowIso,
        })
        .eq('plan_id', oldPlanId)
        .eq('user_id', userId)
        .eq('status', 'pending');

      if (expireError) {
        console.error(
          '[running-coach-generate] Offene Vorschlaege konnten nicht geschlossen werden:',
          expireError.code
        );
        throw new Error('Offene Anpassungsvorschlaege des alten Plans konnten nicht aktualisiert werden.');
      }

      const { error: archiveError } = await adminClient
        .from('training_plans')
        .update({ status: 'archived' })
        .eq('id', oldPlanId)
        .eq('user_id', userId)
        .eq('status', 'active');

      if (archiveError) {
        console.error('[running-coach-generate] Alter Plan nicht archivierbar:', archiveError.code);
        throw new Error('Bestehender aktiver Plan konnte nicht archiviert werden.');
      }

      archivedOldPlanId = oldPlanId;
    }

    // Schritt 5: Den fertig vorbereiteten neuen Plan aktivieren
    const { data: activatedPlan, error: activateError } = await adminClient
      .from('training_plans')
      .update({
        status: 'active',
      })
      .eq('id', stagedPlanId)
      .eq('user_id', userId)
      .select('*')
      .single();

    if (activateError || !activatedPlan) {
      console.error('[running-coach-generate] Plan-Aktivierung fehlgeschlagen:', activateError?.code);
      throw new Error('Neuer Trainingsplan konnte nicht aktiviert werden.');
    }

    // Schritt 6: Erst nach erfolgreicher Aktivierung bestehende Empfehlungstabelle (daily + weekly_plan)
    // kompatibel aktualisieren und source_recommendation_id verknuepfen
    const recRowsToUpsert = [
      {
        user_id: userId,
        recommendation_date: recommendationDate,
        kind: 'daily',
        title: generated.daily.title,
        summary: generated.daily.summary,
        workout_json: generated.daily,
        data_context_summary: dataContextSummary,
        model_name: modelName,
      },
      {
        user_id: userId,
        recommendation_date: recommendationDate,
        kind: 'weekly_plan',
        title: generated.weeklyPlan.title,
        summary: generated.weeklyPlan.summary,
        workout_json: generated.weeklyPlan,
        data_context_summary: dataContextSummary,
        model_name: modelName,
      },
    ];

    const { data: savedRecRows, error: recUpsertError } = await adminClient
      .from('running_coach_recommendations')
      .upsert(recRowsToUpsert, { onConflict: 'user_id,recommendation_date,kind' })
      .select(
        'id, recommendation_date, kind, title, summary, workout_json, data_context_summary, model_name, created_at, updated_at'
      );

    if (recUpsertError) {
      console.error('[running-coach-generate] Empfehlungen-Upsert fehlgeschlagen:', recUpsertError.code);
      throw new Error('Empfehlungen konnten nicht in Supabase gespeichert werden.');
    }

    const dailyRec = savedRecRows?.find((r) => r.kind === 'daily') ?? null;
    const weeklyRec = savedRecRows?.find((r) => r.kind === 'weekly_plan') ?? null;

    let finalPlan = activatedPlan as Record<string, unknown>;
    if (weeklyRec?.id) {
      const { data: linkedPlan } = await adminClient
        .from('training_plans')
        .update({ source_recommendation_id: String(weeklyRec.id) })
        .eq('id', stagedPlanId)
        .eq('user_id', userId)
        .select('*')
        .single();
      if (linkedPlan) {
        finalPlan = linkedPlan as Record<string, unknown>;
      }
    }

    return {
      plan: finalPlan,
      weeks: insertedWeeks as Record<string, unknown>[],
      currentWeekSessions: insertedSessions as Record<string, unknown>[],
      dailyRecommendation: (dailyRec as Record<string, unknown> | null) ?? null,
      weeklyRecommendation: (weeklyRec as Record<string, unknown> | null) ?? null,
    };
  } catch (err) {
    // Kompensierendes Rollback: halbfertigen Staged-Plan per ON DELETE CASCADE entfernen
    await cleanupStagedPlan();

    // Falls der alte Plan bereits archiviert wurde, bevor die Aktivierung scheiterte, wiederherstellen
    if (archivedOldPlanId) {
      await adminClient
        .from('training_plans')
        .update({ status: 'active' })
        .eq('id', archivedOldPlanId)
        .eq('user_id', userId)
        .eq('status', 'archived');
    }

    throw err;
  }
}
