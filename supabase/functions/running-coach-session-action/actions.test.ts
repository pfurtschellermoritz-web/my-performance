/**
 * Umfassende Unit-Tests fuer Phase 9.2-D: Nutzeraktionen (`running-coach-session-action`).
 *
 * Prueft:
 * 1. Request-Validierung & Ablehnung eingeschleuster `userId` im Body
 * 2. Erfolgreiche manuelle Bestaetigung (Lauf & Krafttraining, Distanzschutz, keine erfundene Pace/HF)
 * 3. Rueckgaengigmachen einer manuellen Bestaetigung (heute, vergangener Tag mit/ohne Sync, Soll-Schutz)
 * 4. Ablehnung einer Strava-verknuepften Einheit beim Undo
 * 5. Uebernahme eines gueltigen Anpassungsvorschlags + Dashboard-Tagesempfehlung-Sync
 * 6. Ablehnung eines veralteten/ungueltigen Vorschlags (vergangene/gesperrte Einheit)
 * 7. Ablehnung eines Vorschlags durch den Nutzer (`reject_adaptation`)
 * 8. Fremde Benutzer-IDs / Mandantenisolation (`user-2` vs. `user-1`)
 * 9. Doppelte / parallele Requests (CAS-Schutz bei `mark_manual_completed` & `accept_adaptation`)
 * 10. Datenbankfehler beim 2. Session-Update -> vollstaendiges kompensierendes Rollback!
 */

import assert from 'node:assert/strict';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  ActionHttpError,
  executeSessionAction,
  parseSessionActionRequest,
} from './actions.ts';

interface TestCase {
  name: string;
  run: () => void | Promise<void>;
}

const tests: TestCase[] = [];
function test(name: string, run: () => void | Promise<void>) {
  tests.push({ name, run });
}

interface MockActionDb {
  training_plans: Record<string, unknown>[];
  training_plan_weeks: Record<string, unknown>[];
  training_plan_sessions: Record<string, unknown>[];
  training_plan_adaptations: Record<string, unknown>[];
  strava_connection_status: Record<string, unknown>[];
  running_coach_recommendations: Record<string, unknown>[];
}

function createMockActionClient(
  db: MockActionDb,
  faults?: {
    failUpdateOnSessionId?: string;
    casDelayMs?: number;
  }
): SupabaseClient {
  let seq = 800;
  const nextId = (p: string) => `${p}-${++seq}`;

  const matches = (
    row: Record<string, unknown>,
    filters: { op: 'eq' | 'neq' | 'is'; col: string; val: unknown }[]
  ) =>
    filters.every((f) => {
      if (f.op === 'eq') return row[f.col] === f.val;
      if (f.op === 'neq') return row[f.col] !== f.val;
      if (f.op === 'is') return (row[f.col] ?? null) === f.val;
      return true;
    });

  const from = (table: keyof MockActionDb) => {
    const filters: { op: 'eq' | 'neq' | 'is'; col: string; val: unknown }[] = [];
    let action: 'select' | 'update' | 'upsert' = 'select';
    let payload: unknown = null;
    let orderCol: string | null = null;

    const execute = async () => {
      const store = db[table];

      if (action === 'update') {
        if (faults?.casDelayMs && (table === 'training_plan_adaptations' || table === 'training_plan_sessions')) {
          await new Promise((r) => setTimeout(r, faults.casDelayMs));
        }

        const patch = payload as Record<string, unknown>;
        if (
          table === 'training_plan_sessions' &&
          faults?.failUpdateOnSessionId &&
          filters.some((f) => f.col === 'id' && f.val === faults.failUpdateOnSessionId)
        ) {
          return { data: null, error: { code: 'XX000', message: 'Simulierter DB-Fehler auf 2. Session' } };
        }

        const updated: Record<string, unknown>[] = [];
        for (let i = 0; i < store.length; i++) {
          if (matches(store[i], filters)) {
            // Simuliere DB-Trigger fuer gesperrte Sessions (Soll-Schutz & kein Entsperren!)
            if (table === 'training_plan_sessions') {
              const cur = store[i];
              if (cur.plan_locked && patch.plan_locked === false) {
                return { data: null, error: { code: 'P0001', message: 'Darf nicht entsperrt werden' } };
              }
              if (cur.plan_locked) {
                for (const sollCol of ['title', 'workout_type', 'target_distance_km', 'target_duration_min']) {
                  if (sollCol in patch && patch[sollCol] !== cur[sollCol]) {
                    return { data: null, error: { code: 'P0001', message: `Soll-Feld ${sollCol} gesperrt` } };
                  }
                }
              }
              const nextStatus = ('status' in patch ? patch.status : cur.status) as string;
              const nextSource = 'completion_source' in patch ? patch.completion_source : cur.completion_source;
              if (nextStatus === 'completed' && nextSource !== 'strava' && nextSource !== 'manual') {
                return { data: null, error: { code: '23514', message: 'completion_source erforderlich' } };
              }
              if (nextStatus !== 'completed' && nextSource !== null && nextSource !== undefined) {
                return { data: null, error: { code: '23514', message: 'completion_source muss null sein' } };
              }
            }

            if (table === 'training_plan_adaptations') {
              const nextStatus = ('status' in patch ? patch.status : store[i].status) as string;
              const nextResolved = 'resolved_at' in patch ? patch.resolved_at : store[i].resolved_at;
              if (nextStatus === 'pending' && nextResolved !== null) {
                return { data: null, error: { code: '23514', message: 'resolved_at muss null sein' } };
              }
              if (nextStatus !== 'pending' && !nextResolved) {
                return { data: null, error: { code: '23514', message: 'resolved_at erforderlich' } };
              }
            }

            store[i] = { ...store[i], ...patch };
            updated.push(store[i]);
          }
        }
        return { data: updated, error: null };
      }

      if (action === 'upsert') {
        const row = payload as Record<string, unknown>;
        const idx = store.findIndex(
          (r) =>
            r.user_id === row.user_id &&
            r.recommendation_date === row.recommendation_date &&
            r.kind === row.kind
        );
        if (idx >= 0) {
          store[idx] = { ...store[idx], ...row };
          return { data: [store[idx]], error: null };
        }
        const copy = { id: nextId(table), ...row };
        store.push(copy);
        return { data: [copy], error: null };
      }

      let found = store.filter((r) => matches(r, filters));
      if (orderCol) {
        found = [...found].sort((a, b) =>
          String(a[orderCol!] ?? '').localeCompare(String(b[orderCol!] ?? ''))
        );
      }
      return { data: found, error: null };
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      update: (data: unknown) => {
        action = 'update';
        payload = data;
        return builder;
      },
      upsert: (data: unknown) => {
        action = 'upsert';
        payload = data;
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push({ op: 'eq', col, val });
        return builder;
      },
      neq: (col: string, val: unknown) => {
        filters.push({ op: 'neq', col, val });
        return builder;
      },
      is: (col: string, val: unknown) => {
        filters.push({ op: 'is', col, val });
        return builder;
      },
      order: (col: string) => {
        orderCol = col;
        return builder;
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

function makeActionDb(): MockActionDb {
  return {
    training_plans: [
      {
        id: 'plan-1',
        user_id: 'user-1',
        status: 'active',
        runs_per_week: 4,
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
        target_weekly_km: 38,
        target_run_days: 4,
        target_long_run_km: 16,
      },
    ],
    training_plan_sessions: [
      {
        id: 's-past-strava',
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
        status_reason: 'Per Strava zugeordnet',
        matched_strava_activity_id: 'act-strava-1',
        actual_distance_km: 8.2,
        actual_duration_min: 47,
      },
      {
        id: 's-past-gym',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-11-25',
        weekday: 'Mi',
        title: 'Krafttraining Beine & Core',
        workout_type: 'strength',
        workout_type_label: 'Krafttraining',
        intensity: 'moderate',
        target_duration_min: 45,
        target_distance_km: 0,
        target_pace_range: 'Kein Tempo-Ziel',
        target_hr_hint: null,
        notes: null,
        plan_locked: true,
        status: 'missed',
        completion_source: null,
        sync_uncertain: false,
        status_reason: 'Kein Strava-Eintrag',
        matched_strava_activity_id: null,
      },
      {
        id: 's-past-rest',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-11-26',
        weekday: 'Do',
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
        matched_strava_activity_id: null,
      },
      {
        id: 's-today',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-11-27',
        weekday: 'Fr',
        title: 'Intervalle',
        workout_type: 'intervals',
        workout_type_label: 'Intervalltraining',
        intensity: 'high',
        target_duration_min: 50,
        target_distance_km: 10,
        target_pace_range: '5:05 min/km',
        target_hr_hint: null,
        notes: null,
        plan_locked: false,
        status: 'open',
        completion_source: null,
        sync_uncertain: false,
        matched_strava_activity_id: null,
      },
      {
        id: 's-sat-rest',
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
        matched_strava_activity_id: null,
      },
      {
        id: 's-sun-long',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        session_date: '2026-11-29',
        weekday: 'So',
        title: 'Langer Lauf',
        workout_type: 'long_run',
        workout_type_label: 'Langer Lauf',
        intensity: 'moderate',
        target_duration_min: 100,
        target_distance_km: 16,
        target_pace_range: '6:10-6:30 min/km',
        target_hr_hint: null,
        notes: null,
        plan_locked: false,
        status: 'open',
        completion_source: null,
        sync_uncertain: false,
        matched_strava_activity_id: null,
      },
      {
        id: 's-mon-rest',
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
        matched_strava_activity_id: null,
      },
    ],
    training_plan_adaptations: [
      {
        id: 'adapt-1',
        plan_id: 'plan-1',
        week_id: 'week-1',
        user_id: 'user-1',
        status: 'pending',
        trigger_type: 'recovery_signal',
        trigger_summary: 'Amazfit zeigt erhoehten Ruhepuls und wenig Schlaf.',
        overall_reasoning: 'Regeneration priorisieren: heutige Intervalle und Sonntagslauf leicht reduzieren.',
        model_name: 'gemini-3.5-flash-lite',
        data_context_summary: { avgWeeklyRunKm4Weeks: 36 },
        resolved_at: null,
        proposed_changes: [
          {
            sessionId: 's-today',
            sessionDate: '2026-11-27',
            changeSummary: 'Intervalle (10 km) -> Erholungslauf (6 km)',
            reason: 'Deutliches Ermuedungssignal in deinen Amazfit-Daten.',
            after: {
              title: 'Lockerer Erholungslauf',
              workoutType: 'recovery_run',
              workoutTypeLabel: 'Erholungslauf',
              intensity: 'low',
              targetDurationMin: 35,
              targetDistanceKm: 6,
              targetPaceRange: 'Lockeres Gespraechstempo',
              targetHrHint: 'Sehr locker bleiben',
              notes: 'Regeneration priorisiert.',
            },
          },
          {
            sessionId: 's-sun-long',
            sessionDate: '2026-11-29',
            changeSummary: 'Langer Lauf 16 km -> 13 km',
            reason: 'Umfang diese Woche bewusst schonend reduzieren.',
            after: {
              title: 'Verkuerzter Langer Lauf',
              workoutType: 'long_run',
              workoutTypeLabel: 'Langer Lauf',
              intensity: 'moderate',
              targetDurationMin: 80,
              targetDistanceKm: 13,
              targetPaceRange: '6:15-6:35 min/km',
              targetHrHint: 'Locker aerob',
              notes: 'Entspannt bleiben.',
            },
          },
        ],
      },
    ],
    strava_connection_status: [
      {
        user_id: 'user-1',
        is_connected: true,
        last_sync_at: '2026-11-27T09:00:00.000Z',
        last_sync_status: 'success',
      },
    ],
    running_coach_recommendations: [],
  };
}

// ============================================================================
// TESTS
// ============================================================================

test('Sicherheit & Request-Validierung: Lehnt userId im Request-Body und ungueltige Aktionen ab', () => {
  assert.throws(
    () => parseSessionActionRequest('{"action":"mark_manual_completed","sessionId":"s-today","userId":"victim"}'),
    (err: unknown) => err instanceof ActionHttpError && err.code === 'forbidden_user_id_param'
  );
  assert.throws(
    () => parseSessionActionRequest('{"action":"unknown","sessionId":"s-today"}'),
    (err: unknown) => err instanceof ActionHttpError && err.statusCode === 400
  );
});

test('Manuelle Bestaetigung: Krafttraining ohne Distanz & Lauf mit Distanz (keine erfundene Pace/HF)', async () => {
  const db = makeActionDb();
  const client = createMockActionClient(db);
  const now = new Date('2026-11-27T11:00:00.000Z');

  // Distanz bei Krafttraining muss abgewiesen werden
  await assert.rejects(
    () =>
      executeSessionAction({
        adminClient: client,
        userId: 'user-1',
        now,
        request: {
          action: 'mark_manual_completed',
          sessionId: 's-past-gym',
          actualDurationMin: 50,
          actualDistanceKm: 4,
        },
      }),
    (err: unknown) => err instanceof ActionHttpError && err.code === 'distance_not_allowed_for_workout_type'
  );

  // Krafttraining (vergangener Tag, plan_locked=true) ohne Distanz -> erlaubt!
  const gymRes = await executeSessionAction({
    adminClient: client,
    userId: 'user-1',
    now,
    request: {
      action: 'mark_manual_completed',
      sessionId: 's-past-gym',
      actualDurationMin: 50,
      manualNote: 'Krafttraining im Studio ohne Uhr',
    },
  });

  assert.equal(gymRes.ok, true);
  assert.equal(gymRes.session?.status, 'completed');
  assert.equal(gymRes.session?.completion_source, 'manual');
  assert.equal(gymRes.session?.actual_distance_km, null);
  assert.equal(gymRes.session?.actual_duration_min, 50);
  assert.equal(gymRes.session?.actual_avg_pace_sec_per_km, null);
  assert.equal(gymRes.session?.actual_avg_hr, null);
  // Soll-Titel des vergangenen Tages blieb unberuehrt!
  assert.equal(gymRes.session?.title, 'Krafttraining Beine & Core');

  // Heutiger Lauf ohne Uhr mit optionaler Distanz -> erlaubt!
  const runRes = await executeSessionAction({
    adminClient: client,
    userId: 'user-1',
    now,
    request: {
      action: 'mark_manual_completed',
      sessionId: 's-today',
      actualDurationMin: 48,
      actualDistanceKm: 9.5,
      manualNote: 'Laufband im Fitnessstudio',
    },
  });

  assert.equal(runRes.session?.status, 'completed');
  assert.equal(runRes.session?.completion_source, 'manual');
  assert.equal(runRes.session?.actual_distance_km, 9.5);
  assert.equal(runRes.session?.actual_avg_pace_sec_per_km, null);
  assert.equal(runRes.session?.actual_avg_hr, null);

  // Zukuenftige Einheit darf noch nicht abgeschlossen werden
  await assert.rejects(
    () =>
      executeSessionAction({
        adminClient: client,
        userId: 'user-1',
        now,
        request: { action: 'mark_manual_completed', sessionId: 's-sun-long' },
      }),
    (err: unknown) => err instanceof ActionHttpError && err.code === 'future_session_not_allowed'
  );
});

test('Undo manuelle Bestaetigung: Setzt Status & manuelle Felder sauber zurueck (Soll-Daten & plan_locked unberuehrt)', async () => {
  const db = makeActionDb();
  const client = createMockActionClient(db);
  const now = new Date('2026-11-27T11:00:00.000Z');

  // Erst manuell bestaetigen (vergangener Tag s-past-gym & heutiger Tag s-today)
  await executeSessionAction({
    adminClient: client,
    userId: 'user-1',
    now,
    request: { action: 'mark_manual_completed', sessionId: 's-past-gym', actualDurationMin: 45, manualNote: 'Gym' },
  });
  await executeSessionAction({
    adminClient: client,
    userId: 'user-1',
    now,
    request: { action: 'mark_manual_completed', sessionId: 's-today', actualDistanceKm: 10 },
  });

  // Undo fuer vergangenen Tag (mit frischem Strava-Sync -> wieder 'missed', plan_locked bleibt true!)
  const undoPast = await executeSessionAction({
    adminClient: client,
    userId: 'user-1',
    now,
    request: { action: 'undo_manual_completion', sessionId: 's-past-gym' },
  });
  assert.equal(undoPast.session?.status, 'missed');
  assert.equal(undoPast.session?.completion_source, null);
  assert.equal(undoPast.session?.manual_note, null);
  assert.equal(undoPast.session?.actual_duration_min, null);
  assert.equal(undoPast.session?.plan_locked, true);
  assert.equal(undoPast.session?.title, 'Krafttraining Beine & Core');

  // Undo fuer heutigen Tag -> wieder 'open'
  const undoToday = await executeSessionAction({
    adminClient: client,
    userId: 'user-1',
    now,
    request: { action: 'undo_manual_completion', sessionId: 's-today' },
  });
  assert.equal(undoToday.session?.status, 'open');
  assert.equal(undoToday.session?.completion_source, null);
  assert.equal(undoToday.session?.actual_distance_km, null);
});

test('Undo abgelehnt bei Strava-verknuepfter Einheit', async () => {
  const db = makeActionDb();
  const client = createMockActionClient(db);

  await assert.rejects(
    () =>
      executeSessionAction({
        adminClient: client,
        userId: 'user-1',
        now: new Date('2026-11-27T11:00:00.000Z'),
        request: { action: 'undo_manual_completion', sessionId: 's-past-strava' },
      }),
    (err: unknown) => err instanceof ActionHttpError && err.code === 'strava_linked_cannot_undo'
  );
});

test('Anpassung uebernehmen: Aktualisiert offene Einheiten, Woche, Status=accepted + resolved_at & Dashboard-Daily', async () => {
  const db = makeActionDb();
  const client = createMockActionClient(db);

  const res = await executeSessionAction({
    adminClient: client,
    userId: 'user-1',
    now: new Date('2026-11-27T11:00:00.000Z'),
    request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
  });

  assert.equal(res.ok, true);
  assert.equal(res.updatedSessions?.length, 2);
  assert.equal(res.dashboardRecommendationUpdated, true);

  assert.equal(db.training_plan_adaptations[0].status, 'accepted');
  assert.equal(db.training_plan_adaptations[0].resolved_at, '2026-11-27T11:00:00.000Z');

  // Beide Ziel-Sessions aktualisiert
  const sToday = db.training_plan_sessions.find((s) => s.id === 's-today')!;
  const sSun = db.training_plan_sessions.find((s) => s.id === 's-sun-long')!;
  assert.equal(sToday.workout_type, 'recovery_run');
  assert.equal(sToday.target_distance_km, 6);
  assert.equal(sSun.target_distance_km, 13);

  // Dashboard-Tagesempfehlung in running_coach_recommendations synchronisiert!
  assert.equal(db.running_coach_recommendations.length, 1);
  assert.equal(db.running_coach_recommendations[0].kind, 'daily');
  assert.equal(db.running_coach_recommendations[0].title, 'Lockerer Erholungslauf');

  // Wochen-km sauber nachgefuehrt (8 + 6 + 13 = 27 km)
  assert.equal(db.training_plan_weeks[0].target_weekly_km, 27);
});

test('Veralteter/ungueltiger Vorschlag (Ziel-Einheit inzwischen gesperrt/vergangen): Abgewiesen & auf expired gesetzt', async () => {
  const db = makeActionDb();
  // s-today wurde inzwischen manuell abgeschlossen -> Vorschlag ist veraltet!
  db.training_plan_sessions.find((s) => s.id === 's-today')!.status = 'completed';
  db.training_plan_sessions.find((s) => s.id === 's-today')!.completion_source = 'manual';

  const client = createMockActionClient(db);

  await assert.rejects(
    () =>
      executeSessionAction({
        adminClient: client,
        userId: 'user-1',
        now: new Date('2026-11-27T11:00:00.000Z'),
        request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
      }),
    (err: unknown) => err instanceof ActionHttpError && err.code === 'adaptation_stale_or_invalid'
  );

  // Vorschlag sauber mit resolved_at geschlossen, Sonntagslauf (16 km) blieb komplett unberuehrt!
  assert.equal(db.training_plan_adaptations[0].status, 'expired');
  assert.ok(db.training_plan_adaptations[0].resolved_at !== null);
  assert.equal(db.training_plan_sessions.find((s) => s.id === 's-sun-long')!.target_distance_km, 16);
});

test('Anpassung ablehnen: Setzt status=rejected + resolved_at, Plan bleibt unveraendert', async () => {
  const db = makeActionDb();
  const client = createMockActionClient(db);

  const res = await executeSessionAction({
    adminClient: client,
    userId: 'user-1',
    now: new Date('2026-11-27T11:00:00.000Z'),
    request: { action: 'reject_adaptation', adaptationId: 'adapt-1' },
  });

  assert.equal(res.ok, true);
  assert.equal(db.training_plan_adaptations[0].status, 'rejected');
  assert.equal(db.training_plan_adaptations[0].resolved_at, '2026-11-27T11:00:00.000Z');
  assert.equal(db.training_plan_sessions.find((s) => s.id === 's-today')!.workout_type, 'intervals');
});

test('Mandantenisolation: Fremder Benutzer (user-2) kann Sessions & Vorschlaege von user-1 nicht aendern', async () => {
  const db = makeActionDb();
  const client = createMockActionClient(db);
  const now = new Date('2026-11-27T11:00:00.000Z');

  await assert.rejects(
    () =>
      executeSessionAction({
        adminClient: client,
        userId: 'user-2',
        now,
        request: { action: 'mark_manual_completed', sessionId: 's-today' },
      }),
    (err: unknown) => err instanceof ActionHttpError && err.statusCode === 404
  );

  await assert.rejects(
    () =>
      executeSessionAction({
        adminClient: client,
        userId: 'user-2',
        now,
        request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
      }),
    (err: unknown) => err instanceof ActionHttpError && err.statusCode === 404
  );

  await assert.rejects(
    () =>
      executeSessionAction({
        adminClient: client,
        userId: 'user-2',
        now,
        request: { action: 'reject_adaptation', adaptationId: 'adapt-1' },
      }),
    (err: unknown) => err instanceof ActionHttpError && err.statusCode === 404
  );

  assert.equal(db.training_plan_sessions.find((s) => s.id === 's-today')!.status, 'open');
  assert.equal(db.training_plan_adaptations[0].status, 'pending');
});

test('Doppelte/parallele Requests: Exakt 1 Erfolg & 1 sauberer 409-Konflikt bei mark_manual_completed & accept_adaptation', async () => {
  const db1 = makeActionDb();
  const client1 = createMockActionClient(db1, { casDelayMs: 15 });
  const now = new Date('2026-11-27T11:00:00.000Z');

  const markResults = await Promise.allSettled([
    executeSessionAction({
      adminClient: client1,
      userId: 'user-1',
      now,
      request: { action: 'mark_manual_completed', sessionId: 's-today', actualDistanceKm: 10 },
    }),
    executeSessionAction({
      adminClient: client1,
      userId: 'user-1',
      now,
      request: { action: 'mark_manual_completed', sessionId: 's-today', actualDistanceKm: 10 },
    }),
  ]);
  assert.equal(markResults.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(markResults.filter((r) => r.status === 'rejected').length, 1);

  const db2 = makeActionDb();
  const client2 = createMockActionClient(db2, { casDelayMs: 15 });
  const acceptResults = await Promise.allSettled([
    executeSessionAction({
      adminClient: client2,
      userId: 'user-1',
      now,
      request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
    }),
    executeSessionAction({
      adminClient: client2,
      userId: 'user-1',
      now,
      request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
    }),
  ]);
  assert.equal(acceptResults.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(acceptResults.filter((r) => r.status === 'rejected').length, 1);
});

test('Atomaritaet & Rollback bei DB-Fehler: Wenn 2. Session fehlschlaegt, werden 1. Session & Adaptation komplett zurueckgesetzt', async () => {
  const db = makeActionDb();
  // Simuliere DB-Fehler genau bei der 2. Session ('s-sun-long'), NACHDEM 's-today' schon aktualisiert wurde!
  const client = createMockActionClient(db, { failUpdateOnSessionId: 's-sun-long' });

  await assert.rejects(
    () =>
      executeSessionAction({
        adminClient: client,
        userId: 'user-1',
        now: new Date('2026-11-27T11:00:00.000Z'),
        request: { action: 'accept_adaptation', adaptationId: 'adapt-1' },
      }),
    (err: unknown) => err instanceof ActionHttpError && err.code === 'apply_failed_rolled_back'
  );

  // 1. Session ('s-today') MUSS wieder im exakten Originalzustand sein (Intervalle, 10 km)!
  const sToday = db.training_plan_sessions.find((s) => s.id === 's-today')!;
  assert.equal(sToday.title, 'Intervalle');
  assert.equal(sToday.workout_type, 'intervals');
  assert.equal(sToday.target_distance_km, 10);

  // 2. Session ('s-sun-long') unveraendert (16 km)
  const sSun = db.training_plan_sessions.find((s) => s.id === 's-sun-long')!;
  assert.equal(sSun.target_distance_km, 16);

  // Adaptation MUSS wieder auf 'pending' mit resolved_at = null stehen (nicht 'accepted'!)
  assert.equal(db.training_plan_adaptations[0].status, 'pending');
  assert.equal(db.training_plan_adaptations[0].resolved_at, null);

  // Dashboard-Empfehlung wurde nicht faelschlich aktualisiert
  assert.equal(db.running_coach_recommendations.length, 0);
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
