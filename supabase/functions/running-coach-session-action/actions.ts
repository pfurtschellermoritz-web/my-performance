import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  diffDaysIso,
  getTodayViennaIso,
  isStravaSyncFreshForPastDay,
  RUNNING_WORKOUT_TYPES,
  validateAdaptationProposal,
  type AdaptationTriggerType,
  type CandidateSessionChange,
  type PlanSessionSnapshot,
  type StravaSyncStateInput,
  type WeekdayDe,
  type WorkoutIntensity,
  type WorkoutType,
} from '../_shared/coach-rules.ts';
import {
  loadServerRecoveryContext,
  type ServerRecoveryContextResult,
} from '../_shared/recovery-context.ts';
import { GEMINI_MODEL } from '../running-coach-generate/gemini.ts';

export type SessionActionType =
  | 'mark_manual_completed'
  | 'undo_manual_completion'
  | 'accept_adaptation'
  | 'reject_adaptation';

export interface MarkManualCompletedRequest {
  action: 'mark_manual_completed';
  sessionId: string;
  actualDurationMin?: number | null;
  actualDistanceKm?: number | null;
  manualNote?: string | null;
}

export interface UndoManualCompletionRequest {
  action: 'undo_manual_completion';
  sessionId: string;
}

export interface AcceptAdaptationRequest {
  action: 'accept_adaptation';
  adaptationId: string;
}

export interface RejectAdaptationRequest {
  action: 'reject_adaptation';
  adaptationId: string;
}

export type SessionActionRequest =
  | MarkManualCompletedRequest
  | UndoManualCompletionRequest
  | AcceptAdaptationRequest
  | RejectAdaptationRequest;

export class ActionHttpError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface SessionActionResult {
  action: SessionActionType;
  ok: true;
  session?: Record<string, unknown>;
  adaptation?: Record<string, unknown>;
  updatedSessions?: Record<string, unknown>[];
  dashboardRecommendationUpdated?: boolean;
  message: string;
}

export interface SessionActionDependencies {
  adminClient: SupabaseClient;
  /** Ausschliesslich aus authenticateRequestUser(req) – niemals ungeprueft aus dem Body! */
  userId: string;
  request: SessionActionRequest;
  now?: Date;
  loadRecoveryFn?: (
    adminClient: SupabaseClient,
    userId: string,
    todayIso: string
  ) => Promise<ServerRecoveryContextResult>;
}

const UUID_OR_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

function requireValidId(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !UUID_OR_ID_RE.test(value.trim())) {
    throw new ActionHttpError(400, 'invalid_id', `${fieldName} ist ungueltig oder fehlt.`);
  }
  return value.trim();
}

/**
 * Validiert den Request-Body streng serverseitig.
 * Ignoriert/verbietet jegliche userId-Felder aus dem Client-Body.
 */
export function parseSessionActionRequest(rawText: string): SessionActionRequest {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new ActionHttpError(400, 'empty_body', 'Request-Body darf nicht leer sein.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new ActionHttpError(400, 'invalid_json', 'Ungueltiger JSON-Request-Body.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ActionHttpError(400, 'invalid_body', 'Request-Body muss ein JSON-Objekt sein.');
  }

  const body = parsed as Record<string, unknown>;

  // Sicherheit: Client darf niemals eine fremde userId einschleusen
  if ('userId' in body || 'user_id' in body) {
    throw new ActionHttpError(
      400,
      'forbidden_user_id_param',
      'userId darf nicht im Request-Body uebergeben werden.'
    );
  }

  const action = body.action;

  if (action === 'mark_manual_completed') {
    const sessionId = requireValidId(body.sessionId, 'sessionId');

    let actualDurationMin: number | null | undefined = undefined;
    if (body.actualDurationMin !== undefined && body.actualDurationMin !== null) {
      if (
        typeof body.actualDurationMin !== 'number' ||
        !Number.isFinite(body.actualDurationMin) ||
        body.actualDurationMin < 1 ||
        body.actualDurationMin > 600
      ) {
        throw new ActionHttpError(
          400,
          'invalid_duration',
          'actualDurationMin muss zwischen 1 und 600 Minuten liegen.'
        );
      }
      actualDurationMin = Math.round(body.actualDurationMin);
    }

    let actualDistanceKm: number | null | undefined = undefined;
    if (body.actualDistanceKm !== undefined && body.actualDistanceKm !== null) {
      if (
        typeof body.actualDistanceKm !== 'number' ||
        !Number.isFinite(body.actualDistanceKm) ||
        body.actualDistanceKm < 0 ||
        body.actualDistanceKm > 100
      ) {
        throw new ActionHttpError(
          400,
          'invalid_distance',
          'actualDistanceKm muss zwischen 0 und 100 km liegen.'
        );
      }
      actualDistanceKm = Math.round(body.actualDistanceKm * 100) / 100;
    }

    let manualNote: string | null | undefined = undefined;
    if (body.manualNote !== undefined && body.manualNote !== null) {
      if (typeof body.manualNote !== 'string') {
        throw new ActionHttpError(400, 'invalid_note', 'manualNote muss Text sein.');
      }
      const clean = body.manualNote.trim();
      manualNote = clean.length > 0 ? clean.slice(0, 300) : null;
    }

    return {
      action: 'mark_manual_completed',
      sessionId,
      actualDurationMin,
      actualDistanceKm,
      manualNote,
    };
  }

  if (action === 'undo_manual_completion') {
    return {
      action: 'undo_manual_completion',
      sessionId: requireValidId(body.sessionId, 'sessionId'),
    };
  }

  if (action === 'accept_adaptation') {
    return {
      action: 'accept_adaptation',
      adaptationId: requireValidId(body.adaptationId, 'adaptationId'),
    };
  }

  if (action === 'reject_adaptation') {
    return {
      action: 'reject_adaptation',
      adaptationId: requireValidId(body.adaptationId, 'adaptationId'),
    };
  }

  throw new ActionHttpError(
    400,
    'invalid_action',
    'Unbekannte Aktion. Erlaubt: mark_manual_completed, undo_manual_completion, accept_adaptation, reject_adaptation.'
  );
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

/**
 * Fuehrt die angeforderte Nutzeraktion strikt fuer den authentifizierten Benutzer aus.
 */
export async function executeSessionAction(
  deps: SessionActionDependencies
): Promise<SessionActionResult> {
  const { adminClient, userId, request } = deps;
  const now = deps.now ?? new Date();
  const nowIso = now.toISOString();
  const todayVienna = getTodayViennaIso(now);

  switch (request.action) {
    case 'mark_manual_completed':
      return handleMarkManualCompleted(adminClient, userId, request, todayVienna, nowIso);
    case 'undo_manual_completion':
      return handleUndoManualCompletion(adminClient, userId, request, todayVienna);
    case 'accept_adaptation':
      return handleAcceptAdaptation(
        adminClient,
        userId,
        request,
        todayVienna,
        nowIso,
        deps.loadRecoveryFn ?? loadServerRecoveryContext
      );
    case 'reject_adaptation':
      return handleRejectAdaptation(adminClient, userId, request, nowIso);
  }
}

// ----------------------------------------------------------------------------
// 1. mark_manual_completed
// ----------------------------------------------------------------------------

async function handleMarkManualCompleted(
  adminClient: SupabaseClient,
  userId: string,
  req: MarkManualCompletedRequest,
  todayVienna: string,
  nowIso: string
): Promise<SessionActionResult> {
  const { data: sessionRow, error: fetchErr } = await adminClient
    .from('training_plan_sessions')
    .select('*')
    .eq('id', req.sessionId)
    .eq('user_id', userId)
    .maybeSingle();

  if (fetchErr) {
    throw new ActionHttpError(500, 'db_fetch_error', 'Trainingseinheit konnte nicht geladen werden.');
  }
  if (!sessionRow) {
    throw new ActionHttpError(
      404,
      'session_not_found',
      'Trainingseinheit nicht gefunden oder kein Zugriff.'
    );
  }

  const session = mapDbSessionToSnapshot(sessionRow as Record<string, unknown>);

  if (session.workoutType === 'rest') {
    throw new ActionHttpError(
      400,
      'rest_day_cannot_be_completed',
      'Ein geplanter Ruhetag kann nicht als absolvierte Trainingseinheit markiert werden.'
    );
  }

  if (diffDaysIso(session.sessionDate, todayVienna) > 0) {
    throw new ActionHttpError(
      400,
      'future_session_not_allowed',
      'Zukuenftige Trainingseinheiten koennen noch nicht als absolviert markiert werden.'
    );
  }

  if (session.matchedStravaActivityId) {
    throw new ActionHttpError(
      409,
      'already_linked_strava',
      'Diese Trainingseinheit ist bereits mit einer Strava-Aktivitaet verknuepft.'
    );
  }

  if (session.status === 'completed') {
    throw new ActionHttpError(
      409,
      'already_completed',
      'Diese Trainingseinheit ist bereits als absolviert markiert.'
    );
  }

  const isDistanceEligible =
    RUNNING_WORKOUT_TYPES.has(session.workoutType) || session.workoutType === 'cross_training';

  if (!isDistanceEligible && typeof req.actualDistanceKm === 'number' && req.actualDistanceKm > 0) {
    throw new ActionHttpError(
      400,
      'distance_not_allowed_for_workout_type',
      'Fuer Krafttraining darf keine Laufdistanz gespeichert werden.'
    );
  }

  const safeDistanceKm =
    isDistanceEligible && typeof req.actualDistanceKm === 'number' && req.actualDistanceKm > 0
      ? req.actualDistanceKm
      : null;

  const safeDurationMin =
    typeof req.actualDurationMin === 'number' ? req.actualDurationMin : null;

  const safeNote = req.manualNote ?? null;

  // Atomarer CAS-Schutz gegen parallele Doppelklicks (nur wenn noch nicht completed & ohne Strava-Link)
  // WICHTIG: Niemals Pace/HF erfinden; niemals Soll-Felder anfassen; vergangene Tage bleiben plan_locked!
  const { data: updatedRows, error: updateErr } = await adminClient
    .from('training_plan_sessions')
    .update({
      status: 'completed',
      completion_source: 'manual',
      sync_uncertain: false,
      status_reason: safeNote
        ? `Manuell als absolviert bestaetigt: ${safeNote.slice(0, 220)}`
        : 'Manuell als absolviert bestaetigt (ohne Strava).',
      manual_completed_at: nowIso,
      manual_note: safeNote,
      actual_distance_km: safeDistanceKm,
      actual_duration_min: safeDurationMin,
      actual_avg_pace_sec_per_km: null,
      actual_avg_hr: null,
      compliance_rating: 'manual_ok',
    })
    .eq('id', session.id)
    .eq('user_id', userId)
    .neq('status', 'completed')
    .is('matched_strava_activity_id', null)
    .select('*');

  if (updateErr) {
    console.error('[running-coach-session-action] mark_manual_completed Fehler:', updateErr.code);
    throw new ActionHttpError(500, 'db_update_error', 'Trainingseinheit konnte nicht aktualisiert werden.');
  }

  const updated = ((updatedRows ?? []) as Record<string, unknown>[])[0];
  if (!updated) {
    throw new ActionHttpError(
      409,
      'already_completed',
      'Trainingseinheit wurde bereits zeitgleich bestaetigt.'
    );
  }

  return {
    action: 'mark_manual_completed',
    ok: true,
    session: updated,
    message: 'Trainingseinheit wurde manuell als absolviert markiert.',
  };
}

// ----------------------------------------------------------------------------
// 2. undo_manual_completion
// ----------------------------------------------------------------------------

async function handleUndoManualCompletion(
  adminClient: SupabaseClient,
  userId: string,
  req: UndoManualCompletionRequest,
  todayVienna: string
): Promise<SessionActionResult> {
  const { data: sessionRow, error: fetchErr } = await adminClient
    .from('training_plan_sessions')
    .select('*')
    .eq('id', req.sessionId)
    .eq('user_id', userId)
    .maybeSingle();

  if (fetchErr) {
    throw new ActionHttpError(500, 'db_fetch_error', 'Trainingseinheit konnte nicht geladen werden.');
  }
  if (!sessionRow) {
    throw new ActionHttpError(
      404,
      'session_not_found',
      'Trainingseinheit nicht gefunden oder kein Zugriff.'
    );
  }

  const session = mapDbSessionToSnapshot(sessionRow as Record<string, unknown>);

  if (session.matchedStravaActivityId || session.completionSource === 'strava') {
    throw new ActionHttpError(
      409,
      'strava_linked_cannot_undo',
      'Eine mit Strava verknuepfte Trainingseinheit kann nicht manuell zurueckgesetzt werden.'
    );
  }

  if (session.status !== 'completed' || session.completionSource !== 'manual') {
    throw new ActionHttpError(
      409,
      'not_manually_completed',
      'Nur manuell bestaetigte Einheiten koennen rueckgaengig gemacht werden.'
    );
  }

  const isPastDay = diffDaysIso(todayVienna, session.sessionDate) > 0;
  let nextStatus: 'open' | 'missed' = 'open';
  let nextSyncUncertain = false;
  let nextStatusReason = 'Fuer heute geplant.';

  if (isPastDay) {
    const { data: stravaRow } = await adminClient
      .from('strava_connection_status')
      .select('is_connected, last_sync_at, last_sync_status')
      .eq('user_id', userId)
      .maybeSingle();

    const stravaStatus: StravaSyncStateInput = {
      isConnected: Boolean(stravaRow?.is_connected),
      lastSyncAt: stravaRow?.last_sync_at ? String(stravaRow.last_sync_at) : null,
      lastSyncStatus:
        (stravaRow?.last_sync_status as StravaSyncStateInput['lastSyncStatus']) ?? null,
    };

    if (isStravaSyncFreshForPastDay(session.sessionDate, stravaStatus)) {
      nextStatus = 'missed';
      nextSyncUncertain = false;
      nextStatusReason = 'Manuelle Bestaetigung zurueckgesetzt; kein Strava-Training vorhanden.';
    } else {
      nextStatus = 'open';
      nextSyncUncertain = true;
      nextStatusReason = 'Manuelle Bestaetigung zurueckgesetzt – Strava-Sync ausstehend.';
    }
  }

  // WICHTIG: Niemals Soll-Felder oder plan_locked veraendern (DB-Trigger-konform!).
  const { data: updatedRows, error: updateErr } = await adminClient
    .from('training_plan_sessions')
    .update({
      status: nextStatus,
      completion_source: null,
      sync_uncertain: nextSyncUncertain,
      status_reason: nextStatusReason,
      manual_completed_at: null,
      manual_note: null,
      actual_distance_km: null,
      actual_duration_min: null,
      actual_avg_pace_sec_per_km: null,
      actual_avg_hr: null,
      compliance_rating: null,
    })
    .eq('id', session.id)
    .eq('user_id', userId)
    .eq('status', 'completed')
    .eq('completion_source', 'manual')
    .is('matched_strava_activity_id', null)
    .select('*');

  if (updateErr) {
    console.error('[running-coach-session-action] undo_manual_completion Fehler:', updateErr.code);
    throw new ActionHttpError(
      500,
      'db_update_error',
      'Manuelle Bestaetigung konnte nicht zurueckgesetzt werden.'
    );
  }

  const updated = ((updatedRows ?? []) as Record<string, unknown>[])[0];
  if (!updated) {
    throw new ActionHttpError(
      409,
      'already_reverted',
      'Die manuelle Bestaetigung wurde bereits zurueckgesetzt.'
    );
  }

  return {
    action: 'undo_manual_completion',
    ok: true,
    session: updated,
    message: 'Manuelle Bestaetigung wurde rueckgaengig gemacht.',
  };
}

// ----------------------------------------------------------------------------
// 3. accept_adaptation (Guardrail-Nachpruefung + CAS + Rollback + Dashboard-Sync)
// ----------------------------------------------------------------------------

async function handleAcceptAdaptation(
  adminClient: SupabaseClient,
  userId: string,
  req: AcceptAdaptationRequest,
  todayVienna: string,
  nowIso: string,
  loadRecoveryFn: (
    adminClient: SupabaseClient,
    userId: string,
    todayIso: string
  ) => Promise<ServerRecoveryContextResult> = loadServerRecoveryContext
): Promise<SessionActionResult> {
  const { data: adaptationRow, error: fetchErr } = await adminClient
    .from('training_plan_adaptations')
    .select('*')
    .eq('id', req.adaptationId)
    .eq('user_id', userId)
    .maybeSingle();

  if (fetchErr) {
    throw new ActionHttpError(500, 'db_fetch_error', 'Anpassungsvorschlag konnte nicht geladen werden.');
  }
  if (!adaptationRow) {
    throw new ActionHttpError(
      404,
      'adaptation_not_found',
      'Anpassungsvorschlag nicht gefunden oder kein Zugriff.'
    );
  }

  if (adaptationRow.status !== 'pending') {
    throw new ActionHttpError(
      409,
      'adaptation_not_pending',
      `Anpassungsvorschlag wurde bereits bearbeitet (Status: ${String(adaptationRow.status)}).`
    );
  }

  const planId = String(adaptationRow.plan_id);
  const weekId = adaptationRow.week_id ? String(adaptationRow.week_id) : null;

  // Plan, Woche und aktuelle Live-Sessions laden
  const { data: planRow, error: planErr } = await adminClient
    .from('training_plans')
    .select('*')
    .eq('id', planId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();

  if (planErr || !planRow) {
    throw new ActionHttpError(
      409,
      'plan_not_active',
      'Der zugehoerige Trainingsplan ist nicht mehr aktiv.'
    );
  }

  const sessionsQuery = adminClient
    .from('training_plan_sessions')
    .select('*')
    .eq('plan_id', planId)
    .eq('user_id', userId)
    .order('session_date', { ascending: true });

  const [sessionsRes, weekRes] = await Promise.all([
    weekId ? sessionsQuery.eq('week_id', weekId) : sessionsQuery,
    weekId
      ? adminClient
          .from('training_plan_weeks')
          .select('*')
          .eq('id', weekId)
          .eq('plan_id', planId)
          .eq('user_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  if (sessionsRes.error || weekRes.error) {
    throw new ActionHttpError(500, 'db_fetch_error', 'Aktuelle Trainingseinheiten konnten nicht geladen werden.');
  }

  const weekSessions = ((sessionsRes.data ?? []) as Record<string, unknown>[]).map(
    mapDbSessionToSnapshot
  );
  const weekRow = (weekRes.data as Record<string, unknown> | null) ?? null;

  // Vorgeschlagene Aenderungen extrahieren & erneut gegen den AKTUELLEN Live-Zustand validieren!
  const rawChanges = Array.isArray(adaptationRow.proposed_changes)
    ? (adaptationRow.proposed_changes as Record<string, unknown>[])
    : [];

  const candidateChanges: CandidateSessionChange[] = rawChanges
    .filter((item) => Boolean(item && typeof item === 'object' && item.after))
    .map((item) => ({
      sessionId: String(item.sessionId ?? ''),
      sessionDate: String(item.sessionDate ?? ''),
      after: item.after as CandidateSessionChange['after'],
      changeSummary: String(item.changeSummary ?? ''),
      reason: String(item.reason ?? ''),
    }));

  const dataSummary = (adaptationRow.data_context_summary ?? {}) as Record<string, unknown>;
  const avgWeeklyRunKm4Weeks =
    typeof dataSummary.avgWeeklyRunKm4Weeks === 'number' ? dataSummary.avgWeeklyRunKm4Weeks : 0;
  const originalWeekTargetKm = weekRow
    ? Number(weekRow.target_weekly_km ?? 0)
    : weekSessions.reduce((s, item) => s + item.targetDistanceKm, 0);

  // Aktuellen Live-Recovery-, Schmerz- und Krankheitskontext erneut pruefen (Sicherheits-Guardrail, Fail-Closed!)
  let recoveryResult: ServerRecoveryContextResult | null = null;
  try {
    recoveryResult = await loadRecoveryFn(adminClient, userId, todayVienna);
  } catch (recoveryErr) {
    console.error(
      '[running-coach-session-action] Recovery-Kontext fuer accept_adaptation nicht ladbar:',
      recoveryErr instanceof Error ? recoveryErr.message : String(recoveryErr)
    );
    throw new ActionHttpError(
      503,
      'recovery_context_unavailable',
      'Aktueller Recovery-Kontext konnte nicht geladen werden. Anpassung wurde aus Sicherheitsgruenden nicht uebernommen.'
    );
  }

  if (
    !recoveryResult ||
    !recoveryResult.context ||
    !recoveryResult.context.checkIn ||
    !recoveryResult.context.safetyOverride
  ) {
    throw new ActionHttpError(
      503,
      'recovery_context_unavailable',
      'Aktueller Recovery-Kontext ist unvollstaendig. Anpassung wurde aus Sicherheitsgruenden nicht uebernommen.'
    );
  }

  const guardrailCheck = validateAdaptationProposal({
    todayVienna,
    weekSessions,
    originalWeekTargetKm,
    runsPerWeek: Number(planRow.runs_per_week ?? 4),
    avgWeeklyRunKm4Weeks,
    longestRunKmLast8Weeks:
      weekRow && weekRow.target_long_run_km !== null && weekRow.target_long_run_km !== undefined
        ? Number(weekRow.target_long_run_km)
        : null,
    triggerType: String(adaptationRow.trigger_type) as AdaptationTriggerType,
    candidateChanges,
    recovery: recoveryResult.context,
  });

  if (!guardrailCheck.isValid) {
    // Veralteten/ungueltigen Vorschlag sauber als expired schliessen, damit er nicht haengen bleibt
    await adminClient
      .from('training_plan_adaptations')
      .update({ status: 'expired', resolved_at: nowIso })
      .eq('id', req.adaptationId)
      .eq('user_id', userId)
      .eq('status', 'pending');

    throw new ActionHttpError(
      409,
      'adaptation_stale_or_invalid',
      `Vorschlag ist nicht mehr gueltig und wurde geschlossen: ${guardrailCheck.rejectedReasons.join(' ')}`
    );
  }

  // ATOMARER CAS-Claim: Verhindert doppelte Uebernahme bei zeitgleichen Klicks/Requests!
  const { data: claimedRows, error: claimErr } = await adminClient
    .from('training_plan_adaptations')
    .update({
      status: 'accepted',
      resolved_at: nowIso,
    })
    .eq('id', req.adaptationId)
    .eq('user_id', userId)
    .eq('status', 'pending')
    .select('*');

  if (claimErr) {
    console.error('[running-coach-session-action] CAS-Accept Fehler:', claimErr.code);
    throw new ActionHttpError(500, 'db_update_error', 'Vorschlag konnte nicht uebernommen werden.');
  }

  const acceptedAdaptation = ((claimedRows ?? []) as Record<string, unknown>[])[0];
  if (!acceptedAdaptation) {
    throw new ActionHttpError(
      409,
      'adaptation_already_resolved',
      'Dieser Anpassungsvorschlag wurde bereits zeitgleich bearbeitet.'
    );
  }

  // Vorher-Zustaende sichern fuer kompensierenden Rollback bei jedem Teilfehler!
  const sessionBeforeMap = new Map(weekSessions.map((s) => [s.id, s]));
  const appliedRollbacks: {
    sessionId: string;
    before: PlanSessionSnapshot;
  }[] = [];
  const updatedSessions: Record<string, unknown>[] = [];
  const previousWeekTotals = weekRow
    ? {
        id: String(weekRow.id),
        target_weekly_km: Number(weekRow.target_weekly_km ?? 0),
        target_run_days: Number(weekRow.target_run_days ?? 0),
        target_long_run_km: weekRow.target_long_run_km,
      }
    : null;
  let weekTotalsUpdated = false;

  try {
    for (const change of guardrailCheck.validatedChanges) {
      const before = sessionBeforeMap.get(change.sessionId);
      if (!before || before.sessionDate < todayVienna || before.planLocked || before.status !== 'open') {
        throw new Error(`Einheit ${change.sessionDate} ist nicht mehr aenderbar.`);
      }

      const isRest = change.after.workoutType === 'rest';
      const { data: sessUpdatedRows, error: sessErr } = await adminClient
        .from('training_plan_sessions')
        .update({
          title: change.after.title,
          workout_type: change.after.workoutType,
          workout_type_label: change.after.workoutTypeLabel,
          intensity: isRest ? 'rest' : change.after.intensity,
          target_duration_min: isRest ? 0 : change.after.targetDurationMin,
          target_distance_km: change.after.targetDistanceKm,
          target_pace_range: change.after.targetPaceRange,
          target_hr_hint: change.after.targetHrHint,
          notes: change.after.notes,
          status: isRest ? 'rest' : 'open',
          status_reason: `Anpassung uebernommen: ${change.changeSummary.slice(0, 220)}`,
        })
        .eq('id', change.sessionId)
        .eq('plan_id', planId)
        .eq('user_id', userId)
        .eq('plan_locked', false)
        .eq('status', 'open')
        .select('*');

      const updatedRow = ((sessUpdatedRows ?? []) as Record<string, unknown>[])[0];
      if (sessErr || !updatedRow) {
        console.error('[running-coach-session-action] Session-Apply fehlgeschlagen:', sessErr?.code);
        throw new Error(`Einheit ${change.sessionDate} konnte nicht aktualisiert werden.`);
      }

      appliedRollbacks.push({ sessionId: change.sessionId, before });
      updatedSessions.push(updatedRow);
    }

    // Wochen-Sollwerte konsistent aus dem neuen Wochenzustand nachfuehren
    if (previousWeekTotals) {
      const updatedById = new Map(updatedSessions.map((r) => [String(r.id), r]));
      const mergedSessions = weekSessions.map((s) => {
        const u = updatedById.get(s.id);
        return u ? mapDbSessionToSnapshot(u) : s;
      });
      const nextWeeklyKm =
        Math.round(mergedSessions.reduce((sum, s) => sum + s.targetDistanceKm, 0) * 10) / 10;
      const nextRunDays = mergedSessions.filter((s) => RUNNING_WORKOUT_TYPES.has(s.workoutType)).length;
      const nextLongRunKm = mergedSessions.reduce(
        (max, s) => (s.targetDistanceKm > max ? s.targetDistanceKm : max),
        0
      );

      const { error: weekUpdateErr } = await adminClient
        .from('training_plan_weeks')
        .update({
          target_weekly_km: nextWeeklyKm,
          target_run_days: nextRunDays,
          target_long_run_km: Math.round(nextLongRunKm * 10) / 10,
        })
        .eq('id', previousWeekTotals.id)
        .eq('user_id', userId);

      if (weekUpdateErr) {
        console.error('[running-coach-session-action] Wochen-Totals Update fehlgeschlagen:', weekUpdateErr.code);
        throw new Error('Wochenuebersicht konnte nicht aktualisiert werden.');
      }
      weekTotalsUpdated = true;
    }
  } catch (applyErr) {
    // KOMPENSIERENDER ROLLBACK: Alle bereits geaenderten Einheiten + Woche + Adaptation zuruecksetzen!
    for (const item of [...appliedRollbacks].reverse()) {
      await adminClient
        .from('training_plan_sessions')
        .update({
          title: item.before.title,
          workout_type: item.before.workoutType,
          workout_type_label: item.before.workoutTypeLabel,
          intensity: item.before.intensity,
          target_duration_min: item.before.targetDurationMin,
          target_distance_km: item.before.targetDistanceKm,
          target_pace_range: item.before.targetPaceRange,
          target_hr_hint: item.before.targetHrHint,
          notes: item.before.notes,
          status: item.before.status,
          status_reason: item.before.statusReason,
        })
        .eq('id', item.sessionId)
        .eq('plan_id', planId)
        .eq('user_id', userId);
    }

    if (weekTotalsUpdated && previousWeekTotals) {
      await adminClient
        .from('training_plan_weeks')
        .update({
          target_weekly_km: previousWeekTotals.target_weekly_km,
          target_run_days: previousWeekTotals.target_run_days,
          target_long_run_km: previousWeekTotals.target_long_run_km,
        })
        .eq('id', previousWeekTotals.id)
        .eq('user_id', userId);
    }

    await adminClient
      .from('training_plan_adaptations')
      .update({
        status: 'pending',
        resolved_at: null,
      })
      .eq('id', req.adaptationId)
      .eq('user_id', userId)
      .eq('status', 'accepted');

    throw new ActionHttpError(
      500,
      'apply_failed_rolled_back',
      applyErr instanceof Error
        ? `Anpassung konnte nicht vollstaendig uebernommen werden und wurde rueckgaengig gemacht: ${applyErr.message}`
        : 'Anpassung konnte nicht vollstaendig uebernommen werden und wurde rueckgaengig gemacht.'
    );
  }

  // Dashboard-Synchronisierung: Falls die heutige Einheit geaendert wurde, daily-Empfehlung aktualisieren
  let dashboardRecommendationUpdated = false;
  const todayChange = guardrailCheck.validatedChanges.find((c) => c.sessionDate === todayVienna);
  if (todayChange) {
    const isRest = todayChange.after.workoutType === 'rest';
    const dailyWorkoutJson = {
      title: todayChange.after.title,
      summary: `${todayChange.changeSummary}. ${String(adaptationRow.overall_reasoning ?? '')}`.trim(),
      workoutType: todayChange.after.workoutType,
      workoutTypeLabel: todayChange.after.workoutTypeLabel,
      intensity: isRest ? 'rest' : todayChange.after.intensity,
      targetDurationMin: isRest ? 0 : todayChange.after.targetDurationMin,
      targetDistanceKm: todayChange.after.targetDistanceKm,
      targetPaceRange: todayChange.after.targetPaceRange,
      targetHrHint: todayChange.after.targetHrHint ?? 'Nach Koerpergefuehl',
      reasoning: [todayChange.reason],
      dataLimitationsNote:
        'Bestaetigte Trainingsplan-Anpassung auf Basis deiner echten Strava- und Amazfit-Daten (HRV und Recovery Score nicht geschaetzt).',
    };

    const { error: recErr } = await adminClient
      .from('running_coach_recommendations')
      .upsert(
        {
          user_id: userId,
          recommendation_date: todayVienna,
          kind: 'daily',
          title: todayChange.after.title,
          summary: dailyWorkoutJson.summary.slice(0, 1950),
          workout_json: dailyWorkoutJson,
          data_context_summary: adaptationRow.data_context_summary ?? {},
          model_name: String(adaptationRow.model_name || GEMINI_MODEL),
        },
        { onConflict: 'user_id,recommendation_date,kind' }
      );

    if (!recErr) {
      dashboardRecommendationUpdated = true;
    } else {
      console.warn(
        '[running-coach-session-action] Dashboard-Empfehlung konnte nicht synchronisiert werden:',
        recErr.code
      );
    }
  }

  return {
    action: 'accept_adaptation',
    ok: true,
    adaptation: acceptedAdaptation,
    updatedSessions,
    dashboardRecommendationUpdated,
    message: `Anpassungsvorschlag wurde fuer ${updatedSessions.length} Einheit(en) uebernommen.`,
  };
}

// ----------------------------------------------------------------------------
// 4. reject_adaptation
// ----------------------------------------------------------------------------

async function handleRejectAdaptation(
  adminClient: SupabaseClient,
  userId: string,
  req: RejectAdaptationRequest,
  nowIso: string
): Promise<SessionActionResult> {
  const { data: existing, error: fetchErr } = await adminClient
    .from('training_plan_adaptations')
    .select('id, status')
    .eq('id', req.adaptationId)
    .eq('user_id', userId)
    .maybeSingle();

  if (fetchErr) {
    throw new ActionHttpError(500, 'db_fetch_error', 'Anpassungsvorschlag konnte nicht geladen werden.');
  }
  if (!existing) {
    throw new ActionHttpError(
      404,
      'adaptation_not_found',
      'Anpassungsvorschlag nicht gefunden oder kein Zugriff.'
    );
  }

  const { data: rejectedRows, error: updateErr } = await adminClient
    .from('training_plan_adaptations')
    .update({
      status: 'rejected',
      resolved_at: nowIso,
    })
    .eq('id', req.adaptationId)
    .eq('user_id', userId)
    .eq('status', 'pending')
    .select('*');

  if (updateErr) {
    console.error('[running-coach-session-action] reject_adaptation Fehler:', updateErr.code);
    throw new ActionHttpError(500, 'db_update_error', 'Anpassungsvorschlag konnte nicht abgelehnt werden.');
  }

  const rejected = ((rejectedRows ?? []) as Record<string, unknown>[])[0];
  if (!rejected) {
    throw new ActionHttpError(
      409,
      'adaptation_already_resolved',
      'Dieser Anpassungsvorschlag wurde bereits bearbeitet.'
    );
  }

  return {
    action: 'reject_adaptation',
    ok: true,
    adaptation: rejected,
    message: 'Anpassungsvorschlag wurde abgelehnt. Dein aktueller Trainingsplan bleibt unveraendert.',
  };
}
