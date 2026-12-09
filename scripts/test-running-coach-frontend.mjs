/**
 * Frontend-Unit-Tests fuer die reinen Hilfsfunktionen in src/services/running-coach.ts (Phase 9.2-E).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const servicePath = path.resolve('src/services/running-coach.ts');
const source = fs.readFileSync(servicePath, 'utf8');
const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
  },
  reportDiagnostics: true,
});

if (transpiled.diagnostics && transpiled.diagnostics.length > 0) {
  console.error('TS diagnostics in running-coach.ts:', transpiled.diagnostics);
  process.exit(1);
}

const mod = { exports: {} };
const stubRequire = (id) => {
  if (id === '@/lib/supabase') return { supabase: {} };
  if (id === '@/services/strava') return { getTodayIsoVienna: () => '2026-11-27' };
  return {};
};
new Function('exports', 'require', 'module', transpiled.outputText)(mod.exports, stubRequire, mod);

const rc = mod.exports;
const tests = [];
const test = (name, run) => tests.push({ name, run });

test('Status-Badges: Alle 7 Anzeigestatus korrekt zugeordnet', () => {
  const today = '2026-11-27';
  assert.equal(
    rc.getSessionDisplayStatus({ status: 'rest', completion_source: null, sync_uncertain: false, session_date: today, workout_type: 'rest' }, today).label,
    'Ruhetag'
  );
  assert.deepEqual(
    rc.getSessionDisplayStatus({ status: 'completed', completion_source: 'strava', sync_uncertain: false, session_date: '2026-11-26', workout_type: 'easy_run' }, today),
    { kind: 'completed_strava', label: 'Erledigt', subLabel: 'Strava' }
  );
  assert.deepEqual(
    rc.getSessionDisplayStatus({ status: 'completed', completion_source: 'manual', sync_uncertain: false, session_date: '2026-11-26', workout_type: 'strength' }, today),
    { kind: 'completed_manual', label: 'Erledigt', subLabel: 'Manuell' }
  );
  assert.equal(
    rc.getSessionDisplayStatus({ status: 'missed', completion_source: null, sync_uncertain: false, session_date: '2026-11-26', workout_type: 'tempo' }, today).label,
    'Verpasst'
  );
  assert.equal(
    rc.getSessionDisplayStatus({ status: 'open', completion_source: null, sync_uncertain: true, session_date: '2026-11-26', workout_type: 'easy_run' }, today).label,
    'Synchronisierung noch ausstehend'
  );
  assert.equal(
    rc.getSessionDisplayStatus({ status: 'open', completion_source: null, sync_uncertain: false, session_date: '2026-11-28', workout_type: 'long_run' }, today).label,
    'Geplant'
  );
  assert.equal(
    rc.getSessionDisplayStatus({ status: 'open', completion_source: null, sync_uncertain: false, session_date: today, workout_type: 'intervals' }, today).label,
    'Offen'
  );
});

test('Manuelle Bestaetigung & Undo-Berechtigung: Krafttraining ohne Distanz, Strava-Link nie rueckgaengig', () => {
  const today = '2026-11-27';
  assert.equal(rc.isDistanceEligibleWorkout('strength'), false);
  assert.equal(rc.isDistanceEligibleWorkout('rest'), false);
  assert.equal(rc.isDistanceEligibleWorkout('easy_run'), true);
  assert.equal(rc.isDistanceEligibleWorkout('long_run'), true);

  assert.equal(
    rc.canMarkSessionManually({ workout_type: 'easy_run', session_date: today, status: 'open', matched_strava_activity_id: null }, today),
    true
  );
  assert.equal(
    rc.canMarkSessionManually({ workout_type: 'easy_run', session_date: '2026-11-28', status: 'open', matched_strava_activity_id: null }, today),
    false
  );
  assert.equal(
    rc.canMarkSessionManually({ workout_type: 'rest', session_date: today, status: 'rest', matched_strava_activity_id: null }, today),
    false
  );
  assert.equal(
    rc.canUndoManualSession({ status: 'completed', completion_source: 'manual', matched_strava_activity_id: null }),
    true
  );
  assert.equal(
    rc.canUndoManualSession({ status: 'completed', completion_source: 'strava', matched_strava_activity_id: 'act-1' }),
    false
  );
});

test('Eingabe-Parser: Deutsches Komma & Grenzen fuer Dauer und Distanz', () => {
  assert.deepEqual(rc.parseOptionalManualDuration(''), { value: null });
  assert.deepEqual(rc.parseOptionalManualDuration('45'), { value: 45 });
  assert.ok(rc.parseOptionalManualDuration('0').error);
  assert.ok(rc.parseOptionalManualDuration('700').error);

  assert.deepEqual(rc.parseOptionalManualDistance(''), { value: null });
  assert.deepEqual(rc.parseOptionalManualDistance('8,5'), { value: 8.5 });
  assert.deepEqual(rc.parseOptionalManualDistance('12.25'), { value: 12.25 });
  assert.ok(rc.parseOptionalManualDistance('0').error);
  assert.ok(rc.parseOptionalManualDistance('150').error);
});

test('Labels: Phasen, Wochentypen und Ausloeser vollstaendig auf Deutsch', () => {
  assert.equal(rc.getPhaseLabelDe('base'), 'Grundlagenphase');
  assert.equal(rc.getPhaseLabelDe('taper'), 'Tapering');
  assert.equal(rc.getWeekTypeLabelDe('build'), 'Belastungswoche');
  assert.equal(rc.getWeekTypeLabelDe('recovery'), 'Regenerationswoche');
  assert.equal(rc.getTriggerLabelDe('recovery_signal'), 'Erholung & Amazfit-Signale');
});

test('Phase 10 UI-Helfer: Klare Trennung Laufen/Kraft/Ruhetag, konkrete Laeufe & Wettkampfwoche', () => {
  assert.deepEqual(rc.getWorkoutCategoryDe('easy_run'), { kind: 'run', label: 'Laufen' });
  assert.deepEqual(rc.getWorkoutCategoryDe('strength'), { kind: 'strength', label: 'Krafttraining' });
  assert.deepEqual(rc.getWorkoutCategoryDe('rest'), { kind: 'rest', label: 'Ruhetag' });
  assert.deepEqual(rc.getWorkoutCategoryDe('cross_training'), { kind: 'cross', label: 'Cross-Training' });

  // Zaehlt in normalen Wochen nur echte Laeufe >= 4,0 km (blockiert 2,4-km-Alibi-Lauf),
  // erlaubt aber kurze Shakeout-Laeufe >= 2,5 km in der Wettkampfwoche!
  assert.equal(
    rc.countConcreteRunSessions(
      [
        { workout_type: 'easy_run', target_distance_km: 5.0 },
        { workout_type: 'recovery_run', target_distance_km: 2.4 },
        { workout_type: 'strength', target_distance_km: 0 },
        { workout_type: 'long_run', target_distance_km: 8.0 },
        { workout_type: 'rest', target_distance_km: 0 },
      ],
      'build'
    ),
    2
  );
  assert.equal(
    rc.countConcreteRunSessions(
      [
        { workout_type: 'easy_run', target_distance_km: 2.8 },
        { workout_type: 'easy_run', target_distance_km: 5.0 },
        { workout_type: 'long_run', target_distance_km: 42.2 },
      ],
      'race'
    ),
    3
  );

  // Wettkampfwoche trennt Trainingsumfang (Vorbereitung) und exakte 42,195-km-Marathondistanz eindeutig!
  const raceWithMarathon = rc.formatRaceWeekBreakdownDe(
    { week_type: 'race', target_weekly_km: 56.7, target_long_run_km: 42.2, target_run_days: 3 },
    'marathon'
  );
  assert.equal(raceWithMarathon.isRaceWeekWithDistance, true);
  assert.equal(raceWithMarathon.headlineKm, '14,5 km + 42,195 km');
  assert.equal(raceWithMarathon.trainingKmDe, '14,5 km');
  assert.equal(raceWithMarathon.raceKmDe, '42,195 km');
  assert.equal(raceWithMarathon.totalKmDe, '56,7 km');
  assert.equal(raceWithMarathon.runDaysLabel, '2 Vorb. + 1 Wettkampf');
  assert.match(raceWithMarathon.subLabel, /Training 14,5 km · Wettkampf 42,195 km · Gesamt 56,7 km/);

  // Auch alte gespeicherte Plaene (z. B. 14,2 km ohne Marathon) werden klar eingeordnet!
  const legacyRaceWeek = rc.formatRaceWeekBreakdownDe(
    { week_type: 'race', target_weekly_km: 14.2, target_long_run_km: 6.0, target_run_days: 3 },
    'marathon'
  );
  assert.equal(legacyRaceWeek.isRaceWeekWithDistance, true);
  assert.equal(legacyRaceWeek.headlineKm, '14,2 km + 42,195 km');
  assert.equal(legacyRaceWeek.totalKmDe, '56,4 km');

  // Ungefaehre Laufzeiten mit exakter Spanne & eigenstaendige Marathon-Wettkampfeinheit
  assert.equal(
    rc.formatWorkoutDurationDe({
      distanceKm: 4.5,
      durationMin: 28,
      paceRange: '5:55–6:25 min/km',
    }),
    'ca. 28 Min. (27–28 Min.)'
  );
  assert.equal(
    rc.formatWorkoutDurationDe({
      distanceKm: 42.2,
      durationMin: 230,
      paceRange: '5:22–5:32 min/km',
      isMarathonRace: true,
    }),
    'ca. 230 Min. (227–233 Min.) (3:50 Std.)'
  );
  assert.equal(
    rc.isMarathonRaceSession({
      workout_type: 'long_run',
      workout_type_label: 'Marathon-Wettkampf (42,195 km)',
      target_distance_km: 42.2,
    }),
    true
  );
  assert.equal(rc.formatSessionDistanceDe(42.2, true), '42,195 km');
});

test('Strava Backfill: syncStravaActivities({ mode: "backfill" }) sendet Backfill-Modus an strava-sync-activities & formatiert Meldung', async () => {
  const stravaPath = path.resolve('src/services/strava.ts');
  const stravaSource = fs.readFileSync(stravaPath, 'utf8');
  const stravaOut = ts.transpileModule(stravaSource, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
    reportDiagnostics: true,
  });
  assert.equal(stravaOut.diagnostics?.length ?? 0, 0);

  const invokeCalls = [];
  const stravaMod = { exports: {} };
  const stubStravaReq = (id) => {
    if (id === 'expo-linking') return {};
    if (id === 'expo-web-browser') return {};
    if (id === '@/lib/supabase') {
      return {
        supabase: {
          functions: {
            invoke: async (fnName, opts) => {
              invokeCalls.push({ fnName, opts });
              const reqMode = opts?.body?.mode === 'backfill' ? 'backfill' : 'incremental';
              return {
                data: {
                  mode: reqMode,
                  fetchedCount: 42,
                  upsertedCount: 42,
                  totalActivityCount: 42,
                  updatedDatesCount: 28,
                  hasMorePages: false,
                  syncedAt: '2026-11-28T10:15:00.000Z',
                },
                error: null,
              };
            },
          },
        },
      };
    }
    return {};
  };
  new Function('exports', 'require', 'module', stravaOut.outputText)(
    stravaMod.exports,
    stubStravaReq,
    stravaMod
  );

  // 1. Expliziter Backfill-Aufruf
  const backfillRes = await stravaMod.exports.syncStravaActivities({ mode: 'backfill' });
  assert.equal(invokeCalls.length, 1);
  assert.equal(invokeCalls[0].fnName, 'strava-sync-activities');
  assert.equal(invokeCalls[0].opts.body.mode, 'backfill');
  assert.equal(backfillRes.mode, 'backfill');

  // 2. Standard-Sync bleibt unveraendert auf 'auto'
  await stravaMod.exports.syncStravaActivities();
  assert.equal(invokeCalls.length, 2);
  assert.equal(invokeCalls[1].opts.body.mode, 'auto');

  // 3. Verstaendliche Erfolgsmeldung inkl. Importinformationen & hasMorePages-Hinweis
  const msgDone = stravaMod.exports.formatStravaSyncSuccessMessage(backfillRes);
  assert.match(msgDone, /12-Monats-Abgleich abgeschlossen/);
  assert.match(msgDone, /42 Aktivitäten abgerufen/);
  assert.match(msgDone, /28 Tage aktualisiert/);

  const msgMore = stravaMod.exports.formatStravaSyncSuccessMessage({
    ...backfillRes,
    hasMorePages: true,
  });
  assert.match(msgMore, /weitere Aktivitäten/);
});

test('Phase 10.2 Zielzeit-Parser (3:50 & 3:50:00) & automatische 20-Wochen-Auswahl fuer 18.04.2027', () => {
  // Marathon: sowohl "3:50" als auch "3:50:00" ergeben eindeutig 13800 Sekunden (3:50:00)
  assert.deepEqual(rc.parseOptionalTargetTimeInput('3:50', 'marathon'), { value: 13800 });
  assert.deepEqual(rc.parseOptionalTargetTimeInput('3:50:00', 'marathon'), { value: 13800 });
  assert.equal(rc.formatTargetTimeSec(13800), '3:50:00');
  assert.deepEqual(rc.parseOptionalTargetTimeInput('', 'marathon'), { value: null });
  // 10 km bleibt sauber MM:SS ("48:00" -> 2880 Sek.)
  assert.deepEqual(rc.parseOptionalTargetTimeInput('48:00', '10k'), { value: 2880 });
  // Ungueltige Eingaben weiterhin abgewiesen
  assert.ok(rc.parseOptionalTargetTimeInput('3:75', 'marathon').error);
  assert.ok(rc.parseOptionalTargetTimeInput('abc', 'marathon').error);

  // Automatische Blockdauer-Auswahl anhand des Wettkampfdatums
  assert.equal(rc.resolveRecommendedMarathonWeeks('2027-04-18', '2026-11-28'), 20);
  assert.equal(rc.resolveRecommendedMarathonWeeks('2027-04-18', '2027-01-01'), 20);
  assert.equal(rc.resolveRecommendedMarathonWeeks('2027-03-14', '2026-11-28'), 16);
  assert.equal(rc.resolveRecommendedMarathonWeeks('2027-02-21', '2026-11-28'), 12);
  assert.equal(rc.resolveRecommendedMarathonWeeks(null, '2026-11-28'), 16);
});

test('Phase 10.8 Aufklappbare Wochen-Vorschau: getPreviewSessionsForWeek trennt W01, berechnete W02-W20 & fehlende Einheiten ehrlich', () => {
  const week1 = {
    id: 'preview-week-1',
    week_number: 1,
    start_date: '2026-11-30',
    end_date: '2026-12-06',
    is_detailed_generated: true,
  };
  const week2 = {
    id: 'preview-week-2',
    week_number: 2,
    start_date: '2026-12-07',
    end_date: '2026-12-13',
    is_detailed_generated: false,
  };
  const w1Session = { id: 's1', week_id: 'preview-week-1', session_date: '2026-11-30' };
  const w2Session = { id: 's2', week_id: 'preview-week-2', session_date: '2026-12-07' };

  // Fall A: Neues Backend liefert previewSessions fuer alle Wochen -> W01='concrete_week1', W02='calculated_preview'
  const fullPreview = {
    currentWeekSessions: [w1Session],
    previewSessions: [w2Session, w1Session],
  };
  const resW1 = rc.getPreviewSessionsForWeek(fullPreview, week1);
  assert.equal(resW1.source, 'concrete_week1');
  assert.equal(resW1.sessions.length, 1);
  assert.equal(resW1.sessions[0].id, 's1');

  const resW2 = rc.getPreviewSessionsForWeek(fullPreview, week2);
  assert.equal(resW2.source, 'calculated_preview');
  assert.equal(resW2.sessions.length, 1);
  assert.equal(resW2.sessions[0].id, 's2');

  // Fall B: Aelteres Backend (nur currentWeekSessions fuer W01) -> W02 bleibt ehrlich leer (keine erfundenen Einheiten!)
  const legacyPreview = {
    currentWeekSessions: [w1Session],
  };
  const legacyW1 = rc.getPreviewSessionsForWeek(legacyPreview, week1);
  assert.equal(legacyW1.source, 'concrete_week1');
  assert.equal(legacyW1.sessions.length, 1);

  const legacyW2 = rc.getPreviewSessionsForWeek(legacyPreview, week2);
  assert.equal(legacyW2.source, 'none');
  assert.equal(legacyW2.sessions.length, 0);
});

test('Phase 10.10 Vorlaeufige Marathon-A-Ziel-Orientierung: Dauer klar als rechnerische Schaetzung ohne Prognose gekennzeichnet', () => {
  assert.equal(rc.isProvisionalRacePaceDe('5:22–5:32 min/km (vorläufige A-Ziel-Orientierung)'), true);
  assert.equal(rc.isProvisionalRacePaceDe('5:22–5:32 min/km'), false);
  assert.equal(
    rc.formatWorkoutDurationDe({
      distanceKm: 42.2,
      durationMin: 230,
      paceRange: '5:22–5:32 min/km (vorläufige A-Ziel-Orientierung)',
      isMarathonRace: true,
    }),
    'ca. 230 Min. (227–233 Min. · rechnerische A-Ziel-Schätzung 3:50 Std., keine Prognose)'
  );
  // Bestaetigte Wettkampfpace nach Diagnostik behaelt kompakte Darstellung
  assert.equal(
    rc.formatWorkoutDurationDe({
      distanceKm: 42.2,
      durationMin: 230,
      paceRange: '5:22–5:32 min/km',
      isMarathonRace: true,
    }),
    'ca. 230 Min. (227–233 Min.) (3:50 Std.)'
  );
});

test('Phase 4.3.18 extractEvaluatedRecoverySummary: uebernimmt nur echte evaluated-Antworten, ignoriert skipped/Fehler/fehlend', () => {
  const valid = rc.extractEvaluatedRecoverySummary(
    {
      status: 'evaluated',
      skipped: false,
      reason: 'forced',
      todayDateVienna: '2026-12-05',
      planId: 'p1',
      currentWeekId: 'w1',
      currentWeekNumber: 1,
      generatedNewWeekDetails: false,
      updatedSessionCount: 0,
      lateReconciledCount: 0,
      triggerType: null,
      adaptationStatus: 'none',
      pendingAdaptation: null,
      guardrailRejectedReasons: [],
      geminiError: null,
      recoveryContext: {
        referenceDate: '2026-12-05',
        score: 83,
        status: 'good',
        confidence: 'limited',
        coveragePct: 45,
        recommendedMaxIntensity: 'moderate',
        safetyOverride: { active: false, maxRecommendedIntensity: null },
        checkIn: { hasTodayCheckIn: false },
        factors: { hrv: { latestMs: null, baselineStatus: 'unavailable' } },
      },
    },
    '2026-12-05T17:05:00.000Z'
  );
  assert.ok(valid !== null);
  assert.equal(valid.score, 83);
  assert.equal(valid.coveragePct, 45);
  assert.equal(valid.confidence, 'limited');
  assert.equal(valid.referenceDate, '2026-12-05');

  // skipped -> niemals faelschlich als aktuell markieren!
  assert.equal(
    rc.extractEvaluatedRecoverySummary({
      status: 'skipped',
      skipped: true,
      reason: 'cooldown_active',
      todayDateVienna: '2026-12-05',
      planId: 'p1',
      currentWeekId: 'w1',
      currentWeekNumber: 1,
      generatedNewWeekDetails: false,
      updatedSessionCount: 0,
      lateReconciledCount: 0,
      triggerType: null,
      adaptationStatus: 'none',
      pendingAdaptation: null,
      guardrailRejectedReasons: [],
      geminiError: null,
      recoveryContext: {
        referenceDate: '2026-12-05',
        score: 83,
        status: 'good',
        confidence: 'limited',
        coveragePct: 45,
        recommendedMaxIntensity: 'moderate',
        safetyOverride: { active: false, maxRecommendedIntensity: null },
      },
    }),
    null
  );

  // fehlender recoveryContext oder null (fehlgeschlagene Evaluierung) -> null
  assert.equal(rc.extractEvaluatedRecoverySummary(null), null);
  assert.equal(
    rc.extractEvaluatedRecoverySummary({
      status: 'evaluated',
      skipped: false,
      reason: 'forced',
      todayDateVienna: '2026-12-05',
      planId: 'p1',
      currentWeekId: 'w1',
      currentWeekNumber: 1,
      generatedNewWeekDetails: false,
      updatedSessionCount: 0,
      lateReconciledCount: 0,
      triggerType: null,
      adaptationStatus: 'none',
      pendingAdaptation: null,
      guardrailRejectedReasons: [],
      geminiError: null,
      recoveryContext: null,
    }),
    null
  );
});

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
  console.log(`\nErgebnis: ${passed}/${tests.length} Frontend-Tests bestanden (${failed} fehlgeschlagen).`);
  if (failed > 0) process.exit(1);
}
void runAll();
