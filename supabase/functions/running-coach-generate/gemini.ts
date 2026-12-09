import {
  addDaysIso,
  buildAerobicEffortHint,
  countConcreteRunDays,
  enforceRecoveryGuardrailOnDailyWorkout,
  ensureEffortGuidanceHint,
  evaluateQualityWorkoutReadiness,
  evaluateWeek1HistoryEntryCap,
  getMinRunDistanceKm,
  getWeekdayDe,
  reconcileWeeklyKmTextMentions,
  reconcileWorkoutMath,
  type AerobicPaceContext,
  type MarathonGoalReadinessAssessment,
  type PeriodizationPlanBlueprint,
} from '../_shared/coach-rules.ts';
import type { CoachInputContext } from './context.ts';

export const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const GEMINI_TIMEOUT_MS = 30_000;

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

export interface DailyRecommendationPayload {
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

export interface WeeklyPlanDayPayload {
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

export interface WeeklyPlanPayload {
  title: string;
  summary: string;
  plannedWeeklyKm: number;
  plannedRunDays: number;
  days: WeeklyPlanDayPayload[];
  dataLimitationsNote: string;
}

export interface GeneratedCoachResult {
  daily: DailyRecommendationPayload;
  weeklyPlan: WeeklyPlanPayload;
}

const VALID_WORKOUT_TYPES = new Set<CoachWorkoutType>([
  'easy_run',
  'tempo',
  'intervals',
  'long_run',
  'recovery_run',
  'strength',
  'rest',
  'cross_training',
]);

const VALID_INTENSITIES = new Set<CoachIntensity>(['rest', 'low', 'moderate', 'high']);

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['daily', 'weeklyPlan'],
  properties: {
    daily: {
      type: 'OBJECT',
      required: [
        'title',
        'summary',
        'workoutType',
        'workoutTypeLabel',
        'intensity',
        'targetDurationMin',
        'targetDistanceKm',
        'targetPaceRange',
        'targetHrHint',
        'reasoning',
        'dataLimitationsNote',
      ],
      properties: {
        title: { type: 'STRING' },
        summary: { type: 'STRING' },
        workoutType: {
          type: 'STRING',
          enum: [
            'easy_run',
            'tempo',
            'intervals',
            'long_run',
            'recovery_run',
            'strength',
            'rest',
            'cross_training',
          ],
        },
        workoutTypeLabel: { type: 'STRING' },
        intensity: { type: 'STRING', enum: ['rest', 'low', 'moderate', 'high'] },
        targetDurationMin: { type: 'INTEGER' },
        targetDistanceKm: { type: 'NUMBER' },
        targetPaceRange: { type: 'STRING' },
        targetHrHint: { type: 'STRING' },
        reasoning: {
          type: 'ARRAY',
          items: { type: 'STRING' },
        },
        dataLimitationsNote: { type: 'STRING' },
      },
    },
    weeklyPlan: {
      type: 'OBJECT',
      required: [
        'title',
        'summary',
        'plannedWeeklyKm',
        'plannedRunDays',
        'days',
        'dataLimitationsNote',
      ],
      properties: {
        title: { type: 'STRING' },
        summary: { type: 'STRING' },
        plannedWeeklyKm: { type: 'NUMBER' },
        plannedRunDays: { type: 'INTEGER' },
        dataLimitationsNote: { type: 'STRING' },
        days: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            required: [
              'dayOffset',
              'date',
              'weekday',
              'title',
              'workoutType',
              'workoutTypeLabel',
              'intensity',
              'targetDurationMin',
              'targetDistanceKm',
              'targetPaceRange',
              'notes',
            ],
            properties: {
              dayOffset: { type: 'INTEGER' },
              date: { type: 'STRING' },
              weekday: { type: 'STRING' },
              title: { type: 'STRING' },
              workoutType: {
                type: 'STRING',
                enum: [
                  'easy_run',
                  'tempo',
                  'intervals',
                  'long_run',
                  'recovery_run',
                  'strength',
                  'rest',
                  'cross_training',
                ],
              },
              workoutTypeLabel: { type: 'STRING' },
              intensity: { type: 'STRING', enum: ['rest', 'low', 'moderate', 'high'] },
              targetDurationMin: { type: 'INTEGER' },
              targetDistanceKm: { type: 'NUMBER' },
              targetPaceRange: { type: 'STRING' },
              notes: { type: 'STRING' },
            },
          },
        },
      },
    },
  },
};

function buildSystemInstruction(): string {
  return [
    'Du bist ein serioeser, sportwissenschaftlich fundierter deutschsprachiger Laufcoach fuer die Fitness-App "My Performance".',
    'STRENGE REGELN (unbedingt einhalten):',
    '1. Verwende AUSSCHLIESSLICH die im Eingabe-JSON uebergebenen echten Strava-, Amazfit-, HRV-, Check-in- und Recovery-Daten.',
    '2. RECOVERY, HRV & SICHERHEITSREGELN (PFLICHT): Nutze echte Werte aus dem Objekt "recovery" (Score, Zone, Confidence, Datenabdeckung, 7T-Trend, HRV + Baseline-Status, Schlaf, Ruhepuls, Trainingsbelastung, Tages-Check-in und Sicherheits-Overrides), sofern vorhanden. Erfinde NIEMALS fehlende HRV-Werte, Baselines oder Recovery Scores. Ist recovery.factors.hrv.baselineStatus === "building" (< 14 Messtage), stelle die HRV-Baseline niemals als aktiv dar. Ist recovery.confidence === "insufficient" (score === null), gib keine erfundene Recovery-Empfehlung ab. Beachte Sicherheits-Overrides verbindlich: Schmerzen oder Krankheit -> REST (Ruhetag); Muskelkater >= 2 oder Befinden <= 2 -> maximal LOW; Confidence "limited" -> maximal MODERATE. Stelle NIEMALS medizinische Diagnosen. Ein hoher Recovery Score darf NIEMALS einen Ruhetag streichen oder eine geplante Einheit kuenstlich verschaerfen.',
    '3. Falls latestFullRecoveryTimeRaw vorhanden ist, interpretiere es NICHT mit einer erfundenen Einheit (nicht in Stunden/Minuten umrechnen).',
    '4. Beruecksichtige Krafttraining/Gym (workoutType "strength") als reale Belastung, behandle Krafttraining aber NIEMALS als Lauf. Bei rest, strength oder cross_training: targetDistanceKm = 0 und targetPaceRange = "Kein Tempo-Ziel".',
    '5. Verwende eine Marathon- oder Wettkampf-Zielzeit (bzw. Zielpace) NUR, wenn profile.goalTargetTimeSec ausdruecklich gesetzt ist. Ist goalTargetTimeSec null, nimm NIEMALS pauschal eine Zielzeit wie Sub-4-Stunden oder 5:41 min/km an. Falls ein ambitioniertes A-Ziel (goalAssessment.aGoal) gesetzt ist, behandle es als Orientierungs- bzw. Traumziel (nicht als bereits bewiesene Leistungsfaehigkeit), gib NIEMALS pauschale Zeitgarantien ab und plane Marathontempo-Abschnitte nur, wenn goalAssessment.allowMarathonPaceWorkouts true ist.',
    '6. Plane verletzungspraeventiv und orientiere dich strikt an periodizationBlueprint.week1 (Phase, targetWeeklyKm, targetRunDays, targetLongRunKm).',
    '7. EXAKTE LAUFTAGE, GESTUFTER EINSTIEG & MINDESTDISTANZEN: Plane EXAKT so viele echte, konkrete Laufeinheiten wie in week1.targetRunDays vorgegeben (bei gestuftem Einstieg in W01–W04 sind das bewusst 3 Laeufe + mind. 2–3 Ruhetage!). VERMEIDE sehr kurze Alibi-Laeufe (wie 2,4 km / 14 Min.)! Mindestdistanzen in normalen Trainingswochen: Grundlagenlauf (easy_run) >= 4,0 km, Erholungslauf (recovery_run) >= 4,0 km, Qualitaetseinheit (tempo / intervals inkl. Ein-/Auslaufen) >= 4,5–5,0 km, Langer Lauf (long_run) >= 6,5 km (bei 4 Laeufen in W01–W04 max. 40 %; bei 3 Laeufen im gestuften Einstieg orientiert an week1.targetLongRunKm bis ca. 50 %). Kurze Shakeout-Laeufe (>= 2,5 km) nur in der Wettkampfwoche. WICHTIG ZUR INTENSITAET: Wenn week1.allowQualityWorkouts === false oder qualityReadiness.allowQualityWorkouts === false (fruehe Grundlagenphase oder noch aufzubauende Trainingsbasis/Belastungsvertraeglichkeit), plane KEINE tempo- und KEINE intervals-Einheiten, sondern ausschliesslich lockere aerobe Laeufe (easy_run, recovery_run, long_run) plus Ruhetage (rest) und ggf. Krafttraining (strength).',
    '8. AEROBE PACE, SCHWELLEN-EHRLICHKEIT, GESPRAECHSTEST & RPE (PFLICHT): Grundlagenlaeufe (easy_run), lange Laeufe (long_run) und Erholungslaeufe (recovery_run) muessen wirklich locker und aerob geplant werden (typisch 30–75 Sek./km langsamer als eine gemischte Strava-Durchschnittspace). Interpretiere eine durchschnittliche Strava-Trainingspace NIEMALS automatisch als Schwellenpace! Falls keine verlaesslichen Schwellen- oder verifizierten Wettkampfdaten vorliegen (qualityReadiness.hasVerifiedThresholdBasis === false), leite NIEMALS feste Tempo-/Intervallpaces in min/km allein aus der Durchschnittspace ab, sondern steuere Intensitaet ueber Gespraechstest und subjektives Belastungsempfinden (RPE). Erfinde NIEMALS HFmax, Laktatschwellen oder individuelle Herzfrequenzzonen und gib bei jeder Laufeinheit zusaetzlich klare Hinweise zu Gespraechstest und RPE. Berechne targetDurationMin strikt konsistent aus targetDistanceKm × Zielpace; die Summe aller 7 Tagesdistanzen MUSS exakt zu week1.targetWeeklyKm passen.',
    '9. Der 7-Tage-Plan (weeklyPlan.days) muss EXAKT 7 Tage umfassen (dayOffset 0..6). Tag 0 (dayOffset 0) MUSS in workoutType, targetDistanceKm, targetDurationMin und targetPaceRange exakt zur heutigen Empfehlung (daily) passen.',
    '10. Alle Texte muessen auf Deutsch, praezise, motivierend und ehrlich bezueglich fehlender Daten (dataLimitationsNote) formuliert sein.',
  ].join('\n');
}

function buildTargetWeek7Slots(
  ctx: CoachInputContext,
  blueprint?: PeriodizationPlanBlueprint
): { dayOffset: number; date: string; weekday: string }[] {
  const week1 = blueprint?.weeks[0];
  if (week1 && week1.startDate > ctx.todayDateVienna) {
    return Array.from({ length: 7 }, (_, idx) => {
      const date = addDaysIso(week1.startDate, idx);
      return {
        dayOffset: idx,
        date,
        weekday: getWeekdayDe(date),
      };
    });
  }
  return ctx.upcoming7Days;
}

function buildUserPrompt(
  ctx: CoachInputContext,
  blueprint?: PeriodizationPlanBlueprint,
  correctionFeedback?: string[],
  goalAssessment?: MarathonGoalReadinessAssessment
): string {
  const targetWeekSlots = buildTargetWeek7Slots(ctx, blueprint);
  const periodizationContext = blueprint
    ? {
        planScope: blueprint.planScope,
        totalWeeks: blueprint.totalWeeks,
        startDate: blueprint.startDate,
        endDate: blueprint.endDate,
        raceDate: blueprint.raceDate,
        eventName: blueprint.eventName,
        transitionPeriod: blueprint.transitionPeriod,
        startingWeeklyKm: blueprint.startingWeeklyKm,
        peakWeeklyKm: blueprint.peakWeeklyKm,
        hasExplicitTargetTime: blueprint.hasExplicitTargetTime,
        targetRacePaceSecPerKm: blueprint.targetRacePaceSecPerKm,
        warnings: blueprint.warnings,
        week1: blueprint.weeks[0] ?? null,
        week2Preview: blueprint.weeks[1] ?? null,
        targetWeek1Slots: targetWeekSlots,
      }
    : null;

  const hasTransition = Boolean(blueprint?.transitionPeriod);
  const lines = [
    'Analysiere die folgenden echten Trainings- und Gesundheitsdaten und erstelle:',
    hasTransition
      ? `1) Eine konkrete, lockere Uebergangsempfehlung fuer heute (${ctx.todayDateVienna}) vor dem Trainingsstart von Woche 1 (${blueprint!.weeks[0].startDate}).`
      : '1) Eine konkrete Laufempfehlung fuer heute (daily), exakt abgestimmt auf Tag 0 von weeklyPlan.',
    `2) Einen mathematisch konsistenten 7-Tage-Trainingsplan (weeklyPlan) fuer die angegebenen 7 Daten (${targetWeekSlots[0].date} bis ${targetWeekSlots[6].date}), der Woche 1 exakt an week1 (targetWeeklyKm, targetRunDays, targetLongRunKm, Phase) ausrichtet.`,
  ];

  if (correctionFeedback && correctionFeedback.length > 0) {
    lines.push(
      '',
      'WICHTIGE KORREKTURANFORDERUNG (vorheriger Entwurf wurde durch die Qualitaetspruefung abgelehnt):',
      'Behebe ZWINGEND alle folgenden Maengel vollstaendig:',
      ...correctionFeedback.map((msg, i) => `${i + 1}. ${msg}`)
    );
  }

  const week1QualityReadiness = blueprint?.weeks[0]
    ? evaluateQualityWorkoutReadiness({
        phase: blueprint.weeks[0].phase,
        weekType: blueprint.weeks[0].weekType,
        weekNumber: blueprint.weeks[0].weekNumber,
        totalWeeks: blueprint.totalWeeks,
        targetWeeklyKm: blueprint.weeks[0].targetWeeklyKm,
        targetRunDays: blueprint.weeks[0].targetRunDays,
        history: {
          avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
          longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
          runsLast28Days: ctx.runningStats.runsLast28Days,
        },
        experienceLevel: ctx.profile.experienceLevel,
        raceBenchmarks: ctx.raceBenchmarks,
      })
    : null;

  lines.push(
    '',
    'Echte Nutzerdaten (JSON):',
    JSON.stringify({
      ...ctx,
      periodizationBlueprint: periodizationContext,
      ...(week1QualityReadiness ? { qualityReadiness: week1QualityReadiness } : {}),
      ...(goalAssessment ? { goalAssessment } : {}),
    })
  );

  return lines.join('\n');
}

function sanitizeString(value: unknown, fallback: string, maxLen: number): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (trimmed.length === 0) return fallback;
  return trimmed.slice(0, maxLen);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampFloat1(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.max(min, Math.min(max, value));
  return Math.round(clamped * 10) / 10;
}

function sanitizeWorkoutType(value: unknown): CoachWorkoutType {
  if (typeof value === 'string' && VALID_WORKOUT_TYPES.has(value as CoachWorkoutType)) {
    return value as CoachWorkoutType;
  }
  return 'easy_run';
}

function sanitizeIntensity(value: unknown): CoachIntensity {
  if (typeof value === 'string' && VALID_INTENSITIES.has(value as CoachIntensity)) {
    return value as CoachIntensity;
  }
  return 'low';
}

function buildDefaultLimitationsNote(ctx: CoachInputContext): string {
  const parts: string[] = [];
  if (ctx.unavailableMetrics.includes('hrv_rmssd_ms')) parts.push('HRV');
  if (ctx.unavailableMetrics.includes('recovery_score')) parts.push('Recovery Score');
  if (ctx.runningStats.totalActivitiesAnalyzed === 0) parts.push('Strava-Laufhistorie');
  if (ctx.healthStats.trackedDaysLast14Days === 0) parts.push('Amazfit-Tagesdaten');

  if (parts.length === 0) {
    return 'Empfehlung basiert auf deinen gespeicherten Strava- und Amazfit-Daten.';
  }
  return `Transparente Datenbasis: ${parts.join(', ')} liegen derzeit nicht vor und wurden nicht geschätzt.`;
}

function parseJsonFromGeminiText(rawText: string): unknown {
  const trimmed = rawText.trim();
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(withoutFences);
}

export function validateAndNormalizeCoachOutput(
  parsed: unknown,
  ctx: CoachInputContext,
  blueprint?: PeriodizationPlanBlueprint
): GeneratedCoachResult {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('KI-Antwort hatte kein gueltiges JSON-Objektformat.');
  }

  const root = parsed as Record<string, unknown>;
  const rawDaily = root.daily as Record<string, unknown> | undefined;
  const rawWeekly = root.weeklyPlan as Record<string, unknown> | undefined;

  if (!rawDaily || typeof rawDaily !== 'object' || !rawWeekly || typeof rawWeekly !== 'object') {
    throw new Error('KI-Antwort ist unvollstaendig (daily oder weeklyPlan fehlt).');
  }

  const defaultLimitation = buildDefaultLimitationsNote(ctx);
  const avgRunPaceSec = ctx.runningStats.avgRunPaceSecPerKm;
  const targetRacePaceSec = blueprint?.targetRacePaceSecPerKm ?? null;
  const hasElevatedLoadSignals =
    (typeof ctx.healthStats.latestRestingHrBpm === 'number' &&
      typeof ctx.healthStats.avgRestingHrBpm7d === 'number' &&
      ctx.healthStats.latestRestingHrBpm - ctx.healthStats.avgRestingHrBpm7d >= 5) ||
    (typeof ctx.healthStats.avgSleepMinutes7d === 'number' &&
      ctx.healthStats.avgSleepMinutes7d > 0 &&
      ctx.healthStats.avgSleepMinutes7d < 390) ||
    (typeof ctx.healthStats.avgStress7d === 'number' && ctx.healthStats.avgStress7d >= 55);
  const aerobicContext: AerobicPaceContext = {
    avgRunHrBpm: ctx.runningStats.avgRunHrBpm,
    restingHrBpm: ctx.healthStats.avgRestingHrBpm7d ?? ctx.healthStats.latestRestingHrBpm,
    hasElevatedLoadSignals,
    avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
    longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
    raceBenchmarks: ctx.raceBenchmarks,
  };

  const week1QualityReadiness = blueprint?.weeks[0]
    ? evaluateQualityWorkoutReadiness({
        phase: blueprint.weeks[0].phase,
        weekType: blueprint.weeks[0].weekType,
        weekNumber: blueprint.weeks[0].weekNumber,
        totalWeeks: blueprint.totalWeeks,
        targetWeeklyKm: blueprint.weeks[0].targetWeeklyKm,
        targetRunDays: blueprint.weeks[0].targetRunDays,
        history: {
          avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
          longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
          runsLast28Days: ctx.runningStats.runsLast28Days,
        },
        experienceLevel: ctx.profile.experienceLevel,
        raceBenchmarks: ctx.raceBenchmarks,
        hasElevatedLoadSignals,
      })
    : evaluateQualityWorkoutReadiness({
        phase: 'build',
        weekType: 'build',
        weekNumber: 1,
        totalWeeks: 1,
        targetWeeklyKm: Math.max(10, ctx.runningStats.avgWeeklyRunKm4Weeks || 20),
        targetRunDays: ctx.profile.runsPerWeek,
        history: {
          avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
          longestRunKmLast8Weeks: ctx.runningStats.longestRunKmLast8Weeks,
          runsLast28Days: ctx.runningStats.runsLast28Days,
        },
        experienceLevel: ctx.profile.experienceLevel,
        raceBenchmarks: ctx.raceBenchmarks,
        hasElevatedLoadSignals,
      });

  const rawDays = Array.isArray(rawWeekly.days) ? rawWeekly.days : [];
  if (rawDays.length !== 7) {
    throw new Error(`7-Tage-Plan enthielt ${rawDays.length} statt exakt 7 Tage.`);
  }

  // Exakte Vienna-Daten (Woche-1-Startdatum oder upcoming7Days) erzwingen & zentrale Mathematik-Konsistenz anwenden
  const targetSlots = buildTargetWeek7Slots(ctx, blueprint);
  const week1Type = blueprint?.weeks[0]?.weekType;
  const days: WeeklyPlanDayPayload[] = targetSlots.map((slot, idx) => {
    const item = (rawDays[idx] ?? {}) as Record<string, unknown>;
    const rawWType = sanitizeWorkoutType(item.workoutType);
    const downgradedEarlyQuality =
      !week1QualityReadiness.allowQualityWorkouts &&
      (rawWType === 'tempo' || rawWType === 'intervals');
    const wType: CoachWorkoutType = downgradedEarlyQuality ? 'easy_run' : rawWType;
    const isRest = wType === 'rest';
    const isNonRun = isRest || wType === 'cross_training' || wType === 'strength';

    const rawDuration = isRest ? 0 : clampInt(item.targetDurationMin, 0, 300, 40);
    const rawDistance = isNonRun ? 0 : clampFloat1(item.targetDistanceKm, 0, 50, 0);
    const rawPace = isNonRun
      ? 'Kein Tempo-Ziel'
      : downgradedEarlyQuality
        ? 'Lockeres Gesprächstempo'
        : sanitizeString(item.targetPaceRange, 'Lockeres Gesprächstempo', 80);

    const reconciled = reconcileWorkoutMath({
      workoutType: wType,
      targetDistanceKm: rawDistance,
      targetDurationMin: rawDuration,
      targetPaceRange: rawPace,
      avgRunPaceSecPerKm: avgRunPaceSec,
      targetRacePaceSecPerKm: targetRacePaceSec,
      aerobicContext,
      weekType: week1Type,
    });

    const rawNotes = sanitizeString(item.notes, '', 260);
    const finalNotes = downgradedEarlyQuality
      ? 'Frühe Grundlagenphase: bewusst locker im Gesprächstempo (RPE 3–4/10) statt Tempo-/Intervalleinheit, um zuerst aerobe Basis und Belastungsverträglichkeit zu festigen.'
      : rawNotes;

    return {
      dayOffset: slot.dayOffset,
      date: slot.date,
      weekday: slot.weekday,
      title: downgradedEarlyQuality
        ? 'Lockerer Grundlagenlauf'
        : sanitizeString(item.title, isRest ? 'Ruhetag' : 'Lauftraining', 120),
      workoutType: wType,
      workoutTypeLabel: downgradedEarlyQuality
        ? 'Grundlagenlauf'
        : sanitizeString(item.workoutTypeLabel, isRest ? 'Ruhetag' : 'Lauf', 60),
      intensity: isRest
        ? 'rest'
        : downgradedEarlyQuality
          ? 'low'
          : sanitizeIntensity(item.intensity),
      targetDurationMin: reconciled.targetDurationMin,
      targetDistanceKm: reconciled.targetDistanceKm,
      targetPaceRange: reconciled.targetPaceRange,
      notes: finalNotes,
    };
  });

  // Konservativer Woche-1-Rebalancer:
  // Falls Gemini (oder die Mindestdistanz-Anhebung in reconcileWorkoutMath) die Summe der 7
  // Woche-1-Tage ueber den sicheren Zielumfang des Blueprints bzw. ueber den konservativen
  // Einstiegskorridor gegenueber der realen 4-Wochen-Historie schiebt, kuerzen wir den Ueberschuss
  // deterministisch auf Einheiten mit Spielraum oberhalb ihrer Mindestdistanz und gleichen
  // anschliessend die Dauer wieder mathematisch an die Zielpace an.
  const week1Blueprint = blueprint?.weeks[0];
  if (week1Blueprint && week1Blueprint.dayCount === 7) {
    const rawWeek1SumKm =
      Math.round(days.reduce((sum, d) => sum + d.targetDistanceKm, 0) * 10) / 10;
    // Phase 4.3.21: Exakt dieselbe Option-2-Pruefung wie in coach-rules.ts verwenden,
    // damit ein gueltiger 19-Wochen-Transfer mit real belegten 7-Tage-Daten nicht isoliert
    // gekappt wird und bei unzureichenden 7-Tage-Daten die Standardgrenze unveraendert greift.
    const week1EntryCap = evaluateWeek1HistoryEntryCap(
      ctx.runningStats,
      blueprint?.skippedInitialWeek === true
    );
    const historyEntryCapKm = week1EntryCap.effectiveRebalancerCapKm;
    const week1TargetKm =
      historyEntryCapKm !== null
        ? Math.min(week1Blueprint.targetWeeklyKm, historyEntryCapKm)
        : week1Blueprint.targetWeeklyKm;

    let runningIndices = days
      .map((d, idx) => ({ d, idx }))
      .filter(
        ({ d }) =>
          d.workoutType !== 'rest' &&
          d.workoutType !== 'strength' &&
          d.workoutType !== 'cross_training' &&
          d.targetDistanceKm > 0
      );

    // Falls Gemini mehr Laufeinheiten liefert als im gestuften Einstieg (z. B. 3 Laeufe in W01-W04) geplant,
    // die kuerzeste Nicht-Long-Run-Einheit deterministisch in einen Ruhetag umwandeln!
    while (runningIndices.length > week1Blueprint.targetRunDays) {
      const removable = runningIndices
        .filter(({ d }) => d.workoutType !== 'long_run')
        .sort((a, b) => a.d.targetDistanceKm - b.d.targetDistanceKm)[0];
      if (!removable) break;
      removable.d.workoutType = 'rest';
      removable.d.workoutTypeLabel = 'Ruhetag';
      removable.d.intensity = 'rest';
      removable.d.title = 'Ruhetag';
      removable.d.targetDistanceKm = 0;
      removable.d.targetDurationMin = 0;
      removable.d.targetPaceRange = 'Kein Tempo-Ziel';
      removable.d.notes =
        'Gestufter Einstieg (3 Laufeinheiten in W01–W04): zusätzlicher Ruhetag zur schonenden Sehnen- und Gelenkanpassung.';
      runningIndices = runningIndices.filter((item) => item.idx !== removable.idx);
    }

    const updatedWeek1SumKm =
      Math.round(days.reduce((sum, d) => sum + d.targetDistanceKm, 0) * 10) / 10;

    if (runningIndices.length > 0) {
      const minTotalKm =
        Math.round(
          runningIndices.reduce(
            (sum, { d }) => sum + getMinRunDistanceKm(d.workoutType, week1Type),
            0
          ) * 10
        ) / 10;
      const desiredTotalKm = Math.max(minTotalKm, week1TargetKm);
      const earlyLrCap =
        blueprint?.planScope === 'marathon_block' && week1Blueprint.targetRunDays >= 4
          ? Math.max(
              getMinRunDistanceKm('long_run', week1Type),
              Math.floor(desiredTotalKm * 0.4 * 10 + 1e-9) / 10
            )
          : blueprint?.planScope === 'marathon_block' && week1Blueprint.targetRunDays === 3
            ? Math.max(
                getMinRunDistanceKm('long_run', week1Type),
                Math.floor(desiredTotalKm * 0.515 * 10 + 1e-9) / 10
              )
            : null;

      const adjustedIndices = new Set<number>();
      let currentSumKm = updatedWeek1SumKm;

      // 1a. Falls der Long Run bei 3 Laeufen deutlich unter dem Blueprint-Ziel (z. B. 9,8 km) liegt,
      //     behutsam Richtung week1Blueprint.targetLongRunKm anheben (damit kein 9-Wochen-Detraining entsteht!)
      if (
        blueprint?.planScope === 'marathon_block' &&
        week1Blueprint.targetRunDays === 3 &&
        earlyLrCap !== null
      ) {
        const lrEntry = runningIndices.find(({ d }) => d.workoutType === 'long_run');
        const targetLr = Math.min(earlyLrCap, week1Blueprint.targetLongRunKm);
        if (lrEntry && lrEntry.d.targetDistanceKm < targetLr - 0.2) {
          const boost = Math.round((targetLr - lrEntry.d.targetDistanceKm) * 10) / 10;
          lrEntry.d.targetDistanceKm = Math.round((lrEntry.d.targetDistanceKm + boost) * 10) / 10;
          currentSumKm = Math.round((currentSumKm + boost) * 10) / 10;
          adjustedIndices.add(lrEntry.idx);
        }
      }

      // 1. Zuerst Long Run immer auf <= 40 % des Zielumfangs begrenzen (Marathon W1-4),
      //    unabhaengig davon ob die Rohsumme ueber, auf oder unter dem Zielumfang liegt.
      if (earlyLrCap !== null) {
        for (const { d, idx } of runningIndices) {
          if (d.workoutType === 'long_run' && d.targetDistanceKm > earlyLrCap + 0.05) {
            const trim = Math.round((d.targetDistanceKm - earlyLrCap) * 10) / 10;
            if (trim > 0) {
              d.targetDistanceKm = Math.round((d.targetDistanceKm - trim) * 10) / 10;
              currentSumKm = Math.round((currentSumKm - trim) * 10) / 10;
              adjustedIndices.add(idx);
            }
          }
        }
      }

      if (currentSumKm > desiredTotalKm + 0.05) {
        let excessKm = Math.round((currentSumKm - desiredTotalKm) * 10) / 10;

        // 2. Verbleibenden Ueberschuss proportional ueber den Spielraum oberhalb der Mindestdistanz abbauen
        if (excessKm > 0.05) {
          const slacks = runningIndices.map(({ d, idx }) => {
            const minKm = getMinRunDistanceKm(d.workoutType, week1Type);
            return {
              d,
              idx,
              minKm,
              slack: Math.max(0, Math.round((d.targetDistanceKm - minKm) * 10) / 10),
            };
          });
          const totalSlack = Math.round(slacks.reduce((s, item) => s + item.slack, 0) * 10) / 10;

          if (totalSlack > 0) {
            for (const item of slacks) {
              if (item.slack <= 0 || excessKm <= 0.05) continue;
              const share = Math.round(excessKm * (item.slack / totalSlack) * 10) / 10;
              const trim = Math.min(item.slack, excessKm, share);
              if (trim > 0) {
                item.d.targetDistanceKm = Math.round((item.d.targetDistanceKm - trim) * 10) / 10;
                item.slack = Math.round((item.slack - trim) * 10) / 10;
                excessKm = Math.round((excessKm - trim) * 10) / 10;
                adjustedIndices.add(item.idx);
              }
            }
            // Rundungsreste in 0,1-km-Schritten beim jeweils groessten verbleibenden Spielraum abbauen
            let guard = 0;
            while (excessKm >= 0.1 && guard < 100) {
              guard++;
              const candidate = slacks
                .filter((item) => item.slack >= 0.1)
                .sort((a, b) => b.slack - a.slack)[0];
              if (!candidate) break;
              candidate.d.targetDistanceKm =
                Math.round((candidate.d.targetDistanceKm - 0.1) * 10) / 10;
              candidate.slack = Math.round((candidate.slack - 0.1) * 10) / 10;
              excessKm = Math.round((excessKm - 0.1) * 10) / 10;
              adjustedIndices.add(candidate.idx);
            }
          }
        }
      } else if (currentSumKm < desiredTotalKm - 0.05) {
        // Unterdeckung behutsam auffuellen (zuerst auf lockere Laeufe, dann Long Run bis earlyLrCap),
        // damit Woche 1 nicht nach unten driftet und einen unerwarteten W01->W02-Sprung erzeugt!
        let deficitKm = Math.round((desiredTotalKm - currentSumKm) * 10) / 10;
        const growTargets = runningIndices
          .map(({ d, idx }) => {
            const maxForDay =
              d.workoutType === 'long_run' && earlyLrCap !== null
                ? earlyLrCap
                : Math.max(d.targetDistanceKm, Math.round(desiredTotalKm * 0.35 * 10) / 10);
            return {
              d,
              idx,
              headroom: Math.max(0, Math.round((maxForDay - d.targetDistanceKm) * 10) / 10),
              priority: d.workoutType === 'easy_run' ? 0 : d.workoutType === 'long_run' ? 1 : 2,
            };
          })
          .sort((a, b) => a.priority - b.priority);

        let guard = 0;
        while (deficitKm >= 0.1 && guard < 120) {
          guard++;
          const candidate = growTargets.find((item) => item.headroom >= 0.1);
          if (!candidate) break;
          candidate.d.targetDistanceKm = Math.round((candidate.d.targetDistanceKm + 0.1) * 10) / 10;
          candidate.headroom = Math.round((candidate.headroom - 0.1) * 10) / 10;
          deficitKm = Math.round((deficitKm - 0.1) * 10) / 10;
          adjustedIndices.add(candidate.idx);
        }
      }

      // 3. Dauer jeder geaenderten Einheit wieder strikt mit ihrer Zielpace abgleichen
      for (const idx of adjustedIndices) {
        const d = days[idx];
        const reReconciled = reconcileWorkoutMath({
          workoutType: d.workoutType,
          targetDistanceKm: d.targetDistanceKm,
          targetDurationMin: d.targetDurationMin,
          targetPaceRange: d.targetPaceRange,
          avgRunPaceSecPerKm: avgRunPaceSec,
          targetRacePaceSecPerKm: targetRacePaceSec,
          aerobicContext,
          weekType: week1Type,
        });
        d.targetDistanceKm = reReconciled.targetDistanceKm;
        d.targetDurationMin = reReconciled.targetDurationMin;
        d.targetPaceRange = reReconciled.targetPaceRange;
      }
    }
  }

  // Wenn Woche 1 heute beginnt: Tag 0 und daily mathematisch & inhaltlich synchron halten!
  // Wenn eine Uebergangszeit vor Woche 1 liegt (z. B. heute 27.11., Woche 1 ab Mo 30.11.):
  // daily eigenstaendig fuer heute mathematisch konsistent normalisieren.
  const day0 = days[0];
  const syncDailyWithDay0 = Boolean(day0 && day0.date === ctx.todayDateVienna);
  const rawDailyType = sanitizeWorkoutType(rawDaily.workoutType);
  const downgradedDailyQuality =
    !syncDailyWithDay0 &&
    !week1QualityReadiness.allowQualityWorkouts &&
    (rawDailyType === 'tempo' || rawDailyType === 'intervals');
  const dailyType: CoachWorkoutType = syncDailyWithDay0
    ? day0.workoutType
    : downgradedDailyQuality
      ? 'easy_run'
      : rawDailyType;
  const dailyIsNonRun =
    dailyType === 'rest' || dailyType === 'cross_training' || dailyType === 'strength';

  const rawReasoning = Array.isArray(rawDaily.reasoning)
    ? rawDaily.reasoning
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 240))
        .slice(0, 5)
    : [];

  const dailyReconciled = syncDailyWithDay0
    ? {
        targetDistanceKm: day0.targetDistanceKm,
        targetDurationMin: day0.targetDurationMin,
        targetPaceRange: day0.targetPaceRange,
      }
    : reconcileWorkoutMath({
        workoutType: dailyType,
        targetDistanceKm: dailyIsNonRun ? 0 : clampFloat1(rawDaily.targetDistanceKm, 0, 50, 6),
        targetDurationMin: dailyType === 'rest' ? 0 : clampInt(rawDaily.targetDurationMin, 0, 300, 40),
        targetPaceRange: dailyIsNonRun
          ? 'Kein Tempo-Ziel'
          : downgradedDailyQuality
            ? 'Lockeres Gesprächstempo'
            : sanitizeString(rawDaily.targetPaceRange, 'Lockeres Gesprächstempo', 80),
        avgRunPaceSecPerKm: avgRunPaceSec,
        targetRacePaceSecPerKm: targetRacePaceSec,
        aerobicContext,
      });

  const fallbackDailyHrHint =
    buildAerobicEffortHint(dailyType, aerobicContext) ?? 'Nach Körpergefühl / locker';
  const ensuredDailyHrHint = dailyIsNonRun
    ? sanitizeString(rawDaily.targetHrHint, 'Kein HF-Ziel', 140)
    : ensureEffortGuidanceHint(
        typeof rawDaily.targetHrHint === 'string' ? rawDaily.targetHrHint : null,
        dailyType,
        aerobicContext
      ) ?? fallbackDailyHrHint;

  const rawNormalizedDaily: DailyRecommendationPayload = {
    title: downgradedDailyQuality
      ? 'Lockerer Grundlagenlauf'
      : sanitizeString(
          rawDaily.title,
          syncDailyWithDay0 ? day0.title : 'Heutige Trainingsempfehlung',
          180
        ),
    summary: sanitizeString(rawDaily.summary, 'Empfehlung basierend auf deinen aktuellen Daten.', 1800),
    workoutType: dailyType,
    workoutTypeLabel: downgradedDailyQuality
      ? 'Grundlagenlauf'
      : sanitizeString(
          rawDaily.workoutTypeLabel,
          syncDailyWithDay0 ? day0.workoutTypeLabel : 'Lauftraining',
          60
        ),
    intensity:
      dailyType === 'rest'
        ? 'rest'
        : downgradedDailyQuality
          ? 'low'
          : syncDailyWithDay0
            ? day0.intensity
            : sanitizeIntensity(rawDaily.intensity),
    targetDurationMin: dailyReconciled.targetDurationMin,
    targetDistanceKm: dailyReconciled.targetDistanceKm,
    targetPaceRange: dailyReconciled.targetPaceRange,
    targetHrHint: ensuredDailyHrHint,
    reasoning:
      rawReasoning.length > 0
        ? rawReasoning
        : ['Abgeleitet aus deinen tatsächlich gespeicherten Strava- und Amazfit-Daten.'],
    dataLimitationsNote: sanitizeString(rawDaily.dataLimitationsNote, defaultLimitation, 300),
  };

  // Phase 4.2.2: Deterministische Recovery-Nachpruefung (Gemini darf Sicherheitsregeln nie ueberschreiben)
  const recoveryGuardrail = enforceRecoveryGuardrailOnDailyWorkout(
    rawNormalizedDaily,
    ctx.recovery
  );
  const daily: DailyRecommendationPayload = recoveryGuardrail.daily;

  if (recoveryGuardrail.adjusted && syncDailyWithDay0 && days.length > 0) {
    days[0] = {
      ...days[0],
      title: daily.title,
      workoutType: daily.workoutType,
      workoutTypeLabel: daily.workoutTypeLabel,
      intensity: daily.intensity,
      targetDurationMin: daily.targetDurationMin,
      targetDistanceKm: daily.targetDistanceKm,
      targetPaceRange: daily.targetPaceRange,
      notes: recoveryGuardrail.reason ?? days[0].notes,
    };
  }

  // Wochenkilometer und echte Lauftage konsistent aus den 7 validierten Tagen berechnen
  // (zaehlt NUR konkrete Laeufe oberhalb der typspezifischen Mindestdistanz!)
  const computedWeeklyKm =
    Math.round(days.reduce((sum, d) => sum + d.targetDistanceKm, 0) * 10) / 10;
  const computedRunDays = countConcreteRunDays(days, week1Type);

  const rawWeeklySummary = sanitizeString(
    rawWeekly.summary,
    'Individueller 7-Tage-Plan abgestimmt auf dein Laufziel und deine realen Trainingsdaten.',
    1800
  );
  const synchronizedWeeklySummary = reconcileWeeklyKmTextMentions(
    rawWeeklySummary,
    computedWeeklyKm,
    blueprint?.weeks[0]?.targetWeeklyKm ?? null
  );

  const weeklyPlan: WeeklyPlanPayload = {
    title: sanitizeString(rawWeekly.title, 'Dein 7-Tage-Laufplan', 180),
    summary: synchronizedWeeklySummary,
    plannedWeeklyKm: computedWeeklyKm,
    plannedRunDays: computedRunDays,
    days,
    dataLimitationsNote: sanitizeString(rawWeekly.dataLimitationsNote, defaultLimitation, 300),
  };

  return { daily, weeklyPlan };
}

async function readSafeGeminiErrorDetail(response: Response): Promise<string | null> {
  try {
    const rawText = (await response.text()).trim();
    if (!rawText) return null;

    let detail = rawText;
    try {
      const parsed = JSON.parse(rawText) as {
        error?: { status?: string; message?: string };
      };
      const statusText = typeof parsed?.error?.status === 'string' ? parsed.error.status.trim() : '';
      const msgText = typeof parsed?.error?.message === 'string' ? parsed.error.message.trim() : '';
      if (statusText && msgText) {
        detail = `${statusText}: ${msgText}`;
      } else if (msgText) {
        detail = msgText;
      }
    } catch {
      // Falls Google keinen JSON-Body liefert, rohen Kurztext weiterverwenden
    }

    // Zusaetzlicher Schutz: niemals versehentlich API-Keys oder Tokens protokollieren
    const sanitized = detail
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
      .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
      .replace(/\s+/g, ' ')
      .trim();

    return sanitized ? sanitized.slice(0, 300) : null;
  } catch {
    return null;
  }
}

/**
 * Ruft Google Gemini (`gemini-3.5-flash-lite`) ausschliesslich serverseitig ueber GEMINI_API_KEY auf.
 * Der API-Schluessel wird im x-goog-api-key Header gesendet und niemals protokolliert.
 */
export async function generateRunningCoachWithGemini(
  ctx: CoachInputContext,
  blueprint?: PeriodizationPlanBlueprint,
  correctionFeedback?: string[],
  goalAssessment?: MarathonGoalReadinessAssessment
): Promise<GeneratedCoachResult> {
  const apiKey = Deno.env.get('GEMINI_API_KEY')?.trim() ?? '';
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY ist auf dem Server nicht konfiguriert.');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await fetch(GEMINI_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: buildSystemInstruction() }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: buildUserPrompt(ctx, blueprint, correctionFeedback, goalAssessment) }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          maxOutputTokens: 4096,
          thinkingConfig: {
            thinkingLevel: 'low',
          },
        },
      }),
    });

    if (response.status === 429) {
      const detail = await readSafeGeminiErrorDetail(response);
      console.error(
        `[running-coach] Gemini Rate-Limit (429, Modell: ${GEMINI_MODEL})${detail ? ` — ${detail}` : ''}`
      );
      throw new Error(
        'Das Gemini-Anfragelimit wurde voruebergehend erreicht. Bitte versuche es in kurzer Zeit erneut.'
      );
    }

    if (response.status === 401 || response.status === 403) {
      const detail = await readSafeGeminiErrorDetail(response);
      console.error(
        `[running-coach] Gemini Auth-Fehler (${response.status}, Modell: ${GEMINI_MODEL})${detail ? ` — ${detail}` : ''}`
      );
      throw new Error('Gemini API-Schluessel wurde abgelehnt. Bitte Secret GEMINI_API_KEY pruefen.');
    }

    if (!response.ok) {
      const detail = await readSafeGeminiErrorDetail(response);
      console.error(
        `[running-coach] Gemini HTTP-Fehler (${response.status}, Modell: ${GEMINI_MODEL})${detail ? ` — ${detail}` : ''}`
      );
      throw new Error(`KI-Anfrage fehlgeschlagen (HTTP ${response.status}).`);
    }

    const payload = (await response.json()) as {
      candidates?: {
        finishReason?: string;
        content?: { parts?: { text?: string; thought?: boolean }[] };
      }[];
    };

    const candidate = payload.candidates?.[0];
    const textPart = candidate?.content?.parts?.find(
      (p) => typeof p.text === 'string' && !p.thought
    )?.text;

    if (!textPart) {
      console.error('[running-coach] Leere Gemini-Antwort, finishReason:', candidate?.finishReason);
      throw new Error('Das KI-Modell hat keine verwertbare Antwort zurueckgegeben.');
    }

    const parsed = parseJsonFromGeminiText(textPart);
    return validateAndNormalizeCoachOutput(parsed, ctx, blueprint);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Zeitueberschreitung bei der KI-Antwort. Bitte versuche es erneut.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}
