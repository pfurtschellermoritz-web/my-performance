import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  addDaysIso,
  analyzeAmazfitFatigueSignals,
  computeAdaptedNewWeekTargets,
  computeLateSyncWindowRecommendation,
  countConcreteRunDays,
  decideAdaptationTrigger,
  diffDaysIso,
  enforceNewWeekSafetyCaps,
  evaluateMarathonGoalReadiness,
  evaluatePlanSessions,
  evaluateRunGate,
  getTodayViennaIso,
  getWeekdayDe,
  isEquivalentPendingAdaptation,
  isStravaSyncFreshForPastDay,
  MARATHON_EXACT_DISTANCE_KM,
  RUNNING_WORKOUT_TYPES,
  scopeEditableSessionsForRecovery,
  selectMarathonTrainingMode,
  validateAdaptationProposal,
  type AdaptationTriggerType,
  type AdaptedNewWeekTargets,
  type AmazfitFatigueAnalysis,
  type AmazfitHealthDayInput,
  type GoalType,
  type MarathonGoalReadinessAssessment,
  type MarathonTrainingModeDecision,
  type PlanSessionSnapshot,
  type PreviousWeekPerformanceSummary,
  type SessionEvaluationSummary,
  type StravaActivityForMatch,
  type StravaSyncStateInput,
  type WeekdayDe,
  type WeekPhase,
  type WeekType,
  type WorkoutIntensity,
  type WorkoutType,
} from '../_shared/coach-rules.ts';
import {
  isAmazfitHealthRow,
  loadLatestRecoveryInputUpdatedAt,
  loadServerRecoveryContext,
  type CoachRecoveryContext,
  type ServerRecoveryContextResult,
} from '../_shared/recovery-context.ts';
import {
  buildDataContextSummary,
  loadCoachInputContext,
  type CoachInputContext,
} from '../running-coach-generate/context.ts';
import { GEMINI_MODEL } from '../running-coach-generate/gemini.ts';
import {
  generateAdaptationProposalWithGemini,
  generateWeekDetailWithGemini,
  type GenerateAdaptationInput,
  type GeneratedAdaptationDraft,
  type GeneratedWeekDaySession,
  type GenerateWeekDetailInput,
} from './adapt-gemini.ts';
import {
  runExtendedStravaLookback,
  type ExtendedStravaLookbackResult,
} from './late-strava-sync.ts';

export const IN_FLIGHT_LEASE_MS = 45_000;

export interface EvaluateRequestOptions {
  force?: boolean;
  allowExtendedStravaLookback?: boolean;
  afterDate?: string;
}

export interface AdaptiveEvaluationResult {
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
  lateStravaLookback: ExtendedStravaLookbackResult | null;
  fatigueAnalysis: AmazfitFatigueAnalysis | null;
  recoveryContext?: CoachRecoveryContext | null;
  trainingMode?: MarathonTrainingModeDecision | null;
  adaptedNewWeekTargets?: AdaptedNewWeekTargets | null;
  goalAssessment?: MarathonGoalReadinessAssessment | null;
  triggerType: AdaptationTriggerType | null;
  adaptationStatus:
    | 'none'
    | 'created'
    | 'kept_existing'
    | 'rejected_by_guardrails'
    | 'gemini_error';
  pendingAdaptation: Record<string, unknown> | null;
  expiredStaleAdaptation?: boolean;
  guardrailRejectedReasons: string[];
  geminiError: string | null;
}

export interface EvaluationDependencies {
  adminClient: SupabaseClient;
  userId: string;
  options?: EvaluateRequestOptions;
  now?: Date;
  loadContextFn?: (adminClient: SupabaseClient, userId: string) => Promise<CoachInputContext>;
  loadRecoveryFn?: (
    adminClient: SupabaseClient,
    userId: string,
    todayIso: string
  ) => Promise<ServerRecoveryContextResult>;
  loadLatestRecoveryInputUpdatedAtFn?: (
    adminClient: SupabaseClient,
    userId: string,
    todayIso: string
  ) => Promise<string | null>;
  generateWeekDetailFn?: (input: GenerateWeekDetailInput) => Promise<GeneratedWeekDaySession[]>;
  generateAdaptationFn?: (input: GenerateAdaptationInput) => Promise<GeneratedAdaptationDraft>;
  extendedStravaSyncFn?: (params: {
    adminClient: SupabaseClient;
    userId: string;
    afterDateIso: string;
  }) => Promise<ExtendedStravaLookbackResult>;
}

/**
 * Validiert optionale Request-Parameter fuer running-coach-evaluate serverseitig.
 */
export function parseEvaluateRequestBody(
  rawText: string,
  todayVienna: string
): EvaluateRequestOptions {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) return {};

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
  const result: EvaluateRequestOptions = {};

  if (body.force !== undefined) {
    if (typeof body.force !== 'boolean') {
      throw new Error('force muss ein Boolean sein.');
    }
    result.force = body.force;
  }

  if (body.allowExtendedStravaLookback !== undefined) {
    if (typeof body.allowExtendedStravaLookback !== 'boolean') {
      throw new Error('allowExtendedStravaLookback muss ein Boolean sein.');
    }
    result.allowExtendedStravaLookback = body.allowExtendedStravaLookback;
  }

  if (body.afterDate !== undefined && body.afterDate !== null) {
    if (typeof body.afterDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.afterDate.trim())) {
      throw new Error('afterDate muss im Format YYYY-MM-DD angegeben werden.');
    }
    const cleanDate = body.afterDate.trim();
    const ageDays = diffDaysIso(todayVienna, cleanDate);
    if (ageDays < 0 || ageDays > 30) {
      throw new Error('afterDate darf maximal 30 Tage in der Vergangenheit und nicht in der Zukunft liegen.');
    }
    result.afterDate = cleanDate;
  }

  return result;
}

function mapDbSessionToSnapshot(row: Record<string, unknown>): PlanSessionSnapshot {
  return {
    id: String(row.id),
    weekId: String(row.week_id),
    sessionDate: String(row.session_date),
    weekday: String(row.weekday) as WeekdayDe,
    title: String(row.title),
    workoutType: String(row.workout_type) as WorkoutType,
    workoutTypeLabel: String(row.workout_type_label),
    intensity: String(row.intensity) as WorkoutIntensity,
    targetDurationMin: Number(row.target_duration_min ?? 0),
    targetDistanceKm: Number(row.target_distance_km ?? 0),
    targetPaceRange: String(row.target_pace_range ?? 'Kein Tempo-Ziel'),
    targetHrHint: row.target_hr_hint ? String(row.target_hr_hint) : null,
    notes: row.notes ? String(row.notes) : null,
    planLocked: Boolean(row.plan_locked),
    status: String(row.status) as PlanSessionSnapshot['status'],
    completionSource:
      row.completion_source === 'strava' || row.completion_source === 'manual'
        ? row.completion_source
        : null,
    syncUncertain: Boolean(row.sync_uncertain),
    statusReason: row.status_reason ? String(row.status_reason) : null,
    manualCompletedAt: row.manual_completed_at ? String(row.manual_completed_at) : null,
    manualNote: row.manual_note ? String(row.manual_note) : null,
    matchedStravaActivityId: row.matched_strava_activity_id
      ? String(row.matched_strava_activity_id)
      : null,
    actualDistanceKm:
      row.actual_distance_km !== null && row.actual_distance_km !== undefined
        ? Number(row.actual_distance_km)
        : null,
    actualDurationMin:
      row.actual_duration_min !== null && row.actual_duration_min !== undefined
        ? Number(row.actual_duration_min)
        : null,
    actualAvgPaceSecPerKm:
      row.actual_avg_pace_sec_per_km !== null && row.actual_avg_pace_sec_per_km !== undefined
        ? Number(row.actual_avg_pace_sec_per_km)
        : null,
    actualAvgHr:
      row.actual_avg_hr !== null && row.actual_avg_hr !== undefined
        ? Number(row.actual_avg_hr)
        : null,
    complianceRating: (row.compliance_rating as PlanSessionSnapshot['complianceRating']) ?? null,
  };
}

function mapDbActivityToMatch(row: Record<string, unknown>): StravaActivityForMatch {
  return {
    id: String(row.id),
    activityDate: String(row.activity_date),
    name: String(row.name ?? ''),
    sportType: String(row.sport_type ?? ''),
    activityCategory: String(row.activity_category) as StravaActivityForMatch['activityCategory'],
    distanceM: Number(row.distance_m ?? 0) || 0,
    movingTimeSec: Number(row.moving_time_sec ?? 0) || 0,
    averagePaceSecPerKm:
      typeof row.average_pace_sec_per_km === 'number' ? row.average_pace_sec_per_km : null,
    hasHeartrate: Boolean(row.has_heartrate),
    averageHeartrate:
      row.average_heartrate !== null && row.average_heartrate !== undefined
        ? Number(row.average_heartrate)
        : null,
  };
}

function mapDbHealthToFatigueInput(row: Record<string, unknown>): AmazfitHealthDayInput {
  return {
    metricDate: String(row.metric_date),
    restingHrBpm:
      row.resting_hr_bpm !== null && row.resting_hr_bpm !== undefined
        ? Number(row.resting_hr_bpm)
        : null,
    sleepTotalMinutes:
      row.sleep_total_minutes !== null && row.sleep_total_minutes !== undefined
        ? Number(row.sleep_total_minutes)
        : null,
    sleepScore:
      row.sleep_score !== null && row.sleep_score !== undefined ? Number(row.sleep_score) : null,
    stressAvg:
      row.stress_avg !== null && row.stress_avg !== undefined ? Number(row.stress_avg) : null,
    spo2AvgPct:
      row.spo2_avg_pct !== null && row.spo2_avg_pct !== undefined
        ? Number(row.spo2_avg_pct)
        : null,
    spo2SampleCount:
      row.spo2_sample_count !== null && row.spo2_sample_count !== undefined
        ? Number(row.spo2_sample_count)
        : null,
    trainingLoad:
      row.training_load !== null && row.training_load !== undefined
        ? Number(row.training_load)
        : null,
    hrvRmssdMs:
      row.hrv_rmssd_ms !== null && row.hrv_rmssd_ms !== undefined
        ? Number(row.hrv_rmssd_ms)
        : null,
  };
}

function buildDateRangeInclusive(startIso: string, endIso: string): string[] {
  const days = diffDaysIso(endIso, startIso);
  if (days < 0) return [];
  const out: string[] = [];
  for (let i = 0; i <= days; i++) {
    out.push(addDaysIso(startIso, i));
  }
  return out;
}

async function tryLoadProfileNotes(
  adminClient: SupabaseClient,
  userId: string
): Promise<string | null> {
  try {
    const res = await adminClient
      .from('running_coach_profiles')
      .select('notes')
      .eq('user_id', userId)
      .maybeSingle();
    if (res.error || !res.data) return null;
    const raw = (res.data as Record<string, unknown>).notes;
    return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Kernfunktion der adaptiven Evaluierungs-Engine (Phase 9.2-C):
 * - Atomare serverseitige Parallelitaets-Absicherung ueber PostgreSQL Compare-And-Swap (CAS)
 *   auf `training_plans.last_evaluated_at` (keine neue Migration erforderlich!).
 * - Deterministischer Soll-/Ist-Abgleich (Laufen, Krafttraining, manuell, Ruhetag, unsicherer Sync).
 * - Erweiterter >7-Tage-Strava-Lookback fuer verspaetete Aktivitaeten ohne Stoerung des 30-Min-Auto-Syncs.
 * - Automatische Detailgenerierung neu begonnener Marathonwochen (`is_detailed_generated`).
 * - Amazfit-Ermuedungsanalyse (nur echte Daten, Baseline-gesichert, ohne HRV/Recovery).
 * - Guardrail-gepruefte, bestaetigungspflichtige KI-Anpassungsvorschlaege (`status = 'pending'`).
 */
export async function runAdaptiveEvaluation(
  deps: EvaluationDependencies
): Promise<AdaptiveEvaluationResult> {
  const { adminClient, userId } = deps;
  const options = deps.options ?? {};
  const now = deps.now ?? new Date();
  const nowMs = now.getTime();
  const todayVienna = getTodayViennaIso(now);
  const currentIso = () => (deps.now ? new Date(nowMs + 10).toISOString() : new Date().toISOString());

  const loadContextFn = deps.loadContextFn ?? loadCoachInputContext;
  const loadRecoveryFn = deps.loadRecoveryFn ?? loadServerRecoveryContext;
  const loadLatestRecoveryInputUpdatedAtFn =
    deps.loadLatestRecoveryInputUpdatedAtFn ?? loadLatestRecoveryInputUpdatedAt;
  const generateWeekDetailFn = deps.generateWeekDetailFn ?? generateWeekDetailWithGemini;
  const generateAdaptationFn = deps.generateAdaptationFn ?? generateAdaptationProposalWithGemini;
  const extendedStravaSyncFn = deps.extendedStravaSyncFn ?? runExtendedStravaLookback;

  // 1. Aktiven Trainingsplan laden
  const { data: activePlan, error: planErr } = await adminClient
    .from('training_plans')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();

  if (planErr) {
    console.error('[running-coach-evaluate] Aktiver Plan nicht ladbar:', planErr.code);
    throw new Error('Aktiver Trainingsplan konnte nicht geladen werden.');
  }

  if (!activePlan) {
    return {
      status: 'no_active_plan',
      skipped: true,
      reason: 'no_active_plan',
      todayDateVienna: todayVienna,
      planId: null,
      currentWeekId: null,
      currentWeekNumber: null,
      generatedNewWeekDetails: false,
      updatedSessionCount: 0,
      lateReconciledCount: 0,
      lateStravaLookback: null,
      fatigueAnalysis: null,
      triggerType: null,
      adaptationStatus: 'none',
      pendingAdaptation: null,
      guardrailRejectedReasons: [],
      geminiError: null,
    };
  }

  const planId = String(activePlan.id);
  const prevLastEvaluatedAt: string | null = activePlan.last_evaluated_at
    ? String(activePlan.last_evaluated_at)
    : null;
  const prevEvaluatedStravaSyncAt: string | null = activePlan.last_evaluated_strava_sync_at
    ? String(activePlan.last_evaluated_strava_sync_at)
    : null;
  const prevEvaluatedHealthDate: string | null = activePlan.last_evaluated_health_date
    ? String(activePlan.last_evaluated_health_date)
    : null;

  // 2. Wochen, Strava-Status, Amazfit-Tage (14 Tage inkl. spo2_sample_count) & Sessions laden
  const healthSinceIso = addDaysIso(todayVienna, -15);
  const [weeksRes, stravaStatusRes, healthRes, sessionsRes, existingPendingRes] = await Promise.all([
    adminClient
      .from('training_plan_weeks')
      .select('*')
      .eq('plan_id', planId)
      .eq('user_id', userId)
      .order('week_number', { ascending: true }),
    adminClient
      .from('strava_connection_status')
      .select('is_connected, last_sync_at, last_sync_status')
      .eq('user_id', userId)
      .maybeSingle(),
    adminClient
      .from('daily_health_metrics')
      .select(
        'metric_date, resting_hr_bpm, sleep_total_minutes, sleep_score, stress_avg, spo2_avg_pct, spo2_sample_count, training_load, hrv_rmssd_ms, data_sources, snapshot_count, last_snapshot_id, last_recorded_at'
      )
      .eq('user_id', userId)
      .gte('metric_date', healthSinceIso)
      .lte('metric_date', todayVienna)
      .order('metric_date', { ascending: false })
      .limit(15),
    adminClient
      .from('training_plan_sessions')
      .select('*')
      .eq('plan_id', planId)
      .eq('user_id', userId)
      .order('session_date', { ascending: true }),
    adminClient
      .from('training_plan_adaptations')
      .select('*')
      .eq('plan_id', planId)
      .eq('user_id', userId)
      .eq('status', 'pending')
      .maybeSingle(),
  ]);

  if (weeksRes.error || sessionsRes.error || healthRes.error || stravaStatusRes.error) {
    throw new Error('Trainings- oder Gesundheitsdaten fuer die Evaluierung konnten nicht geladen werden.');
  }

  const weeks = (weeksRes.data ?? []) as Record<string, unknown>[];
  const allSessions = ((sessionsRes.data ?? []) as Record<string, unknown>[]).map(
    mapDbSessionToSnapshot
  );
  // Strikte Trennung: reine Strava-only-Zeilen aus daily_health_metrics ausschliessen
  const rawHealthRows = (healthRes.data ?? []) as Record<string, unknown>[];
  const filteredAmazfitRows = rawHealthRows.filter((row) =>
    isAmazfitHealthRow({
      metric_date: String(row.metric_date ?? ''),
      resting_hr_bpm:
        row.resting_hr_bpm !== null && row.resting_hr_bpm !== undefined
          ? Number(row.resting_hr_bpm)
          : null,
      sleep_total_minutes:
        row.sleep_total_minutes !== null && row.sleep_total_minutes !== undefined
          ? Number(row.sleep_total_minutes)
          : null,
      sleep_score:
        row.sleep_score !== null && row.sleep_score !== undefined ? Number(row.sleep_score) : null,
      stress_avg:
        row.stress_avg !== null && row.stress_avg !== undefined ? Number(row.stress_avg) : null,
      spo2_avg_pct:
        row.spo2_avg_pct !== null && row.spo2_avg_pct !== undefined
          ? Number(row.spo2_avg_pct)
          : null,
      spo2_sample_count:
        row.spo2_sample_count !== null && row.spo2_sample_count !== undefined
          ? Number(row.spo2_sample_count)
          : 0,
      training_load:
        row.training_load !== null && row.training_load !== undefined
          ? Number(row.training_load)
          : null,
      hrv_rmssd_ms:
        row.hrv_rmssd_ms !== null && row.hrv_rmssd_ms !== undefined
          ? Number(row.hrv_rmssd_ms)
          : null,
      data_sources: Array.isArray(row.data_sources) ? (row.data_sources as string[]) : [],
      snapshot_count:
        row.snapshot_count !== null && row.snapshot_count !== undefined
          ? Number(row.snapshot_count)
          : 0,
      last_snapshot_id: typeof row.last_snapshot_id === 'string' ? row.last_snapshot_id : null,
    })
  );
  const healthDays = filteredAmazfitRows.map(mapDbHealthToFatigueInput);
  const latestHealthDate = healthDays[0]?.metricDate ?? null;

  const stravaStatus: StravaSyncStateInput = {
    isConnected: Boolean(stravaStatusRes.data?.is_connected),
    lastSyncAt: stravaStatusRes.data?.last_sync_at ? String(stravaStatusRes.data.last_sync_at) : null,
    lastSyncStatus:
      (stravaStatusRes.data?.last_sync_status as StravaSyncStateInput['lastSyncStatus']) ?? null,
  };

  let existingPending = (existingPendingRes.data as Record<string, unknown> | null) ?? null;

  // Aktuelle Woche bestimmen
  const currentWeek =
    weeks.find(
      (w) => todayVienna >= String(w.start_date) && todayVienna <= String(w.end_date)
    ) ?? null;

  if (!currentWeek && todayVienna > String(activePlan.end_date)) {
    return {
      status: 'plan_completed',
      skipped: true,
      reason: 'plan_date_range_ended',
      todayDateVienna: todayVienna,
      planId,
      currentWeekId: null,
      currentWeekNumber: null,
      generatedNewWeekDetails: false,
      updatedSessionCount: 0,
      lateReconciledCount: 0,
      lateStravaLookback: null,
      fatigueAnalysis: null,
      triggerType: null,
      adaptationStatus: 'none',
      pendingAdaptation: existingPending,
      guardrailRejectedReasons: [],
      geminiError: null,
    };
  }

  const hasActiveWeekDetailGenerated = currentWeek ? Boolean(currentWeek.is_detailed_generated) : true;
  const hasUncertainPastSessions = allSessions.some(
    (s) => diffDaysIso(todayVienna, s.sessionDate) > 0 && s.syncUncertain
  );

  // 3. Vorpruefung gegen zeitgleiche/laufende Evaluierung & Debounce-Gate
  const prevEvalMs = prevLastEvaluatedAt ? Date.parse(prevLastEvaluatedAt) : NaN;
  const stravaSyncMs = stravaStatus.lastSyncAt ? Date.parse(stravaStatus.lastSyncAt) : NaN;
  const isWithinInFlightLease = Number.isFinite(prevEvalMs) && nowMs - prevEvalMs < IN_FLIGHT_LEASE_MS;
  const hasNewerStravaSyncThanClaim =
    Number.isFinite(stravaSyncMs) && Number.isFinite(prevEvalMs) && stravaSyncMs > prevEvalMs;

  if (isWithinInFlightLease && !hasNewerStravaSyncThanClaim && !options.force) {
    return {
      status: 'already_running',
      skipped: true,
      reason: 'concurrent_evaluation_in_progress',
      todayDateVienna: todayVienna,
      planId,
      currentWeekId: currentWeek ? String(currentWeek.id) : null,
      currentWeekNumber: currentWeek ? Number(currentWeek.week_number) : null,
      generatedNewWeekDetails: false,
      updatedSessionCount: 0,
      lateReconciledCount: 0,
      lateStravaLookback: null,
      fatigueAnalysis: null,
      triggerType: null,
      adaptationStatus: existingPending ? 'kept_existing' : 'none',
      pendingAdaptation: existingPending,
      guardrailRejectedReasons: [],
      geminiError: null,
    };
  }

  let latestRecoveryInputUpdatedAt: string | null = null;
  try {
    latestRecoveryInputUpdatedAt = await loadLatestRecoveryInputUpdatedAtFn(
      adminClient,
      userId,
      todayVienna
    );
  } catch {
    latestRecoveryInputUpdatedAt = null;
  }

  const gate = evaluateRunGate({
    todayVienna,
    nowMs,
    lastEvaluatedAt: prevLastEvaluatedAt,
    lastEvaluatedStravaSyncAt: prevEvaluatedStravaSyncAt,
    lastEvaluatedHealthDate: prevEvaluatedHealthDate,
    currentStravaLastSyncAt: stravaStatus.lastSyncAt,
    currentLatestHealthDate: latestHealthDate,
    latestRecoveryInputUpdatedAt,
    hasActiveWeekDetailGenerated,
    hasUncertainPastSessions,
    force: Boolean(options.force || options.afterDate),
  });

  if (!gate.shouldEvaluate) {
    return {
      status: 'skipped',
      skipped: true,
      reason: gate.reason,
      todayDateVienna: todayVienna,
      planId,
      currentWeekId: currentWeek ? String(currentWeek.id) : null,
      currentWeekNumber: currentWeek ? Number(currentWeek.week_number) : null,
      generatedNewWeekDetails: false,
      updatedSessionCount: 0,
      lateReconciledCount: 0,
      lateStravaLookback: null,
      fatigueAnalysis: null,
      triggerType: null,
      adaptationStatus: existingPending ? 'kept_existing' : 'none',
      pendingAdaptation: existingPending,
      guardrailRejectedReasons: [],
      geminiError: null,
    };
  }

  // 4. ATOMARER DB-Compare-And-Swap (CAS) Lease auf training_plans.last_evaluated_at
  //    Garantiert bei mehreren zeitgleichen HTTP-Anfragen auf PostgreSQL-Ebene,
  //    dass exakt EIN Request fortfaehrt und alle anderen kontrolliert beenden.
  let claimMs = nowMs;
  let claimIso = new Date(claimMs).toISOString();
  if (prevLastEvaluatedAt && claimIso === prevLastEvaluatedAt) {
    claimMs += 1;
    claimIso = new Date(claimMs).toISOString();
  }

  const baseClaimQuery = adminClient
    .from('training_plans')
    .update({ last_evaluated_at: claimIso })
    .eq('id', planId)
    .eq('user_id', userId)
    .eq('status', 'active');

  const claimResult =
    prevLastEvaluatedAt === null
      ? await baseClaimQuery.is('last_evaluated_at', null).select('id, last_evaluated_at')
      : await baseClaimQuery
          .eq('last_evaluated_at', prevLastEvaluatedAt)
          .select('id, last_evaluated_at');

  if (claimResult.error) {
    console.error('[running-coach-evaluate] CAS-Lock Fehler:', claimResult.error.code);
    throw new Error('Evaluierungs-Sperre konnte nicht gesetzt werden.');
  }

  const claimedRows = (claimResult.data ?? []) as Record<string, unknown>[];
  if (claimedRows.length !== 1) {
    // Paralleler HTTP-Aufruf war schneller -> kontrolliert beenden, keine doppelten Gemini-Calls!
    return {
      status: 'already_running',
      skipped: true,
      reason: 'concurrent_evaluation_in_progress',
      todayDateVienna: todayVienna,
      planId,
      currentWeekId: currentWeek ? String(currentWeek.id) : null,
      currentWeekNumber: currentWeek ? Number(currentWeek.week_number) : null,
      generatedNewWeekDetails: false,
      updatedSessionCount: 0,
      lateReconciledCount: 0,
      lateStravaLookback: null,
      fatigueAnalysis: null,
      triggerType: null,
      adaptationStatus: existingPending ? 'kept_existing' : 'none',
      pendingAdaptation: existingPending,
      guardrailRejectedReasons: [],
      geminiError: null,
    };
  }

  let casClaimReleased = false;
  const releaseCasOnError = async () => {
    if (casClaimReleased) return;
    casClaimReleased = true;
    await adminClient
      .from('training_plans')
      .update({ last_evaluated_at: prevLastEvaluatedAt })
      .eq('id', planId)
      .eq('user_id', userId)
      .eq('last_evaluated_at', claimIso);
  };

  try {
    // 5. Pruefen, ob ein erweiterter >7-Tage-Strava-Lookback noetig oder angefordert ist
    const preLateWindow = computeLateSyncWindowRecommendation(
      allSessions,
      todayVienna,
      stravaStatus
    );

    const effectiveAfterDate =
      options.afterDate ??
      (options.allowExtendedStravaLookback !== false && preLateWindow.needsExtendedStravaLookback
        ? preLateWindow.recommendedLookbackAfterIso
        : null);

    let lateStravaLookback: ExtendedStravaLookbackResult | null = null;
    if (effectiveAfterDate && stravaStatus.isConnected) {
      lateStravaLookback = await extendedStravaSyncFn({
        adminClient,
        userId,
        afterDateIso: effectiveAfterDate,
      });
    }

    // 6. Strava-Aktivitaeten fuer den gesamten relevanten Zeitraum laden (mind. 14 Tage oder ab Planstart)
    const lookback14 = addDaysIso(todayVienna, -14);
    const planStartIso = String(activePlan.start_date);
    const activitiesSinceIso = planStartIso < lookback14 ? planStartIso : lookback14;

    const { data: rawActivities, error: actErr } = await adminClient
      .from('strava_activities')
      .select(
        'id, activity_date, name, sport_type, activity_category, distance_m, moving_time_sec, average_pace_sec_per_km, has_heartrate, average_heartrate'
      )
      .eq('user_id', userId)
      .gte('activity_date', activitiesSinceIso)
      .order('start_date', { ascending: false })
      .limit(120);

    if (actErr) {
      console.error('[running-coach-evaluate] Strava-Aktivitaeten nicht ladbar:', actErr.code);
      throw new Error('Strava-Aktivitaeten konnten fuer den Abgleich nicht geladen werden.');
    }

    const activities = ((rawActivities ?? []) as Record<string, unknown>[]).map(mapDbActivityToMatch);

    // 7. Deterministischer Soll-/Ist-Abgleich (veraendert NIEMALS Soll-Felder!)
    const evalSummary = evaluatePlanSessions(allSessions, activities, stravaStatus, todayVienna);
    let updatedSessionCount = 0;

    for (const patch of evalSummary.patches) {
      if (!patch.changed) continue;

      const { error: patchErr } = await adminClient
        .from('training_plan_sessions')
        .update({
          status: patch.nextStatus,
          completion_source: patch.nextCompletionSource,
          sync_uncertain: patch.nextSyncUncertain,
          status_reason: patch.nextStatusReason,
          plan_locked: patch.nextPlanLocked,
          matched_strava_activity_id: patch.matchedStravaActivityId,
          actual_distance_km: patch.actualDistanceKm,
          actual_duration_min: patch.actualDurationMin,
          actual_avg_pace_sec_per_km: patch.actualAvgPaceSecPerKm,
          actual_avg_hr: patch.actualAvgHr,
          compliance_rating: patch.complianceRating,
        })
        .eq('id', patch.sessionId)
        .eq('plan_id', planId)
        .eq('user_id', userId);

      if (patchErr) {
        console.error('[running-coach-evaluate] Session-Status-Update fehlgeschlagen:', patchErr.code);
        throw new Error('Trainingsstatus konnte nicht aktualisiert werden.');
      }
      updatedSessionCount++;
    }

    // Aktualisierte Session-Liste im Speicher nachfuehren
    const patchMap = new Map(evalSummary.patches.map((p) => [p.sessionId, p]));
    let workingSessions: PlanSessionSnapshot[] = allSessions.map((s) => {
      const p = patchMap.get(s.id);
      if (!p) return s;
      return {
        ...s,
        status: p.nextStatus,
        completionSource: p.nextCompletionSource,
        syncUncertain: p.nextSyncUncertain,
        statusReason: p.nextStatusReason,
        planLocked: p.nextPlanLocked,
        matchedStravaActivityId: p.matchedStravaActivityId,
        actualDistanceKm: p.actualDistanceKm,
        actualDurationMin: p.actualDurationMin,
        actualAvgPaceSecPerKm: p.actualAvgPaceSecPerKm,
        actualAvgHr: p.actualAvgHr,
        complianceRating: p.complianceRating,
      };
    });

    // Wenn eine zuvor verpasste Einheit durch verspaeteten Strava-Sync doch absolviert wurde,
    // alten offenen pending-Vorschlag sauber mit resolved_at schliessen!
    if (evalSummary.shouldExpirePendingAdaptation && existingPending) {
      const expireIso = currentIso();
      await adminClient
        .from('training_plan_adaptations')
        .update({ status: 'expired', resolved_at: expireIso })
        .eq('id', String(existingPending.id))
        .eq('user_id', userId)
        .eq('status', 'pending');
      existingPending = null;
    }

    // 8. Automatische Detailgenerierung einer neu begonnenen Marathon-Woche (is_detailed_generated = false)
    //    WICHTIG (Phase 10.2): Zuerst deterministische Wochen-zu-Wochen-Adaption (verpasste Einheiten,
    //    komplett ausgefallene Wochen, unsicherer Strava-Sync, ungeplante Zusatzlaeufe & reale Amazfit-Signale)
    //    berechnen und danach auf die von Gemini erzeugten Einheiten strikt durchsetzen!
    let generatedNewWeekDetails = false;
    let coachContext: CoachInputContext | null = null;
    let geminiError: string | null = null;
    let adaptedNewWeekTargets: AdaptedNewWeekTargets | null = null;
    let goalAssessment: MarathonGoalReadinessAssessment | null = null;

    const loadedProfileNotes = await tryLoadProfileNotes(adminClient, userId);
    const preWeekFatigue = analyzeAmazfitFatigueSignals(
      healthDays,
      todayVienna,
      null,
      loadedProfileNotes
    );

    // Phase 4.3.17 (R2): Serverseitigen Recovery-Kontext rechtzeitig VOR der Wochenwechsel-Logik laden,
    // damit sowohl neue Wochen (W15/W17) als auch laufende Anpassungsvorschlaege denselben Kontext nutzen!
    const serverRecoveryResult = await loadRecoveryFn(adminClient, userId, todayVienna);
    const serverRecoveryContext: CoachRecoveryContext = serverRecoveryResult.context;

    if (currentWeek && !Boolean(currentWeek.is_detailed_generated)) {
      const currentWeekId = String(currentWeek.id);
      const existingForWeek = workingSessions.filter((s) => s.weekId === currentWeekId);

      if (existingForWeek.length > 0) {
        // Schutz vor doppelter Generierung: Sessions existieren bereits -> Flag nur sauber nachziehen
        await adminClient
          .from('training_plan_weeks')
          .update({ is_detailed_generated: true })
          .eq('id', currentWeekId)
          .eq('user_id', userId);
      } else {
        const weekStart = String(currentWeek.start_date);
        const weekEnd = String(currentWeek.end_date);
        const effectiveStart = weekStart < todayVienna ? todayVienna : weekStart;
        const datesToPlan = buildDateRangeInclusive(effectiveStart, weekEnd);

        if (datesToPlan.length > 0) {
          try {
            coachContext = await loadContextFn(adminClient, userId);

            // Reale Leistung der Vorwochen deterministisch aus Sessions + Strava-Aktivitaeten ermitteln
            // (erkennt auch komplett ausgefallene Wochen, in denen die App nicht geoeffnet wurde!)
            const currentWeekNum = Number(currentWeek.week_number);
            const previousWeeksPerf: PreviousWeekPerformanceSummary[] = weeks
              .filter((w) => Number(w.week_number) < currentWeekNum)
              .map((w) => {
                const wStart = String(w.start_date);
                const wEnd = String(w.end_date);
                const wSessions = workingSessions.filter((s) => s.weekId === String(w.id));
                const stravaRunsInWeek = activities.filter(
                  (a) =>
                    a.activityCategory === 'running' &&
                    a.distanceM >= 1000 &&
                    a.activityDate >= wStart &&
                    a.activityDate <= wEnd
                );

                const sessionRunKm = wSessions.reduce(
                  (sum, s) =>
                    sum +
                    (RUNNING_WORKOUT_TYPES.has(s.workoutType) || s.complianceRating === 'unplanned_run'
                      ? (s.actualDistanceKm ?? 0)
                      : 0),
                  0
                );
                const stravaRunKm =
                  stravaRunsInWeek.reduce((sum, a) => sum + a.distanceM, 0) / 1000;
                const unplannedRunKm = wSessions
                  .filter((s) => s.complianceRating === 'unplanned_run')
                  .reduce((sum, s) => sum + (s.actualDistanceKm ?? 0), 0);

                const maxSessionRunKm = wSessions.reduce(
                  (max, s) => Math.max(max, s.actualDistanceKm ?? 0),
                  0
                );
                const maxStravaRunKm = stravaRunsInWeek.reduce(
                  (max, a) => Math.max(max, a.distanceM / 1000),
                  0
                );

                const completedRunSessions = Math.max(
                  wSessions.filter(
                    (s) => s.status === 'completed' && RUNNING_WORKOUT_TYPES.has(s.workoutType)
                  ).length,
                  stravaRunsInWeek.length
                );

                return {
                  weekNumber: Number(w.week_number),
                  weekType: String(w.week_type) as WeekType,
                  targetWeeklyKm: Number(w.target_weekly_km ?? 0),
                  targetRunDays: Number(w.target_run_days ?? activePlan.runs_per_week ?? 3),
                  targetLongRunKm:
                    w.target_long_run_km !== null && w.target_long_run_km !== undefined
                      ? Number(w.target_long_run_km)
                      : null,
                  completedRunSessions,
                  missedSessions: wSessions.filter((s) => s.status === 'missed').length,
                  uncertainPastSessions: wSessions.filter((s) => s.syncUncertain).length,
                  actualRunKm: Math.round(Math.max(sessionRunKm, stravaRunKm) * 10) / 10,
                  unplannedRunKm: Math.round(unplannedRunKm * 10) / 10,
                  longestActualRunKm: Math.round(Math.max(maxSessionRunKm, maxStravaRunKm) * 10) / 10,
                  higherLoadSessions: wSessions.filter(
                    (s) =>
                      s.status === 'completed' &&
                      (s.complianceRating === 'longer' || s.complianceRating === 'harder')
                  ).length,
                  focusSummary: String(w.focus_summary ?? ''),
                  stravaSyncConfirmed: isStravaSyncFreshForPastDay(wEnd, stravaStatus),
                };
              });

            const previousWeeksSummary = previousWeeksPerf.map((w) => ({
              weekNumber: w.weekNumber,
              targetWeeklyKm: w.targetWeeklyKm,
              completedSessions: w.completedRunSessions,
              missedSessions: w.missedSessions,
              uncertainPastSessions: w.uncertainPastSessions,
              actualRunKm: w.actualRunKm,
              unplannedRunKm: w.unplannedRunKm,
              longestActualRunKm: w.longestActualRunKm,
            }));

            const totalWeeksPlan = Number(activePlan.total_weeks ?? weeks.length);

            const recentMissedTotal = previousWeeksPerf
              .slice(-2)
              .reduce((sum, w) => sum + w.missedSessions, 0);
            const recentPlannedRuns = previousWeeksPerf
              .slice(-2)
              .reduce((sum, w) => sum + Math.max(1, w.targetRunDays), 0);
            const preWeekMissedRatio =
              recentPlannedRuns > 0 ? recentMissedTotal / recentPlannedRuns : null;
            const preWeekTrainingMode = selectMarathonTrainingMode({
              profile: {
                goalType: coachContext.profile.goalType,
                goalTargetDate: coachContext.profile.goalTargetDate,
                goalTargetTimeSec: coachContext.profile.goalTargetTimeSec,
                runsPerWeek: Number(activePlan.runs_per_week ?? coachContext.profile.runsPerWeek ?? 4),
                experienceLevel: coachContext.profile.experienceLevel,
              },
              history: {
                avgWeeklyRunKm4Weeks: coachContext.runningStats.avgWeeklyRunKm4Weeks,
                runKmLast7Days: coachContext.runningStats.runKmLast7Days,
                longestRunKmLast8Weeks: coachContext.runningStats.longestRunKmLast8Weeks,
                runsLast28Days: coachContext.runningStats.runsLast28Days,
                avgRunPaceSecPerKm: coachContext.runningStats.avgRunPaceSecPerKm,
              },
              fitnessSignals: {
                vo2Max: coachContext.healthStats.latestVo2Max,
                restingHrBpm:
                  coachContext.healthStats.avgRestingHrBpm7d ??
                  coachContext.healthStats.latestRestingHrBpm,
                latestRestingHrBpm: coachContext.healthStats.latestRestingHrBpm,
                avgRestingHrBpm7d: coachContext.healthStats.avgRestingHrBpm7d,
                avgSleepMinutes7d: coachContext.healthStats.avgSleepMinutes7d,
                avgStress7d: coachContext.healthStats.avgStress7d,
                profileNotes: coachContext.profile.notes,
              },
              recovery: serverRecoveryContext,
              recentMissedSessionRatio: preWeekMissedRatio,
            });

            adaptedNewWeekTargets = computeAdaptedNewWeekTargets({
              plannedWeek: {
                weekNumber: currentWeekNum,
                phase: String(currentWeek.phase) as WeekPhase,
                weekType: String(currentWeek.week_type) as WeekType,
                targetWeeklyKm: Number(currentWeek.target_weekly_km ?? 0),
                targetRunDays: Number(currentWeek.target_run_days ?? activePlan.runs_per_week ?? 3),
                targetLongRunKm:
                  currentWeek.target_long_run_km !== null &&
                  currentWeek.target_long_run_km !== undefined
                    ? Number(currentWeek.target_long_run_km)
                    : null,
                focusSummary: String(currentWeek.focus_summary ?? ''),
              },
              previousWeeks: previousWeeksPerf,
              fatigueAnalysis: preWeekFatigue,
              profileNotes: coachContext.profile.notes,
              avgWeeklyRunKm4Weeks: coachContext.runningStats.avgWeeklyRunKm4Weeks,
              runsLast28Days: coachContext.runningStats.runsLast28Days,
              longestRunKmLast8Weeks: coachContext.runningStats.longestRunKmLast8Weeks,
              experienceLevel: coachContext.profile.experienceLevel,
              totalWeeks: totalWeeksPlan,
              raceBenchmarks: coachContext.raceBenchmarks,
              recovery: serverRecoveryContext,
              trainingMode: preWeekTrainingMode,
            });

            const remainingWeeks = Math.max(1, totalWeeksPlan - currentWeekNum + 1);
            const projectedPeakKm = weeks
              .filter((w) => String(w.week_type) !== 'race')
              .reduce((max, w) => Math.max(max, Number(w.target_weekly_km ?? 0)), 0);
            const projectedMaxLrKm = weeks
              .filter((w) => String(w.week_type) !== 'race')
              .reduce((max, w) => Math.max(max, Number(w.target_long_run_km ?? 0)), 0);

            goalAssessment = evaluateMarathonGoalReadiness({
              profile: {
                goalType: coachContext.profile.goalType,
                goalTargetDate: coachContext.profile.goalTargetDate,
                goalTargetTimeSec: coachContext.profile.goalTargetTimeSec,
                runsPerWeek: coachContext.profile.runsPerWeek,
                experienceLevel: coachContext.profile.experienceLevel,
              },
              history: {
                avgWeeklyRunKm4Weeks: coachContext.runningStats.avgWeeklyRunKm4Weeks,
                runKmLast7Days: coachContext.runningStats.runKmLast7Days,
                longestRunKmLast8Weeks: coachContext.runningStats.longestRunKmLast8Weeks,
                runsLast28Days: coachContext.runningStats.runsLast28Days,
                avgRunPaceSecPerKm: coachContext.runningStats.avgRunPaceSecPerKm,
              },
              fitnessSignals: {
                vo2Max: coachContext.healthStats.latestVo2Max,
                restingHrBpm:
                  coachContext.healthStats.avgRestingHrBpm7d ??
                  coachContext.healthStats.latestRestingHrBpm,
                latestRestingHrBpm: coachContext.healthStats.latestRestingHrBpm,
                avgRestingHrBpm7d: coachContext.healthStats.avgRestingHrBpm7d,
                avgSleepMinutes7d: coachContext.healthStats.avgSleepMinutes7d,
                avgStress7d: coachContext.healthStats.avgStress7d,
                profileNotes: coachContext.profile.notes,
              },
              raceBenchmarks: coachContext.raceBenchmarks,
              fatigueSeverity: preWeekFatigue.overallSeverity,
              weeksRemaining: remainingWeeks,
              projectedPeakWeeklyKm: projectedPeakKm > 0 ? projectedPeakKm : null,
              projectedMaxLongRunKm: projectedMaxLrKm > 0 ? projectedMaxLrKm : null,
              currentWeekNumber: currentWeekNum,
              recentMissedSessionRatio: preWeekMissedRatio,
              recovery: serverRecoveryContext,
            });

            const planGoalType = String(activePlan.goal_type ?? coachContext.profile.goalType) as GoalType;
            const effectiveRaceDate = activePlan.goal_target_date
              ? String(activePlan.goal_target_date)
              : weekEnd;

            const rawGeneratedDays = await generateWeekDetailFn({
              ctx: coachContext,
              weekMeta: {
                weekNumber: currentWeekNum,
                totalWeeks: totalWeeksPlan,
                startDate: weekStart,
                endDate: weekEnd,
                phase: String(currentWeek.phase) as WeekPhase,
                weekType: String(currentWeek.week_type) as WeekType,
                targetWeeklyKm: adaptedNewWeekTargets.targetWeeklyKm,
                targetRunDays: adaptedNewWeekTargets.targetRunDays,
                targetLongRunKm: adaptedNewWeekTargets.targetLongRunKm,
                focusSummary: adaptedNewWeekTargets.focusSummary,
                raceDate: effectiveRaceDate,
                goalType: planGoalType,
              },
              datesToPlan,
              previousWeeksSummary,
              adaptedTargets: adaptedNewWeekTargets,
              goalAssessment,
              recovery: serverRecoveryContext,
              trainingMode: preWeekTrainingMode,
            });

            const targetRacePaceSecPerKm =
              coachContext.profile.goalType === 'marathon' &&
              typeof coachContext.profile.goalTargetTimeSec === 'number' &&
              coachContext.profile.goalTargetTimeSec > 0
                ? Math.round(coachContext.profile.goalTargetTimeSec / MARATHON_EXACT_DISTANCE_KM)
                : null;

            // Deterministische Obergrenzen auf Gemini-Ausgabe erzwingen (KI kann Sicherheitslimits nie umgehen!)
            const { days: generatedDays } = enforceNewWeekSafetyCaps({
              days: rawGeneratedDays,
              adaptedTargets: adaptedNewWeekTargets,
              avgRunPaceSecPerKm: coachContext.runningStats.avgRunPaceSecPerKm,
              targetRacePaceSecPerKm,
              aerobicContext: {
                avgRunHrBpm: coachContext.runningStats.avgRunHrBpm,
                restingHrBpm:
                  coachContext.healthStats.avgRestingHrBpm7d ??
                  coachContext.healthStats.latestRestingHrBpm,
                hasElevatedLoadSignals: adaptedNewWeekTargets.mode === 'fatigue_conservative',
                avgWeeklyRunKm4Weeks: coachContext.runningStats.avgWeeklyRunKm4Weeks,
                longestRunKmLast8Weeks: coachContext.runningStats.longestRunKmLast8Weeks,
                raceBenchmarks: coachContext.raceBenchmarks,
              },
              weekType: String(currentWeek.week_type) as WeekType,
              raceDate: effectiveRaceDate,
              goalType: planGoalType,
            });

            // Strikte Vorabpruefung gegen DB-Constraints (keine vergangenen Tage, im Wochenzeitraum)
            const sessionRows = generatedDays.map((day) => {
              if (
                day.sessionDate < todayVienna ||
                day.sessionDate < weekStart ||
                day.sessionDate > weekEnd
              ) {
                throw new Error(
                  `Generiertes Datum (${day.sessionDate}) liegt ausserhalb von Woche ${currentWeekNum}.`
                );
              }
              const isRest = day.workoutType === 'rest';
              return {
                plan_id: planId,
                week_id: currentWeekId,
                user_id: userId,
                session_date: day.sessionDate,
                weekday: getWeekdayDe(day.sessionDate),
                title: day.title,
                workout_type: day.workoutType,
                workout_type_label: day.workoutTypeLabel,
                intensity: isRest ? 'rest' : day.intensity,
                target_duration_min: isRest ? 0 : day.targetDurationMin,
                target_distance_km:
                  isRest || day.workoutType === 'strength' || day.workoutType === 'cross_training'
                    ? 0
                    : day.targetDistanceKm,
                target_pace_range:
                  isRest || day.workoutType === 'strength' || day.workoutType === 'cross_training'
                    ? 'Kein Tempo-Ziel'
                    : day.targetPaceRange,
                target_hr_hint: day.targetHrHint,
                notes: day.notes,
                plan_locked: false,
                status: isRest ? 'rest' : 'open',
                completion_source: null,
                sync_uncertain: false,
                status_reason: isRest
                  ? 'Geplanter Ruhetag zur Regeneration.'
                  : day.sessionDate === todayVienna
                    ? 'Fuer heute geplant.'
                    : 'Geplante kommende Einheit.',
              };
            });

            const { data: insertedWeekSessions, error: weekSessErr } = await adminClient
              .from('training_plan_sessions')
              .insert(sessionRows)
              .select('*')
              .order('session_date', { ascending: true });

            if (
              weekSessErr ||
              !insertedWeekSessions ||
              insertedWeekSessions.length !== sessionRows.length
            ) {
              // Halbfertige Woche sofort bereinigen; is_detailed_generated bleibt false!
              await adminClient
                .from('training_plan_sessions')
                .delete()
                .eq('week_id', currentWeekId)
                .eq('plan_id', planId)
                .eq('user_id', userId);
              throw new Error('Neue Wocheneinheiten konnten nicht vollstaendig gespeichert werden.');
            }

            // Erst NACH erfolgreicher Speicherung is_detailed_generated = true und EXAKT mit den
            // tatsaechlichen Tageseinheiten synchronisierte Wochenziele sichern (kein Summen-Drift in W02-W20)!
            const currentWeekType = String(currentWeek.week_type) as WeekType;
            const syncedWeeklyKm =
              Math.round(
                sessionRows.reduce((sum, s) => sum + Number(s.target_distance_km || 0), 0) * 10
              ) / 10;
            const syncedRunDays = countConcreteRunDays(
              sessionRows.map((s) => ({
                workoutType: s.workout_type,
                targetDistanceKm: s.target_distance_km,
              })),
              currentWeekType
            );
            const syncedLongRunKm =
              Math.round(
                sessionRows.reduce(
                  (max, s) => (s.target_distance_km > max ? s.target_distance_km : max),
                  0
                ) * 10
              ) / 10;

            const weekUpdatePayload: Record<string, unknown> = {
              is_detailed_generated: true,
              target_weekly_km: syncedWeeklyKm,
              target_run_days: syncedRunDays,
              target_long_run_km: syncedLongRunKm,
              focus_summary: adaptedNewWeekTargets.focusSummary,
            };
            const { error: flagErr } = await adminClient
              .from('training_plan_weeks')
              .update(weekUpdatePayload)
              .eq('id', currentWeekId)
              .eq('user_id', userId);

            if (flagErr) {
              throw new Error('Wochenstatus is_detailed_generated konnte nicht aktualisiert werden.');
            }

            currentWeek.target_weekly_km = syncedWeeklyKm;
            currentWeek.target_run_days = syncedRunDays;
            currentWeek.target_long_run_km = syncedLongRunKm;
            currentWeek.focus_summary = adaptedNewWeekTargets.focusSummary;

            const newSnapshots = (insertedWeekSessions as Record<string, unknown>[]).map(
              mapDbSessionToSnapshot
            );
            workingSessions = [...workingSessions, ...newSnapshots].sort((a, b) =>
              a.sessionDate.localeCompare(b.sessionDate)
            );
            generatedNewWeekDetails = true;
          } catch (weekErr) {
            // Bestehender Plan bleibt unbeschaedigt; Fehler transparent melden
            geminiError =
              weekErr instanceof Error
                ? weekErr.message
                : 'Detailplanung der neuen Woche fehlgeschlagen.';
            console.error('[running-coach-evaluate] Neue Wochenplanung fehlgeschlagen:', geminiError);
          }
        }
      }
    }

    // 9. Amazfit-Ermuedungsanalyse (nur echte Daten, Baseline-gesichert, ohne HRV/Recovery)
    const currentWeekId = currentWeek ? String(currentWeek.id) : null;
    const currentWeekSessions = currentWeekId
      ? workingSessions.filter((s) => s.weekId === currentWeekId)
      : [];

    const editableSessions = currentWeekSessions.filter(
      (s) => s.sessionDate >= todayVienna && !s.planLocked && s.status === 'open'
    );
    const nextOpenSession = editableSessions[0] ?? null;

    const effectiveProfileNotes = coachContext?.profile.notes ?? loadedProfileNotes;
    const fatigueAnalysis = analyzeAmazfitFatigueSignals(
      healthDays,
      todayVienna,
      nextOpenSession
        ? { workoutType: nextOpenSession.workoutType, intensity: nextOpenSession.intensity }
        : null,
      effectiveProfileNotes
    );

    // 9c. Phase 4.3.17: Dynamische Moduswahl (performance vs. conservative) bei jeder Evaluierung
    //     auf Basis von mehrtaegiger Recovery, aktueller Belastung & Ausfallquote – rein lesend
    //     auf dem aktiven Plan (ueberschreibt niemals akzeptierte Aenderungen oder aktive Sessions!).
    const pastRunSessionsInWeek = currentWeekSessions.filter(
      (s) => RUNNING_WORKOUT_TYPES.has(s.workoutType) && (s.status === 'completed' || s.status === 'missed')
    );
    const recentMissedRatioEval =
      pastRunSessionsInWeek.length >= 2
        ? pastRunSessionsInWeek.filter((s) => s.status === 'missed').length /
          pastRunSessionsInWeek.length
        : null;
    const dynamicTrainingMode: MarathonTrainingModeDecision = selectMarathonTrainingMode({
      profile: {
        goalType: (coachContext?.profile.goalType ??
          (String(activePlan.plan_scope) === 'marathon_block' ? 'marathon' : 'general_fitness')) as GoalType,
        goalTargetDate: coachContext?.profile.goalTargetDate ?? (activePlan.end_date ? String(activePlan.end_date) : null),
        goalTargetTimeSec: coachContext?.profile.goalTargetTimeSec ?? null,
        runsPerWeek: Number(activePlan.runs_per_week ?? coachContext?.profile.runsPerWeek ?? 4),
        experienceLevel: coachContext?.profile.experienceLevel ?? 'intermediate',
      },
      history: {
        avgWeeklyRunKm4Weeks:
          coachContext?.runningStats.avgWeeklyRunKm4Weeks ??
          Number(currentWeek?.target_weekly_km ?? 0),
        runKmLast7Days:
          coachContext?.runningStats.runKmLast7Days ??
          Number(currentWeek?.target_weekly_km ?? 0),
        longestRunKmLast8Weeks:
          coachContext?.runningStats.longestRunKmLast8Weeks ??
          Number(currentWeek?.target_long_run_km ?? 0),
        runsLast28Days:
          coachContext?.runningStats.runsLast28Days ??
          Math.max(4, Number(activePlan.runs_per_week ?? 4) * 3),
        avgRunPaceSecPerKm: coachContext?.runningStats.avgRunPaceSecPerKm ?? null,
      },
      fitnessSignals: {
        vo2Max: coachContext?.healthStats.latestVo2Max ?? null,
        restingHrBpm:
          coachContext?.healthStats.avgRestingHrBpm7d ??
          coachContext?.healthStats.latestRestingHrBpm ??
          null,
        latestRestingHrBpm: coachContext?.healthStats.latestRestingHrBpm ?? null,
        avgRestingHrBpm7d: coachContext?.healthStats.avgRestingHrBpm7d ?? null,
        avgSleepMinutes7d: coachContext?.healthStats.avgSleepMinutes7d ?? null,
        avgStress7d: coachContext?.healthStats.avgStress7d ?? null,
        profileNotes: effectiveProfileNotes,
      },
      recovery: serverRecoveryContext,
      recentMissedSessionRatio: recentMissedRatioEval,
    });

    // Trigger-Bewertung auf Basis der aktuellen Woche (nicht historischer abgeschlossener Wochen)
    const currentWeekEvalSummary: SessionEvaluationSummary = {
      ...evalSummary,
      missedCount: currentWeekSessions.filter((s) => s.status === 'missed').length,
      missedKeySessionCount: currentWeekSessions.filter(
        (s) =>
          s.status === 'missed' &&
          (s.workoutType === 'long_run' ||
            s.workoutType === 'tempo' ||
            s.workoutType === 'intervals')
      ).length,
      unplannedRunCount: currentWeekSessions.filter(
        (s) => s.status === 'rest' && s.complianceRating === 'unplanned_run'
      ).length,
      higherLoadCount: currentWeekSessions.filter(
        (s) =>
          s.status === 'completed' &&
          (s.complianceRating === 'longer' || s.complianceRating === 'harder')
      ).length,
      lowerLoadCount: currentWeekSessions.filter(
        (s) => s.status === 'completed' && s.complianceRating === 'shorter'
      ).length,
    };

    const trigger = decideAdaptationTrigger(
      currentWeekEvalSummary,
      fatigueAnalysis,
      editableSessions.length > 0,
      serverRecoveryContext,
      nextOpenSession
        ? { workoutType: nextOpenSession.workoutType, intensity: nextOpenSession.intensity }
        : null,
      dynamicTrainingMode
    );

    let adaptationStatus: AdaptiveEvaluationResult['adaptationStatus'] = existingPending
      ? 'kept_existing'
      : 'none';
    let finalPendingAdaptation: Record<string, unknown> | null = existingPending;
    let expiredStaleAdaptation = false;
    let guardrailRejectedReasons: string[] = [];

    // 9d. Automatisches Abloesen veralteter Recovery-Vorschlaege:
    //     Wenn ein offener pending-Vorschlag vom Typ `recovery_signal` existiert, die aktuelle
    //     Recovery-Engine jedoch KEINEN Anpassungsbedarf mehr feststellt, wird der veraltete
    //     Vorschlag sauber auf `expired` gesetzt statt weiter angezeigt zu werden.
    if (
      existingPending &&
      String(existingPending.trigger_type) === 'recovery_signal' &&
      !trigger.shouldProposeAdaptation
    ) {
      const expireIso = currentIso();
      await adminClient
        .from('training_plan_adaptations')
        .update({ status: 'expired', resolved_at: expireIso })
        .eq('id', String(existingPending.id))
        .eq('user_id', userId)
        .eq('status', 'pending');
      existingPending = null;
      finalPendingAdaptation = null;
      adaptationStatus = 'none';
      expiredStaleAdaptation = true;
    }

    // 10. Gemini-Anpassungsvorschlag NUR bei echtem Ausloeser (und immer bestaetigungspflichtig!)
    const effectiveEditableSessions =
      trigger.triggerType === 'recovery_signal'
        ? scopeEditableSessionsForRecovery(editableSessions, todayVienna, serverRecoveryContext)
        : editableSessions;

    if (
      trigger.shouldProposeAdaptation &&
      trigger.triggerType &&
      effectiveEditableSessions.length > 0 &&
      currentWeek &&
      !geminiError
    ) {
      try {
        if (!coachContext) {
          coachContext = await loadContextFn(adminClient, userId);
        }

        if (!goalAssessment) {
          const totalWeeksPlan = Number(activePlan.total_weeks ?? weeks.length);
          const currentWeekNum = Number(currentWeek.week_number);
          const projectedPeakKm = weeks
            .filter((w) => String(w.week_type) !== 'race')
            .reduce((max, w) => Math.max(max, Number(w.target_weekly_km ?? 0)), 0);
          const projectedMaxLrKm = weeks
            .filter((w) => String(w.week_type) !== 'race')
            .reduce((max, w) => Math.max(max, Number(w.target_long_run_km ?? 0)), 0);

          goalAssessment = evaluateMarathonGoalReadiness({
            profile: {
              goalType: coachContext.profile.goalType,
              goalTargetDate: coachContext.profile.goalTargetDate,
              goalTargetTimeSec: coachContext.profile.goalTargetTimeSec,
              runsPerWeek: coachContext.profile.runsPerWeek,
              experienceLevel: coachContext.profile.experienceLevel,
            },
            history: {
              avgWeeklyRunKm4Weeks: coachContext.runningStats.avgWeeklyRunKm4Weeks,
              runKmLast7Days: coachContext.runningStats.runKmLast7Days,
              longestRunKmLast8Weeks: coachContext.runningStats.longestRunKmLast8Weeks,
              runsLast28Days: coachContext.runningStats.runsLast28Days,
              avgRunPaceSecPerKm: coachContext.runningStats.avgRunPaceSecPerKm,
            },
            fitnessSignals: {
              vo2Max: coachContext.healthStats.latestVo2Max,
              restingHrBpm:
                coachContext.healthStats.avgRestingHrBpm7d ??
                coachContext.healthStats.latestRestingHrBpm,
              latestRestingHrBpm: coachContext.healthStats.latestRestingHrBpm,
              avgRestingHrBpm7d: coachContext.healthStats.avgRestingHrBpm7d,
              avgSleepMinutes7d: coachContext.healthStats.avgSleepMinutes7d,
              avgStress7d: coachContext.healthStats.avgStress7d,
              profileNotes: coachContext.profile.notes,
            },
            raceBenchmarks: coachContext.raceBenchmarks,
            fatigueSeverity: fatigueAnalysis.overallSeverity,
            weeksRemaining: Math.max(1, totalWeeksPlan - currentWeekNum + 1),
            projectedPeakWeeklyKm: projectedPeakKm > 0 ? projectedPeakKm : null,
            projectedMaxLongRunKm: projectedMaxLrKm > 0 ? projectedMaxLrKm : null,
            currentWeekNumber: currentWeekNum,
            recovery: serverRecoveryContext,
          });
        }

        const draft = await generateAdaptationFn({
          ctx: coachContext,
          triggerType: trigger.triggerType,
          triggerSummary: trigger.triggerSummary,
          weekMeta: {
            weekNumber: Number(currentWeek.week_number),
            phase: String(currentWeek.phase) as WeekPhase,
            weekType: String(currentWeek.week_type) as WeekType,
            targetWeeklyKm: Number(currentWeek.target_weekly_km ?? 0),
            targetRunDays: Number(currentWeek.target_run_days ?? activePlan.runs_per_week ?? 3),
            focusSummary: String(currentWeek.focus_summary ?? ''),
          },
          weekSessions: currentWeekSessions,
          editableSessions: effectiveEditableSessions,
          fatigue: fatigueAnalysis,
          recovery: serverRecoveryContext,
          trainingMode: dynamicTrainingMode,
        });

        const guardrailReport = validateAdaptationProposal({
          todayVienna,
          weekSessions: currentWeekSessions,
          originalWeekTargetKm: Number(currentWeek.target_weekly_km ?? 0),
          runsPerWeek: Number(activePlan.runs_per_week ?? coachContext.profile.runsPerWeek),
          avgWeeklyRunKm4Weeks: coachContext.runningStats.avgWeeklyRunKm4Weeks,
          longestRunKmLast8Weeks: coachContext.runningStats.longestRunKmLast8Weeks,
          triggerType: trigger.triggerType,
          candidateChanges: draft.changes,
          recovery: serverRecoveryContext,
        });

        if (!guardrailReport.isValid) {
          adaptationStatus = 'rejected_by_guardrails';
          guardrailRejectedReasons = guardrailReport.rejectedReasons;
        } else {
          // Pruefen, ob bereits ein inhaltlich identischer pending-Vorschlag existiert
          const existingNormalized = existingPending
            ? {
                triggerType: String(existingPending.trigger_type) as AdaptationTriggerType,
                proposedChanges: Array.isArray(existingPending.proposed_changes)
                  ? (existingPending.proposed_changes as {
                      sessionId: string;
                      after: {
                        workoutType: WorkoutType;
                        targetDistanceKm: number;
                        targetDurationMin: number;
                        intensity: WorkoutIntensity;
                      };
                    }[])
                  : [],
              }
            : null;

          const isDuplicate = isEquivalentPendingAdaptation(existingNormalized, {
            triggerType: trigger.triggerType,
            proposedChanges: guardrailReport.validatedChanges,
          });

          if (isDuplicate && existingPending) {
            adaptationStatus = 'kept_existing';
            finalPendingAdaptation = existingPending;
          } else {
            // Falls ein aelterer abweichender pending-Vorschlag besteht -> zuerst mit resolved_at schliessen
            if (existingPending) {
              const expireIso = currentIso();
              await adminClient
                .from('training_plan_adaptations')
                .update({ status: 'expired', resolved_at: expireIso })
                .eq('id', String(existingPending.id))
                .eq('user_id', userId)
                .eq('status', 'pending');
            }

            const dataContextSummary = buildDataContextSummary(coachContext);
            const insertPayload = {
              plan_id: planId,
              week_id: currentWeekId,
              user_id: userId,
              status: 'pending',
              trigger_type: trigger.triggerType,
              trigger_summary: trigger.triggerSummary.slice(0, 300),
              overall_reasoning: draft.overallReasoning.slice(0, 2000),
              health_signals: {
                hasFreshData: fatigueAnalysis.hasFreshData,
                latestHealthDate: fatigueAnalysis.latestHealthDate,
                overallSeverity: fatigueAnalysis.overallSeverity,
                signals: fatigueAnalysis.signals,
                ignoredMetrics: fatigueAnalysis.ignoredMetrics,
                unavailableMetrics: fatigueAnalysis.unavailableMetrics,
                summaryDe: fatigueAnalysis.summaryDe,
              },
              proposed_changes: guardrailReport.validatedChanges,
              safety_checks: {
                ...guardrailReport.safetyChecks,
                requiresUserConfirmation: true,
              },
              model_name: GEMINI_MODEL,
              data_context_summary: dataContextSummary,
              resolved_at: null,
            };

            const { data: createdAdaptation, error: adaptInsertErr } = await adminClient
              .from('training_plan_adaptations')
              .insert(insertPayload)
              .select('*')
              .single();

            if (adaptInsertErr) {
              // Defense-in-Depth: Partieller Unique-Index (23505) bei extrem seltenem Race sauber abfangen
              if (adaptInsertErr.code === '23505') {
                const { data: concurrentPending } = await adminClient
                  .from('training_plan_adaptations')
                  .select('*')
                  .eq('plan_id', planId)
                  .eq('user_id', userId)
                  .eq('status', 'pending')
                  .maybeSingle();
                adaptationStatus = 'kept_existing';
                finalPendingAdaptation =
                  (concurrentPending as Record<string, unknown> | null) ?? existingPending;
              } else {
                console.error(
                  '[running-coach-evaluate] Adaptation-Insert fehlgeschlagen:',
                  adaptInsertErr.code
                );
                throw new Error('Anpassungsvorschlag konnte nicht gespeichert werden.');
              }
            } else {
              adaptationStatus = 'created';
              finalPendingAdaptation = (createdAdaptation as Record<string, unknown>) ?? null;
            }
          }
        }
      } catch (aiErr) {
        // Gemini-Fehler darf bestehenden Plan und bisherige Empfehlungen NIEMALS beschaedigen!
        geminiError =
          aiErr instanceof Error ? aiErr.message : 'KI-Anpassungsvorschlag fehlgeschlagen.';
        adaptationStatus = 'gemini_error';
        console.error('[running-coach-evaluate] Gemini-Fehler:', geminiError);
      }
    }

    // 11. Evaluierungs-Zeitstempel final auf training_plans sichern (nur wenn kein Gemini-Fehler)
    //     Bei Gemini-Fehler setzen wir den CAS-Claim zurueck, damit ein spaeterer Retry moeglich bleibt.
    if (geminiError) {
      await releaseCasOnError();
    } else {
      const completedIso = currentIso();
      await adminClient
        .from('training_plans')
        .update({
          last_evaluated_at: completedIso,
          last_evaluated_strava_sync_at: stravaStatus.lastSyncAt,
          last_evaluated_health_date: latestHealthDate,
        })
        .eq('id', planId)
        .eq('user_id', userId);
      casClaimReleased = true;
    }

    return {
      status: 'evaluated',
      skipped: false,
      reason: gate.reason,
      todayDateVienna: todayVienna,
      planId,
      currentWeekId,
      currentWeekNumber: currentWeek ? Number(currentWeek.week_number) : null,
      generatedNewWeekDetails,
      updatedSessionCount,
      lateReconciledCount: evalSummary.lateReconciliations.length,
      lateStravaLookback,
      fatigueAnalysis,
      recoveryContext: serverRecoveryContext,
      trainingMode: dynamicTrainingMode,
      adaptedNewWeekTargets,
      goalAssessment,
      triggerType: trigger.triggerType,
      adaptationStatus,
      pendingAdaptation: finalPendingAdaptation,
      expiredStaleAdaptation,
      guardrailRejectedReasons,
      geminiError,
    };
  } catch (err) {
    await releaseCasOnError();
    throw err;
  }
}
