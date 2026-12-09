import {
  buildAerobicEffortHint,
  ensureEffortGuidanceHint,
  getWeekdayDe,
  MARATHON_EXACT_DISTANCE_KM,
  reconcileWorkoutMath,
  type AdaptationTriggerType,
  type AdaptedNewWeekTargets,
  type AerobicPaceContext,
  type AmazfitFatigueAnalysis,
  type CandidateSessionChange,
  type GoalType,
  type MarathonGoalReadinessAssessment,
  type MarathonTrainingModeDecision,
  type PlanSessionSnapshot,
  type WeekdayDe,
  type WeekPhase,
  type WeekType,
  type WorkoutIntensity,
  type WorkoutType,
} from '../_shared/coach-rules.ts';
import type { CoachRecoveryContext } from '../_shared/recovery-context.ts';
import type { CoachInputContext } from '../running-coach-generate/context.ts';
import { GEMINI_MODEL } from '../running-coach-generate/gemini.ts';

const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const GEMINI_TIMEOUT_MS = 30_000;

const VALID_WORKOUT_TYPES = new Set<WorkoutType>([
  'easy_run',
  'tempo',
  'intervals',
  'long_run',
  'recovery_run',
  'strength',
  'cross_training',
  'rest',
]);
const VALID_INTENSITIES = new Set<WorkoutIntensity>(['rest', 'low', 'moderate', 'high']);

const ADAPTATION_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['overallReasoning', 'changes'],
  properties: {
    overallReasoning: { type: 'STRING' },
    changes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['sessionId', 'sessionDate', 'after', 'changeSummary', 'reason'],
        properties: {
          sessionId: { type: 'STRING' },
          sessionDate: { type: 'STRING' },
          changeSummary: { type: 'STRING' },
          reason: { type: 'STRING' },
          after: {
            type: 'OBJECT',
            required: [
              'title',
              'workoutType',
              'workoutTypeLabel',
              'intensity',
              'targetDurationMin',
              'targetDistanceKm',
              'targetPaceRange',
              'targetHrHint',
              'notes',
            ],
            properties: {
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
                  'cross_training',
                  'rest',
                ],
              },
              workoutTypeLabel: { type: 'STRING' },
              intensity: { type: 'STRING', enum: ['rest', 'low', 'moderate', 'high'] },
              targetDurationMin: { type: 'INTEGER' },
              targetDistanceKm: { type: 'NUMBER' },
              targetPaceRange: { type: 'STRING' },
              targetHrHint: { type: 'STRING' },
              notes: { type: 'STRING' },
            },
          },
        },
      },
    },
  },
};

const WEEK_DETAIL_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['days'],
  properties: {
    days: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: [
          'date',
          'title',
          'workoutType',
          'workoutTypeLabel',
          'intensity',
          'targetDurationMin',
          'targetDistanceKm',
          'targetPaceRange',
          'targetHrHint',
          'notes',
        ],
        properties: {
          date: { type: 'STRING' },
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
              'cross_training',
              'rest',
            ],
          },
          workoutTypeLabel: { type: 'STRING' },
          intensity: { type: 'STRING', enum: ['rest', 'low', 'moderate', 'high'] },
          targetDurationMin: { type: 'INTEGER' },
          targetDistanceKm: { type: 'NUMBER' },
          targetPaceRange: { type: 'STRING' },
          targetHrHint: { type: 'STRING' },
          notes: { type: 'STRING' },
        },
      },
    },
  },
};

async function readSafeGeminiErrorDetail(response: Response): Promise<string | null> {
  try {
    const rawText = (await response.text()).trim();
    if (!rawText) return null;
    let detail = rawText;
    try {
      const parsed = JSON.parse(rawText) as { error?: { status?: string; message?: string } };
      const st = typeof parsed?.error?.status === 'string' ? parsed.error.status.trim() : '';
      const msg = typeof parsed?.error?.message === 'string' ? parsed.error.message.trim() : '';
      if (st && msg) detail = `${st}: ${msg}`;
      else if (msg) detail = msg;
    } catch {
      // Roh-Text weiterverwenden
    }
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

async function callGeminiStructuredJson(params: {
  systemInstruction: string;
  userPrompt: string;
  responseSchema: Record<string, unknown>;
}): Promise<unknown> {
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
          parts: [{ text: params.systemInstruction }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: params.userPrompt }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: params.responseSchema,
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
        `[running-coach-evaluate] Gemini Rate-Limit (429, Modell: ${GEMINI_MODEL})${detail ? ` — ${detail}` : ''}`
      );
      throw new Error('Das Gemini-Anfragelimit wurde voruebergehend erreicht.');
    }

    if (response.status === 401 || response.status === 403) {
      const detail = await readSafeGeminiErrorDetail(response);
      console.error(
        `[running-coach-evaluate] Gemini Auth-Fehler (${response.status}, Modell: ${GEMINI_MODEL})${detail ? ` — ${detail}` : ''}`
      );
      throw new Error('Gemini API-Schluessel wurde abgelehnt.');
    }

    if (!response.ok) {
      const detail = await readSafeGeminiErrorDetail(response);
      console.error(
        `[running-coach-evaluate] Gemini HTTP-Fehler (${response.status}, Modell: ${GEMINI_MODEL})${detail ? ` — ${detail}` : ''}`
      );
      throw new Error(`KI-Anfrage fehlgeschlagen (HTTP ${response.status}).`);
    }

    const payload = (await response.json()) as {
      candidates?: {
        finishReason?: string;
        content?: { parts?: { text?: string; thought?: boolean }[] };
      }[];
    };

    const textPart = payload.candidates?.[0]?.content?.parts?.find(
      (p) => typeof p.text === 'string' && !p.thought
    )?.text;

    if (!textPart) {
      throw new Error('Das KI-Modell hat keine verwertbare Antwort zurueckgegeben.');
    }

    const clean = textPart
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    return JSON.parse(clean);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Zeitueberschreitung bei der KI-Antwort.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

function sanitizeWorkoutType(val: unknown): WorkoutType {
  if (typeof val === 'string' && VALID_WORKOUT_TYPES.has(val as WorkoutType)) {
    return val as WorkoutType;
  }
  return 'easy_run';
}

function sanitizeIntensity(val: unknown): WorkoutIntensity {
  if (typeof val === 'string' && VALID_INTENSITIES.has(val as WorkoutIntensity)) {
    return val as WorkoutIntensity;
  }
  return 'low';
}

function sanitizeText(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return (trimmed.length > 0 ? trimmed : fallback).slice(0, maxLen);
}

// ----------------------------------------------------------------------------
// 1. KI-Anpassungsvorschlag fuer verbleibende offene Einheiten
// ----------------------------------------------------------------------------

export interface GenerateAdaptationInput {
  ctx: CoachInputContext;
  triggerType: AdaptationTriggerType;
  triggerSummary: string;
  weekMeta: {
    weekNumber: number;
    phase: WeekPhase;
    weekType: WeekType;
    targetWeeklyKm: number;
    targetRunDays: number;
    focusSummary: string;
  };
  weekSessions: PlanSessionSnapshot[];
  editableSessions: PlanSessionSnapshot[];
  fatigue: AmazfitFatigueAnalysis;
  recovery?: CoachRecoveryContext | null;
  trainingMode?: MarathonTrainingModeDecision | null;
}

export interface GeneratedAdaptationDraft {
  overallReasoning: string;
  changes: CandidateSessionChange[];
}

export async function generateAdaptationProposalWithGemini(
  input: GenerateAdaptationInput
): Promise<GeneratedAdaptationDraft> {
  const systemInstruction = [
    'Du bist ein serioeser, verletzungspraeventiver deutschsprachiger Laufcoach fuer "My Performance".',
    'Erstelle einen konkreten, schonenden ANPASSUNGSVORSCHLAG fuer die verbleibenden offenen Trainingstage.',
    'STRENGE REGELN:',
    '1. Schlage Aenderungen AUSSCHLIESSLICH fuer sessionIds aus editableSessions vor. Veraendere NIEMALS vergangene, abgeschlossene oder gesperrte Tage.',
    '2. Hole ausgefallene Kilometer NIEMALS auf Folgetagen nach. Erhoehe bei recovery_signal oder missed_session niemals den verbleibenden Gesamtumfang.',
    '3. Plane NIEMALS zwei harte Einheiten (high / tempo / intervals) hintereinander und keinen long_run direkt neben intervals/tempo.',
    '4. Erhalte Ruhetage. Regeneration hat bei Ermuedungssignalen, Schmerzen oder deutlichen Beschwerden strikten Vorrang vor einem starren Plan oder Trainingsziel – gute Wearable-Werte duerfen subjektive Beschwerden niemals ueberstimmen. Ein hoher Recovery Score darf NIEMALS einen Ruhetag streichen oder eine geplante Einheit verschaerfen.',
    '5. RECOVERY, HRV & SICHERHEITSREGELN (PFLICHT): Das Objekt "recovery" (neue Recovery-Engine: Score, Zone, Confidence, Abdeckung, 7T-Trend, HRV + Baseline-Status, Schlafdauer & Schlafscore, Ruhepuls-Baseline, Load, aktueller Check-in, Sicherheits-Overrides) ist die ALLEINIGE massgebliche Grundlage fuer Recovery-Entscheidungen. `amazfitFatigueAnalysis` dient nur als ergaenzende Rohdaten-Info und darf `recovery` niemals ueberstimmen. Erfinde NIEMALS HRV-Werte, Baselines oder Recovery Scores. Ist recovery.factors.hrv.baselineStatus === "building" (< 14 Tage), stelle die HRV-Baseline nicht als aktiv dar. Ist recovery.confidence === "insufficient", gib keine erfundene Recovery-Empfehlung ab. Halte zwingend ein: Schmerzen oder Krankheit im aktuellen Check-in -> REST; Muskelkater >= 2 oder Befinden <= 2 -> maximal LOW; Confidence "limited" -> maximal MODERATE. Stelle NIEMALS medizinische Diagnosen.',
    '6. Verwende eine Marathon-Zielzeit NUR, wenn profile.goalTargetTimeSec im Eingabe-JSON gesetzt ist (keine pauschale Sub-4h-Annahme).',
    '7. Bei workoutType rest, strength oder cross_training: targetDistanceKm = 0 und targetPaceRange = "Kein Tempo-Ziel". Jede echte Laufeinheit in normalen Wochen muss sinnvolle Mindestdistanzen einhalten (easy_run/recovery_run >= 4,0 km, tempo/intervals >= 4,5 km, long_run >= 6,5 km; kurze Shakeouts >= 2,5 km nur in Wettkampfwoche) und mathematisch konsistente Dauer haben. Interpretiere die durchschnittliche Strava-Trainingspace NIEMALS als Schwellenpace; steuere Intensitaet zusaetzlich ueber Gespraechstest und RPE.',
    '8. Begruende sowohl overallReasoning als auch jede einzelne Aenderung (changeSummary & reason) klar und verstaendlich auf Deutsch.',
    '9. DYNAMISCHER TRAININGSMODUS (Phase 4.3.17): Ist trainingMode.mode === "conservative", reduziere oder entferne geplante Tempo- und Marathonpace-Einheiten zugunsten lockerer Regeneration. Bei trainingMode.mode === "performance" niemals automatisch zusaetzliche Belastung hinzufuegen.',
    '10. ANPASSUNGSHORIZONT (PFLICHT): Veraendere bei einem moderaten Recovery-Signal (ohne Schmerzen, Krankheit, Rote Zone oder >= 3 Tage Abwaertstrend) maximal die naechsten 24-48 Stunden (1-2 Einheiten). Lasse weiter entfernte Trainingstage (z. B. Long Run in 4-6 Tagen) unberuehrt, bis sich ein klarer mehrtaegiger Trend zeigt.',
  ].join('\n');

  const userPrompt = JSON.stringify({
    triggerType: input.triggerType,
    triggerSummary: input.triggerSummary,
    weekMeta: input.weekMeta,
    profile: input.ctx.profile,
    runningStats: input.ctx.runningStats,
    healthStats: input.ctx.healthStats,
    recovery: input.recovery ?? input.ctx.recovery ?? null,
    trainingMode: input.trainingMode ?? null,
    unavailableMetrics: input.ctx.unavailableMetrics,
    amazfitFatigueAnalysis: {
      signals: input.fatigue.signals,
      ignoredMetrics: input.fatigue.ignoredMetrics,
      summaryDe: input.fatigue.summaryDe,
    },
    currentWeekOverview: input.weekSessions.map((s) => ({
      id: s.id,
      date: s.sessionDate,
      weekday: s.weekday,
      status: s.status,
      planLocked: s.planLocked,
      workoutType: s.workoutType,
      intensity: s.intensity,
      targetDistanceKm: s.targetDistanceKm,
      targetDurationMin: s.targetDurationMin,
      actualDistanceKm: s.actualDistanceKm,
      actualDurationMin: s.actualDurationMin,
      complianceRating: s.complianceRating,
    })),
    editableSessions: input.editableSessions.map((s) => ({
      sessionId: s.id,
      sessionDate: s.sessionDate,
      weekday: s.weekday,
      title: s.title,
      workoutType: s.workoutType,
      intensity: s.intensity,
      targetDistanceKm: s.targetDistanceKm,
      targetDurationMin: s.targetDurationMin,
      targetPaceRange: s.targetPaceRange,
    })),
  });

  const parsed = (await callGeminiStructuredJson({
    systemInstruction,
    userPrompt,
    responseSchema: ADAPTATION_RESPONSE_SCHEMA,
  })) as { overallReasoning?: unknown; changes?: unknown };

  const overallReasoning = sanitizeText(
    parsed?.overallReasoning,
    'Vorgeschlagene Anpassung der verbleibenden Einheiten auf Basis deiner aktuellen Trainings- und Gesundheitsdaten.',
    1800
  );

  const rawChanges = Array.isArray(parsed?.changes) ? parsed.changes : [];
  const avgRunPaceSec = input.ctx.runningStats.avgRunPaceSecPerKm;
  const aerobicContext: AerobicPaceContext = {
    avgRunHrBpm: input.ctx.runningStats.avgRunHrBpm,
    restingHrBpm:
      input.ctx.healthStats.avgRestingHrBpm7d ?? input.ctx.healthStats.latestRestingHrBpm,
    hasElevatedLoadSignals: input.fatigue.overallSeverity !== 'none',
    avgWeeklyRunKm4Weeks: input.ctx.runningStats.avgWeeklyRunKm4Weeks,
    longestRunKmLast8Weeks: input.ctx.runningStats.longestRunKmLast8Weeks,
    raceBenchmarks: input.ctx.raceBenchmarks,
  };
  const changes: CandidateSessionChange[] = rawChanges
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const rawAfter = (item.after ?? {}) as Record<string, unknown>;
      const wType = sanitizeWorkoutType(rawAfter.workoutType);
      const isRest = wType === 'rest';
      const isNonRun = isRest || wType === 'strength' || wType === 'cross_training';

      const reconciled = reconcileWorkoutMath({
        workoutType: wType,
        targetDistanceKm: isNonRun
          ? 0
          : Math.round(Math.max(0, Math.min(50, Number(rawAfter.targetDistanceKm) || 0)) * 10) / 10,
        targetDurationMin: isRest
          ? 0
          : Math.max(0, Math.min(360, Math.round(Number(rawAfter.targetDurationMin) || 0))),
        targetPaceRange: isNonRun
          ? 'Kein Tempo-Ziel'
          : sanitizeText(rawAfter.targetPaceRange, 'Lockeres Gespraechstempo', 80),
        avgRunPaceSecPerKm: avgRunPaceSec,
        aerobicContext,
        weekType: input.weekMeta.weekType,
      });

      return {
        sessionId: typeof item.sessionId === 'string' ? item.sessionId.trim() : '',
        sessionDate: typeof item.sessionDate === 'string' ? item.sessionDate.trim() : '',
        changeSummary: sanitizeText(item.changeSummary, 'Einheit angepasst', 200),
        reason: sanitizeText(item.reason, 'Belastung an aktuellen Trainingsstand angepasst.', 320),
        after: {
          title: sanitizeText(rawAfter.title, isRest ? 'Ruhetag' : 'Angepasstes Training', 180),
          workoutType: wType,
          workoutTypeLabel: sanitizeText(rawAfter.workoutTypeLabel, isRest ? 'Ruhetag' : 'Lauf', 80),
          intensity: isRest ? 'rest' : sanitizeIntensity(rawAfter.intensity),
          targetDurationMin: reconciled.targetDurationMin,
          targetDistanceKm: reconciled.targetDistanceKm,
          targetPaceRange: reconciled.targetPaceRange,
          targetHrHint: isNonRun
            ? null
            : ensureEffortGuidanceHint(
                sanitizeText(rawAfter.targetHrHint, '', 140),
                wType,
                aerobicContext
              ),
          notes: sanitizeText(rawAfter.notes, '', 400) || null,
        },
      };
    })
    .filter((c) => c.sessionId.length > 0);

  return { overallReasoning, changes };
}

// ----------------------------------------------------------------------------
// 2. Detailgenerierung fuer eine neu begonnene Woche eines Marathonplans
// ----------------------------------------------------------------------------

export interface GeneratedWeekDaySession {
  sessionDate: string;
  weekday: WeekdayDe;
  title: string;
  workoutType: WorkoutType;
  workoutTypeLabel: string;
  intensity: WorkoutIntensity;
  targetDurationMin: number;
  targetDistanceKm: number;
  targetPaceRange: string;
  targetHrHint: string | null;
  notes: string | null;
}

export interface GenerateWeekDetailInput {
  ctx: CoachInputContext;
  weekMeta: {
    weekNumber: number;
    totalWeeks: number;
    startDate: string;
    endDate: string;
    phase: WeekPhase;
    weekType: WeekType;
    targetWeeklyKm: number;
    targetRunDays: number;
    targetLongRunKm: number | null;
    focusSummary: string;
    raceDate?: string | null;
    goalType?: GoalType;
  };
  /** Exakte Daten >= todayVienna innerhalb der Woche, fuer die Sessions erzeugt werden. */
  datesToPlan: string[];
  previousWeeksSummary: {
    weekNumber: number;
    targetWeeklyKm: number;
    completedSessions: number;
    missedSessions: number;
    uncertainPastSessions?: number;
    actualRunKm: number;
    unplannedRunKm?: number;
    longestActualRunKm?: number;
  }[];
  /** Deterministisch berechnete Sicherheits- und Anpassungsgrenzen (Phase 10.2). */
  adaptedTargets?: AdaptedNewWeekTargets;
  /** Optionale A-/B-/C-Zielbewertung fuer Marathontempo-Steuerung (Phase 10.2). */
  goalAssessment?: MarathonGoalReadinessAssessment | null;
  /** Serverseitiger Recovery-Kontext (Phase 4.2.2). */
  recovery?: CoachRecoveryContext | null;
  /** Dynamischer Trainingsmodus (Phase 4.3.17). */
  trainingMode?: MarathonTrainingModeDecision | null;
}

export async function generateWeekDetailWithGemini(
  input: GenerateWeekDetailInput
): Promise<GeneratedWeekDaySession[]> {
  const systemInstruction = [
    'Du bist ein serioeser deutschsprachiger Marathon- und Laufcoach fuer "My Performance".',
    'Erstelle die konkreten Tageseinheiten fuer die angegebene neue Trainingswoche eines laufenden Plans.',
    'STRENGE REGELN:',
    '1. Liefere EXAKT einen Eintrag fuer jedes Datum in datesToPlan in exakt derselben Reihenfolge.',
    '2. Richte Umfang, exakte Anzahl echter Laufeinheiten (weekMeta.targetRunDays; keine Alibi-Laeufe: easy_run/recovery_run >= 4,0 km, tempo/intervals >= 4,5 km, long_run >= 6,5 km; kurze Shakeouts >= 2,5 km nur in Wettkampfwoche), Intensitaet und Long Run STRIKT an weekMeta und adaptedTargets (maxAllowedWeeklyKm, maxAllowedLongRunKm, allowQualityWorkouts, maxAllowedIntensity, allowSkipLongRun) aus. Wenn adaptedTargets.allowSkipLongRun === true oder adaptedTargets.targetLongRunKm === 0 (z. B. nach Halbmarathon-Test bei Beschwerden/starker Ermuedung), darf der lange Lauf zugunsten von Regeneration komplett ausgelassen werden. Wenn adaptedTargets.allowQualityWorkouts === false (z. B. fruehe Grundlagenphase, geringe Basis, Ermuedung oder Regeneration), plane KEINE tempo- und KEINE intervals-Einheiten, sondern ausschliesslich lockere aerobe Laeufe im Gespraechstempo (RPE 3–4/10). Hole ausgefallene Kilometer aus Vorwochen NIEMALS nach! In einer Marathon-Wettkampfwoche plane ca. 10–12 km lockere Vorbereitungslaeufe plus den 42,195-km-Marathon-Wettkampf eindeutig ein.',
    '3. Keine zwei harten Einheiten (high / tempo / intervals) hintereinander und keinen long_run direkt neben intervals/tempo. Interpretiere die durchschnittliche Strava-Trainingspace NIEMALS automatisch als Schwellenpace: ohne verifizierte 10-km- oder Halbmarathon-Wettkampfdaten steuere Tempo-/Intervallreize ueber Gespraechstest & RPE statt fester min/km-Vorgaben, und gib fuer JEDE Laufeinheit zusaetzlich einen Gespraechstest- & RPE-Hinweis im targetHrHint an.',
    '4. Verwende eine Zielzeit NUR, wenn profile.goalTargetTimeSec gesetzt ist (niemals Sub-4h annehmen). Plane Marathontempo-Bloecke NUR, wenn goalAssessment.allowMarathonPaceWorkouts true UND adaptedTargets.allowQualityWorkouts true sind.',
    '5. Erfinde NIEMALS HRV-Werte oder Recovery Scores.',
    '6. MATHEMATIK-PFLICHT: targetDurationMin muss exakt zu targetDistanceKm × mittlerer Zielpace (targetPaceRange) passen. Bei rest, strength oder cross_training: targetDistanceKm = 0 und targetPaceRange = "Kein Tempo-Ziel".',
  ].join('\n');

  const userPrompt = JSON.stringify({
    weekMeta: input.weekMeta,
    datesToPlan: input.datesToPlan.map((d) => ({ date: d, weekday: getWeekdayDe(d) })),
    previousWeeksSummary: input.previousWeeksSummary,
    ...(input.adaptedTargets ? { adaptedTargets: input.adaptedTargets } : {}),
    ...(input.goalAssessment ? { goalAssessment: input.goalAssessment } : {}),
    profile: input.ctx.profile,
    runningStats: input.ctx.runningStats,
    healthStats: input.ctx.healthStats,
    recovery: input.recovery ?? input.ctx.recovery ?? null,
    trainingMode: input.trainingMode ?? null,
    unavailableMetrics: input.ctx.unavailableMetrics,
  });

  const parsed = (await callGeminiStructuredJson({
    systemInstruction,
    userPrompt,
    responseSchema: WEEK_DETAIL_RESPONSE_SCHEMA,
  })) as { days?: unknown };

  const rawDays = Array.isArray(parsed?.days) ? parsed.days : [];
  if (rawDays.length !== input.datesToPlan.length) {
    throw new Error(
      `Neue Wochenplanung enthielt ${rawDays.length} statt exakt ${input.datesToPlan.length} Tage.`
    );
  }

  const avgRunPaceSec = input.ctx.runningStats.avgRunPaceSecPerKm;
  const effectiveGoalType = input.weekMeta.goalType ?? input.ctx.profile.goalType;
  const goalDistKm =
    effectiveGoalType === 'marathon'
      ? MARATHON_EXACT_DISTANCE_KM
      : effectiveGoalType === 'half_marathon'
        ? 21.0975
        : effectiveGoalType === '10k'
          ? 10.0
          : effectiveGoalType === '5k'
            ? 5.0
            : null;
  const targetRacePaceSecPerKm =
    typeof input.ctx.profile.goalTargetTimeSec === 'number' &&
    input.ctx.profile.goalTargetTimeSec > 0 &&
    goalDistKm !== null
      ? Math.round(input.ctx.profile.goalTargetTimeSec / goalDistKm)
      : null;
  const effectiveRaceDate =
    input.weekMeta.raceDate ?? input.ctx.profile.goalTargetDate ?? input.weekMeta.endDate;

  const weekAerobicContext: AerobicPaceContext = {
    avgRunHrBpm: input.ctx.runningStats.avgRunHrBpm,
    restingHrBpm:
      input.ctx.healthStats.avgRestingHrBpm7d ?? input.ctx.healthStats.latestRestingHrBpm,
    hasElevatedLoadSignals: input.adaptedTargets?.mode === 'fatigue_conservative',
    avgWeeklyRunKm4Weeks: input.ctx.runningStats.avgWeeklyRunKm4Weeks,
    longestRunKmLast8Weeks: input.ctx.runningStats.longestRunKmLast8Weeks,
    raceBenchmarks: input.ctx.raceBenchmarks,
  };
  return input.datesToPlan.map((dateIso, idx) => {
    const item = (rawDays[idx] ?? {}) as Record<string, unknown>;
    const rawDist = Math.round(Math.max(0, Math.min(50, Number(item.targetDistanceKm) || 0)) * 10) / 10;
    const isMarathonRaceDay =
      input.weekMeta.weekType === 'race' &&
      effectiveGoalType === 'marathon' &&
      (dateIso === effectiveRaceDate || rawDist >= 41.5);

    const wType: WorkoutType = isMarathonRaceDay ? 'long_run' : sanitizeWorkoutType(item.workoutType);
    const isRest = wType === 'rest';
    const isNonRun = isRest || wType === 'strength' || wType === 'cross_training';

    const reconciled = reconcileWorkoutMath({
      workoutType: wType,
      targetDistanceKm: isNonRun ? 0 : isMarathonRaceDay ? 42.2 : rawDist,
      targetDurationMin: isRest
        ? 0
        : Math.max(0, Math.min(600, Math.round(Number(item.targetDurationMin) || 0))),
      targetPaceRange: isNonRun
        ? 'Kein Tempo-Ziel'
        : sanitizeText(
            item.targetPaceRange,
            isMarathonRaceDay ? 'Wettkampftempo nach Pacing-Strategie' : 'Lockeres Gespraechstempo',
            80
          ),
      avgRunPaceSecPerKm: avgRunPaceSec,
      targetRacePaceSecPerKm,
      aerobicContext: weekAerobicContext,
      weekType: input.weekMeta.weekType,
      isRaceSession: isMarathonRaceDay,
      raceDistanceKm: isMarathonRaceDay ? MARATHON_EXACT_DISTANCE_KM : undefined,
    });

    const baseNotes = sanitizeText(item.notes, '', 400);
    const finalNotes = isMarathonRaceDay
      ? (/42[,.]195/.test(baseNotes)
          ? baseNotes
          : `${baseNotes ? `${baseNotes} ` : ''}Eigenstaendige Marathon-Wettkampfeinheit (42,195 km, DB-Wert 42,2 km).`
        ).slice(0, 400)
      : baseNotes || null;

    return {
      sessionDate: dateIso,
      weekday: getWeekdayDe(dateIso),
      title: isMarathonRaceDay
        ? sanitizeText(item.title, 'Marathon-Wettkampf (42,195 km)', 180)
        : sanitizeText(item.title, isRest ? 'Ruhetag' : 'Lauftraining', 180),
      workoutType: wType,
      workoutTypeLabel: isMarathonRaceDay
        ? 'Marathon-Wettkampf (42,195 km)'
        : sanitizeText(item.workoutTypeLabel, isRest ? 'Ruhetag' : 'Lauf', 80),
      intensity: isRest ? 'rest' : isMarathonRaceDay ? 'high' : sanitizeIntensity(item.intensity),
      targetDurationMin: reconciled.targetDurationMin,
      targetDistanceKm: reconciled.targetDistanceKm,
      targetPaceRange: reconciled.targetPaceRange,
      targetHrHint: isNonRun
        ? null
        : isMarathonRaceDay
          ? sanitizeText(
              item.targetHrHint,
              'Gleichmäßiges Wettkampfpacing (RPE 6–7/10 erste Hälfte) – Verpflegung ab km 5.',
              140
            )
          : ensureEffortGuidanceHint(
              sanitizeText(item.targetHrHint, '', 140),
              wType,
              weekAerobicContext
            ),
      notes: finalNotes,
    };
  });
}
