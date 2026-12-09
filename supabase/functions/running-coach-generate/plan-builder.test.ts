/**
 * Unit-Tests fuer Phase 9.2-B: Plan- und Marathonblock-Generierung & sichere Speicherung.
 *
 * Prueft:
 * - Request-Parameter-Validierung (`planScope`, `totalWeeks`)
 * - 12-/16-/20-Wochen-Marathonblock-Erstellung ohne pauschale Sub-4h-Annahme
 * - Explizite Zielzeit aus dem Profil wird exakt uebernommen
 * - Woche 1 enthaelt niemals vergangene Tage und alle Sessions liegen im Wochenzeitraum
 * - `strength` wird sauber als Nicht-Lauf behandelt (0 km, Kein Tempo-Ziel, nicht als Lauftag)
 * - Staged-Activation-Speicherung:
 *   * Alter aktiver Plan wird archiviert, offene `pending`-Vorschlaege erhalten `expired` + `resolved_at`
 *   * `running_coach_recommendations` bleibt voll kompatibel
 *   * Bei Fehler in `training_plan_sessions` wird der halbfertige Plan per Rollback geloescht;
 *     alter aktiver Plan, alte Vorschlaege und bestehende Empfehlungen bleiben 100 % unberuehrt!
 *   * Bei Fehler in der Aktivierung wird der alte aktive Plan sauber wiederhergestellt.
 */

import assert from 'node:assert/strict';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  buildDeterministicPreviewWeekSessions,
  buildPeriodizationBlueprint,
  evaluateWeek1HistoryEntryCap,
} from '../_shared/coach-rules.ts';
import { normalizeStravaActivity } from '../_shared/strava.ts';
import { loadCoachInputContext, type CoachInputContext } from './context.ts';
import {
  GEMINI_MODEL,
  validateAndNormalizeCoachOutput,
  type GeneratedCoachResult,
} from './gemini.ts';
import {
  buildCoachGoalAssessment,
  generateValidatedCoachPlanWithBoundedRetry,
  parseGenerateRequestBody,
  persistAdaptivePlanSafely,
  PlanQualityValidationError,
  prepareAdaptivePlanPayload,
} from './plan-builder.ts';

interface TestCase {
  name: string;
  run: () => void | Promise<void>;
}

const tests: TestCase[] = [];
function test(name: string, run: () => void | Promise<void>) {
  tests.push({ name, run });
}

function makeCoachContext(overrides?: Partial<CoachInputContext['profile']>): CoachInputContext {
  const today = '2026-11-27';
  const upcoming7Days = [
    { dayOffset: 0, date: '2026-11-27', weekday: 'Fr' },
    { dayOffset: 1, date: '2026-11-28', weekday: 'Sa' },
    { dayOffset: 2, date: '2026-11-29', weekday: 'So' },
    { dayOffset: 3, date: '2026-11-30', weekday: 'Mo' },
    { dayOffset: 4, date: '2026-12-01', weekday: 'Di' },
    { dayOffset: 5, date: '2026-12-02', weekday: 'Mi' },
    { dayOffset: 6, date: '2026-12-03', weekday: 'Do' },
  ];

  return {
    todayDateVienna: today,
    upcoming7Days,
    profile: {
      hasCustomProfile: true,
      goalType: overrides?.goalType ?? 'marathon',
      goalTargetDate: overrides?.goalTargetDate ?? null,
      goalTargetTimeSec: overrides?.goalTargetTimeSec ?? null,
      runsPerWeek: overrides?.runsPerWeek ?? 4,
      experienceLevel: overrides?.experienceLevel ?? 'intermediate',
      notes: overrides?.notes ?? '2x Gym pro Woche',
    },
    runningStats: {
      runsLast7Days: 4,
      runKmLast7Days: 34,
      runsLast28Days: 15,
      runKmLast28Days: 132,
      avgWeeklyRunKm4Weeks: 33,
      longestRunKmLast8Weeks: 17,
      avgRunPaceSecPerKm: 362,
      avgRunPaceFormatted: '6:02 min/km',
      avgRunHrBpm: 148,
      daysSinceLastRun: 1,
      strengthSessionsLast7Days: 2,
      strengthSessionsLast28Days: 7,
      totalActivitiesAnalyzed: 22,
      weeklyBreakdown: [],
    },
    recentActivities: [],
    healthStats: {
      trackedDaysLast14Days: 10,
      latestDate: today,
      latestRestingHrBpm: 51,
      avgRestingHrBpm7d: 51,
      latestSleepMinutes: 455,
      avgSleepMinutes7d: 450,
      latestSleepScore: 82,
      latestStressAvg: 31,
      avgStress7d: 32,
      latestSpo2AvgPct: 97,
      latestSteps: 9400,
      latestVo2Max: 49,
      latestTrainingLoad: 95,
      latestFullRecoveryTimeRaw: null,
      hasHrvData: false,
      latestHrvRmssdMs: null,
    },
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
  };
}

function makeGeneratedCoachResult(ctx: CoachInputContext): GeneratedCoachResult {
  return validateAndNormalizeCoachOutput(
    {
      daily: {
        title: 'Lockerer Grundlagenlauf',
        summary: 'Aerobe Basis aufbauen.',
        workoutType: 'easy_run',
        workoutTypeLabel: 'Grundlagenlauf',
        intensity: 'low',
        targetDurationMin: 45,
        targetDistanceKm: 7.5,
        targetPaceRange: '6:00-6:20 min/km',
        targetHrHint: 'Locker im Gespraechstempo',
        reasoning: ['Basiert auf deinem 4-Wochen-Umfang von 33 km.'],
        dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
      },
      weeklyPlan: {
        title: 'Woche 1 – Grundlagenaufbau',
        summary: 'Ausgewogener Einstieg mit Krafttraining und langem Lauf.',
        plannedWeeklyKm: 33,
        plannedRunDays: 4,
        dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
        days: [
          {
            dayOffset: 0,
            date: '2026-11-27',
            weekday: 'Fr',
            title: 'Lockerer Grundlagenlauf',
            workoutType: 'easy_run',
            workoutTypeLabel: 'Grundlagenlauf',
            intensity: 'low',
            targetDurationMin: 45,
            targetDistanceKm: 7.5,
            targetPaceRange: '6:00-6:20 min/km',
            notes: 'Ruhig starten.',
          },
          {
            dayOffset: 1,
            date: '2026-11-28',
            weekday: 'Sa',
            title: 'Krafttraining & Core',
            workoutType: 'strength',
            workoutTypeLabel: 'Krafttraining',
            intensity: 'moderate',
            targetDurationMin: 45,
            targetDistanceKm: 5, // Muss durch Validierung zwingend auf 0 gesetzt werden!
            targetPaceRange: '5:30 min/km', // Muss auf 'Kein Tempo-Ziel' gesetzt werden!
            notes: 'Stabilitaet fuer Marathon.',
          },
          {
            dayOffset: 2,
            date: '2026-11-29',
            weekday: 'So',
            title: 'Langer Dauerlauf',
            workoutType: 'long_run',
            workoutTypeLabel: 'Langer Lauf',
            intensity: 'moderate',
            targetDurationMin: 95,
            targetDistanceKm: 15,
            targetPaceRange: '6:10-6:30 min/km',
            notes: 'Gleichmaessig laufen.',
          },
          {
            dayOffset: 3,
            date: '2026-11-30',
            weekday: 'Mo',
            title: 'Ruhetag',
            workoutType: 'rest',
            workoutTypeLabel: 'Ruhetag',
            intensity: 'rest',
            targetDurationMin: 0,
            targetDistanceKm: 0,
            targetPaceRange: 'Kein Tempo-Ziel',
            notes: 'Erholung.',
          },
          {
            dayOffset: 4,
            date: '2026-12-01',
            weekday: 'Di',
            title: 'Lockerer Lauf mit Steigerungen',
            workoutType: 'easy_run',
            workoutTypeLabel: 'Grundlagenlauf',
            intensity: 'low',
            targetDurationMin: 40,
            targetDistanceKm: 6.5,
            targetPaceRange: '6:00-6:20 min/km',
            notes: '4 lockere Steigerungen am Ende.',
          },
          {
            dayOffset: 5,
            date: '2026-12-02',
            weekday: 'Mi',
            title: 'Ruhetag',
            workoutType: 'rest',
            workoutTypeLabel: 'Ruhetag',
            intensity: 'rest',
            targetDurationMin: 0,
            targetDistanceKm: 0,
            targetPaceRange: 'Kein Tempo-Ziel',
            notes: 'Regeneration.',
          },
          {
            dayOffset: 6,
            date: '2026-12-03',
            weekday: 'Do',
            title: 'Erholungslauf',
            workoutType: 'recovery_run',
            workoutTypeLabel: 'Erholungslauf',
            intensity: 'low',
            targetDurationMin: 30,
            targetDistanceKm: 4.5,
            targetPaceRange: 'Lockeres Gespraechstempo',
            notes: 'Ganz entspannt.',
          },
        ],
      },
    },
    ctx
  );
}

/**
 * In-Memory Mock-SupabaseClient zur realitaetsnahen Pruefung der DB-Beziehungen,
 * Staged-Activation, Rollbacks und Constraints.
 */
interface MockDbState {
  training_plans: Record<string, unknown>[];
  training_plan_weeks: Record<string, unknown>[];
  training_plan_sessions: Record<string, unknown>[];
  training_plan_adaptations: Record<string, unknown>[];
  running_coach_recommendations: Record<string, unknown>[];
}

function createMockAdminClient(
  initial: MockDbState,
  failOn?: {
    sessionsInsert?: boolean;
    activatePlan?: boolean;
  }
): SupabaseClient {
  let idCounter = 100;
  const nextId = (prefix: string) => `${prefix}-${++idCounter}`;

  const matchesFilters = (
    row: Record<string, unknown>,
    filters: { col: string; val: unknown }[]
  ) => filters.every((f) => row[f.col] === f.val);

  const from = (table: keyof MockDbState) => {
    const filters: { col: string; val: unknown }[] = [];
    let action: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
    let payload: unknown = null;
    let orderCol: string | null = null;

    const execute = async () => {
      const store = initial[table];

      if (action === 'insert') {
        if (table === 'training_plan_sessions' && failOn?.sessionsInsert) {
          return { data: null, error: { code: '23514', message: 'Simulierter Session-Insert-Fehler' } };
        }
        const rows = Array.isArray(payload) ? payload : [payload];
        const inserted: Record<string, unknown>[] = [];
        for (const r of rows as Record<string, unknown>[]) {
          // Pruefe DB-CHECK: completion_source bei status !== 'completed' muss null sein
          if (table === 'training_plan_sessions') {
            if (r.status === 'completed' && !r.completion_source) {
              return { data: null, error: { code: '23514', message: 'completion_source fehlt' } };
            }
            if (r.status !== 'completed' && r.completion_source !== null) {
              return { data: null, error: { code: '23514', message: 'completion_source muss null sein' } };
            }
          }
          // Pruefe partiellen Unique-Index: max 1 aktiver Plan pro User
          if (table === 'training_plans' && r.status === 'active') {
            if (store.some((p) => p.user_id === r.user_id && p.status === 'active')) {
              return { data: null, error: { code: '23505', message: 'Doppelter aktiver Plan' } };
            }
          }
          const copy = { id: nextId(table), ...r };
          store.push(copy);
          inserted.push(copy);
        }
        return { data: inserted, error: null };
      }

      if (action === 'upsert') {
        const rows = Array.isArray(payload) ? payload : [payload];
        const saved: Record<string, unknown>[] = [];
        for (const r of rows as Record<string, unknown>[]) {
          const idx = store.findIndex(
            (existing) =>
              existing.user_id === r.user_id &&
              existing.recommendation_date === r.recommendation_date &&
              existing.kind === r.kind
          );
          if (idx >= 0) {
            store[idx] = { ...store[idx], ...r };
            saved.push(store[idx]);
          } else {
            const copy = { id: nextId(table), ...r };
            store.push(copy);
            saved.push(copy);
          }
        }
        return { data: saved, error: null };
      }

      if (action === 'update') {
        const patch = payload as Record<string, unknown>;
        if (table === 'training_plans' && patch.status === 'active' && failOn?.activatePlan) {
          // Nur die Aktivierung des neuen Plans scheitern lassen, nicht den Rollback auf den alten Plan
          const isOldRollback = filters.some((f) => f.col === 'id' && f.val === 'old-plan-1');
          if (!isOldRollback) {
            return { data: null, error: { code: '23505', message: 'Simulierter Aktivierungsfehler' } };
          }
        }
        if (table === 'training_plan_adaptations') {
          if (patch.status !== 'pending' && !patch.resolved_at) {
            return { data: null, error: { code: '23514', message: 'resolved_at erforderlich' } };
          }
        }
        const updated: Record<string, unknown>[] = [];
        for (let i = 0; i < store.length; i++) {
          if (matchesFilters(store[i], filters)) {
            if (table === 'training_plans' && patch.status === 'active') {
              const conflict = store.some(
                (p, idx) => idx !== i && p.user_id === store[i].user_id && p.status === 'active'
              );
              if (conflict) {
                return { data: null, error: { code: '23505', message: 'Doppelter aktiver Plan' } };
              }
            }
            store[i] = { ...store[i], ...patch };
            updated.push(store[i]);
          }
        }
        return { data: updated, error: null };
      }

      if (action === 'delete') {
        const removedIds = new Set<unknown>();
        for (let i = store.length - 1; i >= 0; i--) {
          if (matchesFilters(store[i], filters)) {
            removedIds.add(store[i].id);
            store.splice(i, 1);
          }
        }
        // Simuliere ON DELETE CASCADE beim Loeschen eines training_plans
        if (table === 'training_plans' && removedIds.size > 0) {
          initial.training_plan_weeks = initial.training_plan_weeks.filter(
            (w) => !removedIds.has(w.plan_id)
          );
          initial.training_plan_sessions = initial.training_plan_sessions.filter(
            (s) => !removedIds.has(s.plan_id)
          );
          initial.training_plan_adaptations = initial.training_plan_adaptations.filter(
            (a) => !removedIds.has(a.plan_id)
          );
        }
        return { data: null, error: null };
      }

      let found = store.filter((row) => matchesFilters(row, filters));
      if (orderCol) {
        found = [...found].sort((a, b) =>
          String(a[orderCol!]).localeCompare(String(b[orderCol!]), undefined, { numeric: true })
        );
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
      upsert: (data: unknown) => {
        action = 'upsert';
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
        filters.push({ col, val });
        return builder;
      },
      order: (col: string) => {
        orderCol = col;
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

// ============================================================================
// TESTS
// ============================================================================

test('Request-Validierung: Akzeptiert leeren Body, weekly und marathon_block (12/16/20 Wochen)', () => {
  assert.deepEqual(parseGenerateRequestBody(''), { planScope: 'weekly' });
  assert.deepEqual(parseGenerateRequestBody('{}'), { planScope: 'weekly', totalWeeks: undefined });
  assert.deepEqual(parseGenerateRequestBody('{"planScope":"marathon_block","totalWeeks":16}'), {
    planScope: 'marathon_block',
    totalWeeks: 16,
  });
  assert.throws(() => parseGenerateRequestBody('{"planScope":"invalid"}'));
  assert.throws(() => parseGenerateRequestBody('{"planScope":"marathon_block","totalWeeks":4}'));
  assert.throws(() => parseGenerateRequestBody('{"planScope":"marathon_block","totalWeeks":25}'));
  assert.throws(() => parseGenerateRequestBody('{"planScope":"weekly","totalWeeks":12}'));
  assert.throws(() => parseGenerateRequestBody('kein json'));
});

test('Gemini-Validierung: Krafttraining (strength) erhaelt 0 km, Kein Tempo-Ziel und zaehlt nicht als Lauftag', () => {
  const ctx = makeCoachContext();
  const generated = makeGeneratedCoachResult(ctx);

  const strengthDay = generated.weeklyPlan.days.find((d) => d.workoutType === 'strength')!;
  assert.equal(strengthDay.targetDistanceKm, 0);
  assert.equal(strengthDay.targetPaceRange, 'Kein Tempo-Ziel');
  assert.equal(generated.weeklyPlan.plannedRunDays, 4); // 4 Laeufe, 1 Kraft, 2 Ruhetage
  assert.equal(GEMINI_MODEL, 'gemini-3.5-flash-lite');
});

test('Marathonblock (16 Wochen ohne Zielzeit): Speichert NULL-Zielzeit, alle Wochen & nur Woche-1-Sessions', () => {
  const ctx = makeCoachContext({ goalTargetDate: null, goalTargetTimeSec: null });
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: ctx.todayDateVienna,
    planScope: 'marathon_block',
    profile: ctx.profile,
    history: {
      avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
      runKmLast7Days: ctx.runningStats.runKmLast7Days,
      longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
      runsLast28Days: ctx.runningStats.runsLast28Days,
      avgRunPaceSecPerKm: ctx.runningStats.avgRunPaceSecPerKm,
    },
    requestedWeeks: 16,
  });
  const generated = makeGeneratedCoachResult(ctx);

  const prepared = prepareAdaptivePlanPayload({
    userId: 'user-1',
    ctx,
    blueprint,
    generated,
  });

  assert.equal(prepared.planRow.plan_scope, 'marathon_block');
  assert.equal(prepared.planRow.total_weeks, 16);
  assert.equal(prepared.planRow.goal_target_time_sec, null); // Keine Sub-4h-Annahme!
  assert.equal(prepared.planRow.status, 'archived'); // Zunaechst gestaged!

  assert.equal(prepared.weekRowsWithoutPlanId.length, 16);
  assert.equal(prepared.weekRowsWithoutPlanId[0].is_detailed_generated, true);
  assert.ok(prepared.weekRowsWithoutPlanId.slice(1).every((w) => w.is_detailed_generated === false));

  // Alle 7 Woche-1-Sessions liegen >= heute und innerhalb Woche 1
  const w1 = prepared.weekRowsWithoutPlanId[0];
  assert.equal(prepared.week1SessionsWithoutIds.length, 7);
  for (const s of prepared.week1SessionsWithoutIds) {
    assert.ok(s.session_date >= ctx.todayDateVienna);
    assert.ok(s.session_date >= w1.start_date && s.session_date <= w1.end_date);
    assert.equal(s.completion_source, null);
  }
});

test('Marathonblock mit Zieldatum (kurze Startwoche < 7 Tage): Nur Tage innerhalb Woche 1 werden angelegt', () => {
  // 2026-11-27 bis 2027-02-28 = 94 Tage inkl. -> 14 Wochen, Woche 1 hat exakt 3 Tage (27., 28., 29.11.)
  const ctx = makeCoachContext({
    goalTargetDate: '2027-02-28',
    goalTargetTimeSec: 14100, // Explizit gesetzt: 3:55:00
  });
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: ctx.todayDateVienna,
    planScope: 'marathon_block',
    profile: ctx.profile,
    history: {
      avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
      runKmLast7Days: ctx.runningStats.runKmLast7Days,
      longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
      runsLast28Days: ctx.runningStats.runsLast28Days,
      avgRunPaceSecPerKm: ctx.runningStats.avgRunPaceSecPerKm,
    },
  });
  const generated = makeGeneratedCoachResult(ctx);
  const prepared = prepareAdaptivePlanPayload({ userId: 'user-1', ctx, blueprint, generated });

  const w1 = prepared.weekRowsWithoutPlanId[0];
  assert.equal(prepared.planRow.goal_target_time_sec, 14100);
  assert.equal(w1.start_date, '2026-11-27');
  assert.equal(w1.end_date, '2026-11-29');
  assert.equal(prepared.week1SessionsWithoutIds.length, 3);
  for (const s of prepared.week1SessionsWithoutIds) {
    assert.ok(s.session_date >= w1.start_date && s.session_date <= w1.end_date);
  }
});

test('Speicherung (Happy Path): Archiviert alten Plan, schliesst pending-Vorschlag mit resolved_at & aktiviert neuen Plan', async () => {
  const ctx = makeCoachContext();
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: ctx.todayDateVienna,
    planScope: 'marathon_block',
    profile: ctx.profile,
    history: {
      avgWeeklyRunKm4Weeks: 33,
      runKmLast7Days: 34,
      longestRunKmLast8Weeks: 17,
      runsLast28Days: 15,
      avgRunPaceSecPerKm: 362,
    },
    requestedWeeks: 12,
  });
  const generated = makeGeneratedCoachResult(ctx);
  const prepared = prepareAdaptivePlanPayload({ userId: 'user-1', ctx, blueprint, generated });

  const dbState: MockDbState = {
    training_plans: [{ id: 'old-plan-1', user_id: 'user-1', status: 'active' }],
    training_plan_weeks: [],
    training_plan_sessions: [],
    training_plan_adaptations: [
      { id: 'old-adapt-1', plan_id: 'old-plan-1', user_id: 'user-1', status: 'pending', resolved_at: null },
    ],
    running_coach_recommendations: [],
  };

  const mockClient = createMockAdminClient(dbState);
  const res = await persistAdaptivePlanSafely({
    adminClient: mockClient,
    userId: 'user-1',
    prepared,
    recommendationDate: ctx.todayDateVienna,
    modelName: GEMINI_MODEL,
    generated,
    dataContextSummary: { generatedForDate: ctx.todayDateVienna },
  });

  // Alter Plan archiviert, neuer Plan aktiv (insgesamt exakt 1 aktiver Plan!)
  const activePlans = dbState.training_plans.filter((p) => p.status === 'active');
  assert.equal(activePlans.length, 1);
  assert.equal(activePlans[0].id, res.plan.id);
  assert.equal(dbState.training_plans.find((p) => p.id === 'old-plan-1')?.status, 'archived');

  // Alter pending-Vorschlag wurde mit resolved_at auf 'expired' gesetzt
  const oldAdapt = dbState.training_plan_adaptations[0];
  assert.equal(oldAdapt.status, 'expired');
  assert.ok(typeof oldAdapt.resolved_at === 'string' && oldAdapt.resolved_at.length > 10);

  // 12 Wochen + 7 Woche-1-Sessions + 2 kompatible Empfehlungen (daily + weekly_plan) gespeichert
  assert.equal(dbState.training_plan_weeks.length, 12);
  assert.equal(dbState.training_plan_sessions.length, 7);
  assert.equal(dbState.running_coach_recommendations.length, 2);
  assert.equal(res.plan.source_recommendation_id, res.weeklyRecommendation?.id);
});

test('Rollback bei Session-Insert-Fehler: Alter aktiver Plan, Vorschlaege & Empfehlungen bleiben 100 % unberuehrt', async () => {
  const ctx = makeCoachContext();
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: ctx.todayDateVienna,
    planScope: 'marathon_block',
    profile: ctx.profile,
    history: {
      avgWeeklyRunKm4Weeks: 33,
      runKmLast7Days: 34,
      longestRunKmLast8Weeks: 17,
      runsLast28Days: 15,
      avgRunPaceSecPerKm: 362,
    },
    requestedWeeks: 12,
  });
  const generated = makeGeneratedCoachResult(ctx);
  const prepared = prepareAdaptivePlanPayload({ userId: 'user-1', ctx, blueprint, generated });

  const dbState: MockDbState = {
    training_plans: [{ id: 'old-plan-1', user_id: 'user-1', status: 'active' }],
    training_plan_weeks: [{ id: 'old-w-1', plan_id: 'old-plan-1', user_id: 'user-1', week_number: 1 }],
    training_plan_sessions: [],
    training_plan_adaptations: [
      { id: 'old-adapt-1', plan_id: 'old-plan-1', user_id: 'user-1', status: 'pending', resolved_at: null },
    ],
    running_coach_recommendations: [
      { id: 'old-rec-1', user_id: 'user-1', recommendation_date: '2026-11-26', kind: 'daily', title: 'Bisherige Empfehlung' },
    ],
  };

  const mockClient = createMockAdminClient(dbState, { sessionsInsert: true });

  await assert.rejects(() =>
    persistAdaptivePlanSafely({
      adminClient: mockClient,
      userId: 'user-1',
      prepared,
      recommendationDate: ctx.todayDateVienna,
      modelName: GEMINI_MODEL,
      generated,
      dataContextSummary: {},
    })
  );

  // Keine halbfertigen Plaene oder Wochen uebrig!
  assert.equal(dbState.training_plans.length, 1);
  assert.equal(dbState.training_plans[0].id, 'old-plan-1');
  assert.equal(dbState.training_plans[0].status, 'active');
  assert.equal(dbState.training_plan_weeks.length, 1);
  assert.equal(dbState.training_plan_adaptations[0].status, 'pending');
  assert.equal(dbState.running_coach_recommendations.length, 1);
  assert.equal(dbState.running_coach_recommendations[0].title, 'Bisherige Empfehlung');
});

test('Rollback bei Aktivierungsfehler: Alter Plan wird wieder auf active zurueckgesetzt', async () => {
  const ctx = makeCoachContext();
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: ctx.todayDateVienna,
    planScope: 'weekly',
    profile: ctx.profile,
    history: {
      avgWeeklyRunKm4Weeks: 33,
      runKmLast7Days: 34,
      longestRunKmLast8Weeks: 17,
      runsLast28Days: 15,
      avgRunPaceSecPerKm: 362,
    },
  });
  const generated = makeGeneratedCoachResult(ctx);
  const prepared = prepareAdaptivePlanPayload({ userId: 'user-1', ctx, blueprint, generated });

  const dbState: MockDbState = {
    training_plans: [{ id: 'old-plan-1', user_id: 'user-1', status: 'active' }],
    training_plan_weeks: [],
    training_plan_sessions: [],
    training_plan_adaptations: [],
    running_coach_recommendations: [],
  };

  const mockClient = createMockAdminClient(dbState, { activatePlan: true });

  await assert.rejects(() =>
    persistAdaptivePlanSafely({
      adminClient: mockClient,
      userId: 'user-1',
      prepared,
      recommendationDate: ctx.todayDateVienna,
      modelName: GEMINI_MODEL,
      generated,
      dataContextSummary: {},
    })
  );

  // Neuer Plan wieder geloescht, alter Plan wieder aktiv!
  assert.equal(dbState.training_plans.length, 1);
  assert.equal(dbState.training_plans[0].id, 'old-plan-1');
  assert.equal(dbState.training_plans[0].status, 'active');
  assert.equal(dbState.training_plan_weeks.length, 0);
  assert.equal(dbState.training_plan_sessions.length, 0);
});

test('Phase 10 Gemini-Normalisierung: Bereinigt 5 km/35 Min. Widerspruch & synchronisiert daily mit Tag 0', () => {
  const ctx = makeCoachContext();
  ctx.runningStats.avgRunPaceSecPerKm = 323; // 5:23 min/km
  const normalized = validateAndNormalizeCoachOutput(
    {
      daily: {
        title: 'Lockerer Lauf',
        summary: 'Ruhiger Dauerlauf.',
        workoutType: 'easy_run',
        workoutTypeLabel: 'Grundlagenlauf',
        intensity: 'low',
        targetDurationMin: 35, // Widerspruch zu 5 km @ 5:20-5:50!
        targetDistanceKm: 5.0,
        targetPaceRange: '5:20-5:50 min/km',
        targetHrHint: 'Locker',
        reasoning: ['Gute Basis.'],
        dataLimitationsNote: 'HRV nicht verfuegbar.',
      },
      weeklyPlan: {
        title: 'Woche 1',
        summary: '4 echte Laeufe.',
        plannedWeeklyKm: 25,
        plannedRunDays: 4,
        dataLimitationsNote: 'HRV nicht verfuegbar.',
        days: [
          { dayOffset: 0, date: '2026-11-27', weekday: 'Fr', title: 'Lockerer Lauf', workoutType: 'easy_run', workoutTypeLabel: 'Grundlagenlauf', intensity: 'low', targetDurationMin: 35, targetDistanceKm: 5.0, targetPaceRange: '5:20-5:50 min/km', notes: '' },
          { dayOffset: 1, date: '2026-11-28', weekday: 'Sa', title: 'Kraft', workoutType: 'strength', workoutTypeLabel: 'Krafttraining', intensity: 'moderate', targetDurationMin: 45, targetDistanceKm: 2.0, targetPaceRange: '5:30 min/km', notes: '' },
          { dayOffset: 2, date: '2026-11-29', weekday: 'So', title: 'Langer Lauf', workoutType: 'long_run', workoutTypeLabel: 'Langer Lauf', intensity: 'moderate', targetDurationMin: 50, targetDistanceKm: 8.0, targetPaceRange: '5:30-6:00 min/km', notes: '' },
          { dayOffset: 3, date: '2026-11-30', weekday: 'Mo', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
          { dayOffset: 4, date: '2026-12-01', weekday: 'Di', title: 'Tempo', workoutType: 'tempo', workoutTypeLabel: 'Tempolauf', intensity: 'high', targetDurationMin: 26, targetDistanceKm: 5.0, targetPaceRange: '5:05-5:20 min/km', notes: '' },
          { dayOffset: 5, date: '2026-12-02', weekday: 'Mi', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
          { dayOffset: 6, date: '2026-12-03', weekday: 'Do', title: 'Erholungslauf', workoutType: 'recovery_run', workoutTypeLabel: 'Erholungslauf', intensity: 'low', targetDurationMin: 10, targetDistanceKm: 0, targetPaceRange: '5:45-6:10 min/km', notes: '' },
        ],
      },
    },
    ctx
  );

  // Tag 0 & daily: zu schnelle Easy-Pace (5:20-5:50) wird auf 5:55–6:25 korrigiert -> 30..32 Min. & synchronisiert!
  assert.equal(normalized.weeklyPlan.days[0].targetPaceRange, '5:55–6:25 min/km');
  assert.ok(normalized.weeklyPlan.days[0].targetDurationMin >= 30 && normalized.weeklyPlan.days[0].targetDurationMin <= 32);
  assert.equal(normalized.daily.targetDurationMin, normalized.weeklyPlan.days[0].targetDurationMin);
  // Long Run (8 km): zu schnelle Pace (5:30-6:00) wird auf 6:00–6:30 korrigiert -> 48..52 Min.
  assert.equal(normalized.weeklyPlan.days[2].targetPaceRange, '6:00–6:30 min/km');
  assert.ok(normalized.weeklyPlan.days[2].targetDurationMin >= 48 && normalized.weeklyPlan.days[2].targetDurationMin <= 52);
  // 0-km-Erholungslauf wurde auf konkrete Mindestdistanz korrigiert
  assert.ok(normalized.weeklyPlan.days[6].targetDistanceKm >= 4.0);
  // Krafttraining hat strikt 0 km & zaehlt nicht als Lauf -> exakt 4 echte Laeufe
  assert.equal(normalized.weeklyPlan.days[1].targetDistanceKm, 0);
  assert.equal(normalized.weeklyPlan.plannedRunDays, 4);
});

test('Phase 10 Begrenzter Korrektur-Retry: Korrigiert ungueltigen 1. Versuch & bricht nach max. 1 Retry sauber ab', async () => {
  const ctx = makeCoachContext({ runsPerWeek: 4 });
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: ctx.todayDateVienna,
    planScope: 'marathon_block',
    profile: ctx.profile,
    history: {
      avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
      runKmLast7Days: ctx.runningStats.runKmLast7Days,
      longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
      runsLast28Days: ctx.runningStats.runsLast28Days,
      avgRunPaceSecPerKm: ctx.runningStats.avgRunPaceSecPerKm,
    },
    requestedWeeks: 16,
  });

  const validDraft = validateAndNormalizeCoachOutput(makeGeneratedCoachResult(ctx), ctx, blueprint);
  // Ungueltiger Entwurf: nur 3 Laeufe statt 4 + erfundene HRV
  const invalidDraft: GeneratedCoachResult = {
    ...validDraft,
    daily: {
      ...validDraft.daily,
      summary: 'Deine HRV von 72 ms ist top.',
    },
    weeklyPlan: {
      ...validDraft.weeklyPlan,
      plannedRunDays: 3,
      days: validDraft.weeklyPlan.days.map((d, idx) =>
        idx === 6
          ? { ...d, workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel' }
          : d
      ),
    },
  };
  invalidDraft.weeklyPlan.plannedWeeklyKm =
    Math.round(invalidDraft.weeklyPlan.days.reduce((s, d) => s + d.targetDistanceKm, 0) * 10) / 10;

  // Fall 1: Versuch 1 ungueltig -> Versuch 2 bekommt Feedback & liefert gueltigen Plan
  let callCount = 0;
  let receivedFeedback: string[] | undefined;
  const recovered = await generateValidatedCoachPlanWithBoundedRetry({
    ctx,
    blueprint,
    generateFn: async (_c, _b, feedback) => {
      callCount++;
      if (callCount === 1) return invalidDraft;
      receivedFeedback = feedback;
      return validDraft;
    },
  });
  assert.equal(callCount, 2);
  assert.equal(recovered.attempts, 2);
  assert.ok(Array.isArray(receivedFeedback) && receivedFeedback.length >= 2);
  assert.equal(recovered.validation.isValid, true);

  // Fall 2: Beide Versuche ungueltig -> bricht nach exakt 2 Versuchen (1 Retry) ab, kein Endlos-Loop!
  let failCalls = 0;
  await assert.rejects(
    () =>
      generateValidatedCoachPlanWithBoundedRetry({
        ctx,
        blueprint,
        generateFn: async () => {
          failCalls++;
          return invalidDraft;
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof PlanQualityValidationError);
      assert.equal(err.attempts, 2);
      assert.ok(err.validationErrors.length >= 1);
      return true;
    }
  );
  assert.equal(failCalls, 2);
});

test('Phase 10.1 Vorschau-Modus & VCM 2027: Request-Parameter, Woche-1-Start 30.11.2026 & Schutz bestehender 16-Wo-Plaene', () => {
  // Request-Parser akzeptiert mode='preview', targetDate, startDate & eventName
  const parsed = parseGenerateRequestBody(
    JSON.stringify({
      planScope: 'marathon_block',
      totalWeeks: 20,
      mode: 'preview',
      targetDate: '2027-04-18',
      startDate: '2026-11-30',
      eventName: 'Vienna City Marathon 2027',
    })
  );
  assert.equal(parsed.mode, 'preview');
  assert.equal(parsed.totalWeeks, 20);
  assert.equal(parsed.targetDate, '2027-04-18');
  assert.equal(parsed.startDate, '2026-11-30');
  assert.equal(parsed.eventName, 'Vienna City Marathon 2027');
  assert.throws(() => parseGenerateRequestBody('{"mode":"invalid"}'));
  assert.throws(() => parseGenerateRequestBody('{"targetDate":"18.04.2027"}'));

  // Woche-1-Sessions fuer VCM 2027 (Start Mo 30.11.2026, heute Fr 27.11.2026) erhalten alle 7 Tage 30.11.-06.12.2026!
  const ctx = makeCoachContext({
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: null,
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  });
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: ctx.todayDateVienna,
    planScope: 'marathon_block',
    profile: ctx.profile,
    history: {
      avgWeeklyRunKm4Weeks: 17.7,
      runKmLast7Days: 18.0,
      longestRunKmLast8Weeks: 10.0,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 323,
    },
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  const normalized = validateAndNormalizeCoachOutput(
    {
      daily: {
        title: 'Lockerer Uebergangslauf',
        summary: 'Vorbereitung vor Trainingsbeginn am 30.11.2026.',
        workoutType: 'easy_run',
        workoutTypeLabel: 'Grundlagenlauf',
        intensity: 'low',
        targetDurationMin: 26,
        targetDistanceKm: 4.5,
        targetPaceRange: '5:35-6:00 min/km',
        targetHrHint: 'Sehr locker',
        reasoning: ['Uebergangsphase bis Sonntag.'],
        dataLimitationsNote: 'HRV nicht verfuegbar.',
      },
      weeklyPlan: {
        title: 'Woche 1 – Grundlagenphase',
        summary: 'Start am Montag 30.11.2026.',
        plannedWeeklyKm: 21.0,
        plannedRunDays: 4,
        dataLimitationsNote: 'HRV nicht verfuegbar.',
        days: [
          { dayOffset: 0, date: '2026-11-30', weekday: 'Mo', title: 'Grundlagenlauf', workoutType: 'easy_run', workoutTypeLabel: 'Grundlagenlauf', intensity: 'low', targetDurationMin: 26, targetDistanceKm: 4.5, targetPaceRange: '5:35-6:00 min/km', notes: '' },
          { dayOffset: 1, date: '2026-12-01', weekday: 'Di', title: 'Krafttraining', workoutType: 'strength', workoutTypeLabel: 'Krafttraining', intensity: 'moderate', targetDurationMin: 45, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
          { dayOffset: 2, date: '2026-12-02', weekday: 'Mi', title: 'Tempolauf', workoutType: 'tempo', workoutTypeLabel: 'Tempolauf', intensity: 'high', targetDurationMin: 26, targetDistanceKm: 5.0, targetPaceRange: '5:05-5:20 min/km', notes: '' },
          { dayOffset: 3, date: '2026-12-03', weekday: 'Do', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
          { dayOffset: 4, date: '2026-12-04', weekday: 'Fr', title: 'Erholungslauf', workoutType: 'recovery_run', workoutTypeLabel: 'Erholungslauf', intensity: 'low', targetDurationMin: 24, targetDistanceKm: 4.0, targetPaceRange: '5:45-6:10 min/km', notes: '' },
          { dayOffset: 5, date: '2026-12-05', weekday: 'Sa', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
          { dayOffset: 6, date: '2026-12-06', weekday: 'So', title: 'Langer Lauf', workoutType: 'long_run', workoutTypeLabel: 'Langer Lauf', intensity: 'moderate', targetDurationMin: 47, targetDistanceKm: 8.0, targetPaceRange: '5:40-6:05 min/km', notes: '' },
        ],
      },
    },
    ctx,
    blueprint
  );

  const prepared = prepareAdaptivePlanPayload({
    userId: 'user-1',
    ctx,
    blueprint,
    generated: normalized,
  });

  assert.equal(prepared.planRow.start_date, '2026-11-30');
  assert.equal(prepared.planRow.end_date, '2027-04-18');
  assert.equal(prepared.planRow.goal_target_date, '2027-04-18');
  assert.equal(prepared.planRow.total_weeks, 20);
  assert.equal(prepared.planRow.status, 'archived'); // Nie direkt aktiv ohne Freigabe!
  assert.equal(prepared.weekRowsWithoutPlanId.length, 20);
  assert.equal(prepared.weekRowsWithoutPlanId[19].start_date, '2027-04-12');
  assert.equal(prepared.weekRowsWithoutPlanId[19].end_date, '2027-04-18');
  assert.equal(prepared.week1SessionsWithoutIds.length, 7);
  assert.equal(prepared.week1SessionsWithoutIds[0].session_date, '2026-11-30');
  assert.equal(prepared.week1SessionsWithoutIds[6].session_date, '2026-12-06');
});

test('Phase 10.2 Variante B End-to-End (running-coach-generate): Strava-Sync -> context.ts (24 Wo.) -> buildCoachGoalAssessment', async () => {
  // Simuliere normalisierte Strava-Aktivitaeten (1 echter HM vor 10 Wochen + 1 normaler 21-km-Trainingslauf vor 2 Wochen)
  const raceHmRow = normalizeStravaActivity(
    'user-1',
    {
      id: 7001,
      name: 'Wachau Halbmarathon',
      sport_type: 'Run',
      type: 'Run',
      workout_type: 1,
      start_date: '2026-09-20T08:00:00Z', // 10 Wochen alt (> 8-Wo-Stats, aber innerhalb 24-Wo-Race-Fenster!)
      moving_time: 6680,
      elapsed_time: 6720, // 1:52:00
      distance: 21120,
      private: false,
      manual: false,
      trainer: false,
    },
    '2026-11-27T09:00:00Z'
  )!;
  const trainingLongRunRow = normalizeStravaActivity(
    'user-1',
    {
      id: 7002,
      name: 'Sonntagslauf 21 km',
      sport_type: 'Run',
      type: 'Run',
      workout_type: 2, // Langer Lauf, KEIN Wettkampf!
      start_date: '2026-11-15T08:00:00Z',
      moving_time: 7200,
      elapsed_time: 7260,
      distance: 21050,
      private: false,
      manual: false,
      trainer: false,
    },
    '2026-11-27T09:00:00Z'
  )!;

  const makeContextClient = (stravaRows: Record<string, unknown>[]) => {
    const tables: Record<string, Record<string, unknown>[]> = {
      running_coach_profiles: [
        {
          user_id: 'user-1',
          goal_type: 'marathon',
          goal_target_date: '2027-04-18',
          goal_target_time_sec: 13800, // 3:50:00
          runs_per_week: 4,
          experience_level: 'intermediate',
          notes: null,
        },
      ],
      strava_activities: stravaRows,
      daily_health_metrics: [
        {
          user_id: 'user-1',
          metric_date: '2026-11-27',
          resting_hr_bpm: 43,
          hr_avg_bpm: 58,
          sleep_total_minutes: 455,
          sleep_score: 84,
          stress_avg: 28,
          spo2_avg_pct: 98,
          steps: 9000,
          vo2_max: 56,
          training_load: 472,
          full_recovery_time_raw: null,
          hrv_rmssd_ms: null,
        },
      ],
    };

    return {
      from: (table: string) => {
        const filters: { op: 'eq' | 'gte'; col: string; val: unknown }[] = [];
        const execute = async () => {
          const rows = (tables[table] ?? []).filter((r) =>
            filters.every((f) =>
              f.op === 'eq' ? r[f.col] === f.val : String(r[f.col] ?? '') >= String(f.val ?? '')
            )
          );
          return { data: rows, error: null };
        };
        const builder: Record<string, unknown> = {
          select: () => builder,
          eq: (col: string, val: unknown) => {
            filters.push({ op: 'eq', col, val });
            return builder;
          },
          gte: (col: string, val: unknown) => {
            filters.push({ op: 'gte', col, val });
            return builder;
          },
          order: () => builder,
          limit: () => builder,
          maybeSingle: async () => {
            const res = await execute();
            return { data: res.data[0] ?? null, error: null };
          },
          then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
            execute().then(onFulfilled, onRejected),
        };
        return builder;
      },
    } as unknown as SupabaseClient;
  };

  // A) Mit verifiziertem HM-Wettkampf (vor 10 Wochen) -> gelangt ueber context.ts bis ins B-Ziel!
  const ctxWithRace = await loadCoachInputContext(
    makeContextClient([raceHmRow as unknown as Record<string, unknown>, trainingLongRunRow as unknown as Record<string, unknown>]),
    'user-1',
    new Date('2026-11-27T10:00:00Z')
  );
  assert.equal(ctxWithRace.raceBenchmarks?.recentHalfMarathonTimeSec, 6720);
  assert.equal(ctxWithRace.raceBenchmarks?.recentHalfMarathonDate, '2026-09-20');

  const bpWithRace = buildPeriodizationBlueprint({
    todayVienna: ctxWithRace.todayDateVienna,
    planScope: 'marathon_block',
    profile: ctxWithRace.profile,
    history: ctxWithRace.runningStats,
    requestedWeeks: 20,
  });
  const goalWithRace = buildCoachGoalAssessment(ctxWithRace, bpWithRace);
  assert.equal(goalWithRace.aGoal?.targetTimeFormatted, '3:50:00');
  assert.ok(goalWithRace.bGoal.estimatedTimeRangeDe !== null);
  assert.match(goalWithRace.bGoal.basisDe, /1:52:00/);
  assert.match(goalWithRace.bGoal.basisDe, /20\.09\.2026/);

  // B) Ohne verifizierten Wettkampf (nur normaler 21-km-Trainingslauf) -> "Noch nicht zuverlässig bestimmbar"!
  const ctxNoRace = await loadCoachInputContext(
    makeContextClient([trainingLongRunRow as unknown as Record<string, unknown>]),
    'user-1',
    new Date('2026-11-27T10:00:00Z')
  );
  assert.equal(ctxNoRace.raceBenchmarks?.recentHalfMarathonTimeSec, null);
  assert.equal(ctxNoRace.raceBenchmarks?.recent10kTimeSec, null);
  const goalNoRace = buildCoachGoalAssessment(ctxNoRace, bpWithRace);
  assert.equal(goalNoRace.bGoal.labelDe, 'Noch nicht zuverlässig bestimmbar');
  assert.equal(goalNoRace.bGoal.estimatedTimeRangeDe, null);
});

test('Phase 10.2 Woche-1-Summenkonsistenz & A-Ziel 3:50:00 in prepareAdaptivePlanPayload (konservativer Woche-1-Einstieg)', () => {
  const ctx = makeCoachContext({
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800, // 3:50:00
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  });
  ctx.todayDateVienna = '2026-11-28';
  ctx.runningStats.avgWeeklyRunKm4Weeks = 17.7;
  ctx.runningStats.runKmLast7Days = 18.0;
  ctx.runningStats.longestRunKmLast8Weeks = 10.0;
  ctx.runningStats.runsLast28Days = 8;
  ctx.runningStats.avgRunPaceSecPerKm = 323;

  const blueprint = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile: ctx.profile,
    history: ctx.runningStats,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // Woche 1 (20,5 km = 4,5 + 4,5 + 4,0 + 7,5) liegt sauber im konservativen Einstiegskorridor fuer 17,7 km/Wo.
  const normalized = validateAndNormalizeCoachOutput(
    {
      daily: {
        title: 'Lockerer Uebergangslauf',
        summary: 'Vorbereitung vor Woche 1.',
        workoutType: 'easy_run',
        workoutTypeLabel: 'Grundlagenlauf',
        intensity: 'low',
        targetDurationMin: 28,
        targetDistanceKm: 4.5,
        targetPaceRange: '5:55–6:25 min/km',
        targetHrHint: 'Gespraechstempo',
        reasoning: ['Gute Basis.'],
        dataLimitationsNote: 'HRV nicht verfuegbar.',
      },
      weeklyPlan: {
        title: 'Woche 1',
        summary: 'Woche 1 mit 20,2 km Gesamtumfang auf 4 Laufeinheiten.',
        plannedWeeklyKm: 20.5,
        plannedRunDays: 4,
        dataLimitationsNote: 'HRV nicht verfuegbar.',
        days: [
          { dayOffset: 0, date: '2026-11-30', weekday: 'Mo', title: 'Grundlagenlauf', workoutType: 'easy_run', workoutTypeLabel: 'Grundlagenlauf', intensity: 'low', targetDurationMin: 28, targetDistanceKm: 4.5, targetPaceRange: '5:55–6:25 min/km', notes: '' },
          { dayOffset: 1, date: '2026-12-01', weekday: 'Di', title: 'Krafttraining', workoutType: 'strength', workoutTypeLabel: 'Krafttraining', intensity: 'moderate', targetDurationMin: 45, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
          { dayOffset: 2, date: '2026-12-02', weekday: 'Mi', title: 'Tempodauerlauf', workoutType: 'tempo', workoutTypeLabel: 'Tempolauf', intensity: 'moderate', targetDurationMin: 23, targetDistanceKm: 4.5, targetPaceRange: '5:10–5:25 min/km', notes: '' },
          { dayOffset: 3, date: '2026-12-03', weekday: 'Do', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
          { dayOffset: 4, date: '2026-12-04', weekday: 'Fr', title: 'Erholungslauf', workoutType: 'recovery_run', workoutTypeLabel: 'Erholungslauf', intensity: 'low', targetDurationMin: 26, targetDistanceKm: 4.0, targetPaceRange: '6:10–6:40 min/km', notes: '' },
          { dayOffset: 5, date: '2026-12-05', weekday: 'Sa', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
          { dayOffset: 6, date: '2026-12-06', weekday: 'So', title: 'Langer Lauf', workoutType: 'long_run', workoutTypeLabel: 'Langer Lauf', intensity: 'moderate', targetDurationMin: 47, targetDistanceKm: 7.5, targetPaceRange: '6:00–6:30 min/km', notes: '' },
        ],
      },
    },
    ctx,
    blueprint
  );

  const prepared = prepareAdaptivePlanPayload({ userId: 'user-1', ctx, blueprint, generated: normalized });
  // Konservativer Rebalancer gleicht 20,5 km exakt auf den Blueprint-Zielwert 20,2 km an (kein +0,3-km-Drift!)
  assert.equal(prepared.weekRowsWithoutPlanId[0].target_weekly_km, 20.2);
  assert.equal(prepared.planRow.goal_target_time_sec, 13800);
  assert.match(prepared.planRow.summary, /Start 20,2 km\/Wo\./);
  assert.doesNotMatch(prepared.planRow.summary, /20,5/);
  assert.match(
    prepared.planRow.summary,
    new RegExp(`Spitze ca\\. ${prepared.planRow.peak_weekly_km.toFixed(1).replace('.', ',')} km\\/Wo\\.`)
  );
  // Alle Woche-1-Laufeinheiten erhalten ehrlichen Gespraechstest-/Belastungshinweis ohne erfundene HF-Zonen (3 Laeufe im gestuften 3->4-Einstieg)
  const runSessions = prepared.week1SessionsWithoutIds.filter((s) => s.target_distance_km > 0);
  assert.equal(runSessions.length, 3);
  for (const rs of runSessions) {
    assert.ok(rs.target_hr_hint && rs.target_hr_hint.length > 10, `HF-/Belastungshinweis fehlt bei ${rs.session_date}`);
  }
});

test('Phase 10.5 End-to-End (16,9 km/Woche, VCM 18.04.2027): 20,6-km-Text vs. 22,6-km-Einheiten -> 19,4 km konsistent & A-Ziel ohne Widerspruch', async () => {
  const ctx = makeCoachContext({
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800, // 3:50:00
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  });
  ctx.todayDateVienna = '2026-11-28';
  ctx.runningStats.avgWeeklyRunKm4Weeks = 16.9;
  ctx.runningStats.runKmLast7Days = 16.9;
  ctx.runningStats.longestRunKmLast8Weeks = 10.0;
  ctx.runningStats.runsLast28Days = 8;
  ctx.runningStats.avgRunPaceSecPerKm = 323;
  ctx.raceBenchmarks = null;

  const blueprint = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile: ctx.profile,
    history: ctx.runningStats,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472, strengthSessionsLast28Days: 6 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // Exaktes Live-Fehlerszenario simulieren: Gemini plant 22,6 km (+34 %!) und schreibt im Text 20,6 km!
  const rawGeminiFromLiveBug = {
    daily: {
      title: 'Lockerer Uebergangslauf',
      summary: 'Lockerer Start vor Woche 1.',
      workoutType: 'easy_run',
      workoutTypeLabel: 'Grundlagenlauf',
      intensity: 'low',
      targetDurationMin: 28,
      targetDistanceKm: 4.5,
      targetPaceRange: '5:55–6:25 min/km',
      targetHrHint: 'Gespraechstempo (RPE 3–4/10)',
      reasoning: ['Gute aerobe Basis.'],
      dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
    },
    weeklyPlan: {
      title: 'Woche 1 – Grundlagenaufbau',
      summary:
        'Auf Basis deiner 16,9 km/Woche startet Woche 1 konservativ mit einem Umfang von 20,6 km (20,6 km/Woche) verteilt auf 4 Laufeinheiten.',
      plannedWeeklyKm: 20.6,
      plannedRunDays: 4,
      dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
      days: [
        { dayOffset: 0, date: '2026-11-30', weekday: 'Mo', title: 'Grundlagenlauf', workoutType: 'easy_run', workoutTypeLabel: 'Grundlagenlauf', intensity: 'low', targetDurationMin: 31, targetDistanceKm: 5.0, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { dayOffset: 1, date: '2026-12-01', weekday: 'Di', title: 'Krafttraining', workoutType: 'strength', workoutTypeLabel: 'Krafttraining', intensity: 'moderate', targetDurationMin: 45, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { dayOffset: 2, date: '2026-12-02', weekday: 'Mi', title: 'Tempodauerlauf', workoutType: 'tempo', workoutTypeLabel: 'Tempolauf', intensity: 'moderate', targetDurationMin: 26, targetDistanceKm: 5.0, targetPaceRange: '5:10–5:25 min/km', notes: '' },
        { dayOffset: 3, date: '2026-12-03', weekday: 'Do', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { dayOffset: 4, date: '2026-12-04', weekday: 'Fr', title: 'Erholungslauf', workoutType: 'recovery_run', workoutTypeLabel: 'Erholungslauf', intensity: 'low', targetDurationMin: 29, targetDistanceKm: 4.6, targetPaceRange: '6:10–6:40 min/km', notes: '' },
        { dayOffset: 5, date: '2026-12-05', weekday: 'Sa', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { dayOffset: 6, date: '2026-12-06', weekday: 'So', title: 'Langer Lauf', workoutType: 'long_run', workoutTypeLabel: 'Langer Lauf', intensity: 'moderate', targetDurationMin: 50, targetDistanceKm: 8.0, targetPaceRange: '6:00–6:30 min/km', notes: '' },
      ],
    },
  };

  const goalAssessment = buildCoachGoalAssessment(ctx, blueprint);
  const { generated, validation } = await generateValidatedCoachPlanWithBoundedRetry({
    ctx,
    blueprint,
    goalAssessment,
    generateFn: async () => validateAndNormalizeCoachOutput(rawGeminiFromLiveBug, ctx, blueprint),
  });

  // 1. Konservativ auf 19,4 km normalisiert (statt 22,6 km / +34 %), 3 konkrete Laeufe im gestuften Einstieg & mathematisch konsistent!
  assert.equal(validation.isValid, true, `Validierung fehlgeschlagen: ${validation.errors.join(' | ')}`);
  assert.equal(generated.weeklyPlan.plannedWeeklyKm, 19.4);
  assert.equal(generated.weeklyPlan.plannedRunDays, 3);

  const prepared = prepareAdaptivePlanPayload({ userId: 'user-1', ctx, blueprint, generated });
  const sumSessions =
    Math.round(
      prepared.week1SessionsWithoutIds.reduce((s, row) => s + row.target_distance_km, 0) * 10
    ) / 10;
  assert.equal(sumSessions, 19.4);
  assert.equal(prepared.weekRowsWithoutPlanId[0].target_weekly_km, 19.4);

  // 2. Weder "20,6" noch "22,6" tauchen irgendwo in der Beschreibung auf; Historie (16,9 km/Woche) bleibt erhalten!
  assert.doesNotMatch(prepared.planRow.summary, /20,6|22,6/);
  assert.match(prepared.planRow.summary, /Start 19,4 km\/Wo\./);
  assert.match(prepared.planRow.summary, /16,9 km\/Woche/);
  assert.match(prepared.planRow.summary, /Umfang von 19,4 km/);

  // 3. A-Ziel-Begruendung nennt den tatsaechlichen Spitzenumfang & laengsten geplanten Lauf ohne Widerspruch
  const maxTrainingLr = Math.max(
    ...prepared.weekRowsWithoutPlanId
      .filter((w) => w.week_type !== 'race')
      .map((w) => w.target_long_run_km)
  );
  assert.ok(
    goalAssessment.aGoal!.reasoningDe.includes(maxTrainingLr.toFixed(1).replace('.', ',')),
    `A-Ziel-Begruendung nennt max. Long Run (${maxTrainingLr}) nicht: ${goalAssessment.aGoal!.reasoningDe}`
  );
  assert.equal(goalAssessment.bGoal.labelDe, 'Noch nicht zuverlässig bestimmbar');
});

test('Phase 10.7 End-to-End (16,9 km Basis): Woche-1-Tempo (4,6 km @ 5:10-5:25) wird automatisch in lockeren Grundlagenlauf mit Gespraechstest & RPE umgewandelt', async () => {
  const ctx = makeCoachContext({
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800,
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  });
  ctx.todayDateVienna = '2026-11-28';
  ctx.runningStats.avgWeeklyRunKm4Weeks = 16.9;
  ctx.runningStats.runKmLast7Days = 22.0;
  ctx.runningStats.runsLast28Days = 8;
  ctx.runningStats.longestRunKmLast8Weeks = 13.1;
  ctx.runningStats.avgRunPaceSecPerKm = 323; // 5:23 min/km
  ctx.runningStats.avgRunHrBpm = 161;
  ctx.raceBenchmarks = {
    recent10kTimeSec: null,
    recent10kDate: null,
    recentHalfMarathonTimeSec: null,
    recentHalfMarathonDate: null,
  };

  const blueprint = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile: ctx.profile,
    history: {
      avgWeeklyRunKm4Weeks: 16.9,
      runKmLast7Days: 22.0,
      longestRunKmLast8Weeks: 13.1,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 323,
    },
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // Simuliere Gemini-Antwort mit unerlaubter Tempoeinheit in Woche 1 (4,6 km @ 5:10–5:25 min/km)
  const rawGeminiWithEarlyTempo = {
    daily: {
      title: 'Lockerer Uebergangslauf',
      summary: 'Lockerer Lauf vor Blockstart.',
      workoutType: 'easy_run',
      workoutTypeLabel: 'Grundlagenlauf',
      intensity: 'low',
      targetDurationMin: 26,
      targetDistanceKm: 4.2,
      targetPaceRange: '5:55–6:25 min/km',
      targetHrHint: 'Locker',
      reasoning: ['Gute Basis.'],
      dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
    },
    weeklyPlan: {
      title: 'Woche 1 – Grundlagenphase',
      summary: 'Woche 1 startet mit 19,4 km auf 4 Laufeinheiten.',
      plannedWeeklyKm: 19.4,
      plannedRunDays: 4,
      dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
      days: [
        { dayOffset: 0, date: '2026-11-30', weekday: 'Mo', title: 'Grundlagenlauf', workoutType: 'easy_run', workoutTypeLabel: 'Grundlagenlauf', intensity: 'low', targetDurationMin: 25, targetDistanceKm: 4.1, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { dayOffset: 1, date: '2026-12-01', weekday: 'Di', title: 'Krafttraining', workoutType: 'strength', workoutTypeLabel: 'Krafttraining', intensity: 'moderate', targetDurationMin: 45, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { dayOffset: 2, date: '2026-12-02', weekday: 'Mi', title: 'Tempodauerlauf', workoutType: 'tempo', workoutTypeLabel: 'Tempolauf', intensity: 'moderate', targetDurationMin: 24, targetDistanceKm: 4.6, targetPaceRange: '5:10–5:25 min/km', notes: '' },
        { dayOffset: 3, date: '2026-12-03', weekday: 'Do', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { dayOffset: 4, date: '2026-12-04', weekday: 'Fr', title: 'Erholungslauf', workoutType: 'recovery_run', workoutTypeLabel: 'Erholungslauf', intensity: 'low', targetDurationMin: 26, targetDistanceKm: 4.1, targetPaceRange: '6:10–6:40 min/km', notes: '' },
        { dayOffset: 5, date: '2026-12-05', weekday: 'Sa', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { dayOffset: 6, date: '2026-12-06', weekday: 'So', title: 'Langer Lauf', workoutType: 'long_run', workoutTypeLabel: 'Langer Lauf', intensity: 'moderate', targetDurationMin: 41, targetDistanceKm: 6.6, targetPaceRange: '6:00–6:30 min/km', notes: '' },
      ],
    },
  };

  const { generated, validation } = await generateValidatedCoachPlanWithBoundedRetry({
    ctx,
    blueprint,
    generateFn: async () => validateAndNormalizeCoachOutput(rawGeminiWithEarlyTempo, ctx, blueprint),
  });

  assert.equal(validation.isValid, true, `Validierung fehlgeschlagen: ${validation.errors.join(' | ')}`);
  assert.equal(generated.weeklyPlan.plannedWeeklyKm, 19.4);
  assert.equal(generated.weeklyPlan.plannedRunDays, 3);

  // Mittwoch (vorher Tempo 4,6 km @ 5:10-5:25) wurde sauber auf lockeren Grundlagenlauf (5:55-6:25) umgestellt!
  const wednesday = generated.weeklyPlan.days[2];
  assert.equal(wednesday.workoutType, 'easy_run');
  assert.equal(wednesday.intensity, 'low');
  assert.equal(wednesday.targetPaceRange, '5:55–6:25 min/km');
  assert.match(wednesday.notes, /Gesprächstempo|RPE 3–4\/10/i);
  // Long Run am Sonntag bleibt durch den 3-Laeufe-Einstieg in der Naehe der bisherigen 13,1-km-Basis (~9,6–9,8 km statt 6,6 km)!
  const sunday = generated.weeklyPlan.days[6];
  assert.equal(sunday.workoutType, 'long_run');
  assert.ok(sunday.targetDistanceKm >= 9.0 && sunday.targetDistanceKm <= 10.0, `Erwartet Long Run ~9,6-9,8 km, erhalten: ${sunday.targetDistanceKm}`);

  // Keine einzige Tempo- oder Intervalleinheit in Woche 1 & jede Laufeinheit hat Gespraechstest + RPE!
  const prepared = prepareAdaptivePlanPayload({ userId: 'user-1', ctx, blueprint, generated });
  assert.equal(
    prepared.week1SessionsWithoutIds.some((s) => s.workout_type === 'tempo' || s.workout_type === 'intervals'),
    false
  );
  for (const s of prepared.week1SessionsWithoutIds.filter((row) => row.target_distance_km > 0)) {
    assert.ok(
      s.target_hr_hint && /Gesprächstest/i.test(s.target_hr_hint) && /RPE/i.test(s.target_hr_hint),
      `Lauf ${s.session_date} hat keinen Gespraechstest/RPE-Hinweis: ${s.target_hr_hint}`
    );
  }
});

test('Phase 4.3.21: Unzureichende 7-Tage-Daten (7,1 km) bei skipInitialPartialWeek erzeugen konservativen, konsistenten 19-Wo.-Plan ohne W02-Sprung', async () => {
  for (const avg4w of [19.3, 16.9]) {
    const ctx: CoachInputContext = {
      todayDateVienna: '2026-12-06',
      upcoming7Days: [
        { dayOffset: 0, date: '2026-12-06', weekday: 'So' },
        { dayOffset: 1, date: '2026-12-07', weekday: 'Mo' },
        { dayOffset: 2, date: '2026-12-08', weekday: 'Di' },
        { dayOffset: 3, date: '2026-12-09', weekday: 'Mi' },
        { dayOffset: 4, date: '2026-12-10', weekday: 'Do' },
        { dayOffset: 5, date: '2026-12-11', weekday: 'Fr' },
        { dayOffset: 6, date: '2026-12-12', weekday: 'Sa' },
      ],
      profile: {
        hasCustomProfile: true,
        goalType: 'marathon',
        goalTargetDate: '2027-04-18',
        goalTargetTimeSec: 13800,
        runsPerWeek: 4,
        experienceLevel: 'intermediate',
        notes: null,
      },
      runningStats: {
        runsLast7Days: 1,
        runKmLast7Days: 7.1,
        runsLast28Days: 10,
        runKmLast28Days: Math.round(avg4w * 4 * 10) / 10,
        avgWeeklyRunKm4Weeks: avg4w,
        longestRunKmLast8Weeks: 13.1,
        avgRunPaceSecPerKm: 330,
        avgRunPaceFormatted: '5:30 min/km',
        avgRunHrBpm: 158,
        daysSinceLastRun: 2,
        strengthSessionsLast7Days: 1,
        strengthSessionsLast28Days: 4,
        totalActivitiesAnalyzed: 14,
        weeklyBreakdown: [],
      },
      recentActivities: [],
      healthStats: {
        trackedDaysLast14Days: 14,
        latestDate: '2026-12-06',
        latestRestingHrBpm: 48,
        avgRestingHrBpm7d: 48,
        latestSleepMinutes: 460,
        avgSleepMinutes7d: 455,
        latestSleepScore: 84,
        latestStressAvg: 26,
        avgStress7d: 28,
        latestSpo2AvgPct: 98,
        latestSteps: 9500,
        latestVo2Max: 52,
        latestTrainingLoad: 48,
        latestFullRecoveryTimeRaw: null,
        hasHrvData: false,
        latestHrvRmssdMs: null,
      },
      unavailableMetrics: ['hrv_rmssd_ms', 'recovery_score'],
    };

    const blueprint = buildPeriodizationBlueprint({
      todayVienna: ctx.todayDateVienna,
      planScope: 'marathon_block',
      profile: ctx.profile,
      history: {
        avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
        runKmLast7Days: ctx.runningStats.runKmLast7Days,
        longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
        runsLast28Days: ctx.runningStats.runsLast28Days,
        avgRunPaceSecPerKm: ctx.runningStats.avgRunPaceSecPerKm,
      },
      fitnessSignals: {
        vo2Max: ctx.healthStats.latestVo2Max,
        restingHrBpm: ctx.healthStats.avgRestingHrBpm7d,
        avgSleepMinutes7d: ctx.healthStats.avgSleepMinutes7d,
        avgStress7d: ctx.healthStats.avgStress7d,
      },
      requestedWeeks: 20,
      skipInitialPartialWeek: true,
      eventName: 'Vienna City Marathon 2027',
    });

    // Exakt 19 volle Wochen ab Mo 07.12.2026 bis So 18.04.2027, OHNE Option-2-Ausnahme
    assert.equal(blueprint.totalWeeks, 19);
    assert.equal(blueprint.startDate, '2026-12-07');
    assert.equal(blueprint.endDate, '2027-04-18');
    assert.notEqual(blueprint.skippedInitialWeek, true);
    assert.ok(blueprint.weeks.some((w) => w.includeMarathonPace === true));
    assert.equal(blueprint.weeks[15].weekType, 'peak');
    assert.equal(blueprint.weeks[16].weekType, 'taper');
    assert.equal(blueprint.weeks[17].weekType, 'taper');
    assert.equal(blueprint.weeks[18].weekType, 'race');

    const w1Sessions = buildDeterministicPreviewWeekSessions({
      week: blueprint.weeks[0],
      profile: ctx.profile,
      avgRunPaceSecPerKm: ctx.runningStats.avgRunPaceSecPerKm,
      targetRacePaceSecPerKm: blueprint.targetRacePaceSecPerKm,
      raceDate: blueprint.raceDate,
      eventName: blueprint.eventName,
    });
    const rawGemini = {
      daily: {
        title: 'Lockerer Uebergangslauf',
        summary: 'Lockerer Lauf vor Trainingsstart am Montag.',
        workoutType: 'easy_run',
        workoutTypeLabel: 'Grundlagenlauf',
        intensity: 'low',
        targetDurationMin: 30,
        targetDistanceKm: 5.0,
        targetPaceRange: '5:55–6:25 min/km',
        targetHrHint: 'Locker im Gespraechstest (RPE 3–4/10).',
        reasoning: ['Gute Erholung vor Planstart.'],
        dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
      },
      weeklyPlan: {
        title: 'Woche 1 – Grundlagenphase',
        summary: `Woche 1 startet sicher mit ${blueprint.weeks[0].targetWeeklyKm.toFixed(1).replace('.', ',')} km.`,
        plannedWeeklyKm: blueprint.weeks[0].targetWeeklyKm,
        plannedRunDays: blueprint.weeks[0].targetRunDays,
        dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
        days: w1Sessions.map((d, idx) => ({
          dayOffset: idx,
          date: d.sessionDate,
          weekday: d.weekday,
          title: d.title,
          workoutType: d.workoutType,
          workoutTypeLabel: d.workoutTypeLabel,
          intensity: d.intensity,
          targetDurationMin: d.targetDurationMin,
          targetDistanceKm: d.targetDistanceKm,
          targetPaceRange: d.targetPaceRange,
          notes: d.notes ?? '',
        })),
      },
    };

    const { generated, validation } = await generateValidatedCoachPlanWithBoundedRetry({
      ctx,
      blueprint,
      generateFn: async () => validateAndNormalizeCoachOutput(rawGemini, ctx, blueprint),
    });

    assert.equal(
      validation.isValid,
      true,
      `avg=${avg4w} Validierung fehlgeschlagen: ${validation.errors.join(' | ')}`
    );
    assert.equal(generated.weeklyPlan.plannedWeeklyKm, blueprint.weeks[0].targetWeeklyKm);
    assert.equal(validation.checks.noAbruptVolumeJumps, true);
  }
});

test('Phase 4.3.21: Ausreichende 7-Tage-Daten (26,2 km bei avg 21,9) behalten Option-2-Transfer inkl. gemini.ts-Rebalancer bei', async () => {
  const ctx: CoachInputContext = {
    todayDateVienna: '2026-12-06',
    upcoming7Days: [
      { dayOffset: 0, date: '2026-12-06', weekday: 'So' },
      { dayOffset: 1, date: '2026-12-07', weekday: 'Mo' },
      { dayOffset: 2, date: '2026-12-08', weekday: 'Di' },
      { dayOffset: 3, date: '2026-12-09', weekday: 'Mi' },
      { dayOffset: 4, date: '2026-12-10', weekday: 'Do' },
      { dayOffset: 5, date: '2026-12-11', weekday: 'Fr' },
      { dayOffset: 6, date: '2026-12-12', weekday: 'Sa' },
    ],
    profile: {
      hasCustomProfile: true,
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: 13800,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
      notes: null,
    },
    runningStats: {
      runsLast7Days: 4,
      runKmLast7Days: 26.2,
      runsLast28Days: 14,
      runKmLast28Days: 87.6,
      avgWeeklyRunKm4Weeks: 21.9,
      longestRunKmLast8Weeks: 13.1,
      avgRunPaceSecPerKm: 330,
      avgRunPaceFormatted: '5:30 min/km',
      avgRunHrBpm: 156,
      daysSinceLastRun: 1,
      strengthSessionsLast7Days: 1,
      strengthSessionsLast28Days: 4,
      totalActivitiesAnalyzed: 18,
      weeklyBreakdown: [],
    },
    recentActivities: [],
    healthStats: {
      trackedDaysLast14Days: 14,
      latestDate: '2026-12-06',
      latestRestingHrBpm: 48,
      avgRestingHrBpm7d: 48,
      latestSleepMinutes: 460,
      avgSleepMinutes7d: 460,
      latestSleepScore: 86,
      latestStressAvg: 24,
      avgStress7d: 26,
      latestSpo2AvgPct: 98,
      latestSteps: 10200,
      latestVo2Max: 52,
      latestTrainingLoad: 52,
      latestFullRecoveryTimeRaw: null,
      hasHrvData: false,
      latestHrvRmssdMs: null,
    },
    unavailableMetrics: ['hrv_rmssd_ms', 'recovery_score'],
  };

  const blueprint = buildPeriodizationBlueprint({
    todayVienna: ctx.todayDateVienna,
    planScope: 'marathon_block',
    profile: ctx.profile,
    history: {
      avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
      runKmLast7Days: ctx.runningStats.runKmLast7Days,
      longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
      runsLast28Days: ctx.runningStats.runsLast28Days,
      avgRunPaceSecPerKm: ctx.runningStats.avgRunPaceSecPerKm,
    },
    fitnessSignals: {
      vo2Max: ctx.healthStats.latestVo2Max,
      restingHrBpm: ctx.healthStats.avgRestingHrBpm7d,
      avgSleepMinutes7d: ctx.healthStats.avgSleepMinutes7d,
      avgStress7d: ctx.healthStats.avgStress7d,
    },
    requestedWeeks: 20,
    skipInitialPartialWeek: true,
    eventName: 'Vienna City Marathon 2027',
  });

  assert.equal(blueprint.totalWeeks, 19);
  assert.equal(blueprint.skippedInitialWeek, true);
  assert.equal(blueprint.startDate, '2026-12-07');
  assert.equal(blueprint.weeks[0].targetWeeklyKm, 26.2);
  assert.equal(blueprint.peakWeeklyKm, 50.7);

  const w1Sessions = buildDeterministicPreviewWeekSessions({
    week: blueprint.weeks[0],
    profile: ctx.profile,
    avgRunPaceSecPerKm: ctx.runningStats.avgRunPaceSecPerKm,
    targetRacePaceSecPerKm: blueprint.targetRacePaceSecPerKm,
    raceDate: blueprint.raceDate,
    eventName: blueprint.eventName,
  });
  const rawGemini = {
    daily: {
      title: 'Lockerer Uebergangslauf',
      summary: 'Lockerer Lauf vor Start am Montag.',
      workoutType: 'easy_run',
      workoutTypeLabel: 'Grundlagenlauf',
      intensity: 'low',
      targetDurationMin: 30,
      targetDistanceKm: 5.0,
      targetPaceRange: '5:55–6:25 min/km',
      targetHrHint: 'Locker im Gespraechstest (RPE 3–4/10).',
      reasoning: ['Stabile Basis.'],
      dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
    },
    weeklyPlan: {
      title: 'Woche 1 – Grundlagenphase',
      summary: 'Woche 1 startet mit 26,2 km auf 4 Laufeinheiten.',
      plannedWeeklyKm: 26.2,
      plannedRunDays: 4,
      dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
      days: w1Sessions.map((d, idx) => ({
        dayOffset: idx,
        date: d.sessionDate,
        weekday: d.weekday,
        title: d.title,
        workoutType: d.workoutType,
        workoutTypeLabel: d.workoutTypeLabel,
        intensity: d.intensity,
        targetDurationMin: d.targetDurationMin,
        targetDistanceKm: d.targetDistanceKm,
        targetPaceRange: d.targetPaceRange,
        notes: d.notes ?? '',
      })),
    },
  };

  const { generated, validation } = await generateValidatedCoachPlanWithBoundedRetry({
    ctx,
    blueprint,
    generateFn: async () => validateAndNormalizeCoachOutput(rawGemini, ctx, blueprint),
  });

  // gemini.ts darf die durch Option 2 freigegebene W01 (26,2 km) NICHT mehr auf 24,9 km kappen!
  assert.equal(generated.weeklyPlan.plannedWeeklyKm, 26.2);
  assert.equal(validation.isValid, true, `Validierung fehlgeschlagen: ${validation.errors.join(' | ')}`);
});

test('Phase 4.3.21: Fehlende oder unvollstaendige 7-Tage-Daten (0 / NaN) schalten keine Option-2-Ausnahme frei', () => {
  for (const invalidLast7 of [0, Number.NaN, -5]) {
    const cap = evaluateWeek1HistoryEntryCap(
      { avgWeeklyRunKm4Weeks: 21.9, runKmLast7Days: invalidLast7, runsLast28Days: 12 },
      true
    );
    assert.equal(cap.applies, true);
    assert.equal(cap.hasVerifiedRecent7dSupport, false);
    assert.equal(cap.effectiveValidatorMaxKm, cap.standardValidatorMaxKm);
    assert.equal(cap.effectiveRebalancerCapKm, cap.standardRebalancerCapKm);
  }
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
