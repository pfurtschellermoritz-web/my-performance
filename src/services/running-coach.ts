import { supabase } from '@/lib/supabase';
import {
  buildHrvCoachContext,
  type HrvCoachContext,
  type HrvDataset,
} from '@/services/hrv-analytics';
import {
  FEELING_LEVEL_LABELS,
  SORENESS_LEVEL_LABELS,
  type RecoveryCheckInRow,
} from '@/services/recovery-checkins';
import type {
  RecoveryEvaluationResult,
  SafeTrainingIntensity,
} from '@/services/recovery-engine';
import { getTodayIsoVienna } from '@/services/strava';

export type CoachGoalType =
  | '5k'
  | '10k'
  | 'half_marathon'
  | 'marathon'
  | 'general_fitness';

export type CoachExperienceLevel = 'beginner' | 'intermediate' | 'advanced';

export type CoachPlanScope = 'weekly' | 'marathon_block';

export type CoachWeekPhase = 'base' | 'build' | 'peak' | 'taper' | 'race' | 'recovery';
export type CoachWeekType = 'build' | 'recovery' | 'peak' | 'taper' | 'race';

export type CoachWorkoutType =
  | 'easy_run'
  | 'tempo'
  | 'intervals'
  | 'long_run'
  | 'recovery_run'
  | 'strength'
  | 'rest'
  | 'cross_training';

export type CoachIntensity = 'rest' | 'low' | 'moderate' | 'high';
export type CoachSessionStatus = 'open' | 'completed' | 'missed' | 'rest';
export type CoachCompletionSource = 'strava' | 'manual';

export type CoachAdaptationStatus = 'pending' | 'accepted' | 'rejected' | 'expired';
export type CoachAdaptationTriggerType =
  | 'missed_session'
  | 'higher_load'
  | 'lower_load'
  | 'unplanned_activity'
  | 'recovery_signal'
  | 'late_sync_reconcile'
  | 'manual_review';

export interface RunningCoachProfileRow {
  user_id: string;
  goal_type: CoachGoalType;
  goal_target_date: string | null; // YYYY-MM-DD
  goal_target_time_sec: number | null;
  runs_per_week: number;
  experience_level: CoachExperienceLevel;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface RunningCoachProfileInput {
  goal_type: CoachGoalType;
  goal_target_date: string | null;
  goal_target_time_sec: number | null;
  runs_per_week: number;
  experience_level: CoachExperienceLevel;
  notes: string | null;
}

export interface DailyRecommendationWorkout {
  title: string;
  summary: string;
  workoutType: CoachWorkoutType;
  workoutTypeLabel: string;
  intensity: CoachIntensity;
  targetDurationMin: number;
  targetDistanceKm: number;
  targetPaceRange: string;
  targetHrHint: string;
  reasoning: string[];
  dataLimitationsNote: string;
}

export interface WeeklyPlanDay {
  dayOffset: number;
  date: string;
  weekday: string;
  title: string;
  workoutType: CoachWorkoutType;
  workoutTypeLabel: string;
  intensity: CoachIntensity;
  targetDurationMin: number;
  targetDistanceKm: number;
  targetPaceRange: string;
  notes: string;
}

export interface WeeklyPlanWorkout {
  title: string;
  summary: string;
  plannedWeeklyKm: number;
  plannedRunDays: number;
  days: WeeklyPlanDay[];
  dataLimitationsNote: string;
}

export interface CoachRecoveryCheckInContext {
  isSubjectiveUserInput: true;
  hasCheckIn: boolean;
  metricDate: string | null;
  feelingLevel: 1 | 2 | 3 | 4 | 5 | null;
  feelingLabel: string | null;
  sorenessLevel: 0 | 1 | 2 | 3 | null;
  sorenessLabel: string | null;
  hasPain: boolean;
  painArea: string | null;
  feelsSick: boolean;
  notes: string | null;
  safetyOverrideActive: boolean;
  recommendedIntensity: SafeTrainingIntensity;
  coachSafetyGuidance: string;
}

export interface CoachBackendRecoverySummary {
  score: number | null;
  status: string;
  confidence: string;
  coveragePct: number;
  recommendedMaxIntensity: string;
  hrvBaselineStatus: string;
  hasTodayCheckIn: boolean;
  safetyOverrideActive: boolean;
}

export interface CoachDataContextSummary {
  generatedForDate?: string;
  stravaActivitiesAnalyzed?: number;
  runsLast28Days?: number;
  runKmLast28Days?: number;
  avgWeeklyRunKm4Weeks?: number;
  avgRunPaceFormatted?: string | null;
  daysSinceLastRun?: number | null;
  healthDaysAnalyzed?: number;
  latestHealthDate?: string | null;
  latestSleepMinutes?: number | null;
  latestRestingHrBpm?: number | null;
  latestTrainingLoad?: number | null;
  latestVo2Max?: number | null;
  hrv?: HrvCoachContext;
  recoveryCheckIn?: CoachRecoveryCheckInContext;
  recoverySummary?: CoachBackendRecoverySummary;
  unavailableMetrics?: string[];
}

/**
 * Bereitet subjektive Recovery Check-in-Angaben strukturiert fuer den KI-Laufcoach auf.
 * Ausdruecklich als subjektive Benutzereingabe gekennzeichnet; keine medizinischen Diagnosen;
 * bei Schmerzen oder Krankheit niemals intensives Training empfehlen.
 */
export function buildRunningCoachCheckInContext(
  row: RecoveryCheckInRow | null,
  evaluation?: RecoveryEvaluationResult | null
): CoachRecoveryCheckInContext {
  if (!row) {
    return {
      isSubjectiveUserInput: true,
      hasCheckIn: false,
      metricDate: null,
      feelingLevel: null,
      feelingLabel: null,
      sorenessLevel: null,
      sorenessLabel: null,
      hasPain: false,
      painArea: null,
      feelsSick: false,
      notes: null,
      safetyOverrideActive: Boolean(evaluation?.safetyOverride.active),
      recommendedIntensity: evaluation?.recommendedIntensity ?? 'unknown',
      coachSafetyGuidance:
        'Kein subjektiver Tages-Check-in vorhanden. Fehlender Check-in darf nicht als gutes Befinden interpretiert werden.',
    };
  }

  const feelingLabel = FEELING_LEVEL_LABELS[row.feeling_level];
  const sorenessLabel = SORENESS_LEVEL_LABELS[row.soreness_level];
  const requiresRest = row.has_pain || row.feels_sick;
  const requiresLow = !requiresRest && (row.soreness_level >= 2 || row.feeling_level <= 2);

  const recommendedIntensity: SafeTrainingIntensity = requiresRest
    ? 'rest'
    : requiresLow
      ? 'low'
      : evaluation?.recommendedIntensity ?? 'unknown';

  const coachSafetyGuidance = requiresRest
    ? 'Subjektive Benutzereingabe meldet Schmerzen oder Krankheitsgefühl: Kein intensives Training empfehlen (Intensität REST), keine medizinische Diagnose stellen und den aktiven Marathonplan nicht automatisch verändern.'
    : requiresLow
      ? 'Subjektive Benutzereingabe meldet deutlichen Muskelkater oder gedrücktes Befinden: Maximal niedrige Trainingsintensität (LOW) empfehlen, keine medizinische Diagnose stellen.'
      : 'Subjektive Benutzereingabe ohne Schmerzen oder Krankheitsgefühl; normale Einordnung im Rahmen der Recovery- und Trainingsdaten (keine medizinische Diagnose).';

  return {
    isSubjectiveUserInput: true,
    hasCheckIn: true,
    metricDate: row.metric_date,
    feelingLevel: row.feeling_level,
    feelingLabel,
    sorenessLevel: row.soreness_level,
    sorenessLabel,
    hasPain: row.has_pain,
    painArea: row.has_pain ? row.pain_area : null,
    feelsSick: row.feels_sick,
    notes: row.notes,
    safetyOverrideActive: requiresRest || requiresLow,
    recommendedIntensity,
    coachSafetyGuidance,
  };
}

/**
 * Bereitet manuell erfasste HRV-Daten (inkl. persoenlicher Baseline & Trends)
 * fuer den KI-Laufcoach auf – ohne Werte zu erfinden und ohne Recovery Score.
 */
export function buildRunningCoachHrvContext(
  dataset: HrvDataset,
  referenceDate: string = getTodayIsoVienna()
): HrvCoachContext {
  return buildHrvCoachContext(dataset, referenceDate);
}

export interface RunningCoachRecommendationRow<TWorkout = unknown> {
  id: string;
  user_id?: string;
  recommendation_date: string;
  kind: 'daily' | 'weekly_plan';
  title: string;
  summary: string;
  workout_json: TWorkout;
  data_context_summary: CoachDataContextSummary;
  model_name: string;
  created_at: string;
  updated_at: string;
}

export interface LatestCoachRecommendations {
  daily: RunningCoachRecommendationRow<DailyRecommendationWorkout> | null;
  weeklyPlan: RunningCoachRecommendationRow<WeeklyPlanWorkout> | null;
}

// --- Phase 9: Adaptive Trainingsplan-Tabellen ---

export interface TrainingPlanRow {
  id: string;
  user_id: string;
  status: 'active' | 'completed' | 'archived';
  plan_scope: CoachPlanScope;
  start_date: string;
  end_date: string;
  total_weeks: number;
  title: string;
  summary: string;
  goal_type: CoachGoalType;
  goal_target_date: string | null;
  goal_target_time_sec: number | null;
  runs_per_week: number;
  peak_weekly_km: number | null;
  source_recommendation_id: string | null;
  last_evaluated_at: string | null;
  last_evaluated_strava_sync_at: string | null;
  last_evaluated_health_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface TrainingPlanWeekRow {
  id: string;
  plan_id: string;
  user_id: string;
  week_number: number;
  start_date: string;
  end_date: string;
  phase: CoachWeekPhase;
  week_type: CoachWeekType;
  target_weekly_km: number;
  target_run_days: number;
  target_long_run_km: number | null;
  focus_summary: string;
  is_detailed_generated: boolean;
  created_at: string;
  updated_at: string;
}

export interface TrainingPlanSessionRow {
  id: string;
  plan_id: string;
  week_id: string;
  user_id: string;
  session_date: string;
  weekday: string;
  title: string;
  workout_type: CoachWorkoutType;
  workout_type_label: string;
  intensity: CoachIntensity;
  target_duration_min: number;
  target_distance_km: number;
  target_pace_range: string;
  target_hr_hint: string | null;
  notes: string | null;
  plan_locked: boolean;
  status: CoachSessionStatus;
  completion_source: CoachCompletionSource | null;
  sync_uncertain: boolean;
  status_reason: string | null;
  manual_completed_at: string | null;
  manual_note: string | null;
  matched_strava_activity_id: string | null;
  actual_distance_km: number | null;
  actual_duration_min: number | null;
  actual_avg_pace_sec_per_km: number | null;
  actual_avg_hr: number | null;
  compliance_rating: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdaptationSessionTarget {
  title: string;
  workoutType: CoachWorkoutType;
  workoutTypeLabel: string;
  intensity: CoachIntensity;
  targetDurationMin: number;
  targetDistanceKm: number;
  targetPaceRange: string;
  targetHrHint: string | null;
  notes: string | null;
}

export interface AdaptationChangeItem {
  sessionId: string;
  sessionDate: string;
  before: AdaptationSessionTarget;
  after: AdaptationSessionTarget;
  changeSummary: string;
  reason: string;
}

export interface AdaptationDetectedSignal {
  metric: 'resting_hr' | 'sleep' | 'stress' | 'training_load' | 'spo2';
  severity: 'moderate' | 'strong';
  currentValue: number;
  baselineValue: number | null;
  baselineDays: number;
  summaryDe: string;
}

export interface AdaptationHealthSignals {
  hasFreshData?: boolean;
  latestHealthDate?: string | null;
  overallSeverity?: 'none' | 'moderate' | 'strong';
  signals?: AdaptationDetectedSignal[];
  unavailableMetrics?: string[];
  summaryDe?: string;
}

export interface AdaptationSafetyChecks {
  noPastOrLockedSessionsModified?: boolean;
  noMissedKmCatchupOverflow?: boolean;
  noBackToBackHighIntensity?: boolean;
  longRunWithinSafeLimit?: boolean;
  restDaysPreserved?: boolean;
  allReasonsPresent?: boolean;
  requiresUserConfirmation?: boolean;
  projectedWeekTotalKm?: number;
  maxAllowedWeekKm?: number;
  maxAllowedLongRunKm?: number;
}

export interface TrainingPlanAdaptationRow {
  id: string;
  plan_id: string;
  week_id: string | null;
  user_id: string;
  status: CoachAdaptationStatus;
  trigger_type: CoachAdaptationTriggerType;
  trigger_summary: string;
  overall_reasoning: string;
  health_signals: AdaptationHealthSignals;
  proposed_changes: AdaptationChangeItem[];
  safety_checks: AdaptationSafetyChecks;
  model_name: string;
  data_context_summary: CoachDataContextSummary;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ActiveAdaptivePlanBundle {
  plan: TrainingPlanRow | null;
  weeks: TrainingPlanWeekRow[];
  currentWeek: TrainingPlanWeekRow | null;
  allSessions: TrainingPlanSessionRow[];
  currentWeekSessions: TrainingPlanSessionRow[];
  pendingAdaptation: TrainingPlanAdaptationRow | null;
}

export type CoachGenerateMode = 'preview' | 'activate';

export interface CoachTransitionPeriod {
  startDate: string;
  endDate: string;
  dayCount: number;
  summaryDe: string;
}

export interface CoachPlanQualityValidation {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  checks: Record<string, boolean>;
}

export interface CoachGoalReadinessAssessment {
  goalType: CoachGoalType;
  hasExplicitAGoal: boolean;
  aGoal: {
    targetTimeSec: number;
    targetTimeFormatted: string;
    targetPaceSecPerKm: number;
    targetPaceFormatted: string;
    status: 'on_track' | 'ambitious_watch' | 'currently_unrealistic';
    recommendation: 'keep' | 'keep_as_stretch_goal' | 'adjust' | 'defer';
    gapSummaryDe: string;
    reasoningDe: string;
  } | null;
  bGoal: {
    labelDe: string;
    estimatedTimeRangeDe: string | null;
    estimatedPaceRangeDe: string | null;
    basisDe: string;
    isPreliminary: boolean;
  };
  cGoal: {
    labelDe: string;
    basisDe: string;
  };
  allowMarathonPaceWorkouts: boolean;
  marathonPaceRangeDe: string | null;
  trainingGuidanceDe: string;
  reviewCadenceDe: string;
  dataHonestyNoteDe: string;
}

export interface GenerateCoachOptions {
  planScope?: CoachPlanScope;
  totalWeeks?: number;
  mode?: CoachGenerateMode;
  targetDate?: string;
  startDate?: string;
  skipInitialPartialWeek?: boolean;
  eventName?: string;
  approvedPreview?: unknown;
}

export interface GenerateCoachResponse {
  mode?: CoachGenerateMode;
  previewOnly?: boolean;
  recommendationDate: string;
  model: string;
  planScope?: CoachPlanScope;
  raceDate?: string | null;
  eventName?: string | null;
  transitionPeriod?: CoachTransitionPeriod | null;
  qualityValidation?: CoachPlanQualityValidation | null;
  goalAssessment?: CoachGoalReadinessAssessment | null;
  approvedPreview?: unknown;
  daily: RunningCoachRecommendationRow<DailyRecommendationWorkout> | null;
  weeklyPlan: RunningCoachRecommendationRow<WeeklyPlanWorkout> | null;
  trainingPlan?: TrainingPlanRow | null;
  weeks?: TrainingPlanWeekRow[];
  currentWeekSessions?: TrainingPlanSessionRow[];
  /** Optional: vom Backend berechnete Vorschau-Tageseinheiten fuer alle Wochen (W01–WN) im Preview-Modus. */
  previewSessions?: TrainingPlanSessionRow[];
  periodizationWarnings?: string[];
  dataContextSummary: CoachDataContextSummary;
}

export interface EvaluateCoachOptions {
  force?: boolean;
  allowExtendedStravaLookback?: boolean;
  afterDate?: string;
}

export interface ServerCoachRecoveryContext {
  referenceDate: string;
  score: number | null;
  status: string;
  zone?: string;
  confidence: string;
  coveragePct: number;
  recommendedMaxIntensity: string;
  safetyOverride: {
    active: boolean;
    maxRecommendedIntensity: string | null;
    reason?: string | null;
  };
  checkIn?: {
    hasTodayCheckIn: boolean;
    feelingLevel?: number | null;
    sorenessLevel?: number | null;
    hasPain?: boolean;
    feelsSick?: boolean;
  };
  factors?: {
    hrv?: {
      latestMs: number | null;
      baselineStatus: string;
    };
  };
}

export interface EvaluatedRecoverySummary {
  referenceDate: string;
  score: number | null;
  status: string;
  confidence: string;
  coveragePct: number;
  recommendedMaxIntensity: string;
  safetyOverrideActive: boolean;
  safetyOverrideMaxIntensity: string | null;
  hasTodayCheckIn: boolean;
  hrvLatestMs: number | null;
  hrvBaselineStatus: string | null;
  evaluatedAtIso: string;
}

export interface EvaluateCoachResponse {
  status: 'evaluated' | 'skipped' | 'already_running' | 'no_active_plan' | 'plan_completed';
  skipped: boolean;
  reason: string;
  todayDateVienna: string;
  planId: string | null;
  currentWeekId: string | null;
  currentWeekNumber: number | null;
  generatedNewWeekDetails: boolean;
  updatedSessionCount: number;
  lateReconciledCount: number;
  recoveryContext?: ServerCoachRecoveryContext | null;
  goalAssessment?: CoachGoalReadinessAssessment | null;
  triggerType: CoachAdaptationTriggerType | null;
  adaptationStatus:
    | 'none'
    | 'created'
    | 'kept_existing'
    | 'rejected_by_guardrails'
    | 'gemini_error';
  expiredStaleAdaptation?: boolean;
  pendingAdaptation: TrainingPlanAdaptationRow | null;
  guardrailRejectedReasons: string[];
  geminiError: string | null;
}

export type AdaptiveEvaluationResponse = EvaluateCoachResponse;

/**
 * Phase 4.3.18: Extrahiert einen serverseitig bestaetigten Recovery-Stand aus einer erfolgreichen
 * `running-coach-evaluate`-Antwort (erfindet niemals Werte; gibt bei `skipped`, Fehlern oder
 * fehlendem `recoveryContext` strikt `null` zurueck).
 */
export function extractEvaluatedRecoverySummary(
  evalRes: EvaluateCoachResponse | null | undefined,
  nowIso: string = new Date().toISOString()
): EvaluatedRecoverySummary | null {
  if (!evalRes || evalRes.status !== 'evaluated' || evalRes.skipped) {
    return null;
  }
  const ctx = evalRes.recoveryContext;
  if (
    !ctx ||
    typeof ctx.referenceDate !== 'string' ||
    ctx.referenceDate.trim().length === 0 ||
    typeof ctx.confidence !== 'string' ||
    typeof ctx.coveragePct !== 'number' ||
    !Number.isFinite(ctx.coveragePct) ||
    typeof ctx.status !== 'string'
  ) {
    return null;
  }

  return {
    referenceDate: ctx.referenceDate,
    score: typeof ctx.score === 'number' && Number.isFinite(ctx.score) ? ctx.score : null,
    status: ctx.status,
    confidence: ctx.confidence,
    coveragePct: ctx.coveragePct,
    recommendedMaxIntensity:
      typeof ctx.recommendedMaxIntensity === 'string' ? ctx.recommendedMaxIntensity : 'unknown',
    safetyOverrideActive: Boolean(ctx.safetyOverride?.active),
    safetyOverrideMaxIntensity:
      typeof ctx.safetyOverride?.maxRecommendedIntensity === 'string'
        ? ctx.safetyOverride.maxRecommendedIntensity
        : null,
    hasTodayCheckIn: Boolean(ctx.checkIn?.hasTodayCheckIn),
    hrvLatestMs:
      typeof ctx.factors?.hrv?.latestMs === 'number' && Number.isFinite(ctx.factors.hrv.latestMs)
        ? ctx.factors.hrv.latestMs
        : null,
    hrvBaselineStatus:
      typeof ctx.factors?.hrv?.baselineStatus === 'string'
        ? ctx.factors.hrv.baselineStatus
        : null,
    evaluatedAtIso: nowIso,
  };
}

export interface SessionActionResponse {
  action:
    | 'mark_manual_completed'
    | 'undo_manual_completion'
    | 'accept_adaptation'
    | 'reject_adaptation';
  ok: true;
  session?: TrainingPlanSessionRow;
  adaptation?: TrainingPlanAdaptationRow;
  updatedSessions?: TrainingPlanSessionRow[];
  dashboardRecommendationUpdated?: boolean;
  message: string;
}

async function extractFunctionErrorMessage(error: unknown, fallback: string): Promise<string> {
  if (error && typeof error === 'object' && 'context' in error) {
    const context = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context;
    if (context && typeof context.json === 'function') {
      try {
        const parsed = await context.json();
        if (parsed && typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
          return parsed.error;
        }
      } catch {
        // Ignorieren, falls Antwort kein JSON war
      }
    }
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

/**
 * Lädt das persönliche Laufprofil des angemeldeten Nutzers (RLS: auth.uid() = user_id).
 */
export async function fetchRunningCoachProfile(
  userId: string
): Promise<RunningCoachProfileRow | null> {
  const { data, error } = await supabase
    .from('running_coach_profiles')
    .select(
      'user_id, goal_type, goal_target_date, goal_target_time_sec, runs_per_week, experience_level, notes, created_at, updated_at'
    )
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data as RunningCoachProfileRow | null) ?? null;
}

/**
 * Speichert oder aktualisiert das persönliche Laufprofil in public.running_coach_profiles.
 */
export async function saveRunningCoachProfile(
  userId: string,
  input: RunningCoachProfileInput
): Promise<RunningCoachProfileRow> {
  const cleanNotes = input.notes?.trim() ? input.notes.trim().slice(0, 500) : null;
  const clampedRuns = Math.max(1, Math.min(7, Math.round(input.runs_per_week)));

  const { data, error } = await supabase
    .from('running_coach_profiles')
    .upsert(
      {
        user_id: userId,
        goal_type: input.goal_type,
        goal_target_date: input.goal_target_date,
        goal_target_time_sec: input.goal_target_time_sec,
        runs_per_week: clampedRuns,
        experience_level: input.experience_level,
        notes: cleanNotes,
      },
      { onConflict: 'user_id' }
    )
    .select(
      'user_id, goal_type, goal_target_date, goal_target_time_sec, runs_per_week, experience_level, notes, created_at, updated_at'
    )
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? 'Laufprofil konnte nicht gespeichert werden.');
  }

  return data as RunningCoachProfileRow;
}

/**
 * Lädt die jeweils neueste gespeicherte Tagesempfehlung und den neuesten 7-Tage-Plan (RLS).
 */
export async function fetchLatestRunningCoachRecommendations(): Promise<LatestCoachRecommendations> {
  const [dailyRes, weeklyRes] = await Promise.all([
    supabase
      .from('running_coach_recommendations')
      .select(
        'id, user_id, recommendation_date, kind, title, summary, workout_json, data_context_summary, model_name, created_at, updated_at'
      )
      .eq('kind', 'daily')
      .order('recommendation_date', { ascending: false })
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('running_coach_recommendations')
      .select(
        'id, user_id, recommendation_date, kind, title, summary, workout_json, data_context_summary, model_name, created_at, updated_at'
      )
      .eq('kind', 'weekly_plan')
      .order('recommendation_date', { ascending: false })
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (dailyRes.error) {
    throw new Error(dailyRes.error.message);
  }
  if (weeklyRes.error) {
    throw new Error(weeklyRes.error.message);
  }

  return {
    daily:
      (dailyRes.data as RunningCoachRecommendationRow<DailyRecommendationWorkout> | null) ?? null,
    weeklyPlan:
      (weeklyRes.data as RunningCoachRecommendationRow<WeeklyPlanWorkout> | null) ?? null,
  };
}

/**
 * Lädt den aktiven adaptiven Trainingsplan (inkl. Wochen, aktueller Wocheneinheiten und
 * offenem Anpassungsvorschlag) per RLS ausschließlich für den angemeldeten Benutzer.
 */
export async function fetchActiveAdaptivePlan(userId: string): Promise<ActiveAdaptivePlanBundle> {
  const { data: planData, error: planErr } = await supabase
    .from('training_plans')
    .select(
      'id, user_id, status, plan_scope, start_date, end_date, total_weeks, title, summary, goal_type, goal_target_date, goal_target_time_sec, runs_per_week, peak_weekly_km, source_recommendation_id, last_evaluated_at, last_evaluated_strava_sync_at, last_evaluated_health_date, created_at, updated_at'
    )
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();

  if (planErr) {
    throw new Error(planErr.message);
  }

  const plan = (planData as TrainingPlanRow | null) ?? null;
  if (!plan) {
    return {
      plan: null,
      weeks: [],
      currentWeek: null,
      allSessions: [],
      currentWeekSessions: [],
      pendingAdaptation: null,
    };
  }

  const [weeksRes, sessionsRes, adaptationRes] = await Promise.all([
    supabase
      .from('training_plan_weeks')
      .select(
        'id, plan_id, user_id, week_number, start_date, end_date, phase, week_type, target_weekly_km, target_run_days, target_long_run_km, focus_summary, is_detailed_generated, created_at, updated_at'
      )
      .eq('plan_id', plan.id)
      .eq('user_id', userId)
      .order('week_number', { ascending: true }),
    supabase
      .from('training_plan_sessions')
      .select(
        'id, plan_id, week_id, user_id, session_date, weekday, title, workout_type, workout_type_label, intensity, target_duration_min, target_distance_km, target_pace_range, target_hr_hint, notes, plan_locked, status, completion_source, sync_uncertain, status_reason, manual_completed_at, manual_note, matched_strava_activity_id, actual_distance_km, actual_duration_min, actual_avg_pace_sec_per_km, actual_avg_hr, compliance_rating, created_at, updated_at'
      )
      .eq('plan_id', plan.id)
      .eq('user_id', userId)
      .order('session_date', { ascending: true }),
    supabase
      .from('training_plan_adaptations')
      .select(
        'id, plan_id, week_id, user_id, status, trigger_type, trigger_summary, overall_reasoning, health_signals, proposed_changes, safety_checks, model_name, data_context_summary, resolved_at, created_at, updated_at'
      )
      .eq('plan_id', plan.id)
      .eq('user_id', userId)
      .eq('status', 'pending')
      .maybeSingle(),
  ]);

  if (weeksRes.error) throw new Error(weeksRes.error.message);
  if (sessionsRes.error) throw new Error(sessionsRes.error.message);
  if (adaptationRes.error) throw new Error(adaptationRes.error.message);

  const weeks = (weeksRes.data ?? []) as TrainingPlanWeekRow[];
  const allSessions = (sessionsRes.data ?? []) as TrainingPlanSessionRow[];
  const pendingAdaptation = (adaptationRes.data as TrainingPlanAdaptationRow | null) ?? null;

  const todayIso = getTodayIsoVienna();
  const currentWeek =
    weeks.find((w) => todayIso >= w.start_date && todayIso <= w.end_date) ??
    (todayIso < plan.start_date ? weeks[0] ?? null : weeks[weeks.length - 1] ?? null);

  const currentWeekSessions = currentWeek
    ? allSessions.filter((s) => s.week_id === currentWeek.id)
    : [];

  return {
    plan,
    weeks,
    currentWeek,
    allSessions,
    currentWeekSessions,
    pendingAdaptation,
  };
}

/**
 * Ruft die serverseitige Edge Function `running-coach-generate` mit dem gültigen
 * Supabase-Benutzer-JWT auf. Unterstützt sowohl 7-Tage-Plan ('weekly') als auch
 * mehrwöchigen Marathonblock ('marathon_block').
 */
export async function generateRunningCoachRecommendations(
  options?: GenerateCoachOptions
): Promise<GenerateCoachResponse> {
  const body: Record<string, unknown> = {};
  if (options?.planScope) body.planScope = options.planScope;
  if (options?.totalWeeks !== undefined) body.totalWeeks = options.totalWeeks;
  if (options?.mode) body.mode = options.mode;
  if (options?.targetDate) body.targetDate = options.targetDate;
  if (options?.startDate) body.startDate = options.startDate;
  if (options?.skipInitialPartialWeek !== undefined) {
    body.skipInitialPartialWeek = options.skipInitialPartialWeek;
  }
  if (options?.eventName) body.eventName = options.eventName;
  if (options?.approvedPreview !== undefined) body.approvedPreview = options.approvedPreview;

  const { data, error } = await supabase.functions.invoke<GenerateCoachResponse>(
    'running-coach-generate',
    { body }
  );

  if (error || !data) {
    const message = await extractFunctionErrorMessage(
      error,
      'KI-Empfehlung konnte nicht generiert werden. Bitte versuche es erneut.'
    );
    throw new Error(message);
  }

  return data;
}

// Modulweiter Single-Flight-Schutz & Client-Cooldown fuer running-coach-evaluate
const inFlightEvaluateByUser = new Map<string, Promise<EvaluateCoachResponse>>();
const lastClientEvaluateAtByUser = new Map<string, number>();
const CLIENT_EVALUATE_COOLDOWN_MS = 60 * 1000;

/**
 * Ruft `running-coach-evaluate` mit Client-Single-Flight-Schutz und Cooldown auf.
 * Verhindert doppelte Aufrufe beim Rendern oder schnellen Tab-Wechseln.
 */
export async function evaluateAdaptiveTrainingPlan(
  userId: string,
  options?: EvaluateCoachOptions
): Promise<EvaluateCoachResponse | null> {
  const force = Boolean(options?.force);

  const existing = inFlightEvaluateByUser.get(userId);
  if (existing) {
    return existing;
  }

  if (!force) {
    const lastMs = lastClientEvaluateAtByUser.get(userId) ?? 0;
    if (lastMs > 0 && Date.now() - lastMs < CLIENT_EVALUATE_COOLDOWN_MS) {
      return null;
    }
  }

  const runPromise = (async (): Promise<EvaluateCoachResponse> => {
    try {
      const { data, error } = await supabase.functions.invoke<EvaluateCoachResponse>(
        'running-coach-evaluate',
        { body: options ?? {} }
      );

      if (error || !data) {
        const message = await extractFunctionErrorMessage(
          error,
          'Trainingsplan konnte derzeit nicht abgeglichen werden.'
        );
        throw new Error(message);
      }

      lastClientEvaluateAtByUser.set(userId, Date.now());
      return data;
    } finally {
      inFlightEvaluateByUser.delete(userId);
    }
  })();

  inFlightEvaluateByUser.set(userId, runPromise);
  return runPromise;
}

/**
 * Markiert eine eigene Trainingseinheit manuell als absolviert (z. B. Gym oder Lauf ohne Uhr).
 */
export async function markSessionManualCompleted(params: {
  sessionId: string;
  actualDurationMin?: number | null;
  actualDistanceKm?: number | null;
  manualNote?: string | null;
}): Promise<SessionActionResponse> {
  const { data, error } = await supabase.functions.invoke<SessionActionResponse>(
    'running-coach-session-action',
    {
      body: {
        action: 'mark_manual_completed',
        sessionId: params.sessionId,
        actualDurationMin: params.actualDurationMin ?? null,
        actualDistanceKm: params.actualDistanceKm ?? null,
        manualNote: params.manualNote ?? null,
      },
    }
  );

  if (error || !data) {
    const message = await extractFunctionErrorMessage(
      error,
      'Trainingseinheit konnte nicht manuell bestätigt werden.'
    );
    throw new Error(message);
  }

  return data;
}

/**
 * Macht eine manuelle Bestätigung rückgängig (niemals bei Strava-verknüpften Einheiten).
 */
export async function undoSessionManualCompletion(
  sessionId: string
): Promise<SessionActionResponse> {
  const { data, error } = await supabase.functions.invoke<SessionActionResponse>(
    'running-coach-session-action',
    {
      body: {
        action: 'undo_manual_completion',
        sessionId,
      },
    }
  );

  if (error || !data) {
    const message = await extractFunctionErrorMessage(
      error,
      'Manuelle Bestätigung konnte nicht rückgängig gemacht werden.'
    );
    throw new Error(message);
  }

  return data;
}

/**
 * Übernimmt einen offenen Anpassungsvorschlag nach ausdrücklicher Bestätigung des Nutzers.
 */
export async function acceptPlanAdaptation(adaptationId: string): Promise<SessionActionResponse> {
  const { data, error } = await supabase.functions.invoke<SessionActionResponse>(
    'running-coach-session-action',
    {
      body: {
        action: 'accept_adaptation',
        adaptationId,
      },
    }
  );

  if (error || !data) {
    const message = await extractFunctionErrorMessage(
      error,
      'Anpassungsvorschlag konnte nicht übernommen werden.'
    );
    throw new Error(message);
  }

  return data;
}

/**
 * Lehnt einen offenen Anpassungsvorschlag ab; der aktuelle Trainingsplan bleibt unverändert.
 */
export async function rejectPlanAdaptation(adaptationId: string): Promise<SessionActionResponse> {
  const { data, error } = await supabase.functions.invoke<SessionActionResponse>(
    'running-coach-session-action',
    {
      body: {
        action: 'reject_adaptation',
        adaptationId,
      },
    }
  );

  if (error || !data) {
    const message = await extractFunctionErrorMessage(
      error,
      'Anpassungsvorschlag konnte nicht abgelehnt werden.'
    );
    throw new Error(message);
  }

  return data;
}

// --- Formatierungs-, Status- & Validierungs-Helfer ---

export const GOAL_OPTIONS: { id: CoachGoalType; label: string; shortLabel: string }[] = [
  { id: '5k', label: '5 km', shortLabel: '5 km' },
  { id: '10k', label: '10 km', shortLabel: '10 km' },
  { id: 'half_marathon', label: 'Halbmarathon', shortLabel: 'Halbmarathon' },
  { id: 'marathon', label: 'Marathon', shortLabel: 'Marathon' },
  { id: 'general_fitness', label: 'Allgemeine Fitness', shortLabel: 'Fitness' },
];

export const EXPERIENCE_OPTIONS: { id: CoachExperienceLevel; label: string }[] = [
  { id: 'beginner', label: 'Anfänger' },
  { id: 'intermediate', label: 'Fortgeschritten' },
  { id: 'advanced', label: 'Erfahren' },
];

export function getGoalLabel(goalType: CoachGoalType): string {
  return GOAL_OPTIONS.find((g) => g.id === goalType)?.label ?? 'Allgemeine Fitness';
}

export function getExperienceLabel(level: CoachExperienceLevel): string {
  return EXPERIENCE_OPTIONS.find((e) => e.id === level)?.label ?? 'Fortgeschritten';
}

export function getIntensityLabel(intensity: CoachIntensity): string {
  if (intensity === 'rest') return 'Ruhetag';
  if (intensity === 'low') return 'Niedrig';
  if (intensity === 'moderate') return 'Moderat';
  return 'Hoch';
}

export function getPhaseLabelDe(phase: CoachWeekPhase): string {
  switch (phase) {
    case 'base':
      return 'Grundlagenphase';
    case 'build':
      return 'Aufbauphase';
    case 'peak':
      return 'Spitzenphase';
    case 'taper':
      return 'Tapering';
    case 'race':
      return 'Wettkampfwoche';
    case 'recovery':
      return 'Regenerationswoche';
  }
}

export function getWeekTypeLabelDe(weekType: CoachWeekType): string {
  switch (weekType) {
    case 'build':
      return 'Belastungswoche';
    case 'recovery':
      return 'Regenerationswoche';
    case 'peak':
      return 'Spitzenwoche';
    case 'taper':
      return 'Tapering';
    case 'race':
      return 'Wettkampfwoche';
  }
}

export function getTriggerLabelDe(triggerType: CoachAdaptationTriggerType): string {
  switch (triggerType) {
    case 'recovery_signal':
      return 'Erholung & Amazfit-Signale';
    case 'missed_session':
      return 'Ausgefallene Einheit';
    case 'higher_load':
      return 'Höhere Belastung als geplant';
    case 'lower_load':
      return 'Geringere Belastung als geplant';
    case 'unplanned_activity':
      return 'Zusätzlicher Lauf erkannt';
    case 'late_sync_reconcile':
      return 'Verspäteter Strava-Abgleich';
    case 'manual_review':
      return 'Manuelle Überprüfung';
  }
}

export type SessionDisplayBadgeKind =
  | 'completed_strava'
  | 'completed_manual'
  | 'missed'
  | 'sync_pending'
  | 'open'
  | 'planned'
  | 'rest';

export interface SessionDisplayBadge {
  kind: SessionDisplayBadgeKind;
  label: string;
  subLabel?: string;
}

export function getSessionDisplayStatus(
  session: Pick<
    TrainingPlanSessionRow,
    'status' | 'completion_source' | 'sync_uncertain' | 'session_date' | 'workout_type'
  >,
  todayIso: string = getTodayIsoVienna()
): SessionDisplayBadge {
  if (session.status === 'rest' || session.workout_type === 'rest') {
    return { kind: 'rest', label: 'Ruhetag' };
  }
  if (session.status === 'completed') {
    if (session.completion_source === 'manual') {
      return { kind: 'completed_manual', label: 'Erledigt', subLabel: 'Manuell' };
    }
    return { kind: 'completed_strava', label: 'Erledigt', subLabel: 'Strava' };
  }
  if (session.status === 'missed') {
    return { kind: 'missed', label: 'Verpasst' };
  }
  if (session.sync_uncertain) {
    return { kind: 'sync_pending', label: 'Synchronisierung noch ausstehend' };
  }
  if (session.session_date > todayIso) {
    return { kind: 'planned', label: 'Geplant' };
  }
  return { kind: 'open', label: 'Offen' };
}

export function isDistanceEligibleWorkout(workoutType: CoachWorkoutType): boolean {
  return workoutType !== 'strength' && workoutType !== 'rest';
}

export function isRunningWorkoutType(workoutType: CoachWorkoutType): boolean {
  return (
    workoutType === 'easy_run' ||
    workoutType === 'tempo' ||
    workoutType === 'intervals' ||
    workoutType === 'long_run' ||
    workoutType === 'recovery_run'
  );
}

export function getWorkoutCategoryDe(
  workoutType: CoachWorkoutType
): { kind: 'run' | 'strength' | 'cross' | 'rest'; label: string } {
  if (workoutType === 'rest') return { kind: 'rest', label: 'Ruhetag' };
  if (workoutType === 'strength') return { kind: 'strength', label: 'Krafttraining' };
  if (workoutType === 'cross_training') return { kind: 'cross', label: 'Cross-Training' };
  return { kind: 'run', label: 'Laufen' };
}

export function getMinRunDistanceKmClient(
  workoutType: CoachWorkoutType,
  weekType?: CoachWeekType
): number {
  if (!isRunningWorkoutType(workoutType)) return 0;
  if (weekType === 'race') {
    if (workoutType === 'long_run') return 6.0;
    if (workoutType === 'tempo' || workoutType === 'intervals') return 3.5;
    return 2.5;
  }
  if (workoutType === 'long_run') return 6.5;
  if (workoutType === 'tempo' || workoutType === 'intervals') return 4.5;
  return 4.0;
}

export function countConcreteRunSessions(
  sessions: { workout_type: CoachWorkoutType; target_distance_km: number }[],
  weekType?: CoachWeekType
): number {
  return sessions.filter(
    (s) =>
      isRunningWorkoutType(s.workout_type) &&
      Number(s.target_distance_km || 0) >= getMinRunDistanceKmClient(s.workout_type, weekType)
  ).length;
}

export interface RaceWeekBreakdownDe {
  isRaceWeekWithDistance: boolean;
  headlineKm: string;
  trainingKmDe: string | null;
  raceKmDe: string | null;
  totalKmDe: string;
  runDaysLabel: string | null;
  subLabel: string | null;
}

export function formatRaceWeekBreakdownDe(
  week: Pick<TrainingPlanWeekRow, 'week_type' | 'target_weekly_km' | 'target_long_run_km'> & {
    target_run_days?: number;
  },
  goalType: CoachGoalType
): RaceWeekBreakdownDe {
  const weeklyKm = Number(week.target_weekly_km || 0);
  const longRunKm = Number(week.target_long_run_km || 0);
  const runDays = typeof week.target_run_days === 'number' ? Math.round(week.target_run_days) : null;
  const fmt = (n: number) => `${n.toFixed(1).replace('.', ',')} km`;

  if (week.week_type !== 'race') {
    return {
      isRaceWeekWithDistance: false,
      headlineKm: fmt(weeklyKm),
      trainingKmDe: fmt(weeklyKm),
      raceKmDe: null,
      totalKmDe: fmt(weeklyKm),
      runDaysLabel: runDays !== null ? `${runDays} Läufe` : null,
      subLabel: null,
    };
  }

  const preRaceRuns = runDays !== null && runDays >= 2 ? runDays - 1 : 2;
  const raceRunLabel = `${preRaceRuns} Vorb. + 1 Wettkampf`;

  if (goalType === 'marathon') {
    if (weeklyKm >= 42.2 && longRunKm >= 42.0) {
      const shakeoutKm = Math.max(0, Math.round((weeklyKm - 42.195) * 10) / 10);
      return {
        isRaceWeekWithDistance: true,
        headlineKm: `${fmt(shakeoutKm)} + 42,195 km`,
        trainingKmDe: fmt(shakeoutKm),
        raceKmDe: '42,195 km',
        totalKmDe: fmt(weeklyKm),
        runDaysLabel: raceRunLabel,
        subLabel: `Training ${fmt(shakeoutKm)} · Wettkampf 42,195 km · Gesamt ${fmt(weeklyKm)}`,
      };
    }
    const combinedTotal = Math.round((weeklyKm + 42.195) * 10) / 10;
    return {
      isRaceWeekWithDistance: true,
      headlineKm: `${fmt(weeklyKm)} + 42,195 km`,
      trainingKmDe: fmt(weeklyKm),
      raceKmDe: '42,195 km',
      totalKmDe: fmt(combinedTotal),
      runDaysLabel: raceRunLabel,
      subLabel: `Training ${fmt(weeklyKm)} · Wettkampf 42,195 km · Gesamt ${fmt(combinedTotal)}`,
    };
  }

  if (goalType === 'half_marathon') {
    if (weeklyKm >= 21.1 && longRunKm >= 21.0) {
      const shakeoutKm = Math.max(0, Math.round((weeklyKm - 21.0975) * 10) / 10);
      return {
        isRaceWeekWithDistance: true,
        headlineKm: `${fmt(shakeoutKm)} + 21,1 km`,
        trainingKmDe: fmt(shakeoutKm),
        raceKmDe: '21,1 km',
        totalKmDe: fmt(weeklyKm),
        runDaysLabel: raceRunLabel,
        subLabel: `Training ${fmt(shakeoutKm)} · Halbmarathon 21,1 km · Gesamt ${fmt(weeklyKm)}`,
      };
    }
    const combinedTotal = Math.round((weeklyKm + 21.0975) * 10) / 10;
    return {
      isRaceWeekWithDistance: true,
      headlineKm: `${fmt(weeklyKm)} + 21,1 km`,
      trainingKmDe: fmt(weeklyKm),
      raceKmDe: '21,1 km',
      totalKmDe: fmt(combinedTotal),
      runDaysLabel: raceRunLabel,
      subLabel: `Training ${fmt(weeklyKm)} · Halbmarathon 21,1 km · Gesamt ${fmt(combinedTotal)}`,
    };
  }

  return {
    isRaceWeekWithDistance: false,
    headlineKm: fmt(weeklyKm),
    trainingKmDe: fmt(weeklyKm),
    raceKmDe: null,
    totalKmDe: fmt(weeklyKm),
    runDaysLabel: runDays !== null ? `${runDays} Läufe` : null,
    subLabel: null,
  };
}

export function isMarathonRaceSession(
  session: Pick<TrainingPlanSessionRow, 'workout_type' | 'workout_type_label' | 'target_distance_km'>
): boolean {
  return (
    session.workout_type === 'long_run' &&
    (Number(session.target_distance_km || 0) >= 41.5 ||
      /marathon[-\s]?wettkampf|42[,.]195/i.test(session.workout_type_label || ''))
  );
}

export function formatSessionDistanceDe(distanceKm: number, isMarathonRace = false): string {
  if (isMarathonRace) return '42,195 km';
  return `${Number(distanceKm || 0).toFixed(1).replace('.', ',')} km`;
}

export function isProvisionalRacePaceDe(paceRange?: string | null): boolean {
  return typeof paceRange === 'string' && /vorläufig|a-ziel/i.test(paceRange);
}

/**
 * Formatiert die geplante Laufzeit transparent als ungefähre Dauer („ca. … Min.“) und
 * ergänzt bei einer numerischen Pace-Spanne die exakte rechnerische Zeitspanne,
 * sofern diese mehr als 1 Minute breit ist.
 * Bei einer vorläufigen Marathon-A-Ziel-Orientierung wird die Dauer ausdrücklich als
 * rechnerische Schätzung auf Basis des A-Ziels (keine prognostizierte Zielzeit) ausgewiesen.
 */
export function formatWorkoutDurationDe(params: {
  distanceKm: number;
  durationMin: number;
  paceRange?: string | null;
  isMarathonRace?: boolean;
}): string {
  const dur = Math.max(0, Math.round(Number(params.durationMin) || 0));
  if (dur <= 0) return '0 Min.';

  const calcDistKm = params.isMarathonRace ? 42.195 : Number(params.distanceKm || 0);
  const rawPace = params.paceRange?.trim() ?? '';
  const isProvisionalMarathon = Boolean(params.isMarathonRace) && isProvisionalRacePaceDe(rawPace);
  const matches = Array.from(rawPace.matchAll(/\b(\d{1,2}):([0-5]\d)\b/g));
  const secs = matches
    .map((m) => Number(m[1]) * 60 + Number(m[2]))
    .filter((v) => v >= 180 && v <= 600);

  const hhmm = `${Math.floor(dur / 60)}:${String(dur % 60).padStart(2, '0')} Std.`;
  const hmSuffix = dur >= 120 ? ` (${hhmm})` : '';

  if (calcDistKm > 0 && secs.length >= 2) {
    const minSec = Math.min(secs[0], secs[1]);
    const maxSec = Math.max(secs[0], secs[1]);
    if (maxSec - minSec >= 3 && maxSec - minSec <= 95) {
      const strictMin = Math.ceil((calcDistKm * minSec) / 60 - 1e-9);
      const strictMax = Math.floor((calcDistKm * maxSec) / 60 + 1e-9);
      if (strictMin < strictMax) {
        if (isProvisionalMarathon) {
          return `ca. ${dur} Min. (${strictMin}–${strictMax} Min. · rechnerische A-Ziel-Schätzung ${hhmm}, keine Prognose)`;
        }
        return `ca. ${dur} Min. (${strictMin}–${strictMax} Min.)${hmSuffix}`;
      }
    }
  }

  if (isProvisionalMarathon) {
    return `ca. ${dur} Min. (rechnerische A-Ziel-Schätzung ${hhmm}, keine Prognose)`;
  }

  return `ca. ${dur} Min.${hmSuffix}`;
}

export interface PreviewWeekSessionsResult {
  sessions: TrainingPlanSessionRow[];
  source: 'concrete_week1' | 'calculated_preview' | 'none';
}

/**
 * Ordnet einer Vorschau-Woche ausschliesslich die tatsaechlich vom Backend gelieferten
 * Trainingseinheiten (`previewSessions` bzw. `currentWeekSessions`) zu.
 * Erfindet oder synthetisiert im Frontend NIEMALS kuenstliche Einheiten!
 */
export function getPreviewSessionsForWeek(
  preview: Pick<GenerateCoachResponse, 'previewSessions' | 'currentWeekSessions'>,
  week: Pick<TrainingPlanWeekRow, 'id' | 'week_number' | 'start_date' | 'end_date' | 'is_detailed_generated'>
): PreviewWeekSessionsResult {
  const pool =
    Array.isArray(preview.previewSessions) && preview.previewSessions.length > 0
      ? preview.previewSessions
      : Array.isArray(preview.currentWeekSessions)
        ? preview.currentWeekSessions
        : [];

  const matched = pool
    .filter(
      (s) =>
        s.week_id === week.id ||
        (s.session_date >= week.start_date && s.session_date <= week.end_date)
    )
    .sort((a, b) => a.session_date.localeCompare(b.session_date));

  if (matched.length === 0) {
    return { sessions: [], source: 'none' };
  }

  return {
    sessions: matched,
    source: week.is_detailed_generated || week.week_number === 1 ? 'concrete_week1' : 'calculated_preview',
  };
}

export function canMarkSessionManually(
  session: Pick<
    TrainingPlanSessionRow,
    'workout_type' | 'session_date' | 'status' | 'matched_strava_activity_id'
  >,
  todayIso: string = getTodayIsoVienna()
): boolean {
  if (session.workout_type === 'rest') return false;
  if (session.session_date > todayIso) return false;
  if (session.status === 'completed') return false;
  if (session.matched_strava_activity_id) return false;
  return true;
}

export function canUndoManualSession(
  session: Pick<
    TrainingPlanSessionRow,
    'status' | 'completion_source' | 'matched_strava_activity_id'
  >
): boolean {
  return (
    session.status === 'completed' &&
    session.completion_source === 'manual' &&
    !session.matched_strava_activity_id
  );
}

export function parseOptionalManualDuration(
  raw: string
): { value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };
  const num = Number(trimmed.replace(',', '.'));
  if (!Number.isFinite(num) || num < 1 || num > 600) {
    return { value: null, error: 'Bitte Dauer zwischen 1 und 600 Minuten eingeben.' };
  }
  return { value: Math.round(num) };
}

export function parseOptionalManualDistance(
  raw: string
): { value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };
  const num = Number(trimmed.replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0 || num > 100) {
    return { value: null, error: 'Bitte Distanz zwischen 0,1 und 100 km eingeben.' };
  }
  return { value: Math.round(num * 100) / 100 };
}

export function getUnavailableMetricLabel(code: string): string {
  const labels: Record<string, string> = {
    recovery_score: 'Recovery Score',
    hrv_rmssd_ms: 'HRV (RMSSD)',
    strava_activities: 'Strava-Aktivitäten',
    running_history_last_8_weeks: 'Laufhistorie (letzte 8 Wochen)',
    running_heart_rate: 'Herzfrequenz in Läufen',
    amazfit_daily_health_metrics: 'Amazfit-Tagesdaten',
    latest_sleep: 'Aktuelle Schlafdaten',
    latest_resting_hr: 'Aktueller Ruhepuls',
  };
  return labels[code] ?? code;
}

export function formatIsoDateDe(dateIso: string | null): string | null {
  if (!dateIso || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return null;
  const [y, m, d] = dateIso.split('-');
  return `${d}.${m}.${y}`;
}

export function formatShortDateDe(dateIso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return dateIso;
  const [, m, d] = dateIso.split('-');
  return `${d}.${m}.`;
}

export function isRecommendationFromToday(dateIso: string): boolean {
  return dateIso === getTodayIsoVienna();
}

/**
 * Konvertiert einen ISO-Zeitstempel (UTC) zuverlaessig in das lokale Kalenderdatum
 * (YYYY-MM-DD) in Europe/Vienna – verhindert Mitternachts-/UTC-Versatz.
 */
export function formatIsoTimestampToViennaDate(isoTimestamp: string | null | undefined): string | null {
  if (!isoTimestamp) return null;
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Vienna',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(parsed);
  } catch {
    const yyyy = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
}

export interface ActivePlanDailyCardData {
  source: 'active_plan' | 'pre_start' | 'legacy_recommendation';
  cardTitle: string;
  workoutType: CoachWorkoutType;
  workoutTypeLabel: string;
  intensity: CoachIntensity;
  title: string;
  summary: string;
  targetDurationMin: number;
  targetDistanceKm: number;
  targetPaceRange: string;
  targetHrHint: string | null;
  reasoning: string[];
}

const STALE_LOAD_REASON_PREFIX_RE =
  /^(?:Konservativ|Dosiert|Vorsichtig)\s+wegen\s+erh(?:ö|oe)hter\s+Belastungssignale:\s*/;

/**
 * Entfernt veraltete statische Belastungs-Begruendungen (die bei der urspruenglichen
 * Planerstellung in `target_hr_hint` gespeichert wurden) aus der Darstellung aller
 * Trainingskarten (Tageskarte, aktuelle Woche und Plan-Vorschau), damit sie nicht
 * faelschlich als aktuelle Recovery-Entscheidung wirken.
 * Die eigentliche Trainingsanweisung (z. B. Gespraechstest / RPE) sowie alle anderen
 * gueltigen Hinweise bleiben unveraendert erhalten.
 */
export function sanitizeTrainingEffortHint(
  rawHint: string | null | undefined
): string | null {
  if (!rawHint) return null;
  const trimmed = rawHint.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(STALE_LOAD_REASON_PREFIX_RE, '').trim();
  return cleaned.length > 0 ? cleaned : null;
}

/** Abwaertskompatibler Alias fuer die Tageskarten-Aufbereitung. */
export const sanitizeDailyCardEffortHint = sanitizeTrainingEffortHint;

/**
 * Leitet die heutige Trainingsempfehlung strikt aus dem aktiven Trainingsplan ab,
 * sofern ein aktiver Plan existiert (verhindert Widersprueche zu veralteten Zeilen
 * in running_coach_recommendations).
 */
export function resolveCoachDailyCardData(params: {
  todayIso: string;
  adaptivePlan: ActiveAdaptivePlanBundle;
  legacyDailyRec: RunningCoachRecommendationRow<DailyRecommendationWorkout> | null;
}): ActivePlanDailyCardData | null {
  const { todayIso, adaptivePlan, legacyDailyRec } = params;

  if (adaptivePlan.plan) {
    const todaySession =
      adaptivePlan.currentWeekSessions.find((s) => s.session_date === todayIso) ??
      adaptivePlan.allSessions.find((s) => s.session_date === todayIso) ??
      null;

    if (todaySession) {
      const weekLabel = adaptivePlan.currentWeek
        ? ` · Woche ${adaptivePlan.currentWeek.week_number}`
        : '';
      return {
        source: 'active_plan',
        cardTitle: `Heutige Einheit (Aktiver Plan${weekLabel})`,
        workoutType: todaySession.workout_type,
        workoutTypeLabel: todaySession.workout_type_label,
        intensity: todaySession.intensity,
        title: todaySession.title,
        summary:
          todaySession.notes?.trim() ||
          todaySession.status_reason?.trim() ||
          (todaySession.workout_type === 'rest'
            ? 'Geplanter Ruhetag laut aktivem Trainingsplan.'
            : 'Geplante Einheit laut aktivem Trainingsplan.'),
        targetDurationMin: todaySession.target_duration_min,
        targetDistanceKm: todaySession.target_distance_km,
        targetPaceRange: todaySession.target_pace_range || '–',
        targetHrHint: sanitizeTrainingEffortHint(todaySession.target_hr_hint),
        reasoning: [],
      };
    }

    if (todayIso < adaptivePlan.plan.start_date) {
      return {
        source: 'pre_start',
        cardTitle: 'Vorbereitung vor Planstart',
        workoutType: 'rest',
        workoutTypeLabel: 'Vorbereitung / Ruhetag',
        intensity: 'rest',
        title: `Planstart am ${formatShortDateDe(adaptivePlan.plan.start_date)}`,
        summary: `Dein aktiver Plan „${adaptivePlan.plan.title}“ startet am ${formatIsoDateDe(adaptivePlan.plan.start_date)}. Heute steht noch keine Pflicht-Einheit an.`,
        targetDurationMin: 0,
        targetDistanceKm: 0,
        targetPaceRange: 'Kein Tempo-Ziel',
        targetHrHint: null,
        reasoning: [],
      };
    }
  }

  const legacy = legacyDailyRec?.workout_json;
  if (legacyDailyRec && legacy) {
    return {
      source: 'legacy_recommendation',
      cardTitle: isRecommendationFromToday(legacyDailyRec.recommendation_date)
        ? 'Heutige Trainingsempfehlung'
        : `Empfehlung vom ${formatShortDateDe(legacyDailyRec.recommendation_date)}`,
      workoutType: legacy.workoutType,
      workoutTypeLabel: legacy.workoutTypeLabel,
      intensity: legacy.intensity,
      title: legacy.title,
      summary: legacy.summary,
      targetDurationMin: legacy.targetDurationMin,
      targetDistanceKm: legacy.targetDistanceKm,
      targetPaceRange: legacy.targetPaceRange,
      targetHrHint: sanitizeTrainingEffortHint(legacy.targetHrHint),
      reasoning: Array.isArray(legacy.reasoning) ? legacy.reasoning : [],
    };
  }

  return null;
}

export function formatTargetTimeSec(totalSec: number | null): string {
  if (totalSec === null || !Number.isFinite(totalSec) || totalSec <= 0) return '';
  const total = Math.round(totalSec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Akzeptiert TT.MM.JJJJ oder JJJJ-MM-TT und gibt JJJJ-MM-TT oder Fehlermeldung zurück.
 */
export function parseOptionalGoalDateInput(
  raw: string
): { value: string | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };

  let year: number;
  let month: number;
  let day: number;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const deMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(trimmed);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (deMatch) {
    day = Number(deMatch[1]);
    month = Number(deMatch[2]);
    year = Number(deMatch[3]);
  } else {
    return {
      value: null,
      error: 'Bitte Datum im Format TT.MM.JJJJ eingeben (z. B. 18.04.2027).',
    };
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  const isValidCalendarDate =
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day &&
    year >= 2024 &&
    year <= 2040;

  if (!isValidCalendarDate) {
    return { value: null, error: 'Bitte ein gültiges Kalenderdatum eingeben.' };
  }

  return {
    value: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

/**
 * Empfiehlt anhand des hinterlegten Wettkampfdatums die passende Marathon-Blockdauer (12, 16 oder 20 Wochen).
 * Fuer den Vienna City Marathon am 18.04.2027 (bzw. >= 18 Wochen Vorlauf) werden automatisch 20 Wochen gewaehlt.
 */
export function resolveRecommendedMarathonWeeks(
  goalTargetDate: string | null | undefined,
  todayIso: string = getTodayIsoVienna()
): 12 | 16 | 20 {
  if (!goalTargetDate || !/^\d{4}-\d{2}-\d{2}$/.test(goalTargetDate)) {
    return 16;
  }
  if (goalTargetDate === '2027-04-18') {
    return 20;
  }
  const [y1, m1, d1] = goalTargetDate.split('-').map(Number);
  const [y2, m2, d2] = todayIso.split('-').map(Number);
  const diffDays = Math.round(
    (Date.UTC(y1, (m1 || 1) - 1, d1 || 1) - Date.UTC(y2, (m2 || 1) - 1, d2 || 1)) /
      (24 * 60 * 60 * 1000)
  );
  if (diffDays >= 126) return 20; // >= 18 Wochen
  if (diffDays >= 98) return 16; // >= 14 Wochen
  return 12;
}

/**
 * Akzeptiert MM:SS oder HH:MM:SS (z. B. 45:00 oder 1:45:00) und beim Marathon zusaetzlich
 * eindeutig HH:MM (z. B. "3:50" -> 3 Stunden 50 Minuten = 13800 Sek.). Prueft 10 Min. bis 12 Std.
 */
export function parseOptionalTargetTimeInput(
  raw: string,
  goalType?: CoachGoalType
): { value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };

  const parts = trimmed.split(':').map((p) => p.trim());
  if (parts.length !== 2 && parts.length !== 3) {
    return {
      value: null,
      error:
        goalType === 'marathon'
          ? 'Bitte Marathon-Zielzeit als H:MM oder H:MM:SS eingeben (z. B. 3:50 oder 3:50:00).'
          : 'Bitte Zielzeit als MM:SS oder HH:MM:SS eingeben (z. B. 48:00 oder 1:45:00).',
    };
  }

  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 0)) {
    return { value: null, error: 'Zielzeit darf nur Zahlen enthalten.' };
  }

  let totalSec = 0;
  if (nums.length === 2) {
    const [first, second] = nums;
    if (second >= 60) {
      return {
        value: null,
        error:
          goalType === 'marathon'
            ? 'Minuten müssen unter 60 liegen.'
            : 'Sekunden müssen unter 60 liegen.',
      };
    }
    // Beim Marathon ist eine Eingabe wie "3:50" (2..10 Stunden, < 60 Minuten) eindeutig HH:MM!
    if (goalType === 'marathon' && first >= 2 && first <= 10) {
      totalSec = first * 3600 + second * 60;
    } else {
      totalSec = first * 60 + second;
    }
  } else {
    const [hours, mins, secs] = nums;
    if (mins >= 60 || secs >= 60) {
      return { value: null, error: 'Minuten und Sekunden müssen unter 60 liegen.' };
    }
    totalSec = hours * 3600 + mins * 60 + secs;
  }

  if (totalSec < 600 || totalSec > 43200) {
    return {
      value: null,
      error:
        goalType === 'marathon'
          ? 'Marathon-Zielzeit bitte als H:MM oder H:MM:SS eingeben (z. B. 3:50 oder 3:50:00).'
          : 'Zielzeit muss zwischen 10:00 Minuten und 12:00:00 Stunden liegen.',
    };
  }

  return { value: totalSec };
}
