/**
 * Regressionstests fuer die Korrektur der Recovery-Architektur:
 * 1. Neue Recovery-Engine als alleinige Entscheidungsgrundlage (Legacy-Fatigue & alte Profilnotizen entmachtet)
 * 2. Aktuelle Schmerz-/Krankheits-/Check-in-Overrides bleiben 100 % wirksam
 * 3. Same-Day-Sync in evaluateRunGate (HRV / Check-in / 2. Amazfit-Snapshot)
 * 4. 24-48h Horizon-Guardrail (max. 2 Einheiten bei moderaten Signalen; kein 4-Tage-Kuerzen)
 * 5. Europe/Vienna Zeitstempel-Umrechnung statt UTC
 * 6. Tagesempfehlung aus aktivem Plan statt veralteter running_coach_recommendations
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadTsModule(relPath, customStubs = {}) {
  const fullPath = path.resolve(projectRoot, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
    reportDiagnostics: true,
  });

  if (transpiled.diagnostics && transpiled.diagnostics.length > 0) {
    throw new Error(`TS diagnostics in ${relPath}: ${JSON.stringify(transpiled.diagnostics)}`);
  }

  const mod = { exports: {} };
  const stubRequire = (id) => (id in customStubs ? customStubs[id] : {});
  new Function('exports', 'require', 'module', transpiled.outputText)(
    mod.exports,
    stubRequire,
    mod
  );
  return mod.exports;
}

const coachRules = loadTsModule('supabase/functions/_shared/coach-rules.ts');
const runningCoach = loadTsModule('src/services/running-coach.ts', {
  '@/lib/supabase': { supabase: {} },
  '@/services/strava': { getTodayIsoVienna: () => '2026-12-07' },
});

function makeEmptyEvalSummary() {
  return {
    patches: [],
    missedCount: 0,
    missedKeySessionCount: 0,
    unplannedRunCount: 0,
    higherLoadCount: 0,
    lowerLoadCount: 0,
    shouldExpirePendingAdaptation: false,
    lateReconciliations: [],
  };
}

function makeGoodRecoveryContext(overrides = {}) {
  return {
    referenceDate: '2026-12-07',
    score: 79,
    status: 'provisional',
    statusLabel: 'Vorläufig',
    zone: 'green',
    isProvisional: true,
    confidence: 'medium',
    confidenceLabel: 'Mittel',
    coveragePct: 70,
    availableCoreFactors: 3,
    recommendedMaxIntensity: 'high',
    trend7d: {
      direction: 'stable',
      consecutiveDecliningDays: 0,
      medianScore: 76,
      validDays: 5,
    },
    checkIn: {
      isSubjectiveUserInput: true,
      hasTodayCheckIn: true,
      metricDate: '2026-12-07',
      feelingLevel: 4,
      feelingLabel: 'Gut',
      sorenessLevel: 0,
      sorenessLabel: 'Kein Muskelkater',
      hasPain: false,
      painArea: null,
      feelsSick: false,
    },
    safetyOverride: {
      active: false,
      maxRecommendedIntensity: 'high',
      reasons: [],
      warningTitle: null,
      warningMessage: null,
      guidanceDe: '',
    },
    ...overrides,
  };
}

function makeWeekSessions() {
  const mk = (id, date, weekday, title, workoutType, intensity, distKm, durMin) => ({
    id,
    weekId: 'week-1',
    sessionDate: date,
    weekday,
    title,
    workoutType,
    workoutTypeLabel: title,
    intensity,
    targetDurationMin: durMin,
    targetDistanceKm: distKm,
    targetPaceRange: workoutType === 'strength' ? 'Kein Tempo-Ziel' : '6:10 - 6:30 min/km',
    targetHrHint: 'Locker',
    notes: null,
    planLocked: false,
    status: 'open',
    completionSource: null,
    syncUncertain: false,
    statusReason: null,
    manualCompletedAt: null,
    manualNote: null,
    matchedStravaActivityId: null,
    actualDistanceKm: null,
    actualDurationMin: null,
    actualAvgPaceSecPerKm: null,
    actualAvgHr: null,
    complianceRating: null,
  });

  return [
    mk('s1', '2026-12-07', 'Montag', 'Lockerer Dauerlauf', 'easy_run', 'low', 5.2, 34),
    mk('s2', '2026-12-08', 'Dienstag', 'Krafttraining', 'strength', 'moderate', 0, 45),
    mk('s3', '2026-12-10', 'Donnerstag', 'Dauerlauf', 'easy_run', 'moderate', 8.0, 50),
    mk('s4', '2026-12-13', 'Sonntag', 'Langer Lauf', 'long_run', 'moderate', 14.0, 90),
  ];
}

const tests = [];
const test = (name, run) => tests.push({ name, run });

test('1. Legacy-Entmachtung: Altes RHF+Schlaf-Signal & alte Profilnotiz loesen KEINEN Trigger aus, wenn neue Recovery positiv ist', () => {
  const legacyStrongFatigue = {
    hasFreshData: true,
    latestHealthDate: '2026-12-06',
    signals: [
      {
        metric: 'resting_hr',
        severity: 'strong',
        currentValue: 50,
        baselineValue: 43.9,
        baselineDays: 10,
        summaryDe: 'Ruhepuls deutlich erhoeht (50 bpm vs. Baseline 44 bpm, +6,1 bpm).',
      },
      {
        metric: 'sleep',
        severity: 'moderate',
        currentValue: 419,
        baselineValue: 499,
        baselineDays: 10,
        summaryDe: 'Reduzierter Schlaf (6h 59m vs. Baseline 8h 19m).',
      },
      {
        metric: 'subjective_complaint',
        severity: 'strong',
        currentValue: 2,
        baselineValue: null,
        baselineDays: 0,
        summaryDe: 'Alte Profilnotiz ueber Muedigkeit vor 2 Wochen.',
      },
    ],
    ignoredMetrics: [],
    unavailableMetrics: ['recovery_score', 'hrv_rmssd_ms'],
    shouldSuggestRecoveryAdaptation: true,
    requiresUserConfirmation: true,
    overallSeverity: 'strong',
    summaryDe: 'Erholungsorientierter Vorschlag aufgrund realer Amazfit-Signale.',
  };

  const decision = coachRules.decideAdaptationTrigger(
    makeEmptyEvalSummary(),
    legacyStrongFatigue,
    true,
    makeGoodRecoveryContext(),
    { workoutType: 'easy_run', intensity: 'low' },
    null
  );

  assert.equal(decision.shouldProposeAdaptation, false);
  assert.equal(decision.triggerType, null);
});

test('2. Aktuelle Schmerz- & Krankheits-Overrides aus Check-in bleiben 100 % wirksam', () => {
  const emptyFatigue = {
    hasFreshData: true,
    latestHealthDate: '2026-12-07',
    signals: [],
    ignoredMetrics: [],
    unavailableMetrics: [],
    shouldSuggestRecoveryAdaptation: false,
    requiresUserConfirmation: true,
    overallSeverity: 'none',
    summaryDe: 'Keine Ermuedungssignale.',
  };

  const painDecision = coachRules.decideAdaptationTrigger(
    makeEmptyEvalSummary(),
    emptyFatigue,
    true,
    makeGoodRecoveryContext({
      checkIn: {
        ...makeGoodRecoveryContext().checkIn,
        hasPain: true,
        painArea: 'Knie links',
      },
    }),
    { workoutType: 'easy_run', intensity: 'low' },
    null
  );
  assert.equal(painDecision.shouldProposeAdaptation, true);
  assert.equal(painDecision.triggerType, 'recovery_signal');

  const sickDecision = coachRules.decideAdaptationTrigger(
    makeEmptyEvalSummary(),
    emptyFatigue,
    true,
    makeGoodRecoveryContext({
      checkIn: {
        ...makeGoodRecoveryContext().checkIn,
        feelsSick: true,
      },
    }),
    { workoutType: 'easy_run', intensity: 'low' },
    null
  );
  assert.equal(sickDecision.shouldProposeAdaptation, true);
  assert.equal(sickDecision.triggerType, 'recovery_signal');
});

test('3. Same-Day-Sync in evaluateRunGate: neuer HRV/Check-in/Snapshot am selben Tag triggert Evaluierung', () => {
  const gate = coachRules.evaluateRunGate({
    todayVienna: '2026-12-07',
    nowMs: Date.parse('2026-12-07T08:05:00.000Z'),
    lastEvaluatedAt: '2026-12-07T08:00:00.000Z',
    lastEvaluatedStravaSyncAt: '2026-12-07T07:55:00.000Z',
    lastEvaluatedHealthDate: '2026-12-07',
    currentStravaLastSyncAt: '2026-12-07T07:55:00.000Z',
    currentLatestHealthDate: '2026-12-07',
    latestRecoveryInputUpdatedAt: '2026-12-07T08:02:00.000Z',
    hasActiveWeekDetailGenerated: true,
    hasUncertainPastSessions: false,
  });

  assert.equal(gate.shouldEvaluate, true);
  assert.equal(gate.reason, 'new_recovery_input');
});

test('4. 24-48h Horizon-Guardrail: moderates Recovery-Signal aendert max. 07.12. & 08.12., NICHT 10.12. & 13.12.', () => {
  const sessions = makeWeekSessions();
  const moderateRecovery = makeGoodRecoveryContext({
    zone: 'yellow',
    score: 52,
    confidence: 'limited',
    safetyOverride: {
      active: false,
      maxRecommendedIntensity: 'moderate',
      reasons: [],
      warningTitle: null,
      warningMessage: null,
      guidanceDe: '',
    },
  });

  const scoped = coachRules.scopeEditableSessionsForRecovery(
    sessions,
    '2026-12-07',
    moderateRecovery
  );
  assert.deepEqual(
    scoped.map((s) => s.sessionDate),
    ['2026-12-07', '2026-12-08']
  );

  // Selbst wenn Gemini alle 4 Tage vorschlaegt, filtert validateAdaptationProposal 10.12. & 13.12. heraus!
  const candidateChanges = sessions.map((s) => ({
    sessionId: s.id,
    sessionDate: s.sessionDate,
    changeSummary: 'Belastung leicht reduziert',
    reason: 'Schonende Entlastung anhand moderater Recovery-Signale.',
    after: {
      title: s.title,
      workoutType: s.workoutType,
      workoutTypeLabel: s.workoutTypeLabel,
      intensity: 'low',
      targetDurationMin: Math.max(25, s.targetDurationMin - 5),
      targetDistanceKm: s.workoutType === 'strength' ? 0 : Math.max(4.0, s.targetDistanceKm - 1.2),
      targetPaceRange: s.targetPaceRange,
      targetHrHint: s.targetHrHint,
      notes: s.notes,
    },
  }));

  const report = coachRules.validateAdaptationProposal({
    todayVienna: '2026-12-07',
    weekSessions: sessions,
    originalWeekTargetKm: 27.2,
    runsPerWeek: 3,
    avgWeeklyRunKm4Weeks: 25,
    longestRunKmLast8Weeks: 15,
    triggerType: 'recovery_signal',
    candidateChanges,
    recovery: moderateRecovery,
  });

  assert.equal(report.isValid, true);
  assert.deepEqual(
    report.validatedChanges.map((c) => c.sessionDate),
    ['2026-12-07', '2026-12-08']
  );
  assert.ok(report.adjustmentsApplied.length >= 2);
});

test('5. Europe/Vienna Zeitzone: 23:30 UTC am 06.12. wird korrekt als 07.12. (Wien) erkannt', () => {
  const viennaDate = runningCoach.formatIsoTimestampToViennaDate('2026-12-06T23:30:00.000Z');
  assert.equal(viennaDate, '2026-12-07');
});

test('6. Datumswiderspruch behoben: Aktiver Plan (07.12. 5,2 km) schlaegt veraltete dailyRec (06.12. Ruhetag)', () => {
  const resolved = runningCoach.resolveCoachDailyCardData({
    todayIso: '2026-12-07',
    adaptivePlan: {
      plan: {
        id: 'plan-1',
        start_date: '2026-12-07',
        end_date: '2027-04-18',
        title: '19-Wochen Marathonplan',
      },
      weeks: [],
      currentWeek: { id: 'w1', week_number: 1, start_date: '2026-12-07', end_date: '2026-12-13' },
      allSessions: [],
      currentWeekSessions: [
        {
          id: 's1',
          session_date: '2026-12-07',
          title: 'Lockerer Einstiegslauf',
          workout_type: 'easy_run',
          workout_type_label: 'Lockerer Lauf',
          intensity: 'low',
          target_duration_min: 34,
          target_distance_km: 5.2,
          target_pace_range: '6:15 - 6:35 min/km',
          target_hr_hint: 'Locker im Gespraechstempo',
          notes: 'Start von Woche 1.',
          status_reason: 'Fuer heute geplant.',
        },
      ],
      pendingAdaptation: null,
    },
    legacyDailyRec: {
      recommendation_date: '2026-12-06',
      workout_json: {
        workoutType: 'rest',
        workoutTypeLabel: 'Ruhetag',
        intensity: 'rest',
        title: 'Ruhetag vor offiziellem Start von Woche 1',
        summary: 'Morgen startet Woche 1.',
        targetDurationMin: 0,
        targetDistanceKm: 0,
        targetPaceRange: 'Kein Tempo-Ziel',
        targetHrHint: null,
        reasoning: [],
      },
    },
  });

  assert.ok(resolved);
  assert.equal(resolved.source, 'active_plan');
  assert.equal(resolved.workoutType, 'easy_run');
  assert.equal(resolved.targetDistanceKm, 5.2);
});

test('7. Bereinigung aller 6 veralteten Belastungs-Praefixe (Tageskarte & Wochenkarten, gueltige Hinweise bleiben unveraendert)', () => {
  const expectedInstruction =
    'Gesprächstest: ganze Sätze möglich · RPE 3–4/10 – ohne erfundene HF-Zonen.';

  // Alle 6 zulässigen veralteten Präfix-Varianten
  const allSixPrefixes = [
    'Konservativ wegen erhoehter Belastungssignale:',
    'Konservativ wegen erhöhter Belastungssignale:',
    'Dosiert wegen erhoehter Belastungssignale:',
    'Dosiert wegen erhöhter Belastungssignale:',
    'Vorsichtig wegen erhoehter Belastungssignale:',
    'Vorsichtig wegen erhöhter Belastungssignale:',
  ];

  for (const prefix of allSixPrefixes) {
    assert.equal(
      runningCoach.sanitizeTrainingEffortHint(`${prefix} ${expectedInstruction}`),
      expectedInstruction,
      `Praefix "${prefix}" muss sauber entfernt werden`
    );
    // Abwaertskompatibler Alias liefert exakt dasselbe Ergebnis
    assert.equal(
      runningCoach.sanitizeDailyCardEffortHint(`${prefix} ${expectedInstruction}`),
      expectedInstruction
    );
  }

  // Andere gueltige Hinweise bleiben vollstaendig unveraendert
  assert.equal(
    runningCoach.sanitizeTrainingEffortHint(expectedInstruction),
    expectedInstruction
  );
  assert.equal(
    runningCoach.sanitizeTrainingEffortHint('135–145 bpm (GA1, entspanntes Tempo)'),
    '135–145 bpm (GA1, entspanntes Tempo)'
  );
  assert.equal(
    runningCoach.sanitizeTrainingEffortHint('Locker starten · Konservativ wegen erhoehter Belastungssignale: im Mittelteil'),
    'Locker starten · Konservativ wegen erhoehter Belastungssignale: im Mittelteil'
  );
  assert.equal(runningCoach.sanitizeTrainingEffortHint(null), null);
  assert.equal(runningCoach.sanitizeTrainingEffortHint('   '), null);

  // Tageskarte (End-to-End ueber resolveCoachDailyCardData)
  const resolved = runningCoach.resolveCoachDailyCardData({
    todayIso: '2026-12-07',
    adaptivePlan: {
      plan: {
        id: 'plan-1',
        start_date: '2026-12-07',
        end_date: '2027-04-18',
        title: '19-Wochen Marathonplan',
      },
      weeks: [],
      currentWeek: { id: 'w1', week_number: 1, start_date: '2026-12-07', end_date: '2026-12-13' },
      allSessions: [],
      currentWeekSessions: [
        {
          id: '40da1f25-f1d0-4110-baa7-2f9dbe8d3f6d',
          session_date: '2026-12-07',
          title: 'Lockerer Einstiegslauf',
          workout_type: 'easy_run',
          workout_type_label: 'Lockerer Lauf',
          intensity: 'low',
          target_duration_min: 34,
          target_distance_km: 5.2,
          target_pace_range: '6:15 - 6:35 min/km',
          target_hr_hint: `Konservativ wegen erhoehter Belastungssignale: ${expectedInstruction}`,
          notes: 'Start von Woche 1.',
          status_reason: 'Fuer heute geplant.',
        },
      ],
      pendingAdaptation: null,
    },
    legacyDailyRec: null,
  });

  assert.ok(resolved);
  assert.equal(resolved.targetHrHint, expectedInstruction);

  // Wochenkarten (current-week-card.tsx & plan-preview-card.tsx):
  // Pruefen, dass beide Komponenten sanitizeTrainingEffortHint verwenden und kein rohes target_hr_hint rendern
  const currentWeekCardSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'components', 'coach', 'current-week-card.tsx'),
    'utf8'
  );
  const planPreviewCardSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'components', 'coach', 'plan-preview-card.tsx'),
    'utf8'
  );

  assert.match(currentWeekCardSrc, /sanitizeTrainingEffortHint\(session\.target_hr_hint\)/);
  assert.doesNotMatch(currentWeekCardSrc, /<Text[^>]*>\{session\.target_hr_hint\}<\/Text>/);
  assert.match(planPreviewCardSrc, /sanitizeTrainingEffortHint\(session\.target_hr_hint\)/);
  assert.doesNotMatch(planPreviewCardSrc, /<Text[^>]*>\{session\.target_hr_hint\}<\/Text>/);
});

let failed = 0;
for (const t of tests) {
  try {
    t.run();
    console.log(`PASS  ${t.name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${t.name}\n`, err);
  }
}

console.log(
  `\nErgebnis: ${tests.length - failed}/${tests.length} Recovery-Architektur-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
