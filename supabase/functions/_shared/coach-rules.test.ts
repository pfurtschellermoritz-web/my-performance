/**
 * Umfassende Unit-Test-Suite fuer supabase/functions/_shared/coach-rules.ts (Phase 9.2-A).
 *
 * Prueft alle Kernregeln isoliert, deterministisch und ohne externe API- oder DB-Abhaengigkeiten:
 * - Marathon-Wochenberechnung (ohne Sub-4h-Annahme, Start >= heute, Zielzeit optional)
 * - Aufbau-, Regenerations- und Tapering-Periodisierung (historienbasiert)
 * - Soll-/Ist-Abgleich (Laufen, Krafttraining, manuelle Bestaetigung, Ruhetag mit Zusatzlauf)
 * - Unsicherer Strava-Synchronisationsstatus (kein falsches 'missed')
 * - Verspaetete Strava-Aktivitaeten (> 7 Tage Puffer, nachtraegliche Statuskorrektur ohne Soll-Aenderung)
 * - Amazfit-Ermuedungssignale (Baseline-Schutz fuer Training Load & SpO2, kein HRV/Recovery erfunden)
 * - Ueberlastungs- und Sicherheitsregeln + Schutz vor parallelen/doppelten Evaluierungen
 */

import assert from 'node:assert/strict';
import {
  addDaysIso,
  analyzeAmazfitFatigueSignals,
  buildAerobicEffortHint,
  buildDeterministicPreviewWeekSessions,
  buildPeriodizationBlueprint,
  computeAdaptedNewWeekTargets,
  countConcreteRunDays,
  decideAdaptationTrigger,
  deriveTargetPaceRangeForWorkout,
  deriveVerifiedThresholdPaceSecPerKm,
  diffDaysIso,
  enforceNewWeekSafetyCaps,
  ensureEffortGuidanceHint,
  evaluateMarathonGoalReadiness,
  evaluatePlanSessions,
  evaluateQualityWorkoutReadiness,
  evaluateRunGate,
  extractVerifiedRaceBenchmarks,
  extractWeeklySummaryKmClaims,
  getMinRunDistanceKm,
  getWeekdayDe,
  isEquivalentPendingAdaptation,
  isWorkoutMathConsistent,
  MARATHON_EXACT_DISTANCE_KM,
  parsePaceRangeSecPerKm,
  parseStravaWorkoutTypeFromRawSummary,
  reconcileWeeklyKmTextMentions,
  reconcileWorkoutMath,
  validateAdaptationProposal,
  validatePlanBeforeActivation,
  type AmazfitHealthDayInput,
  type PlanSessionSnapshot,
  type StravaActivityForMatch,
} from './coach-rules.ts';
import { normalizeStravaActivity } from './strava.ts';

interface TestCase {
  name: string;
  run: () => void;
}

const tests: TestCase[] = [];
function test(name: string, run: () => void) {
  tests.push({ name, run });
}

function makeSession(overrides: Partial<PlanSessionSnapshot> & { id: string; sessionDate: string }): PlanSessionSnapshot {
  return {
    id: overrides.id,
    weekId: overrides.weekId ?? 'week-1',
    sessionDate: overrides.sessionDate,
    weekday: overrides.weekday ?? 'Mo',
    title: overrides.title ?? 'Lockerer Dauerlauf',
    workoutType: overrides.workoutType ?? 'easy_run',
    workoutTypeLabel: overrides.workoutTypeLabel ?? 'Grundlagenlauf',
    intensity: overrides.intensity ?? 'low',
    targetDurationMin: overrides.targetDurationMin ?? 45,
    targetDistanceKm: overrides.targetDistanceKm ?? 8,
    targetPaceRange: overrides.targetPaceRange ?? '6:00-6:20 min/km',
    targetHrHint: overrides.targetHrHint ?? 'Locker im Gespraechstempo',
    notes: overrides.notes ?? null,
    planLocked: overrides.planLocked ?? false,
    status: overrides.status ?? 'open',
    completionSource: overrides.completionSource ?? null,
    syncUncertain: overrides.syncUncertain ?? false,
    statusReason: overrides.statusReason ?? null,
    manualCompletedAt: overrides.manualCompletedAt ?? null,
    manualNote: overrides.manualNote ?? null,
    matchedStravaActivityId: overrides.matchedStravaActivityId ?? null,
    actualDistanceKm: overrides.actualDistanceKm ?? null,
    actualDurationMin: overrides.actualDurationMin ?? null,
    actualAvgPaceSecPerKm: overrides.actualAvgPaceSecPerKm ?? null,
    actualAvgHr: overrides.actualAvgHr ?? null,
    complianceRating: overrides.complianceRating ?? null,
  };
}

// ============================================================================
// 1. MARATHON-WOCHENBERECHNUNG & PERIODISIERUNG
// ============================================================================

test('Marathon-Wochenberechnung: 16-Wochen-Block ohne Zielzeit nimmt KEIN Sub-4h an', () => {
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-03-18', // 111 Tage -> 16 Wochen
      goalTargetTimeSec: null,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 32,
      runKmLast7Days: 34,
      longestRunKmLast8Weeks: 16,
      runsLast28Days: 14,
      avgRunPaceSecPerKm: 365,
    },
  });

  assert.equal(blueprint.planScope, 'marathon_block');
  assert.equal(blueprint.totalWeeks, 16);
  assert.equal(blueprint.hasExplicitTargetTime, false);
  assert.equal(blueprint.targetRacePaceSecPerKm, null);
  assert.equal(blueprint.startDate, '2026-11-27');
  assert.equal(blueprint.endDate, '2027-03-18');

  // Keine Woche darf vor heute beginnen (DB-Trigger-Kompatibilitaet!)
  for (const w of blueprint.weeks) {
    assert.ok(w.startDate >= '2026-11-27', `Woche ${w.weekNumber} startet vor heute`);
    assert.ok(w.endDate >= w.startDate);
  }
});

test('Marathon-Wochenberechnung: Explizite Zielzeit (3:55:00) berechnet exakte Zielpace', () => {
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: null,
      goalTargetTimeSec: 14100, // 3:55:00
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 38,
      runKmLast7Days: 40,
      longestRunKmLast8Weeks: 18,
      runsLast28Days: 16,
      avgRunPaceSecPerKm: 345,
    },
    requestedWeeks: 16,
  });

  assert.equal(blueprint.hasExplicitTargetTime, true);
  assert.equal(blueprint.targetRacePaceSecPerKm, Math.round(14100 / 42.195));
  assert.equal(blueprint.totalWeeks, 16);
});

test('Periodisierung: Enthaelt Aufbau-, Regenerations-, Peak-, Tapering- und Wettkampfwochen', () => {
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: null,
      goalTargetTimeSec: null,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 30,
      runKmLast7Days: 30,
      longestRunKmLast8Weeks: 15,
      runsLast28Days: 12,
      avgRunPaceSecPerKm: 370,
    },
    requestedWeeks: 16,
  });

  const types = blueprint.weeks.map((w) => w.weekType);
  assert.ok(types.includes('build'), 'Aufbauwochen fehlen');
  assert.ok(types.includes('recovery'), 'Regenerationswochen fehlen');
  assert.ok(types.includes('peak'), 'Spitzenwoche fehlt');
  assert.ok(types.includes('taper'), 'Tapering-Wochen fehlen');
  assert.equal(types[types.length - 1], 'race', 'Letzte Woche muss Wettkampfwoche sein');

  // Woche 4 muss eine Regenerationswoche mit deutlich reduziertem Umfang sein
  const week3 = blueprint.weeks[2];
  const week4 = blueprint.weeks[3];
  assert.equal(week4.weekType, 'recovery');
  assert.ok(
    week4.targetWeeklyKm < week3.targetWeeklyKm * 0.85,
    `Regenerationswoche (${week4.targetWeeklyKm}) muss deutlich unter Woche 3 (${week3.targetWeeklyKm}) liegen`
  );

  // Tapering-Wochen fallen stufenweise unter Peak-Umfang
  const peakWeek = blueprint.weeks.find((w) => w.weekType === 'peak')!;
  const taperWeeks = blueprint.weeks.filter((w) => w.weekType === 'taper');
  assert.equal(taperWeeks.length, 2);
  assert.ok(taperWeeks[0].targetWeeklyKm < peakWeek.targetWeeklyKm);
  assert.ok(taperWeeks[1].targetWeeklyKm < taperWeeks[0].targetWeeklyKm);
});

test('Periodisierung: Geringe Historie erzeugt KEINEN pauschalen High-Mileage-Marathonplan', () => {
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: null,
      goalTargetTimeSec: null,
      runsPerWeek: 3,
      experienceLevel: 'beginner',
    },
    history: {
      avgWeeklyRunKm4Weeks: 6,
      runKmLast7Days: 5,
      longestRunKmLast8Weeks: 5,
      runsLast28Days: 2,
      avgRunPaceSecPerKm: null,
    },
    requestedWeeks: 12,
  });

  assert.ok(blueprint.startingWeeklyKm <= 16, `Startumfang zu hoch: ${blueprint.startingWeeklyKm}`);
  assert.ok(blueprint.peakWeeklyKm <= 36, `Spitzenumfang unrealistisch: ${blueprint.peakWeeklyKm}`);
  assert.ok(blueprint.warnings.length >= 1, 'Warnhinweis bei geringer Historie fehlt');
});

// ============================================================================
// 2. SOLL-/IST-ABGLEICH, UNSICHERER STRAVA-SYNC & VERSPAETETE AKTIVITAETEN
// ============================================================================

test('Soll-/Ist-Abgleich: Lauf, Krafttraining, manuelle Bestaetigung und Ruhetag mit Zusatzlauf', () => {
  const sessions: PlanSessionSnapshot[] = [
    makeSession({ id: 's1', sessionDate: '2026-11-24', workoutType: 'easy_run', targetDistanceKm: 8 }),
    makeSession({ id: 's2', sessionDate: '2026-11-25', workoutType: 'strength', targetDistanceKm: 0, targetDurationMin: 45 }),
    makeSession({
      id: 's3',
      sessionDate: '2026-11-26',
      workoutType: 'easy_run',
      targetDistanceKm: 6,
      status: 'completed',
      completionSource: 'manual',
      manualNote: 'Laufband ohne Uhr',
    }),
    makeSession({ id: 's4', sessionDate: '2026-11-27', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0 }),
  ];

  const activities: StravaActivityForMatch[] = [
    {
      id: 'act-run-1',
      activityDate: '2026-11-24',
      name: 'Morgenlauf',
      sportType: 'Run',
      activityCategory: 'running',
      distanceM: 8200,
      movingTimeSec: 2950,
      averagePaceSecPerKm: 360,
      hasHeartrate: true,
      averageHeartrate: 146,
    },
    {
      id: 'act-gym-1',
      activityDate: '2026-11-25',
      name: 'Krafttraining Beine/Core',
      sportType: 'WeightTraining',
      activityCategory: 'strength',
      distanceM: 0,
      movingTimeSec: 2700,
      averagePaceSecPerKm: null,
      hasHeartrate: true,
      averageHeartrate: 118,
    },
    {
      id: 'act-unplanned',
      activityDate: '2026-11-27',
      name: 'Spontaner Lauf',
      sportType: 'Run',
      activityCategory: 'running',
      distanceM: 6500,
      movingTimeSec: 2200,
      averagePaceSecPerKm: 338,
      hasHeartrate: true,
      averageHeartrate: 158,
    },
  ];

  const result = evaluatePlanSessions(
    sessions,
    activities,
    { isConnected: true, lastSyncAt: '2026-11-27T18:00:00.000Z', lastSyncStatus: 'success' },
    '2026-11-27'
  );

  const p1 = result.patches.find((p) => p.sessionId === 's1')!;
  const p2 = result.patches.find((p) => p.sessionId === 's2')!;
  const p3 = result.patches.find((p) => p.sessionId === 's3')!;
  const p4 = result.patches.find((p) => p.sessionId === 's4')!;

  assert.equal(p1.nextStatus, 'completed');
  assert.equal(p1.nextCompletionSource, 'strava');
  assert.equal(p1.complianceRating, 'on_target');

  assert.equal(p2.nextStatus, 'completed');
  assert.equal(p2.nextCompletionSource, 'strava');
  assert.equal(p2.actualDistanceKm, null); // Krafttraining bekommt niemals Lauf-km

  assert.equal(p3.nextStatus, 'completed');
  assert.equal(p3.nextCompletionSource, 'manual');

  assert.equal(p4.nextStatus, 'rest');
  assert.equal(p4.complianceRating, 'unplanned_run');
  assert.equal(result.unplannedRunCount, 1);
});

test('Unsicherer Strava-Sync: Vergangener Tag ohne frischen Sync wird NICHT als missed gewertet', () => {
  const sessions = [
    makeSession({ id: 's-past', sessionDate: '2026-11-26', workoutType: 'tempo', targetDistanceKm: 10 }),
  ];

  // Letzter Sync war am 26.11. um 12:00 UTC -> vor Tagesende + 4h Kulanz!
  const result = evaluatePlanSessions(
    sessions,
    [],
    { isConnected: true, lastSyncAt: '2026-11-26T12:00:00.000Z', lastSyncStatus: 'success' },
    '2026-11-27'
  );

  const p = result.patches[0];
  assert.equal(p.nextStatus, 'open');
  assert.equal(p.nextSyncUncertain, true);
  assert.equal(result.missedCount, 0);
  assert.equal(result.uncertainPastCount, 1);
});

test('Frischer Strava-Sync nach Tagesende + 4h: Vergangener Tag ohne Lauf wird als missed erkannt', () => {
  const sessions = [
    makeSession({ id: 's-past', sessionDate: '2026-11-26', workoutType: 'long_run', targetDistanceKm: 18 }),
  ];

  // 26.11. 23:59:59 CET = 26.11. 22:59:59 UTC; +4h = 27.11. 02:59:59 UTC -> 08:00 UTC ist klar drueber
  const result = evaluatePlanSessions(
    sessions,
    [],
    { isConnected: true, lastSyncAt: '2026-11-27T08:00:00.000Z', lastSyncStatus: 'success' },
    '2026-11-27'
  );

  const p = result.patches[0];
  assert.equal(p.nextStatus, 'missed');
  assert.equal(p.nextSyncUncertain, false);
  assert.equal(result.missedCount, 1);
  assert.equal(result.missedKeySessionCount, 1);
});

test('Verspaetete Strava-Aktivitaet (> 7 Tage): Korrigiert missed -> completed und fordert erweiterten Lookback', () => {
  const sessions: PlanSessionSnapshot[] = [
    // Vor 10 Tagen als 'missed' markiert, jetzt nachtraeglich aus Strava eingetroffen
    makeSession({
      id: 's-late-reconciled',
      sessionDate: '2026-11-17',
      workoutType: 'long_run',
      targetDistanceKm: 16,
      status: 'missed',
      planLocked: true,
    }),
    // Vor 9 Tagen noch immer offen/unsicher -> loest Empfehlung fuer erweiterten >7-Tage-Lookback aus
    makeSession({
      id: 's-still-missing',
      sessionDate: '2026-11-18',
      workoutType: 'easy_run',
      targetDistanceKm: 8,
      status: 'open',
      syncUncertain: true,
      planLocked: true,
    }),
  ];

  const activities: StravaActivityForMatch[] = [
    {
      id: 'act-late-1',
      activityDate: '2026-11-17',
      name: 'Verspaetet hochgeladener Long Run',
      sportType: 'Run',
      activityCategory: 'running',
      distanceM: 16400,
      movingTimeSec: 6000,
      averagePaceSecPerKm: 366,
      hasHeartrate: true,
      averageHeartrate: 151,
    },
  ];

  const result = evaluatePlanSessions(
    sessions,
    activities,
    { isConnected: true, lastSyncAt: '2026-11-27T09:00:00.000Z', lastSyncStatus: 'success' },
    '2026-11-27'
  );

  const pLate = result.patches.find((p) => p.sessionId === 's-late-reconciled')!;
  assert.equal(pLate.nextStatus, 'completed');
  assert.equal(pLate.nextCompletionSource, 'strava');
  assert.equal(pLate.wasLateStravaReconciliation, true);
  assert.equal(pLate.matchedStravaActivityId, 'act-late-1');
  assert.equal(result.shouldExpirePendingAdaptation, true);

  // Erweiterter Lookback erkannt, weil 2026-11-18 > 7 Tage zurueckliegt
  assert.equal(result.lateSyncWindow.needsExtendedStravaLookback, true);
  assert.equal(result.lateSyncWindow.reconcileFromDate, '2026-11-18');
  assert.equal(result.lateSyncWindow.recommendedLookbackAfterIso, '2026-11-17');
});

// ============================================================================
// 3. AMAZFIT-ERMUEDUNGSSIGNALE (BASELINE- & ZUVERLAESSIGKEITSSCHUTZ)
// ============================================================================

test('Amazfit: Training Load & SpO2 ohne ausreichende Baseline oder mit zu wenigen Samples werden ignoriert', () => {
  const healthDays: AmazfitHealthDayInput[] = [
    {
      metricDate: '2026-11-27',
      restingHrBpm: 52,
      sleepTotalMinutes: 450,
      sleepScore: 82,
      stressAvg: 34,
      spo2AvgPct: 92.0, // Auffaellig niedrig, aber nur 1 Sample & zu kleine Baseline!
      spo2SampleCount: 1,
      trainingLoad: 180, // Hoch, aber nur 2 Baseline-Tage (< 5)!
    },
    { metricDate: '2026-11-26', restingHrBpm: 51, sleepTotalMinutes: 440, sleepScore: 80, stressAvg: 32, spo2AvgPct: 97, spo2SampleCount: 10, trainingLoad: 95 },
    { metricDate: '2026-11-25', restingHrBpm: 52, sleepTotalMinutes: 455, sleepScore: 84, stressAvg: 30, spo2AvgPct: 98, spo2SampleCount: 12, trainingLoad: 90 },
  ];

  const analysis = analyzeAmazfitFatigueSignals(healthDays, '2026-11-27', {
    workoutType: 'intervals',
    intensity: 'high',
  });

  assert.equal(analysis.shouldSuggestRecoveryAdaptation, false);
  assert.equal(analysis.requiresUserConfirmation, true);
  assert.ok(analysis.unavailableMetrics.includes('recovery_score'));
  assert.ok(analysis.unavailableMetrics.includes('hrv_rmssd_ms'));
  assert.ok(
    analysis.ignoredMetrics.some((m) => m.metric === 'training_load' && m.reason === 'insufficient_baseline')
  );
  assert.ok(
    analysis.ignoredMetrics.some((m) => m.metric === 'spo2' && m.reason === 'unreliable_samples')
  );
});

test('Amazfit: Einzelner moderater Ausreisser (z. B. nur hoher Training Load mit Baseline) loest KEINE Aenderung aus', () => {
  const healthDays: AmazfitHealthDayInput[] = [
    { metricDate: '2026-11-27', restingHrBpm: 51, sleepTotalMinutes: 460, sleepScore: 84, stressAvg: 32, spo2AvgPct: 97, spo2SampleCount: 12, trainingLoad: 155 },
    { metricDate: '2026-11-26', restingHrBpm: 50, sleepTotalMinutes: 450, sleepScore: 82, stressAvg: 31, spo2AvgPct: 97, spo2SampleCount: 12, trainingLoad: 95 },
    { metricDate: '2026-11-25', restingHrBpm: 51, sleepTotalMinutes: 455, sleepScore: 83, stressAvg: 30, spo2AvgPct: 98, spo2SampleCount: 12, trainingLoad: 92 },
    { metricDate: '2026-11-24', restingHrBpm: 50, sleepTotalMinutes: 445, sleepScore: 80, stressAvg: 33, spo2AvgPct: 97, spo2SampleCount: 12, trainingLoad: 98 },
    { metricDate: '2026-11-23', restingHrBpm: 52, sleepTotalMinutes: 450, sleepScore: 81, stressAvg: 29, spo2AvgPct: 98, spo2SampleCount: 12, trainingLoad: 90 },
    { metricDate: '2026-11-22', restingHrBpm: 50, sleepTotalMinutes: 465, sleepScore: 85, stressAvg: 30, spo2AvgPct: 97, spo2SampleCount: 12, trainingLoad: 96 },
  ];

  const analysis = analyzeAmazfitFatigueSignals(healthDays, '2026-11-27', {
    workoutType: 'tempo',
    intensity: 'high',
  });

  assert.equal(analysis.signals.length, 1);
  assert.equal(analysis.signals[0].metric, 'training_load');
  assert.equal(analysis.shouldSuggestRecoveryAdaptation, false);
});

test('Amazfit: Mehrere echte Ermuedungssignale (Ruhepuls + Schlaf) loesen bestaetigungspflichtigen Vorschlag aus', () => {
  const healthDays: AmazfitHealthDayInput[] = [
    { metricDate: '2026-11-27', restingHrBpm: 58, sleepTotalMinutes: 340, sleepScore: 54, stressAvg: 56, spo2AvgPct: 97, spo2SampleCount: 12, trainingLoad: 120 },
    { metricDate: '2026-11-26', restingHrBpm: 50, sleepTotalMinutes: 450, sleepScore: 82, stressAvg: 31, spo2AvgPct: 97, spo2SampleCount: 12, trainingLoad: 95 },
    { metricDate: '2026-11-25', restingHrBpm: 51, sleepTotalMinutes: 455, sleepScore: 83, stressAvg: 30, spo2AvgPct: 98, spo2SampleCount: 12, trainingLoad: 92 },
    { metricDate: '2026-11-24', restingHrBpm: 50, sleepTotalMinutes: 445, sleepScore: 80, stressAvg: 33, spo2AvgPct: 97, spo2SampleCount: 12, trainingLoad: 98 },
    { metricDate: '2026-11-23', restingHrBpm: 51, sleepTotalMinutes: 460, sleepScore: 85, stressAvg: 29, spo2AvgPct: 98, spo2SampleCount: 12, trainingLoad: 90 },
  ];

  const analysis = analyzeAmazfitFatigueSignals(healthDays, '2026-11-27', {
    workoutType: 'easy_run',
    intensity: 'low',
  });

  assert.equal(analysis.shouldSuggestRecoveryAdaptation, true);
  assert.equal(analysis.requiresUserConfirmation, true);
  assert.ok(analysis.signals.length >= 2);

  // Auch wenn alle bisherigen Trainings absolviert wurden, greift der Erholungstrigger!
  const evalAllDone = evaluatePlanSessions(
    [makeSession({ id: 's-future', sessionDate: '2026-11-28', workoutType: 'intervals', intensity: 'high' })],
    [],
    { isConnected: true, lastSyncAt: '2026-11-27T10:00:00.000Z', lastSyncStatus: 'success' },
    '2026-11-27'
  );
  const decision = decideAdaptationTrigger(evalAllDone, analysis, true);
  assert.equal(decision.shouldProposeAdaptation, true);
  assert.equal(decision.triggerType, 'recovery_signal');
});

// ============================================================================
// 4. UEBERLASTUNGS- UND SICHERHEITS-GUARDRAILS + PARALLEL-EVALUIERUNGSSCHUTZ
// ============================================================================

test('Guardrails: Blockiert Aenderung an vergangenem Tag, Nachholen von km und 2 harte Tage in Folge', () => {
  const weekSessions: PlanSessionSnapshot[] = [
    makeSession({ id: 'd1', sessionDate: '2026-11-25', workoutType: 'tempo', intensity: 'high', targetDistanceKm: 10, status: 'missed', planLocked: true }),
    makeSession({ id: 'd2', sessionDate: '2026-11-26', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, status: 'rest', planLocked: true }),
    makeSession({ id: 'd3', sessionDate: '2026-11-27', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 8, status: 'open' }),
    makeSession({ id: 'd4', sessionDate: '2026-11-28', workoutType: 'intervals', intensity: 'high', targetDistanceKm: 9, status: 'open' }),
    makeSession({ id: 'd5', sessionDate: '2026-11-29', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 16, status: 'open' }),
    makeSession({ id: 'd6', sessionDate: '2026-11-30', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, status: 'open' }),
    makeSession({ id: 'd7', sessionDate: '2026-12-01', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 7, status: 'open' }),
  ];

  // Ungueltiger Vorschlag: will vergangenen Tag aendern, verpasste km aufholen & Long Run sprengen
  const badReport = validateAdaptationProposal({
    todayVienna: '2026-11-27',
    weekSessions,
    originalWeekTargetKm: 50,
    runsPerWeek: 5,
    avgWeeklyRunKm4Weeks: 44,
    longestRunKmLast8Weeks: 18,
    triggerType: 'missed_session',
    candidateChanges: [
      {
        sessionId: 'd1', // VERGANGEN & GESPERRT!
        sessionDate: '2026-11-25',
        after: {
          title: 'Verschobener Lauf',
          workoutType: 'easy_run',
          workoutTypeLabel: 'Grundlagenlauf',
          intensity: 'low',
          targetDurationMin: 30,
          targetDistanceKm: 5,
          targetPaceRange: '6:00 min/km',
          targetHrHint: null,
          notes: null,
        },
        changeSummary: 'Rueckwirkend angepasst',
        reason: 'Sollte blockiert werden',
      },
      {
        sessionId: 'd3', // Macht d3 direkt vor d4 (high) auch noch high & schlaegt km drauf!
        sessionDate: '2026-11-27',
        after: {
          title: 'Nachhol-Tempolauf',
          workoutType: 'tempo',
          workoutTypeLabel: 'Tempolauf',
          intensity: 'high',
          targetDurationMin: 75,
          targetDistanceKm: 15,
          targetPaceRange: '5:10 min/km',
          targetHrHint: null,
          notes: null,
        },
        changeSummary: 'Ausgefallenen Lauf aufgeholt',
        reason: 'Versucht verpassten Tempolauf komplett nachzuholen.',
      },
      {
        sessionId: 'd5', // Long Run 25 km > Limit (18 * 1.15 = 20.7 km)!
        sessionDate: '2026-11-29',
        after: {
          title: 'Extremer Long Run',
          workoutType: 'long_run',
          workoutTypeLabel: 'Langer Lauf',
          intensity: 'moderate',
          targetDurationMin: 150,
          targetDistanceKm: 25,
          targetPaceRange: '6:00 min/km',
          targetHrHint: null,
          notes: null,
        },
        changeSummary: 'Long Run verlaengert',
        reason: 'Mehr Umfang fuer Marathon.',
      },
    ],
  });

  assert.equal(badReport.isValid, false);
  assert.equal(badReport.safetyChecks.noPastOrLockedSessionsModified, false);
  assert.equal(badReport.safetyChecks.noMissedKmCatchupOverflow, false);
  assert.equal(badReport.safetyChecks.noBackToBackHighIntensity, false);
  assert.equal(badReport.safetyChecks.longRunWithinSafeLimit, false);
});

test('Guardrails: Akzeptiert sicheren, schonenden Anpassungsvorschlag mit klarer Begruendung', () => {
  const weekSessions: PlanSessionSnapshot[] = [
    makeSession({ id: 'd1', sessionDate: '2026-11-25', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 8, status: 'completed', completionSource: 'strava', actualDistanceKm: 8.1, planLocked: true }),
    makeSession({ id: 'd2', sessionDate: '2026-11-26', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, status: 'rest', planLocked: true }),
    makeSession({ id: 'd3', sessionDate: '2026-11-27', workoutType: 'intervals', intensity: 'high', targetDistanceKm: 10, status: 'open' }),
    makeSession({ id: 'd4', sessionDate: '2026-11-28', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, status: 'open' }),
    makeSession({ id: 'd5', sessionDate: '2026-11-29', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 16, status: 'open' }),
    makeSession({ id: 'd6', sessionDate: '2026-11-30', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 6, status: 'open' }),
    makeSession({ id: 'd7', sessionDate: '2026-12-01', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, status: 'open' }),
  ];

  const goodReport = validateAdaptationProposal({
    todayVienna: '2026-11-27',
    weekSessions,
    originalWeekTargetKm: 40,
    runsPerWeek: 4,
    avgWeeklyRunKm4Weeks: 36,
    longestRunKmLast8Weeks: 17,
    triggerType: 'recovery_signal',
    candidateChanges: [
      {
        sessionId: 'd3',
        sessionDate: '2026-11-27',
        after: {
          title: 'Lockerer Erholungslauf statt Intervalle',
          workoutType: 'recovery_run',
          workoutTypeLabel: 'Erholungslauf',
          intensity: 'low',
          targetDurationMin: 35,
          targetDistanceKm: 6,
          targetPaceRange: 'Lockeres Gespraechstempo',
          targetHrHint: 'Sehr locker bleiben',
          notes: 'Regeneration hat heute Vorrang.',
        },
        changeSummary: 'Intervalle (10 km) -> Erholungslauf (6 km)',
        reason: 'Erhoehter Ruhepuls und verkuerzter Schlaf in deinen Amazfit-Daten sprechen heute fuer Entlastung.',
      },
    ],
  });

  assert.equal(goodReport.isValid, true);
  assert.equal(goodReport.validatedChanges.length, 1);
  assert.equal(goodReport.safetyChecks.noPastOrLockedSessionsModified, true);
  assert.equal(goodReport.safetyChecks.noMissedKmCatchupOverflow, true);
  assert.equal(goodReport.safetyChecks.noBackToBackHighIntensity, true);
  assert.equal(goodReport.safetyChecks.longRunWithinSafeLimit, true);
  assert.equal(goodReport.safetyChecks.restDaysPreserved, true);
});

test('Schutz vor parallelen/doppelten Evaluierungen: Gate & Duplikat-Erkennung greifen zuverlaessig', () => {
  const nowMs = Date.parse('2026-11-27T18:01:00.000Z');
  const blocked = evaluateRunGate({
    todayVienna: '2026-11-27',
    nowMs,
    lastEvaluatedAt: '2026-11-27T18:00:10.000Z',
    lastEvaluatedStravaSyncAt: '2026-11-27T17:55:00.000Z',
    lastEvaluatedHealthDate: '2026-11-27',
    currentStravaLastSyncAt: '2026-11-27T17:55:00.000Z',
    currentLatestHealthDate: '2026-11-27',
    hasActiveWeekDetailGenerated: true,
    hasUncertainPastSessions: false,
  });
  assert.equal(blocked.shouldEvaluate, false);
  assert.equal(blocked.reason, 'cooldown_active');

  const allowedNewSync = evaluateRunGate({
    todayVienna: '2026-11-27',
    nowMs,
    lastEvaluatedAt: '2026-11-27T18:00:10.000Z',
    lastEvaluatedStravaSyncAt: '2026-11-27T17:55:00.000Z',
    lastEvaluatedHealthDate: '2026-11-27',
    currentStravaLastSyncAt: '2026-11-27T18:00:50.000Z',
    currentLatestHealthDate: '2026-11-27',
    hasActiveWeekDetailGenerated: true,
    hasUncertainPastSessions: false,
  });
  assert.equal(allowedNewSync.shouldEvaluate, true);
  assert.equal(allowedNewSync.reason, 'new_strava_sync');

  const sameProposal = isEquivalentPendingAdaptation(
    {
      triggerType: 'recovery_signal',
      proposedChanges: [
        {
          sessionId: 'd3',
          after: { workoutType: 'recovery_run', targetDistanceKm: 6, targetDurationMin: 35, intensity: 'low' },
        },
      ],
    },
    {
      triggerType: 'recovery_signal',
      proposedChanges: [
        {
          sessionId: 'd3',
          after: { workoutType: 'recovery_run', targetDistanceKm: 6.0, targetDurationMin: 35, intensity: 'low' },
        },
      ],
    }
  );
  assert.equal(sameProposal, true);
});

// ============================================================================
// 5. PHASE 10: MATHEMATIK-KONSISTENZ, MARATHON-PERIODISIERUNG & QUALITAETSPRUEFUNG
// ============================================================================

test('Phase 10 Mathematik: Korrigiert zu schnelle Easy/Long-Paces & Zeitwidersprueche aus dem iPhone-Test', () => {
  const easyFix = reconcileWorkoutMath({
    workoutType: 'easy_run',
    targetDistanceKm: 5.0,
    targetDurationMin: 35,
    targetPaceRange: '5:20-5:50 min/km',
    avgRunPaceSecPerKm: 323, // 5:23 min/km
  });
  assert.equal(easyFix.targetDistanceKm, 5.0);
  // Zu schnelle Easy-Pace (5:20-5:50) wird konservativ auf 5:55–6:25 min/km korrigiert!
  assert.equal(easyFix.targetPaceRange, '5:55–6:25 min/km');
  assert.ok(
    easyFix.targetDurationMin >= 30 && easyFix.targetDurationMin <= 32,
    `Erwartet 30–32 Min. statt ${easyFix.targetDurationMin} Min.`
  );
  assert.equal(easyFix.wasAdjusted, true);
  assert.equal(
    isWorkoutMathConsistent({
      workoutType: 'easy_run',
      targetDistanceKm: easyFix.targetDistanceKm,
      targetDurationMin: easyFix.targetDurationMin,
      targetPaceRange: easyFix.targetPaceRange,
    }).consistent,
    true
  );

  const longFix = reconcileWorkoutMath({
    workoutType: 'long_run',
    targetDistanceKm: 8.0,
    targetDurationMin: 42,
    targetPaceRange: '5:30-6:00 min/km',
    avgRunPaceSecPerKm: 323,
  });
  assert.equal(longFix.targetDistanceKm, 8.0);
  // Zu schnelle Long-Run-Pace (5:30-6:00) wird konservativ auf 6:00–6:30 min/km korrigiert!
  assert.equal(longFix.targetPaceRange, '6:00–6:30 min/km');
  assert.ok(
    longFix.targetDurationMin >= 48 && longFix.targetDurationMin <= 52,
    `Erwartet 48–52 Min. statt ${longFix.targetDurationMin} Min.`
  );
  assert.equal(longFix.wasAdjusted, true);

  // Krafttraining und Ruhetag erhalten niemals Laufdistanz oder Zielpace
  const strengthFix = reconcileWorkoutMath({
    workoutType: 'strength',
    targetDistanceKm: 4.0,
    targetDurationMin: 45,
    targetPaceRange: '5:30 min/km',
    avgRunPaceSecPerKm: 323,
  });
  assert.equal(strengthFix.targetDistanceKm, 0);
  assert.equal(strengthFix.targetDurationMin, 45);
  assert.equal(strengthFix.targetPaceRange, 'Kein Tempo-Ziel');

  // Ohne echte Strava-Pace werden keine numerischen min/km-Paces erfunden
  const noHistoryFix = reconcileWorkoutMath({
    workoutType: 'easy_run',
    targetDistanceKm: 5.0,
    targetDurationMin: 31,
    targetPaceRange: 'Lockeres Gespraechstempo',
    avgRunPaceSecPerKm: null,
  });
  assert.equal(noHistoryFix.targetPaceRange, 'Lockeres Gespraechstempo');
  assert.equal(parsePaceRangeSecPerKm(noHistoryFix.targetPaceRange), null);
});

test('Phase 10 Periodisierung: Konservativer 16-Wo-Block (17,7 km -> ehrlich begrenzt + Hinweis; 32 km -> voller Peak ohne alten 33,7-km-Deckel)', () => {
  // Fall A: Startbasis 17,7 km/Wo. ueber 16 Wochen -> strikt konservativ ohne kuenstliche Beschleunigung + transparenter Hinweis
  const fromLowBase = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: null,
      goalTargetTimeSec: null,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 17.7,
      runKmLast7Days: 18.0,
      longestRunKmLast8Weeks: 10.0,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 323, // 5:23 min/km
    },
    fitnessSignals: {
      vo2Max: 56,
      restingHrBpm: 43,
      trainingLoad: 472,
      strengthSessionsLast28Days: 6,
    },
    requestedWeeks: 16,
  });

  assert.equal(fromLowBase.totalWeeks, 16);
  assert.equal(fromLowBase.hasExplicitTargetTime, false);
  assert.equal(fromLowBase.targetRacePaceSecPerKm, null);
  assert.ok(fromLowBase.startingWeeklyKm >= 18 && fromLowBase.startingWeeklyKm <= 22.5);
  // Phase 10.9: Bei niedriger Ausgangsbasis (17,7 km/Wo., 8 Laeufe/28d) startet der Block schonend mit 3 Laeufen (W01-W04) und geht ab W05 auf 4 Laeufe ueber
  assert.equal(fromLowBase.weeks[0].targetRunDays, 3);
  assert.equal(fromLowBase.weeks[4].targetRunDays, 4);
  assert.ok(
    fromLowBase.warnings.some((w) => /konservativer Steigerung|Ausgangsbasis/i.test(w)),
    'Transparenter Hinweis bei begrenzter Aufbauzeit fehlt'
  );

  // Wettkampfwoche weist 42,195 km Marathon eindeutig aus
  const raceWeek = fromLowBase.weeks[fromLowBase.weeks.length - 1];
  assert.equal(raceWeek.weekType, 'race');
  assert.equal(raceWeek.raceDistanceKm, MARATHON_EXACT_DISTANCE_KM);
  assert.ok(raceWeek.targetWeeklyKm >= 51);
  assert.match(raceWeek.focusSummary, /42,195/);
  assert.match(raceWeek.focusSummary, /Marathon/i);

  // Fall B: Solide Marathon-Ausgangsbasis (32 km/Wo.) ueber 16 Wochen -> baut konservativ ueber 48+ km ohne kuenstlichen Deckel auf
  const fromSolidBase = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: null,
      goalTargetTimeSec: null,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 32.0,
      runKmLast7Days: 33.0,
      longestRunKmLast8Weeks: 16.0,
      runsLast28Days: 14,
      avgRunPaceSecPerKm: 330,
    },
    fitnessSignals: { vo2Max: 54, restingHrBpm: 46 },
    requestedWeeks: 16,
  });
  assert.ok(
    fromSolidBase.peakWeeklyKm >= 46 && fromSolidBase.peakWeeklyKm <= 60,
    `Solide Basis sollte konservativ 46–60 km Peak erreichen, erhalten: ${fromSolidBase.peakWeeklyKm}`
  );
});

test('Phase 10 Qualitaetspruefung: Erkennt 0-km-Laeufe, falsche Laufanzahl, Mathe-Widersprueche & erfundene HRV/Zielzeit', () => {
  const profile = {
    goalType: 'marathon' as const,
    goalTargetDate: null,
    goalTargetTimeSec: null,
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
  };
  const history = {
    avgWeeklyRunKm4Weeks: 17.7,
    runKmLast7Days: 18.0,
    longestRunKmLast8Weeks: 10.0,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323,
  };
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile,
    history,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472 },
    requestedWeeks: 16,
  });

  // countConcreteRunDays ignoriert 0-km-Lauf und Krafttraining
  assert.equal(
    countConcreteRunDays([
      { workoutType: 'easy_run', targetDistanceKm: 5.0 },
      { workoutType: 'recovery_run', targetDistanceKm: 0 },
      { workoutType: 'strength', targetDistanceKm: 0 },
      { workoutType: 'long_run', targetDistanceKm: 9.0 },
    ]),
    2
  );

  // Fehlerhafter Plan: nur 3 echte Laeufe + 0-km-Lauf + Mathefehler + erfundene HRV & Sub-4h
  const badValidation = validatePlanBeforeActivation({
    blueprint,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    daily: {
      workoutType: 'easy_run',
      intensity: 'low',
      targetDistanceKm: 5.0,
      targetDurationMin: 35, // Widerspruch!
      targetPaceRange: '5:20–5:50 min/km',
      summary: 'Bei einer HRV von 68 ms und Zielzeit Sub-4h passt heute ein ruhiger Lauf.',
      reasoning: ['Dein Recovery Score von 84% ist stark.'],
      dataLimitationsNote: 'Test',
    },
    weeklyPlan: {
      summary: 'Testplan',
      plannedWeeklyKm: 18.0,
      plannedRunDays: 4,
      days: [
        { date: '2026-11-27', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 5.0, targetDurationMin: 35, targetPaceRange: '5:20–5:50 min/km', notes: '' },
        { date: '2026-11-28', workoutType: 'strength', intensity: 'moderate', targetDistanceKm: 0, targetDurationMin: 45, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-11-29', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 8.0, targetDurationMin: 50, targetPaceRange: '5:30–6:00 min/km', notes: '' },
        { date: '2026-11-30', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-01', workoutType: 'tempo', intensity: 'high', targetDistanceKm: 5.0, targetDurationMin: 26, targetPaceRange: '5:05–5:20 min/km', notes: '' },
        { date: '2026-12-02', workoutType: 'recovery_run', intensity: 'low', targetDistanceKm: 0, targetDurationMin: 15, targetPaceRange: '5:45–6:10 min/km', notes: 'Optional' },
        { date: '2026-12-03', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
      ],
    },
  });

  assert.equal(badValidation.isValid, false);
  assert.equal(badValidation.checks.mathConsistent, false);
  assert.equal(badValidation.checks.concreteRunCountMatches, false);
  assert.equal(badValidation.checks.noFabricatedMetrics, false);

  // Sauberer, ausgewogener 3-Laeufe-Startplan (W01 bei 17,7 km Ausgangsbasis) besteht alle Pruefungen
  const goodValidation = validatePlanBeforeActivation({
    blueprint,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    daily: {
      workoutType: 'easy_run',
      intensity: 'low',
      targetDistanceKm: 5.1,
      targetDurationMin: 31,
      targetPaceRange: '5:55–6:25 min/km',
      summary: 'Lockerer Einstieg in Woche 1 auf Basis deiner Strava- und Amazfit-Daten.',
      reasoning: ['Ruhepuls 43 bpm und VO2max 56 zeigen eine gute aerobe Basis.'],
      dataLimitationsNote: 'HRV und Recovery Score liegen derzeit nicht vor.',
    },
    weeklyPlan: {
      summary: '3 echte Laufeinheiten in Woche 1 mit ausgewogenem Mix und klaren Ruhetagen.',
      plannedWeeklyKm: 20.2,
      plannedRunDays: 3,
      days: [
        { date: '2026-11-27', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 5.1, targetDurationMin: 31, targetPaceRange: '5:55–6:25 min/km', notes: 'Locker starten.' },
        { date: '2026-11-28', workoutType: 'strength', intensity: 'moderate', targetDistanceKm: 0, targetDurationMin: 45, targetPaceRange: 'Kein Tempo-Ziel', notes: 'Core & Beinstabilitaet.' },
        { date: '2026-11-29', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 10.0, targetDurationMin: 62, targetPaceRange: '6:00–6:30 min/km', notes: 'Ruhiger langer Lauf.' },
        { date: '2026-11-30', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: 'Vollstaendige Erholung.' },
        { date: '2026-12-01', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 5.1, targetDurationMin: 31, targetPaceRange: '5:55–6:25 min/km', notes: 'Lockerer Grundlagenlauf im Gespraechstempo.' },
        { date: '2026-12-02', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: 'Regeneration.' },
        { date: '2026-12-03', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: 'Erholung vor Woche 2.' },
      ],
    },
  });

  assert.equal(goodValidation.isValid, true, `Unerwartete Validierungsfehler: ${goodValidation.errors.join(' | ')}`);
  assert.equal(goodValidation.checks.weeklyKmMatchesSessions, true);
  assert.equal(goodValidation.checks.mathConsistent, true);
  assert.equal(goodValidation.checks.concreteRunCountMatches, true);
  assert.equal(goodValidation.checks.workoutMixBalanced, true);
  assert.equal(goodValidation.checks.recoveryWeeksDeloaded, true);
  assert.equal(goodValidation.checks.longRunProgressionPlausible, true);
  assert.equal(goodValidation.checks.taperDecreasing, true);
  assert.equal(goodValidation.checks.raceWeekUnambiguous, true);
  assert.equal(goodValidation.checks.noAbruptVolumeJumps, true);
  assert.equal(goodValidation.checks.noFabricatedMetrics, true);
});

// ============================================================================
// 6. PHASE 10.1: VIENNA CITY MARATHON 2027 (30.11.2026 – 18.04.2027, 20 WOCHEN)
// ============================================================================

test('Phase 10.1 Vienna City Marathon 2027: 20 volle Wochen (Mo 30.11.2026 – So 18.04.2027), 42,195 km, DST-sicher', () => {
  const blueprint = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27', // Freitag -> 3 Uebergangstage (27.-29.11.) vor Mo 30.11.2026
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18', // Sonntag, Vienna City Marathon 2027
      goalTargetTimeSec: null,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 17.7,
      runKmLast7Days: 18.0,
      longestRunKmLast8Weeks: 10.0,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 323, // 5:23 min/km
    },
    fitnessSignals: {
      vo2Max: 56,
      restingHrBpm: 43,
      trainingLoad: 472,
      strengthSessionsLast28Days: 6,
    },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // Exaktes Start-, End- und Wettkampfdatum
  assert.equal(blueprint.totalWeeks, 20);
  assert.equal(blueprint.weeks.length, 20);
  assert.equal(blueprint.startDate, '2026-11-30');
  assert.equal(getWeekdayDe(blueprint.startDate), 'Mo');
  assert.equal(blueprint.endDate, '2027-04-18');
  assert.equal(getWeekdayDe(blueprint.endDate), 'So');
  assert.equal(blueprint.raceDate, '2027-04-18');
  assert.equal(blueprint.eventName, 'Vienna City Marathon 2027');
  assert.equal(blueprint.hasExplicitTargetTime, false);
  assert.equal(blueprint.targetRacePaceSecPerKm, null);

  // Uebergangstage Fr 27.11. – So 29.11.2026 sauber getrennt
  assert.ok(blueprint.transitionPeriod !== null);
  assert.equal(blueprint.transitionPeriod!.startDate, '2026-11-27');
  assert.equal(blueprint.transitionPeriod!.endDate, '2026-11-29');
  assert.equal(blueprint.transitionPeriod!.dayCount, 3);

  // Alle 20 Wochen exakt 7 Tage (Mo–So), lueckenlos, keine Woche nach dem Marathon,
  // und immun gegen Europe/Vienna Sommerzeit-Umstellung am 28.03.2027!
  for (let i = 0; i < blueprint.weeks.length; i++) {
    const w = blueprint.weeks[i];
    assert.equal(w.weekNumber, i + 1);
    assert.equal(w.dayCount, 7, `Woche ${w.weekNumber} hat ${w.dayCount} statt 7 Tage`);
    assert.equal(getWeekdayDe(w.startDate), 'Mo', `Woche ${w.weekNumber} startet nicht am Montag (${w.startDate})`);
    assert.equal(getWeekdayDe(w.endDate), 'So', `Woche ${w.weekNumber} endet nicht am Sonntag (${w.endDate})`);
    assert.equal(diffDaysIso(w.endDate, w.startDate), 6);
    assert.ok(w.endDate <= '2027-04-18', `Woche ${w.weekNumber} liegt nach dem Wettkampftag`);
    if (i > 0) {
      assert.equal(
        diffDaysIso(w.startDate, blueprint.weeks[i - 1].endDate),
        1,
        `Luecke/Verschiebung zwischen Woche ${i} und Woche ${i + 1}`
      );
    }
  }

  // Sommerzeit-Woche (Mo 22.03. – So 28.03.2027, Woche 17) exakt ohne Datumsverschiebung!
  const dstWeek = blueprint.weeks.find((w) => w.startDate <= '2027-03-28' && w.endDate >= '2027-03-28')!;
  assert.equal(dstWeek.startDate, '2027-03-22');
  assert.equal(dstWeek.endDate, '2027-03-28');
  assert.equal(addDaysIso(dstWeek.endDate, 1), '2027-03-29');

  // Letzte Woche (Woche 20) exakt 12.04. – 18.04.2027 inkl. 42,195 km Vienna City Marathon
  const week20 = blueprint.weeks[19];
  assert.equal(week20.weekNumber, 20);
  assert.equal(week20.startDate, '2027-04-12');
  assert.equal(week20.endDate, '2027-04-18');
  assert.equal(week20.weekType, 'race');
  assert.equal(week20.phase, 'race');
  assert.equal(week20.raceDistanceKm, 42.195);
  assert.match(week20.focusSummary, /42,195 km/);
  assert.match(week20.focusSummary, /18\.04\.2027/);

  // Auch ohne requestedWeeks (default) richtet goalTargetDate 2027-04-18 exakt auf 30.11.–18.04. aus!
  const autoAligned = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: null,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 17.7,
      runKmLast7Days: 18.0,
      longestRunKmLast8Weeks: 10.0,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 323,
    },
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472 },
  });
  assert.equal(autoAligned.totalWeeks, 20);
  assert.equal(autoAligned.startDate, '2026-11-30');
  assert.equal(autoAligned.endDate, '2027-04-18');
});

test('Phase 10.1 Qualitaetspruefung: Besteht fuer VCM 2027 & blockiert falsches Enddatum / Woche nach Marathon', () => {
  const profile = {
    goalType: 'marathon' as const,
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: null,
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
  };
  const history = {
    avgWeeklyRunKm4Weeks: 17.7,
    runKmLast7Days: 18.0,
    longestRunKmLast8Weeks: 10.0,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323,
  };
  const vcmBlueprint = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile,
    history,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // Woche 1 (Mo 30.11. – So 06.12.2026) mit 3 echten Laeufen (gestufter 3->4-Einstieg) + Uebergangs-daily am Fr 27.11.
  const vcmReport = validatePlanBeforeActivation({
    blueprint: vcmBlueprint,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    daily: {
      workoutType: 'easy_run',
      intensity: 'low',
      targetDistanceKm: 5.1,
      targetDurationMin: 31,
      targetPaceRange: '5:55–6:25 min/km',
      summary: 'Lockerer Uebergangslauf vor Start des 20-Wochen-Blocks am Montag, 30.11.2026.',
      reasoning: ['Gute Vorbereitung ohne Ueberlastung.'],
      dataLimitationsNote: 'HRV und Recovery Score liegen nicht vor.',
    },
    weeklyPlan: {
      summary: 'Woche 1 startet am 30.11.2026 mit 3 konkreten Laeufen.',
      plannedWeeklyKm: 20.2,
      plannedRunDays: 3,
      days: [
        { date: '2026-11-30', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 5.1, targetDurationMin: 31, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-01', workoutType: 'strength', intensity: 'moderate', targetDistanceKm: 0, targetDurationMin: 45, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-02', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 5.1, targetDurationMin: 31, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-03', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-04', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-05', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-06', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 10.0, targetDurationMin: 62, targetPaceRange: '6:00–6:30 min/km', notes: '' },
      ],
    },
  });

  assert.equal(vcmReport.isValid, true, `VCM-Pruefung fehlgeschlagen: ${vcmReport.errors.join(' | ')}`);
  assert.equal(vcmReport.checks.raceDateMatchesProfile, true);
  assert.equal(vcmReport.checks.finalWeekContainsRace, true);
  assert.equal(vcmReport.checks.marathonDistanceExact, true);
  assert.equal(vcmReport.checks.weeksChronologicalAndGapless, true);
  assert.equal(vcmReport.checks.taperEndsAtRaceDay, true);

  // Negativtest: Plan endet einen Monat zu frueh (18.03.2027 statt 18.04.2027) -> MUSS blockiert werden!
  const wrongEndBlueprint = {
    ...vcmBlueprint,
    endDate: '2027-03-18',
    weeks: vcmBlueprint.weeks.map((w, idx) =>
      idx === 19 ? { ...w, endDate: '2027-03-18', raceDistanceKm: 42.0 } : w
    ),
  };
  const rejected = validatePlanBeforeActivation({
    blueprint: wrongEndBlueprint,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    daily: {
      workoutType: 'easy_run',
      intensity: 'low',
      targetDistanceKm: 4.5,
      targetDurationMin: 26,
      targetPaceRange: '5:35–6:00 min/km',
      summary: 'Test',
      reasoning: ['Test'],
      dataLimitationsNote: 'Test',
    },
    weeklyPlan: {
      summary: 'Test',
      plannedWeeklyKm: 21.0,
      plannedRunDays: 4,
      days: [
        { date: '2026-11-30', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 5.0, targetDurationMin: 29, targetPaceRange: '5:35–6:00 min/km', notes: '' },
        { date: '2026-12-01', workoutType: 'strength', intensity: 'moderate', targetDistanceKm: 0, targetDurationMin: 45, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-02', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 4.5, targetDurationMin: 27, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-03', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-04', workoutType: 'recovery_run', intensity: 'low', targetDistanceKm: 3.5, targetDurationMin: 21, targetPaceRange: '5:45–6:10 min/km', notes: '' },
        { date: '2026-12-05', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-06', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 8.0, targetDurationMin: 47, targetPaceRange: '5:40–6:05 min/km', notes: '' },
      ],
    },
  });
  assert.equal(rejected.isValid, false);
  assert.equal(rejected.checks.raceDateMatchesProfile, false);
  assert.equal(rejected.checks.marathonDistanceExact, false);
});

test('Phase 10.2 Feinschaerfung: Blockiert 2,4-km-Alibi-Lauf, erlaubt Race-Shakeout, <=40% Early-LR, <=+3,5 km ab 40 km & konservative Ermuedungsreaktion', () => {
  // 1. Lauftyp-Mindestdistanzen: 2,4 km / 14 Min. wird in normalen Wochen blockiert, Shakeout in Race-Woche erlaubt
  assert.equal(getMinRunDistanceKm('easy_run', 'build'), 4.0);
  assert.equal(getMinRunDistanceKm('tempo', 'build'), 4.5);
  assert.equal(getMinRunDistanceKm('easy_run', 'race'), 2.5);

  const alibiRunCheck = isWorkoutMathConsistent(
    { workoutType: 'tempo', targetDistanceKm: 2.4, targetDurationMin: 14, targetPaceRange: '5:35–6:00 min/km' },
    'build'
  );
  assert.equal(alibiRunCheck.consistent, false);

  const raceShakeoutCheck = isWorkoutMathConsistent(
    { workoutType: 'easy_run', targetDistanceKm: 2.8, targetDurationMin: 16, targetPaceRange: '5:35–6:00 min/km' },
    'race'
  );
  assert.equal(raceShakeoutCheck.consistent, true);

  // 2. 20-Wochen-VCM-Block pruefen: Woche 1-4 Long Run <= 40 %, Steigerung ab 40 km <= +3,5 km, Wettkampfwoche Shakeout 9,5-12 km
  const normalBp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: null,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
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

  // Woche 1-4: Bei 3-Laeufe-Einstieg Long-Run-Anteil <= 51 % (erhaelt Long-Run-Basis ohne Detraining); bei >=4 Laeufen <= 40 %
  for (const w of normalBp.weeks.slice(0, 4)) {
    const share = w.targetLongRunKm / w.targetWeeklyKm;
    const cap = w.targetRunDays <= 3 ? 0.51 : 0.405;
    assert.ok(
      share <= cap,
      `Woche ${w.weekNumber}: Long-Run-Anteil ${(share * 100).toFixed(1)}% ueberschreitet ${(cap * 100).toFixed(0)} %`
    );
  }

  // Steigerung ab 40 km/Woche strikt <= +3,5 km/Woche
  let prevBuildKm: number | null = null;
  for (const w of normalBp.weeks) {
    if (w.weekType === 'build' || w.weekType === 'peak') {
      if (prevBuildKm !== null && prevBuildKm >= 40) {
        assert.ok(
          w.targetWeeklyKm - prevBuildKm <= 3.55,
          `Woche ${w.weekNumber}: Steigerung ab 40 km (${prevBuildKm} -> ${w.targetWeeklyKm}) > 3,5 km`
        );
      }
      prevBuildKm = w.targetWeeklyKm;
    }
  }

  // Wettkampfwoche: Shakeout-Umfang ca. 10-12 km + 42,195 km Marathon
  const raceWeek = normalBp.weeks[19];
  assert.ok(
    typeof raceWeek.preRaceTrainingKm === 'number' &&
      raceWeek.preRaceTrainingKm >= 9.5 &&
      raceWeek.preRaceTrainingKm <= 12.0,
    `Wettkampfwoche Vorbereitungslaeufe ausserhalb 9,5-12 km: ${raceWeek.preRaceTrainingKm}`
  );
  assert.equal(raceWeek.raceDistanceKm, 42.195);

  // 3. Reale Ermuedung / Beschwerden (Amazfit Schlaf/Stress oder Profilhinweis) -> spuerbar konservativer!
  const cautiousBp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: null,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 17.7,
      runKmLast7Days: 18.0,
      longestRunKmLast8Weeks: 10.0,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 323,
    },
    fitnessSignals: {
      vo2Max: 56,
      restingHrBpm: 43,
      latestRestingHrBpm: 49,
      avgRestingHrBpm7d: 43,
      avgSleepMinutes7d: 365,
      avgStress7d: 58,
      profileNotes: 'Linkes Knie leicht schonen',
    },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  assert.ok(
    cautiousBp.peakWeeklyKm < normalBp.peakWeeklyKm - 5,
    `Konservativer Plan (${cautiousBp.peakWeeklyKm}) muss deutlich unter Normalplan (${normalBp.peakWeeklyKm}) bleiben`
  );
  assert.ok(
    cautiousBp.warnings.some((w) => /Konservativere Aufbauplanung/i.test(w)),
    'Warnhinweis zur konservativeren Planung bei Beschwerden/Ermuedung fehlt'
  );
});

test('Phase 10.3 Doppel-Referenz-Uebergaenge: W04->W05, W08->W09, W12->W13, W16->W17 konservativ begrenzt & Validator blockiert Spruenge', () => {
  const profile = {
    goalType: 'marathon' as const,
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: null,
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
  };
  const history = {
    avgWeeklyRunKm4Weeks: 17.7,
    runKmLast7Days: 18.0,
    longestRunKmLast8Weeks: 10.0,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323,
  };
  const bp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile,
    history,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // Alle 4 Uebergaenge nach Regenerationswochen explizit pruefen:
  // W04->W05 (vs W03), W08->W09 (vs W07), W12->W13 (vs W11), W15->W16 (vs W14) + sanfter Peak W16->W17!
  const transitions: { prevBuildIdx: number; recIdx: number; reentryIdx: number; label: string }[] = [
    { prevBuildIdx: 2, recIdx: 3, reentryIdx: 4, label: 'W04->W05' },
    { prevBuildIdx: 6, recIdx: 7, reentryIdx: 8, label: 'W08->W09' },
    { prevBuildIdx: 10, recIdx: 11, reentryIdx: 12, label: 'W12->W13' },
    { prevBuildIdx: 13, recIdx: 14, reentryIdx: 15, label: 'W15->W16' },
  ];

  for (const t of transitions) {
    const prevBuild = bp.weeks[t.prevBuildIdx];
    const rec = bp.weeks[t.recIdx];
    const reentry = bp.weeks[t.reentryIdx];

    assert.equal(rec.weekType, 'recovery', `${t.label}: Woche ${rec.weekNumber} muss Regeneration sein`);

    // 1. Echter Deload in der Regenerationswoche (<= 0,85) OHNE versteckte Einzellauf-Spitze!
    assert.ok(rec.targetWeeklyKm <= prevBuild.targetWeeklyKm * 0.85, `${t.label}: Deload zu schwach`);
    assert.ok(rec.targetLongRunKm <= prevBuild.targetLongRunKm * 0.85, `${t.label}: Long-Run-Deload zu schwach`);
    const recOtherAvg = (rec.targetWeeklyKm - rec.targetLongRunKm) / (rec.targetRunDays - 1);
    const prevOtherAvg = (prevBuild.targetWeeklyKm - prevBuild.targetLongRunKm) / (prevBuild.targetRunDays - 1);
    assert.ok(
      recOtherAvg <= prevOtherAvg + 0.05,
      `${t.label}: Versteckte Einzellauf-Spitze in Regeneration (${recOtherAvg.toFixed(1)} vs ${prevOtherAvg.toFixed(1)} km)`
    );

    // 2. Kein großer Belastungssprung gegenueber der unmittelbar vorherigen Regenerationswoche (Phase 10.9b entschaerft)!
    const kmJumpVsRec = Math.round((reentry.targetWeeklyKm - rec.targetWeeklyKm) * 10) / 10;
    const kmPctVsRec = kmJumpVsRec / rec.targetWeeklyKm;
    assert.ok(
      kmJumpVsRec <= 7.05 && kmPctVsRec <= 0.222,
      `${t.label}: Zu großer Wochen-km-Sprung nach Regeneration (+${kmJumpVsRec} km / ${(kmPctVsRec * 100).toFixed(1)}%)`
    );

    const lrJumpVsRec = Math.round((reentry.targetLongRunKm - rec.targetLongRunKm) * 10) / 10;
    const lrPctVsRec = lrJumpVsRec / rec.targetLongRunKm;
    assert.ok(
      lrJumpVsRec <= 4.05 && lrPctVsRec <= 0.238,
      `${t.label}: Zu großer Long-Run-Sprung nach Regeneration (+${lrJumpVsRec} km / ${(lrPctVsRec * 100).toFixed(1)}%)`
    );

    // 3. Regenerationswoche umgeht NICHT die Steigerungsgrenze gegenueber letzter Belastungswoche!
    assert.ok(
      reentry.targetWeeklyKm <= prevBuild.targetWeeklyKm * 1.036 + 0.05 &&
        reentry.targetWeeklyKm <= prevBuild.targetWeeklyKm + 1.55,
      `${t.label}: Wiedereinstieg (${reentry.targetWeeklyKm} km) springt ueber letzte Belastungswoche (${prevBuild.targetWeeklyKm} km)`
    );
    assert.ok(
      reentry.targetLongRunKm <= prevBuild.targetLongRunKm + 1.35,
      `${t.label}: Long Run (${reentry.targetLongRunKm} km) springt ueber letzte Belastungswoche (${prevBuild.targetLongRunKm} km)`
    );
  }

  // W16 -> W17 ist ein sanfter Aufbau -> Peak-Uebergang (< +10 % & <= +3,5 km Umfang, <= +2,55 km LR)
  const w16 = bp.weeks[15];
  const w17 = bp.weeks[16];
  assert.equal(w16.weekType, 'build');
  assert.equal(w17.weekType, 'peak');
  assert.ok(w17.targetWeeklyKm <= w16.targetWeeklyKm * 1.096 + 0.05, `W16->W17 zu steil: ${w16.targetWeeklyKm} -> ${w17.targetWeeklyKm}`);
  assert.ok(w17.targetWeeklyKm - w16.targetWeeklyKm <= 3.55, `W16->W17 ab 40 km zu steil: ${w16.targetWeeklyKm} -> ${w17.targetWeeklyKm}`);
  assert.ok(w17.targetLongRunKm <= w16.targetLongRunKm + 2.55, `W16->W17 LR zu steil: ${w16.targetLongRunKm} -> ${w17.targetLongRunKm}`);

  // 4. Konservativ, mathematisch exakt aufgebaute Spitzenwoche (~43–48 km) & Long Run (~22–26 km)
  const maxTrainingLr = Math.max(
    ...bp.weeks.filter((w) => w.weekType !== 'race').map((w) => w.targetLongRunKm)
  );
  assert.ok(
    bp.peakWeeklyKm >= 43.0 && bp.peakWeeklyKm <= 48.0,
    `Erwartet realistische Marathon-Spitzenwoche 43,0–48,0 km, erhalten: ${bp.peakWeeklyKm}`
  );
  assert.ok(
    maxTrainingLr >= 20.0 && maxTrainingLr <= 26.5,
    `Erwartet realistischen Spitzen-Long-Run 20,0–26,5 km, erhalten: ${maxTrainingLr}`
  );
  assert.ok(
    bp.warnings.some((w) =>
      /Orientierungswert|Pflichtziel|reduziert der Coach|Transparenter Belastungshinweis/i.test(w)
    ),
    'Transparenter Orientierungs-/Belastungshinweis fuer Spitzenumfang fehlt'
  );

  // 5. Validator erkennt & blockiert manipulierten +15-km-Sprung bei W16->W17!
  const badJumpBp = {
    ...bp,
    weeks: bp.weeks.map((w, idx) =>
      idx === 16 ? { ...w, targetWeeklyKm: w.targetWeeklyKm + 10.0, targetLongRunKm: w.targetLongRunKm + 6.0 } : w
    ),
  };
  const rejected = validatePlanBeforeActivation({
    blueprint: badJumpBp,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    daily: {
      workoutType: 'easy_run',
      intensity: 'low',
      targetDistanceKm: 4.5,
      targetDurationMin: 26,
      targetPaceRange: '5:35–6:00 min/km',
      summary: 'Test',
      reasoning: ['Test'],
      dataLimitationsNote: 'Test',
    },
    weeklyPlan: {
      summary: 'Test',
      plannedWeeklyKm: 21.0,
      plannedRunDays: 4,
      days: [
        { date: '2026-11-30', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 4.5, targetDurationMin: 26, targetPaceRange: '5:35–6:00 min/km', notes: '' },
        { date: '2026-12-01', workoutType: 'strength', intensity: 'moderate', targetDistanceKm: 0, targetDurationMin: 45, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-02', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 4.5, targetDurationMin: 27, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-03', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-04', workoutType: 'recovery_run', intensity: 'low', targetDistanceKm: 4.0, targetDurationMin: 24, targetPaceRange: '5:45–6:10 min/km', notes: '' },
        { date: '2026-12-05', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-06', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 8.0, targetDurationMin: 47, targetPaceRange: '5:40–6:05 min/km', notes: '' },
      ],
    },
  });
  assert.equal(rejected.isValid, false);
  assert.equal(rejected.checks.noAbruptVolumeJumps, false);
  assert.equal(rejected.checks.longRunProgressionPlausible, false);
});

test('Phase 10.4 Vollstaendigkeits-Audit: Hohe Spruenge, schwacher Deload, Ermuedung/reduzierter Peak & verpasste Einheiten', () => {
  const profile = {
    goalType: 'marathon' as const,
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: null,
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
  };
  const history = {
    avgWeeklyRunKm4Weeks: 17.7,
    runKmLast7Days: 18.0,
    longestRunKmLast8Weeks: 10.0,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323,
  };

  const validWeek1Payload = {
    daily: {
      workoutType: 'easy_run' as const,
      intensity: 'low' as const,
      targetDistanceKm: 5.1,
      targetDurationMin: 31,
      targetPaceRange: '5:55–6:25 min/km',
      summary: 'Lockerer Uebergangslauf vor Blockstart.',
      reasoning: ['Gute Vorbereitung.'],
      dataLimitationsNote: 'HRV und Recovery Score nicht verfuegbar.',
    },
    weeklyPlan: {
      summary: 'Ausgewogene Woche 1 ab 30.11.2026 mit 3 konkreten Laeufen.',
      plannedWeeklyKm: 20.2,
      plannedRunDays: 3,
      days: [
        { date: '2026-11-30', workoutType: 'easy_run' as const, intensity: 'low' as const, targetDistanceKm: 5.1, targetDurationMin: 31, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-01', workoutType: 'strength' as const, intensity: 'moderate' as const, targetDistanceKm: 0, targetDurationMin: 45, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-02', workoutType: 'easy_run' as const, intensity: 'low' as const, targetDistanceKm: 5.1, targetDurationMin: 31, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-03', workoutType: 'rest' as const, intensity: 'rest' as const, targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-04', workoutType: 'rest' as const, intensity: 'rest' as const, targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-05', workoutType: 'rest' as const, intensity: 'rest' as const, targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-06', workoutType: 'long_run' as const, intensity: 'moderate' as const, targetDistanceKm: 10.0, targetDurationMin: 62, targetPaceRange: '6:00–6:30 min/km', notes: '' },
      ],
    },
  };

  // 1. Reduzierte Spitzenwoche bei realen Amazfit-Ermuedungssignalen & Profilhinweis besteht Validator komplett!
  const fatiguedBp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-27',
    planScope: 'marathon_block',
    profile,
    history,
    fitnessSignals: {
      vo2Max: 56,
      restingHrBpm: 43,
      latestRestingHrBpm: 49,
      avgRestingHrBpm7d: 43,
      avgSleepMinutes7d: 360,
      avgStress7d: 60,
      profileNotes: 'Achillessehne leicht schonen',
    },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });
  const fatiguedValidation = validatePlanBeforeActivation({
    blueprint: fatiguedBp,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    ...validWeek1Payload,
  });
  assert.equal(
    fatiguedValidation.isValid,
    true,
    `Reduzierter Ermuedungsplan unerwartet abgelehnt: ${fatiguedValidation.errors.join(' | ')}`
  );
  assert.ok(fatiguedBp.peakWeeklyKm < 34, `Erwartet deutlich reduzierten Peak (<34 km), erhalten: ${fatiguedBp.peakWeeklyKm}`);

  // 2. Ungewoehnlich hoher regulaerer Belastungssprung (W05 -> W06 +8 km) wird blockiert
  const spikeBp = {
    ...fatiguedBp,
    weeks: fatiguedBp.weeks.map((w, idx) =>
      idx === 5 ? { ...w, targetWeeklyKm: w.targetWeeklyKm + 8.0 } : w
    ),
  };
  const spikeReport = validatePlanBeforeActivation({
    blueprint: spikeBp,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    ...validWeek1Payload,
  });
  assert.equal(spikeReport.isValid, false);
  assert.equal(spikeReport.checks.noAbruptVolumeJumps, false);

  // 3. Zu schwache Regenerationswoche (W04 nur -4 % statt echter Entlastung) wird blockiert
  const weakDeloadBp = {
    ...fatiguedBp,
    weeks: fatiguedBp.weeks.map((w, idx) =>
      idx === 3
        ? {
            ...w,
            targetWeeklyKm: fatiguedBp.weeks[2].targetWeeklyKm * 0.96,
            targetLongRunKm: fatiguedBp.weeks[2].targetLongRunKm * 0.96,
          }
        : w
    ),
  };
  const weakDeloadReport = validatePlanBeforeActivation({
    blueprint: weakDeloadBp,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    ...validWeek1Payload,
  });
  assert.equal(weakDeloadReport.isValid, false);
  assert.equal(weakDeloadReport.checks.recoveryWeeksDeloaded, false);

  // 4. Verpasste Einheit loest konservativen missed_session-Trigger aus & blockiert Nachholen von km
  const weekSessions: PlanSessionSnapshot[] = [
    makeSession({ id: 'm1', sessionDate: '2026-12-01', workoutType: 'tempo', intensity: 'high', targetDistanceKm: 5.0, targetDurationMin: 26, status: 'open' }),
    makeSession({ id: 'm2', sessionDate: '2026-12-02', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, status: 'rest' }),
    makeSession({ id: 'm3', sessionDate: '2026-12-03', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 4.5, targetDurationMin: 26, status: 'open' }),
    makeSession({ id: 'm4', sessionDate: '2026-12-04', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, status: 'open' }),
    makeSession({ id: 'm5', sessionDate: '2026-12-05', workoutType: 'recovery_run', intensity: 'low', targetDistanceKm: 4.0, targetDurationMin: 24, status: 'open' }),
    makeSession({ id: 'm6', sessionDate: '2026-12-06', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 8.0, targetDurationMin: 47, status: 'open' }),
  ];
  const missedEval = evaluatePlanSessions(
    weekSessions,
    [],
    { isConnected: true, lastSyncAt: '2026-12-02T10:00:00.000Z', lastSyncStatus: 'success' },
    '2026-12-02'
  );
  assert.equal(missedEval.missedCount, 1);
  assert.equal(missedEval.missedKeySessionCount, 1);

  const noFatigue = analyzeAmazfitFatigueSignals([], '2026-12-02', null);
  const trigger = decideAdaptationTrigger(missedEval, noFatigue, true);
  assert.equal(trigger.shouldProposeAdaptation, true);
  assert.equal(trigger.triggerType, 'missed_session');

  // Versuch, die verpassten 5 km auf m3 aufzuschlagen (4,5 -> 9,5 km) -> strikt blockiert!
  const updatedSessions = weekSessions.map((s) =>
    s.id === 'm1' ? { ...s, status: 'missed' as const, planLocked: true } : s
  );
  const catchupAttempt = validateAdaptationProposal({
    todayVienna: '2026-12-02',
    weekSessions: updatedSessions,
    originalWeekTargetKm: 21.5,
    runsPerWeek: 4,
    avgWeeklyRunKm4Weeks: 17.7,
    longestRunKmLast8Weeks: 10.0,
    triggerType: 'missed_session',
    candidateChanges: [
      {
        sessionId: 'm3',
        sessionDate: '2026-12-03',
        after: {
          title: 'Nachgeholter Lauf',
          workoutType: 'easy_run',
          workoutTypeLabel: 'Grundlagenlauf',
          intensity: 'low',
          targetDurationMin: 55,
          targetDistanceKm: 9.5,
          targetPaceRange: '5:35–6:00 min/km',
          targetHrHint: null,
          notes: null,
        },
        changeSummary: 'Verpassten Lauf nachgeholt',
        reason: 'Sollte durch Guardrail blockiert werden.',
      },
    ],
  });
  assert.equal(catchupAttempt.isValid, false);
  assert.equal(catchupAttempt.safetyChecks.noMissedKmCatchupOverflow, false);
});

test('Phase 10.2 Deterministische Wochen-Adaption: 2+ verpasste Wochen, 1 verpasste Woche, unsicherer Sync, Zusatzlaeufe & Ermuedung', () => {
  const plannedWeek7 = {
    weekNumber: 7,
    phase: 'build' as const,
    weekType: 'build' as const,
    targetWeeklyKm: 36.0,
    targetRunDays: 4,
    targetLongRunKm: 18.0,
    focusSummary: 'Aufbauphase Woche 7',
  };
  const noFatigue = analyzeAmazfitFatigueSignals([], '2027-01-11', null);

  // 1. Zwei komplett ausgefallene Wochen (Krankheit / lange Pause) -> sicherer Wiedereinstieg!
  const after2MissedWeeks = computeAdaptedNewWeekTargets({
    plannedWeek: plannedWeek7,
    previousWeeks: [
      { weekNumber: 4, weekType: 'recovery', targetWeeklyKm: 24, targetRunDays: 3, targetLongRunKm: 10, completedRunSessions: 3, missedSessions: 0, uncertainPastSessions: 0, actualRunKm: 23.5, unplannedRunKm: 0, longestActualRunKm: 10, stravaSyncConfirmed: true },
      { weekNumber: 5, weekType: 'build', targetWeeklyKm: 30, targetRunDays: 4, targetLongRunKm: 14, completedRunSessions: 0, missedSessions: 4, uncertainPastSessions: 0, actualRunKm: 0, unplannedRunKm: 0, longestActualRunKm: 0, stravaSyncConfirmed: true },
      { weekNumber: 6, weekType: 'build', targetWeeklyKm: 33, targetRunDays: 4, targetLongRunKm: 16, completedRunSessions: 0, missedSessions: 4, uncertainPastSessions: 0, actualRunKm: 0, unplannedRunKm: 0, longestActualRunKm: 0, stravaSyncConfirmed: true },
    ],
    fatigueAnalysis: noFatigue,
  });
  assert.equal(after2MissedWeeks.mode, 'multi_week_pause_return');
  assert.equal(after2MissedWeeks.consecutiveMissedWeeks, 2);
  assert.ok(after2MissedWeeks.targetWeeklyKm <= 22.0, `Wiedereinstieg zu hoch: ${after2MissedWeeks.targetWeeklyKm}`);
  assert.ok(after2MissedWeeks.targetLongRunKm <= 10.0, `Wiedereinstieg-LR zu hoch: ${after2MissedWeeks.targetLongRunKm}`);
  assert.ok(after2MissedWeeks.targetRunDays <= 3);
  assert.equal(after2MissedWeeks.allowQualityWorkouts, false);
  assert.equal(after2MissedWeeks.maxAllowedIntensity, 'low');

  // Safety-Cap-Enforcement kappt aggressiven Gemini-Entwurf (36 km + Intervalle) zwingend herunter!
  const capped = enforceNewWeekSafetyCaps({
    days: [
      { sessionDate: '2027-01-11', weekday: 'Mo', title: 'Intervalle', workoutType: 'intervals', workoutTypeLabel: 'Intervalle', intensity: 'high', targetDurationMin: 40, targetDistanceKm: 8.0, targetPaceRange: '5:00 min/km', targetHrHint: null, notes: null },
      { sessionDate: '2027-01-12', weekday: 'Di', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', targetHrHint: null, notes: null },
      { sessionDate: '2027-01-13', weekday: 'Mi', title: 'Dauerlauf', workoutType: 'easy_run', workoutTypeLabel: 'Grundlagenlauf', intensity: 'moderate', targetDurationMin: 50, targetDistanceKm: 9.0, targetPaceRange: '5:35 min/km', targetHrHint: null, notes: null },
      { sessionDate: '2027-01-14', weekday: 'Do', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', targetHrHint: null, notes: null },
      { sessionDate: '2027-01-15', weekday: 'Fr', title: 'Tempolauf', workoutType: 'tempo', workoutTypeLabel: 'Tempolauf', intensity: 'high', targetDurationMin: 35, targetDistanceKm: 7.0, targetPaceRange: '5:10 min/km', targetHrHint: null, notes: null },
      { sessionDate: '2027-01-16', weekday: 'Sa', title: 'Ruhetag', workoutType: 'rest', workoutTypeLabel: 'Ruhetag', intensity: 'rest', targetDurationMin: 0, targetDistanceKm: 0, targetPaceRange: 'Kein Tempo-Ziel', targetHrHint: null, notes: null },
      { sessionDate: '2027-01-17', weekday: 'So', title: 'Langer Lauf', workoutType: 'long_run', workoutTypeLabel: 'Langer Lauf', intensity: 'moderate', targetDurationMin: 95, targetDistanceKm: 16.0, targetPaceRange: '5:55 min/km', targetHrHint: null, notes: null },
    ],
    adaptedTargets: after2MissedWeeks,
    avgRunPaceSecPerKm: 323,
    weekType: 'build',
  });
  assert.equal(capped.wasCapped, true);
  const cappedTotalKm = Math.round(capped.days.reduce((s, d) => s + d.targetDistanceKm, 0) * 10) / 10;
  assert.ok(cappedTotalKm <= after2MissedWeeks.maxAllowedWeeklyKm, `Gekappte km (${cappedTotalKm}) > Cap (${after2MissedWeeks.maxAllowedWeeklyKm})`);
  assert.equal(capped.days.some((d) => d.workoutType === 'intervals' || d.workoutType === 'tempo'), false);
  assert.equal(capped.days.some((d) => d.intensity === 'high' || d.intensity === 'moderate'), false);

  // 2. Unsicherer Strava-Sync in Vorwoche -> KEINE Strafreduktion als verpasste Woche!
  const withUncertainSync = computeAdaptedNewWeekTargets({
    plannedWeek: plannedWeek7,
    previousWeeks: [
      { weekNumber: 6, weekType: 'build', targetWeeklyKm: 33, targetRunDays: 4, targetLongRunKm: 16, completedRunSessions: 0, missedSessions: 0, uncertainPastSessions: 4, actualRunKm: 0, unplannedRunKm: 0, longestActualRunKm: 0, stravaSyncConfirmed: false },
    ],
    fatigueAnalysis: noFatigue,
  });
  assert.equal(withUncertainSync.mode, 'sync_uncertain_hold');
  assert.equal(withUncertainSync.consecutiveMissedWeeks, 0);
  assert.equal(withUncertainSync.targetWeeklyKm, 33.0);

  // 3. Ungeplante Zusatzlaeufe / hoehere reale Vorwochenbelastung -> kein weiteres Hochschaukeln!
  const withUnplannedLoad = computeAdaptedNewWeekTargets({
    plannedWeek: plannedWeek7,
    previousWeeks: [
      { weekNumber: 6, weekType: 'build', targetWeeklyKm: 30, targetRunDays: 4, targetLongRunKm: 14, completedRunSessions: 5, missedSessions: 0, uncertainPastSessions: 0, actualRunKm: 39.5, unplannedRunKm: 8.5, longestActualRunKm: 15, stravaSyncConfirmed: true },
    ],
    fatigueAnalysis: noFatigue,
  });
  assert.equal(withUnplannedLoad.mode, 'higher_actual_load_guard');
  assert.ok(withUnplannedLoad.targetWeeklyKm <= 31.5, `Nach Zusatzlaeufen zu hoher Anstieg: ${withUnplannedLoad.targetWeeklyKm}`);

  // 4. Reale Amazfit-Ermuedung (Ruhepuls +7 bpm & Schlaf < 5,5 Std., ohne HRV) reduziert Umfang & Intensitaet
  const strongFatigue = analyzeAmazfitFatigueSignals(
    [
      { metricDate: '2027-01-11', restingHrBpm: 50, sleepTotalMinutes: 315, sleepScore: 54, stressAvg: 58, spo2AvgPct: 97, spo2SampleCount: 10, trainingLoad: 120, hrvRmssdMs: null },
      { metricDate: '2027-01-10', restingHrBpm: 43, sleepTotalMinutes: 460, sleepScore: 84, stressAvg: 26, spo2AvgPct: 97, spo2SampleCount: 10, trainingLoad: 95, hrvRmssdMs: null },
      { metricDate: '2027-01-09', restingHrBpm: 43, sleepTotalMinutes: 455, sleepScore: 82, stressAvg: 28, spo2AvgPct: 97, spo2SampleCount: 10, trainingLoad: 92, hrvRmssdMs: null },
      { metricDate: '2027-01-08', restingHrBpm: 42, sleepTotalMinutes: 470, sleepScore: 86, stressAvg: 24, spo2AvgPct: 98, spo2SampleCount: 10, trainingLoad: 90, hrvRmssdMs: null },
      { metricDate: '2027-01-07', restingHrBpm: 43, sleepTotalMinutes: 465, sleepScore: 85, stressAvg: 25, spo2AvgPct: 97, spo2SampleCount: 10, trainingLoad: 94, hrvRmssdMs: null },
    ],
    '2027-01-11',
    null
  );
  assert.equal(strongFatigue.overallSeverity, 'strong');
  const withFatigue = computeAdaptedNewWeekTargets({
    plannedWeek: plannedWeek7,
    previousWeeks: [
      { weekNumber: 6, weekType: 'build', targetWeeklyKm: 33, targetRunDays: 4, targetLongRunKm: 16, completedRunSessions: 4, missedSessions: 0, uncertainPastSessions: 0, actualRunKm: 33.2, unplannedRunKm: 0, longestActualRunKm: 16, stravaSyncConfirmed: true },
    ],
    fatigueAnalysis: strongFatigue,
  });
  assert.equal(withFatigue.mode, 'fatigue_conservative');
  assert.ok(withFatigue.targetWeeklyKm <= 29.0);
  assert.equal(withFatigue.allowQualityWorkouts, false);
  assert.equal(withFatigue.maxAllowedIntensity, 'low');
});

test('Phase 10.2 A-/B-/C-Zielbewertung: VCM 3:50:00 (W1 vs. W10 Marathontempo) & unrealistische Zielzeit ehrlich abgewiesen', () => {
  // 1. VCM 2027 Startzustand (Woche 1): 3:50:00 (13800 s -> 5:27/km) als ambitioniertes A-Ziel unter Beobachtung
  const vcmWeek1 = evaluateMarathonGoalReadiness({
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: 13800, // 3:50:00
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 17.7,
      runKmLast7Days: 18.0,
      longestRunKmLast8Weeks: 10.0,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 323, // 5:23 min/km
    },
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43 },
    fatigueSeverity: 'none',
    weeksRemaining: 20,
    projectedPeakWeeklyKm: 46.4,
    projectedMaxLongRunKm: 26.0,
    currentWeekNumber: 1,
  });

  assert.equal(vcmWeek1.hasExplicitAGoal, true);
  assert.equal(vcmWeek1.aGoal!.targetTimeFormatted, '3:50:00');
  assert.equal(vcmWeek1.aGoal!.targetPaceFormatted, '5:27 min/km');
  assert.equal(vcmWeek1.aGoal!.status, 'ambitious_watch');
  assert.equal(vcmWeek1.aGoal!.recommendation, 'keep_as_stretch_goal');
  assert.equal(vcmWeek1.allowMarathonPaceWorkouts, false, 'In Woche 1 bei 17,7 km/Wo. noch keine harten MP-Bloecke!');
  // WICHTIG: Allein aus 5:23-Trainingspace & 17,7 km/Wo. KEIN B-Ziel-Zeitkorridor ableiten!
  assert.equal(vcmWeek1.bGoal.estimatedTimeRangeDe, null);
  assert.equal(vcmWeek1.bGoal.estimatedPaceRangeDe, null);
  assert.equal(vcmWeek1.bGoal.labelDe, 'Noch nicht zuverlässig bestimmbar');
  assert.match(vcmWeek1.bGoal.basisDe, /10-km- oder Halbmarathon-(?:Wettkampf)?ergebnis/i);
  assert.match(vcmWeek1.cGoal.labelDe, /Gesund und erfolgreich finishen/);

  // 2. Mitte des Aufbaus (Woche 10): Solider Umfang (35 km/Wo., 20 km LR) + echtes Halbmarathon-Ergebnis (1:52:00)
  //    -> Marathontempo 5:22–5:32 freigegeben UND belastbares B-Ziel abgeleitet!
  const vcmWeek10 = evaluateMarathonGoalReadiness({
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: 13800,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 35.0,
      runKmLast7Days: 36.5,
      longestRunKmLast8Weeks: 20.0,
      runsLast28Days: 16,
      avgRunPaceSecPerKm: 322,
    },
    fitnessSignals: { vo2Max: 57, restingHrBpm: 43 },
    raceBenchmarks: { recentHalfMarathonTimeSec: 6720 }, // 1:52:00
    fatigueSeverity: 'none',
    weeksRemaining: 11,
    projectedPeakWeeklyKm: 45.8,
    projectedMaxLongRunKm: 25.1,
    currentWeekNumber: 10,
  });
  assert.equal(vcmWeek10.allowMarathonPaceWorkouts, true);
  assert.equal(vcmWeek10.marathonPaceRangeDe, '5:22–5:32 min/km');
  assert.ok(vcmWeek10.bGoal.estimatedTimeRangeDe !== null, 'Mit HM-Ergebnis & Trainingsentwicklung muss B-Ziel ableitbar sein');
  assert.match(vcmWeek10.bGoal.basisDe, /1:52:00/);

  // 2b. Auch mit aktuellem 10-km-Ergebnis (48:00) + solider Entwicklung wird B-Ziel belastbar abgeleitet
  const vcmWith10k = evaluateMarathonGoalReadiness({
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: 13800,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 36.0,
      runKmLast7Days: 37.0,
      longestRunKmLast8Weeks: 20.0,
      runsLast28Days: 16,
      avgRunPaceSecPerKm: 325,
    },
    raceBenchmarks: { recent10kTimeSec: 2880 }, // 48:00
    weeksRemaining: 11,
    currentWeekNumber: 10,
  });
  assert.ok(vcmWith10k.bGoal.estimatedTimeRangeDe !== null);
  assert.match(vcmWith10k.bGoal.basisDe, /0:48:00/);

  // 3. Unrealistische Zielzeit bei unzureichender Entwicklung (3:15:00 bei 5:55/km & 18 km/Wo.) -> ehrlich abgewiesen!
  const unrealistic = evaluateMarathonGoalReadiness({
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: 11700, // 3:15:00 (4:37/km)
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 18.0,
      runKmLast7Days: 16.0,
      longestRunKmLast8Weeks: 10.0,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 355, // 5:55 min/km
    },
    fitnessSignals: { vo2Max: 44, restingHrBpm: 54 },
    fatigueSeverity: 'none',
    weeksRemaining: 10,
    currentWeekNumber: 11,
  });
  assert.equal(unrealistic.aGoal!.status, 'currently_unrealistic');
  assert.equal(unrealistic.aGoal!.recommendation, 'adjust');
  assert.equal(unrealistic.allowMarathonPaceWorkouts, false);

  // 4. Keine gesetzte Zielzeit -> niemals A-Ziel erfinden!
  const noTimeGoal = evaluateMarathonGoalReadiness({
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: null,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 17.7,
      runKmLast7Days: 18.0,
      longestRunKmLast8Weeks: 10.0,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 323,
    },
    weeksRemaining: 20,
  });
  assert.equal(noTimeGoal.hasExplicitAGoal, false);
  assert.equal(noTimeGoal.aGoal, null);
  assert.equal(noTimeGoal.allowMarathonPaceWorkouts, false);
});

test('Phase 10.2 Variante B Wettkampf-Erkennung & striktes B-Ziel: Strava workout_type=1, Filter & hoher Umfang ohne Wettkampf', () => {
  const today = '2026-11-27';

  // 0. normalizeStravaActivity speichert workout_type sauber in raw_summary (ohne DB-Migration)
  const normalizedRace = normalizeStravaActivity(
    'user-1',
    {
      id: 9001,
      name: 'Herbst-Halbmarathon',
      sport_type: 'Run',
      type: 'Run',
      workout_type: 1,
      start_date: '2026-10-04T08:00:00Z',
      moving_time: 6680,
      elapsed_time: 6720,
      distance: 21150,
      private: false,
      manual: false,
      trainer: false,
    },
    '2026-11-27T10:00:00Z'
  );
  assert.ok(normalizedRace !== null);
  assert.equal(parseStravaWorkoutTypeFromRawSummary(normalizedRace!.raw_summary), 1);

  const normalizedTraining = normalizeStravaActivity(
    'user-1',
    {
      id: 9002,
      name: 'Langer Trainingslauf 21 km',
      sport_type: 'Run',
      type: 'Run',
      workout_type: 2,
      start_date: '2026-11-15T08:00:00Z',
      moving_time: 7400,
      elapsed_time: 7500,
      distance: 21100,
      private: false,
      manual: false,
      trainer: false,
    },
    '2026-11-27T10:00:00Z'
  );
  assert.ok(normalizedTraining !== null);
  assert.equal(parseStravaWorkoutTypeFromRawSummary(normalizedTraining!.raw_summary), 2);

  // 1. Echter 10-km-Wettkampf (workoutType=1, 10,1 km, elapsedTimeSec=2880, vor 6 Wochen) -> erkannt!
  const real10k = extractVerifiedRaceBenchmarks(
    [
      {
        activityDate: '2026-10-18',
        sportType: 'Run',
        activityCategory: 'running',
        distanceM: 10120,
        elapsedTimeSec: 2880, // 48:00
        isManual: false,
        trainer: false,
        workoutType: 1,
      },
    ],
    today
  );
  assert.equal(real10k.recent10kTimeSec, 2880);
  assert.equal(real10k.recent10kDate, '2026-10-18');
  assert.equal(real10k.recentHalfMarathonTimeSec, null);

  // 2. Echter Halbmarathon (workoutType=1, 21,15 km, elapsedTimeSec=6720, vor 8 Wochen) -> erkannt!
  const realHm = extractVerifiedRaceBenchmarks(
    [
      {
        activityDate: '2026-10-04',
        sportType: 'Run',
        activityCategory: 'running',
        distanceM: 21150,
        elapsedTimeSec: 6720, // 1:52:00
        isManual: false,
        trainer: false,
        workoutType: 1,
      },
    ],
    today
  );
  assert.equal(realHm.recentHalfMarathonTimeSec, 6720);
  assert.equal(realHm.recentHalfMarathonDate, '2026-10-04');
  assert.equal(realHm.recent10kTimeSec, null);

  // 3 & 4. Normaler 10-km-Trainingslauf & normaler 21-km-Trainingslauf -> NIEMALS als Wettkampf erkannt!
  const normalTrainingRuns = extractVerifiedRaceBenchmarks(
    [
      {
        activityDate: '2026-11-20',
        sportType: 'Run',
        activityCategory: 'running',
        distanceM: 10050,
        elapsedTimeSec: 3100,
        isManual: false,
        trainer: false,
        workoutType: 0, // Standardlauf
      },
      {
        activityDate: '2026-11-18',
        sportType: 'Run',
        activityCategory: 'running',
        distanceM: 10020,
        elapsedTimeSec: 3000,
        isManual: false,
        trainer: false,
        workoutType: null, // Unmarkierter Lauf
      },
      {
        activityDate: '2026-11-15',
        sportType: 'Run',
        activityCategory: 'running',
        distanceM: 21100,
        elapsedTimeSec: 7200,
        isManual: false,
        trainer: false,
        workoutType: 2, // Langer Trainingslauf
      },
    ],
    today
  );
  assert.equal(normalTrainingRuns.recent10kTimeSec, null);
  assert.equal(normalTrainingRuns.recentHalfMarathonTimeSec, null);

  // 5. Zu alter Wettkampf (> 24 Wochen / 168 Tage) -> NICHT erkannt!
  const tooOldRace = extractVerifiedRaceBenchmarks(
    [
      {
        activityDate: '2026-05-20', // 191 Tage alt (> 168 Tage)
        sportType: 'Run',
        activityCategory: 'running',
        distanceM: 21100,
        elapsedTimeSec: 6600,
        isManual: false,
        trainer: false,
        workoutType: 1,
      },
      {
        activityDate: '2026-06-01', // 179 Tage alt (> 168 Tage)
        sportType: 'Run',
        activityCategory: 'running',
        distanceM: 10050,
        elapsedTimeSec: 2800,
        isManual: false,
        trainer: false,
        workoutType: 1,
      },
    ],
    today
  );
  assert.equal(tooOldRace.recent10kTimeSec, null);
  assert.equal(tooOldRace.recentHalfMarathonTimeSec, null);

  // 6. Laufband-, virtueller oder manueller Lauf trotz workoutType=1 -> strikt ausgeschlossen!
  const excludedRaceTypes = extractVerifiedRaceBenchmarks(
    [
      {
        activityDate: '2026-11-10',
        sportType: 'Run',
        activityCategory: 'running',
        distanceM: 10050,
        elapsedTimeSec: 2700,
        isManual: false,
        trainer: true, // Laufband-Flag
        workoutType: 1,
      },
      {
        activityDate: '2026-11-11',
        sportType: 'Treadmill',
        activityCategory: 'running',
        distanceM: 21100,
        elapsedTimeSec: 6400,
        isManual: false,
        trainer: false,
        workoutType: 1,
      },
      {
        activityDate: '2026-11-12',
        sportType: 'Run',
        activityCategory: 'running',
        distanceM: 21100,
        elapsedTimeSec: 6500,
        isManual: true, // Manueller Eintrag ohne GPS
        trainer: false,
        workoutType: 1,
      },
      {
        activityDate: '2026-11-13',
        sportType: 'Run',
        activityCategory: 'running',
        distanceM: 9600, // Ausserhalb 9,8–10,4 km
        elapsedTimeSec: 2600,
        isManual: false,
        trainer: false,
        workoutType: 1,
      },
    ],
    today
  );
  assert.equal(excludedRaceTypes.recent10kTimeSec, null);
  assert.equal(excludedRaceTypes.recentHalfMarathonTimeSec, null);

  // 7. Fehlende Wettkampfdaten TROTZ hoher Trainingsumfaenge (48 km/Wo., 26 km LR, 18 Laeufe, 5:15/km)
  //    -> B-Ziel MUSS weiterhin "Noch nicht zuverlässig bestimmbar" bleiben (kein Fallback)!
  const highVolumeNoRace = evaluateMarathonGoalReadiness({
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: 13800, // 3:50:00
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 48.0,
      runKmLast7Days: 49.0,
      longestRunKmLast8Weeks: 26.0,
      runsLast28Days: 18,
      avgRunPaceSecPerKm: 315, // 5:15/km
    },
    fitnessSignals: { vo2Max: 58, restingHrBpm: 42 },
    raceBenchmarks: normalTrainingRuns,
    fatigueSeverity: 'none',
    weeksRemaining: 6,
    currentWeekNumber: 15,
  });
  assert.equal(highVolumeNoRace.aGoal!.targetTimeFormatted, '3:50:00');
  assert.equal(highVolumeNoRace.bGoal.labelDe, 'Noch nicht zuverlässig bestimmbar');
  assert.equal(highVolumeNoRace.bGoal.estimatedTimeRangeDe, null);
  assert.equal(highVolumeNoRace.bGoal.estimatedPaceRangeDe, null);
  assert.match(highVolumeNoRace.cGoal.labelDe, /Gesund und erfolgreich finishen/);
});

test('Phase 10.2 Aerobe Pace-Kalibrierung, asymmetrischer Schutz, HF-Ehrlichkeit & Summary-Konsistenz', () => {
  // 1. Konservative aerobe Orientierungsbereiche bei 5:23 min/km (323 s/km)
  const easyRange = deriveTargetPaceRangeForWorkout('easy_run', 323);
  const longRange = deriveTargetPaceRangeForWorkout('long_run', 323);
  const recRange = deriveTargetPaceRangeForWorkout('recovery_run', 323);
  assert.deepEqual({ min: easyRange?.minSecPerKm, max: easyRange?.maxSecPerKm }, { min: 355, max: 385 }); // 5:55–6:25
  assert.deepEqual({ min: longRange?.minSecPerKm, max: longRange?.maxSecPerKm }, { min: 360, max: 390 }); // 6:00–6:30
  assert.deepEqual({ min: recRange?.minSecPerKm, max: recRange?.maxSecPerKm }, { min: 370, max: 400 }); // 6:10–6:40

  // 2. Bewusst langsamere Gemini-Paces fuer Easy/Long/Recovery werden NIEMALS wieder beschleunigt!
  const slowerEasy = reconcileWorkoutMath({
    workoutType: 'easy_run',
    targetDistanceKm: 5.0,
    targetDurationMin: 33,
    targetPaceRange: '6:20–6:50 min/km',
    avgRunPaceSecPerKm: 323,
  });
  assert.equal(slowerEasy.targetPaceRange, '6:20–6:50 min/km');

  const slowerRec = reconcileWorkoutMath({
    workoutType: 'recovery_run',
    targetDistanceKm: 4.0,
    targetDurationMin: 27,
    targetPaceRange: '6:30–7:00 min/km',
    avgRunPaceSecPerKm: 323,
  });
  assert.equal(slowerRec.targetPaceRange, '6:30–7:00 min/km');

  const slowerLong = reconcileWorkoutMath({
    workoutType: 'long_run',
    targetDistanceKm: 8.0,
    targetDurationMin: 52,
    targetPaceRange: '6:15–6:45 min/km',
    avgRunPaceSecPerKm: 323,
  });
  assert.equal(slowerLong.targetPaceRange, '6:15–6:45 min/km');

  // 3. Zu schnelle Easy-Pace wird weiterhin konservativ korrigiert!
  const tooFastEasy = reconcileWorkoutMath({
    workoutType: 'easy_run',
    targetDistanceKm: 4.5,
    targetDurationMin: 25,
    targetPaceRange: '5:25–5:45 min/km',
    avgRunPaceSecPerKm: 323,
  });
  assert.equal(tooFastEasy.targetPaceRange, '5:55–6:25 min/km');
  assert.equal(tooFastEasy.wasAdjusted, true);

  // 4. Durchschnitts-HF allein gilt NICHT als Ueberlastungsbeweis; erst erhoehte Belastungssignale verlangsamen!
  const highAvgHrOnly = deriveTargetPaceRangeForWorkout('easy_run', 323, null, {
    avgRunHrBpm: 164,
    restingHrBpm: 43,
    hasElevatedLoadSignals: false,
  });
  assert.equal(highAvgHrOnly?.minSecPerKm, 355, 'Durchschnitts-HF allein darf Pace nicht abstrafen');

  const elevatedSignals = deriveTargetPaceRangeForWorkout('easy_run', 323, null, {
    avgRunHrBpm: 158,
    restingHrBpm: 49,
    hasElevatedLoadSignals: true,
  });
  assert.equal(elevatedSignals?.minSecPerKm, 370, 'Erhoehte Belastungssignale muessen konservativer planen (+15 s/km)');
  assert.equal(elevatedSignals?.maxSecPerKm, 400);

  // 5. Fehlende HF-Zonen -> Gespraechstest & RPE ohne erfundene HFmax / Laktatschwelle
  const effortHint = buildAerobicEffortHint('easy_run', {
    avgRunHrBpm: 152,
    restingHrBpm: 43,
    hasElevatedLoadSignals: false,
  });
  assert.ok(effortHint !== null);
  assert.match(effortHint!, /Gespraechstempo|RPE/i);
  assert.match(effortHint!, /ohne erfundene HF-Zonen/i);
  assert.doesNotMatch(effortHint!, /HFmax|Laktatschwelle|Zone\s*[1-5]/i);

  const elevatedHint = buildAerobicEffortHint('recovery_run', {
    avgRunHrBpm: 152,
    restingHrBpm: 49,
    hasElevatedLoadSignals: true,
  });
  assert.match(elevatedHint!, /erhoehter Belastungssignale/i);

  // 6. Validator erkennt widerspruechliche Wochenkilometer (20,6 km Text vs. 21,5 km Tagesdistanzen)!
  const profile = {
    goalType: 'marathon' as const,
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800,
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
  };
  const history = {
    avgWeeklyRunKm4Weeks: 17.7,
    runKmLast7Days: 18.0,
    longestRunKmLast8Weeks: 10.0,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323,
  };
  const vcmBp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile,
    history,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  const mismatchReport = validatePlanBeforeActivation({
    blueprint: vcmBp,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    planSummary: '20-Wochen-Aufbau (Start ca. 20,6 km/Wo., Spitze ca. 45,8 km/Wo.).',
    daily: {
      workoutType: 'easy_run',
      intensity: 'low',
      targetDistanceKm: 4.5,
      targetDurationMin: 28,
      targetPaceRange: '5:55–6:25 min/km',
      summary: 'Lockerer Uebergangslauf.',
      reasoning: ['Gute Basis.'],
      dataLimitationsNote: 'HRV nicht verfuegbar.',
    },
    weeklyPlan: {
      summary: 'Woche 1 mit 20,6 km Gesamtumfang.',
      plannedWeeklyKm: 21.5,
      plannedRunDays: 4,
      days: [
        { date: '2026-11-30', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 4.5, targetDurationMin: 28, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-01', workoutType: 'strength', intensity: 'moderate', targetDistanceKm: 0, targetDurationMin: 45, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-02', workoutType: 'tempo', intensity: 'moderate', targetDistanceKm: 5.0, targetDurationMin: 26, targetPaceRange: '5:10–5:25 min/km', notes: '' },
        { date: '2026-12-03', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-04', workoutType: 'recovery_run', intensity: 'low', targetDistanceKm: 4.0, targetDurationMin: 26, targetPaceRange: '6:10–6:40 min/km', notes: '' },
        { date: '2026-12-05', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-06', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 8.0, targetDurationMin: 50, targetPaceRange: '6:00–6:30 min/km', notes: '' },
      ],
    },
  });
  assert.equal(mismatchReport.isValid, false);
  assert.equal(mismatchReport.checks.weeklyKmMatchesSessions, false);
  assert.ok(mismatchReport.errors.some((e) => /20,6 km.*21,5 km/.test(e)));
});

test('Phase 10.5 Abschlussqualitaet: Konservativer Einstieg (16,9 km/Wo.), Text-Summensync & konsistente A-Ziel-Begruendung', () => {
  const profile = {
    goalType: 'marathon' as const,
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800, // 3:50:00
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
  };
  const realHistory = {
    avgWeeklyRunKm4Weeks: 16.9,
    runKmLast7Days: 16.9,
    longestRunKmLast8Weeks: 10.0,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323, // 5:23 min/km
  };

  // 1. Konservativer Einstieg ab 16,9 km/Woche: max. +15 % / +2,5 km -> 19,4 km (KEIN +34-%-Sprung auf 22,6 km!)
  const bp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile,
    history: realHistory,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472, strengthSessionsLast28Days: 6 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });
  assert.equal(bp.weeks[0].targetWeeklyKm, 19.4);
  assert.ok(bp.weeks[0].targetWeeklyKm <= realHistory.avgWeeklyRunKm4Weeks * 1.155);
  assert.ok(bp.weeks[0].targetWeeklyKm <= realHistory.avgWeeklyRunKm4Weeks + 2.55);

  // 2. Validator lehnt +34-%-Einstiegssprung (22,6 km bei 16,9 km/Woche) strikt ab!
  const aggressiveEntryReport = validatePlanBeforeActivation({
    blueprint: bp,
    profile,
    history: realHistory,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    daily: {
      workoutType: 'easy_run',
      intensity: 'low',
      targetDistanceKm: 4.5,
      targetDurationMin: 28,
      targetPaceRange: '5:55–6:25 min/km',
      summary: 'Lockerer Lauf.',
      reasoning: ['Gute Basis.'],
      dataLimitationsNote: 'HRV nicht verfuegbar.',
    },
    weeklyPlan: {
      summary: 'Woche 1 startet mit einem Umfang von 20,6 km (20,6 km/Woche).',
      plannedWeeklyKm: 22.6,
      plannedRunDays: 4,
      days: [
        { date: '2026-11-30', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 5.0, targetDurationMin: 31, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-01', workoutType: 'strength', intensity: 'moderate', targetDistanceKm: 0, targetDurationMin: 45, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-02', workoutType: 'tempo', intensity: 'moderate', targetDistanceKm: 5.0, targetDurationMin: 26, targetPaceRange: '5:10–5:25 min/km', notes: '' },
        { date: '2026-12-03', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-04', workoutType: 'recovery_run', intensity: 'low', targetDistanceKm: 4.6, targetDurationMin: 29, targetPaceRange: '6:10–6:40 min/km', notes: '' },
        { date: '2026-12-05', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-06', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 8.0, targetDurationMin: 50, targetPaceRange: '6:00–6:30 min/km', notes: '' },
      ],
    },
  });
  assert.equal(aggressiveEntryReport.isValid, false);
  assert.equal(aggressiveEntryReport.checks.weeklyKmMatchesSessions, false);
  assert.ok(
    aggressiveEntryReport.errors.some((e) => /4-Wochen-Basis.*16,9 km\/Woche/i.test(e)),
    `Historien-Einstiegsschutz fehlt: ${aggressiveEntryReport.errors.join(' | ')}`
  );
  assert.ok(
    aggressiveEntryReport.errors.some((e) => /20,6 km.*22,6 km/.test(e)),
    `Summary-Widerspruchserkennung fuer "Umfang von 20,6 km" fehlt: ${aggressiveEntryReport.errors.join(' | ')}`
  );

  // 3. reconcileWeeklyKmTextMentions ersetzt widerspruechliche Woche-1-km, schuetzt aber Historie/Spitze/Long-Run
  const rawGeminiSummary =
    'Auf Basis deiner aktuellen 16,9 km/Woche startet Woche 1 mit einem Umfang von 20,6 km (20,6 km/Woche), inklusive einem langen Lauf von 7,0 km und einer Spitze ca. 42,7 km/Wo.';
  const syncedSummary = reconcileWeeklyKmTextMentions(rawGeminiSummary, 19.4, 20.6);
  assert.doesNotMatch(syncedSummary, /20,6/);
  assert.match(syncedSummary, /16,9 km\/Woche/);
  assert.match(syncedSummary, /Umfang von 19,4 km/);
  assert.match(syncedSummary, /19,4 km\/Woche/);
  assert.match(syncedSummary, /7,0 km/);
  assert.match(syncedSummary, /Spitze ca\. 42,7 km\/Wo\./);
  assert.deepEqual(extractWeeklySummaryKmClaims(syncedSummary), [19.4, 19.4]);

  // 4. Konsistente A-Ziel-Begruendung: nennt den tatsaechlichen laengsten geplanten Lauf & Spitzenumfang
  //    und erklaert ehrlich die Luecke statt pauschal "25+ km" als Plan-Inhalt zu behaupten!
  const maxTrainingLr = Math.max(
    ...bp.weeks.filter((w) => w.weekType !== 'race').map((w) => w.targetLongRunKm)
  );
  const goalAssessment = evaluateMarathonGoalReadiness({
    profile,
    history: realHistory,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472 },
    raceBenchmarks: null,
    weeksRemaining: bp.totalWeeks,
    projectedPeakWeeklyKm: bp.peakWeeklyKm,
    projectedMaxLongRunKm: maxTrainingLr,
    currentWeekNumber: 1,
  });

  assert.equal(goalAssessment.aGoal?.targetTimeFormatted, '3:50:00');
  assert.equal(goalAssessment.aGoal?.status, 'ambitious_watch');
  assert.equal(goalAssessment.bGoal.labelDe, 'Noch nicht zuverlässig bestimmbar');
  assert.equal(goalAssessment.bGoal.estimatedTimeRangeDe, null);
  assert.match(goalAssessment.cGoal.labelDe, /Gesund und erfolgreich finishen/);

  const peakStr = bp.peakWeeklyKm.toFixed(1).replace('.', ',');
  const lrStr = maxTrainingLr.toFixed(1).replace('.', ',');
  assert.ok(
    goalAssessment.aGoal!.reasoningDe.includes(`${peakStr} km/Woche`),
    `A-Ziel-Begruendung muss tatsaechliche Spitze (${peakStr} km/Woche) nennen: ${goalAssessment.aGoal!.reasoningDe}`
  );
  assert.ok(
    goalAssessment.aGoal!.reasoningDe.includes(`${lrStr} km`),
    `A-Ziel-Begruendung muss tatsaechlichen max. Long Run (${lrStr} km) nennen: ${goalAssessment.aGoal!.reasoningDe}`
  );
  assert.match(goalAssessment.aGoal!.reasoningDe, /bewusst nicht erzwingt|ohne Zeitversprechen/i);
});

test('Phase 10.6 Mathematische Exaktheit & Periodisierung: W01-Machbarkeit (19,4 km / LR 6,9 km), strikte Pace-Grenzen, Marathon-Wettkampfpace & W15/W16/W17/W19', () => {
  // 1. Strikte Pace/Dauer-Grenzen ohne floor/ceil-Ueberstand und ohne ±1-Min.-Toleranz
  //    Tempo 4,5 km bei 5:10–5:25 min/km -> exakt 23,25–24,38 Min. -> NUR 24 Min. liegt strikt darin!
  assert.equal(
    isWorkoutMathConsistent({
      workoutType: 'tempo',
      targetDistanceKm: 4.5,
      targetDurationMin: 23,
      targetPaceRange: '5:10–5:25 min/km',
    }).consistent,
    false
  );
  assert.equal(
    isWorkoutMathConsistent({
      workoutType: 'tempo',
      targetDistanceKm: 4.5,
      targetDurationMin: 25,
      targetPaceRange: '5:10–5:25 min/km',
    }).consistent,
    false
  );
  assert.equal(
    isWorkoutMathConsistent({
      workoutType: 'tempo',
      targetDistanceKm: 4.5,
      targetDurationMin: 24,
      targetPaceRange: '5:10–5:25 min/km',
    }).consistent,
    true
  );

  const recTempo = reconcileWorkoutMath({
    workoutType: 'tempo',
    targetDistanceKm: 4.5,
    targetDurationMin: 23,
    targetPaceRange: '5:10–5:25 min/km',
    avgRunPaceSecPerKm: 323,
    aerobicContext: { raceBenchmarks: { recent10kTimeSec: 3000, recent10kDate: '2026-10-15' } },
  });
  assert.equal(recTempo.targetDurationMin, 24);
  assert.equal(recTempo.wasAdjusted, true);

  // 2. Eigenstaendige Marathon-Wettkampfeinheit (42,195 km): NICHT durch aerobe Long-Run-Regel (6:00–6:30) gebremst!
  const marathonRace = reconcileWorkoutMath({
    workoutType: 'long_run',
    targetDistanceKm: 42.2,
    targetDurationMin: 260,
    targetPaceRange: '6:00–6:30 min/km',
    avgRunPaceSecPerKm: 323,
    targetRacePaceSecPerKm: 327, // 3:50:00 -> 5:27 min/km
    weekType: 'race',
    isRaceSession: true,
    raceDistanceKm: 42.195,
  });
  assert.equal(marathonRace.targetDistanceKm, 42.2);
  assert.equal(marathonRace.targetPaceRange, '5:22–5:32 min/km (vorläufige A-Ziel-Orientierung)');
  assert.equal(marathonRace.targetDurationMin, 230); // rechnerische A-Ziel-Schaetzung (3:50:00 ueber 42,195 km)
  assert.equal(
    isWorkoutMathConsistent(
      {
        workoutType: 'long_run',
        targetDistanceKm: marathonRace.targetDistanceKm,
        targetDurationMin: marathonRace.targetDurationMin,
        targetPaceRange: marathonRace.targetPaceRange,
      },
      'race',
      { isRaceSession: true, raceDistanceKm: 42.195 }
    ).consistent,
    true
  );

  // 3. Live-VCM-Blueprint (16,9 km/Wo., 20 Wo.): W01 exakt realisierbar (19,4 km, LR 6,9 km), alle 20 Wo. geprueft
  const liveProfile = {
    goalType: 'marathon' as const,
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800,
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
  };
  const liveHistory = {
    avgWeeklyRunKm4Weeks: 16.9,
    runKmLast7Days: 22.0,
    longestRunKmLast8Weeks: 13.1,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323,
  };
  const bp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile: liveProfile,
    history: liveHistory,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472, avgSleepMinutes7d: 488, avgStress7d: 47 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // W01: 19,4 km = 9,8 LR + 4,8 Easy + 4,8 Easy auf 3 Laeufen (kein unnoetiger Rueckfall von 13,1 auf 6,9 km, 0,0 km Konflikt!)
  assert.equal(bp.weeks[0].targetWeeklyKm, 19.4);
  assert.equal(bp.weeks[0].targetLongRunKm, 9.8);
  assert.equal(bp.weeks[0].targetRunDays, 3);
  assert.equal(bp.weeks[4].targetRunDays, 4);

  // W15 Regeneration -> W16 Aufbau -> W17 Peak (kein W16->W17-Sprung!)
  assert.equal(bp.weeks[14].weekType, 'recovery');
  assert.equal(bp.weeks[15].weekType, 'build');
  assert.equal(bp.weeks[16].weekType, 'peak');

  // Taper W19: 3 Laeufe OHNE erhoehte Einzellauf-Distanz gegenueber W18
  const w18 = bp.weeks[17];
  const w19 = bp.weeks[18];
  const w18AvgOther = (w18.targetWeeklyKm - w18.targetLongRunKm) / (w18.targetRunDays - 1);
  const w19AvgOther = (w19.targetWeeklyKm - w19.targetLongRunKm) / (w19.targetRunDays - 1);
  assert.equal(w19.targetRunDays, 3);
  assert.ok(w19AvgOther <= w18AvgOther, `W19 Einzellauf-Ø (${w19AvgOther.toFixed(2)}) > W18 (${w18AvgOther.toFixed(2)})`);

  // Vollstaendige Vorab-Validierung aller 20 Wochen inkl. neuer Checks
  const validReport = validatePlanBeforeActivation({
    blueprint: bp,
    profile: liveProfile,
    history: liveHistory,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    daily: {
      workoutType: 'easy_run',
      intensity: 'low',
      targetDistanceKm: 4.8,
      targetDurationMin: 30,
      targetPaceRange: '5:55–6:25 min/km',
      summary: 'Lockerer Uebergangslauf.',
      reasoning: ['Gute Basis.'],
      dataLimitationsNote: 'HRV und Recovery Score nicht verfuegbar.',
    },
    weeklyPlan: {
      summary: 'Woche 1 startet mit 19,4 km auf 3 Laufeinheiten.',
      plannedWeeklyKm: 19.4,
      plannedRunDays: 3,
      days: [
        { date: '2026-11-30', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 4.8, targetDurationMin: 30, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-01', workoutType: 'strength', intensity: 'moderate', targetDistanceKm: 0, targetDurationMin: 45, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-02', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 4.8, targetDurationMin: 30, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-03', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-04', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-05', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-06', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 9.8, targetDurationMin: 61, targetPaceRange: '6:00–6:30 min/km', notes: '' },
      ],
    },
  });
  assert.equal(validReport.isValid, true, `Validierung fehlgeschlagen: ${validReport.errors.join(' | ')}`);
  assert.equal(validReport.checks.allWeeksFeasible, true);
  assert.equal(validReport.checks.noHiddenRecoverySpikes, true);
  assert.equal(validReport.checks.noAbruptVolumeJumps, true);
  assert.equal(validReport.checks.longRunProgressionPlausible, true);
});

test('Phase 10.7 Intensitaetssteuerung: Keine Tempo-/Intervalleinheiten in frueher Basisphase, keine Schwellenpace aus Durchschnittspace, Gespraechstest & RPE', () => {
  // 1. 16,9 km/Woche & 8 Laeufe/28d -> fruehe Grundlagenphase (W01-W05) bleibt 100 % rein aerob!
  const bp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: 13800,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 16.9,
      runKmLast7Days: 22.0,
      longestRunKmLast8Weeks: 13.1,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 323, // 5:23 min/km darf NICHT als Schwellenpace gewertet werden!
    },
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // W01-W05 muessen allowQualityWorkouts === false haben
  for (let i = 0; i < 5; i++) {
    assert.equal(bp.weeks[i].allowQualityWorkouts, false, `W${i + 1} sollte rein aerob sein`);
  }
  assert.equal(bp.weeks[5].allowQualityWorkouts, true, 'Ab W06 (25,0 km Build) darf Qualitaet freigegeben werden');
  assert.match(bp.weeks[0].focusSummary, /rein aerob|Gespraechstempo|RPE/i);

  // 2. Ohne verifizierte Wettkampfdaten: deriveTargetPaceRangeForWorkout gibt fuer tempo/intervals NULL zurueck
  assert.equal(deriveVerifiedThresholdPaceSecPerKm(null), null);
  assert.equal(deriveTargetPaceRangeForWorkout('tempo', 323, 327, {}), null);
  assert.equal(deriveTargetPaceRangeForWorkout('intervals', 323, 327, {}), null);
  // Easy/Long Run behalten konservative aerobe Orientierungspace
  const easyPace = deriveTargetPaceRangeForWorkout('easy_run', 323, 327, {});
  assert.ok(easyPace !== null && easyPace.minSecPerKm >= 350);

  // 3. reconcileWorkoutMath wandelt Tempo ohne Wettkampfdaten strikt auf RPE & Gespraechstest um!
  const tempoNoRace = reconcileWorkoutMath({
    workoutType: 'tempo',
    targetDistanceKm: 4.6,
    targetDurationMin: 24,
    targetPaceRange: '5:10–5:25 min/km',
    avgRunPaceSecPerKm: 323,
    aerobicContext: { raceBenchmarks: null },
  });
  assert.equal(parsePaceRangeSecPerKm(tempoNoRace.targetPaceRange), null);
  assert.match(tempoNoRace.targetPaceRange, /RPE 6–7\/10/i);
  assert.match(tempoNoRace.targetPaceRange, /kurze Sätze/i);
  assert.equal(
    isWorkoutMathConsistent(
      {
        workoutType: 'tempo',
        targetDistanceKm: tempoNoRace.targetDistanceKm,
        targetDurationMin: tempoNoRace.targetDurationMin,
        targetPaceRange: tempoNoRace.targetPaceRange,
      },
      'build',
      { hasVerifiedThresholdBasis: false }
    ).consistent,
    true
  );

  // 4. Mit verifiziertem 10-km-Wettkampf (50:00 -> 5:00/km -> LT2 5:10/km): serioese Schwellenpace erlaubt!
  const verifiedLt = deriveVerifiedThresholdPaceSecPerKm({
    recent10kTimeSec: 3000,
    recent10kDate: '2026-10-15',
  });
  assert.equal(verifiedLt, 310); // 5:10 min/km
  const tempoWithRace = deriveTargetPaceRangeForWorkout('tempo', 323, 327, {
    raceBenchmarks: { recent10kTimeSec: 3000, recent10kDate: '2026-10-15' },
  });
  assert.ok(tempoWithRace !== null && tempoWithRace.minSecPerKm === 305 && tempoWithRace.maxSecPerKm === 320);

  // 5. Validator blockiert Tempo in Woche 1 bei 16,9 km Basis sowie feste Tempopace ohne Wettkampfdaten
  const rejectedTempoW1 = validatePlanBeforeActivation({
    blueprint: bp,
    profile: {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: 13800,
      runsPerWeek: 4,
      experienceLevel: 'intermediate',
    },
    history: {
      avgWeeklyRunKm4Weeks: 16.9,
      runKmLast7Days: 22.0,
      longestRunKmLast8Weeks: 13.1,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 323,
    },
    raceBenchmarks: null,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    daily: {
      workoutType: 'easy_run',
      intensity: 'low',
      targetDistanceKm: 4.0,
      targetDurationMin: 25,
      targetPaceRange: '5:55–6:25 min/km',
      summary: 'Lockerer Lauf.',
      reasoning: ['Gute Basis.'],
      dataLimitationsNote: 'HRV nicht verfuegbar.',
    },
    weeklyPlan: {
      summary: 'Woche 1 mit 19,4 km.',
      plannedWeeklyKm: 19.4,
      plannedRunDays: 4,
      days: [
        { date: '2026-11-30', workoutType: 'easy_run', intensity: 'low', targetDistanceKm: 4.0, targetDurationMin: 25, targetPaceRange: '5:55–6:25 min/km', notes: '' },
        { date: '2026-12-01', workoutType: 'strength', intensity: 'moderate', targetDistanceKm: 0, targetDurationMin: 45, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-02', workoutType: 'tempo', intensity: 'moderate', targetDistanceKm: 4.5, targetDurationMin: 24, targetPaceRange: '5:10–5:25 min/km', notes: '' },
        { date: '2026-12-03', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-04', workoutType: 'recovery_run', intensity: 'low', targetDistanceKm: 4.0, targetDurationMin: 26, targetPaceRange: '6:10–6:40 min/km', notes: '' },
        { date: '2026-12-05', workoutType: 'rest', intensity: 'rest', targetDistanceKm: 0, targetDurationMin: 0, targetPaceRange: 'Kein Tempo-Ziel', notes: '' },
        { date: '2026-12-06', workoutType: 'long_run', intensity: 'moderate', targetDistanceKm: 6.9, targetDurationMin: 43, targetPaceRange: '6:00–6:30 min/km', notes: '' },
      ],
    },
  });
  assert.equal(rejectedTempoW1.isValid, false);
  assert.equal(rejectedTempoW1.checks.workoutMixBalanced, false);
  assert.equal(rejectedTempoW1.checks.mathConsistent, false);

  // 6. ensureEffortGuidanceHint garantiert Gespraechstest + RPE auch bei knapper KI-Angabe
  const enriched = ensureEffortGuidanceHint('Locker', 'easy_run', { avgRunHrBpm: 161 });
  assert.ok(enriched !== null && /Gesprächstest/i.test(enriched) && /RPE 3–4\/10/i.test(enriched));

  // 7. evaluateQualityWorkoutReadiness prueft reale Vorwochen-Belastungsvertraeglichkeit fuer W02-W20
  const lowActualReadiness = evaluateQualityWorkoutReadiness({
    phase: 'build',
    weekType: 'build',
    weekNumber: 6,
    totalWeeks: 20,
    targetWeeklyKm: 25.0,
    targetRunDays: 4,
    history: { avgWeeklyRunKm4Weeks: 19.5, longestRunKmLast8Weeks: 13.1, runsLast28Days: 9 },
    recentActualAvgWeeklyKm: 18.0,
    recentActualAvgRunsPerWeek: 2.0,
  });
  assert.equal(lowActualReadiness.allowQualityWorkouts, false);
});

test('Phase 10.8 Vorschau-Detailansicht W02-W20: Deterministische Tageseinheiten exakt, rein aerob in W02-W05, RPE-gesteuert ab W06 & getrennte Marathon-Wettkampfwoche', () => {
  const profile = {
    goalType: 'marathon' as const,
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800,
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
    notes: 'Krafttraining 1–2 Mal pro Woche, lange Laeufe bevorzugt am Sonntag.',
  };
  const history = {
    avgWeeklyRunKm4Weeks: 16.9,
    runKmLast7Days: 22.0,
    longestRunKmLast8Weeks: 13.1,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323,
  };
  const bp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile,
    history,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472, strengthSessionsLast28Days: 3 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // Alle Wochen W02-W20 (19 Rahmenwochen -> 133 Tageseinheiten) deterministisch erzeugen & pruefen
  let totalGeneratedDays = 0;
  for (const w of bp.weeks.slice(1)) {
    const days = buildDeterministicPreviewWeekSessions({
      week: w,
      profile,
      avgRunPaceSecPerKm: 323,
      targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
      aerobicContext: { avgRunHrBpm: 161, restingHrBpm: 43, raceBenchmarks: null },
      raceDate: bp.raceDate,
      eventName: bp.eventName,
      includeStrengthSessions: true,
    });
    assert.equal(days.length, 7, `W${w.weekNumber} muss 7 Tage enthalten`);
    totalGeneratedDays += days.length;

    const concreteRuns = countConcreteRunDays(
      days.map((d) => ({ workoutType: d.workoutType, targetDistanceKm: d.targetDistanceKm })),
      w.weekType
    );
    assert.equal(concreteRuns, w.targetRunDays, `W${w.weekNumber}: Laufanzahl ${concreteRuns} != ${w.targetRunDays}`);

    // Jede einzelne Einheit muss mathematisch konsistent sein & Laufeinheiten benoetigen Gespraechstest/RPE
    for (const d of days) {
      const isMarathonDay = w.weekType === 'race' && d.sessionDate === '2027-04-18';
      const check = isWorkoutMathConsistent(
        {
          workoutType: d.workoutType,
          targetDistanceKm: d.targetDistanceKm,
          targetDurationMin: d.targetDurationMin,
          targetPaceRange: d.targetPaceRange,
        },
        w.weekType,
        {
          isRaceSession: isMarathonDay,
          raceDistanceKm: isMarathonDay ? MARATHON_EXACT_DISTANCE_KM : undefined,
          hasVerifiedThresholdBasis: false,
        }
      );
      assert.equal(check.consistent, true, `W${w.weekNumber} ${d.sessionDate} inkonsistent: ${check.reason}`);
      if (d.targetDistanceKm > 0 && !isMarathonDay) {
        assert.ok(
          d.targetHrHint && /RPE/i.test(d.targetHrHint) && /Gesprächstest/i.test(d.targetHrHint),
          `W${w.weekNumber} ${d.sessionDate} ohne Gespraechstest/RPE: ${d.targetHrHint}`
        );
      }
    }

    if (w.weekType === 'race') {
      // W20: Marathon getrennt von Vorbereitungslaeufen (10,0 km Shakeout + 42,195 km / 230 Min. Marathon)
      const raceDay = days.find((d) => d.sessionDate === '2027-04-18')!;
      assert.equal(raceDay.targetDistanceKm, 42.2);
      assert.equal(raceDay.targetPaceRange, '5:22–5:32 min/km (vorläufige A-Ziel-Orientierung)');
      assert.equal(raceDay.targetDurationMin, 230);
      assert.match(raceDay.workoutTypeLabel, /42,195 km/);
      const preRaceKm =
        Math.round(
          days
            .filter((d) => d.sessionDate !== '2027-04-18')
            .reduce((sum, d) => sum + d.targetDistanceKm, 0) * 10
        ) / 10;
      assert.equal(preRaceKm, w.preRaceTrainingKm);
      assert.ok(preRaceKm >= 9.5 && preRaceKm <= 12.0);
    } else {
      const sumKm = Math.round(days.reduce((s, d) => s + d.targetDistanceKm, 0) * 10) / 10;
      assert.equal(sumKm, w.targetWeeklyKm, `W${w.weekNumber}: Summe ${sumKm} != ${w.targetWeeklyKm}`);
      const maxKm = Math.max(...days.map((d) => d.targetDistanceKm));
      assert.equal(maxKm, w.targetLongRunKm, `W${w.weekNumber}: LR ${maxKm} != ${w.targetLongRunKm}`);

      // W02-W05: rein aerob (0 Tempo/Intervalle); W06-W17: Tempo nur RPE-gesteuert
      if (w.weekNumber <= 5) {
        assert.equal(
          days.some((d) => d.workoutType === 'tempo' || d.workoutType === 'intervals'),
          false,
          `W${w.weekNumber} muss rein aerob sein`
        );
      }
      for (const q of days.filter((d) => d.workoutType === 'tempo' || d.workoutType === 'intervals')) {
        assert.equal(parsePaceRangeSecPerKm(q.targetPaceRange), null);
        assert.match(q.targetPaceRange, /RPE/i);
      }
    }
  }
  assert.equal(totalGeneratedDays, 19 * 7);
});

test('Phase 10.9 Sportwissenschaftliches Update: 3->4-Frequenzramp, W01-LR-Erhalt (9,8 km), W10 10-km-Test, W14 HM-Test (21,1 km), Peak 46,6/24,3 km & sichere Ermuedungs-Kappung', () => {
  const profile = {
    goalType: 'marathon' as const,
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800,
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
    notes: 'Krafttraining 1–2 Mal pro Woche, lange Laeufe bevorzugt am Sonntag.',
  };
  const history = {
    avgWeeklyRunKm4Weeks: 16.9,
    runKmLast7Days: 22.0,
    longestRunKmLast8Weeks: 13.1,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323,
  };
  const bp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile,
    history,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472, avgSleepMinutes7d: 488, avgStress7d: 47, strengthSessionsLast28Days: 3 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // 1. Gestufter 3->4-Einstieg: W01-W04 = 3 Laeufe (erhaelt Long Run bei 9,8 km statt 6,9 km), ab W05 = 4 Laeufe
  for (const w of bp.weeks.slice(0, 4)) {
    assert.equal(w.targetRunDays, 3, `W${w.weekNumber} sollte im gestuften Einstieg 3 Laeufe haben`);
  }
  assert.equal(bp.weeks[0].targetWeeklyKm, 19.4);
  assert.equal(bp.weeks[0].targetLongRunKm, 9.8);
  assert.equal(bp.weeks[4].targetRunDays, 4);
  assert.equal(bp.weeks[4].allowQualityWorkouts, false);

  // 2. Hinweis zur rein aeroben Startphase nennt exakt W01–W05 (nicht W14!)
  assert.ok(
    bp.warnings.some((w) => /W01–W05/.test(w)),
    `Intensitaetshinweis sollte W01–W05 nennen: ${bp.warnings.join(' | ')}`
  );

  // 3. Geplante Leistungsdiagnostik-Checkpoints: W10 = 10-km-Test (3 Laeufe), W14 = HM-Test (21,1 km, direkt vor W15 Regeneration)
  const w10 = bp.weeks[9];
  assert.equal(w10.diagnosticTest, '10k_test');
  assert.equal(w10.targetRunDays, 3);
  const w10Days = buildDeterministicPreviewWeekSessions({
    week: w10,
    profile,
    avgRunPaceSecPerKm: 323,
    targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
    aerobicContext: { avgRunHrBpm: 161, restingHrBpm: 43, raceBenchmarks: null },
    raceDate: bp.raceDate,
    eventName: bp.eventName,
    includeStrengthSessions: true,
  });
  const test10k = w10Days.find((d) => /10-km-Leistungstest/i.test(d.title));
  assert.ok(test10k !== undefined, 'W10 muss einen 10-km-Leistungstest enthalten');
  assert.equal(test10k!.targetDistanceKm, 10.0);
  assert.equal(parsePaceRangeSecPerKm(test10k!.targetPaceRange), null);
  assert.match(test10k!.targetPaceRange, /RPE/i);
  assert.ok(test10k!.targetHrHint && /RPE 7–8\/10/.test(test10k!.targetHrHint));

  const w14 = bp.weeks[13];
  assert.equal(w14.diagnosticTest, 'half_marathon_test');
  assert.equal(w14.targetLongRunKm, 21.1);
  assert.equal(w14.allowQualityWorkouts, false);
  assert.equal(bp.weeks[14].weekType, 'recovery');
  const w14Days = buildDeterministicPreviewWeekSessions({
    week: w14,
    profile,
    avgRunPaceSecPerKm: 323,
    targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
    aerobicContext: { avgRunHrBpm: 161, restingHrBpm: 43, raceBenchmarks: null },
    raceDate: bp.raceDate,
    eventName: bp.eventName,
    includeStrengthSessions: true,
  });
  const hmTest = w14Days.find((d) => /Halbmarathon-Testlauf/i.test(d.title));
  assert.ok(hmTest !== undefined, 'W14 muss einen Halbmarathon-Testlauf enthalten');
  assert.equal(hmTest!.targetDistanceKm, 21.1);
  assert.equal(w14Days.some((d) => d.workoutType === 'tempo' || d.workoutType === 'intervals'), false);

  // 4. Entschärfte Wiedereinstiegs-Uebergaenge nach Regenerationswochen (Phase 10.9b + konservative W15-Nachbelastung):
  //    Kein ~24-%-Sprung mehr; alle <= +22,0 % vs. Rec, und W15 -> W16 nach dem HM-Test sogar <= +20,0 % & LR <= +23,5 %!
  for (const [prevBIdx, recIdx, reIdx, maxVsRec, maxVsPrev] of [
    [2, 3, 4, 0.221, 0.036],
    [6, 7, 8, 0.221, 0.036],
    [10, 11, 12, 0.221, 0.036],
    [13, 14, 15, 0.201, -0.08],
  ]) {
    const prevB = bp.weeks[prevBIdx];
    const recW = bp.weeks[recIdx];
    const reW = bp.weeks[reIdx];
    const vsRec = (reW.targetWeeklyKm - recW.targetWeeklyKm) / recW.targetWeeklyKm;
    const vsPrev = (reW.targetWeeklyKm - prevB.targetWeeklyKm) / prevB.targetWeeklyKm;
    assert.ok(vsRec <= maxVsRec, `W${recW.weekNumber}->W${reW.weekNumber}: +${(vsRec * 100).toFixed(1)}% > ${(maxVsRec * 100).toFixed(1)}%`);
    assert.ok(vsPrev <= maxVsPrev, `W${prevB.weekNumber}->W${reW.weekNumber}: +${(vsPrev * 100).toFixed(1)}% > ${(maxVsPrev * 100).toFixed(1)}%`);
  }
  assert.ok(bp.weeks[15].targetWeeklyKm - bp.weeks[14].targetWeeklyKm <= 6.05);
  assert.ok((bp.weeks[15].targetLongRunKm - bp.weeks[14].targetLongRunKm) / bp.weeks[14].targetLongRunKm <= 0.236);

  // 5. Organischer Peak-Orientierungswert (W17, Variante A): 31,5 km Umfang & 15,7 km Long Run (<= 50 % Anteil, kein Aufholsprung!)
  const w17 = bp.weeks[16];
  assert.equal(w17.weekType, 'peak');
  assert.equal(w17.targetWeeklyKm, 31.5);
  assert.equal(w17.targetLongRunKm, 15.7);

  // 5. Taper 1 (W18): Kurze Core-Erhaltung (20 Min.) + lockere Steigerungen erhalten
  const w18Days = buildDeterministicPreviewWeekSessions({
    week: bp.weeks[17],
    profile,
    avgRunPaceSecPerKm: 323,
    targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
    aerobicContext: { avgRunHrBpm: 161, restingHrBpm: 43, raceBenchmarks: null },
    raceDate: bp.raceDate,
    eventName: bp.eventName,
    includeStrengthSessions: true,
  });
  const taperStrength = w18Days.find((d) => d.workoutType === 'strength');
  assert.ok(taperStrength !== undefined && taperStrength.targetDurationMin === 20);

  // 6. Konservativer Ermuedungs-/Beschwerde-Fall verzichtet auf Testlaeufe und bleibt streng gekappt!
  const cautiousBp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile,
    history,
    fitnessSignals: {
      vo2Max: 56,
      restingHrBpm: 43,
      latestRestingHrBpm: 49,
      avgRestingHrBpm7d: 43,
      avgSleepMinutes7d: 360,
      avgStress7d: 60,
      profileNotes: 'Knie leicht schonen',
    },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });
  assert.equal(cautiousBp.weeks.some((w) => w.diagnosticTest !== undefined), false);
  assert.ok(cautiousBp.peakWeeklyKm < 34);
});

test('Phase 10.10 Marathon-Zielpace: Ohne verifizierte Leistungsdiagnostik ausdruecklich vorlaeufige A-Ziel-Orientierung & rechnerische Dauer-Schaetzung; mit Diagnostik bestaetigt', () => {
  const profile = {
    goalType: 'marathon' as const,
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800, // A-Ziel 3:50:00 (~5:27 min/km)
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
  };
  const history = {
    avgWeeklyRunKm4Weeks: 16.9,
    runKmLast7Days: 22.0,
    longestRunKmLast8Weeks: 13.1,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323,
  };
  const bp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile,
    history,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // 1. Ohne verifizierte Wettkampfdaten: W20 Marathon-Einheit kennzeichnet Pace & Dauer klar als vorlaeufige A-Ziel-Orientierung
  const w20Provisional = buildDeterministicPreviewWeekSessions({
    week: bp.weeks[19],
    profile,
    avgRunPaceSecPerKm: 323,
    targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
    aerobicContext: { avgRunHrBpm: 161, restingHrBpm: 43, raceBenchmarks: null },
    raceDate: bp.raceDate,
    eventName: bp.eventName,
    includeStrengthSessions: true,
  });
  const marathonProv = w20Provisional.find((d) => d.sessionDate === '2027-04-18')!;
  assert.equal(marathonProv.targetDistanceKm, 42.2);
  assert.equal(marathonProv.targetDurationMin, 230);
  assert.equal(marathonProv.targetPaceRange, '5:22–5:32 min/km (vorläufige A-Ziel-Orientierung)');
  assert.match(marathonProv.targetHrHint ?? '', /vorläufige A-Ziel-Orientierung/i);
  assert.match(marathonProv.targetHrHint ?? '', /10-km-Test.*W10.*HM-Test.*W14/i);
  assert.match(marathonProv.notes ?? '', /rechnerische Schätzungen auf Basis des ambitionierten A-Ziels/i);
  assert.match(marathonProv.notes ?? '', /keine prognostizierte Zielzeit/i);
  assert.match(marathonProv.notes ?? '', /10-km-Test.*W10.*Halbmarathon-Test.*W14/i);

  // Strikte Mathematik-Pruefung besteht trotz vorlaeufiger Kennzeichnung weiterhin exakt!
  assert.equal(
    isWorkoutMathConsistent(
      {
        workoutType: marathonProv.workoutType,
        targetDistanceKm: marathonProv.targetDistanceKm,
        targetDurationMin: marathonProv.targetDurationMin,
        targetPaceRange: marathonProv.targetPaceRange,
      },
      'race',
      { isRaceSession: true, raceDistanceKm: MARATHON_EXACT_DISTANCE_KM }
    ).consistent,
    true
  );

  // 2. Mit verifizierter Leistungsdiagnostik (z. B. nach HM-Test in W14): verbindliche Pace ohne Vorlaeufig-Zusatz
  const w20Confirmed = buildDeterministicPreviewWeekSessions({
    week: bp.weeks[19],
    profile,
    avgRunPaceSecPerKm: 323,
    targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
    aerobicContext: {
      avgRunHrBpm: 158,
      restingHrBpm: 43,
      raceBenchmarks: { recentHalfMarathonTimeSec: 6420, recentHalfMarathonDate: '2027-03-07' },
    },
    raceDate: bp.raceDate,
    eventName: bp.eventName,
    includeStrengthSessions: true,
  });
  const marathonConf = w20Confirmed.find((d) => d.sessionDate === '2027-04-18')!;
  assert.equal(marathonConf.targetPaceRange, '5:22–5:32 min/km');
  assert.doesNotMatch(marathonConf.targetPaceRange, /vorläufig/i);
});

test('Phase 10.3 Abschluss-Qualitaetspruefung: W14 HM-Test, konservative W15-Regeneration (12-14 / 8-10 / Ruhetag / Auslassen), Anti-Aufholschutz W16-W17, W18-W20 & Beschwerde-Vorrang', () => {
  const profile = {
    goalType: 'marathon' as const,
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800,
    runsPerWeek: 4,
    experienceLevel: 'intermediate' as const,
    notes: 'Krafttraining 1–2 Mal pro Woche.',
  };
  const history = {
    avgWeeklyRunKm4Weeks: 16.9,
    runKmLast7Days: 22.0,
    longestRunKmLast8Weeks: 13.1,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 323,
  };
  const bp = buildPeriodizationBlueprint({
    todayVienna: '2026-11-28',
    planScope: 'marathon_block',
    profile,
    history,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472, strengthSessionsLast28Days: 3 },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });

  // 1. W14 Halbmarathon-Test (07.03.2027, 21,1 km, RPE 6-7/10, kein All-out) & W15 Post-HM-Regeneration (14.03.2027)
  const w14 = bp.weeks[13];
  const w15 = bp.weeks[14];
  const w16 = bp.weeks[15];
  const w17 = bp.weeks[16];
  const w18 = bp.weeks[17];
  const w19 = bp.weeks[18];
  const w20 = bp.weeks[19];

  assert.equal(w14.diagnosticTest, 'half_marathon_test');
  assert.equal(w14.targetLongRunKm, 21.1);
  assert.equal(w15.weekType, 'recovery');
  assert.equal(w15.postDiagnosticRecovery, 'half_marathon_test');
  assert.equal(w15.allowQualityWorkouts, false);
  assert.equal(w15.targetRunDays, 3);
  assert.equal(w15.targetWeeklyKm, 24.0);
  assert.equal(w15.targetLongRunKm, 12.0);
  assert.ok(w15.targetLongRunKm <= w15.targetWeeklyKm * 0.50 + 0.001, 'W15 LR darf max. 50 % betragen');

  const makeDays = (w: typeof w14) =>
    buildDeterministicPreviewWeekSessions({
      week: w,
      profile,
      avgRunPaceSecPerKm: 323,
      targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
      aerobicContext: { avgRunHrBpm: 161, restingHrBpm: 43, raceBenchmarks: null },
      raceDate: bp.raceDate,
      eventName: bp.eventName,
      includeStrengthSessions: true,
    });

  const w14Days = makeDays(w14);
  const hmDay = w14Days.find((d) => d.sessionDate === '2027-03-07')!;
  assert.equal(hmDay.targetDistanceKm, 21.1);
  assert.match(hmDay.notes ?? '', /RPE 6–7\/10.*kein All-out/i);
  assert.match(hmDay.targetHrHint ?? '', /RPE 6–7\/10.*kein All-out/i);

  // 1b. W15 Tagesstruktur (Variante A): Mo Ruhetag, Di kein belastendes Krafttraining, Mi 6,0 km, Fr 6,0 km, So 12,0 km
  const w15Days = makeDays(w15);
  const w15ByDate = new Map(w15Days.map((d) => [d.sessionDate, d]));
  assert.equal(w15ByDate.get('2027-03-08')!.workoutType, 'rest'); // Montag vollstaendiger Ruhetag!
  assert.equal(w15ByDate.get('2027-03-09')!.workoutType, 'rest'); // Dienstag kein belastendes Krafttraining!
  assert.match(w15ByDate.get('2027-03-09')!.notes ?? '', /kein belastendes Krafttraining|leichte Mobilität/i);
  assert.equal(w15ByDate.get('2027-03-10')!.workoutType, 'easy_run');
  assert.equal(w15ByDate.get('2027-03-10')!.targetDistanceKm, 6.0);
  assert.match(w15ByDate.get('2027-03-10')!.notes ?? '', /verkürzen|Ruhetag/i);
  assert.equal(w15ByDate.get('2027-03-11')!.workoutType, 'rest');
  assert.equal(w15ByDate.get('2027-03-12')!.workoutType, 'easy_run');
  assert.equal(w15ByDate.get('2027-03-12')!.targetDistanceKm, 6.0);
  assert.match(w15ByDate.get('2027-03-12')!.notes ?? '', /verkürzen|Ruhetag/i);
  assert.equal(w15ByDate.get('2027-03-13')!.workoutType, 'rest');
  const w15LrDay = w15ByDate.get('2027-03-14')!;
  assert.equal(w15Days.some((d) => d.workoutType === 'tempo' || d.workoutType === 'intervals' || d.workoutType === 'strength'), false);
  assert.equal(w15LrDay.intensity, 'low');
  assert.equal(w15LrDay.targetDistanceKm, 12.0);
  assert.match(w15LrDay.notes ?? '', /max\. 12–14 km locker/);
  assert.match(w15LrDay.notes ?? '', /8–10 km sehr locker oder Ruhetag/);
  assert.match(w15LrDay.notes ?? '', /Starke Ermüdung: Ruhetag/);
  assert.match(w15LrDay.notes ?? '', /vollständig auslassen/i);

  // 2. Adaptiver Long Run in W15 (computeAdaptedNewWeekTargets) je nach Erholung, Ermuedung & Beschwerden
  const w14PerfGood = {
    weekNumber: 14,
    weekType: 'build' as const,
    targetWeeklyKm: 39.6,
    targetRunDays: 4,
    targetLongRunKm: 21.1,
    completedRunSessions: 4,
    missedSessions: 0,
    uncertainPastSessions: 0,
    actualRunKm: 39.6,
    unplannedRunKm: 0,
    longestActualRunKm: 21.1,
    higherLoadSessions: 0,
    focusSummary: w14.focusSummary,
    stravaSyncConfirmed: true,
  };
  const makeGoodHealthDays = (todayIso: string) =>
    Array.from({ length: 8 }, (_, idx) => ({
      metricDate: addDaysIso(todayIso, -idx),
      restingHrBpm: 43,
      sleepTotalMinutes: 480,
      sleepScore: 86,
      stressAvg: 34,
      spo2AvgPct: 98,
      spo2SampleCount: 10,
      trainingLoad: 420,
      hrvRmssdMs: null,
    }));

  // 2a. Gute Erholung -> 12,0 km locker (<= 50 % Anteil, max. 12–14 km), keine Tempo-/Intervalleinheiten
  const w15Good = computeAdaptedNewWeekTargets({
    plannedWeek: w15,
    previousWeeks: [w14PerfGood],
    fatigueAnalysis: analyzeAmazfitFatigueSignals(makeGoodHealthDays('2027-03-08'), '2027-03-08'),
    profileNotes: null,
    totalWeeks: 20,
  });
  assert.equal(w15Good.targetWeeklyKm, 24.0);
  assert.equal(w15Good.targetLongRunKm, 12.0);
  assert.ok(w15Good.targetLongRunKm <= w15Good.targetWeeklyKm * 0.50 + 0.001);
  assert.equal(w15Good.allowQualityWorkouts, false);
  assert.equal(w15Good.maxAllowedIntensity, 'low');

  // 2b. Moderate Ermuedung (schlechter Schlaf + erhoehter Stress) -> Mi/Fr verkuerzt & LR 8–10 km (<= 50 %) oder Ruhetag!
  const modFatigueDays = makeGoodHealthDays('2027-03-08');
  modFatigueDays[0] = { ...modFatigueDays[0], sleepTotalMinutes: 370, stressAvg: 56 };
  const modFatigue = analyzeAmazfitFatigueSignals(modFatigueDays, '2027-03-08');
  assert.equal(modFatigue.overallSeverity, 'moderate');
  const w15Mod = computeAdaptedNewWeekTargets({
    plannedWeek: w15,
    previousWeeks: [w14PerfGood],
    fatigueAnalysis: modFatigue,
    profileNotes: null,
    totalWeeks: 20,
  });
  assert.ok(w15Mod.targetWeeklyKm <= 18.5, `W15 Gesamtumfang muss bei moderater Ermuedung auch Mi/Fr verkuerzen: ${w15Mod.targetWeeklyKm}`);
  assert.ok(w15Mod.targetLongRunKm >= 8.0 && w15Mod.targetLongRunKm <= 10.0, `Erwartet 8-10 km bei moderater Ermuedung, erhalten: ${w15Mod.targetLongRunKm}`);
  assert.ok(w15Mod.targetLongRunKm <= w15Mod.targetWeeklyKm * 0.50 + 0.001, 'W15 LR muss auch bei moderater Ermuedung <= 50 % bleiben');
  assert.equal(w15Mod.allowSkipLongRun, true);
  assert.equal(w15Mod.allowQualityWorkouts, false);

  // 2c. Starke Ermuedung (hoher Ruhepuls + Schlafdefizit) -> Ruhetag (0 km Long Run) & nur sehr kurze lockere Einheiten!
  const strongFatigueDays = makeGoodHealthDays('2027-03-08');
  strongFatigueDays[0] = { ...strongFatigueDays[0], restingHrBpm: 51, sleepTotalMinutes: 300 };
  const strongFatigue = analyzeAmazfitFatigueSignals(strongFatigueDays, '2027-03-08');
  assert.equal(strongFatigue.overallSeverity, 'strong');
  const w15Strong = computeAdaptedNewWeekTargets({
    plannedWeek: w15,
    previousWeeks: [w14PerfGood],
    fatigueAnalysis: strongFatigue,
    profileNotes: null,
    totalWeeks: 20,
  });
  assert.equal(w15Strong.targetLongRunKm, 0, `Erwartet Ruhetag (0 km) bei starker Ermuedung, erhalten: ${w15Strong.targetLongRunKm}`);
  assert.ok(w15Strong.targetWeeklyKm <= 10.0);
  assert.equal(w15Strong.allowSkipLongRun, true);
  assert.equal(w15Strong.allowQualityWorkouts, false);
  const cappedStrongDays = enforceNewWeekSafetyCaps({
    days: w15Days,
    adaptedTargets: w15Strong,
    avgRunPaceSecPerKm: 323,
    weekType: 'recovery',
  });
  assert.equal(cappedStrongDays.days.find((d) => d.sessionDate === '2027-03-14')!.workoutType, 'rest');

  // 2d. Schmerzen/Beschwerden TROTZ perfekter Wearable-Werte -> Lauf vollstaendig auslassen (Ruhetag)!
  const goodWearableWithPain = analyzeAmazfitFatigueSignals(
    makeGoodHealthDays('2027-03-08'),
    '2027-03-08',
    { workoutType: 'easy_run', intensity: 'low' },
    'Schmerzen an der rechten Achillessehne seit gestern'
  );
  assert.equal(goodWearableWithPain.shouldSuggestRecoveryAdaptation, true);
  assert.equal(goodWearableWithPain.overallSeverity, 'strong');
  const w15Pain = computeAdaptedNewWeekTargets({
    plannedWeek: w15,
    previousWeeks: [w14PerfGood],
    fatigueAnalysis: goodWearableWithPain,
    profileNotes: 'Schmerzen an der rechten Achillessehne seit gestern',
    totalWeeks: 20,
  });
  assert.equal(w15Pain.targetLongRunKm, 0);
  assert.ok(w15Pain.targetWeeklyKm <= 8.5);
  assert.equal(w15Pain.allowSkipLongRun, true);
  const cappedPainDays = enforceNewWeekSafetyCaps({
    days: w15Days,
    adaptedTargets: w15Pain,
    avgRunPaceSecPerKm: 323,
    weekType: 'recovery',
  });
  const cappedSun = cappedPainDays.days.find((d) => d.sessionDate === '2027-03-14')!;
  assert.equal(cappedSun.workoutType, 'rest');
  assert.equal(cappedSun.targetDistanceKm, 0);

  // 3. W16 & W17 (Variante A): 28,8 / 14,4 km (50,0 %) -> 31,5 / 15,7 km (49,8 %), strikt <= 50 % Anteil!
  assert.equal(w16.weekType, 'build');
  assert.equal(w16.targetWeeklyKm, 28.8);
  assert.equal(w16.targetLongRunKm, 14.4);
  assert.ok(w16.targetWeeklyKm < w14.targetWeeklyKm, 'W16 muss nach konservativer W15 unter W14 bleiben');
  assert.ok(w16.targetLongRunKm <= w16.targetWeeklyKm * 0.50 + 0.001, 'W16 LR muss <= 50 % betragen');
  assert.ok((w16.targetLongRunKm - w15.targetLongRunKm) / w15.targetLongRunKm <= 0.236);
  assert.match(w16.focusSummary, /keine Entlastungswoche|Wiedereinstieg nach Regenerationswoche W15/i);

  // 3b. Anti-Aufholschutz W15 -> W16 -> W17 mit relativer Begrenzung & strikter 50-%-Grenze:
  //     - Moderate Ermuedung in W15 (18,0 km / 9,0 km LR): W16 <= 21,6 km & LR <= 10,8 km (<= 50 %); W17 <= 23,7 km & LR <= 11,8 km (<= 50 %)!
  const w16AfterModW15 = computeAdaptedNewWeekTargets({
    plannedWeek: w16,
    previousWeeks: [
      {
        ...w14PerfGood,
        weekNumber: 15,
        weekType: 'recovery',
        targetWeeklyKm: 18.0,
        actualRunKm: 18.0,
        targetLongRunKm: 9.0,
        longestActualRunKm: 9.0,
      },
    ],
    fatigueAnalysis: analyzeAmazfitFatigueSignals(makeGoodHealthDays('2027-03-15'), '2027-03-15'),
    profileNotes: null,
    totalWeeks: 20,
  });
  assert.equal(w16AfterModW15.targetWeeklyKm, 21.6);
  assert.equal(w16AfterModW15.targetLongRunKm, 10.8);
  assert.ok(w16AfterModW15.targetLongRunKm <= w16AfterModW15.targetWeeklyKm * 0.50 + 0.001);

  const w17AfterReducedW16 = computeAdaptedNewWeekTargets({
    plannedWeek: w17,
    previousWeeks: [
      {
        ...w14PerfGood,
        weekNumber: 16,
        weekType: 'build',
        targetWeeklyKm: w16AfterModW15.targetWeeklyKm,
        actualRunKm: w16AfterModW15.targetWeeklyKm,
        targetLongRunKm: w16AfterModW15.targetLongRunKm,
        longestActualRunKm: w16AfterModW15.targetLongRunKm,
      },
    ],
    fatigueAnalysis: analyzeAmazfitFatigueSignals(makeGoodHealthDays('2027-03-22'), '2027-03-22'),
    profileNotes: null,
    totalWeeks: 20,
  });
  assert.equal(w17AfterReducedW16.targetWeeklyKm, 23.7);
  assert.equal(w17AfterReducedW16.targetLongRunKm, 11.8);
  assert.ok(w17AfterReducedW16.targetLongRunKm <= w17AfterReducedW16.targetWeeklyKm * 0.50 + 0.001);
  assert.ok((w17AfterReducedW16.targetWeeklyKm - 21.6) / 21.6 <= 0.10, 'Laufzeit-Adaption W16->W17 strikt <= +10,0 %');

  // Exakter Grenzfall knapp ueber +10 % (28,6 -> 31,5 km waeren +10,14 %): Laufzeit-Adaption kappt auf <= +10,0 % (31,4 km)!
  const w17Borderline = computeAdaptedNewWeekTargets({
    plannedWeek: w17,
    previousWeeks: [
      {
        ...w14PerfGood,
        weekNumber: 16,
        weekType: 'build',
        targetWeeklyKm: 28.8,
        actualRunKm: 28.6,
        targetLongRunKm: 14.4,
        longestActualRunKm: 14.4,
      },
    ],
    fatigueAnalysis: analyzeAmazfitFatigueSignals(makeGoodHealthDays('2027-03-22'), '2027-03-22'),
    profileNotes: null,
    totalWeeks: 20,
  });
  assert.equal(w17Borderline.targetWeeklyKm, 31.4);
  assert.ok((w17Borderline.targetWeeklyKm - 28.6) / 28.6 <= 0.10);

  // Praezisierte Regenerationswochen-Warnung unterscheidet klar zwischen W08/W12 (4 Laeufe) und Post-HM W15 (3 Laeufe)
  const recWarning = bp.warnings.find((msg) => /Regenerationswochen-Hinweis/i.test(msg)) ?? '';
  assert.match(recWarning, /W08\/W12.*4 kuerzere/i);
  assert.match(recWarning, /Post-HM-Regenerationswoche W15.*3 lockeren Laeufen/i);

  // 3c. Randfall < 5,2 km laengster Lauf in W15 (z. B. 10,0 km gesamt / 4,0 km laengster Lauf):
  //     KEIN starres Hochziehen auf 6,5 km – weder in computeAdaptedNewWeekTargets noch in enforceNewWeekSafetyCaps!
  const w16AfterVeryShortW15 = computeAdaptedNewWeekTargets({
    plannedWeek: w16,
    previousWeeks: [
      {
        ...w14PerfGood,
        weekNumber: 15,
        weekType: 'recovery',
        targetWeeklyKm: 10.0,
        actualRunKm: 10.0,
        targetLongRunKm: 0,
        longestActualRunKm: 4.0,
      },
    ],
    fatigueAnalysis: analyzeAmazfitFatigueSignals(makeGoodHealthDays('2027-03-15'), '2027-03-15'),
    profileNotes: null,
    totalWeeks: 20,
  });
  assert.equal(w16AfterVeryShortW15.targetWeeklyKm, 12.0, `Erwartet max. +20 % (12,0 km), erhalten: ${w16AfterVeryShortW15.targetWeeklyKm}`);
  assert.equal(w16AfterVeryShortW15.targetLongRunKm, 4.9, `Erwartet max. +24 % (4,9 km statt 6,5 km), erhalten: ${w16AfterVeryShortW15.targetLongRunKm}`);
  assert.ok(w16AfterVeryShortW15.targetLongRunKm <= w16AfterVeryShortW15.targetWeeklyKm * 0.50 + 0.001);
  const w16DaysRaw = makeDays(w16);
  const cappedShortW16 = enforceNewWeekSafetyCaps({
    days: w16DaysRaw,
    adaptedTargets: w16AfterVeryShortW15,
    avgRunPaceSecPerKm: 323,
    weekType: 'build',
  });
  const cappedW16Sun = cappedShortW16.days.find((d) => d.sessionDate === '2027-03-21')!;
  assert.equal(cappedW16Sun.workoutType, 'easy_run');
  assert.ok(cappedW16Sun.targetDistanceKm <= 5.2, `Randfall < 5,2 km darf nicht auf 6,5 km hochgezogen werden: ${cappedW16Sun.targetDistanceKm}`);

  // 4. W17 Spitzenwoche (31,5 km / 15,7 km Orientierung): bei Ermuedung/Beschwerden zusaetzlich reduzierbar!
  assert.equal(w17.weekType, 'peak');
  assert.equal(w17.targetWeeklyKm, 31.5);
  assert.equal(w17.targetLongRunKm, 15.7);
  assert.ok(w17.targetLongRunKm <= w17.targetWeeklyKm * 0.50 + 0.001);
  const w17Days = makeDays(w17);
  const w17Lr = w17Days.find((d) => d.sessionDate === '2027-03-28')!;
  assert.match(w17Lr.notes ?? '', /Orientierungswert.*Belastungsverträglichkeit/i);
  const w17Mod = computeAdaptedNewWeekTargets({
    plannedWeek: w17,
    previousWeeks: [{ ...w14PerfGood, weekNumber: 16, targetWeeklyKm: 28.8, actualRunKm: 28.8, targetLongRunKm: 14.4, longestActualRunKm: 14.4 }],
    fatigueAnalysis: modFatigue,
    profileNotes: null,
    totalWeeks: 20,
  });
  assert.ok(w17Mod.targetLongRunKm <= 14.0, `W17 LR muss bei moderater Ermuedung reduziert werden: ${w17Mod.targetLongRunKm}`);
  assert.ok(w17Mod.targetLongRunKm <= w17Mod.targetWeeklyKm * 0.50 + 0.001);
  assert.equal(w17Mod.allowQualityWorkouts, false);
  const w17Pain = computeAdaptedNewWeekTargets({
    plannedWeek: w17,
    previousWeeks: [{ ...w14PerfGood, weekNumber: 16, targetWeeklyKm: 28.8, actualRunKm: 28.8, targetLongRunKm: 14.4, longestActualRunKm: 14.4 }],
    fatigueAnalysis: goodWearableWithPain,
    profileNotes: 'Knieschmerzen nach langem Lauf',
    totalWeeks: 20,
  });
  assert.ok(w17Pain.targetLongRunKm <= 11.0, `W17 LR muss bei Schmerzen stark reduziert werden: ${w17Pain.targetLongRunKm}`);
  assert.equal(w17Pain.maxAllowedIntensity, 'low');

  // 4b. Zielbewertung: A-Ziel 3:50 bleibt unverbindliche Orientierung, B-Ziel ohne Wettkampfdaten NICHT als Prognose
  const goalCheck = evaluateMarathonGoalReadiness({
    profile,
    history,
    fitnessSignals: { vo2Max: 56, restingHrBpm: 43, trainingLoad: 472 },
    raceBenchmarks: null,
    weeksRemaining: 20,
    projectedPeakWeeklyKm: bp.peakWeeklyKm,
    projectedMaxLongRunKm: bp.maxTrainingLongRunKm,
    currentWeekNumber: 1,
  });
  assert.equal(goalCheck.aGoal?.status, 'ambitious_watch');
  assert.equal(goalCheck.allowMarathonPaceWorkouts, false);
  assert.equal(goalCheck.bGoal.estimatedTimeRangeDe, null);
  assert.equal(goalCheck.bGoal.estimatedPaceRangeDe, null);
  assert.equal(goalCheck.bGoal.isPreliminary, true);
  assert.match(goalCheck.bGoal.labelDe, /Noch nicht zuverlässig bestimmbar/i);

  // 5. W18 & W19 Tapering (Variante A): 23,3 / 11,1 km -> 15,7 / 7,7 km, sauber gegen W17 (nicht W14!)
  assert.equal(w18.weekType, 'taper');
  assert.equal(w18.targetWeeklyKm, 23.3);
  assert.equal(w18.targetLongRunKm, 11.1);
  assert.ok(w18.targetLongRunKm <= w18.targetWeeklyKm * 0.50 + 0.001);
  assert.equal(w19.weekType, 'taper');
  assert.equal(w19.targetWeeklyKm, 15.7);
  assert.equal(w19.targetLongRunKm, 7.7);
  assert.ok(w19.targetLongRunKm <= w19.targetWeeklyKm * 0.50 + 0.001);
  const w18Days = makeDays(w18);
  const w18StridesCount = w18Days.filter((d) => /Steigerungen/i.test(d.notes ?? '')).length;
  assert.equal(w18StridesCount, 1, 'W18 Tapering 1 sollte maximal 1x Steigerungen enthalten');
  const w19Days = makeDays(w19);
  assert.equal(w19Days.filter((d) => d.workoutType === 'rest').length, 4);

  // 5b. Laufzeit-Berechnung von W18 bei real reduziertem W17 (z. B. 23,7 km / 11,8 km LR -> W18 <= 17,5 km / <= 8,3 km)!
  const w18AfterReducedW17 = computeAdaptedNewWeekTargets({
    plannedWeek: w18,
    previousWeeks: [
      {
        ...w14PerfGood,
        weekNumber: 17,
        weekType: 'peak',
        targetWeeklyKm: 23.7,
        actualRunKm: 23.7,
        targetLongRunKm: 11.8,
        longestActualRunKm: 11.8,
      },
    ],
    fatigueAnalysis: analyzeAmazfitFatigueSignals(makeGoodHealthDays('2027-03-29'), '2027-03-29'),
    profileNotes: null,
    totalWeeks: 20,
  });
  assert.equal(w18AfterReducedW17.targetWeeklyKm, 17.5);
  assert.equal(w18AfterReducedW17.targetLongRunKm, 8.3);
  assert.ok(w18AfterReducedW17.targetLongRunKm <= w18AfterReducedW17.targetWeeklyKm * 0.50 + 0.001);

  // 5c. Validator prueft sowohl konsistente 50-%-Grenze (W15–W19) als auch W18-Tapering gegen W17!
  const w1DaysForVal = makeDays(bp.weeks[0]);
  const valDaily = {
    workoutType: 'easy_run' as const,
    intensity: 'low' as const,
    targetDistanceKm: w1DaysForVal[0].targetDistanceKm,
    targetDurationMin: w1DaysForVal[0].targetDurationMin,
    targetPaceRange: w1DaysForVal[0].targetPaceRange,
    summary: 'Lockerer Grundlagenlauf.',
    reasoning: ['Gute Basis.'],
    dataLimitationsNote: 'HRV und Recovery Score nicht verfuegbar.',
  };
  const valWeeklyPlan = {
    summary: 'Woche 1 startet mit 19,4 km auf 3 Laufeinheiten.',
    plannedWeeklyKm: 19.4,
    plannedRunDays: 3,
    days: w1DaysForVal.map((d) => ({
      date: d.sessionDate,
      workoutType: d.workoutType,
      intensity: d.intensity,
      targetDistanceKm: d.targetDistanceKm,
      targetDurationMin: d.targetDurationMin,
      targetPaceRange: d.targetPaceRange,
      notes: d.notes ?? '',
    })),
  };
  const bad50PctBp = {
    ...bp,
    weeks: bp.weeks.map((w) =>
      w.weekNumber === 15 ? { ...w, targetWeeklyKm: 24.6, targetLongRunKm: 13.8 } : w
    ),
  };
  const bad50Report = validatePlanBeforeActivation({
    blueprint: bad50PctBp,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    daily: valDaily,
    weeklyPlan: valWeeklyPlan,
  });
  assert.equal(bad50Report.isValid, false);
  assert.ok(bad50Report.errors.some((e) => /50-%-Grenze/i.test(e)));

  const badTaperBp = {
    ...bp,
    weeks: bp.weeks.map((w) =>
      w.weekNumber === 18 ? { ...w, targetWeeklyKm: 29.3, targetLongRunKm: 13.9 } : w
    ),
  };
  const badTaperReport = validatePlanBeforeActivation({
    blueprint: badTaperBp,
    profile,
    history,
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    daily: valDaily,
    weeklyPlan: valWeeklyPlan,
  });
  assert.equal(badTaperReport.isValid, false);
  assert.ok(badTaperReport.errors.some((e) => /Tapering-Woche 18/i.test(e)));

  // 5d. Herzfrequenzanzeige: KEINE pauschalen "Lauf-Ø 161 bpm"- oder "bpm"-Angaben in irgendeiner Laufeinheit W01–W20!
  for (const wk of bp.weeks) {
    const wkDays = makeDays(wk);
    for (const d of wkDays) {
      if (d.workoutType !== 'rest' && d.workoutType !== 'strength') {
        assert.doesNotMatch(d.targetHrHint ?? '', /Lauf-Ø|161|\bbpm\b/i, `Unerwuenschte pauschale HF in W${wk.weekNumber} ${d.sessionDate}: ${d.targetHrHint}`);
        assert.doesNotMatch(d.notes ?? '', /Lauf-Ø|161|\bbpm\b/i, `Unerwuenschte pauschale HF in Notiz W${wk.weekNumber} ${d.sessionDate}`);
      }
    }
  }

  // 6. W20 Wettkampfwoche (12.04.–18.04.2027) exakt wie vorgegeben
  const w20Days = makeDays(w20);
  const byDate = new Map(w20Days.map((d) => [d.sessionDate, d]));
  assert.equal(byDate.get('2027-04-12')!.workoutType, 'rest');
  assert.equal(byDate.get('2027-04-13')!.workoutType, 'easy_run');
  assert.equal(byDate.get('2027-04-14')!.workoutType, 'rest');
  assert.equal(byDate.get('2027-04-15')!.workoutType, 'recovery_run');
  assert.equal(byDate.get('2027-04-16')!.workoutType, 'rest');
  assert.equal(byDate.get('2027-04-17')!.workoutType, 'rest');
  assert.equal(byDate.get('2027-04-18')!.targetDistanceKm, 42.2);

  // 7. Unvollstaendige/veraltete Wearable-Daten bei Schmerzen: keine Daten erfunden, Beschwerden greifen trotzdem!
  const staleWithPain = analyzeAmazfitFatigueSignals(
    [],
    '2027-03-10',
    { workoutType: 'easy_run', intensity: 'low' },
    'Starke Schmerzen im Knie'
  );
  assert.equal(staleWithPain.hasFreshData, false);
  assert.equal(staleWithPain.shouldSuggestRecoveryAdaptation, true);
  assert.equal(staleWithPain.overallSeverity, 'strong');
  assert.ok(staleWithPain.unavailableMetrics.includes('hrv_rmssd_ms'));
  assert.ok(staleWithPain.unavailableMetrics.includes('recovery_score'));
});

// ============================================================================
// TEST-RUNNER
// ============================================================================

let passed = 0;
let failed = 0;

for (const tc of tests) {
  try {
    tc.run();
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
