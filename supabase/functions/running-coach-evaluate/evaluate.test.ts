/**
 * Umfassende Unit-Tests fuer Phase 9.2-C: Adaptive Evaluierungs-Engine (`running-coach-evaluate`).
 *
 * Prueft:
 * 1. Request-Validierung (`parseEvaluateRequestBody`)
 * 2. Parallele HTTP-Aufrufe (atomarer CAS-Lock -> exakt 1 Sieger, 0 doppelte Gemini-Calls/Vorschlaege)
 * 3. Duplikat-Schutz (`isEquivalentPendingAdaptation` + Postgres `23505` Unique-Index-Recovery)
 * 4. Verspaetete Strava-Aktivitaeten (> 7 Tage Lookback ohne Stoerung von last_sync_at,
 *    Statuskorrektur missed/manual -> strava ohne Soll-Aenderung, Ablaufen alter pending-Vorschlaege)
 * 5. Automatische Detailgenerierung einer neu begonnenen Marathonwoche (`is_detailed_generated`)
 *    inkl. Schutz vor Doppelgenerierung und Rollback bei DB-Insert-Fehler
 * 6. Amazfit-Ermuedungssignale -> bestaetigungspflichtiger `recovery_signal`-Vorschlag ohne Plan-Aenderung
 * 7. Guardrail-Ablehnung unsicherer KI-Vorschlaege
 * 8. Fehlerfaelle bei Gemini und Supabase (CAS-Lock-Freigabe, bestehender Plan & Empfehlungen unberuehrt)
 */

import assert from 'node:assert/strict';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import type { CoachInputContext } from '../running-coach-generate/context.ts';
import {
  parseEvaluateRequestBody,
  runAdaptiveEvaluation,
} from './engine.ts';

interface TestCase {
  name: string;
  run: () => void | Promise<void>;
}

const tests: TestCase[] = [];
function test(name: string, run: () => void | Promise<void>) {
  tests.push({ name, run });
}

interface MockEvalDb {
  training_plans: Record<string, unknown>[];
  training_plan_weeks: Record<string, unknown>[];
  training_plan_sessions: Record<string, unknown>[];
  training_plan_adaptations: Record<string, unknown>[];
  strava_connection_status: Record<string, unknown>[];
  strava_activities: Record<string, unknown>[];
  daily_health_metrics: Record<string, unknown>[];
  running_coach_recommendations: Record<string, unknown>[];
  running_coach_profiles?: Record<string, unknown>[];
}

function createMockEvalClient(
  db: MockEvalDb,
  faults?: {
    failSessionUpdate?: boolean;
    failWeekSessionsInsert?: boolean;
    simulateAdaptation23505?: boolean;
    casDelayMs?: number;
  }
): SupabaseClient {
  let seq = 500;
  const nextId = (prefix: string) => `${prefix}-${++seq}`;

  const matches = (
    row: Record<string, unknown>,
    filters: { op: 'eq' | 'is' | 'gte'; col: string; val: unknown }[]
  ) =>
    filters.every((f) => {
      if (f.op === 'eq') return row[f.col] === f.val;
      if (f.op === 'is') return (row[f.col] ?? null) === f.val;
      if (f.op === 'gte') return String(row[f.col] ?? '') >= String(f.val ?? '');
      return true;
    });

  const from = (table: keyof MockEvalDb) => {
    const filters: { op: 'eq' | 'is' | 'gte'; col: string; val: unknown }[] = [];
    let action: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: unknown = null;
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitCount: number | null = null;

    const execute = async () => {
      const store = db[table] ?? [];

      if (action === 'update') {
        // Optionaler kleiner Delay vor CAS-Update, um parallele Promises wirklich zu verzahnen
        if (table === 'training_plans' && faults?.casDelayMs) {
          await new Promise((r) => setTimeout(r, faults.casDelayMs));
        }
        if (table === 'training_plan_sessions' && faults?.failSessionUpdate) {
          return { data: null, error: { code: 'XX000', message: 'Simulierter DB-Update-Fehler' } };
        }
        const patch = payload as Record<string, unknown>;
        if (table === 'training_plan_adaptations' && patch.status !== 'pending' && !patch.resolved_at) {
          return { data: null, error: { code: '23514', message: 'resolved_at erforderlich' } };
        }
        const updated: Record<string, unknown>[] = [];
        for (let i = 0; i < store.length; i++) {
          if (matches(store[i], filters)) {
            // Simuliere DB-Trigger: vergangene/gesperrte Soll-Felder duerfen niemals geaendert werden
            if (table === 'training_plan_sessions' && store[i].plan_locked) {
              const forbiddenSoll = ['title', 'workout_type', 'target_distance_km', 'target_duration_min'];
              for (const k of forbiddenSoll) {
                if (k in patch && patch[k] !== store[i][k]) {
                  return { data: null, error: { code: 'P0001', message: `Soll-Feld ${k} gesperrt` } };
                }
              }
            }
            store[i] = { ...store[i], ...patch };
            updated.push(store[i]);
          }
        }
        return { data: updated, error: null };
      }

      if (action === 'insert') {
        if (table === 'training_plan_sessions' && faults?.failWeekSessionsInsert) {
          return { data: null, error: { code: '23514', message: 'Simulierter Session-Insert-Fehler' } };
        }
        if (table === 'training_plan_adaptations' && faults?.simulateAdaptation23505) {
          return { data: null, error: { code: '23505', message: 'Unique pending violation' } };
        }
        const rows = Array.isArray(payload) ? payload : [payload];
        const inserted: Record<string, unknown>[] = [];
        for (const r of rows as Record<string, unknown>[]) {
          if (table === 'training_plan_adaptations' && r.status === 'pending') {
            if (store.some((a) => a.plan_id === r.plan_id && a.status === 'pending')) {
              return { data: null, error: { code: '23505', message: 'Unique pending violation' } };
            }
          }
          const copy = { id: nextId(table), ...r };
          store.push(copy);
          inserted.push(copy);
        }
        return { data: inserted, error: null };
      }

      if (action === 'delete') {
        for (let i = store.length - 1; i >= 0; i--) {
          if (matches(store[i], filters)) {
            store.splice(i, 1);
          }
        }
        return { data: null, error: null };
      }

      let found = store.filter((r) => matches(r, filters));
      if (orderCol) {
        found = [...found].sort((a, b) => {
          const cmp = String(a[orderCol!] ?? '').localeCompare(String(b[orderCol!] ?? ''), undefined, {
            numeric: true,
          });
          return orderAsc ? cmp : -cmp;
        });
      }
      if (limitCount !== null) {
        found = found.slice(0, limitCount);
      }
      return { data: found, error: null };
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (data: unknown) => {
        action = 'insert';
        payload = data;
        return builder;
      },
      update: (data: unknown) => {
        action = 'update';
        payload = data;
        return builder;
      },
      delete: () => {
        action = 'delete';
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push({ op: 'eq', col, val });
        return builder;
      },
      is: (col: string, val: unknown) => {
        filters.push({ op: 'is', col, val });
        return builder;
      },
      gte: (col: string, val: unknown) => {
        filters.push({ op: 'gte', col, val });
        return builder;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return builder;
      },
      limit: (n: number) => {
        limitCount = n;
        return builder;
      },
      single: async () => {
        const res = await execute();
        if (res.error) return res;
        const arr = (res.data ?? []) as Record<string, unknown>[];
        return { data: arr[0] ?? null, error: null };
      },
      maybeSingle: async () => {
        const res = await execute();
        if (res.error) return res;
        const arr = (res.data ?? []) as Record<string, unknown>[];
        return { data: arr[0] ?? null, error: null };
      },
      then: (
        onFulfilled: (val: unknown) => unknown,
        onRejected?: (err: unknown) => unknown
      ) => execute().then(onFulfilled, onRejected),
    };
    return builder;
  };

  return { from } as unknown as SupabaseClient;
}

function makeDummyContext(today = '2026-11-27'): CoachInputContext {
  return {
    todayDateVienna: today,
    upcoming7Days: [],
    profile: {
      hasCustomProfile: true,
      goalType: 'marathon',
      goalTargetDate: null,
      goalTargetTimeSec: null,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
      notes: null,
    },
    runningStats: {
      runsLast7Days: 3,
      runKmLast7Days: 28,
      runsLast28Days: 14,
      runKmLast28Days: 140,
      avgWeeklyRunKm4Weeks: 35,
      longestRunKmLast8Weeks: 18,
      avgRunPaceSecPerKm: 360,
      avgRunPaceFormatted: '6:00 min/km',
      avgRunHrBpm: 148,
      daysSinceLastRun: 1,
      strengthSessionsLast7Days: 1,
      strengthSessionsLast28Days: 4,
      totalActivitiesAnalyzed: 18,
      weeklyBreakdown: [],
    },
    recentActivities: [],
    healthStats: {
      trackedDaysLast14Days: 6,
      latestDate: today,
      latestRestingHrBpm: 58,
      avgRestingHrBpm7d: 51,
      latestSleepMinutes: 330,
      avgSleepMinutes7d: 450,
      latestSleepScore: 55,
      latestStressAvg: 55,
      avgStress7d: 32,
      latestSpo2AvgPct: 97,
      latestSteps: 8000,
      latestVo2Max: 49,
      latestTrainingLoad: 105,
      latestFullRecoveryTimeRaw: null,
      hasHrvData: false,
      latestHrvRmssdMs: null,
    },
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
  };
}

function makeStandardWeekDb(today = '2026-11-27'): MockEvalDb {
  return {
    training_plans: [
      {
        id: 'plan-1',
        user_id: 'user-1',
        status: 'active',
        plan_scope: 'marathon_block',
        start_date: '2026-11-24',
        end_date: '2027-03-15',
        total_weeks: 16,
        runs_per_week: 4,
        last_evaluated_at: null,
        last_evaluated_strava_sync_at: null,
        last_evaluated_health_date: null,
      },
    ],
    training_plan_weeks: [
      {
        id: 'week-1',
        plan_id: 'plan-1',
        user_id: 'user-1',
        week_number: 1,
        start_date: '2026-11-24',
        end_date: '2026-11-30',
        phase: 'base',
        week_type: 'build',
        target_weekly_km: 38,
        target_run_days: 4,
        target_long_run_km: 16,
        focus_summary: 'Grundlagenaufbau',
        is_detailed_generated: true,
      },
    ],
    training_plan_sessions: [
      {
        id: 's1',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-11-24',
        weekday: 'Di',
        title: 'Lockerer Lauf',
        workout_type: 'easy_run',
        workout_type_label: 'Grundlagenlauf',
        intensity: 'low',
        target_duration_min: 45,
        target_distance_km: 8,
        target_pace_range: '6:00-6:20 min/km',
        target_hr_hint: null,
        notes: null,
        plan_locked: true,
        status: 'completed',
        completion_source: 'strava',
        sync_uncertain: false,
        status_reason: 'Erledigt',
        matched_strava_activity_id: 'act-1',
        actual_distance_km: 8.1,
        actual_duration_min: 46,
        compliance_rating: 'on_target',
      },
      {
        id: 's2',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-11-25',
        weekday: 'Mi',
        title: 'Ruhetag',
        workout_type: 'rest',
        workout_type_label: 'Ruhetag',
        intensity: 'rest',
        target_duration_min: 0,
        target_distance_km: 0,
        target_pace_range: 'Kein Tempo-Ziel',
        plan_locked: true,
        status: 'rest',
        completion_source: null,
        sync_uncertain: false,
      },
      {
        id: 's3',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-11-26',
        weekday: 'Do',
        title: 'Tempolauf',
        workout_type: 'tempo',
        workout_type_label: 'Tempolauf',
        intensity: 'high',
        target_duration_min: 50,
        target_distance_km: 9,
        target_pace_range: '5:20-5:30 min/km',
        plan_locked: false,
        status: 'open',
        completion_source: null,
        sync_uncertain: false,
      },
      {
        id: 's4',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: today,
        weekday: 'Fr',
        title: 'Intervalle',
        workout_type: 'intervals',
        workout_type_label: 'Intervalltraining',
        intensity: 'high',
        target_duration_min: 50,
        target_distance_km: 9,
        target_pace_range: '5:05 min/km',
        plan_locked: false,
        status: 'open',
        completion_source: null,
        sync_uncertain: false,
      },
      {
        id: 's5',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-11-28',
        weekday: 'Sa',
        title: 'Ruhetag',
        workout_type: 'rest',
        workout_type_label: 'Ruhetag',
        intensity: 'rest',
        target_duration_min: 0,
        target_distance_km: 0,
        target_pace_range: 'Kein Tempo-Ziel',
        plan_locked: false,
        status: 'open',
        completion_source: null,
        sync_uncertain: false,
      },
      {
        id: 's6',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-11-29',
        weekday: 'So',
        title: 'Langer Lauf',
        workout_type: 'long_run',
        workout_type_label: 'Langer Lauf',
        intensity: 'moderate',
        target_duration_min: 95,
        target_distance_km: 15,
        target_pace_range: '6:10-6:30 min/km',
        plan_locked: false,
        status: 'open',
        completion_source: null,
        sync_uncertain: false,
      },
      {
        id: 's7',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-11-30',
        weekday: 'Mo',
        title: 'Ruhetag',
        workout_type: 'rest',
        workout_type_label: 'Ruhetag',
        intensity: 'rest',
        target_duration_min: 0,
        target_distance_km: 0,
        target_pace_range: 'Kein Tempo-Ziel',
        plan_locked: false,
        status: 'open',
        completion_source: null,
        sync_uncertain: false,
      },
    ],
    training_plan_adaptations: [],
    strava_connection_status: [
      {
        user_id: 'user-1',
        is_connected: true,
        last_sync_at: '2026-11-27T09:00:00.000Z',
        last_sync_status: 'success',
      },
    ],
    strava_activities: [
      {
        id: 'act-1',
        user_id: 'user-1',
        activity_date: '2026-11-24',
        name: 'Lockerer Lauf',
        sport_type: 'Run',
        activity_category: 'running',
        distance_m: 8100,
        moving_time_sec: 2760,
        average_pace_sec_per_km: 341,
        has_heartrate: true,
        average_heartrate: 145,
      },
    ],
    daily_health_metrics: [
      { metric_date: '2026-11-27', user_id: 'user-1', resting_hr_bpm: 51, sleep_total_minutes: 455, sleep_score: 82, stress_avg: 30, spo2_avg_pct: 97, spo2_sample_count: 10, training_load: 95, hrv_rmssd_ms: null },
      { metric_date: '2026-11-26', user_id: 'user-1', resting_hr_bpm: 51, sleep_total_minutes: 450, sleep_score: 81, stress_avg: 31, spo2_avg_pct: 97, spo2_sample_count: 10, training_load: 92, hrv_rmssd_ms: null },
      { metric_date: '2026-11-25', user_id: 'user-1', resting_hr_bpm: 50, sleep_total_minutes: 460, sleep_score: 84, stress_avg: 29, spo2_avg_pct: 98, spo2_sample_count: 10, training_load: 90, hrv_rmssd_ms: null },
      { metric_date: '2026-11-24', user_id: 'user-1', resting_hr_bpm: 52, sleep_total_minutes: 445, sleep_score: 80, stress_avg: 32, spo2_avg_pct: 97, spo2_sample_count: 10, training_load: 94, hrv_rmssd_ms: null },
      { metric_date: '2026-11-23', user_id: 'user-1', resting_hr_bpm: 51, sleep_total_minutes: 455, sleep_score: 82, stress_avg: 30, spo2_avg_pct: 97, spo2_sample_count: 10, training_load: 91, hrv_rmssd_ms: null },
    ],
    running_coach_recommendations: [
      { id: 'rec-1', user_id: 'user-1', kind: 'daily', title: 'Bestehende Empfehlung' },
    ],
  };
}

// ============================================================================
// TESTS
// ============================================================================

test('Request-Validierung: Akzeptiert leeren Body, force & gueltiges afterDate, lehnt Zukunft/>30d ab', () => {
  assert.deepEqual(parseEvaluateRequestBody('', '2026-11-27'), {});
  assert.deepEqual(
    parseEvaluateRequestBody('{"force":true,"afterDate":"2026-11-15"}', '2026-11-27'),
    { force: true, afterDate: '2026-11-15' }
  );
  assert.throws(() => parseEvaluateRequestBody('{"force":"ja"}', '2026-11-27'));
  assert.throws(() => parseEvaluateRequestBody('{"afterDate":"2026-12-05"}', '2026-11-27'));
  assert.throws(() => parseEvaluateRequestBody('{"afterDate":"2026-09-01"}', '2026-11-27'));
});

test('Parallelitaet: Zwei zeitgleiche HTTP-Aufrufe -> exakt 1 CAS-Sieger, 1 Gemini-Aufruf, 1 Vorschlag', async () => {
  const db = makeStandardWeekDb('2026-11-27');
  const client = createMockEvalClient(db, { casDelayMs: 15 });
  let geminiCalls = 0;

  const mockAdaptFn = async () => {
    geminiCalls++;
    return {
      overallReasoning: 'Gestriger Tempolauf ausgefallen – heutige Intervalle etwas entschaerft.',
      changes: [
        {
          sessionId: 's4',
          sessionDate: '2026-11-27',
          after: {
            title: 'Lockerer Dauerlauf statt Intervalle',
            workoutType: 'easy_run' as const,
            workoutTypeLabel: 'Grundlagenlauf',
            intensity: 'low' as const,
            targetDurationMin: 40,
            targetDistanceKm: 7,
            targetPaceRange: '6:00-6:20 min/km',
            targetHrHint: 'Locker bleiben',
            notes: 'Kein Nachholen der ausgefallenen km.',
          },
          changeSummary: 'Intervalle (9 km) -> Grundlagenlauf (7 km)',
          reason: 'Ausgefallener Tempolauf fuehrt zu sanftem Wiedereinstieg ohne Ueberlastung.',
        },
      ],
    };
  };

  const now = new Date('2026-11-27T10:00:00.000Z');
  const [resA, resB] = await Promise.all([
    runAdaptiveEvaluation({
      adminClient: client,
      userId: 'user-1',
      now,
      loadContextFn: async () => makeDummyContext('2026-11-27'),
      generateAdaptationFn: mockAdaptFn,
    }),
    runAdaptiveEvaluation({
      adminClient: client,
      userId: 'user-1',
      now,
      loadContextFn: async () => makeDummyContext('2026-11-27'),
      generateAdaptationFn: mockAdaptFn,
    }),
  ]);

  const statuses = [resA.status, resB.status].sort();
  assert.deepEqual(statuses, ['already_running', 'evaluated']);
  assert.equal(geminiCalls, 1, 'Gemini darf bei 2 zeitgleichen Aufrufen genau 1x gerufen werden');
  assert.equal(db.training_plan_adaptations.length, 1);
  assert.equal(db.training_plan_adaptations[0].status, 'pending');
  assert.equal(
    (db.training_plan_adaptations[0].safety_checks as Record<string, unknown>).requiresUserConfirmation,
    true
  );

  // WICHTIG: Der aktive Trainingsplan (Soll-Daten von s4) wurde NICHT automatisch geaendert!
  const s4 = db.training_plan_sessions.find((s) => s.id === 's4')!;
  assert.equal(s4.workout_type, 'intervals');
  assert.equal(s4.target_distance_km, 9);
});

test('Duplikatschutz: 23505-Kollision beim Adaptation-Insert liefert sauber bestehenden pending-Vorschlag', async () => {
  const db = makeStandardWeekDb('2026-11-27');
  db.training_plan_adaptations.push({
    id: 'existing-pending-1',
    plan_id: 'plan-1',
    user_id: 'user-1',
    status: 'pending',
    trigger_type: 'missed_session',
    proposed_changes: [],
    resolved_at: null,
  });

  const client = createMockEvalClient(db, { simulateAdaptation23505: true });
  const res = await runAdaptiveEvaluation({
    adminClient: client,
    userId: 'user-1',
    options: { force: true },
    now: new Date('2026-11-27T10:00:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-11-27'),
    generateAdaptationFn: async () => ({
      overallReasoning: 'Entlastung vorgeschlagen.',
      changes: [
        {
          sessionId: 's4',
          sessionDate: '2026-11-27',
          after: {
            title: 'Lockerer Lauf',
            workoutType: 'easy_run',
            workoutTypeLabel: 'Grundlagenlauf',
            intensity: 'low',
            targetDurationMin: 40,
            targetDistanceKm: 7,
            targetPaceRange: '6:10 min/km',
            targetHrHint: null,
            notes: null,
          },
          changeSummary: 'Entlastet',
          reason: 'Gestriger Tempolauf ist ausgefallen.',
        },
      ],
    }),
  });

  assert.equal(res.status, 'evaluated');
  assert.equal(res.adaptationStatus, 'kept_existing');
  assert.ok(db.training_plan_adaptations.filter((a) => a.status === 'pending').length <= 1);
});

test('Verspaetete Strava-Aktivitaet (> 7 Tage): Ruft erweiterten Lookback auf, korrigiert missed & manual ohne Soll-Aenderung', async () => {
  const db = makeStandardWeekDb('2026-11-27');
  db.training_plans[0].start_date = '2026-11-16';
  db.training_plan_weeks.unshift({
    id: 'week-0',
    plan_id: 'plan-1',
    user_id: 'user-1',
    week_number: 0,
    start_date: '2026-11-16',
    end_date: '2026-11-23',
    phase: 'base',
    week_type: 'build',
    target_weekly_km: 30,
    target_run_days: 3,
    is_detailed_generated: true,
  });
  // 10 Tage alter verpasster Lauf + 9 Tage alter manuell bestaetigter Lauf ohne Strava-Link
  db.training_plan_sessions.unshift(
    {
      id: 's-late-missed',
      plan_id: 'plan-1',
      week_id: 'week-0',
      user_id: 'user-1',
      session_date: '2026-11-17',
      weekday: 'Di',
      title: 'Urspruenglicher 10km Lauf',
      workout_type: 'easy_run',
      workout_type_label: 'Grundlagenlauf',
      intensity: 'low',
      target_duration_min: 60,
      target_distance_km: 10,
      target_pace_range: '6:00 min/km',
      plan_locked: true,
      status: 'missed',
      completion_source: null,
      sync_uncertain: false,
      matched_strava_activity_id: null,
    },
    {
      id: 's-late-manual',
      plan_id: 'plan-1',
      week_id: 'week-0',
      user_id: 'user-1',
      session_date: '2026-11-18',
      weekday: 'Mi',
      title: 'Krafttraining',
      workout_type: 'strength',
      workout_type_label: 'Krafttraining',
      intensity: 'moderate',
      target_duration_min: 45,
      target_distance_km: 0,
      target_pace_range: 'Kein Tempo-Ziel',
      plan_locked: true,
      status: 'completed',
      completion_source: 'manual',
      manual_note: 'Studio',
      sync_uncertain: false,
      matched_strava_activity_id: null,
    }
  );
  // Bestehender pending-Vorschlag, der wegen des vermeintlich verpassten Laufs erstellt wurde
  db.training_plan_adaptations.push({
    id: 'stale-adapt',
    plan_id: 'plan-1',
    user_id: 'user-1',
    status: 'pending',
    trigger_type: 'missed_session',
    proposed_changes: [],
    resolved_at: null,
  });
  // s3 am 26.11. als erledigt markieren, damit kein neuer missed-Trigger entsteht
  db.training_plan_sessions.find((s) => s.id === 's3')!.status = 'completed';
  db.training_plan_sessions.find((s) => s.id === 's3')!.completion_source = 'manual';

  let receivedAfterDate: string | null = null;
  const originalLastSyncAt = db.strava_connection_status[0].last_sync_at;

  const client = createMockEvalClient(db);
  const res = await runAdaptiveEvaluation({
    adminClient: client,
    userId: 'user-1',
    now: new Date('2026-11-27T10:00:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-11-27'),
    extendedStravaSyncFn: async ({ afterDateIso }) => {
      receivedAfterDate = afterDateIso;
      // Simuliere verspaetet hochgeladene Strava-Aktivitaeten (10 Tage und 9 Tage alt)
      db.strava_activities.push(
        {
          id: 'act-late-run',
          user_id: 'user-1',
          activity_date: '2026-11-17',
          name: 'Verspaeteter 10km Lauf',
          sport_type: 'Run',
          activity_category: 'running',
          distance_m: 10200,
          moving_time_sec: 3600,
          average_pace_sec_per_km: 353,
          has_heartrate: true,
          average_heartrate: 147,
        },
        {
          id: 'act-late-gym',
          user_id: 'user-1',
          activity_date: '2026-11-18',
          name: 'Gym Workout',
          sport_type: 'WeightTraining',
          activity_category: 'strength',
          distance_m: 0,
          moving_time_sec: 2700,
          average_pace_sec_per_km: null,
          has_heartrate: false,
          average_heartrate: null,
        }
      );
      return {
        attempted: true,
        afterDateIso,
        fetchedCount: 2,
        upsertedCount: 2,
        error: null,
      };
    },
  });

  assert.equal(receivedAfterDate, '2026-11-16');
  assert.equal(res.lateReconciledCount, 2);
  // 30-Min-Auto-Sync-Zeitstempel wurde NICHT veraendert!
  assert.equal(db.strava_connection_status[0].last_sync_at, originalLastSyncAt);

  // missed -> completed, Soll-Felder unveraendert!
  const sLateMissed = db.training_plan_sessions.find((s) => s.id === 's-late-missed')!;
  assert.equal(sLateMissed.status, 'completed');
  assert.equal(sLateMissed.completion_source, 'strava');
  assert.equal(sLateMissed.matched_strava_activity_id, 'act-late-run');
  assert.equal(sLateMissed.title, 'Urspruenglicher 10km Lauf');
  assert.equal(sLateMissed.target_distance_km, 10);

  // manuell erledigtes Krafttraining sauber mit Strava verknuepft (manual_note erhalten, keine Doppelzaehlung!)
  const sLateManual = db.training_plan_sessions.find((s) => s.id === 's-late-manual')!;
  assert.equal(sLateManual.status, 'completed');
  assert.equal(sLateManual.completion_source, 'strava');
  assert.equal(sLateManual.matched_strava_activity_id, 'act-late-gym');
  assert.equal(sLateManual.manual_note, 'Studio');

  // Alter pending-Vorschlag wurde sauber mit resolved_at geschlossen
  assert.equal(db.training_plan_adaptations[0].status, 'expired');
  assert.ok(db.training_plan_adaptations[0].resolved_at !== null);
});

test('Neue Marathonwoche: Generiert Details einmalig, setzt is_detailed_generated=true & verhindert Doppelgenerierung', async () => {
  const db = makeStandardWeekDb('2026-12-01'); // Woche 2 hat begonnen!
  db.training_plan_weeks.push({
    id: 'week-2',
    plan_id: 'plan-1',
    user_id: 'user-1',
    week_number: 2,
    start_date: '2026-12-01',
    end_date: '2026-12-07',
    phase: 'base',
    week_type: 'build',
    target_weekly_km: 40,
    target_run_days: 4,
    target_long_run_km: 18,
    focus_summary: 'Woche 2 Aufbau',
    is_detailed_generated: false,
  });

  let weekGenCalls = 0;
  const mockWeekGen = async (input: { datesToPlan: string[] }) => {
    weekGenCalls++;
    return input.datesToPlan.map((d, idx) => ({
      sessionDate: d,
      weekday: 'Di' as const,
      title: idx % 2 === 0 ? 'Grundlagenlauf' : 'Ruhetag',
      workoutType: idx % 2 === 0 ? ('easy_run' as const) : ('rest' as const),
      workoutTypeLabel: idx % 2 === 0 ? 'Grundlagenlauf' : 'Ruhetag',
      intensity: idx % 2 === 0 ? ('low' as const) : ('rest' as const),
      targetDurationMin: idx % 2 === 0 ? 45 : 0,
      targetDistanceKm: idx % 2 === 0 ? 8 : 0,
      targetPaceRange: idx % 2 === 0 ? '6:05 min/km' : 'Kein Tempo-Ziel',
      targetHrHint: null,
      notes: null,
    }));
  };

  const client = createMockEvalClient(db);
  const res1 = await runAdaptiveEvaluation({
    adminClient: client,
    userId: 'user-1',
    now: new Date('2026-12-01T08:00:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-12-01'),
    generateWeekDetailFn: mockWeekGen,
  });

  assert.equal(res1.generatedNewWeekDetails, true);
  assert.equal(weekGenCalls, 1);
  assert.equal(db.training_plan_weeks.find((w) => w.id === 'week-2')!.is_detailed_generated, true);
  assert.equal(db.training_plan_sessions.filter((s) => s.week_id === 'week-2').length, 7);

  // Zweiter erzwungener Lauf darf Woche 2 NICHT noch einmal generieren!
  const res2 = await runAdaptiveEvaluation({
    adminClient: client,
    userId: 'user-1',
    options: { force: true },
    now: new Date('2026-12-01T12:00:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-12-01'),
    generateWeekDetailFn: mockWeekGen,
  });

  assert.equal(res2.generatedNewWeekDetails, false);
  assert.equal(weekGenCalls, 1);
});

test('Amazfit-Ermuedungssignale: Erzeugt bestaetigungspflichtigen recovery_signal-Vorschlag trotz 100 % absolvierter Laeufe', async () => {
  const db = makeStandardWeekDb('2026-11-27');
  // Gestrigen Lauf als absolviert markieren -> keine verpasste Einheit!
  db.training_plan_sessions.find((s) => s.id === 's3')!.status = 'completed';
  db.training_plan_sessions.find((s) => s.id === 's3')!.completion_source = 'manual';
  // Heute deutliche echte Amazfit-Ermuedungssignale (Ruhepuls +7 bpm & Schlaf 5h 20m)
  db.daily_health_metrics[0].resting_hr_bpm = 58;
  db.daily_health_metrics[0].sleep_total_minutes = 320;
  db.daily_health_metrics[0].stress_avg = 55;

  const client = createMockEvalClient(db);
  const res = await runAdaptiveEvaluation({
    adminClient: client,
    userId: 'user-1',
    now: new Date('2026-11-27T09:30:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-11-27'),
    generateAdaptationFn: async () => ({
      overallReasoning: 'Ruhepuls deutlich erhoeht und wenig Schlaf – Regeneration hat heute Vorrang.',
      changes: [
        {
          sessionId: 's4',
          sessionDate: '2026-11-27',
          after: {
            title: 'Erholungslauf statt Intervalle',
            workoutType: 'recovery_run',
            workoutTypeLabel: 'Erholungslauf',
            intensity: 'low',
            targetDurationMin: 30,
            targetDistanceKm: 5,
            targetPaceRange: 'Lockeres Gespraechstempo',
            targetHrHint: 'Sehr locker bleiben',
            notes: 'Regeneration priorisiert.',
          },
          changeSummary: 'Intervalle (9 km) -> Erholungslauf (5 km)',
          reason: 'Amazfit zeigt +7 bpm Ruhepuls und nur 5h 20m Schlaf (HRV nicht verfuegbar).',
        },
      ],
    }),
  });

  assert.equal(res.triggerType, 'recovery_signal');
  assert.equal(res.adaptationStatus, 'created');
  assert.equal(db.training_plan_adaptations.length, 1);
  assert.equal(db.training_plan_adaptations[0].status, 'pending');
  assert.equal(db.training_plan_adaptations[0].trigger_type, 'recovery_signal');
  // Soll-Einheit s4 bleibt unberuehrt, bis der Nutzer zustimmt!
  assert.equal(db.training_plan_sessions.find((s) => s.id === 's4')!.workout_type, 'intervals');
});

test('Guardrail-Ablehnung + Fehlerfaelle (Gemini & Supabase): Bestehender Plan & Empfehlungen bleiben unbeschaedigt', async () => {
  // 1) Guardrail lehnt unsicheren KI-Vorschlag ab (will ausgefallene km nachholen)
  const db1 = makeStandardWeekDb('2026-11-27');
  const resBad = await runAdaptiveEvaluation({
    adminClient: createMockEvalClient(db1),
    userId: 'user-1',
    now: new Date('2026-11-27T10:00:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-11-27'),
    generateAdaptationFn: async () => ({
      overallReasoning: 'Wir holen alles nach!',
      changes: [
        {
          sessionId: 's4',
          sessionDate: '2026-11-27',
          after: {
            title: 'Extremer Nachhollauf',
            workoutType: 'tempo',
            workoutTypeLabel: 'Tempolauf',
            intensity: 'high',
            targetDurationMin: 120,
            targetDistanceKm: 20, // Nachhol-Ueberlastung!
            targetPaceRange: '5:00 min/km',
            targetHrHint: null,
            notes: null,
          },
          changeSummary: 'Verdoppelt',
          reason: 'Verpasste km nachholen.',
        },
      ],
    }),
  });
  assert.equal(resBad.adaptationStatus, 'rejected_by_guardrails');
  assert.ok(resBad.guardrailRejectedReasons.length > 0);
  assert.equal(db1.training_plan_adaptations.length, 0);

  // 2) Gemini-Fehler: CAS-Lock wird freigegeben, bestehender Plan & Empfehlungen bleiben intakt
  const db2 = makeStandardWeekDb('2026-11-27');
  const resGeminiErr = await runAdaptiveEvaluation({
    adminClient: createMockEvalClient(db2),
    userId: 'user-1',
    now: new Date('2026-11-27T10:00:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-11-27'),
    generateAdaptationFn: async () => {
      throw new Error('KI-Anfrage fehlgeschlagen (HTTP 503).');
    },
  });
  assert.equal(resGeminiErr.adaptationStatus, 'gemini_error');
  assert.equal(db2.training_plans[0].last_evaluated_at, null); // CAS sauber freigegeben!
  assert.equal(db2.running_coach_recommendations[0].title, 'Bestehende Empfehlung');

  // 3) Supabase-Fehler beim Session-Update: wirft sauber & gibt CAS-Lock frei
  const db3 = makeStandardWeekDb('2026-11-27');
  await assert.rejects(() =>
    runAdaptiveEvaluation({
      adminClient: createMockEvalClient(db3, { failSessionUpdate: true }),
      userId: 'user-1',
      now: new Date('2026-11-27T10:00:00.000Z'),
      loadContextFn: async () => makeDummyContext('2026-11-27'),
    })
  );
  assert.equal(db3.training_plans[0].last_evaluated_at, null);
  assert.equal(db3.running_coach_recommendations[0].title, 'Bestehende Empfehlung');
});

test('Lease-Ablauf nach Absturz: Abgelaufene Sperre (>45s) wird automatisch uebernommen, kein Dauer-Lock', async () => {
  const db = makeStandardWeekDb('2026-11-27');
  // Simuliere abgestuerzten Worker: last_evaluated_at gesetzt, aber Strava/Health noch nicht finalisiert
  db.training_plans[0].last_evaluated_at = '2026-11-27T10:00:00.000Z';
  db.training_plans[0].last_evaluated_strava_sync_at = null;
  db.training_plan_sessions.find((s) => s.id === 's3')!.status = 'completed';
  db.training_plan_sessions.find((s) => s.id === 's3')!.completion_source = 'manual';

  const client = createMockEvalClient(db);

  // Nach 20 Sekunden (< 45s Lease): noch aktiv gesperrt -> kontrolliert already_running
  const duringLease = await runAdaptiveEvaluation({
    adminClient: client,
    userId: 'user-1',
    now: new Date('2026-11-27T10:00:20.000Z'),
    loadContextFn: async () => makeDummyContext('2026-11-27'),
  });
  assert.equal(duringLease.status, 'already_running');

  // Nach 60 Sekunden (> 45s Lease): abgelaufene Sperre wird automatisch uebernommen!
  const afterExpiry = await runAdaptiveEvaluation({
    adminClient: client,
    userId: 'user-1',
    now: new Date('2026-11-27T10:01:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-11-27'),
  });
  assert.equal(afterExpiry.status, 'evaluated');
  assert.equal(db.training_plans[0].last_evaluated_strava_sync_at, '2026-11-27T09:00:00.000Z');
});

test('Sichere Wochengenerierung bei DB-Fehler: is_detailed_generated bleibt false, spaeterer Retry ohne Duplikate', async () => {
  const db = makeStandardWeekDb('2026-12-01');
  db.training_plan_weeks.push({
    id: 'week-2',
    plan_id: 'plan-1',
    user_id: 'user-1',
    week_number: 2,
    start_date: '2026-12-01',
    end_date: '2026-12-07',
    phase: 'base',
    week_type: 'build',
    target_weekly_km: 40,
    target_run_days: 4,
    target_long_run_km: 18,
    focus_summary: 'Woche 2 Aufbau',
    is_detailed_generated: false,
  });

  const makeDays = async (input: { datesToPlan: string[] }) =>
    input.datesToPlan.map((d, idx) => ({
      sessionDate: d,
      weekday: 'Di' as const,
      title: idx % 2 === 0 ? 'Grundlagenlauf' : 'Ruhetag',
      workoutType: idx % 2 === 0 ? ('easy_run' as const) : ('rest' as const),
      workoutTypeLabel: idx % 2 === 0 ? 'Grundlagenlauf' : 'Ruhetag',
      intensity: idx % 2 === 0 ? ('low' as const) : ('rest' as const),
      targetDurationMin: idx % 2 === 0 ? 45 : 0,
      targetDistanceKm: idx % 2 === 0 ? 8 : 0,
      targetPaceRange: idx % 2 === 0 ? '6:05 min/km' : 'Kein Tempo-Ziel',
      targetHrHint: null,
      notes: null,
    }));

  // Versuch 1 schlaegt beim Session-Insert fehl -> is_detailed_generated MUSS false bleiben!
  const resFail = await runAdaptiveEvaluation({
    adminClient: createMockEvalClient(db, { failWeekSessionsInsert: true }),
    userId: 'user-1',
    now: new Date('2026-12-01T08:00:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-12-01'),
    generateWeekDetailFn: makeDays,
  });

  assert.equal(resFail.generatedNewWeekDetails, false);
  assert.ok(resFail.geminiError !== null);
  assert.equal(db.training_plan_weeks.find((w) => w.id === 'week-2')!.is_detailed_generated, false);
  assert.equal(db.training_plan_sessions.filter((s) => s.week_id === 'week-2').length, 0);
  assert.equal(db.training_plans[0].last_evaluated_at, null); // CAS sauber freigegeben!

  // Versuch 2 (Retry ohne DB-Fehler) -> legt genau 7 Sessions ohne Duplikate an & setzt Flag auf true
  const resRetry = await runAdaptiveEvaluation({
    adminClient: createMockEvalClient(db),
    userId: 'user-1',
    now: new Date('2026-12-01T08:02:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-12-01'),
    generateWeekDetailFn: makeDays,
  });

  assert.equal(resRetry.generatedNewWeekDetails, true);
  assert.equal(db.training_plan_weeks.find((w) => w.id === 'week-2')!.is_detailed_generated, true);
  assert.equal(db.training_plan_sessions.filter((s) => s.week_id === 'week-2').length, 7);
});

test('Phase 10.2 Mehrere komplett ausgefallene Wochen (End-to-End): Engine erzwingt Wiedereinstieg & kappt aggressiven KI-Entwurf', async () => {
  const db = makeStandardWeekDb('2026-12-15');
  db.training_plan_weeks = [
    {
      id: 'week-1',
      plan_id: 'plan-1',
      user_id: 'user-1',
      week_number: 1,
      start_date: '2026-11-24',
      end_date: '2026-11-30',
      phase: 'base',
      week_type: 'build',
      target_weekly_km: 24,
      target_run_days: 4,
      target_long_run_km: 9.5,
      focus_summary: 'Woche 1',
      is_detailed_generated: true,
    },
    {
      id: 'week-2',
      plan_id: 'plan-1',
      user_id: 'user-1',
      week_number: 2,
      start_date: '2026-12-01',
      end_date: '2026-12-07',
      phase: 'base',
      week_type: 'build',
      target_weekly_km: 26,
      target_run_days: 4,
      target_long_run_km: 11,
      focus_summary: 'Woche 2 (komplett ausgefallen)',
      is_detailed_generated: false,
    },
    {
      id: 'week-3',
      plan_id: 'plan-1',
      user_id: 'user-1',
      week_number: 3,
      start_date: '2026-12-08',
      end_date: '2026-12-14',
      phase: 'base',
      week_type: 'build',
      target_weekly_km: 28,
      target_run_days: 4,
      target_long_run_km: 12.5,
      focus_summary: 'Woche 3 (komplett ausgefallen)',
      is_detailed_generated: false,
    },
    {
      id: 'week-4',
      plan_id: 'plan-1',
      user_id: 'user-1',
      week_number: 4,
      start_date: '2026-12-15',
      end_date: '2026-12-21',
      phase: 'build',
      week_type: 'build',
      target_weekly_km: 32,
      target_run_days: 4,
      target_long_run_km: 15,
      focus_summary: 'Woche 4 Aufbau',
      is_detailed_generated: false,
    },
  ];
  // Aktueller Strava-Sync NACH Woche 3, aber 0 Laeufe in Woche 2 und Woche 3!
  db.strava_connection_status[0].last_sync_at = '2026-12-15T08:00:00.000Z';
  db.training_plan_sessions = [
    {
      id: 'w1-done',
      plan_id: 'plan-1',
      week_id: 'week-1',
      user_id: 'user-1',
      session_date: '2026-11-24',
      weekday: 'Di',
      title: 'Lockerer Lauf',
      workout_type: 'easy_run',
      workout_type_label: 'Grundlagenlauf',
      intensity: 'low',
      target_duration_min: 45,
      target_distance_km: 8,
      target_pace_range: '5:35–6:00 min/km',
      plan_locked: true,
      status: 'completed',
      completion_source: 'strava',
      sync_uncertain: false,
      matched_strava_activity_id: 'act-1',
      actual_distance_km: 22.0,
      actual_duration_min: 120,
      compliance_rating: 'on_target',
    },
  ];

  // Simuliere einen unachtsamen KI-Entwurf, der trotz 2 Wochen Pause 34 km + Intervalle plant!
  const aggressiveAiWeek = async (input: { datesToPlan: string[] }) =>
    input.datesToPlan.map((d, idx) => ({
      sessionDate: d,
      weekday: 'Di' as const,
      title: idx === 0 ? 'Harte Intervalle' : idx === 6 ? 'Langer Lauf' : idx % 2 === 0 ? 'Grundlagenlauf' : 'Ruhetag',
      workoutType: idx === 0 ? ('intervals' as const) : idx === 6 ? ('long_run' as const) : idx % 2 === 0 ? ('easy_run' as const) : ('rest' as const),
      workoutTypeLabel: idx === 0 ? 'Intervalle' : idx === 6 ? 'Langer Lauf' : idx % 2 === 0 ? 'Grundlagenlauf' : 'Ruhetag',
      intensity: idx === 0 ? ('high' as const) : idx === 6 ? ('moderate' as const) : idx % 2 === 0 ? ('low' as const) : ('rest' as const),
      targetDurationMin: idx === 0 ? 45 : idx === 6 ? 90 : idx % 2 === 0 ? 45 : 0,
      targetDistanceKm: idx === 0 ? 8.0 : idx === 6 ? 15.0 : idx % 2 === 0 ? 5.5 : 0,
      targetPaceRange: idx % 2 === 0 ? '5:35–6:00 min/km' : 'Kein Tempo-Ziel',
      targetHrHint: null,
      notes: null,
    }));

  const client = createMockEvalClient(db);
  const res = await runAdaptiveEvaluation({
    adminClient: client,
    userId: 'user-1',
    now: new Date('2026-12-15T09:00:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-12-15'),
    generateWeekDetailFn: aggressiveAiWeek,
  });

  assert.equal(res.generatedNewWeekDetails, true);
  assert.equal(res.adaptedNewWeekTargets?.mode, 'multi_week_pause_return');
  assert.equal(res.adaptedNewWeekTargets?.consecutiveMissedWeeks, 2);

  const savedWeek4 = db.training_plan_weeks.find((w) => w.id === 'week-4')!;
  assert.ok(Number(savedWeek4.target_weekly_km) <= 22.0, `Woche 4 Ziel-km nicht reduziert: ${savedWeek4.target_weekly_km}`);

  const savedSessions = db.training_plan_sessions.filter((s) => s.week_id === 'week-4');
  const savedTotalKm = Math.round(savedSessions.reduce((s, r) => s + Number(r.target_distance_km), 0) * 10) / 10;
  assert.ok(savedTotalKm <= (res.adaptedNewWeekTargets?.maxAllowedWeeklyKm ?? 22), `Gespeicherte Woche 4 (${savedTotalKm} km) ueberschreitet Sicherheitsgrenze`);
  assert.equal(savedSessions.some((s) => s.workout_type === 'intervals' || s.workout_type === 'tempo'), false);
  assert.equal(savedSessions.some((s) => s.intensity === 'high'), false);
});

test('Phase 10.2 Idempotenz: Bereits abgeschlossene Einheiten werden bei erneuter Evaluierung nicht doppelt verarbeitet', async () => {
  const db = makeStandardWeekDb('2026-11-27');
  // s3 am 26.11. bereits per Strava abgeschlossen -> 0 offene vergangene Einheiten, 0 Trigger
  db.training_plan_sessions.find((s) => s.id === 's3')!.status = 'completed';
  db.training_plan_sessions.find((s) => s.id === 's3')!.completion_source = 'strava';
  db.training_plan_sessions.find((s) => s.id === 's3')!.plan_locked = true;
  db.training_plan_sessions.find((s) => s.id === 's3')!.matched_strava_activity_id = 'act-2';
  db.training_plan_sessions.find((s) => s.id === 's3')!.actual_distance_km = 9.0;
  db.training_plan_sessions.find((s) => s.id === 's3')!.actual_duration_min = 48;
  db.training_plan_sessions.find((s) => s.id === 's3')!.actual_avg_pace_sec_per_km = 320;
  db.training_plan_sessions.find((s) => s.id === 's3')!.actual_avg_hr = 158;
  db.training_plan_sessions.find((s) => s.id === 's3')!.compliance_rating = 'on_target';
  db.training_plan_sessions.find((s) => s.id === 's3')!.status_reason = 'Per Strava-Lauf zugeordnet (9,0 km).';
  db.strava_activities.push({
    id: 'act-2',
    user_id: 'user-1',
    activity_date: '2026-11-26',
    name: 'Tempolauf',
    sport_type: 'Run',
    activity_category: 'running',
    distance_m: 9000,
    moving_time_sec: 2880,
    average_pace_sec_per_km: 320,
    has_heartrate: true,
    average_heartrate: 158,
  });

  const client = createMockEvalClient(db);
  // 1. Evaluierung (initialisiert Status-Gründe sauber)
  const firstRun = await runAdaptiveEvaluation({
    adminClient: client,
    userId: 'user-1',
    options: { force: true },
    now: new Date('2026-11-27T10:00:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-11-27'),
  });
  assert.equal(firstRun.status, 'evaluated');

  // 2. Erzwungene Wiederholung mit denselben abgeschlossenen Sessions -> 0 Updates, 0 neue Vorschlaege, keine Doppelzaehlung!
  const secondRun = await runAdaptiveEvaluation({
    adminClient: client,
    userId: 'user-1',
    options: { force: true },
    now: new Date('2026-11-27T10:05:00.000Z'),
    loadContextFn: async () => makeDummyContext('2026-11-27'),
  });
  assert.equal(secondRun.status, 'evaluated');
  assert.equal(secondRun.updatedSessionCount, 0, 'Abgeschlossene Einheiten duerfen beim 2. Lauf nicht erneut geaendert werden');
  assert.equal(secondRun.lateReconciledCount, 0);
  assert.equal(secondRun.adaptationStatus, 'none');
  assert.equal(db.training_plan_sessions.find((s) => s.id === 's3')!.actual_distance_km, 9.0);
});

test('Phase 10.2 Variante B End-to-End (running-coach-evaluate): Uebergibt raceBenchmarks korrekt an evaluateMarathonGoalReadiness', async () => {
  const db = makeStandardWeekDb('2026-12-01');
  db.training_plan_weeks.push({
    id: 'week-2',
    plan_id: 'plan-1',
    user_id: 'user-1',
    week_number: 2,
    start_date: '2026-12-01',
    end_date: '2026-12-07',
    phase: 'base',
    week_type: 'build',
    target_weekly_km: 38,
    target_run_days: 4,
    target_long_run_km: 16,
    focus_summary: 'Woche 2 Aufbau',
    is_detailed_generated: false,
  });

  const makeDays = async (input: { datesToPlan: string[] }) =>
    input.datesToPlan.map((d, idx) => ({
      sessionDate: d,
      weekday: 'Di' as const,
      title: idx % 2 === 0 ? 'Grundlagenlauf' : 'Ruhetag',
      workoutType: idx % 2 === 0 ? ('easy_run' as const) : ('rest' as const),
      workoutTypeLabel: idx % 2 === 0 ? 'Grundlagenlauf' : 'Ruhetag',
      intensity: idx % 2 === 0 ? ('low' as const) : ('rest' as const),
      targetDurationMin: idx % 2 === 0 ? 45 : 0,
      targetDistanceKm: idx % 2 === 0 ? 7.5 : 0,
      targetPaceRange: idx % 2 === 0 ? '6:00 min/km' : 'Kein Tempo-Ziel',
      targetHrHint: null,
      notes: null,
    }));

  // 1. Mit verifiziertem 10-km-Wettkampf im CoachInputContext -> B-Ziel wird abgeleitet
  const ctxWith10k: CoachInputContext = {
    ...makeDummyContext('2026-12-01'),
    profile: {
      ...makeDummyContext('2026-12-01').profile,
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: 13800, // 3:50:00
    },
    raceBenchmarks: {
      recent10kTimeSec: 2880, // 48:00
      recent10kDate: '2026-10-18',
      recentHalfMarathonTimeSec: null,
      recentHalfMarathonDate: null,
    },
  };

  const resWithRace = await runAdaptiveEvaluation({
    adminClient: createMockEvalClient(db),
    userId: 'user-1',
    now: new Date('2026-12-01T08:00:00.000Z'),
    loadContextFn: async () => ctxWith10k,
    generateWeekDetailFn: makeDays,
  });

  assert.equal(resWithRace.generatedNewWeekDetails, true);
  assert.equal(resWithRace.goalAssessment?.aGoal?.targetTimeFormatted, '3:50:00');
  assert.ok(resWithRace.goalAssessment?.bGoal.estimatedTimeRangeDe !== null);
  assert.match(resWithRace.goalAssessment!.bGoal.basisDe, /0:48:00/);

  // 2. Ohne Wettkampfdaten trotz hohem Umfang (48 km/Wo., 26 km LR) -> "Noch nicht zuverlässig bestimmbar"
  const dbNoRace = makeStandardWeekDb('2026-12-01');
  dbNoRace.training_plan_weeks.push({
    id: 'week-2',
    plan_id: 'plan-1',
    user_id: 'user-1',
    week_number: 2,
    start_date: '2026-12-01',
    end_date: '2026-12-07',
    phase: 'build',
    week_type: 'build',
    target_weekly_km: 48,
    target_run_days: 4,
    target_long_run_km: 24,
    focus_summary: 'Woche 2 hoher Umfang',
    is_detailed_generated: false,
  });

  const ctxHighVolNoRace: CoachInputContext = {
    ...makeDummyContext('2026-12-01'),
    profile: {
      ...makeDummyContext('2026-12-01').profile,
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: 13800,
    },
    runningStats: {
      ...makeDummyContext('2026-12-01').runningStats,
      avgWeeklyRunKm4Weeks: 48.0,
      longestRunKmLast8Weeks: 26.0,
      runsLast28Days: 18,
    },
    raceBenchmarks: {
      recent10kTimeSec: null,
      recent10kDate: null,
      recentHalfMarathonTimeSec: null,
      recentHalfMarathonDate: null,
    },
  };

  const resNoRace = await runAdaptiveEvaluation({
    adminClient: createMockEvalClient(dbNoRace),
    userId: 'user-1',
    now: new Date('2026-12-01T08:00:00.000Z'),
    loadContextFn: async () => ctxHighVolNoRace,
    generateWeekDetailFn: makeDays,
  });

  assert.equal(resNoRace.generatedNewWeekDetails, true);
  assert.equal(resNoRace.goalAssessment?.bGoal.labelDe, 'Noch nicht zuverlässig bestimmbar');
  assert.equal(resNoRace.goalAssessment?.bGoal.estimatedTimeRangeDe, null);
});

test('Phase 10.6 W02-W20 Summen-Sync & eigenstaendige Marathon-Wettkampfeinheit in Woche 20 (42,195 km ohne Long-Run-Bremse)', async () => {
  // 1. Woche 20 (Wettkampfwoche): Marathon am 2027-04-18 behaelt 42,195 km & Wettkampfpace (5:22-5:32 / 230 Min.),
  //    Shakeouts werden begrenzt und training_plan_weeks exakt mit den erzeugten Sessions synchronisiert!
  const dbRace: MockEvalDb = {
    training_plans: [
      {
        id: 'plan-vcm-20',
        user_id: 'user-1',
        status: 'active',
        plan_scope: 'marathon_block',
        start_date: '2026-11-30',
        end_date: '2027-04-18',
        total_weeks: 20,
        goal_type: 'marathon',
        goal_target_date: '2027-04-18',
        goal_target_time_sec: 13800, // 3:50:00 -> 5:27 min/km
        runs_per_week: 4,
        last_evaluated_at: null,
        last_evaluated_strava_sync_at: null,
        last_evaluated_health_date: null,
      },
    ],
    training_plan_weeks: [
      {
        id: 'week-20',
        plan_id: 'plan-vcm-20',
        user_id: 'user-1',
        week_number: 20,
        start_date: '2027-04-12',
        end_date: '2027-04-18',
        phase: 'race',
        week_type: 'race',
        target_weekly_km: 52.2,
        target_run_days: 3,
        target_long_run_km: 42.2,
        focus_summary: 'Wettkampfwoche: 10,0 km Vorb. + 42,195 km Vienna City Marathon 2027.',
        is_detailed_generated: false,
      },
    ],
    training_plan_sessions: [],
    training_plan_adaptations: [],
    strava_connection_status: [{ user_id: 'user-1', is_connected: true, last_sync_at: '2027-04-12T06:00:00Z', last_sync_status: 'success' }],
    strava_activities: [],
    daily_health_metrics: [],
    running_coach_recommendations: [],
  };

  const ctxVcm = makeDummyContext('2027-04-12');
  ctxVcm.profile.goalTargetDate = '2027-04-18';
  ctxVcm.profile.goalTargetTimeSec = 13800; // 3:50:00
  ctxVcm.runningStats.avgRunPaceSecPerKm = 323;

  const resRace = await runAdaptiveEvaluation({
    adminClient: createMockEvalClient(dbRace),
    userId: 'user-1',
    now: new Date('2027-04-12T08:00:00.000Z'),
    loadContextFn: async () => ctxVcm,
    generateWeekDetailFn: async (input) =>
      input.datesToPlan.map((d) => {
        if (d === '2027-04-13') {
          return {
            sessionDate: d,
            weekday: 'Di',
            title: 'Lockerer Shakeout 1',
            workoutType: 'easy_run',
            workoutTypeLabel: 'Grundlagenlauf',
            intensity: 'low',
            targetDurationMin: 37,
            targetDistanceKm: 6.0,
            targetPaceRange: '5:55–6:25 min/km',
            targetHrHint: null,
            notes: 'Vorbereitungslauf',
          };
        }
        if (d === '2027-04-15') {
          return {
            sessionDate: d,
            weekday: 'Do',
            title: 'Kurzer Shakeout 2',
            workoutType: 'recovery_run',
            workoutTypeLabel: 'Erholungslauf',
            intensity: 'low',
            targetDurationMin: 26,
            targetDistanceKm: 4.0,
            targetPaceRange: '6:10–6:40 min/km',
            targetHrHint: null,
            notes: 'Beine lockern',
          };
        }
        if (d === '2027-04-18') {
          return {
            sessionDate: d,
            weekday: 'So',
            title: 'Vienna City Marathon 2027',
            workoutType: 'long_run',
            workoutTypeLabel: 'Marathon-Wettkampf',
            intensity: 'high',
            targetDurationMin: 260, // bewusst zu langsam (aerobe Long-Run-Pace) -> muss auf Wettkampfpace korrigiert werden!
            targetDistanceKm: 42.2,
            targetPaceRange: '6:00–6:30 min/km',
            targetHrHint: null,
            notes: 'Wettkampftag',
          };
        }
        return {
          sessionDate: d,
          weekday: 'Mo',
          title: 'Ruhetag',
          workoutType: 'rest',
          workoutTypeLabel: 'Ruhetag',
          intensity: 'rest',
          targetDurationMin: 0,
          targetDistanceKm: 0,
          targetPaceRange: 'Kein Tempo-Ziel',
          targetHrHint: null,
          notes: null,
        };
      }),
  });

  assert.equal(resRace.generatedNewWeekDetails, true);
  const marathonSession = dbRace.training_plan_sessions.find((s) => s.session_date === '2027-04-18');
  assert.ok(marathonSession, 'Marathon-Einheit am 18.04.2027 fehlt');
  assert.equal(marathonSession!.workout_type, 'long_run'); // DB-CHECK-kompatibel
  assert.equal(marathonSession!.workout_type_label, 'Marathon-Wettkampf (42,195 km)');
  assert.equal(marathonSession!.target_distance_km, 42.2);
  assert.equal(marathonSession!.target_pace_range, '5:22–5:32 min/km (vorläufige A-Ziel-Orientierung)');
  assert.equal(marathonSession!.target_duration_min, 230); // rechnerische A-Ziel-Schaetzung (3:50:00 ueber 42,195 km)
  assert.match(marathonSession!.notes ?? '', /rechnerische Schätzungen auf Basis des A-Ziels/i);
  assert.match(marathonSession!.target_hr_hint ?? '', /10-km-Test.*W10.*HM-Test.*W14/i);

  // training_plan_weeks exakt mit tatsaechlichen Sessions synchronisiert
  const syncedWeek = dbRace.training_plan_weeks[0];
  const sessionSum =
    Math.round(
      dbRace.training_plan_sessions.reduce((s, r) => s + Number(r.target_distance_km || 0), 0) * 10
    ) / 10;
  assert.equal(syncedWeek.target_weekly_km, sessionSum);
  assert.equal(syncedWeek.target_run_days, 3);
  assert.equal(syncedWeek.target_long_run_km, 42.2);
});

test('Phase 10.3 End-to-End (running-coach-evaluate): Subjektive Schmerzen/Beschwerden ueberstimmen perfekte Amazfit-Werte & loesen Erholungsvorschlag aus', async () => {
  const dbPain = makeStandardWeekDb();
  // Perfekte Amazfit-Werte (normaler Ruhepuls 43, 8 Std. Schlaf, Stress 32)
  dbPain.daily_health_metrics = Array.from({ length: 8 }, (_, idx) => ({
    user_id: 'user-1',
    metric_date: `2026-11-${String(27 - idx).padStart(2, '0')}`,
    resting_hr_bpm: 43,
    sleep_total_minutes: 485,
    sleep_score: 88,
    stress_avg: 32,
    spo2_avg_pct: 98,
    spo2_sample_count: 10,
    training_load: 420,
    hrv_rmssd_ms: null,
  }));
  // Alle bisherigen Tage erledigt, offener Long Run morgen – aber Nutzer meldet Knieschmerzen!
  dbPain.training_plan_sessions.find((s) => s.id === 's3')!.status = 'completed';
  dbPain.training_plan_sessions.find((s) => s.id === 's3')!.completion_source = 'manual';
  dbPain.running_coach_profiles = [
    { user_id: 'user-1', notes: 'Starke Schmerzen im linken Knie seit gestern Abend' },
  ];

  const ctxPain = makeDummyContext('2026-11-27');
  ctxPain.profile.notes = 'Starke Schmerzen im linken Knie seit gestern Abend';

  let geminiCalled = false;
  const resPain = await runAdaptiveEvaluation({
    adminClient: createMockEvalClient(dbPain),
    userId: 'user-1',
    now: new Date('2026-11-27T10:00:00.000Z'),
    loadContextFn: async () => ctxPain,
    generateAdaptationFn: async () => {
      geminiCalled = true;
      return {
        overallReasoning: 'Regeneration hat wegen der gemeldeten Knieschmerzen Vorrang vor dem geplanten Lauf.',
        changes: [
          {
            sessionId: 's4',
            sessionDate: '2026-11-27',
            changeSummary: 'Lauf wegen Knieschmerzen in Ruhetag umwandeln',
            reason: 'Subjektive Schmerzen haben Vorrang vor guten Wearable-Werten.',
            after: {
              title: 'Ruhetag (Schonung Knie)',
              workoutType: 'rest',
              workoutTypeLabel: 'Ruhetag',
              intensity: 'rest',
              targetDurationMin: 0,
              targetDistanceKm: 0,
              targetPaceRange: 'Kein Tempo-Ziel',
              targetHrHint: null,
              notes: 'Vollstaendige Pause bis zur Schmerzfreiheit.',
            },
          },
        ],
      };
    },
  });

  assert.equal(geminiCalled, true);
  assert.equal(resPain.triggerType, 'recovery_signal');
  assert.equal(resPain.fatigueAnalysis?.overallSeverity, 'strong');
  assert.equal(resPain.adaptationStatus, 'created');
  // Bestehender Plan bleibt unveraendert bis zur ausdruecklichen Bestaetigung!
  const s4 = dbPain.training_plan_sessions.find((s) => s.id === 's4')!;
  assert.equal(s4.workout_type, 'intervals');
  assert.equal(s4.status, 'open');
});

// ============================================================================
// ASYNC TEST-RUNNER
// ============================================================================

async function runAll() {
  let passed = 0;
  let failed = 0;

  for (const tc of tests) {
    try {
      await tc.run();
      passed++;
      console.log(`PASS  ${tc.name}`);
    } catch (err) {
      failed++;
      console.error(`FAIL  ${tc.name}`);
      console.error('     ', err instanceof Error ? err.message : String(err));
    }
  }

  console.log(`\nErgebnis: ${passed}/${tests.length} Tests bestanden (${failed} fehlgeschlagen).`);
  if (failed > 0) {
    process.exit(1);
  }
}

void runAll();
