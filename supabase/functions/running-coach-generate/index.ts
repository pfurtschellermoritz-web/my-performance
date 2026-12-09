import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  buildDeterministicPreviewWeekSessions,
  buildPeriodizationBlueprint,
  evaluateMarathonReadiness,
  validatePlanBeforeActivation,
} from '../_shared/coach-rules.ts';
import {
  authenticateRequestUser,
  createServiceRoleClient,
} from '../_shared/supabase-admin.ts';
import { buildDataContextSummary, loadCoachInputContext } from './context.ts';
import {
  GEMINI_MODEL,
  generateRunningCoachWithGemini,
  validateAndNormalizeCoachOutput,
} from './gemini.ts';
import {
  buildCoachGoalAssessment,
  generateValidatedCoachPlanWithBoundedRetry,
  parseGenerateRequestBody,
  persistAdaptivePlanSafely,
  PlanQualityValidationError,
  prepareAdaptivePlanPayload,
} from './plan-builder.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Nur POST-Anfragen sind erlaubt.' }, 405);
  }

  try {
    // 1. Benutzer strikt ueber Supabase Access Token authentifizieren
    const user = await authenticateRequestUser(req);
    if (!user) {
      return jsonResponse({ error: 'Nicht angemeldet. Gueltige Sitzung erforderlich.' }, 401);
    }

    // 2. Optionale Aufrufparameter serverseitig validieren (Standard: 'weekly', mode: 'activate')
    let requestInput;
    try {
      const rawBody = await req.text();
      requestInput = parseGenerateRequestBody(rawBody);
    } catch (validationErr) {
      const msg =
        validationErr instanceof Error ? validationErr.message : 'Ungueltige Anfrageparameter.';
      return jsonResponse({ error: msg }, 400);
    }

    const mode = requestInput.mode ?? 'activate';
    const adminClient = createServiceRoleClient();

    // 3. Ausschliesslich eigene, begrenzte echte Daten laden (Strava, Amazfit, Profil)
    const inputContext = await loadCoachInputContext(adminClient, user.id);
    const dataContextSummary = buildDataContextSummary(inputContext);

    // Profil-Wettkampfdatum hat Vorrang; falls explizit targetDate uebergeben wird (z. B. Vorschau
    // vor Profilspeicherung), wird es konsistent fuer Blueprint & Qualitaetspruefung genutzt.
    const effectiveTargetDate =
      inputContext.profile.goalTargetDate ?? requestInput.targetDate ?? null;
    const effectiveProfile = {
      ...inputContext.profile,
      goalTargetDate: effectiveTargetDate,
    };
    const effectiveContext = {
      ...inputContext,
      profile: effectiveProfile,
    };

    // 4. Deterministischen Periodisierungsrahmen aus coach-rules.ts berechnen
    //    (streng rueckwaerts vom Wettkampftag, historien- & fitnessbasiert; Zielzeit nur wenn gesetzt!)
    const blueprint = buildPeriodizationBlueprint({
      todayVienna: effectiveContext.todayDateVienna,
      planScope: requestInput.planScope,
      profile: {
        goalType: effectiveProfile.goalType,
        goalTargetDate: effectiveProfile.goalTargetDate,
        goalTargetTimeSec: effectiveProfile.goalTargetTimeSec,
        runsPerWeek: effectiveProfile.runsPerWeek,
        experienceLevel: effectiveProfile.experienceLevel,
      },
      history: {
        avgWeeklyRunKm4Weeks: effectiveContext.runningStats.avgWeeklyRunKm4Weeks,
        runKmLast7Days: effectiveContext.runningStats.runKmLast7Days,
        longestRunKmLast8Weeks: effectiveContext.runningStats.longestRunKmLast8Weeks,
        runsLast28Days: effectiveContext.runningStats.runsLast28Days,
        avgRunPaceSecPerKm: effectiveContext.runningStats.avgRunPaceSecPerKm,
      },
      fitnessSignals: {
        vo2Max: effectiveContext.healthStats.latestVo2Max,
        restingHrBpm:
          effectiveContext.healthStats.avgRestingHrBpm7d ??
          effectiveContext.healthStats.latestRestingHrBpm,
        latestRestingHrBpm: effectiveContext.healthStats.latestRestingHrBpm,
        avgRestingHrBpm7d: effectiveContext.healthStats.avgRestingHrBpm7d,
        trainingLoad: effectiveContext.healthStats.latestTrainingLoad,
        avgSleepMinutes7d: effectiveContext.healthStats.avgSleepMinutes7d,
        avgStress7d: effectiveContext.healthStats.avgStress7d,
        strengthSessionsLast28Days: effectiveContext.runningStats.strengthSessionsLast28Days,
        profileNotes: effectiveProfile.notes,
      },
      recovery: effectiveContext.recovery ?? null,
      requestedWeeks: requestInput.totalWeeks,
      requestedStartDate: requestInput.startDate ?? null,
      skipInitialPartialWeek: Boolean(requestInput.skipInitialPartialWeek),
      eventName: requestInput.eventName ?? null,
    });

    // 4a. Sportliche Marathon-Eignungspruefung (Phase 4.3.10):
    //     Reicht die Trainingsbasis fuer einen 42,195-km-Marathonblock nicht aus, wird weder
    //     eine Vorschau erzeugt noch eine Aktivierung ermoeglicht – stattdessen folgt eine klare Begruendung.
    const marathonReadiness = evaluateMarathonReadiness({
      blueprint,
      profile: {
        goalType: effectiveProfile.goalType,
        goalTargetDate: effectiveProfile.goalTargetDate,
        goalTargetTimeSec: effectiveProfile.goalTargetTimeSec,
        runsPerWeek: effectiveProfile.runsPerWeek,
        experienceLevel: effectiveProfile.experienceLevel,
      },
      history: {
        avgWeeklyRunKm4Weeks: effectiveContext.runningStats.avgWeeklyRunKm4Weeks,
        runKmLast7Days: effectiveContext.runningStats.runKmLast7Days,
        longestRunKmLast8Weeks: effectiveContext.runningStats.longestRunKmLast8Weeks,
        runsLast28Days: effectiveContext.runningStats.runsLast28Days,
        avgRunPaceSecPerKm: effectiveContext.runningStats.avgRunPaceSecPerKm,
      },
    });

    if (!marathonReadiness.isEligible) {
      return jsonResponse(
        {
          error: marathonReadiness.summaryDe,
          code: 'MARATHON_READINESS_INSUFFICIENT',
          marathonReadiness,
        },
        422
      );
    }

    // 4b. Deterministische A-/B-/C-Zielbewertung anhand echter Strava-, Wettkampf- & Amazfit-Daten
    const goalAssessment = buildCoachGoalAssessment(effectiveContext, blueprint);

    // 5. Plan erzeugen oder zuvor geprueften Entwurf serverseitig erneut gegen alle 10+ Regeln pruefen
    let generated;
    let validation;

    if (mode === 'activate' && requestInput.approvedPreview !== undefined) {
      generated = validateAndNormalizeCoachOutput(
        requestInput.approvedPreview,
        effectiveContext,
        blueprint
      );
      validation = validatePlanBeforeActivation({
        blueprint,
        profile: {
          goalType: effectiveProfile.goalType,
          goalTargetDate: effectiveProfile.goalTargetDate,
          goalTargetTimeSec: effectiveProfile.goalTargetTimeSec,
          runsPerWeek: effectiveProfile.runsPerWeek,
          experienceLevel: effectiveProfile.experienceLevel,
        },
        history: {
          avgWeeklyRunKm4Weeks: effectiveContext.runningStats.avgWeeklyRunKm4Weeks,
          runKmLast7Days: effectiveContext.runningStats.runKmLast7Days,
          longestRunKmLast8Weeks: effectiveContext.runningStats.longestRunKmLast8Weeks,
          runsLast28Days: effectiveContext.runningStats.runsLast28Days,
          avgRunPaceSecPerKm: effectiveContext.runningStats.avgRunPaceSecPerKm,
        },
        unavailableMetrics: effectiveContext.unavailableMetrics,
        raceBenchmarks: effectiveContext.raceBenchmarks,
        daily: generated.daily,
        weeklyPlan: generated.weeklyPlan,
      });
      if (!validation.isValid) {
        throw new PlanQualityValidationError(validation.errors, 1);
      }
    } else {
      const result = await generateValidatedCoachPlanWithBoundedRetry({
        ctx: effectiveContext,
        blueprint,
        goalAssessment,
        generateFn: generateRunningCoachWithGemini,
      });
      generated = result.generated;
      validation = result.validation;
    }

    // 6. Alle DB-Zeilen vorab gegen saemtliche Phase-9.1-Constraints vorbereiten & pruefen
    const prepared = prepareAdaptivePlanPayload({
      userId: user.id,
      ctx: effectiveContext,
      blueprint,
      generated,
    });

    const recommendationDate = effectiveContext.todayDateVienna;

    // 7a. VORSCHAU- / ENTWURFSMODUS: Keinerlei Schreibzugriff auf Supabase!
    //     Bestehender aktiver Plan, Wochen, Sessions und Empfehlungen bleiben 100 % unberuehrt.
    if (mode === 'preview') {
      const nowIso = new Date().toISOString();
      const previewPlan = {
        id: 'preview-draft',
        ...prepared.planRow,
        status: 'archived' as const,
        last_evaluated_at: null,
        last_evaluated_strava_sync_at: null,
        last_evaluated_health_date: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const previewWeeks = prepared.weekRowsWithoutPlanId.map((w) => ({
        id: `preview-week-${w.week_number}`,
        plan_id: 'preview-draft',
        ...w,
        created_at: nowIso,
        updated_at: nowIso,
      }));
      const previewWeek1Sessions = prepared.week1SessionsWithoutIds.map((s) => ({
        id: `preview-session-${s.session_date}`,
        plan_id: 'preview-draft',
        week_id: 'preview-week-1',
        ...s,
        manual_completed_at: null,
        manual_note: null,
        matched_strava_activity_id: null,
        actual_distance_km: null,
        actual_duration_min: null,
        actual_avg_pace_sec_per_km: null,
        actual_avg_hr: null,
        compliance_rating: null,
        created_at: nowIso,
        updated_at: nowIso,
      }));

      // Deterministische Vorschau-Richtplan-Einheiten fuer die adaptiven Rahmenwochen W02..WN
      // (strikt aus demselben Backend-Regelwerk berechnet; bei Aktivierung bleiben W02..WN weiterhin
      //  `is_detailed_generated = false` und werden zu Wochenbeginn adaptiv neu erzeugt!)
      const hasElevatedPreviewLoad =
        (typeof effectiveContext.healthStats.latestRestingHrBpm === 'number' &&
          typeof effectiveContext.healthStats.avgRestingHrBpm7d === 'number' &&
          effectiveContext.healthStats.latestRestingHrBpm -
            effectiveContext.healthStats.avgRestingHrBpm7d >=
            5) ||
        (typeof effectiveContext.healthStats.avgSleepMinutes7d === 'number' &&
          effectiveContext.healthStats.avgSleepMinutes7d > 0 &&
          effectiveContext.healthStats.avgSleepMinutes7d < 390) ||
        (typeof effectiveContext.healthStats.avgStress7d === 'number' &&
          effectiveContext.healthStats.avgStress7d >= 55);
      const includeStrengthInPreview =
        effectiveContext.runningStats.strengthSessionsLast28Days > 0 ||
        /kraft|gym|strength|stabi/i.test(effectiveProfile.notes ?? '');

      const previewFutureSessions = blueprint.weeks.slice(1).flatMap((w) => {
        const weekSessions = buildDeterministicPreviewWeekSessions({
          week: w,
          profile: {
            goalType: effectiveProfile.goalType,
            goalTargetDate: effectiveProfile.goalTargetDate,
            goalTargetTimeSec: effectiveProfile.goalTargetTimeSec,
            runsPerWeek: effectiveProfile.runsPerWeek,
            experienceLevel: effectiveProfile.experienceLevel,
            notes: effectiveProfile.notes,
          },
          avgRunPaceSecPerKm: effectiveContext.runningStats.avgRunPaceSecPerKm,
          targetRacePaceSecPerKm: blueprint.targetRacePaceSecPerKm,
          aerobicContext: {
            avgRunHrBpm: effectiveContext.runningStats.avgRunHrBpm,
            restingHrBpm:
              effectiveContext.healthStats.avgRestingHrBpm7d ??
              effectiveContext.healthStats.latestRestingHrBpm,
            hasElevatedLoadSignals: hasElevatedPreviewLoad,
            avgWeeklyRunKm4Weeks: effectiveContext.runningStats.avgWeeklyRunKm4Weeks,
            longestRunKmLast8Weeks: effectiveContext.runningStats.longestRunKmLast8Weeks,
            raceBenchmarks: effectiveContext.raceBenchmarks,
          },
          raceDate: blueprint.raceDate ?? effectiveProfile.goalTargetDate,
          eventName: blueprint.eventName,
          includeStrengthSessions: includeStrengthInPreview,
          recovery: effectiveContext.recovery ?? null,
          trainingMode: blueprint.trainingMode?.mode,
          hasProvenLoadTolerance:
            blueprint.trainingMode?.mode === 'performance' &&
            !blueprint.trainingMode.multiDayFatigueDetected &&
            !blueprint.trainingMode.safetyOverrideActive,
        });

        return weekSessions.map((day) => {
          const isRest = day.workoutType === 'rest';
          return {
            id: `preview-session-${day.sessionDate}`,
            plan_id: 'preview-draft',
            week_id: `preview-week-${w.weekNumber}`,
            user_id: user.id,
            session_date: day.sessionDate,
            weekday: day.weekday,
            title: day.title,
            workout_type: day.workoutType,
            workout_type_label: day.workoutTypeLabel,
            intensity: day.intensity,
            target_duration_min: day.targetDurationMin,
            target_distance_km: day.targetDistanceKm,
            target_pace_range: day.targetPaceRange,
            target_hr_hint: day.targetHrHint,
            notes: day.notes,
            plan_locked: false,
            status: isRest ? ('rest' as const) : ('open' as const),
            completion_source: null,
            sync_uncertain: false,
            status_reason: isRest
              ? 'Geplanter Ruhetag (Vorschau-Richtplan).'
              : 'Adaptiver Vorschau-Richtplan (wird zu Wochenbeginn anhand echter Daten angepasst).',
            manual_completed_at: null,
            manual_note: null,
            matched_strava_activity_id: null,
            actual_distance_km: null,
            actual_duration_min: null,
            actual_avg_pace_sec_per_km: null,
            actual_avg_hr: null,
            compliance_rating: null,
            created_at: nowIso,
            updated_at: nowIso,
          };
        });
      });

      return jsonResponse({
        mode: 'preview',
        previewOnly: true,
        recommendationDate,
        model: GEMINI_MODEL,
        planScope: blueprint.planScope,
        raceDate: blueprint.raceDate,
        eventName: blueprint.eventName,
        transitionPeriod: blueprint.transitionPeriod,
        trainingMode: blueprint.trainingMode ?? null,
        qualityValidation: validation,
        goalAssessment,
        approvedPreview: generated,
        daily: null,
        weeklyPlan: null,
        trainingPlan: previewPlan,
        weeks: previewWeeks,
        currentWeekSessions: previewWeek1Sessions,
        previewSessions: [...previewWeek1Sessions, ...previewFutureSessions],
        periodizationWarnings: blueprint.warnings,
        dataContextSummary,
      });
    }

    // 7b. AKTIVIERUNGSMODUS: Sichere, gestaffelte Speicherung in Supabase erst nach bestandener Pruefung
    const persisted = await persistAdaptivePlanSafely({
      adminClient,
      userId: user.id,
      prepared,
      recommendationDate,
      modelName: GEMINI_MODEL,
      generated,
      dataContextSummary: dataContextSummary as unknown as Record<string, unknown>,
    });

    return jsonResponse({
      mode: 'activate',
      previewOnly: false,
      recommendationDate,
      model: GEMINI_MODEL,
      planScope: blueprint.planScope,
      raceDate: blueprint.raceDate,
      eventName: blueprint.eventName,
      transitionPeriod: blueprint.transitionPeriod,
      qualityValidation: validation,
      goalAssessment,
      daily: persisted.dailyRecommendation,
      weeklyPlan: persisted.weeklyRecommendation,
      trainingPlan: persisted.plan,
      weeks: persisted.weeks,
      currentWeekSessions: persisted.currentWeekSessions,
      periodizationWarnings: blueprint.warnings,
      dataContextSummary,
    });
  } catch (err) {
    if (err instanceof PlanQualityValidationError) {
      console.error(
        `[running-coach-generate] Plan-Qualitaetspruefung nach ${err.attempts} Versuch(en) fehlgeschlagen:`,
        err.validationErrors.join(' | ')
      );
      return jsonResponse(
        {
          error: err.message,
          validationErrors: err.validationErrors,
        },
        422
      );
    }
    const safeMessage =
      err instanceof Error
        ? err.message
        : 'Unerwarteter Fehler beim Erstellen der Laufempfehlung.';
    console.error('[running-coach-generate] Fehler:', safeMessage);
    return jsonResponse({ error: safeMessage }, 500);
  }
});
