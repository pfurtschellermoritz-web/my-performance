/**
 * Deterministische Regel-, Periodisierungs- und Guardrail-Engine fuer Phase 9 (Adaptiver Laufcoach).
 *
 * WICHTIGE DESIGNPRINZIPIEN:
 * - Rein deterministisch, seiteneffektfrei, ohne KI-Aufrufe und ohne externe Laufzeitabhaengigkeiten
 *   (laeuft identisch in Supabase Deno Edge Functions und in lokalen Unit-Tests).
 * - Exakt abgestimmt auf die Phase-9.1-Tabellen:
 *   training_plans, training_plan_weeks, training_plan_sessions, training_plan_adaptations.
 * - Niemals erfundene HRV- oder Recovery-Score-Werte.
 * - Niemals pauschale Annahme einer Marathon-Zielzeit (z. B. Sub 4h), sofern nicht im Profil gesetzt.
 * - Vergangene oder gesperrte Soll-Trainingseinheiten sind strikt unveraenderlich;
 *   Status- und Ist-Korrekturen (z. B. verspaeteter Strava-Sync) bleiben moeglich.
 * - Amazfit-Ermuedungssignale fuehren ausschliesslich zu bestaetigungspflichtigen Vorschlaegen.
 */

import type { CoachRecoveryContext } from './recovery-context.ts';

export const VIENNA_TIMEZONE = 'Europe/Vienna';

export type GoalType = '5k' | '10k' | 'half_marathon' | 'marathon' | 'general_fitness';
export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced';
export type PlanScope = 'weekly' | 'marathon_block';

export type WeekPhase = 'base' | 'build' | 'peak' | 'taper' | 'race' | 'recovery';
export type WeekType = 'build' | 'recovery' | 'peak' | 'taper' | 'race';

export type WorkoutType =
  | 'easy_run'
  | 'tempo'
  | 'intervals'
  | 'long_run'
  | 'recovery_run'
  | 'strength'
  | 'cross_training'
  | 'rest';

export type WorkoutIntensity = 'rest' | 'low' | 'moderate' | 'high';
export type SessionStatus = 'open' | 'completed' | 'missed' | 'rest';
export type CompletionSource = 'strava' | 'manual';
export type ComplianceRating =
  | 'on_target'
  | 'shorter'
  | 'longer'
  | 'harder'
  | 'easier'
  | 'unplanned_run'
  | 'manual_ok'
  | 'other_sport';

export type AdaptationTriggerType =
  | 'missed_session'
  | 'higher_load'
  | 'lower_load'
  | 'unplanned_activity'
  | 'recovery_signal'
  | 'late_sync_reconcile'
  | 'manual_review';

export type WeekdayDe = 'Mo' | 'Di' | 'Mi' | 'Do' | 'Fr' | 'Sa' | 'So';

const WEEKDAYS_DE: WeekdayDe[] = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

export const RUNNING_WORKOUT_TYPES = new Set<WorkoutType>([
  'easy_run',
  'tempo',
  'intervals',
  'long_run',
  'recovery_run',
]);

export const KEY_WORKOUT_TYPES = new Set<WorkoutType>(['long_run', 'tempo', 'intervals']);

// ----------------------------------------------------------------------------
// 1. Datums- und Zeithelfer (Europe/Vienna)
// ----------------------------------------------------------------------------

export function getTodayViennaIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: VIENNA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDaysIso(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function diffDaysIso(laterIso: string, earlierIso: string): number {
  const [y1, m1, d1] = laterIso.split('-').map(Number);
  const [y2, m2, d2] = earlierIso.split('-').map(Number);
  const ms1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const ms2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((ms1 - ms2) / (24 * 60 * 60 * 1000));
}

export function getWeekdayDe(dateIso: string): WeekdayDe {
  const [y, m, d] = dateIso.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return WEEKDAYS_DE[utc.getUTCDay()] ?? 'Mo';
}

/**
 * Berechnet den exakten UTC-Zeitpunkt fuer das Ende eines Kalendertages in Europe/Vienna
 * (23:59:59 lokale Zeit, inkl. Sommer-/Winterzeit-Korrektur).
 */
export function getEndOfDayViennaUtcMs(dateIso: string): number {
  const nextDayIso = addDaysIso(dateIso, 1);
  const [y, m, d] = nextDayIso.split('-').map(Number);
  // Start-Schaetzung: Mitternacht UTC des Folgetags, dann Offset in Europe/Vienna ermitteln
  const guessUtc = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 0, 0, 0));
  const viennaParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: VIENNA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(guessUtc);

  const getPart = (type: string) =>
    Number(viennaParts.find((p) => p.type === type)?.value ?? '0');

  const asIfUtcMs = Date.UTC(
    getPart('year'),
    getPart('month') - 1,
    getPart('day'),
    getPart('hour'),
    getPart('minute'),
    getPart('second')
  );
  const offsetMs = asIfUtcMs - guessUtc.getTime();
  // Mitternacht Europe/Vienna des Folgetags minus 1 Sekunde
  return guessUtc.getTime() - offsetMs - 1000;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function floor1(value: number): number {
  return Math.floor(value * 10 + 1e-9) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

// ----------------------------------------------------------------------------
// 2. Schutz vor parallelen / doppelten Evaluierungen (Idempotenz & Gate)
// ----------------------------------------------------------------------------

export interface EvaluationGateInput {
  todayVienna: string;
  nowMs: number;
  lastEvaluatedAt: string | null;
  lastEvaluatedStravaSyncAt: string | null;
  lastEvaluatedHealthDate: string | null;
  currentStravaLastSyncAt: string | null;
  currentLatestHealthDate: string | null;
  /** Juengster Zeitstempel aus Amazfit-Snapshot, HRV-Eintrag oder Recovery Check-in (Same-Day-Sync). */
  latestRecoveryInputUpdatedAt?: string | null;
  hasActiveWeekDetailGenerated: boolean;
  hasUncertainPastSessions: boolean;
  force?: boolean;
  minIntervalMs?: number;
}

export interface EvaluationGateResult {
  shouldEvaluate: boolean;
  reason:
    | 'forced'
    | 'never_evaluated'
    | 'new_strava_sync'
    | 'new_health_data'
    | 'new_recovery_input'
    | 'day_rollover'
    | 'missing_week_details'
    | 'cooldown_active'
    | 'no_changes';
}

export const DEFAULT_EVALUATION_DEBOUNCE_MS = 2 * 60 * 1000; // 2 Minuten Schutz gegen Doppelklicks/Races

/**
 * Entscheidet deterministisch, ob eine neue Evaluierung sinnvoll ist.
 * Verhindert parallele/redundante Laeufe, wenn sich weder Strava-Sync,
 * Amazfit-Tagesdatum noch Kalendertag geaendert haben.
 */
export function evaluateRunGate(input: EvaluationGateInput): EvaluationGateResult {
  const minIntervalMs = input.minIntervalMs ?? DEFAULT_EVALUATION_DEBOUNCE_MS;

  if (input.force) {
    return { shouldEvaluate: true, reason: 'forced' };
  }

  if (!input.lastEvaluatedAt) {
    return { shouldEvaluate: true, reason: 'never_evaluated' };
  }

  const lastEvalMs = Date.parse(input.lastEvaluatedAt);
  const lastEvalDateVienna = Number.isFinite(lastEvalMs)
    ? getTodayViennaIso(new Date(lastEvalMs))
    : null;

  const hasNewStravaSync =
    Boolean(input.currentStravaLastSyncAt) &&
    input.currentStravaLastSyncAt !== input.lastEvaluatedStravaSyncAt;

  const hasNewHealthData =
    Boolean(input.currentLatestHealthDate) &&
    input.currentLatestHealthDate !== input.lastEvaluatedHealthDate;

  const latestRecoveryMs = input.latestRecoveryInputUpdatedAt
    ? Date.parse(input.latestRecoveryInputUpdatedAt)
    : NaN;
  const hasNewerRecoveryInput =
    Number.isFinite(latestRecoveryMs) &&
    Number.isFinite(lastEvalMs) &&
    latestRecoveryMs > lastEvalMs;

  const isDayRollover = lastEvalDateVienna !== null && lastEvalDateVienna !== input.todayVienna;

  if (!input.hasActiveWeekDetailGenerated) {
    return { shouldEvaluate: true, reason: 'missing_week_details' };
  }

  if (hasNewStravaSync) {
    return { shouldEvaluate: true, reason: 'new_strava_sync' };
  }

  if (hasNewHealthData) {
    return { shouldEvaluate: true, reason: 'new_health_data' };
  }

  if (hasNewerRecoveryInput) {
    return { shouldEvaluate: true, reason: 'new_recovery_input' };
  }

  if (isDayRollover) {
    return { shouldEvaluate: true, reason: 'day_rollover' };
  }

  if (Number.isFinite(lastEvalMs) && input.nowMs - lastEvalMs < minIntervalMs) {
    return { shouldEvaluate: false, reason: 'cooldown_active' };
  }

  return { shouldEvaluate: false, reason: 'no_changes' };
}

/**
 * Prueft, ob ein neuer Anpassungsvorschlag inhaltlich identisch zu einem bereits offenen
 * pending-Vorschlag ist, damit keine doppelten oder oszillierenden Vorschlaege entstehen.
 */
export function isEquivalentPendingAdaptation(
  existing: {
    triggerType: AdaptationTriggerType;
    proposedChanges: { sessionId: string; after: { workoutType: WorkoutType; targetDistanceKm: number; targetDurationMin: number; intensity: WorkoutIntensity } }[];
  } | null,
  candidate: {
    triggerType: AdaptationTriggerType;
    proposedChanges: { sessionId: string; after: { workoutType: WorkoutType; targetDistanceKm: number; targetDurationMin: number; intensity: WorkoutIntensity } }[];
  }
): boolean {
  if (!existing) return false;
  if (existing.triggerType !== candidate.triggerType) return false;
  if (existing.proposedChanges.length !== candidate.proposedChanges.length) return false;

  const norm = (
    items: { sessionId: string; after: { workoutType: WorkoutType; targetDistanceKm: number; targetDurationMin: number; intensity: WorkoutIntensity } }[]
  ) =>
    [...items]
      .sort((a, b) => a.sessionId.localeCompare(b.sessionId))
      .map(
        (c) =>
          `${c.sessionId}:${c.after.workoutType}:${round1(c.after.targetDistanceKm)}:${Math.round(c.after.targetDurationMin)}:${c.after.intensity}`
      )
      .join('|');

  return norm(existing.proposedChanges) === norm(candidate.proposedChanges);
}

// ----------------------------------------------------------------------------
// 3. Marathon-Wochenberechnung & Periodisierung (Aufbau / Regeneration / Tapering)
// ----------------------------------------------------------------------------

export interface PeriodizationProfileInput {
  goalType: GoalType;
  goalTargetDate: string | null;
  /** Nur verwenden, wenn explizit gesetzt! Niemals automatisch Sub-4h annehmen. */
  goalTargetTimeSec: number | null;
  runsPerWeek: number;
  experienceLevel: ExperienceLevel;
}

export interface TrainingHistoryInput {
  avgWeeklyRunKm4Weeks: number;
  runKmLast7Days: number;
  longestRunKmLast8Weeks: number | null;
  runsLast28Days: number;
  avgRunPaceSecPerKm: number | null;
}

/**
 * Optionale reale Fitness- und Belastungssignale aus Amazfit, Strava & Profil (nur echte Werte, niemals erfunden).
 * Dienen dazu, bei guter aerober Basis eine realistische Marathon-Progression zu ermoeglichen
 * und bei realen Ermuedungs- oder Beschwerdehinweisen automatisch konservativer zu planen.
 */
export interface AerobicReadinessInput {
  vo2Max?: number | null;
  restingHrBpm?: number | null;
  latestRestingHrBpm?: number | null;
  avgRestingHrBpm7d?: number | null;
  trainingLoad?: number | null;
  avgSleepMinutes7d?: number | null;
  avgStress7d?: number | null;
  strengthSessionsLast28Days?: number;
  profileNotes?: string | null;
}

export interface PlannedWeekBlueprint {
  weekNumber: number;
  startDate: string;
  endDate: string;
  dayCount: number;
  phase: WeekPhase;
  weekType: WeekType;
  targetWeeklyKm: number;
  targetRunDays: number;
  targetLongRunKm: number;
  focusSummary: string;
  /** Ob Tempo- oder Intervalleinheiten in dieser Woche sportmedizinisch zulaessig sind (fruehe Basis / geringe Basis -> false). */
  allowQualityWorkouts?: boolean;
  /** Phase 4.3.19: Explizite Markierung fuer integrierte Marathonpace-Einheiten (relativ zur Peak-Woche, unabhaengig von 19 vs. 20 Wochen). */
  includeMarathonPace?: boolean;
  /** Optionaler geplanter Leistungsdiagnostik-Checkpoint in dieser Woche (ohne erfundene Zielzeiten!). */
  diagnosticTest?: '10k_test' | 'half_marathon_test';
  /** Markiert eine Regenerationswoche unmittelbar nach einem Halbmarathon-Test (adaptiver Long Run!). */
  postDiagnosticRecovery?: 'half_marathon_test';
  /** Nur in Wettkampfwochen gesetzt: Trennung zwischen Vorbereitungslaeufen und Wettkampfdistanz. */
  raceDistanceKm?: number;
  preRaceTrainingKm?: number;
}

export interface TransitionPeriodBlueprint {
  startDate: string;
  endDate: string;
  dayCount: number;
  summaryDe: string;
}

export type MarathonTrainingMode = 'performance' | 'conservative';

export interface MarathonTrainingModeInput {
  profile: PeriodizationProfileInput;
  history: TrainingHistoryInput;
  fitnessSignals?: AerobicReadinessInput;
  recovery?: CoachRecoveryContext | null;
  /** Optionaler Anteil verpasster geplanter Einheiten (0..1) aus den Vorwochen. */
  recentMissedSessionRatio?: number | null;
}

export interface MarathonTrainingModeDecision {
  mode: MarathonTrainingMode;
  reasons: string[];
  advisories: string[];
  safetyOverrideActive: boolean;
  multiDayFatigueDetected: boolean;
  singleDayOutlierOnly: boolean;
  reentryCriteriaDe: string;
}

export interface PeriodizationPlanBlueprint {
  planScope: PlanScope;
  startDate: string;
  endDate: string;
  totalWeeks: number;
  startingWeeklyKm: number;
  peakWeeklyKm: number;
  targetRacePaceSecPerKm: number | null;
  hasExplicitTargetTime: boolean;
  /** Festes Wettkampfdatum aus Profil oder Anfrage (Europe/Vienna YYYY-MM-DD), sofern gesetzt. */
  raceDate: string | null;
  /** Optionaler Event-Name (z. B. "Vienna City Marathon 2027"). */
  eventName: string | null;
  /** Optionale Uebergangs-/Vorbereitungszeit zwischen heute und Trainingsbeginn von Woche 1. */
  transitionPeriod: TransitionPeriodBlueprint | null;
  /** Phase 4.3.17: Transparente Entscheidung zwischen leistungsorientiertem und konservativem Modus. */
  trainingMode?: MarathonTrainingModeDecision;
  /** Phase 4.3.19: True, wenn die urspruengliche Woche 1 eines 20-Wochen-Blocks ausdruecklich uebersprungen wurde (19-Wochen-Transfer). */
  skippedInitialWeek?: boolean;
  warnings: string[];
  weeks: PlannedWeekBlueprint[];
}

export interface BuildPeriodizationInput {
  todayVienna: string;
  planScope: PlanScope;
  profile: PeriodizationProfileInput;
  history: TrainingHistoryInput;
  /** Optionale reale Amazfit-/Trainings-Signale (niemals HRV/Recovery erfinden). */
  fitnessSignals?: AerobicReadinessInput;
  /** Optionaler serverseitiger Recovery-Kontext fuer dynamische Moduswahl (Phase 4.3.17). */
  recovery?: CoachRecoveryContext | null;
  /** Optionaler Anteil verpasster Einheiten aus Vorwochen (0..1). */
  recentMissedSessionRatio?: number | null;
  /** Optionale Wunschlaenge (8-20 Wochen). Bei festem goalTargetDate wird rueckwaerts vom Wettkampftag geplant. */
  requestedWeeks?: number;
  /** Optionaler geplanter Trainingsbeginn (>= todayVienna, z. B. Montag 2026-11-30). */
  requestedStartDate?: string | null;
  /** Phase 4.3.19: Ausdrueckliche Nutzerentscheidung, die alte Woche 1 des 20-Wochen-Referenzblocks zu ueberspringen (alte W02 -> neue W01). */
  skipInitialPartialWeek?: boolean;
  /** Optionaler Event-Name (z. B. "Vienna City Marathon 2027"). */
  eventName?: string | null;
}

export const MARATHON_EXACT_DISTANCE_KM = 42.195;
export const MARATHON_DISTANCE_KM = 42.195;
export const MIN_CONCRETE_RUN_KM = 4.0;
export const MIN_RACE_WEEK_SHAKEOUT_KM = 2.5;

/**
 * Liefert die sportwissenschaftlich sinnvolle Mindestdistanz je Lauftyp.
 * Vermeidet sehr kurze Alibi-Laeufe (z. B. 2,4 km / 14 Min.) in normalen Trainingswochen.
 * Kurze Shakeout-Laeufe (>= 2,5 km) sind ausdruecklich nur in der Wettkampfwoche zulaessig.
 */
export function getMinRunDistanceKm(workoutType: WorkoutType, weekType?: WeekType): number {
  if (!RUNNING_WORKOUT_TYPES.has(workoutType)) return 0;
  if (weekType === 'race') {
    if (workoutType === 'long_run') return 6.0;
    if (workoutType === 'tempo' || workoutType === 'intervals') return 3.5;
    return MIN_RACE_WEEK_SHAKEOUT_KM;
  }
  switch (workoutType) {
    case 'long_run':
      return 6.5;
    case 'tempo':
    case 'intervals':
      return 4.5;
    case 'easy_run':
    case 'recovery_run':
    default:
      return MIN_CONCRETE_RUN_KM;
  }
}

/**
 * Berechnet die minimal erforderliche Gesamtdistanz aller uebrigen (Nicht-Long-Run-)Laeufe
 * einer Woche, damit saemtliche Einheiten die Mindestdistanzen (`getMinRunDistanceKm`) einhalten.
 * - Normale Belastungs-/Spitzenwoche mit >= 4 Laeufen: 1x Qualitaet (>= 4,5 km) + restliche lockere Laeufe (>= 4,0 km).
 * - Regenerations-/Tapering-Woche oder <= 3 Laeufe: nur lockere Laeufe (>= 4,0 km).
 * - Wettkampfwoche: Shakeout-Laeufe (>= 2,5 km).
 */
export function getMinOtherRunsKm(
  runDays: number,
  weekType?: WeekType,
  allowQuality = true
): number {
  const otherRuns = Math.max(0, Math.round(runDays) - 1);
  if (otherRuns === 0) return 0;
  if (weekType === 'race') {
    return round1(otherRuns * MIN_RACE_WEEK_SHAKEOUT_KM);
  }
  if (weekType === 'recovery' || weekType === 'taper' || runDays <= 3 || !allowQuality) {
    return round1(otherRuns * MIN_CONCRETE_RUN_KM);
  }
  return round1((otherRuns - 1) * MIN_CONCRETE_RUN_KM + 4.5);
}

/**
 * Berechnet den maximal realisierbaren Long Run fuer eine Nicht-Wettkampfwoche,
 * sodass alle uebrigen Laufeinheiten die Mindestdistanzen einhalten koennen.
 */
export function getMaxFeasibleLongRunKm(
  targetWeeklyKm: number,
  runDays: number,
  weekType?: WeekType,
  allowQuality = true
): number {
  if (runDays <= 1) return floor1(Math.max(0, targetWeeklyKm));
  const minOther = getMinOtherRunsKm(runDays, weekType, allowQuality);
  return floor1(Math.max(0, targetWeeklyKm - minOther));
}

const GOAL_DISTANCE_KM: Record<GoalType, number | null> = {
  '5k': 5,
  '10k': 10,
  half_marathon: 21.0975,
  marathon: 42.195,
  general_fitness: null,
};

function formatKmDeNum(km: number): string {
  return round1(km).toFixed(1).replace('.', ',');
}

function formatIsoDeDate(dateIso: string): string {
  const [y, m, d] = dateIso.split('-');
  if (!y || !m || !d) return dateIso;
  return `${d}.${m}.${y}`;
}

function formatIsoDeShort(dateIso: string): string {
  const [, m, d] = dateIso.split('-');
  if (!m || !d) return dateIso;
  return `${d}.${m}.`;
}

/**
 * Berechnet einen sicheren, an der tatsaechlichen Trainingshistorie und realen Fitness-Signalen
 * orientierten Periodisierungsrahmen (1-Wochen-Plan oder mehrwoechiger Marathonblock ueber bis zu 20 Wochen).
 *
 * WICHTIG:
 * - Alle Wochen beginnen fruehestens an todayVienna (kompatibel mit DB-Trigger!).
 * - Keine automatische Annahme einer Sub-4h-Zielzeit: targetRacePaceSecPerKm bleibt null,
 *   sofern profile.goalTargetTimeSec === null ist.
 * - Begrenzt woechentliche Steigerungen (max. +7 bis +10 % pro Belastungswoche) und plant feste
 *   Regenerationswochen (3:1 fuer intermediate/advanced, 2:1 fuer beginner) sowie Tapering.
 * - Wettkampfwoche dokumentiert Vorbereitungslaeufe und Wettkampfdistanz (z. B. 42,2 km Marathon)
 *   vollstaendig eindeutig.
 */
/**
 * Phase 4.3.17: Deterministische Wahl zwischen leistungsorientiertem (`performance`) und
 * konservativem (`conservative`) Marathon-Modus.
 *
 * - Niemals allein aufgrund eines einzelnen schlechten Messwerts oder fehlender HRV-Daten in
 *   `conservative` wechseln.
 * - Schmerzen, Krankheit und aktive Check-in-Overrides haben sofort Vorrang (`conservative`).
 * - Mehrtägige Ermüdungssignale (7T-Schlaf < 6,5 h, 7T-Stress >= 55, mehrtägiger Recovery-Abwärtstrend
 *   mit niedrigem Score oder anhaltend hohe Ausfallquote) schalten auf `conservative`.
 */
export function selectMarathonTrainingMode(
  input: MarathonTrainingModeInput
): MarathonTrainingModeDecision {
  const { profile, history, fitnessSignals, recovery = null, recentMissedSessionRatio = null } = input;
  const runsPerWeek = Math.max(1, Math.min(7, Math.round(profile.runsPerWeek)));
  const avgKm = Math.max(0, Number(history.avgWeeklyRunKm4Weeks) || 0);
  const runsLast28Days = Math.max(0, Number(history.runsLast28Days) || 0);

  const hasExplicitTargetTime =
    typeof profile.goalTargetTimeSec === 'number' &&
    Number.isFinite(profile.goalTargetTimeSec) &&
    profile.goalTargetTimeSec > 0;

  const hasStrongPace =
    typeof history.avgRunPaceSecPerKm === 'number' &&
    history.avgRunPaceSecPerKm > 0 &&
    history.avgRunPaceSecPerKm <= 345;
  const hasStrongVo2Max =
    typeof fitnessSignals?.vo2Max === 'number' &&
    Number.isFinite(fitnessSignals.vo2Max) &&
    fitnessSignals.vo2Max >= 50;
  const hasStrongRhr =
    typeof fitnessSignals?.restingHrBpm === 'number' &&
    Number.isFinite(fitnessSignals.restingHrBpm) &&
    fitnessSignals.restingHrBpm > 30 &&
    fitnessSignals.restingHrBpm <= 52;
  const hasStrongAerobicBase =
    (hasStrongPace ? 1 : 0) + (hasStrongVo2Max ? 1 : 0) + (hasStrongRhr ? 1 : 0) >= 2;

  const hasComplaintInNotes =
    typeof fitnessSignals?.profileNotes === 'string' &&
    /(schmerz|verletz|beschwerd|knie|achilles|sehne|schienbein|ueberlast|überlast|schonen|entzuend|entzünd|zerrung)/i.test(
      fitnessSignals.profileNotes
    );
  const hasRecoverySafetyOverride = Boolean(recovery?.safetyOverride.active);
  const safetyOverrideActive = hasComplaintInNotes || hasRecoverySafetyOverride;

  const hasPoorSleep7d =
    typeof fitnessSignals?.avgSleepMinutes7d === 'number' &&
    Number.isFinite(fitnessSignals.avgSleepMinutes7d) &&
    fitnessSignals.avgSleepMinutes7d > 0 &&
    fitnessSignals.avgSleepMinutes7d < 390;
  const hasHighStress7d =
    typeof fitnessSignals?.avgStress7d === 'number' &&
    Number.isFinite(fitnessSignals.avgStress7d) &&
    fitnessSignals.avgStress7d >= 55;
  const hasMultiDayRecoveryDecline = Boolean(
    recovery &&
      recovery.trend7d.direction === 'declining' &&
      typeof recovery.score === 'number' &&
      recovery.score < 55
  );
  const hasHighMissedRatio =
    typeof recentMissedSessionRatio === 'number' &&
    Number.isFinite(recentMissedSessionRatio) &&
    recentMissedSessionRatio >= 0.35;
  const multiDayFatigueDetected =
    hasPoorSleep7d || hasHighStress7d || hasMultiDayRecoveryDecline || hasHighMissedRatio;

  // Einzelner Ausreisser (z. B. einmaliger RHR-Anstieg oder ein einzelner niedriger Tag ohne Abwaertstrend)
  // loest bewusst KEINEN pauschalen Moduswechsel aus, sondern nur einen transparenten Hinweis!
  const hasSingleDayRhrSpike =
    typeof fitnessSignals?.latestRestingHrBpm === 'number' &&
    typeof fitnessSignals?.avgRestingHrBpm7d === 'number' &&
    fitnessSignals.latestRestingHrBpm - fitnessSignals.avgRestingHrBpm7d >= 5;
  const hasSingleDayLowRecoveryOnly = Boolean(
    recovery &&
      !recovery.safetyOverride.active &&
      recovery.trend7d.direction !== 'declining' &&
      typeof recovery.score === 'number' &&
      recovery.score < 55
  );
  const singleDayOutlierOnly =
    !safetyOverrideActive &&
    !multiDayFatigueDetected &&
    (hasSingleDayRhrSpike || hasSingleDayLowRecoveryOnly);

  const reasons: string[] = [];
  const advisories: string[] = [];

  if (hasComplaintInNotes) reasons.push('Beschwerde-/Schonungshinweis im Laufprofil');
  if (hasRecoverySafetyOverride) {
    reasons.push(
      recovery?.safetyOverride.reasons[0] ??
        'aktiver Sicherheits-Override (Schmerz, Krankheit oder subjektive Erschoepfung)'
    );
  }
  if (hasPoorSleep7d) reasons.push('niedriger 7-Tage-Schlafschnitt (< 6,5 Std.)');
  if (hasHighStress7d) reasons.push('erhoehter 7-Tage-Stresswert in den Amazfit-Daten');
  if (hasMultiDayRecoveryDecline) {
    reasons.push(`mehrtaegiger Recovery-Abwaertstrend (aktuell ${recovery?.score}/100)`);
  }
  if (hasHighMissedRatio) {
    reasons.push('anhaltend erhoehte Ausfallquote in den Vorwochen');
  }

  if (singleDayOutlierOnly) {
    if (hasSingleDayRhrSpike) {
      advisories.push(
        'Einzelner erhoehter Ruhepuls-Tag erkannt: Kein pauschaler Block-Abbruch, Belastung heute nach Koerpergefuehl beobachten.'
      );
    }
    if (hasSingleDayLowRecoveryOnly) {
      advisories.push(
        'Einzelner niedriger Recovery-Wert bei stabilem 7-Tage-Trend: Grundstruktur bleibt erhalten, Tagesintensitaet moderat beobachten.'
      );
    }
  }

  const meetsPerformanceBase =
    profile.goalType === 'marathon' &&
    hasExplicitTargetTime &&
    runsPerWeek >= 4 &&
    avgKm >= 18.0 &&
    runsLast28Days >= 6 &&
    (hasStrongAerobicBase || avgKm >= 22.0);

  const mode: MarathonTrainingMode =
    !safetyOverrideActive && !multiDayFatigueDetected && meetsPerformanceBase
      ? 'performance'
      : 'conservative';

  if (mode === 'conservative' && reasons.length === 0) {
    if (profile.goalType !== 'marathon' || !hasExplicitTargetTime) {
      reasons.push('kein explizites leistungsorientiertes Marathon-A-Ziel hinterlegt');
    } else if (avgKm < 18.0 || runsLast28Days < 6) {
      reasons.push(
        `Ausgangsbasis (${formatKmDeNum(avgKm)} km/Wo., ${runsLast28Days} Laeufe/28d) noch im Grundlagenaufbau`
      );
    } else if (runsPerWeek < 4) {
      reasons.push('weniger als 4 geplante Lauftage pro Woche');
    } else {
      reasons.push('aerobe Basis fuer leistungsorientierten Aufbau noch im Aufbau');
    }
  } else if (mode === 'performance') {
    reasons.push(
      `Solide Marathonbasis (${formatKmDeNum(avgKm)} km/Wo., ${runsPerWeek} Laeufe/Wo.), explizites A-Ziel und stabile mehrtaegige Erholung`
    );
  }

  return {
    mode,
    reasons,
    advisories,
    safetyOverrideActive,
    multiDayFatigueDetected,
    singleDayOutlierOnly,
    reentryCriteriaDe:
      'Rueckkehr in den leistungsorientierten Modus erfolgt automatisch bei der naechsten Bewertung, sobald keine Schmerzen/Krankheit mehr bestehen, der 7-Tage-Schlaf-/Stressschnitt unauffaellig ist und der mehrtaegige Recovery-Trend wieder stabil oder steigend verlaeuft.',
  };
}

export interface Week1HistoryEntryCapResult {
  applies: boolean;
  standardValidatorMaxKm: number | null;
  standardRebalancerCapKm: number | null;
  hasVerifiedRecent7dSupport: boolean;
  effectiveValidatorMaxKm: number | null;
  effectiveRebalancerCapKm: number | null;
}

/**
 * Phase 4.3.21: Zentrale, deterministische Berechnung der sicheren Woche-1-Einstiegsobergrenze
 * (Single Source of Truth fuer Blueprint, Woche-1-Rebalancer in gemini.ts und Validator).
 *
 * - Standardgrenze: Validator <= min(avg * 1,20 + 0,3, avg + 3,2), Rebalancer <= min(avg * 1,18, avg + 3,0).
 * - Option-2-Ausnahme ausschliesslich bei explizitem 19-Wochen-Transfer (`skippedInitialWeek === true`)
 *   UND real belegten letzten 7 Tagen (`avg >= 15`, `runKmLast7Days > 0`, `runKmLast7Days >= avg`):
 *   erlaubt bis min(runKmLast7Days, avg * 1,22) – niemals darueber.
 */
export function evaluateWeek1HistoryEntryCap(
  history: Pick<TrainingHistoryInput, 'avgWeeklyRunKm4Weeks' | 'runKmLast7Days' | 'runsLast28Days'>,
  skippedInitialWeek = false
): Week1HistoryEntryCapResult {
  const avg = Number(history.avgWeeklyRunKm4Weeks);
  const runs28 = Number(history.runsLast28Days);
  const applies = Number.isFinite(runs28) && runs28 >= 4 && Number.isFinite(avg) && avg >= 10;

  if (!applies) {
    return {
      applies: false,
      standardValidatorMaxKm: null,
      standardRebalancerCapKm: null,
      hasVerifiedRecent7dSupport: false,
      effectiveValidatorMaxKm: null,
      effectiveRebalancerCapKm: null,
    };
  }

  const standardValidatorMaxKm = round1(Math.min(avg * 1.20 + 0.3, avg + 3.2));
  const standardRebalancerCapKm = round1(Math.min(avg * 1.18, avg + 3.0));
  const last7 = Number(history.runKmLast7Days);
  const hasVerifiedRecent7dSupport =
    skippedInitialWeek === true &&
    avg >= 15 &&
    typeof history.runKmLast7Days === 'number' &&
    Number.isFinite(last7) &&
    last7 > 0 &&
    last7 >= avg;

  const option2CapKm = hasVerifiedRecent7dSupport ? Math.min(last7, avg * 1.22) : null;
  const effectiveValidatorMaxKm =
    option2CapKm !== null
      ? round1(Math.max(standardValidatorMaxKm, option2CapKm))
      : standardValidatorMaxKm;
  const effectiveRebalancerCapKm =
    option2CapKm !== null
      ? round1(Math.max(standardRebalancerCapKm, option2CapKm))
      : standardRebalancerCapKm;

  return {
    applies: true,
    standardValidatorMaxKm,
    standardRebalancerCapKm,
    hasVerifiedRecent7dSupport,
    effectiveValidatorMaxKm,
    effectiveRebalancerCapKm,
  };
}

export function buildPeriodizationBlueprint(
  input: BuildPeriodizationInput
): PeriodizationPlanBlueprint {
  const { todayVienna, planScope, profile, history, fitnessSignals } = input;

  // Phase 4.3.19: Ausdrueckliche Nutzerentscheidung, die urspruengliche Woche 1 eines
  // 20-Wochen-Referenzblocks zu ueberspringen (alte W02 -> neue W01, exakt 19 volle Wochen
  // bis zum Wettkampftag). Funktioniert identisch am 05.12., 06.12. UND 07.12.2026!
  if (
    input.skipInitialPartialWeek === true &&
    planScope === 'marathon_block' &&
    profile.goalTargetDate
  ) {
    const refWeeksCount =
      typeof input.requestedWeeks === 'number' && Number.isFinite(input.requestedWeeks)
        ? Math.max(12, Math.min(20, Math.round(input.requestedWeeks)))
        : 20;
    const shiftedStartDate = addDaysIso(profile.goalTargetDate, -((refWeeksCount - 1) * 7 - 1));
    if (diffDaysIso(shiftedStartDate, todayVienna) >= 0) {
      const refTodayVienna = addDaysIso(shiftedStartDate, -1);
      const refBp = buildPeriodizationBlueprint({
        ...input,
        todayVienna: refTodayVienna,
        requestedWeeks: refWeeksCount,
        requestedStartDate: null,
        skipInitialPartialWeek: false,
      });

      if (refBp.weeks.length >= 2) {
        const shiftedWeeksRaw = refBp.weeks.slice(1);
        const entryCap = evaluateWeek1HistoryEntryCap(history, true);
        const shiftedWeek1Km = shiftedWeeksRaw[0].targetWeeklyKm;

        // Phase 4.3.21: Wenn die uebernommene alte W02 die sichere Einstiegsgrenze ueberschreitet
        // (insbesondere wenn die letzten 7 Tage die Option-2-Ausnahme nicht belegen), darf kein
        // ueberhoehter Woche-1-Blueprint erzeugt werden (der sonst spaeter isoliert gekappt wuerde
        // und einen W01->W02-Umfangssprung ausloest). Stattdessen wird ein konsistenter, sicherer
        // 19-Wochen-Block ab demselben Startdatum bis zum Wettkampftag aufgebaut.
        if (
          entryCap.applies &&
          entryCap.effectiveRebalancerCapKm !== null &&
          shiftedWeek1Km > entryCap.effectiveRebalancerCapKm
        ) {
          const safeFallbackBp = buildPeriodizationBlueprint({
            ...input,
            requestedWeeks: refWeeksCount - 1,
            requestedStartDate: shiftedStartDate,
            skipInitialPartialWeek: false,
          });
          const fallbackWarning =
            `Konservativer 19-Wochen-Start ab ${formatIsoDeDate(shiftedStartDate)}: Die letzten 7 Tage (${formatKmDeNum(Math.max(0, Number(history.runKmLast7Days) || 0))} km) belegen die uebernommene Woche-2-Belastung (${formatKmDeNum(shiftedWeek1Km)} km) noch nicht vollstaendig (4-Wochen-Schnitt ${formatKmDeNum(history.avgWeeklyRunKm4Weeks)} km/Woche). Der Block startet daher konsistent bei ${formatKmDeNum(safeFallbackBp.startingWeeklyKm)} km/Woche ohne Umfangssprung.`;
          return {
            ...safeFallbackBp,
            warnings: [...safeFallbackBp.warnings, fallbackWarning],
          };
        }

        const newPeakWeekNum =
          shiftedWeeksRaw.findIndex((w) => w.weekType === 'peak') + 1;
        const shiftedWeeks: PlannedWeekBlueprint[] = shiftedWeeksRaw.map((w, idx) => {
          const newWeekNum = idx + 1;
          const updatedSummary =
            newPeakWeekNum > 0
              ? w.focusSummary.replace(/vs\.\s*W\d+\/Spitze/g, `vs. W${newPeakWeekNum}/Spitze`)
              : w.focusSummary;
          return {
            ...w,
            weekNumber: newWeekNum,
            focusSummary: updatedSummary,
          };
        });

        const firstStart = shiftedWeeks[0].startDate;
        let shiftedTransition: TransitionPeriodBlueprint | null = null;
        if (diffDaysIso(firstStart, todayVienna) > 0) {
          const transitionEnd = addDaysIso(firstStart, -1);
          const transitionDays = diffDaysIso(transitionEnd, todayVienna) + 1;
          shiftedTransition = {
            startDate: todayVienna,
            endDate: transitionEnd,
            dayCount: transitionDays,
            summaryDe: `Uebergangs- und Vorbereitungszeit (${formatIsoDeShort(todayVienna)}–${formatIsoDeDate(transitionEnd)}, ${transitionDays} ${transitionDays === 1 ? 'Tag' : 'Tage'}) vor Trainingsbeginn am ${getWeekdayDe(firstStart)}, ${formatIsoDeDate(firstStart)}.`,
          };
        }

        return {
          ...refBp,
          startDate: firstStart,
          endDate: shiftedWeeks[shiftedWeeks.length - 1].endDate,
          totalWeeks: shiftedWeeks.length,
          startingWeeklyKm: shiftedWeeks[0].targetWeeklyKm,
          transitionPeriod: shiftedTransition,
          skippedInitialWeek: true,
          weeks: shiftedWeeks,
        };
      }
    }
  }
  const warnings: string[] = [];
  const runsPerWeek = Math.max(1, Math.min(7, Math.round(profile.runsPerWeek)));

  // Zielpace AUSSCHLIESSLICH berechnen, wenn der Nutzer eine Zielzeit hinterlegt hat!
  const goalDistKm = GOAL_DISTANCE_KM[profile.goalType];
  const hasExplicitTargetTime =
    typeof profile.goalTargetTimeSec === 'number' &&
    Number.isFinite(profile.goalTargetTimeSec) &&
    profile.goalTargetTimeSec > 0;

  const targetRacePaceSecPerKm =
    hasExplicitTargetTime && goalDistKm !== null
      ? Math.round((profile.goalTargetTimeSec as number) / goalDistKm)
      : null;

  // Reale aerobe Leistungsfaehigkeit aus echten Strava- & Amazfit-Daten erkennen (niemals erfinden!)
  const hasStrongPace =
    typeof history.avgRunPaceSecPerKm === 'number' &&
    history.avgRunPaceSecPerKm > 0 &&
    history.avgRunPaceSecPerKm <= 345; // <= 5:45 min/km
  const hasStrongVo2Max =
    typeof fitnessSignals?.vo2Max === 'number' &&
    Number.isFinite(fitnessSignals.vo2Max) &&
    fitnessSignals.vo2Max >= 50;
  const hasStrongRhr =
    typeof fitnessSignals?.restingHrBpm === 'number' &&
    Number.isFinite(fitnessSignals.restingHrBpm) &&
    fitnessSignals.restingHrBpm > 30 &&
    fitnessSignals.restingHrBpm <= 52;
  const aerobicSignalCount =
    (hasStrongPace ? 1 : 0) + (hasStrongVo2Max ? 1 : 0) + (hasStrongRhr ? 1 : 0);
  const hasStrongAerobicBase = aerobicSignalCount >= 2;

  // Historienbasierte Ausgangsbasis (niemals ploetzlich ueberfordern, aber 4 echte Laeufe ermoeglichen)
  const realAvgKm = Math.max(0, Number(history.avgWeeklyRunKm4Weeks) || 0);
  const realLast7Km = Math.max(0, Number(history.runKmLast7Days) || 0);
  const hasSolidHistory = history.runsLast28Days >= 4 && realAvgKm >= 10;

  const minSensibleRunKmPerSession =
    profile.experienceLevel === 'beginner'
      ? 3.5
      : profile.goalType === 'marathon' && hasStrongAerobicBase
        ? 5.25
        : 4.5;
  const minWeekForRunDays = round1(runsPerWeek * minSensibleRunKmPerSession);

  let startingWeeklyKm: number;
  if (hasSolidHistory) {
    // Konservativer, verletzungspraeventiver Einstieg orientiert am realen 4-Wochen-Durchschnitt:
    // Auch bei starker aerober Basis (VO2max/Ruhepuls) und 4 geplanten Lauftagen begrenzen wir den
    // Woche-1-Sprung strikt auf max. +15 % UND max. +2,5 km (sonst max. +10 % / +2,0 km), damit
    // Sehnen und Bewegungsapparat nicht durch einen +25–35-%-Einstiegssprung ueberlastet werden.
    const recentAnchor =
      realLast7Km > 0
        ? Math.min(realAvgKm * 1.10, Math.max(realAvgKm * 0.92, realLast7Km * 1.05))
        : realAvgKm;
    const freqAdjustmentCap = hasStrongAerobicBase
      ? Math.min(realAvgKm * 1.15, realAvgKm + 2.5)
      : Math.min(realAvgKm * 1.10, realAvgKm + 2.0);
    const desiredStart = Math.max(recentAnchor, Math.min(minWeekForRunDays, freqAdjustmentCap));
    startingWeeklyKm = floor1(Math.max(10, desiredStart));
  } else {
    // Sehr geringe/keine Laufhistorie -> behutsamer Einstieg abhaengig von Lauftagen
    startingWeeklyKm = floor1(Math.max(10, Math.min(24, runsPerWeek * minSensibleRunKmPerSession)));
    warnings.push(
      'Geringe Laufhistorie in den letzten 4 Wochen: Startumfang wird behutsam angesetzt, um Ueberlastung zu vermeiden.'
    );
  }

  // Phase 4.3.17: Dynamische Moduswahl (performance vs. conservative) unter Beruecksichtigung
  // mehrtaegiger Recovery-Trends, Sicherheits-Overrides und realer Trainingshistorie.
  // Einzelne schlechte Messwerte oder fehlende HRV-Daten schalten den Block NICHT pauschal ab!
  const trainingModeDecision = selectMarathonTrainingMode({
    profile,
    history,
    fitnessSignals,
    recovery: input.recovery ?? null,
    recentMissedSessionRatio: input.recentMissedSessionRatio ?? null,
  });

  const hasComplaintInNotes =
    typeof fitnessSignals?.profileNotes === 'string' &&
    /(schmerz|verletz|beschwerd|knie|achilles|sehne|schienbein|ueberlast|überlast|schonen|entzuend|entzünd|zerrung)/i.test(
      fitnessSignals.profileNotes
    );
  const needsConservativeProgression =
    trainingModeDecision.safetyOverrideActive || trainingModeDecision.multiDayFatigueDetected;

  if (needsConservativeProgression) {
    warnings.push(
      `Konservativere Aufbauplanung aktiviert (${trainingModeDecision.reasons.join(', ')}): Umfangssteigerungen und Spitzenumfang werden bewusst vorsichtiger angesetzt.`
    );
  }
  for (const adv of trainingModeDecision.advisories) {
    warnings.push(adv);
  }

  // Ausgangs-Lauftage & gestufter 3->4-Frequenzaufbau (Phase 10.9, sportwissenschaftliches Audit):
  // Wenn ein Nutzer im Marathonblock (14–20 Wo.) 4 Laeufe/Woche wuenscht, seine reale Basis aber noch
  // bei < 23 km/Wo. oder < 3 Laeufen/Wo. (< 12 Laeufe/28d) liegt, startet der Block bewusst in W01–W04
  // mit 3 Laeufen/Woche und steigert ab W05 auf 4 Laeufe/Woche.
  // Vorteil: Vermeidet das kuenstliche 9-Wochen-Detraining des Long Runs (z. B. 13,1 -> 6,9 km),
  // ermoeglicht 2–3 echte Ruhetage fuer Sehnen/Gelenke und senkt den Wettkampf-Distanzsprung deutlich!
  const rawLongest =
    typeof history.longestRunKmLast8Weeks === 'number' && history.longestRunKmLast8Weeks > 0
      ? history.longestRunKmLast8Weeks
      : null;

  const useGradualFrequencyRamp =
    planScope === 'marathon_block' &&
    runsPerWeek >= 4 &&
    startingWeeklyKm < 23.0 &&
    (history.runsLast28Days < 12 || (rawLongest !== null && rawLongest >= 10.0));

  let startWeekRunDays = useGradualFrequencyRamp ? 3 : runsPerWeek;
  while (
    startWeekRunDays > 1 &&
    startingWeeklyKm < getMinRunDistanceKm('long_run', 'build') + getMinOtherRunsKm(startWeekRunDays, 'build') - 0.001
  ) {
    startWeekRunDays--;
  }
  if (useGradualFrequencyRamp) {
    warnings.push(
      `Gestufter Frequenzaufbau: Woche 1–4 starten bewusst mit 3 Laufeinheiten/Woche (statt 4), bevor ab Woche 5 auf ${runsPerWeek} Laufeinheiten gesteigert wird. So bleibt dein bisheriger Long-Run-Stand (${rawLongest ? `${formatKmDeNum(rawLongest)} km` : 'Ausgangsbasis'}) erhalten, ohne den Einstieg zu ueberlasten.`
    );
  } else if (startWeekRunDays < runsPerWeek) {
    warnings.push(
      `Woche 1 wird bei ${formatKmDeNum(startingWeeklyKm)} km Startumfang auf ${startWeekRunDays} statt ${runsPerWeek} Laeufe begrenzt, damit alle Einheiten die Mindestdistanzen einhalten ohne die Einstiegsobergrenze zu ueberschreiten.`
    );
  }

  // Ausgangs-Long-Run orientiert am echten 8-Wochen-Maximum:
  // - Bei 4+ Laeufen in Woche 1–4 max. 39 % des Wochenumfangs & Machbarkeitsgrenze.
  // - Bei 3 Laeufen im gestuften Einstieg (W01–W04) darf der Long Run bis ca. 50,5 % des Wochenumfangs
  //   (und hoechstens ~80 % des realen 8-Wochen-Maximums) betragen, sodass er z. B. bei 13,1 km Basis
  //   sanft bei ca. 9,8 km startet statt auf 6,9 km abzustuerzen!
  const baseLongRunCap = floor1(startingWeeklyKm * (startWeekRunDays <= 3 ? 0.506 : 0.39));
  const startFeasibleLrCap = getMaxFeasibleLongRunKm(startingWeeklyKm, startWeekRunDays, 'build');
  const effectiveBaseLrCap = Math.min(baseLongRunCap, startFeasibleLrCap);
  const historySafeStartLr = rawLongest !== null ? floor1(Math.max(6.5, rawLongest * 0.85)) : 9.0;
  const baseLongRunKm = rawLongest
    ? floor1(Math.max(6.5, Math.min(rawLongest, historySafeStartLr, effectiveBaseLrCap)))
    : floor1(Math.max(6.5, Math.min(9.0, effectiveBaseLrCap)));

  const maxPeakLongRunKm =
    profile.goalType === 'marathon'
      ? profile.experienceLevel === 'beginner'
        ? 28
        : profile.experienceLevel === 'intermediate'
          ? 32
          : 34
      : profile.goalType === 'half_marathon'
        ? 20
        : 16;

  // --- Fall A: Klassischer 1-Wochen-Plan ---
  if (planScope === 'weekly') {
    const startDate = todayVienna;
    const endDate = addDaysIso(todayVienna, 6);
    const weekTargetKm = startingWeeklyKm;
    const weekLongRunKm = round1(
      Math.min(maxPeakLongRunKm, Math.max(baseLongRunKm, weekTargetKm * 0.34))
    );

    const weeklyQuality = evaluateQualityWorkoutReadiness({
      phase: 'build',
      weekType: 'build',
      weekNumber: 1,
      totalWeeks: 1,
      targetWeeklyKm: weekTargetKm,
      targetRunDays: runsPerWeek,
      history,
      experienceLevel: profile.experienceLevel,
      hasElevatedLoadSignals: needsConservativeProgression,
      hasComplaint: hasComplaintInNotes,
    });
    return {
      planScope: 'weekly',
      startDate,
      endDate,
      totalWeeks: 1,
      startingWeeklyKm,
      peakWeeklyKm: weekTargetKm,
      targetRacePaceSecPerKm,
      hasExplicitTargetTime,
      raceDate: profile.goalTargetDate ?? null,
      eventName: input.eventName?.trim() || null,
      transitionPeriod: null,
      warnings,
      weeks: [
        {
          weekNumber: 1,
          startDate,
          endDate,
          dayCount: 7,
          phase: 'build',
          weekType: 'build',
          targetWeeklyKm: weekTargetKm,
          targetRunDays: runsPerWeek,
          targetLongRunKm: weekLongRunKm,
          allowQualityWorkouts: weeklyQuality.allowQualityWorkouts,
          focusSummary: weeklyQuality.allowQualityWorkouts
            ? 'Aktuelle 7-Tage-Trainingswoche abgestimmt auf deine echte Trainingshistorie.'
            : 'Aktuelle 7-Tage-Trainingswoche (rein aerob): Fokus auf lockere Grundlagenläufe im Gesprächstempo (RPE 3–4/10) ohne Tempo- oder Intervalleinheiten.',
        },
      ],
    };
  }

  // --- Fall B: Mehrwoechiger Marathon-Trainingsplan (typisch 12-20 Wochen) ---
  // WICHTIG (Phase 10.1): Ist ein Wettkampfdatum im Profil gesetzt, hat es IMMER Vorrang!
  // Alle Wochen werden streng rueckwaerts vom Wettkampftag (Europe/Vienna) geplant, sodass
  // der Wettkampftag immer das Enddatum der letzten Woche (Wettkampfwoche) ist und niemals
  // ausserhalb des Plans liegt.
  let totalWeeks: number;
  let alignedToTargetDate = false;
  let targetEndDate: string | null = null;
  let explicitBlockStartDate: string | null = null;
  let transitionPeriod: TransitionPeriodBlueprint | null = null;
  const cleanEventName = input.eventName?.trim() || null;

  const validRequestedWeeks =
    typeof input.requestedWeeks === 'number' && Number.isFinite(input.requestedWeeks)
      ? Math.max(8, Math.min(20, Math.round(input.requestedWeeks)))
      : null;

  const validRequestedStartDate =
    typeof input.requestedStartDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(input.requestedStartDate.trim()) &&
    diffDaysIso(input.requestedStartDate.trim(), todayVienna) >= 0
      ? input.requestedStartDate.trim()
      : null;

  if (profile.goalTargetDate) {
    const daysUntilGoal = diffDaysIso(profile.goalTargetDate, todayVienna);
    if (daysUntilGoal < 0) {
      warnings.push(
        `Das hinterlegte Wettkampfdatum (${formatIsoDeDate(profile.goalTargetDate)}) liegt in der Vergangenheit. Es wird stattdessen ein Aufbauplan ab heute erstellt.`
      );
      totalWeeks = validRequestedWeeks ?? 16;
      alignedToTargetDate = false;
      targetEndDate = null;
    } else if (daysUntilGoal < 13) {
      warnings.push(
        'Das hinterlegte Wettkampfdatum liegt weniger als 2 Wochen entfernt. Ein vollstaendiger Marathonblock ist in diesem Zeitraum nicht mehr moeglich; es wird eine kompakte Vorbereitung bis zum Wettkampftag erstellt.'
      );
      totalWeeks = Math.max(1, Math.ceil((daysUntilGoal + 1) / 7));
      alignedToTargetDate = true;
      targetEndDate = profile.goalTargetDate;
    } else {
      const daysInclusiveFromToday = daysUntilGoal + 1;
      const fullWeeksAvailable = Math.floor(daysInclusiveFromToday / 7);
      const rawWeeksFromToday = Math.ceil(daysInclusiveFromToday / 7);

      if (
        validRequestedStartDate &&
        diffDaysIso(profile.goalTargetDate, validRequestedStartDate) >= 6
      ) {
        // Expliziter Trainingsbeginn + festes Wettkampfdatum -> exakt rueckwaerts vom Wettkampftag bis Startdatum
        const spanDays = diffDaysIso(profile.goalTargetDate, validRequestedStartDate) + 1;
        const spanWeeks = Math.ceil(spanDays / 7);
        if (spanWeeks <= 24) {
          totalWeeks = spanWeeks;
          alignedToTargetDate = true;
          targetEndDate = profile.goalTargetDate;
          explicitBlockStartDate = validRequestedStartDate;
        } else {
          // Begrenzung auf 20 volle Wochen rueckwaerts vom Wettkampftag
          totalWeeks = 20;
          alignedToTargetDate = true;
          targetEndDate = profile.goalTargetDate;
          explicitBlockStartDate = addDaysIso(profile.goalTargetDate, -(20 * 7 - 1));
        }
      } else if (validRequestedWeeks !== null || rawWeeksFromToday > 20) {
        // Wunsch-Wochenanzahl (z. B. 20) ODER mehr als 20 Kalenderwochen bis zum Wettkampf:
        // Plane exakt N vollstaendige 7-Tage-Wochen rueckwaerts vom Wettkampftag!
        // Eventuelle Tage zwischen heute und Blockstart (z. B. 27.11.-29.11. vor Start Mo 30.11.)
        // werden sauber als Uebergangs-/Vorbereitungszeit ausgewiesen.
        const desiredWeeks = validRequestedWeeks ?? 20;
        if (fullWeeksAvailable >= desiredWeeks) {
          totalWeeks = desiredWeeks;
          alignedToTargetDate = true;
          targetEndDate = profile.goalTargetDate;
          explicitBlockStartDate = addDaysIso(profile.goalTargetDate, -(desiredWeeks * 7 - 1));
        } else {
          totalWeeks = rawWeeksFromToday;
          alignedToTargetDate = true;
          targetEndDate = profile.goalTargetDate;
          if (validRequestedWeeks !== null && rawWeeksFromToday < validRequestedWeeks) {
            warnings.push(
              `Bis zum Wettkampftag (${formatIsoDeDate(profile.goalTargetDate)}) verbleiben ${rawWeeksFromToday} Wochen (statt ${validRequestedWeeks}). Der Plan endet exakt am Wettkampftag.`
            );
          }
        }
      } else {
        if (rawWeeksFromToday < 8) {
          warnings.push(
            `Bis zum Zieldatum (${formatIsoDeDate(profile.goalTargetDate)}) verbleiben nur ${rawWeeksFromToday} Wochen. Der Aufbau wird verkuerzt und besonders verletzungspraeventiv geplant.`
          );
        }
        totalWeeks = rawWeeksFromToday;
        alignedToTargetDate = true;
        targetEndDate = profile.goalTargetDate;
      }
    }
  } else {
    totalWeeks = validRequestedWeeks ?? 16;
  }

  // Wochenzeitraeume erzeugen (streng chronologisch, lueckenlos, Zeitzonen-sicher in Europe/Vienna)
  const dateRanges: { startDate: string; endDate: string; dayCount: number }[] = [];
  if (alignedToTargetDate && targetEndDate) {
    const floorStartDate = explicitBlockStartDate ?? todayVienna;
    const reversed: { startDate: string; endDate: string; dayCount: number }[] = [];
    let cursorEnd = targetEndDate;
    for (let i = totalWeeks; i >= 1; i--) {
      const idealStart = addDaysIso(cursorEnd, -6);
      const actualStart =
        i === 1 || diffDaysIso(idealStart, floorStartDate) < 0 ? floorStartDate : idealStart;
      const dayCount = diffDaysIso(cursorEnd, actualStart) + 1;
      reversed.push({ startDate: actualStart, endDate: cursorEnd, dayCount });
      cursorEnd = addDaysIso(actualStart, -1);
      if (diffDaysIso(cursorEnd, floorStartDate) < 0) break;
    }
    reversed.reverse();
    dateRanges.push(...reversed);
    totalWeeks = dateRanges.length;

    // Uebergangszeit vor Blockstart berechnen (z. B. Fr 27.11. – So 29.11. vor Start Mo 30.11.)
    const firstWeekStart = dateRanges[0]?.startDate;
    if (firstWeekStart && diffDaysIso(firstWeekStart, todayVienna) > 0) {
      const transitionEnd = addDaysIso(firstWeekStart, -1);
      const transitionDays = diffDaysIso(transitionEnd, todayVienna) + 1;
      transitionPeriod = {
        startDate: todayVienna,
        endDate: transitionEnd,
        dayCount: transitionDays,
        summaryDe: `Uebergangs- und Vorbereitungszeit (${formatIsoDeShort(todayVienna)}–${formatIsoDeDate(transitionEnd)}, ${transitionDays} ${transitionDays === 1 ? 'Tag' : 'Tage'}) vor Trainingsbeginn am ${getWeekdayDe(firstWeekStart)}, ${formatIsoDeDate(firstWeekStart)}.`,
      };
    }
  } else {
    const startAnchor = validRequestedStartDate ?? todayVienna;
    for (let i = 0; i < totalWeeks; i++) {
      const s = addDaysIso(startAnchor, i * 7);
      const e = addDaysIso(s, 6);
      dateRanges.push({ startDate: s, endDate: e, dayCount: 7 });
    }
  }

  // Periodisierungs-Struktur bestimmen
  const recoveryCycle = profile.experienceLevel === 'beginner' ? 3 : 4; // 2:1 oder 3:1
  const taperWeeksCount = totalWeeks >= 10 ? 2 : totalWeeks >= 4 ? 1 : 0;
  const hasRaceWeek = totalWeeks >= 2;
  const hasPeakWeek = totalWeeks >= 6;

  const raceWeekNum = hasRaceWeek ? totalWeeks : -1;
  const firstTaperWeekNum = hasRaceWeek ? totalWeeks - taperWeeksCount : -1;
  const peakWeekNum = hasPeakWeek ? firstTaperWeekNum - 1 : -1;
  const preTaperWeeks = peakWeekNum > 0 ? peakWeekNum : totalWeeks;
  const basePhaseEndWeek = Math.max(1, Math.floor(preTaperWeeks * 0.35));
  const specificPhaseStartWeek = Math.max(basePhaseEndWeek + 2, peakWeekNum - 4);

  // Realistische, blocklaengen- und historienabhaengige Obergrenze fuer Spitzen-Trainingswoche
  // (bei 18–20 Wochen sanftere woechentliche Steigerung pro Belastungswoche, ohne kuenstliche Spruenge!)
  const maxKmPerRunCap =
    profile.goalType === 'marathon'
      ? profile.experienceLevel === 'beginner'
        ? 12.5
        : profile.experienceLevel === 'intermediate'
          ? 15.0
          : 17.5
      : 12.0;

  let blockMaxMultiplier: number;
  if (!hasSolidHistory && profile.experienceLevel === 'beginner') {
    blockMaxMultiplier = 2.0;
  } else if (profile.experienceLevel === 'beginner') {
    blockMaxMultiplier = totalWeeks >= 18 ? 2.45 : totalWeeks >= 14 ? 2.3 : 2.1;
  } else if (profile.experienceLevel === 'intermediate') {
    blockMaxMultiplier =
      totalWeeks >= 18
        ? hasStrongAerobicBase
          ? 2.65
          : 2.5
        : totalWeeks >= 14
          ? hasStrongAerobicBase
            ? 2.85
            : 2.55
          : 2.25;
  } else {
    blockMaxMultiplier = totalWeeks >= 14 ? 3.0 : 2.6;
  }

  if (needsConservativeProgression) {
    blockMaxMultiplier = Math.max(1.75, blockMaxMultiplier - 0.35);
  }

  const historyBoundCeilingKm = floor1(
    Math.min(
      startingWeeklyKm * blockMaxMultiplier,
      runsPerWeek * maxKmPerRunCap
    )
  );

  // Schonende Steigerung pro Belastungswoche (< 10 %; ab 40 km/Woche zusaetzlich max. +3,5 km/Woche;
  // bei Beschwerden/Ermuedung deutlich vorsichtiger: max. +6 % & +2,5 km/Woche).
  const weeklyBuildStepFactor = needsConservativeProgression
    ? 1.06
    : profile.experienceLevel === 'beginner'
      ? totalWeeks >= 18
        ? 1.065
        : 1.07
      : totalWeeks >= 18
        ? hasStrongAerobicBase && profile.goalType === 'marathon'
          ? 1.095
          : 1.075
        : hasStrongAerobicBase && profile.goalType === 'marathon' && totalWeeks >= 14
          ? 1.095
          : 1.08;
  const maxStepKmAbove40 = needsConservativeProgression ? 2.5 : 3.5;

  // Long-Run-Progression (Phase 10.9, orientiert an RUNSAFE / Frandsen et al. 2025 als weiche
  // Belastungs-Leitplanke ohne starre Zwangsdistanzen):
  // - Pro regulaerer Aufbauwoche moderat um ca. +9–10,5 % (max. +2,5 km; bei Ermuedung max. +1,3 km / +10 %).
  // - Zielbereich ab ~17 km Basis liegt organisch bei ~24–26 km (kein kuenstliches Erzwingen von 28+ km!).
  const longRunBuildStepKm = needsConservativeProgression
    ? 1.3
    : profile.experienceLevel === 'beginner'
      ? totalWeeks >= 18
        ? 1.5
        : 1.6
      : totalWeeks >= 18
        ? hasStrongAerobicBase && profile.goalType === 'marathon'
          ? 2.5
          : 1.9
        : hasStrongAerobicBase && profile.goalType === 'marathon'
          ? 2.2
          : 2.0;
  const isPerformanceMarathonGoal = trainingModeDecision.mode === 'performance';

  const longRunPctStepFactor = needsConservativeProgression
    ? 1.10
    : useGradualFrequencyRamp
      ? 1.105
      : isPerformanceMarathonGoal
        ? 1.145
        : 1.13;

  // Doppel-Referenz-Belastungssteuerung (Phase 10.6 & 10.9b – mathematisch exakt mit floor1):
  // 1) Regulaere Aufbauwoche: strikt < +10 % (ab 40 km <= +3,5 km), Long Run <= +10,5 % (bzw. +13 %) & <= +2,5 km.
  // 2) Regenerationswoche: echter Deload (-15,1 % Umfang & Long Run, 0 Tempo/Intervalle). W04 bei gestuftem
  //    3->4-Einstieg mit 3 Laeufen, ab W08 bei 4 Laeufen mit 4 kuerzeren, sehr lockeren Laeufen (keine Einzellauf-Spitzen!).
  // 3) Wiedereinstieg nach Regenerationswoche (bewusst entschaerft von +24 % auf <= +22,0 % bzw. <= +19,5 % nach HM-Test):
  //    - Rechnerischer Hintergrund: Bei -15,1 % Deload entspricht bereits die reine Rueckkehr (+0 %) +17,8 % vs. Vorwoche.
  //    - Gegenueber Regenerationswoche: max. +22,0 % & +7,0 km (nach HM-Test W15->W16: max. +19,5 % & +6,5 km; Ermuedung: +15 % / +4,5 km);
  //      Long Run max. +23,5 % & +4,0 km (nach HM-Test: max. +20,0 % & +3,6 km; Ermuedung: +16 % / +2,5 km).
  //    - Gegenueber letzter regulaerer Belastungswoche: max. +3,5 % & +1,5 km (nach HM-Test W15->W16: max. +1,5 % & +0,6 km;
  //      Long Run max. +5,0 % & +1,3 km; nach HM-Test max. +2,5 % & +0,6 km; Ermuedung: +0,0 km).
  const recoveryWeeklyFactor = 0.849;
  const recoveryLongRunFactor = 0.849;

  const maxPostRecoveryFactor = needsConservativeProgression ? 1.15 : 1.22;
  const maxPostRecoveryAbsKm = needsConservativeProgression ? 4.5 : 7.0;
  const maxPostRecoveryLrFactor = needsConservativeProgression ? 1.16 : 1.235;
  const maxPostRecoveryLrAbsKm = needsConservativeProgression ? 2.5 : 4.0;

  const reentryPrevBuildFactor = needsConservativeProgression ? 1.0 : 1.035;
  const reentryPrevBuildMaxStepKm = needsConservativeProgression ? 0.0 : 1.5;
  const reentryPrevBuildLrPct = needsConservativeProgression ? 1.0 : 1.05;
  const reentryPrevBuildLrStepKm = needsConservativeProgression ? 0.0 : 1.3;

  const postHmRecoveryFactor = needsConservativeProgression ? 1.15 : 1.20;
  const postHmRecoveryAbsKm = needsConservativeProgression ? 4.5 : 6.0;
  const postHmPrevBuildFactor = needsConservativeProgression ? 1.0 : 0.92;
  const postHmPrevBuildMaxStepKm = needsConservativeProgression ? 0.0 : 0.0;
  const postHmRecoveryLrFactor = needsConservativeProgression ? 1.16 : 1.235;
  const postHmRecoveryLrAbsKm = needsConservativeProgression ? 2.5 : 3.4;
  const postHmPrevBuildLrPct = needsConservativeProgression ? 1.0 : 0.85;
  const postHmPrevBuildLrStepKm = needsConservativeProgression ? 0.0 : 0.0;

  // Regenerationswochen im 3:1- bzw. 2:1-Rhythmus planen; falls eine direkt vor der Spitzenwoche
  // (peakWeekNum - 1) landen wuerde (z. B. W16 vor Peak W17), um 1 Woche vorziehen (W15),
  // damit W16->W17 ein kontrollierter Abschluss-Peak ohne kuenstlichen Sprung wird!
  // Phase 4.3.23: Im 19-Wochen-Marathonblock (Peak W16) liegen die Regenerationswochen bei
  // W04, W08, W11 (direkt nach 10-km-Test W10) und W14 (flexible Regeneration vor W15 MP & W16 Peak),
  // damit keine 4 Belastungswochen am Stueck entstehen.
  const recoveryWeekNumbers = new Set<number>();
  if (
    profile.goalType === 'marathon' &&
    totalWeeks === 19 &&
    peakWeekNum === 16 &&
    recoveryCycle === 4
  ) {
    recoveryWeekNumbers.add(4);
    recoveryWeekNumbers.add(8);
    recoveryWeekNumbers.add(11);
    recoveryWeekNumbers.add(14);
  } else {
    for (let wn = recoveryCycle; wn < (peakWeekNum > 0 ? peakWeekNum : totalWeeks); wn += recoveryCycle) {
      if (peakWeekNum > 0 && wn === peakWeekNum - 1 && wn - 1 > 1 && !recoveryWeekNumbers.has(wn - 1)) {
        recoveryWeekNumbers.add(wn - 1);
      } else if (wn !== peakWeekNum && wn !== raceWeekNum && (firstTaperWeekNum < 0 || wn < firstTaperWeekNum)) {
        recoveryWeekNumbers.add(wn);
      }
    }
  }

  // Geplante Leistungsdiagnostik-Checkpoints im Marathonblock (>= 16 Wochen, ohne akute Ermuedung/Beschwerden):
  // - W10: kontrollierter 10-km-Test (ersetzt Qualitaetseinheit, 3 Laeufe fuer volle Erholung rund um den Test)
  // - W14: kontrollierter Halbmarathon-Test (21,1 km, ersetzt Long Run & Tempo, nur wenn W15 echte Regeneration ist!)
  const test10kWeekNum =
    profile.goalType === 'marathon' && totalWeeks >= 16 && !needsConservativeProgression ? 10 : -1;
  const testHmWeekNum =
    profile.goalType === 'marathon' &&
    totalWeeks >= 18 &&
    !needsConservativeProgression &&
    peakWeekNum >= 16 &&
    recoveryWeekNumbers.has(15)
      ? 14
      : -1;

  let keptRunsInRecoveryForLoadSafety = false;

  const advanceBuildWeeklyKm = (
    prevBuildKm: number,
    prevCalendarWeek: PlannedWeekBlueprint | null,
    isPeakWeek: boolean,
    afterHmTestRecovery = false
  ): number => {
    if (prevCalendarWeek && prevCalendarWeek.weekType === 'recovery') {
      const calFactor = afterHmTestRecovery ? postHmRecoveryFactor : maxPostRecoveryFactor;
      const calAbs = afterHmTestRecovery ? postHmRecoveryAbsKm : maxPostRecoveryAbsKm;
      const prevFactor = afterHmTestRecovery ? postHmPrevBuildFactor : reentryPrevBuildFactor;
      const prevAbsCap = afterHmTestRecovery ? postHmPrevBuildMaxStepKm : reentryPrevBuildMaxStepKm;
      const limitFromCalendar = Math.min(
        prevCalendarWeek.targetWeeklyKm * calFactor,
        prevCalendarWeek.targetWeeklyKm + calAbs
      );
      const maxPrevBuildStep =
        prevBuildKm >= 40
          ? Math.min(prevAbsCap, maxStepKmAbove40 * 0.55)
          : prevAbsCap;
      const limitFromPrevBuild = needsConservativeProgression
        ? isPeakWeek
          ? prevBuildKm + 0.5
          : prevBuildKm
        : Math.min(prevBuildKm * prevFactor, prevBuildKm + maxPrevBuildStep);
      return floor1(Math.min(historyBoundCeilingKm, limitFromCalendar, limitFromPrevBuild));
    }

    // Phase 4.3.8: Ist die Vorwoche eine verkuerzte Startwoche (dayCount < 7),
    // darf ihr tagesanteiliger Umfang nicht die 7-Tage-Ausgangsbasis fuer Folgewochen abwuergen.
    const hasFullPrevCalendarWeek = Boolean(prevCalendarWeek && prevCalendarWeek.dayCount === 7);
    const byPercent = prevBuildKm * weeklyBuildStepFactor;
    const byAbsoluteCap = prevBuildKm >= 40 ? prevBuildKm + maxStepKmAbove40 : Infinity;
    const prevCalKm = hasFullPrevCalendarWeek ? prevCalendarWeek!.targetWeeklyKm : prevBuildKm;
    const byCalendarPercent = prevCalKm * weeklyBuildStepFactor;
    const byCalendarAbs = prevCalKm >= 40 ? prevCalKm + maxStepKmAbove40 : Infinity;
    return floor1(
      Math.min(historyBoundCeilingKm, byPercent, byAbsoluteCap, byCalendarPercent, byCalendarAbs)
    );
  };

  const advanceBuildLongRunKm = (
    prevBuildLrKm: number,
    prevCalendarWeek: PlannedWeekBlueprint | null,
    targetWeekKm: number,
    targetWeekRunDays: number,
    longRunShareCap: number,
    isPeakWeek: boolean,
    afterHmTestRecovery = false,
    allowQuality = true
  ): number => {
    const shareLimit = Math.max(6.5, floor1(targetWeekKm * longRunShareCap));
    const feasibleLimit = Math.max(
      6.5,
      getMaxFeasibleLongRunKm(
        targetWeekKm,
        targetWeekRunDays,
        isPeakWeek ? 'peak' : 'build',
        allowQuality
      )
    );

    if (prevCalendarWeek && prevCalendarWeek.weekType === 'recovery') {
      const calLrFactor = afterHmTestRecovery ? postHmRecoveryLrFactor : maxPostRecoveryLrFactor;
      const calLrAbs = afterHmTestRecovery ? postHmRecoveryLrAbsKm : maxPostRecoveryLrAbsKm;
      const prevLrPct = afterHmTestRecovery ? postHmPrevBuildLrPct : reentryPrevBuildLrPct;
      const prevLrStep = afterHmTestRecovery ? postHmPrevBuildLrStepKm : reentryPrevBuildLrStepKm;
      const limitFromCalendar = Math.min(
        prevCalendarWeek.targetLongRunKm * calLrFactor,
        prevCalendarWeek.targetLongRunKm + calLrAbs
      );
      const limitFromPrevBuild = needsConservativeProgression
        ? isPeakWeek
          ? prevBuildLrKm + 0.5
          : prevBuildLrKm
        : Math.min(
            prevBuildLrKm * prevLrPct,
            prevBuildLrKm + (isPeakWeek ? Math.max(prevLrStep, 1.2) : prevLrStep)
          );
      return floor1(
        Math.min(maxPeakLongRunKm, shareLimit, feasibleLimit, limitFromCalendar, limitFromPrevBuild)
      );
    }

    const hasFullPrevCalendarWeek = Boolean(prevCalendarWeek && prevCalendarWeek.dayCount === 7);
    const byPrevBuild = Math.min(prevBuildLrKm + longRunBuildStepKm, prevBuildLrKm * longRunPctStepFactor);
    const byCalendar = hasFullPrevCalendarWeek
      ? Math.min(
          prevCalendarWeek!.targetLongRunKm + longRunBuildStepKm,
          prevCalendarWeek!.targetLongRunKm * longRunPctStepFactor
        )
      : byPrevBuild;
    return floor1(Math.min(maxPeakLongRunKm, shareLimit, feasibleLimit, byPrevBuild, byCalendar));
  };

  let currentBuildKm = startingWeeklyKm;
  let currentBuildLongRunKm = baseLongRunKm;
  let peakWeeklyKm = startingWeeklyKm;
  let maxTrainingLongRunKm = baseLongRunKm;
  let hasCompletedHmTest = false;
  let taperBaseKm: number | null = null;
  let taperBaseLr: number | null = null;

  const weeks: PlannedWeekBlueprint[] = [];

  for (let idx = 0; idx < totalWeeks; idx++) {
    const weekNumber = idx + 1;
    const range = dateRanges[idx];
    const dayScale = range.dayCount / 7;
    const prevCalendarWeek = idx > 0 ? weeks[idx - 1] : null;

    let phase: WeekPhase;
    let weekType: WeekType;
    let targetWeeklyKm: number;
    let targetLongRunKm: number;
    let targetRunDays = Math.min(runsPerWeek, Math.max(1, Math.round(runsPerWeek * dayScale)));
    if (useGradualFrequencyRamp && weekNumber <= 4) {
      targetRunDays = Math.min(targetRunDays, 3);
    }
    let focusSummary: string;
    let raceDistanceKm: number | undefined;
    let preRaceTrainingKm: number | undefined;
    let diagnosticTest: '10k_test' | 'half_marathon_test' | undefined;

    if (weekNumber === raceWeekNum) {
      phase = 'race';
      weekType = 'race';
      // Wettkampfwoche: lockere Vorbereitungslaeufe bewusst auf ca. 10–12 km begrenzen
      const shakeoutKm = floor1(Math.max(10.0, Math.min(12.0, peakWeeklyKm * 0.25)) * dayScale);
      const goalRaceKm =
        profile.goalType === 'marathon'
          ? MARATHON_EXACT_DISTANCE_KM
          : profile.goalType === 'half_marathon'
            ? 21.0975
            : profile.goalType === '10k'
              ? 10.0
              : profile.goalType === '5k'
                ? 5.0
                : 0;

      if (goalRaceKm > 0) {
        raceDistanceKm = goalRaceKm;
        preRaceTrainingKm = shakeoutKm;
        targetWeeklyKm = round1(shakeoutKm + goalRaceKm);
        targetLongRunKm = round1(goalRaceKm);
        // Vorbereitung + Wettkampftag klar als reale Lauftage ausweisen (mind. 3 = 2 Vorb. + 1 Wettkampf)
        targetRunDays = Math.max(2, Math.min(runsPerWeek, Math.max(3, runsPerWeek - 1)));
        const preRaceRunCount = Math.max(1, targetRunDays - 1);
        const raceDistText =
          profile.goalType === 'marathon'
            ? '42,195 km'
            : profile.goalType === 'half_marathon'
              ? '21,0975 km'
              : `${formatKmDeNum(goalRaceKm)} km`;
        const raceName =
          cleanEventName ??
          (profile.goalType === 'marathon'
            ? 'Marathon-Wettkampf'
            : profile.goalType === 'half_marathon'
              ? 'Halbmarathon-Wettkampf'
              : `${raceDistText}-Wettkampf`);
        const raceDayLabel = targetEndDate
          ? ` am ${getWeekdayDe(targetEndDate)}, ${formatIsoDeDate(targetEndDate)}`
          : '';
        focusSummary =
          `Wettkampfwoche (${formatIsoDeShort(range.startDate)}–${formatIsoDeDate(range.endDate)}): Trainingsumfang ca. ${formatKmDeNum(shakeoutKm)} km (${preRaceRunCount} lockere Vorbereitungs-/Shakeout-Laeufe) + eigenstaendiger Wettkampf ${raceDistText} ${raceName}${raceDayLabel} (Gesamtumfang ca. ${formatKmDeNum(targetWeeklyKm)} km). Fokus auf Frische, Schlaf und volle Energiespeicher.`;
      } else {
        targetWeeklyKm = shakeoutKm;
        targetLongRunKm = floor1(Math.min(10, peakWeeklyKm * 0.2));
        targetRunDays = Math.max(2, Math.min(targetRunDays, Math.max(2, runsPerWeek - 1)));
        focusSummary =
          `Abschlusswoche (bewusst auf ${targetRunDays} Laeufe reduziert): Lockere Aktivierungslaeufe und maximale Erholung.`;
      }
    } else if (firstTaperWeekNum > 0 && weekNumber >= firstTaperWeekNum) {
      const taperOffset = weekNumber - firstTaperWeekNum; // 0 = erste Taper-Woche, 1 = zweite
      phase = 'taper';
      weekType = 'taper';
      if (taperOffset === 0) {
        // W18 (Taper 1) orientiert sich am tatsaechlich erreichten W17-Umfang (nicht an einem hoeheren frueheren Peak wie W14!)
        taperBaseKm = prevCalendarWeek
          ? Math.min(peakWeeklyKm, prevCalendarWeek.targetWeeklyKm)
          : peakWeeklyKm;
        taperBaseLr = prevCalendarWeek
          ? Math.min(maxTrainingLongRunKm, prevCalendarWeek.targetLongRunKm)
          : maxTrainingLongRunKm;
        targetWeeklyKm = floor1(taperBaseKm * 0.74 * dayScale);
        while (
          targetRunDays > 1 &&
          range.dayCount === 7 &&
          targetWeeklyKm < getMinRunDistanceKm('long_run', 'taper') + getMinOtherRunsKm(targetRunDays, 'taper') - 0.001
        ) {
          targetRunDays--;
        }
        const taper1FeasibleLr = getMaxFeasibleLongRunKm(targetWeeklyKm, targetRunDays, 'taper');
        if (targetRunDays <= 1) {
          targetLongRunKm = floor1(Math.max(0.5, targetWeeklyKm));
        } else {
          targetLongRunKm = floor1(
            Math.min(
              targetWeeklyKm,
              Math.max(
                6.5,
                Math.min(taperBaseLr * 0.71 * dayScale, targetWeeklyKm * 0.48, taper1FeasibleLr)
              )
            )
          );
        }
        focusSummary =
          'Tapering (Phase 1, ca. −26 % Umfang ggü. Vorwoche): Umfang deutlich reduzieren, wenige kurze spritzige Reize halten, Beine erholen lassen.';
      } else {
        // Taper Phase 2 (W19): bewusst reduzieren UND Einzellauf-Distanz gegenueber Taper 1
        // weiter senken (kein versteckter Einzellauf-Anstieg in W19!).
        // Phase 4.3.8: W19 darf niemals mehr Umfang oder mehr Lauftage als W18 haben;
        // Mindestdistanzen duerfen die Entlastung nicht sprengen (Reduktion bis auf 1 Lauf moeglich).
        const refTaperBaseKm = taperBaseKm ?? peakWeeklyKm;
        const refTaperBaseLr = taperBaseLr ?? maxTrainingLongRunKm;
        if (runsPerWeek >= 4) {
          targetRunDays = Math.max(3, runsPerWeek - 1);
        }
        if (prevCalendarWeek) {
          targetRunDays = Math.min(targetRunDays, prevCalendarWeek.targetRunDays);
        }
        const maxT2KmVsPrev = prevCalendarWeek
          ? floor1(Math.min(prevCalendarWeek.targetWeeklyKm * 0.85, prevCalendarWeek.targetWeeklyKm - 0.1))
          : Infinity;
        const prevOtherRuns = prevCalendarWeek ? Math.max(1, prevCalendarWeek.targetRunDays - 1) : 3;
        const prevOtherAvg = prevCalendarWeek
          ? Math.max(0, (prevCalendarWeek.targetWeeklyKm - prevCalendarWeek.targetLongRunKm) / prevOtherRuns)
          : 5.5;
        const uncappedT2Lr = floor1(
          Math.min(
            refTaperBaseLr * 0.50 * dayScale,
            prevCalendarWeek ? prevCalendarWeek.targetLongRunKm * 0.70 : refTaperBaseLr * 0.50
          )
        );
        const rawTaper2Lr = targetRunDays <= 1 ? uncappedT2Lr : floor1(Math.max(6.5, uncappedT2Lr));
        const maxOtherTotal =
          targetRunDays <= 1
            ? 0
            : floor1(
                Math.max(
                  getMinOtherRunsKm(targetRunDays, 'taper'),
                  Math.max(1, targetRunDays - 1) * prevOtherAvg * 0.90
                )
              );
        let minFeasibleT2 =
          targetRunDays <= 1
            ? 0
            : getMinRunDistanceKm('long_run', 'taper') + getMinOtherRunsKm(targetRunDays, 'taper');
        const desiredT2Km =
          targetRunDays <= 1
            ? floor1(Math.min(refTaperBaseKm * 0.50 * dayScale, maxT2KmVsPrev))
            : floor1(Math.min(refTaperBaseKm * 0.50 * dayScale, rawTaper2Lr + maxOtherTotal, maxT2KmVsPrev));

        if (targetRunDays <= 1) {
          const safeSingleT2 = floor1(Math.max(0.5, desiredT2Km));
          targetWeeklyKm =
            prevCalendarWeek && safeSingleT2 >= prevCalendarWeek.targetWeeklyKm
              ? floor1(Math.max(0.1, prevCalendarWeek.targetWeeklyKm - 0.1))
              : safeSingleT2;
        } else if (range.dayCount === 7 && desiredT2Km < minFeasibleT2 - 0.001) {
          if (prevCalendarWeek && minFeasibleT2 < prevCalendarWeek.targetWeeklyKm * 0.85) {
            targetWeeklyKm = round1(minFeasibleT2);
          } else {
            while (
              targetRunDays > 1 &&
              minFeasibleT2 >= (prevCalendarWeek ? prevCalendarWeek.targetWeeklyKm * 0.85 : Infinity) - 0.001
            ) {
              targetRunDays -= 1;
              minFeasibleT2 =
                targetRunDays <= 1
                  ? 0
                  : getMinRunDistanceKm('long_run', 'taper') + getMinOtherRunsKm(targetRunDays, 'taper');
            }
            if (targetRunDays <= 1) {
              const singleT2Target = floor1(
                Math.max(0.5, Math.min(refTaperBaseKm * 0.50 * dayScale, maxT2KmVsPrev))
              );
              targetWeeklyKm =
                prevCalendarWeek && singleT2Target >= prevCalendarWeek.targetWeeklyKm
                  ? floor1(Math.max(0.1, prevCalendarWeek.targetWeeklyKm - 0.1))
                  : singleT2Target;
            } else {
              targetWeeklyKm = floor1(Math.min(maxT2KmVsPrev, Math.max(round1(minFeasibleT2), desiredT2Km)));
            }
          }
        } else {
          targetWeeklyKm = desiredT2Km;
        }

        const taper2FeasibleLr = getMaxFeasibleLongRunKm(targetWeeklyKm, targetRunDays, 'taper');
        if (targetRunDays <= 1) {
          targetLongRunKm = floor1(Math.max(0.1, targetWeeklyKm));
        } else {
          targetLongRunKm = floor1(
            Math.min(
              targetWeeklyKm,
              Math.max(6.5, Math.min(rawTaper2Lr, taper2FeasibleLr, targetWeeklyKm * 0.50))
            )
          );
        }
        const dropPctVsRef = Math.round((1 - targetWeeklyKm / Math.max(1, refTaperBaseKm)) * 100);
        focusSummary =
          `Tapering (Phase 2, bewusst auf ${targetRunDays} kuerzere Laeufe und −${dropPctVsRef} % Umfang vs. W17/Spitze reduziert): Energiespeicher fuellen, Einzellauf-Belastung weiter senken und Ermuedung vollstaendig abbauen.`;
      }
    } else if (weekNumber === peakWeekNum) {
      currentBuildKm = advanceBuildWeeklyKm(currentBuildKm, prevCalendarWeek, true);
      while (
        targetRunDays > 1 &&
        range.dayCount === 7 &&
        currentBuildKm < getMinRunDistanceKm('long_run', 'peak') + getMinOtherRunsKm(targetRunDays, 'peak') - 0.001
      ) {
        targetRunDays--;
      }
      const peakLongRunShare = hasCompletedHmTest
        ? 0.50
        : profile.goalType === 'marathon' && targetRunDays <= 4
          ? 0.535
          : 0.46;
      currentBuildLongRunKm = advanceBuildLongRunKm(
        currentBuildLongRunKm,
        prevCalendarWeek,
        currentBuildKm,
        targetRunDays,
        peakLongRunShare,
        true
      );
      peakWeeklyKm = Math.max(peakWeeklyKm, currentBuildKm);
      maxTrainingLongRunKm = Math.max(maxTrainingLongRunKm, currentBuildLongRunKm);

      phase = 'peak';
      weekType = 'peak';
      targetWeeklyKm = floor1(currentBuildKm * dayScale);
      targetLongRunKm = floor1(currentBuildLongRunKm * dayScale);
      focusSummary =
        'Spitzenwoche (Orientierungswert, kein Pflichtziel): Kontrollierter Hoehepunkt vor dem Tapering – waechst sanft aus der vorherigen Aufbauwoche; bei sehr guter realer Vertraeglichkeit adaptiv erweiterbar, bei Ermuedung automatisch reduziert.';
    } else {
      const isRecoveryWeek = recoveryWeekNumbers.has(weekNumber);

      if (isRecoveryWeek) {
        phase = 'recovery';
        weekType = 'recovery';
        // Konfliktpruefung fuer Regenerationswochen:
        // Bei 4 Lauftagen und -15,5 % Umfang wuerde eine Reduktion auf 3 Laeufe die 2 uebrigen Laeufe
        // um +26–33 % verlaengern (versteckte Einzellauf-Spitze) ODER einen -27-%-Einbruch mit >+33 %
        // Wiedereinstiegssprung erzwingen. Daher behalten wir die bisherige Lauffrequenz (3 in W04 bei
        // gestuftem Einstieg, 4 ab W08) mit spuerbar kuerzeren, sehr lockeren Laeufen bei.
        const prevBuildKmForRec = prevCalendarWeek ? prevCalendarWeek.targetWeeklyKm : currentBuildKm;
        const prevBuildLrForRec = prevCalendarWeek
          ? prevCalendarWeek.targetLongRunKm
          : currentBuildLongRunKm;
        const prevRunDaysForRec = prevCalendarWeek ? prevCalendarWeek.targetRunDays : targetRunDays;
        const prevOtherRuns = Math.max(1, prevRunDaysForRec - 1);
        const prevOtherAvg = Math.max(0, (prevBuildKmForRec - prevBuildLrForRec) / prevOtherRuns);
        const effectiveRecWeeklyFactor = Math.min(recoveryWeeklyFactor, 0.85);
        const effectiveRecLrFactor = Math.min(recoveryLongRunFactor, 0.85);
        const maxAllowedRecKm = floor1(prevBuildKmForRec * effectiveRecWeeklyFactor * dayScale);
        const maxAllowedRecLrKm = floor1(prevBuildLrForRec * effectiveRecLrFactor * dayScale);
        const candKmKeepFreq = maxAllowedRecKm;
        const minOtherKeepFreq = getMinOtherRunsKm(targetRunDays, 'recovery');
        const candLrKeepFreq = floor1(
          Math.max(
            6.5,
            Math.min(
              maxAllowedRecLrKm,
              candKmKeepFreq - minOtherKeepFreq
            )
          )
        );
        const candOtherAvgKeepFreq =
          targetRunDays > 1 ? (candKmKeepFreq - candLrKeepFreq) / (targetRunDays - 1) : 0;
        const canKeepAllRunDaysCleanly =
          range.dayCount === 7 &&
          targetRunDays >= 3 &&
          candKmKeepFreq - candLrKeepFreq >= minOtherKeepFreq - 0.001 &&
          candLrKeepFreq <= prevBuildLrForRec * 0.855 &&
          candOtherAvgKeepFreq <= prevOtherAvg + 0.01;

        const isPostHmRecovery = Boolean(
          prevCalendarWeek && prevCalendarWeek.diagnosticTest === 'half_marathon_test'
        );
        if (isPostHmRecovery) {
          // Variante A – 7 Tage nach 21,1-km-HM-Test:
          // Montag = vollstaendiger Ruhetag, Dienstag = kein belastendes Krafttraining (max. leichte Mobilitaet),
          // 3 Laufeinheiten (Mi 6,0 km, Fr 6,0 km, So 12,0 km) mit strikt <= 50,0 % Long-Run-Anteil!
          hasCompletedHmTest = true;
          targetRunDays = Math.min(3, runsPerWeek);
          const otherCount = Math.max(1, targetRunDays - 1);
          const rawOtherSum = floor1(
            Math.max(
              getMinOtherRunsKm(targetRunDays, 'recovery'),
              Math.min(otherCount * prevOtherAvg * 0.98, 12.0)
            )
          );
          targetLongRunKm = floor1(Math.max(6.5, Math.min(12.0, candLrKeepFreq, rawOtherSum)));
          const postHmOtherSum = floor1(Math.max(rawOtherSum, targetLongRunKm));
          targetWeeklyKm = round1(targetLongRunKm + postHmOtherSum);
          focusSummary = `Regenerationswoche nach Halbmarathon-Test (Mo vollstaendiger Ruhetag, Di kein belastendes Krafttraining, 3 lockere Laeufe Mi/Fr/So, keine Tempo-/Intervalleinheiten): Mi/Fr je ca. ${formatKmDeNum(round1(postHmOtherSum / otherCount))} km flexibel verkuerzbar oder als Ruhetag · So ${formatKmDeNum(targetLongRunKm)} km (max. 50 % Anteil) nur bei guter Erholung (moderate Ermuedung: 8–10 km oder Ruhetag · starke Ermuedung: Ruhetag · Schmerzen/Beschwerden: vollstaendig auslassen).`;
        } else if (canKeepAllRunDaysCleanly) {
          // Phase 4.3.16: In der letzten Regenerationswoche vor der Spitzenphase (z. B. W15 nach W14)
          // wird der Long Run im konservativen Modus / ohne leistungsorientiertes A-Ziel auf max. 16,0 km
          // begrenzt. Im leistungsorientierten 3:50-h-Modus bei guter Basis & Erholung bleibt der
          // regulaere −15-%-Deload erhalten, damit W16/W17 lange Laeufe von 25–28 km erreichen koennen
          // (mit ausdruecklichem Hinweis, bei Ermuedung flexibel auf 15–16 km zu verkuerzen).
          const isPrePeakRecoveryWeek =
            profile.goalType === 'marathon' &&
            peakWeekNum > 0 &&
            weekNumber === peakWeekNum - 2 &&
            candLrKeepFreq > 16.0;
          if (isPrePeakRecoveryWeek && !isPerformanceMarathonGoal) {
            const cappedW15Lr = needsConservativeProgression ? 15.5 : 16.0;
            const otherCountW15 = Math.max(1, targetRunDays - 1);
            const otherSumW15 = floor1(
              Math.max(
                getMinOtherRunsKm(targetRunDays, 'recovery'),
                Math.min(otherCountW15 * prevOtherAvg * 0.92, maxAllowedRecKm - cappedW15Lr)
              )
            );
            targetLongRunKm = cappedW15Lr;
            targetWeeklyKm = floor1(Math.min(maxAllowedRecKm, cappedW15Lr + otherSumW15));
            if (targetRunDays >= 4) {
              keptRunsInRecoveryForLoadSafety = true;
            }
            focusSummary = `Regenerationswoche vor der Spitzenphase (bewusst ${targetRunDays} lockere Laeufe, Long Run auf ${formatKmDeNum(cappedW15Lr)} km begrenzt, keine Tempoeinheit): Priorisiert echte Erholung nach der Aufbauphase; bei schlechter Recovery oder Beschwerden weiter reduzieren (z. B. 12–14 km oder Ruhetag).`;
          } else if (isPrePeakRecoveryWeek && isPerformanceMarathonGoal) {
            targetWeeklyKm = candKmKeepFreq;
            targetLongRunKm = candLrKeepFreq;
            if (targetRunDays >= 4) {
              keptRunsInRecoveryForLoadSafety = true;
            }
            focusSummary = `Regenerationswoche vor der Spitzenphase (−15 % Umfang, ${targetRunDays} rein lockere Laeufe ohne Tempoeinheit, Long Run max. ${formatKmDeNum(candLrKeepFreq)} km als Obergrenze): Priorisiert die Regenerationswirkung der gesamten Woche vor W16/W17 ohne starre 16-km-Bremse; bei Ermuedung flexibel auf 16–18 km verkuerzen, bei Beschwerden Ruhetag.`;
          } else {
            targetWeeklyKm = candKmKeepFreq;
            targetLongRunKm = candLrKeepFreq;
            if (targetRunDays >= 4) {
              keptRunsInRecoveryForLoadSafety = true;
            }
            focusSummary =
              targetRunDays >= 4
                ? `Regenerationswoche (−15,0 % Umfang, bewusst ${targetRunDays} kuerzere, sehr lockere Laeufe): Alle Einzellaeufe werden spuerbar verkuerzt, um versteckte Einzellauf-Spitzen (wie bei 3 Laeufen) und einen zu grossen Wiedereinstiegssprung zu vermeiden.`
                : `Regenerationswoche (−15,0 % Umfang, ${targetRunDays} kuerzere, sehr lockere Laeufe): Gezielte Entlastung vor dem Uebergang auf 4 Laufeinheiten/Woche.`;
          }
        } else {
          // Phase 4.3.5 & 4.3.10: Regenerationswoche strikt am realen Umfang der vorherigen Belastungswoche
          // ausrichten (max. 85 % abgerundet). Mindestdistanzen duerfen die 85-%-Grenze niemals sprengen.
          // Phase 4.3.10: Nicht allein wegen der 6,5-km-Long-Run-Untergrenze auf 1 Lauf abstuerzen,
          // wenn 2 lockere Laeufe sauber innerhalb der 85-%-Wochen- und Long-Run-Grenze liegen
          // (verhindert den −58-%-Kollaps und dauerhafte Abwaertsspiralen bei 10–12 km/Woche).
          let recRunDays = Math.max(1, Math.min(targetRunDays, prevRunDaysForRec));
          if (recRunDays >= 3 && maxAllowedRecKm < 6.5 + getMinOtherRunsKm(recRunDays, 'recovery') - 0.001) {
            recRunDays = Math.max(1, Math.min(recRunDays - 1, runsPerWeek - 1, prevRunDaysForRec));
          }
          while (
            recRunDays > 2 &&
            (maxAllowedRecKm < 6.5 + getMinOtherRunsKm(recRunDays, 'recovery') - 0.001 ||
              maxAllowedRecLrKm < 6.5 - 0.001)
          ) {
            recRunDays -= 1;
          }

          // Pruefen, ob 2 lockere Laeufe sauber und ohne versteckte Einzellauf-Spitze moeglich sind
          const MIN_EASY_REC_JOG_KM = 3.0;
          if (recRunDays === 2) {
            const twoRunLr = floor1(Math.min(maxAllowedRecLrKm, maxAllowedRecKm - MIN_EASY_REC_JOG_KM));
            const twoRunOtherCap = floor1(
              Math.min(
                prevOtherAvg > 0 ? prevOtherAvg * 0.95 : twoRunLr,
                twoRunLr,
                maxAllowedRecKm - twoRunLr
              )
            );
            if (twoRunLr < MIN_EASY_REC_JOG_KM || twoRunOtherCap < MIN_EASY_REC_JOG_KM) {
              recRunDays = 1;
            }
          }

          targetRunDays = recRunDays;

          if (targetRunDays === 1) {
            const singleRunKm = floor1(Math.min(maxAllowedRecKm, maxAllowedRecLrKm));
            const safeSingleRunKm =
              singleRunKm > 0 ? singleRunKm : floor1(Math.max(0.5, maxAllowedRecKm));
            targetWeeklyKm = safeSingleRunKm;
            targetLongRunKm = safeSingleRunKm;
            focusSummary =
              'Regenerationswoche (1 sehr lockerer Lauf bei niedrigem Einstiegsumfang): Gezielte Entlastung fuer Sehnen, Muskulatur und Herz-Kreislauf ohne kuenstliche Umfangserhoehung.';
          } else if (targetRunDays === 2) {
            const recLr = floor1(Math.min(maxAllowedRecLrKm, maxAllowedRecKm - MIN_EASY_REC_JOG_KM));
            const recOther = floor1(
              Math.max(
                MIN_EASY_REC_JOG_KM,
                Math.min(
                  prevOtherAvg > 0 ? prevOtherAvg * 0.95 : recLr,
                  recLr,
                  maxAllowedRecKm - recLr
                )
              )
            );
            targetLongRunKm = recLr;
            targetWeeklyKm = floor1(Math.min(maxAllowedRecKm, recLr + recOther));
            if (targetLongRunKm > targetWeeklyKm) {
              targetLongRunKm = targetWeeklyKm;
            }
            focusSummary =
              'Regenerationswoche (bewusst auf 2 lockere Laeufe reduziert): Gezielte Entlastung innerhalb der 85-%-Grenze ohne kuenstliche Mindestdistanzen oder Umfangseinbruch.';
          } else {
            const minOther = getMinOtherRunsKm(targetRunDays, 'recovery');
            targetLongRunKm = floor1(
              Math.max(6.5, Math.min(maxAllowedRecLrKm, maxAllowedRecKm - minOther))
            );
            const otherCount = Math.max(1, targetRunDays - 1);
            const cappedOtherSum = floor1(
              Math.max(
                minOther,
                Math.min(otherCount * prevOtherAvg * 0.95, maxAllowedRecKm - targetLongRunKm)
              )
            );
            targetWeeklyKm = floor1(Math.min(maxAllowedRecKm, targetLongRunKm + cappedOtherSum));
            focusSummary = `Regenerationswoche (bewusst auf ${targetRunDays} lockere Laeufe reduziert): Gezielte Entlastung fuer Sehnen, Muskulatur und Herz-Kreislauf ohne verlaengerte Einzellaeufe.`;
          }
        }
      } else {
        const isPostRecoveryReentry = Boolean(
          prevCalendarWeek && prevCalendarWeek.weekType === 'recovery'
        );
        const isAfterHmTestRecovery = Boolean(
          isPostRecoveryReentry &&
            idx >= 2 &&
            weeks[idx - 2]?.diagnosticTest === 'half_marathon_test'
        );
        if (weekNumber === 1) {
          targetRunDays = Math.min(targetRunDays, startWeekRunDays);
        } else {
          currentBuildKm = advanceBuildWeeklyKm(
            currentBuildKm,
            prevCalendarWeek,
            false,
            isAfterHmTestRecovery
          );
          if (
            weekNumber === test10kWeekNum &&
            range.dayCount === 7 &&
            targetRunDays >= 4 &&
            currentBuildKm >= 15.0
          ) {
            // Phase 4.3.16: 10-km-Testwoche (W10) – Montagslauf darf maximal 7–8 km betragen.
            // Bei < 36 km Wochenumfang reichen 3 Laeufe (Mo <= 8 km, Mi 10 km, So LR);
            // ab >= 36 km werden 4 Laeufe beibehalten (Mo <= 7,5 km, Di Ruhe, Mi 10 km, Do Ruhe, Fr kurzer Shakeout, Sa Ruhe, So LR),
            // damit der Montagslauf vor dem Test niemals ueberlang wird!
            if (currentBuildKm < 36.0) {
              targetRunDays = 3;
            }
            diagnosticTest = '10k_test';
          }
          while (
            targetRunDays > 1 &&
            range.dayCount === 7 &&
            currentBuildKm < getMinRunDistanceKm('long_run', 'build') + getMinOtherRunsKm(targetRunDays, 'build') - 0.001
          ) {
            targetRunDays--;
          }
          const longRunShareCap =
            hasCompletedHmTest
              ? 0.50
              : targetRunDays <= 3 && weekNumber <= 4
                ? 0.506
                : weekNumber <= 4
                  ? 0.40
                  : profile.goalType === 'marathon' && targetRunDays <= 4
                    ? weekNumber >= specificPhaseStartWeek
                      ? 0.535
                      : 0.51
                    : 0.46;
          const prelimPhase: WeekPhase = weekNumber <= basePhaseEndWeek ? 'base' : 'build';
          const prelimQuality = evaluateQualityWorkoutReadiness({
            phase: prelimPhase,
            weekType: 'build',
            weekNumber,
            totalWeeks,
            targetWeeklyKm: currentBuildKm,
            targetRunDays,
            history,
            experienceLevel: profile.experienceLevel,
            hasElevatedLoadSignals: needsConservativeProgression,
            hasComplaint: hasComplaintInNotes,
          });
          currentBuildLongRunKm = advanceBuildLongRunKm(
            currentBuildLongRunKm,
            prevCalendarWeek,
            currentBuildKm,
            targetRunDays,
            longRunShareCap,
            false,
            isAfterHmTestRecovery,
            prelimQuality.allowQualityWorkouts
          );
          if (
            weekNumber === testHmWeekNum &&
            range.dayCount === 7 &&
            prevCalendarWeek !== null &&
            prevCalendarWeek.targetLongRunKm >= 18.6 &&
            currentBuildLongRunKm >= 19.5 &&
            currentBuildLongRunKm <= 22.0 &&
            currentBuildKm >= 21.1 + getMinOtherRunsKm(targetRunDays, 'recovery')
          ) {
            // Kontrollierter Halbmarathon-Test (21,1 km) exakt auf der natuerlichen Long-Run-Kurve (max. +2,5 km vs. W13) direkt vor W15 Regeneration!
            currentBuildLongRunKm = 21.1;
            diagnosticTest = 'half_marathon_test';
          }
        }
        peakWeeklyKm = Math.max(peakWeeklyKm, currentBuildKm);
        maxTrainingLongRunKm = Math.max(maxTrainingLongRunKm, currentBuildLongRunKm);

        phase = weekNumber <= basePhaseEndWeek ? 'base' : 'build';
        weekType = 'build';
        targetWeeklyKm = floor1(currentBuildKm * dayScale);
        targetLongRunKm = floor1(currentBuildLongRunKm * dayScale);

        if (diagnosticTest === '10k_test') {
          focusSummary =
            'Leistungsdiagnostik (10-km-Testwoche, 3 Laeufe fuer extra Erholung): Kontrollierter 10-km-Testlauf als objektive Grundlage fuer spaetere B-Ziel- und Pace-Kalibrierung (keine vorher erfundene Zielpace!).';
        } else if (diagnosticTest === 'half_marathon_test') {
          focusSummary =
            'Leistungsdiagnostik (Halbmarathon-Testlauf 21,1 km vor Regenerationswoche W15): Ersetzt Tempolauf und Long Run, prueft Verpflegung sowie reale Ermuedungsresistenz und liefert die wichtigste Grundlage fuer die Marathon-Renntaktik.';
        } else if (isPostRecoveryReentry) {
          focusSummary =
            useGradualFrequencyRamp && weekNumber === 5
              ? 'Sanfter Wiedereinstieg & Uebergang auf 4 Laufeinheiten/Woche: Die Einzellaeufe bleiben bewusst kurz und rein aerob, damit sich Sehnen und Gelenke schonend an die 4. Einheit gewoehnen.'
              : isAfterHmTestRecovery
                ? 'Spezifische Belastungswoche (Wiedereinstieg nach Regenerationswoche W15 – keine Entlastungswoche): Kontrollierte Rueckkehr auf das Vor-Test-Niveau vor der letzten groesseren Belastungswoche.'
                : phase === 'base'
                  ? 'Sanfter Wiedereinstieg nach Regenerationswoche: Kontrollierte Rueckkehr auf das vorherige Grundlagenniveau ohne Belastungssprung.'
                  : 'Sanfter Wiedereinstieg nach Regenerationswoche: Kontrollierte Rueckkehr auf das vorherige Belastungsniveau vor dem naechsten Aufbauschritt.';
        } else if (phase === 'base') {
          focusSummary =
            'Grundlagenphase: Aerobe Basis festigen, Laufoekonomie stabilisieren und Umfang behutsam steigern.';
        } else if (profile.goalType === 'marathon' && weekNumber >= specificPhaseStartWeek) {
          focusSummary =
            'Spezifische Marathonvorbereitung: Lange Dauerlaeufe ausbauen, Verpflegung ueben und Ermuedungsresistenz fuer die Marathondistanz gezielt staerken.';
        } else {
          focusSummary =
            'Aufbauphase: Ausdauerumfang, dosierte RPE-Temporeize und langen Lauf schrittweise entwickeln.';
        }
      }
    }

    const weekQuality = evaluateQualityWorkoutReadiness({
      phase,
      weekType,
      weekNumber,
      totalWeeks,
      targetWeeklyKm,
      targetRunDays,
      history,
      experienceLevel: profile.experienceLevel,
      hasElevatedLoadSignals: needsConservativeProgression,
      hasComplaint: hasComplaintInNotes,
    });

    if (weekType === 'build' && !weekQuality.allowQualityWorkouts && !diagnosticTest) {
      const postRec = Boolean(prevCalendarWeek && prevCalendarWeek.weekType === 'recovery');
      if (postRec && useGradualFrequencyRamp && weekNumber === 5) {
        focusSummary =
          'Sanfter Wiedereinstieg & Uebergang auf 4 Laufeinheiten/Woche (rein aerob, ohne Tempo-/Intervalleinheiten): Kuerzere lockere Laeufe im Gespraechstempo (RPE 3–4/10) fuer schonende Frequenzsteigerung.';
      } else if (postRec) {
        focusSummary =
          'Sanfter Wiedereinstieg nach Regenerationswoche (rein aerob, ohne Tempo-/Intervalleinheiten): Kontrollierte Rueckkehr im lockeren Gespraechstempo (RPE 3–4/10).';
      } else {
        focusSummary =
          useGradualFrequencyRamp && weekNumber <= 3
            ? `Grundlagenphase (rein aerob, bewusst ${targetRunDays} Laeufe): Lockere Laeufe im Gespraechstempo (RPE 3–4/10) erhalten dein bisheriges Long-Run-Niveau ohne Ueberlastung.`
            : 'Grundlagenphase (rein aerob, ohne Tempo-/Intervalleinheiten): Lockere Laeufe im Gespraechstempo (RPE 3–4/10) haben Vorrang, um zuerst aerobe Basis und Belastungsvertraeglichkeit aufzubauen.';
      }
    }

    const postDiagnosticRecovery: 'half_marathon_test' | undefined =
      weekType === 'recovery' && prevCalendarWeek?.diagnosticTest === 'half_marathon_test'
        ? 'half_marathon_test'
        : undefined;

    const includeMarathonPace =
      profile.goalType === 'marathon' &&
      weekType === 'build' &&
      !diagnosticTest &&
      peakWeekNum > 0 &&
      (weekNumber === peakWeekNum - 3 || weekNumber === peakWeekNum - 1) &&
      weekQuality.allowQualityWorkouts === true;

    weeks.push({
      weekNumber,
      startDate: range.startDate,
      endDate: range.endDate,
      dayCount: range.dayCount,
      phase,
      weekType,
      targetWeeklyKm,
      targetRunDays,
      targetLongRunKm,
      allowQualityWorkouts:
        diagnosticTest === 'half_marathon_test' ? false : weekQuality.allowQualityWorkouts,
      ...(includeMarathonPace ? { includeMarathonPace: true } : {}),
      ...(diagnosticTest ? { diagnosticTest } : {}),
      ...(postDiagnosticRecovery ? { postDiagnosticRecovery } : {}),
      focusSummary,
      ...(raceDistanceKm !== undefined ? { raceDistanceKm } : {}),
      ...(preRaceTrainingKm !== undefined ? { preRaceTrainingKm } : {}),
    });
  }

  const pureAerobicStartWeeks = weeks
    .filter((w) => w.weekType === 'build' && w.allowQualityWorkouts === false && !w.diagnosticTest)
    .map((w) => w.weekNumber);
  if (pureAerobicStartWeeks.length > 0) {
    const firstQualityWeek = weeks.find(
      (w) => (w.weekType === 'build' || w.weekType === 'peak') && w.allowQualityWorkouts === true
    );
    warnings.push(
      `Intensitaetssteuerung: In den fruehen Grundlagenwochen (W${String(pureAerobicStartWeeks[0]).padStart(2, '0')}–W${String(pureAerobicStartWeeks[pureAerobicStartWeeks.length - 1]).padStart(2, '0')}) haben rein lockere aerobe Laeufe im Gespraechstempo (RPE 3–4/10) Vorrang – Tempo- und Intervalleinheiten folgen fruehestens ab ${firstQualityWeek ? `Woche ${firstQualityWeek.weekNumber}` : 'gefestigter Basis'} bei ausreichender Belastungsvertraeglichkeit.`
    );
  }

  if (keptRunsInRecoveryForLoadSafety) {
    const regularRecLabels = weeks
      .filter(
        (w) =>
          w.weekType === 'recovery' &&
          w.targetRunDays >= 4 &&
          w.postDiagnosticRecovery !== 'half_marathon_test'
      )
      .map((w) => `W${String(w.weekNumber).padStart(2, '0')}`);
    const postHmRecWeek = weeks.find((w) => w.postDiagnosticRecovery === 'half_marathon_test');
    const regScope = regularRecLabels.length > 0 ? ` (${regularRecLabels.join('/')})` : '';
    if (postHmRecWeek) {
      const postHmLabel = `W${String(postHmRecWeek.weekNumber).padStart(2, '0')}`;
      warnings.push(
        `Regenerationswochen-Hinweis: In den regulaeren Entlastungswochen${regScope} werden bewusst ${runsPerWeek} kuerzere, sehr lockere Laeufe geplant, um versteckte Einzellauf-Spitzen und >+30-%-Wiedereinstiegsspruenge zu vermeiden. Die spezielle Post-HM-Regenerationswoche ${postHmLabel} bildet bewusst eine Ausnahme mit nur ${postHmRecWeek.targetRunDays} lockeren Laeufen (Mi/Fr/So), vollstaendigem Ruhetag am Montag und ohne belastendes Krafttraining am Dienstag.`
      );
    } else {
      warnings.push(
        `Regenerationswochen-Hinweis: In den regulaeren Entlastungswochen${regScope} werden bewusst ${runsPerWeek} kuerzere, sehr lockere Laeufe statt ${runsPerWeek - 1} Laeufe geplant. Eine Reduktion auf ${runsPerWeek - 1} Laeufe wuerde entweder die uebrigen Einzellaeufe verlaengern (+26–33 %) oder einen zu starken Umfangseinbruch mit >+30 % Wiedereinstiegssprung erzwingen.`
      );
    }
  }

  // Transparente sportliche Einordnung: Niemals kuenstlich beschleunigen!
  // Wenn die Zeit ab der realen Ausgangsbasis bei strikt konservativer Steigerung (inkl. sanftem
  // Wiedereinstieg nach Regenerationswochen) nicht fuer einen 45-55-km-Marathonblock reicht,
  // weist der Coach ausdruecklich darauf hin und reduziert den Umfang ehrlich.
  if (profile.goalType === 'marathon' && (peakWeeklyKm < 44 || maxTrainingLongRunKm < 25)) {
    const raceDateNote = targetEndDate ? ` bis zum ${formatIsoDeDate(targetEndDate)}` : '';
    warnings.push(
      `Transparenter Belastungshinweis: Bei strikt konservativer Steigerung ohne große Spruenge nach Regenerationswochen reicht die verbleibende Zeit${raceDateNote} ab deiner aktuellen Basis (${formatKmDeNum(realAvgKm > 0 ? realAvgKm : startingWeeklyKm)} km/Woche) fuer ca. ${formatKmDeNum(peakWeeklyKm)} km/Woche und einen laengsten Lauf von ca. ${formatKmDeNum(maxTrainingLongRunKm)} km. Der Coach beschleunigt den Aufbau bewusst nicht kuenstlich, um Verletzungen zu vermeiden.`
    );
  } else if (profile.goalType === 'marathon' && realAvgKm > 0 && realAvgKm < 20 && peakWeeklyKm >= 44) {
    warnings.push(
      `Der Spitzenumfang von ca. ${formatKmDeNum(peakWeeklyKm)} km/Woche dient als Orientierungswert und ist kein Pflichtziel. Da Sehnen und Gelenke sich langsamer anpassen als die Herz-Kreislauf-Fitness, reduziert der Coach die Belastung bei Ermuedung oder ausgelassenen Einheiten automatisch.`
    );
  }

  return {
    planScope: 'marathon_block',
    startDate: weeks[0].startDate,
    endDate: weeks[weeks.length - 1].endDate,
    totalWeeks: weeks.length,
    startingWeeklyKm,
    peakWeeklyKm: round1(peakWeeklyKm),
    targetRacePaceSecPerKm,
    hasExplicitTargetTime,
    raceDate: alignedToTargetDate && targetEndDate ? targetEndDate : null,
    eventName: cleanEventName,
    transitionPeriod,
    trainingMode: trainingModeDecision,
    warnings,
    weeks,
  };
}

export interface MarathonReadinessInput {
  blueprint: PeriodizationPlanBlueprint;
  profile: PeriodizationProfileInput;
  history: TrainingHistoryInput;
}

export interface MarathonReadinessAssessment {
  isEligible: boolean;
  level: 'eligible' | 'eligible_with_caution' | 'not_eligible';
  reasons: string[];
  alternativeRecommendationDe: string | null;
  summaryDe: string;
  metrics: {
    avgWeeklyRunKm4Weeks: number;
    runsLast28Days: number;
    runsPerWeek: number;
    totalWeeks: number;
    achievablePeakWeeklyKm: number;
    achievableMaxLongRunKm: number;
    goalDistanceKm: number | null;
    raceDate: string | null;
  };
}

/**
 * Phase 4.3.10: Sportliche Eignungspruefung fuer mehrwoechige Marathonplaene (`marathon_block`).
 *
 * Prueft realen 4-Wochen-Ausgangsumfang, Laufkontinuitaet, Trainingshaeufigkeit, konservativ
 * erreichbaren Spitzenumfang, laengsten geplanten Trainingslauf sowie die verbleibende
 * Vorbereitungszeit bis zum Zieltermin.
 *
 * Ein formal bestandener Struktur-Validator ist kein Beweis fuer sportliche Marathontauglichkeit:
 * Wenn die Basis fuer einen sicheren Aufbau Richtung 42,195 km nicht ausreicht, wird kein
 * Marathonplan vorgeschlagen oder aktiviert, sondern eine sachliche Begruendung mit Alternative geliefert.
 */
export function evaluateMarathonReadiness(
  input: MarathonReadinessInput
): MarathonReadinessAssessment {
  const { blueprint, profile, history } = input;
  const avgWeeklyRunKm4Weeks = round1(Math.max(0, Number(history.avgWeeklyRunKm4Weeks) || 0));
  const runsLast28Days = Math.max(0, Math.round(Number(history.runsLast28Days) || 0));
  const runsPerWeek = Math.max(1, Math.min(7, Math.round(profile.runsPerWeek)));
  const totalWeeks = blueprint.totalWeeks;
  const achievablePeakWeeklyKm = round1(Math.max(0, blueprint.peakWeeklyKm));
  const trainingWeeks = blueprint.weeks.filter((w) => w.weekType !== 'race');
  const achievableMaxLongRunKm = round1(
    trainingWeeks.reduce((maxKm, w) => Math.max(maxKm, w.targetLongRunKm), 0)
  );
  const goalDistanceKm = GOAL_DISTANCE_KM[profile.goalType];
  const raceDate = blueprint.raceDate ?? profile.goalTargetDate ?? null;

  const metrics = {
    avgWeeklyRunKm4Weeks,
    runsLast28Days,
    runsPerWeek,
    totalWeeks,
    achievablePeakWeeklyKm,
    achievableMaxLongRunKm,
    goalDistanceKm,
    raceDate,
  };

  if (blueprint.planScope !== 'marathon_block' || profile.goalType !== 'marathon') {
    return {
      isEligible: true,
      level: 'eligible',
      reasons: [],
      alternativeRecommendationDe: null,
      summaryDe: 'Sportliche Marathon-Eignungspruefung ist fuer diesen Plantyp nicht erforderlich.',
      metrics,
    };
  }

  const blockingReasons: string[] = [];
  const cautionReasons: string[] = [];

  if (avgWeeklyRunKm4Weeks < 15.0) {
    blockingReasons.push(
      `Aktueller 4-Wochen-Umfang (${formatKmDeNum(avgWeeklyRunKm4Weeks)} km/Woche) liegt unter 15,0 km/Woche.`
    );
  }
  if (runsLast28Days < 4) {
    blockingReasons.push(
      `Nur ${runsLast28Days} dokumentierte Laeufe in den letzten 28 Tagen (fuer einen Marathonblock ist eine stabile Laufkontinuitaet von mindestens 4 Laeufen in 4 Wochen erforderlich).`
    );
  }
  if (achievablePeakWeeklyKm < 30.0) {
    blockingReasons.push(
      `Konservativ erreichbarer Spitzenumfang (${formatKmDeNum(achievablePeakWeeklyKm)} km/Woche) bleibt unter 30,0 km/Woche.`
    );
  }
  if (achievableMaxLongRunKm < 18.0) {
    blockingReasons.push(
      `Laengster konservativ geplanter Trainingslauf (${formatKmDeNum(achievableMaxLongRunKm)} km) bleibt unter 18,0 km – der Abstand zur Marathondistanz (42,195 km) waere deutlich zu gross.`
    );
  }
  if (totalWeeks < 10 && avgWeeklyRunKm4Weeks < 35.0) {
    blockingReasons.push(
      `Verbleibende Vorbereitungszeit (${totalWeeks} Wochen) ist fuer die aktuelle Basis (${formatKmDeNum(avgWeeklyRunKm4Weeks)} km/Woche) fuer einen Marathonaufbau zu kurz.`
    );
  }

  if (blockingReasons.length > 0) {
    const raceDateNote = raceDate ? ` bis zum ${formatIsoDeDate(raceDate)}` : '';
    const alternativeRecommendationDe =
      avgWeeklyRunKm4Weeks < 12.0 || runsLast28Days < 4
        ? 'Empfohlene Alternative: Starte zuerst mit einem 8–12-woechigen Grundlagenaufbau (Ziel: stabil 18–25 km/Woche bei 3–4 lockeren Laeufen) oder einem 10-km-Ziel, bevor du in einen Marathonblock einsteigst.'
        : 'Empfohlene Alternative: Festige zunaechst ueber 6–10 Wochen deine Grundlagenausdauer (Ziel: konstant >= 18–20 km/Woche) oder waehle als Zwischenziel eine Halbmarathon-Vorbereitung, bevor du einen 42,195-km-Marathonplan startest.';

    return {
      isEligible: false,
      level: 'not_eligible',
      reasons: blockingReasons,
      alternativeRecommendationDe,
      summaryDe: `Fuer einen 42,195-km-Marathonplan${raceDateNote} reicht die aktuelle Trainingsbasis noch nicht fuer einen sportlich sinnvollen und verletzungspraeventiven Aufbau aus (${blockingReasons.join(' ')}). ${alternativeRecommendationDe}`,
      metrics,
    };
  }

  if (achievablePeakWeeklyKm < 44.0) {
    cautionReasons.push(
      `Konservativer Spitzenumfang liegt bei ca. ${formatKmDeNum(achievablePeakWeeklyKm)} km/Woche (unter 44 km).`
    );
  }
  if (achievableMaxLongRunKm < 25.0) {
    cautionReasons.push(
      `Laengster geplanter Trainingslauf liegt bei ca. ${formatKmDeNum(achievableMaxLongRunKm)} km (unter 25 km).`
    );
  }
  if (runsPerWeek < 3) {
    cautionReasons.push(
      `Mit ${runsPerWeek} geplanten Lauftagen pro Woche ist der Umfangsspielraum fuer einen Marathon deutlich begrenzt.`
    );
  }

  if (cautionReasons.length > 0) {
    return {
      isEligible: true,
      level: 'eligible_with_caution',
      reasons: cautionReasons,
      alternativeRecommendationDe:
        'Hinweis: Der Plan ist als konservativer Finisher-Aufbau machbar; fuer einen entspannteren Marathonblock waeren 3–4 Lauftage und >= 20 km/Woche Ausgangsbasis ideal.',
      summaryDe: `Marathonblock ist konservativ moeglich, bewegt sich aber im unteren Belastungsbereich (${cautionReasons.join(' ')}).`,
      metrics,
    };
  }

  return {
    isEligible: true,
    level: 'eligible',
    reasons: [],
    alternativeRecommendationDe: null,
    summaryDe: `Trainingsbasis ist fuer einen progressiven Marathonaufbau geeignet (Ausgangsbasis ${formatKmDeNum(avgWeeklyRunKm4Weeks)} km/Woche, konservativer Peak ca. ${formatKmDeNum(achievablePeakWeeklyKm)} km, laengster Lauf ca. ${formatKmDeNum(achievableMaxLongRunKm)} km).`,
    metrics,
  };
}

// ----------------------------------------------------------------------------
// 4. Soll-/Ist-Abgleich, Unsicherer Strava-Sync & Verspaetete Aktivitaeten
// ----------------------------------------------------------------------------

export interface PlanSessionSnapshot {
  id: string;
  weekId: string;
  sessionDate: string; // YYYY-MM-DD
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
  planLocked: boolean;
  status: SessionStatus;
  completionSource: CompletionSource | null;
  syncUncertain: boolean;
  statusReason: string | null;
  manualCompletedAt: string | null;
  manualNote: string | null;
  matchedStravaActivityId: string | null;
  actualDistanceKm: number | null;
  actualDurationMin: number | null;
  actualAvgPaceSecPerKm: number | null;
  actualAvgHr: number | null;
  complianceRating: ComplianceRating | null;
}

export interface StravaActivityForMatch {
  id: string;
  activityDate: string; // YYYY-MM-DD (Europe/Vienna)
  name: string;
  sportType: string;
  activityCategory: 'running' | 'strength' | 'other';
  distanceM: number;
  movingTimeSec: number;
  averagePaceSecPerKm: number | null;
  hasHeartrate: boolean;
  averageHeartrate: number | null;
}

export interface StravaSyncStateInput {
  isConnected: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: 'idle' | 'syncing' | 'success' | 'error' | null;
}

export interface SessionEvaluationPatch {
  sessionId: string;
  sessionDate: string;
  previousStatus: SessionStatus;
  nextStatus: SessionStatus;
  nextCompletionSource: CompletionSource | null;
  nextSyncUncertain: boolean;
  nextStatusReason: string;
  nextPlanLocked: boolean;
  matchedStravaActivityId: string | null;
  actualDistanceKm: number | null;
  actualDurationMin: number | null;
  actualAvgPaceSecPerKm: number | null;
  actualAvgHr: number | null;
  complianceRating: ComplianceRating | null;
  wasLateStravaReconciliation: boolean;
  changed: boolean;
}

export interface LateSyncWindowRecommendation {
  reconcileFromDate: string | null;
  unresolvedPastDates: string[];
  needsExtendedStravaLookback: boolean;
  recommendedLookbackAfterIso: string | null;
}

export interface SessionEvaluationSummary {
  patches: SessionEvaluationPatch[];
  completedCount: number;
  missedCount: number;
  missedKeySessionCount: number;
  uncertainPastCount: number;
  unplannedRunCount: number;
  higherLoadCount: number;
  lowerLoadCount: number;
  lateReconciliations: SessionEvaluationPatch[];
  shouldExpirePendingAdaptation: boolean;
  lateSyncWindow: LateSyncWindowRecommendation;
}

/** Sicherheits-Kulanz nach Tagesende (Europe/Vienna), bevor ein Tag als ausgefallen gelten darf. */
export const STRAVA_MISSED_GRACE_HOURS = 4;
/** Standard-Ueberlappung von strava-sync-activities ist 7 Tage; Nachpruefung deckt 14 Tage ab. */
export const STRAVA_INCREMENTAL_OVERLAP_DAYS = 7;
export const LATE_ACTIVITY_RECONCILE_DAYS = 14;
/** Mindestdistanz (in Metern), ab der eine Strava-Laufaktivitaet als absolvierte Einheit zaehlt. */
export const MIN_MATCHING_RUN_METERS = 1000;
/** Mindestdauer (in Sekunden) fuer Krafttraining-Zuordnung aus Strava. */
export const MIN_MATCHING_STRENGTH_SEC = 600;

/**
 * Prueft, ob Strava fuer einen vergangenen Trainingstag zuverlaessig nach Tagesende (+ Kulanz)
 * synchronisiert wurde. Wenn nein, darf der Tag NICHT als 'missed' klassifiziert werden!
 */
export function isStravaSyncFreshForPastDay(
  sessionDate: string,
  stravaStatus: StravaSyncStateInput,
  graceHours: number = STRAVA_MISSED_GRACE_HOURS
): boolean {
  if (!stravaStatus.isConnected) return false;
  if (stravaStatus.lastSyncStatus !== 'success') return false;
  if (!stravaStatus.lastSyncAt) return false;

  const lastSyncMs = Date.parse(stravaStatus.lastSyncAt);
  if (!Number.isFinite(lastSyncMs)) return false;

  const dayEndUtcMs = getEndOfDayViennaUtcMs(sessionDate);
  const graceMs = graceHours * 60 * 60 * 1000;
  return lastSyncMs >= dayEndUtcMs + graceMs;
}

/**
 * Ermittelt, ob fuer offene/verpasste Einheiten aelter als der 7-Tage-Strava-Puffer
 * ein erweiterter Strava-Abruf (bis 14 Tage rueckwirkend) empfohlen ist.
 */
export function computeLateSyncWindowRecommendation(
  sessions: PlanSessionSnapshot[],
  todayVienna: string,
  stravaStatus: StravaSyncStateInput,
  maxLookbackDays: number = LATE_ACTIVITY_RECONCILE_DAYS
): LateSyncWindowRecommendation {
  if (!stravaStatus.isConnected) {
    return {
      reconcileFromDate: null,
      unresolvedPastDates: [],
      needsExtendedStravaLookback: false,
      recommendedLookbackAfterIso: null,
    };
  }

  const candidates = sessions
    .filter((s) => {
      const daysAgo = diffDaysIso(todayVienna, s.sessionDate);
      if (daysAgo <= 0 || daysAgo > maxLookbackDays) return false;
      if (s.workoutType === 'rest') return false;
      return (
        s.status === 'missed' ||
        (s.status === 'open' && s.syncUncertain) ||
        (s.status === 'completed' && s.completionSource === 'manual' && !s.matchedStravaActivityId)
      );
    })
    .map((s) => s.sessionDate)
    .sort();

  if (candidates.length === 0) {
    return {
      reconcileFromDate: null,
      unresolvedPastDates: [],
      needsExtendedStravaLookback: false,
      recommendedLookbackAfterIso: null,
    };
  }

  const earliestDate = candidates[0];
  const maxAgeDays = diffDaysIso(todayVienna, earliestDate);
  const needsExtended = maxAgeDays > STRAVA_INCREMENTAL_OVERLAP_DAYS;

  return {
    reconcileFromDate: earliestDate,
    unresolvedPastDates: candidates,
    needsExtendedStravaLookback: needsExtended,
    recommendedLookbackAfterIso: needsExtended ? addDaysIso(earliestDate, -1) : null,
  };
}

function classifyRunCompliance(
  targetDistanceKm: number,
  targetDurationMin: number,
  actualDistanceKm: number,
  actualDurationMin: number
): ComplianceRating {
  if (targetDistanceKm > 0) {
    const ratio = actualDistanceKm / targetDistanceKm;
    if (ratio >= 1.25) return 'longer';
    if (ratio <= 0.65) return 'shorter';
    return 'on_target';
  }
  if (targetDurationMin > 0) {
    const ratio = actualDurationMin / targetDurationMin;
    if (ratio >= 1.25) return 'longer';
    if (ratio <= 0.65) return 'shorter';
    return 'on_target';
  }
  return 'on_target';
}

/**
 * Fuehrt den rein deterministischen Soll-/Ist-Abgleich ueber alle uebergebenen Einheiten durch.
 *
 * WICHTIG:
 * - Veraendert NIEMALS Soll-Felder (nur Status-/Ist-Patches).
 * - Erkennt verspaetet synchronisierte Strava-Aktivitaeten auch fuer bereits als 'missed' oder
 *   'open (sync_uncertain)' gefuehrte vergangene Tage und korrigiert deren Status sauber.
 * - Verhindert Doppelzaehlung, wenn eine manuell bestaetigte Einheit spaeter per Strava eintrifft.
 * - Behandelt Krafttraining getrennt von Laeufen (Krafttraining zaehlt niemals als Lauf).
 */
export function evaluatePlanSessions(
  sessions: PlanSessionSnapshot[],
  activities: StravaActivityForMatch[],
  stravaStatus: StravaSyncStateInput,
  todayVienna: string
): SessionEvaluationSummary {
  const byDate = new Map<string, StravaActivityForMatch[]>();
  for (const act of activities) {
    const list = byDate.get(act.activityDate) ?? [];
    list.push(act);
    byDate.set(act.activityDate, list);
  }

  const patches: SessionEvaluationPatch[] = [];
  const lateReconciliations: SessionEvaluationPatch[] = [];

  let completedCount = 0;
  let missedCount = 0;
  let missedKeySessionCount = 0;
  let uncertainPastCount = 0;
  let unplannedRunCount = 0;
  let higherLoadCount = 0;
  let lowerLoadCount = 0;
  let shouldExpirePendingAdaptation = false;

  for (const session of sessions) {
    const isPastDay = diffDaysIso(todayVienna, session.sessionDate) > 0;
    const dayActs = byDate.get(session.sessionDate) ?? [];

    const runningActs = dayActs.filter(
      (a) => a.activityCategory === 'running' && a.distanceM >= MIN_MATCHING_RUN_METERS
    );
    const strengthActs = dayActs.filter(
      (a) => a.activityCategory === 'strength' && a.movingTimeSec >= MIN_MATCHING_STRENGTH_SEC
    );
    const crossActs = dayActs.filter((a) => a.movingTimeSec >= MIN_MATCHING_STRENGTH_SEC);

    let nextStatus: SessionStatus = session.status;
    let nextCompletionSource: CompletionSource | null = session.completionSource;
    let nextSyncUncertain = false;
    let nextStatusReason = session.statusReason ?? '';
    let nextPlanLocked = session.planLocked || isPastDay;
    let matchedId: string | null = session.matchedStravaActivityId;
    let actualDistKm: number | null = session.actualDistanceKm;
    let actualDurMin: number | null = session.actualDurationMin;
    let actualPaceSec: number | null = session.actualAvgPaceSecPerKm;
    let actualHr: number | null = session.actualAvgHr;
    let compliance: ComplianceRating | null = session.complianceRating;
    let wasLateReconcile = false;

    const isRunSession = RUNNING_WORKOUT_TYPES.has(session.workoutType);
    const isStrengthSession = session.workoutType === 'strength';
    const isCrossSession = session.workoutType === 'cross_training';
    const isRestSession = session.workoutType === 'rest';

    if (isRestSession) {
      nextStatus = 'rest';
      nextCompletionSource = null;
      nextSyncUncertain = false;
      if (runningActs.length > 0) {
        // Zusatzlauf an einem Ruhetag transparent erfassen (Status bleibt 'rest', aber Belastung sichtbar!)
        const primary = [...runningActs].sort((a, b) => b.distanceM - a.distanceM)[0];
        const totalKm = round2(runningActs.reduce((s, a) => s + a.distanceM, 0) / 1000);
        const totalMin = Math.round(runningActs.reduce((s, a) => s + a.movingTimeSec, 0) / 60);
        matchedId = primary.id;
        actualDistKm = totalKm;
        actualDurMin = totalMin;
        actualPaceSec = primary.averagePaceSecPerKm;
        actualHr = primary.hasHeartrate ? primary.averageHeartrate : null;
        compliance = 'unplanned_run';
        nextStatusReason = `Geplanter Ruhetag, aber ungeplanter Strava-Lauf (${totalKm.toFixed(1).replace('.', ',')} km) erfasst.`;
        unplannedRunCount++;
      } else {
        nextStatusReason = 'Geplanter Ruhetag zur Regeneration.';
      }
    } else if (isRunSession && runningActs.length > 0) {
      const primary = [...runningActs].sort((a, b) => b.distanceM - a.distanceM)[0];
      const totalKm = round2(runningActs.reduce((s, a) => s + a.distanceM, 0) / 1000);
      const totalMin = Math.round(runningActs.reduce((s, a) => s + a.movingTimeSec, 0) / 60);

      wasLateReconcile =
        isPastDay &&
        (session.status === 'missed' ||
          (session.status === 'open' && session.syncUncertain) ||
          (session.status === 'completed' &&
            session.completionSource === 'manual' &&
            !session.matchedStravaActivityId));

      nextStatus = 'completed';
      nextCompletionSource = 'strava';
      nextSyncUncertain = false;
      nextPlanLocked = true;
      matchedId = primary.id;
      actualDistKm = totalKm;
      actualDurMin = totalMin;
      actualPaceSec = primary.averagePaceSecPerKm;
      actualHr = primary.hasHeartrate ? primary.averageHeartrate : null;
      compliance = classifyRunCompliance(
        session.targetDistanceKm,
        session.targetDurationMin,
        totalKm,
        totalMin
      );
      nextStatusReason = wasLateReconcile
        ? `Nachtraeglich via Strava korrigiert (${totalKm.toFixed(1).replace('.', ',')} km).`
        : `Per Strava-Lauf zugeordnet (${totalKm.toFixed(1).replace('.', ',')} km).`;

      if (wasLateReconcile && session.status === 'missed') {
        shouldExpirePendingAdaptation = true;
      }
      if (compliance === 'longer' || compliance === 'harder') higherLoadCount++;
      if (compliance === 'shorter') lowerLoadCount++;
      completedCount++;
    } else if (isStrengthSession && strengthActs.length > 0) {
      const primary = [...strengthActs].sort((a, b) => b.movingTimeSec - a.movingTimeSec)[0];
      const totalMin = Math.round(strengthActs.reduce((s, a) => s + a.movingTimeSec, 0) / 60);

      wasLateReconcile =
        isPastDay &&
        (session.status === 'missed' ||
          (session.status === 'open' && session.syncUncertain) ||
          (session.status === 'completed' &&
            session.completionSource === 'manual' &&
            !session.matchedStravaActivityId));

      nextStatus = 'completed';
      nextCompletionSource = 'strava';
      nextSyncUncertain = false;
      nextPlanLocked = true;
      matchedId = primary.id;
      actualDistKm = null; // Krafttraining hat niemals Laufdistanz
      actualDurMin = totalMin;
      actualPaceSec = null;
      actualHr = primary.hasHeartrate ? primary.averageHeartrate : null;
      compliance = 'on_target';
      nextStatusReason = wasLateReconcile
        ? `Krafttraining nachtraeglich via Strava zugeordnet (${totalMin} Min.).`
        : `Krafttraining per Strava zugeordnet (${totalMin} Min.).`;

      if (wasLateReconcile && session.status === 'missed') {
        shouldExpirePendingAdaptation = true;
      }
      completedCount++;
    } else if (isCrossSession && crossActs.length > 0) {
      const primary = [...crossActs].sort((a, b) => b.movingTimeSec - a.movingTimeSec)[0];
      const totalMin = Math.round(crossActs.reduce((s, a) => s + a.movingTimeSec, 0) / 60);

      wasLateReconcile = isPastDay && (session.status === 'missed' || session.syncUncertain);
      nextStatus = 'completed';
      nextCompletionSource = 'strava';
      nextSyncUncertain = false;
      nextPlanLocked = true;
      matchedId = primary.id;
      actualDistKm =
        primary.activityCategory !== 'strength' && primary.distanceM > 0
          ? round2(primary.distanceM / 1000)
          : null;
      actualDurMin = totalMin;
      actualPaceSec = primary.activityCategory === 'running' ? primary.averagePaceSecPerKm : null;
      actualHr = primary.hasHeartrate ? primary.averageHeartrate : null;
      compliance = 'other_sport';
      nextStatusReason = `Alternativtraining per Strava zugeordnet (${totalMin} Min.).`;

      if (wasLateReconcile && session.status === 'missed') {
        shouldExpirePendingAdaptation = true;
      }
      completedCount++;
    } else if (session.status === 'completed' && session.completionSource === 'manual') {
      // Manuelle Bestaetigung (z. B. Gym oder Lauf ohne Uhr) bleibt erhalten!
      nextStatus = 'completed';
      nextCompletionSource = 'manual';
      nextSyncUncertain = false;
      compliance = session.complianceRating ?? 'manual_ok';
      nextStatusReason = session.statusReason || 'Manuell als absolviert bestaetigt (ohne Strava).';
      completedCount++;
    } else if (isPastDay) {
      // Vergangener Tag ohne Aktivitaet -> streng pruefen, ob Strava aktuell synchronisiert wurde!
      const syncFresh = isStravaSyncFreshForPastDay(session.sessionDate, stravaStatus);
      if (syncFresh) {
        nextStatus = 'missed';
        nextCompletionSource = null;
        nextSyncUncertain = false;
        nextPlanLocked = true;
        nextStatusReason = 'Kein passendes Training nach aktuellem Strava-Sync gefunden.';
        missedCount++;
        if (KEY_WORKOUT_TYPES.has(session.workoutType)) {
          missedKeySessionCount++;
        }
      } else {
        // WICHTIG: Fehlende Strava-Daten NIEMALS automatisch als ausgefallen werten!
        nextStatus = 'open';
        nextCompletionSource = null;
        nextSyncUncertain = true;
        nextPlanLocked = true;
        nextStatusReason = stravaStatus.isConnected
          ? 'Strava-Sync nach diesem Tag steht noch aus – Status vorlaeufig offen.'
          : 'Strava nicht verbunden – bitte manuell bestaetigen oder Strava verbinden.';
        uncertainPastCount++;
      }
    } else {
      // Heute oder Zukunft ohne abgeschlossene Aktivitaet
      nextStatus = 'open';
      nextCompletionSource = null;
      nextSyncUncertain = false;
      nextStatusReason =
        session.sessionDate === todayVienna ? 'Fuer heute geplant.' : 'Geplante kommende Einheit.';
    }

    const changed =
      nextStatus !== session.status ||
      nextCompletionSource !== session.completionSource ||
      nextSyncUncertain !== session.syncUncertain ||
      nextStatusReason !== (session.statusReason ?? '') ||
      nextPlanLocked !== session.planLocked ||
      matchedId !== session.matchedStravaActivityId ||
      actualDistKm !== session.actualDistanceKm ||
      actualDurMin !== session.actualDurationMin ||
      actualPaceSec !== session.actualAvgPaceSecPerKm ||
      actualHr !== session.actualAvgHr ||
      compliance !== session.complianceRating;

    const patch: SessionEvaluationPatch = {
      sessionId: session.id,
      sessionDate: session.sessionDate,
      previousStatus: session.status,
      nextStatus,
      nextCompletionSource,
      nextSyncUncertain,
      nextStatusReason,
      nextPlanLocked,
      matchedStravaActivityId: matchedId,
      actualDistanceKm: actualDistKm,
      actualDurationMin: actualDurMin,
      actualAvgPaceSecPerKm: actualPaceSec,
      actualAvgHr: actualHr,
      complianceRating: compliance,
      wasLateStravaReconciliation: wasLateReconcile,
      changed,
    };

    patches.push(patch);
    if (wasLateReconcile) {
      lateReconciliations.push(patch);
    }
  }

  // Aktualisierte Session-Sicht fuer das Late-Sync-Fenster heranziehen
  const projectedSessions: PlanSessionSnapshot[] = sessions.map((s) => {
    const p = patches.find((item) => item.sessionId === s.id);
    if (!p) return s;
    return {
      ...s,
      status: p.nextStatus,
      completionSource: p.nextCompletionSource,
      syncUncertain: p.nextSyncUncertain,
      matchedStravaActivityId: p.matchedStravaActivityId,
    };
  });

  const lateSyncWindow = computeLateSyncWindowRecommendation(
    projectedSessions,
    todayVienna,
    stravaStatus
  );

  return {
    patches,
    completedCount,
    missedCount,
    missedKeySessionCount,
    uncertainPastCount,
    unplannedRunCount,
    higherLoadCount,
    lowerLoadCount,
    lateReconciliations,
    shouldExpirePendingAdaptation,
    lateSyncWindow,
  };
}

// ----------------------------------------------------------------------------
// 5. Amazfit-Ermuedungsdetektor (nur echte Daten, Baseline-gesichert, nur Vorschlag!)
// ----------------------------------------------------------------------------

export interface AmazfitHealthDayInput {
  metricDate: string; // YYYY-MM-DD
  restingHrBpm: number | null;
  sleepTotalMinutes: number | null;
  sleepScore: number | null;
  stressAvg: number | null;
  spo2AvgPct: number | null;
  spo2SampleCount?: number | null;
  trainingLoad: number | null;
  hrvRmssdMs?: number | null;
}

export interface DetectedFatigueSignal {
  metric: 'resting_hr' | 'sleep' | 'stress' | 'training_load' | 'spo2' | 'subjective_complaint';
  severity: 'moderate' | 'strong';
  currentValue: number;
  baselineValue: number | null;
  baselineDays: number;
  summaryDe: string;
}

export interface SubjectiveComplaintAssessment {
  hasPainOrInjury: boolean;
  hasStrongFatigue: boolean;
  hasModerateFatigue: boolean;
  /** Bei Schmerzen/Verletzung oder starker Muedigkeit hat Regeneration absoluten Vorrang vor Trainingszielen. */
  regenerationPriority: boolean;
  severity: 'none' | 'moderate' | 'strong';
  summaryDe: string | null;
}

const PAIN_OR_INJURY_REGEX =
  /(schmerz|verletz|beschwerd|knie|achilles|sehne|schienbein|ueberlast|überlast|schonen|entzuend|entzünd|zerrung|stechen|knoechel|knöchel|hueft|hüft|wade|infekt|krank|erkaelt|erkält|fieber)/i;
const COMPLAINT_NOTES_REGEX = PAIN_OR_INJURY_REGEX;
const STRONG_SUBJECTIVE_FATIGUE_REGEX =
  /(starke\s+m[uü]digkeit|sehr\s+m[uü]de|ersch[oö]pf|ausgebrannt|v[oö]llig\s+platt|kraftlos|extrem\s+m[uü]de)/i;
const MODERATE_SUBJECTIVE_FATIGUE_REGEX =
  /(m[uü]digkeit|m[uü]de|schwere\s+beine|schlapp|angeschlagen|wenig\s+energie)/i;

/**
 * Bewertet subjektive Schmerzen, Beschwerden und Muedigkeit aus Profil- oder Trainingsnotizen.
 * WICHTIG: Schmerzen und deutliche Beschwerden haben strikten Vorrang vor Trainingszielen
 * und duerfen NIEMALS durch gute Wearable-Werte ueberstimmt werden!
 */
export function analyzeSubjectiveComplaintAndFatigue(
  profileNotes?: string | null
): SubjectiveComplaintAssessment {
  const clean = typeof profileNotes === 'string' ? profileNotes.trim() : '';
  if (!clean) {
    return {
      hasPainOrInjury: false,
      hasStrongFatigue: false,
      hasModerateFatigue: false,
      regenerationPriority: false,
      severity: 'none',
      summaryDe: null,
    };
  }

  const hasPainOrInjury = PAIN_OR_INJURY_REGEX.test(clean);
  const hasStrongFatigue = STRONG_SUBJECTIVE_FATIGUE_REGEX.test(clean);
  const hasModerateFatigue = !hasStrongFatigue && MODERATE_SUBJECTIVE_FATIGUE_REGEX.test(clean);

  if (hasPainOrInjury) {
    return {
      hasPainOrInjury: true,
      hasStrongFatigue,
      hasModerateFatigue,
      regenerationPriority: true,
      severity: 'strong',
      summaryDe:
        'Subjektive Schmerzen oder Beschwerden gemeldet – Regeneration hat strikten Vorrang vor dem Trainingsziel (wird nicht durch gute Wearable-Werte ueberstimmt).',
    };
  }
  if (hasStrongFatigue) {
    return {
      hasPainOrInjury: false,
      hasStrongFatigue: true,
      hasModerateFatigue: false,
      regenerationPriority: true,
      severity: 'strong',
      summaryDe:
        'Starke subjektive Muedigkeit/Erschoepfung gemeldet – Belastung deutlich reduzieren und Erholung priorisieren.',
    };
  }
  if (hasModerateFatigue) {
    return {
      hasPainOrInjury: false,
      hasStrongFatigue: false,
      hasModerateFatigue: true,
      regenerationPriority: false,
      severity: 'moderate',
      summaryDe: 'Subjektive Muedigkeit/schwere Beine gemeldet – Belastung vorsorglich dosieren.',
    };
  }

  return {
    hasPainOrInjury: false,
    hasStrongFatigue: false,
    hasModerateFatigue: false,
    regenerationPriority: false,
    severity: 'none',
    summaryDe: null,
  };
}

export interface IgnoredHealthMetricNote {
  metric: 'resting_hr' | 'sleep' | 'stress' | 'training_load' | 'spo2';
  reason: 'missing' | 'insufficient_baseline' | 'unreliable_samples' | 'out_of_plausible_range';
  noteDe: string;
}

export interface AmazfitFatigueAnalysis {
  hasFreshData: boolean;
  latestHealthDate: string | null;
  signals: DetectedFatigueSignal[];
  ignoredMetrics: IgnoredHealthMetricNote[];
  unavailableMetrics: string[];
  shouldSuggestRecoveryAdaptation: boolean;
  /** Amazfit-Signale duerfen NIEMALS automatisch aendern – immer true! */
  requiresUserConfirmation: true;
  overallSeverity: 'none' | 'moderate' | 'strong';
  summaryDe: string;
}

const MIN_BASELINE_RHR_DAYS = 4;
const MIN_BASELINE_SLEEP_DAYS = 3;
const MIN_BASELINE_STRESS_DAYS = 4;
const MIN_BASELINE_TRAINING_LOAD_DAYS = 5;
const MIN_BASELINE_SPO2_DAYS = 4;
const MIN_RELIABLE_SPO2_SAMPLES = 3;

/**
 * Analysiert echte Amazfit-Gesundheitsdaten gegen die persoenliche 7-/14-Tage-Baseline.
 *
 * STRENGE SCHUTZREGELN:
 * - Keine erfundenen HRV- oder Recovery-Score-Werte.
 * - Training Load und SpO2 koennen NIEMALS ohne ausreichende persoenliche Baseline (bzw.
 *   zuverlaessige Messpunktanzahl bei SpO2) und NIEMALS im Alleingang starke Aenderungen ausloesen.
 * - Einzelne leicht auffaellige Werte loesen KEINEN Vorschlag aus.
 * - Selbst bei deutlichen Signalen entsteht ausschliesslich ein bestaetigungspflichtiger Vorschlag.
 */
export function analyzeAmazfitFatigueSignals(
  healthDays: AmazfitHealthDayInput[],
  todayVienna: string,
  upcomingNextOpenSession?: { workoutType: WorkoutType; intensity: WorkoutIntensity } | null,
  profileNotes?: string | null
): AmazfitFatigueAnalysis {
  const subjective = analyzeSubjectiveComplaintAndFatigue(profileNotes);
  const sorted = [...healthDays].sort((a, b) => b.metricDate.localeCompare(a.metricDate));
  const hasAnyHrv = sorted.some((d) => typeof d.hrvRmssdMs === 'number' && Number.isFinite(d.hrvRmssdMs));
  const unavailableMetrics: string[] = ['recovery_score'];
  if (!hasAnyHrv) unavailableMetrics.push('hrv_rmssd_ms');

  const buildSubjectiveFallback = (
    latestDate: string | null,
    missingNote: string,
    extraUnavailable: string[]
  ): AmazfitFatigueAnalysis => {
    const signals: DetectedFatigueSignal[] = [];
    if (subjective.severity !== 'none' && subjective.summaryDe) {
      signals.push({
        metric: 'subjective_complaint',
        severity: subjective.severity,
        currentValue: subjective.severity === 'strong' ? 2 : 1,
        baselineValue: null,
        baselineDays: 0,
        summaryDe: subjective.summaryDe,
      });
    }
    const nextIsDemanding =
      Boolean(upcomingNextOpenSession) &&
      (upcomingNextOpenSession!.intensity === 'high' ||
        upcomingNextOpenSession!.workoutType === 'long_run');
    const shouldSuggest =
      subjective.regenerationPriority ||
      (subjective.severity === 'moderate' && nextIsDemanding);
    const overallSeverity: 'none' | 'moderate' | 'strong' = !shouldSuggest
      ? 'none'
      : subjective.severity === 'strong'
        ? 'strong'
        : 'moderate';
    return {
      hasFreshData: false,
      latestHealthDate: latestDate,
      signals,
      ignoredMetrics: [],
      unavailableMetrics: [...unavailableMetrics, ...extraUnavailable],
      shouldSuggestRecoveryAdaptation: shouldSuggest,
      requiresUserConfirmation: true,
      overallSeverity,
      summaryDe: shouldSuggest
        ? `${subjective.summaryDe} (${missingNote})`
        : missingNote,
    };
  };

  const latest = sorted[0] ?? null;
  if (!latest) {
    return buildSubjectiveFallback(
      null,
      'Keine aktuellen Amazfit-Gesundheitsdaten verfuegbar.',
      ['amazfit_daily_health_metrics']
    );
  }

  const latestAgeDays = diffDaysIso(todayVienna, latest.metricDate);
  if (latestAgeDays > 1 || latestAgeDays < 0) {
    return buildSubjectiveFallback(
      latest.metricDate,
      `Letzter Amazfit-Datensatz (${latest.metricDate}) ist nicht aktuell genug fuer eine Ermuedungsbewertung.`,
      []
    );
  }

  const priorDays = sorted.slice(1, 15); // bis zu 14 Vortage als persoenliche Baseline
  const signals: DetectedFatigueSignal[] = [];
  const ignoredMetrics: IgnoredHealthMetricNote[] = [];

  // 1. Ruhepuls (resting_hr_bpm)
  if (latest.restingHrBpm === null || !Number.isFinite(latest.restingHrBpm)) {
    ignoredMetrics.push({
      metric: 'resting_hr',
      reason: 'missing',
      noteDe: 'Kein aktueller Ruhepuls vorhanden.',
    });
  } else if (latest.restingHrBpm < 30 || latest.restingHrBpm > 120) {
    ignoredMetrics.push({
      metric: 'resting_hr',
      reason: 'out_of_plausible_range',
      noteDe: 'Aktueller Ruhepuls ausserhalb des plausiblen Bereichs und ignoriert.',
    });
  } else {
    const baselineVals = priorDays
      .map((d) => d.restingHrBpm)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 30 && v <= 120);
    if (baselineVals.length < MIN_BASELINE_RHR_DAYS) {
      ignoredMetrics.push({
        metric: 'resting_hr',
        reason: 'insufficient_baseline',
        noteDe: `Ruhepuls-Baseline noch zu klein (${baselineVals.length}/${MIN_BASELINE_RHR_DAYS} Tage).`,
      });
    } else {
      const base = mean(baselineVals)!;
      const delta = latest.restingHrBpm - base;
      if (delta >= 6) {
        signals.push({
          metric: 'resting_hr',
          severity: 'strong',
          currentValue: round1(latest.restingHrBpm),
          baselineValue: round1(base),
          baselineDays: baselineVals.length,
          summaryDe: `Ruhepuls deutlich erhoeht (${Math.round(latest.restingHrBpm)} bpm vs. Baseline ${Math.round(base)} bpm, +${round1(delta)} bpm).`,
        });
      } else if (delta >= 4) {
        signals.push({
          metric: 'resting_hr',
          severity: 'moderate',
          currentValue: round1(latest.restingHrBpm),
          baselineValue: round1(base),
          baselineDays: baselineVals.length,
          summaryDe: `Ruhepuls erhoeht (${Math.round(latest.restingHrBpm)} bpm vs. Baseline ${Math.round(base)} bpm, +${round1(delta)} bpm).`,
        });
      }
    }
  }

  // 2. Schlaf (sleep_total_minutes)
  if (latest.sleepTotalMinutes === null || !Number.isFinite(latest.sleepTotalMinutes)) {
    ignoredMetrics.push({
      metric: 'sleep',
      reason: 'missing',
      noteDe: 'Keine aktuelle Schlafdauer vorhanden.',
    });
  } else if (latest.sleepTotalMinutes < 60 || latest.sleepTotalMinutes > 960) {
    ignoredMetrics.push({
      metric: 'sleep',
      reason: 'out_of_plausible_range',
      noteDe: 'Aktuelle Schlafdauer unplausibel und ignoriert.',
    });
  } else {
    const baselineVals = priorDays
      .map((d) => d.sleepTotalMinutes)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 60 && v <= 960);
    if (baselineVals.length < MIN_BASELINE_SLEEP_DAYS) {
      ignoredMetrics.push({
        metric: 'sleep',
        reason: 'insufficient_baseline',
        noteDe: `Schlaf-Baseline noch zu klein (${baselineVals.length}/${MIN_BASELINE_SLEEP_DAYS} Tage).`,
      });
    } else {
      const base = mean(baselineVals)!;
      const last3Sleep = sorted
        .slice(0, 3)
        .map((d) => d.sleepTotalMinutes)
        .filter((v): v is number => typeof v === 'number' && v >= 60 && v <= 960);
      const avg3 = last3Sleep.length === 3 ? mean(last3Sleep)! : null;
      const deficit = base - latest.sleepTotalMinutes;

      if (latest.sleepTotalMinutes < 330 && deficit >= 60) {
        signals.push({
          metric: 'sleep',
          severity: 'strong',
          currentValue: Math.round(latest.sleepTotalMinutes),
          baselineValue: Math.round(base),
          baselineDays: baselineVals.length,
          summaryDe: `Akutes Schlafdefizit (${Math.floor(latest.sleepTotalMinutes / 60)}h ${String(Math.round(latest.sleepTotalMinutes % 60)).padStart(2, '0')}m vs. Baseline ${Math.floor(base / 60)}h ${String(Math.round(base % 60)).padStart(2, '0')}m).`,
        });
      } else if (deficit >= 60 || (avg3 !== null && avg3 < 390 && base - avg3 >= 35)) {
        signals.push({
          metric: 'sleep',
          severity: 'moderate',
          currentValue: Math.round(latest.sleepTotalMinutes),
          baselineValue: Math.round(base),
          baselineDays: baselineVals.length,
          summaryDe: `Reduzierter Schlaf (${Math.floor(latest.sleepTotalMinutes / 60)}h ${String(Math.round(latest.sleepTotalMinutes % 60)).padStart(2, '0')}m vs. Baseline ${Math.floor(base / 60)}h ${String(Math.round(base % 60)).padStart(2, '0')}m).`,
        });
      }
    }
  }

  // 3. Stress (stress_avg) – immer maximal moderates Stuetzsignal
  if (latest.stressAvg === null || !Number.isFinite(latest.stressAvg)) {
    ignoredMetrics.push({
      metric: 'stress',
      reason: 'missing',
      noteDe: 'Kein aktueller Stresswert vorhanden.',
    });
  } else if (latest.stressAvg < 1 || latest.stressAvg > 100) {
    ignoredMetrics.push({
      metric: 'stress',
      reason: 'out_of_plausible_range',
      noteDe: 'Stresswert ausserhalb 1-100 und ignoriert.',
    });
  } else {
    const baselineVals = priorDays
      .map((d) => d.stressAvg)
      .filter((v): v is number => typeof v === 'number' && v >= 1 && v <= 100);
    if (baselineVals.length < MIN_BASELINE_STRESS_DAYS) {
      ignoredMetrics.push({
        metric: 'stress',
        reason: 'insufficient_baseline',
        noteDe: `Stress-Baseline noch zu klein (${baselineVals.length}/${MIN_BASELINE_STRESS_DAYS} Tage).`,
      });
    } else {
      const base = mean(baselineVals)!;
      const delta = latest.stressAvg - base;
      if (delta >= 12 && latest.stressAvg >= 50) {
        signals.push({
          metric: 'stress',
          severity: 'moderate',
          currentValue: Math.round(latest.stressAvg),
          baselineValue: Math.round(base),
          baselineDays: baselineVals.length,
          summaryDe: `Erhoehter Tagesstress (${Math.round(latest.stressAvg)} vs. Baseline ${Math.round(base)}).`,
        });
      }
    }
  }

  // 4. Training Load – streng baseline-gebunden (min. 5 Tage) und NIEMALS alleiniger Ausloeser
  if (latest.trainingLoad === null || !Number.isFinite(latest.trainingLoad)) {
    ignoredMetrics.push({
      metric: 'training_load',
      reason: 'missing',
      noteDe: 'Kein aktueller Training-Load-Wert vorhanden.',
    });
  } else if (latest.trainingLoad <= 0) {
    ignoredMetrics.push({
      metric: 'training_load',
      reason: 'out_of_plausible_range',
      noteDe: 'Training Load <= 0 wird nicht als Belastungssignal gewertet.',
    });
  } else {
    const baselineVals = priorDays
      .map((d) => d.trainingLoad)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    if (baselineVals.length < MIN_BASELINE_TRAINING_LOAD_DAYS) {
      ignoredMetrics.push({
        metric: 'training_load',
        reason: 'insufficient_baseline',
        noteDe: `Training-Load-Baseline unzureichend (${baselineVals.length}/${MIN_BASELINE_TRAINING_LOAD_DAYS} Tage) – wird nicht fuer Anpassungen verwendet.`,
      });
    } else {
      const base = mean(baselineVals)!;
      const ratio = latest.trainingLoad / base;
      if (ratio >= 1.35 && latest.trainingLoad - base >= 15) {
        signals.push({
          metric: 'training_load',
          severity: 'moderate',
          currentValue: Math.round(latest.trainingLoad),
          baselineValue: Math.round(base),
          baselineDays: baselineVals.length,
          summaryDe: `Hoher Training Load (${Math.round(latest.trainingLoad)} vs. persoenlicher Baseline ${Math.round(base)}).`,
        });
      }
    }
  }

  // 5. SpO2 – streng baseline- & messpunkt-gesichert (min. 4 Tage & >= 3 Samples), NIEMALS alleiniger starker Ausloeser
  if (latest.spo2AvgPct === null || !Number.isFinite(latest.spo2AvgPct)) {
    ignoredMetrics.push({
      metric: 'spo2',
      reason: 'missing',
      noteDe: 'Kein aktueller SpO2-Wert vorhanden.',
    });
  } else if (latest.spo2AvgPct < 80 || latest.spo2AvgPct > 100) {
    ignoredMetrics.push({
      metric: 'spo2',
      reason: 'out_of_plausible_range',
      noteDe: 'SpO2-Wert unplausibel (Messartefakt) und ignoriert.',
    });
  } else if (
    latest.spo2SampleCount === undefined ||
    latest.spo2SampleCount === null ||
    latest.spo2SampleCount < MIN_RELIABLE_SPO2_SAMPLES
  ) {
    ignoredMetrics.push({
      metric: 'spo2',
      reason: 'unreliable_samples',
      noteDe: `SpO2-Messung hat zu wenige Stichproben (${latest.spo2SampleCount ?? 0}/${MIN_RELIABLE_SPO2_SAMPLES}) und wird nicht gewertet.`,
    });
  } else {
    const baselineVals = priorDays
      .filter(
        (d) =>
          typeof d.spo2AvgPct === 'number' &&
          d.spo2AvgPct >= 80 &&
          d.spo2AvgPct <= 100 &&
          typeof d.spo2SampleCount === 'number' &&
          d.spo2SampleCount >= MIN_RELIABLE_SPO2_SAMPLES
      )
      .map((d) => d.spo2AvgPct as number);

    if (baselineVals.length < MIN_BASELINE_SPO2_DAYS) {
      ignoredMetrics.push({
        metric: 'spo2',
        reason: 'insufficient_baseline',
        noteDe: `SpO2-Baseline noch zu klein (${baselineVals.length}/${MIN_BASELINE_SPO2_DAYS} zuverlaessige Tage) – wird nicht fuer Anpassungen verwendet.`,
      });
    } else {
      const base = mean(baselineVals)!;
      const drop = base - latest.spo2AvgPct;
      if (latest.spo2AvgPct <= 93.5 && drop >= 2.0) {
        signals.push({
          metric: 'spo2',
          severity: 'moderate',
          currentValue: round1(latest.spo2AvgPct),
          baselineValue: round1(base),
          baselineDays: baselineVals.length,
          summaryDe: `SpO2 unter persoenlicher Baseline (${round1(latest.spo2AvgPct)}% vs. ${round1(base)}%).`,
        });
      }
    }
  }

  // 6. Subjektive Beschwerden / Schmerzen / starke Muedigkeit:
  //    Duerfen NIEMALS durch gute Wearable-Werte ueberstimmt werden!
  if (subjective.severity !== 'none' && subjective.summaryDe) {
    signals.push({
      metric: 'subjective_complaint',
      severity: subjective.severity,
      currentValue: subjective.severity === 'strong' ? 2 : 1,
      baselineValue: null,
      baselineDays: 0,
      summaryDe: subjective.summaryDe,
    });
  }

  // Gesamtbewertung:
  // - Subjektive Schmerzen/Beschwerden oder starke Muedigkeit loesen IMMER aus (Regeneration vor Trainingsziel!)
  // - Niemals auf Basis von 1 isolierten moderaten Wearable-Signal (insb. nicht SpO2 oder Training Load allein)
  // - Starkes primaeres Signal (Ruhepuls, Schlaf oder subjektive Beschwerden) loest vor einer harten Einheit/Long Run aus
  // - >= 2 unabhaengige Signale loesen immer einen bestaetigungspflichtigen Erholungsvorschlag aus
  const strongPrimarySignals = signals.filter(
    (s) =>
      s.severity === 'strong' &&
      (s.metric === 'resting_hr' || s.metric === 'sleep' || s.metric === 'subjective_complaint')
  );
  const nextIsDemanding =
    Boolean(upcomingNextOpenSession) &&
    (upcomingNextOpenSession!.intensity === 'high' ||
      upcomingNextOpenSession!.workoutType === 'long_run');

  const shouldSuggest =
    subjective.regenerationPriority ||
    signals.length >= 2 ||
    (strongPrimarySignals.length >= 1 && nextIsDemanding) ||
    (subjective.severity === 'moderate' && nextIsDemanding);

  const overallSeverity: 'none' | 'moderate' | 'strong' = !shouldSuggest
    ? 'none'
    : subjective.regenerationPriority || strongPrimarySignals.length >= 1 || signals.length >= 3
      ? 'strong'
      : 'moderate';

  const summaryDe = shouldSuggest
    ? subjective.regenerationPriority
      ? `Schutz- & Erholungsvorschlag (Regeneration vor Trainingsziel): ${signals.map((s) => s.summaryDe).join(' ')}`
      : `Erholungsorientierter Vorschlag aufgrund realer Amazfit-Signale: ${signals.map((s) => s.summaryDe).join(' ')}`
    : signals.length === 1
      ? `Einzelner auffaelliger Messwert (${signals[0].summaryDe}) reicht allein nicht fuer eine Trainingsaenderung aus.`
      : 'Keine relevanten Ermuedungssignale in den verfuegbaren Amazfit-Daten erkannt.';

  return {
    hasFreshData: true,
    latestHealthDate: latest.metricDate,
    signals,
    ignoredMetrics,
    unavailableMetrics,
    shouldSuggestRecoveryAdaptation: shouldSuggest,
    requiresUserConfirmation: true,
    overallSeverity,
    summaryDe,
  };
}

// ----------------------------------------------------------------------------
// 6. Trigger-Entscheidung & Harte Ueberlastungs-Guardrails fuer Vorschlaege
// ----------------------------------------------------------------------------

export interface RecoverySignalInput {
  referenceDate: string;
  score: number | null;
  zone: 'green' | 'yellow' | 'red' | 'unavailable';
  confidence: 'high' | 'medium' | 'limited' | 'insufficient';
  coveragePct: number;
  isProvisional: boolean;
  recommendedMaxIntensity: 'rest' | 'low' | 'moderate' | 'high' | 'unknown';
  trend7d: {
    direction: 'improving' | 'stable' | 'declining' | 'insufficient';
    consecutiveDecliningDays: number;
    medianScore: number | null;
  };
  checkIn: {
    hasTodayCheckIn: boolean;
    feelingLevel: 1 | 2 | 3 | 4 | 5 | null;
    sorenessLevel: 0 | 1 | 2 | 3 | null;
    hasPain: boolean;
    painArea: string | null;
    feelsSick: boolean;
  };
  safetyOverride: {
    active: boolean;
    maxRecommendedIntensity: 'rest' | 'low' | 'moderate' | 'high' | 'unknown';
    warningTitle: string | null;
    warningMessage: string | null;
  };
}

const WORKOUT_INTENSITY_RANK: Record<WorkoutIntensity, number> = {
  rest: 0,
  low: 1,
  moderate: 2,
  high: 3,
};

/**
 * Bestimmt deterministisch die maximal zulaessige Trainingsintensitaet anhand
 * der verbindlichen Phase-4.2.2-Sicherheitsregeln.
 * Liefert null, wenn keine Einschraenkung vorliegt (ein hoher Score erhoeht NIEMALS die Belastung).
 */
export function resolveRecoveryIntensityCeiling(
  recovery?: RecoverySignalInput | null
): WorkoutIntensity | null {
  if (!recovery) return null;

  // 1. Absolute Prioritaet: Schmerzen oder Krankheit -> REST (unabhaengig vom Score)
  if (recovery.checkIn.hasPain || recovery.checkIn.feelsSick) {
    return 'rest';
  }
  if (
    recovery.safetyOverride.active &&
    recovery.safetyOverride.maxRecommendedIntensity === 'rest'
  ) {
    return 'rest';
  }

  // 2. Starker Muskelkater (>= 2) oder schlechtes Befinden (<= 2) -> maximal LOW
  if (
    (typeof recovery.checkIn.sorenessLevel === 'number' && recovery.checkIn.sorenessLevel >= 2) ||
    (typeof recovery.checkIn.feelingLevel === 'number' && recovery.checkIn.feelingLevel <= 2)
  ) {
    return 'low';
  }
  if (
    recovery.safetyOverride.active &&
    recovery.safetyOverride.maxRecommendedIntensity === 'low'
  ) {
    return 'low';
  }

  // 3. Unzureichende Daten -> keine erfundene Recovery-Empfehlung oder kuenstliche Deckelung
  if (recovery.confidence === 'insufficient' || recovery.score === null) {
    return null;
  }

  // 4. Auffaellig niedriger Recovery Score (rote Zone) -> maximal LOW
  if (recovery.zone === 'red') {
    return 'low';
  }

  // 5. Eingeschraenkte Aussagekraft (limited) -> maximal MODERATE
  if (recovery.confidence === 'limited') {
    return 'moderate';
  }

  return null;
}

export interface DailyWorkoutGuardrailTarget {
  title: string;
  summary: string;
  workoutType: WorkoutType;
  workoutTypeLabel: string;
  intensity: WorkoutIntensity;
  targetDurationMin: number;
  targetDistanceKm: number;
  targetPaceRange: string;
  targetHrHint: string;
  reasoning: string[];
  dataLimitationsNote: string;
}

/**
 * Deterministische Nachpruefung der heutigen KI-Empfehlung (running-coach-generate).
 * Gemini darf Sicherheitsregeln (REST / LOW / MODERATE) niemals ueberschreiben;
 * ein hoher Recovery Score darf einen Ruhetag niemals streichen oder verschaerfen.
 */
export function enforceRecoveryGuardrailOnDailyWorkout<T extends DailyWorkoutGuardrailTarget>(
  daily: T,
  recovery?: RecoverySignalInput | null
): { daily: T; adjusted: boolean; reason: string | null } {
  if (!recovery) {
    return { daily, adjusted: false, reason: null };
  }

  // Ein geplanter Ruhetag wird durch einen hohen Recovery Score niemals in ein Training geaendert.
  if (daily.workoutType === 'rest' || daily.intensity === 'rest') {
    return { daily, adjusted: false, reason: null };
  }

  const ceiling = resolveRecoveryIntensityCeiling(recovery);
  if (!ceiling) {
    return { daily, adjusted: false, reason: null };
  }

  if (ceiling === 'rest') {
    const reasonText = recovery.checkIn.feelsSick
      ? 'Sicherheitsregel aktiv: Aufgrund von gemeldetem Krankheitsgefühl im Tages-Check-in wird heute ein Ruhetag (REST) empfohlen (keine medizinische Diagnose).'
      : `Sicherheitsregel aktiv: Aufgrund von gemeldeten Schmerzen${
          recovery.checkIn.painArea ? ` (${recovery.checkIn.painArea})` : ''
        } im Tages-Check-in wird heute ein Ruhetag (REST) empfohlen (keine medizinische Diagnose).`;
    return {
      adjusted: true,
      reason: reasonText,
      daily: {
        ...daily,
        title: 'Ruhetag & Erholung (Sicherheitshinweis)',
        summary: reasonText,
        workoutType: 'rest',
        workoutTypeLabel: 'Ruhetag',
        intensity: 'rest',
        targetDurationMin: 0,
        targetDistanceKm: 0,
        targetPaceRange: 'Kein Tempo-Ziel',
        targetHrHint: 'Vollständige Erholung (keine Trainingsbelastung)',
        reasoning: [reasonText, ...daily.reasoning.slice(0, 3)],
      },
    };
  }

  const exceedsCeiling =
    WORKOUT_INTENSITY_RANK[daily.intensity] > WORKOUT_INTENSITY_RANK[ceiling] ||
    (ceiling === 'low' &&
      (daily.workoutType === 'tempo' ||
        daily.workoutType === 'intervals' ||
        daily.workoutType === 'long_run')) ||
    (ceiling === 'moderate' && daily.workoutType === 'intervals');

  if (!exceedsCeiling) {
    return { daily, adjusted: false, reason: null };
  }

  if (ceiling === 'low') {
    const reasonText =
      'Sicherheitsregel aktiv: Aufgrund deiner aktuellen Regenerations- bzw. Check-in-Signale wurde die heutige Empfehlung auf maximal niedrige Intensität (LOW) begrenzt.';
    const downgradedType: WorkoutType =
      daily.workoutType === 'tempo' ||
      daily.workoutType === 'intervals' ||
      daily.workoutType === 'long_run'
        ? 'recovery_run'
        : daily.workoutType;
    const isRun = RUNNING_WORKOUT_TYPES.has(downgradedType);
    const cappedDistance =
      downgradedType === 'recovery_run' && daily.targetDistanceKm > 6
        ? 5.0
        : daily.targetDistanceKm;
    const cappedDuration =
      downgradedType === 'recovery_run' && daily.targetDurationMin > 45
        ? 35
        : daily.targetDurationMin;

    return {
      adjusted: true,
      reason: reasonText,
      daily: {
        ...daily,
        title:
          downgradedType === 'recovery_run'
            ? 'Sehr lockerer Erholungslauf (LOW)'
            : daily.title,
        workoutType: downgradedType,
        workoutTypeLabel:
          downgradedType === 'recovery_run' ? 'Erholungslauf' : daily.workoutTypeLabel,
        intensity: 'low',
        targetDistanceKm: isRun ? cappedDistance : 0,
        targetDurationMin: cappedDuration,
        targetPaceRange: isRun ? 'Sehr lockeres Gesprächstempo (RPE 2–3/10)' : 'Kein Tempo-Ziel',
        reasoning: [reasonText, ...daily.reasoning.slice(0, 3)],
      },
    };
  }

  // ceiling === 'moderate' (z. B. confidence === 'limited')
  const reasonText =
    'Vorsorgliche Intensitätsbegrenzung: Bei eingeschränkter Recovery-Aussagekraft (limited) wird die heutige Empfehlung auf maximal moderate Intensität (MODERATE) begrenzt.';
  const downgradedType: WorkoutType =
    daily.workoutType === 'intervals' ? 'easy_run' : daily.workoutType;
  return {
    adjusted: true,
    reason: reasonText,
    daily: {
      ...daily,
      workoutType: downgradedType,
      workoutTypeLabel:
        downgradedType === 'easy_run' && daily.workoutType === 'intervals'
          ? 'Grundlagenlauf'
          : daily.workoutTypeLabel,
      intensity: 'moderate',
      reasoning: [reasonText, ...daily.reasoning.slice(0, 3)],
    },
  };
}

export interface TriggerDecision {
  shouldProposeAdaptation: boolean;
  triggerType: AdaptationTriggerType | null;
  triggerSummary: string;
}

export function decideAdaptationTrigger(
  evalSummary: SessionEvaluationSummary,
  fatigue: AmazfitFatigueAnalysis,
  hasEditableRemainingDays: boolean,
  recovery?: RecoverySignalInput | null,
  nextOpenSession?: { workoutType: WorkoutType; intensity: WorkoutIntensity } | null,
  trainingMode?: MarathonTrainingModeDecision | null
): TriggerDecision {
  if (!hasEditableRemainingDays) {
    return {
      shouldProposeAdaptation: false,
      triggerType: null,
      triggerSummary: 'Keine offenen verbleibenden Trainingstage in der aktuellen Woche.',
    };
  }

  // 1. Recovery- & Check-in-Signale (hoechste Sicherheitsprioritaet – immer nur bestaetigungspflichtiger Vorschlag!)
  if (recovery) {
    const nextIsRest =
      nextOpenSession?.workoutType === 'rest' || nextOpenSession?.intensity === 'rest';
    const nextIsLowOrRest = nextIsRest || nextOpenSession?.intensity === 'low';

    if (recovery.checkIn.feelsSick && !nextIsRest) {
      return {
        shouldProposeAdaptation: true,
        triggerType: 'recovery_signal',
        triggerSummary:
          'Krankheitsgefühl im Tages-Check-in gemeldet – Ruhetag (REST) als Anpassungsvorschlag prüfen.',
      };
    }

    if (recovery.checkIn.hasPain && !nextIsRest) {
      return {
        shouldProposeAdaptation: true,
        triggerType: 'recovery_signal',
        triggerSummary: `Schmerzen${
          recovery.checkIn.painArea ? ` (${recovery.checkIn.painArea})` : ''
        } im Tages-Check-in gemeldet – Ruhetag (REST) als Anpassungsvorschlag prüfen.`,
      };
    }

    if (
      ((typeof recovery.checkIn.sorenessLevel === 'number' &&
        recovery.checkIn.sorenessLevel >= 2) ||
        (typeof recovery.checkIn.feelingLevel === 'number' &&
          recovery.checkIn.feelingLevel <= 2)) &&
      !nextIsLowOrRest
    ) {
      return {
        shouldProposeAdaptation: true,
        triggerType: 'recovery_signal',
        triggerSummary:
          'Deutlicher Muskelkater oder gedrücktes Befinden im Check-in – Belastungsreduktion auf maximal LOW prüfen.',
      };
    }

    // Bei insufficient (ohne Schmerz/Krankheit) keinen kuenstlichen Recovery-Trigger ausloesen
    if (recovery.confidence !== 'insufficient' && recovery.score !== null) {
      if (recovery.zone === 'red' && !nextIsLowOrRest) {
        return {
          shouldProposeAdaptation: true,
          triggerType: 'recovery_signal',
          triggerSummary: `Niedriger Recovery Score (${recovery.score} %, Rote Zone) – geplante Belastung schonend reduzieren.`,
        };
      }

      if (recovery.trend7d.consecutiveDecliningDays >= 3 && !nextIsLowOrRest) {
        return {
          shouldProposeAdaptation: true,
          triggerType: 'recovery_signal',
          triggerSummary: `Recovery seit ${recovery.trend7d.consecutiveDecliningDays} Tagen in Folge rückläufig – Entlastung prüfen.`,
        };
      }

      if (recovery.confidence === 'limited' && nextOpenSession?.intensity === 'high') {
        return {
          shouldProposeAdaptation: true,
          triggerType: 'recovery_signal',
          triggerSummary:
            'Eingeschränkte Recovery-Aussagekraft (limited) – geplante hohe Intensität vorsorglich auf maximal Moderat reduzieren.',
        };
      }
    }
  }

  // 1b. Phase 4.3.17: Dynamischer Wechsel in den konservativen Modus (mehrtaegige Ermuedung / Override)
  //     loest bei bevorstehender Tempo-, Intervall-, Marathonpace- oder Peak-Einheit einen konkreten
  //     bestaetigungspflichtigen pending-Vorschlag aus (ein Wechsel zurueck zu performance loest
  //     bewusst KEINEN automatischen Belastungsanstieg aus!).
  if (
    trainingMode &&
    trainingMode.mode === 'conservative' &&
    (trainingMode.safetyOverrideActive || trainingMode.multiDayFatigueDetected) &&
    nextOpenSession &&
    (nextOpenSession.workoutType === 'tempo' ||
      nextOpenSession.workoutType === 'intervals' ||
      nextOpenSession.intensity === 'high' ||
      (nextOpenSession.workoutType === 'long_run' && nextOpenSession.intensity === 'moderate'))
  ) {
    return {
      shouldProposeAdaptation: true,
      triggerType: 'recovery_signal',
      triggerSummary: `Dynamischer Wechsel in den konservativen Modus (${trainingMode.reasons.join('; ')}) – geplante Tempo-/Schlüsseleinheit schonend anpassen.`,
    };
  }

  // 2. Hinweis zur Recovery-Architektur:
  //    `analyzeAmazfitFatigueSignals()` (Legacy) liefert ausschliesslich ergaenzende Rohsignale
  //    und besitzt KEINE eigenstaendige Entscheidungs- oder Trigger-Befugnis mehr (auch nicht
  //    ueber alte Profilnotizen). Alle Recovery-Entscheidungen und Schmerz-/Krankheits-Overrides
  //    laufen ausschliesslich ueber die neue Recovery-Engine (Schritt 1 & 1b oben).

  if (evalSummary.missedKeySessionCount >= 1 || evalSummary.missedCount >= 2) {
    return {
      shouldProposeAdaptation: true,
      triggerType: 'missed_session',
      triggerSummary:
        evalSummary.missedKeySessionCount >= 1
          ? 'Mindestens eine geplante Schluesselleistung ist ausgefallen.'
          : `${evalSummary.missedCount} geplante Trainingseinheiten sind ausgefallen.`,
    };
  }

  if (evalSummary.unplannedRunCount >= 1) {
    return {
      shouldProposeAdaptation: true,
      triggerType: 'unplanned_activity',
      triggerSummary: 'Ungeplanter Lauf an einem Ruhetag erfasst – Belastungssteuerung pruefen.',
    };
  }

  if (evalSummary.higherLoadCount >= 1) {
    return {
      shouldProposeAdaptation: true,
      triggerType: 'higher_load',
      triggerSummary: 'Absolvierte Einheit war deutlich laenger oder intensiver als geplant.',
    };
  }

  if (evalSummary.lowerLoadCount >= 1) {
    return {
      shouldProposeAdaptation: true,
      triggerType: 'lower_load',
      triggerSummary: 'Absolvierte Einheit war deutlich kuerzer als geplant.',
    };
  }

  return {
    shouldProposeAdaptation: false,
    triggerType: null,
    triggerSummary: 'Training liegt im Plan – keine Anpassung erforderlich.',
  };
}

export interface ProposedSessionTarget {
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

export interface CandidateSessionChange {
  sessionId: string;
  sessionDate: string;
  after: ProposedSessionTarget;
  changeSummary: string;
  reason: string;
}

export interface ValidatedSessionChange {
  sessionId: string;
  sessionDate: string;
  before: ProposedSessionTarget;
  after: ProposedSessionTarget;
  changeSummary: string;
  reason: string;
}

export interface GuardrailValidationInput {
  todayVienna: string;
  weekSessions: PlanSessionSnapshot[];
  originalWeekTargetKm: number;
  runsPerWeek: number;
  avgWeeklyRunKm4Weeks: number;
  longestRunKmLast8Weeks: number | null;
  triggerType: AdaptationTriggerType;
  candidateChanges: CandidateSessionChange[];
  recovery?: RecoverySignalInput | null;
}

export interface GuardrailCheckReport {
  isValid: boolean;
  rejectedReasons: string[];
  adjustmentsApplied: string[];
  validatedChanges: ValidatedSessionChange[];
  safetyChecks: {
    noPastOrLockedSessionsModified: boolean;
    noMissedKmCatchupOverflow: boolean;
    noBackToBackHighIntensity: boolean;
    longRunWithinSafeLimit: boolean;
    restDaysPreserved: boolean;
    allReasonsPresent: boolean;
    projectedWeekTotalKm: number;
    maxAllowedWeekKm: number;
    maxAllowedLongRunKm: number;
  };
}

function isHardSession(workoutType: WorkoutType, intensity: WorkoutIntensity): boolean {
  return intensity === 'high' || workoutType === 'intervals' || workoutType === 'tempo';
}

function isDemandingSession(workoutType: WorkoutType, intensity: WorkoutIntensity): boolean {
  return isHardSession(workoutType, intensity) || workoutType === 'long_run';
}

/**
 * Prueft, ob ein schwerwiegendes oder mehrtaegiges Recovery-Warnsignal vorliegt
 * (Schmerz/Krankheit/Sicherheits-Override, Rote Zone oder >= 3 Tage Abwaertstrend).
 * Bei moderaten/akuten Signalen wird der Anpassungshorizont strikt auf 24-48h (max. 2 Einheiten) begrenzt.
 */
export function isSevereOrMultiDayRecoverySignal(
  recovery?: RecoverySignalInput | null
): boolean {
  if (!recovery) return false;
  return Boolean(
    recovery.checkIn.feelsSick ||
      recovery.checkIn.hasPain ||
      recovery.safetyOverride.active ||
      recovery.zone === 'red' ||
      recovery.trend7d.consecutiveDecliningDays >= 3
  );
}

/**
 * Begrenzt die bearbeitbaren Einheiten bei moderaten Recovery-Signalen auf die naechsten
 * 48 Stunden (todayVienna .. todayVienna + 2 Tage) und maximal 2 Einheiten, damit weiter
 * entfernte Einheiten (z. B. Long Run in 5-6 Tagen) nicht grundlos veraendert werden.
 */
export function scopeEditableSessionsForRecovery(
  editableSessions: PlanSessionSnapshot[],
  todayVienna: string,
  recovery?: RecoverySignalInput | null
): PlanSessionSnapshot[] {
  if (isSevereOrMultiDayRecoverySignal(recovery)) {
    return editableSessions;
  }
  const within48h = editableSessions.filter((s) => {
    const daysAhead = diffDaysIso(s.sessionDate, todayVienna);
    return daysAhead >= 0 && daysAhead <= 2;
  });
  return within48h.slice(0, 2);
}

/**
 * Prueft einen KI- oder Regel-Anpassungsvorschlag gegen alle harten Sicherheits- &
 * Ueberlastungsregeln, bevor er als pending-Vorschlag gespeichert werden darf.
 */
export function validateAdaptationProposal(
  input: GuardrailValidationInput
): GuardrailCheckReport {
    const {
    todayVienna,
    weekSessions,
    originalWeekTargetKm,
    runsPerWeek,
    avgWeeklyRunKm4Weeks,
    longestRunKmLast8Weeks,
    triggerType,
    candidateChanges,
    recovery,
  } = input;

  const rejectedReasons: string[] = [];
  const adjustmentsApplied: string[] = [];

  const sessionMap = new Map(weekSessions.map((s) => [s.id, s]));
  const validatedChanges: ValidatedSessionChange[] = [];

  let noPastOrLocked = true;
  let allReasonsPresent = true;

  // 1. Einzelpruefung je geaenderter Einheit (Vergangenheit/Sperre + Begruendung)
  for (const cand of candidateChanges) {
    const existing = sessionMap.get(cand.sessionId);
    if (!existing) {
      rejectedReasons.push(`Unbekannte Session-ID (${cand.sessionId}) verworfen.`);
      continue;
    }

    const isPast = diffDaysIso(todayVienna, existing.sessionDate) > 0;
    if (isPast || existing.planLocked || existing.status !== 'open') {
      noPastOrLocked = false;
      rejectedReasons.push(
        `Aenderung an vergangener, gesperrter oder abgeschlossener Einheit (${existing.sessionDate}) blockiert.`
      );
      continue;
    }

    const cleanReason = cand.reason?.trim() ?? '';
    const cleanSummary = cand.changeSummary?.trim() ?? '';
    if (cleanReason.length < 8 || cleanSummary.length < 4) {
      allReasonsPresent = false;
      rejectedReasons.push(`Aenderung fuer ${existing.sessionDate} hatte keine ausreichende Begruendung.`);
      continue;
    }

    const isNonRun =
      cand.after.workoutType === 'rest' ||
      cand.after.workoutType === 'strength' ||
      cand.after.workoutType === 'cross_training';

    const sanitizedAfter: ProposedSessionTarget = {
      title: cand.after.title.trim().slice(0, 180) || existing.title,
      workoutType: cand.after.workoutType,
      workoutTypeLabel: cand.after.workoutTypeLabel.trim().slice(0, 80) || existing.workoutTypeLabel,
      intensity: cand.after.workoutType === 'rest' ? 'rest' : cand.after.intensity,
      targetDurationMin:
        cand.after.workoutType === 'rest'
          ? 0
          : Math.max(0, Math.min(360, Math.round(cand.after.targetDurationMin))),
      targetDistanceKm: isNonRun ? 0 : round1(Math.max(0, Math.min(50, cand.after.targetDistanceKm))),
      targetPaceRange: isNonRun
        ? 'Kein Tempo-Ziel'
        : cand.after.targetPaceRange.trim().slice(0, 80) || existing.targetPaceRange,
      targetHrHint: cand.after.targetHrHint?.trim().slice(0, 140) || null,
      notes: cand.after.notes?.trim().slice(0, 400) || null,
    };

    // Phase 4.2.2: Harte Recovery-Sicherheitsregeln (Gemini darf diese niemals ueberschreiben!)
    if (triggerType === 'recovery_signal') {
      // Horizon-Guardrail: Bei moderaten Recovery-Signalen (ohne Schmerz/Krankheit/Rote Zone/3T-Trend)
      // duerfen maximal die naechsten 48 Stunden (<= 2 Tage ab heute) und hoechstens 2 Einheiten
      // angepasst werden. Weiter entfernte Einheiten bleiben unberuehrt.
      const severeOrMultiDay = isSevereOrMultiDayRecoverySignal(recovery);
      const daysAhead = diffDaysIso(existing.sessionDate, todayVienna);
      if (!severeOrMultiDay && (daysAhead > 2 || validatedChanges.length >= 2)) {
        adjustmentsApplied.push(
          `Aenderung am ${existing.sessionDate} uebersprungen (moderates Recovery-Signal begrenzt auf 24-48h / max. 2 Einheiten).`
        );
        continue;
      }

      if (existing.workoutType === 'rest' && sanitizedAfter.workoutType !== 'rest') {
        rejectedReasons.push(
          `Geplanter Ruhetag am ${existing.sessionDate} darf nicht durch ein Recovery-Signal in ein Training umgewandelt werden.`
        );
        continue;
      }
      if (
        WORKOUT_INTENSITY_RANK[sanitizedAfter.intensity] >
        WORKOUT_INTENSITY_RANK[existing.intensity]
      ) {
        rejectedReasons.push(
          `Intensitaet am ${existing.sessionDate} darf bei einem Recovery-Signal nicht erhoeht werden (${existing.intensity} -> ${sanitizedAfter.intensity}).`
        );
        continue;
      }
    }

    if (recovery) {
      const ceiling = resolveRecoveryIntensityCeiling(recovery);
      const daysAhead = diffDaysIso(existing.sessionDate, todayVienna);
      if (daysAhead === 0) {
        if (ceiling === 'rest' && sanitizedAfter.workoutType !== 'rest') {
          rejectedReasons.push(
            `Sicherheitsregel fuer ${existing.sessionDate} verletzt: Bei Schmerzen oder Krankheitsgefuehl ist ausschliesslich ein Ruhetag (REST) zulaessig.`
          );
          continue;
        }
        if (
          ceiling === 'low' &&
          (WORKOUT_INTENSITY_RANK[sanitizedAfter.intensity] > WORKOUT_INTENSITY_RANK.low ||
            sanitizedAfter.workoutType === 'tempo' ||
            sanitizedAfter.workoutType === 'intervals')
        ) {
          rejectedReasons.push(
            `Sicherheitsregel fuer ${existing.sessionDate} verletzt: Maximal niedrige Intensitaet (LOW) zulaessig.`
          );
          continue;
        }
        if (
          ceiling === 'moderate' &&
          (WORKOUT_INTENSITY_RANK[sanitizedAfter.intensity] > WORKOUT_INTENSITY_RANK.moderate ||
            sanitizedAfter.workoutType === 'intervals')
        ) {
          rejectedReasons.push(
            `Sicherheitsregel fuer ${existing.sessionDate} verletzt: Bei eingeschraenkter Aussagekraft (limited) ist maximal moderate Intensitaet (MODERATE) zulaessig.`
          );
          continue;
        }
      } else if (
        // Kalendertags-Horizont daysAhead 0–2 (heute + naechste zwei Kalendertage, basierend auf diffDaysIso)
        daysAhead >= 1 &&
        daysAhead <= 2 &&
        ceiling === 'rest' &&
        (WORKOUT_INTENSITY_RANK[sanitizedAfter.intensity] > WORKOUT_INTENSITY_RANK.moderate ||
          sanitizedAfter.workoutType === 'intervals' ||
          sanitizedAfter.workoutType === 'tempo')
      ) {
        rejectedReasons.push(
          `Sicherheitsregel fuer ${existing.sessionDate} verletzt: Bei akuten Schmerzen oder Krankheitsgefuehl heute ist eine harte/intensive Einheit in den naechsten zwei Kalendertagen (daysAhead 1–2) nicht zulaessig.`
        );
        continue;
      }
    }

    validatedChanges.push({
      sessionId: existing.id,
      sessionDate: existing.sessionDate,
      before: {
        title: existing.title,
        workoutType: existing.workoutType,
        workoutTypeLabel: existing.workoutTypeLabel,
        intensity: existing.intensity,
        targetDurationMin: existing.targetDurationMin,
        targetDistanceKm: existing.targetDistanceKm,
        targetPaceRange: existing.targetPaceRange,
        targetHrHint: existing.targetHrHint,
        notes: existing.notes,
      },
      after: sanitizedAfter,
      changeSummary: cleanSummary.slice(0, 200),
      reason: cleanReason.slice(0, 320),
    });
  }

  // Projektion der gesamten Woche nach Uebernahme der validierten Aenderungen
  const changeById = new Map(validatedChanges.map((c) => [c.sessionId, c]));
  const projectedWeek = [...weekSessions]
    .sort((a, b) => a.sessionDate.localeCompare(b.sessionDate))
    .map((s) => {
      const ch = changeById.get(s.id);
      if (!ch) return s;
      return {
        ...s,
        title: ch.after.title,
        workoutType: ch.after.workoutType,
        workoutTypeLabel: ch.after.workoutTypeLabel,
        intensity: ch.after.intensity,
        targetDurationMin: ch.after.targetDurationMin,
        targetDistanceKm: ch.after.targetDistanceKm,
        targetPaceRange: ch.after.targetPaceRange,
        targetHrHint: ch.after.targetHrHint,
        notes: ch.after.notes,
      };
    });

  // 2. Long-Run-Limit pruefen (max. +2.5 km oder +15% ueber 8-Wochen-Maximum)
  const maxAllowedLongRunKm =
    typeof longestRunKmLast8Weeks === 'number' && longestRunKmLast8Weeks > 0
      ? round1(Math.max(longestRunKmLast8Weeks + 2.5, longestRunKmLast8Weeks * 1.15))
      : round1(Math.max(12, originalWeekTargetKm * 0.4));

  let longRunWithinSafeLimit = true;
  for (const ch of validatedChanges) {
    if (ch.after.workoutType === 'long_run' && ch.after.targetDistanceKm > maxAllowedLongRunKm) {
      longRunWithinSafeLimit = false;
      rejectedReasons.push(
        `Langer Lauf am ${ch.sessionDate} (${ch.after.targetDistanceKm} km) ueberschreitet das sichere Limit (${maxAllowedLongRunKm} km).`
      );
    }
  }

  // 3. Kein "Aufholen" ausgefallener Kilometer & keine Ueberlastung beim Wochenumfang
  // Berechne bisherige Ist-km (absolvierte Einheiten) + verbleibende geplante Soll-km
  const completedActualKm = projectedWeek.reduce((sum, s) => {
    if (s.status === 'completed' && RUNNING_WORKOUT_TYPES.has(s.workoutType)) {
      return sum + (s.actualDistanceKm ?? s.targetDistanceKm);
    }
    if (s.status === 'rest' && s.complianceRating === 'unplanned_run' && s.actualDistanceKm) {
      return sum + s.actualDistanceKm;
    }
    return sum;
  }, 0);

  const remainingPlannedKm = projectedWeek.reduce((sum, s) => {
    if (s.status === 'open' && RUNNING_WORKOUT_TYPES.has(s.workoutType)) {
      return sum + s.targetDistanceKm;
    }
    return sum;
  }, 0);

  const originalRemainingKm = weekSessions.reduce((sum, s) => {
    if (s.status === 'open' && RUNNING_WORKOUT_TYPES.has(s.workoutType)) {
      return sum + s.targetDistanceKm;
    }
    return sum;
  }, 0);

  const projectedWeekTotalKm = round1(completedActualKm + remainingPlannedKm);
  const historyCeiling =
    avgWeeklyRunKm4Weeks >= 10
      ? round1(Math.max(originalWeekTargetKm, avgWeeklyRunKm4Weeks * 1.1))
      : round1(Math.max(originalWeekTargetKm, 22));
  const maxAllowedWeekKm =
    triggerType === 'missed_session' || triggerType === 'recovery_signal' || triggerType === 'higher_load'
      ? round1(originalWeekTargetKm)
      : historyCeiling;

  let noMissedKmCatchupOverflow = true;
  if (projectedWeekTotalKm > maxAllowedWeekKm + 0.5) {
    noMissedKmCatchupOverflow = false;
    rejectedReasons.push(
      `Vorgeschlagener Wochenumfang (${projectedWeekTotalKm} km) ueberschreitet das zulaessige Limit (${maxAllowedWeekKm} km).`
    );
  }
  if (triggerType === 'missed_session' && remainingPlannedKm > originalRemainingKm + 1.5) {
    noMissedKmCatchupOverflow = false;
    rejectedReasons.push(
      `Ausgefallene Kilometer duerfen nicht auf die verbleibenden Tage aufgeschlagen werden (verbleibend ${round1(remainingPlannedKm)} km vs. urspruenglich ${round1(originalRemainingKm)} km).`
    );
  }
  if (triggerType === 'recovery_signal' && remainingPlannedKm > originalRemainingKm + 0.5) {
    noMissedKmCatchupOverflow = false;
    rejectedReasons.push(
      'Bei einem Erholungsvorschlag darf der verbleibende Umfang nicht erhoeht werden.'
    );
  }

  // 4. Keine zwei anspruchsvollen/harten Einheiten direkt hintereinander
  let noBackToBackHighIntensity = true;
  for (let i = 1; i < projectedWeek.length; i++) {
    const prev = projectedWeek[i - 1];
    const curr = projectedWeek[i];
    if (diffDaysIso(curr.sessionDate, prev.sessionDate) !== 1) continue;
    // Ignoriere ausgefallene Vortage (dort fand keine Belastung statt)
    if (prev.status === 'missed') continue;

    const prevHard = isHardSession(prev.workoutType, prev.intensity);
    const currHard = isHardSession(curr.workoutType, curr.intensity);
    const prevDemanding = isDemandingSession(prev.workoutType, prev.intensity);
    const currDemanding = isDemandingSession(curr.workoutType, curr.intensity);

    if ((prevHard && currHard) || (prevDemanding && currDemanding && (prevHard || currHard))) {
      // Nur beanstanden, wenn mindestens einer der beiden Tage Teil des Vorschlags ist
      if (changeById.has(prev.id) || changeById.has(curr.id)) {
        noBackToBackHighIntensity = false;
        rejectedReasons.push(
          `Zwei harte/anspruchsvolle Einheiten direkt hintereinander (${prev.sessionDate} & ${curr.sessionDate}) sind nicht zulaessig.`
        );
      }
    }
  }

  // 5. Ruhetag-Garantie (bei <= 5 Lauftagen/Woche mind. 2 Ruhetage, sonst mind. 1 Ruhetag)
  const minRestDays = runsPerWeek <= 5 ? Math.min(2, Math.max(1, 7 - runsPerWeek)) : 1;
  const actualRestDays = projectedWeek.filter((s) => s.workoutType === 'rest').length;
  const restDaysPreserved = projectedWeek.length < 7 || actualRestDays >= minRestDays;
  if (!restDaysPreserved) {
    rejectedReasons.push(
      `Zu wenige Ruhetage in der Woche (${actualRestDays} vorhanden, mindestens ${minRestDays} erforderlich).`
    );
  }

  if (validatedChanges.length === 0 && rejectedReasons.length === 0) {
    adjustmentsApplied.push('Keine Aenderungen an verbleibenden Einheiten vorgeschlagen.');
  }

  const isValid =
    rejectedReasons.length === 0 &&
    validatedChanges.length > 0 &&
    noPastOrLocked &&
    noMissedKmCatchupOverflow &&
    noBackToBackHighIntensity &&
    longRunWithinSafeLimit &&
    restDaysPreserved &&
    allReasonsPresent;

  return {
    isValid,
    rejectedReasons,
    adjustmentsApplied,
    validatedChanges,
    safetyChecks: {
      noPastOrLockedSessionsModified: noPastOrLocked,
      noMissedKmCatchupOverflow,
      noBackToBackHighIntensity,
      longRunWithinSafeLimit,
      restDaysPreserved,
      allReasonsPresent,
      projectedWeekTotalKm,
      maxAllowedWeekKm,
      maxAllowedLongRunKm,
    },
  };
}

// ----------------------------------------------------------------------------
// 6. Phase 10: Zentrale Mathematik-, Pace- & Planqualitaets-Engine
// ----------------------------------------------------------------------------

export const MIN_VALID_PACE_SEC_PER_KM = 180; // 3:00 min/km
export const MAX_VALID_PACE_SEC_PER_KM = 600; // 10:00 min/km

export interface ParsedPaceRange {
  minSecPerKm: number;
  maxSecPerKm: number;
  midSecPerKm: number;
}

export function formatPaceMinSec(secPerKm: number): string {
  const safe = Math.max(MIN_VALID_PACE_SEC_PER_KM, Math.min(MAX_VALID_PACE_SEC_PER_KM, Math.round(secPerKm)));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatPaceRangeDe(minSecPerKm: number, maxSecPerKm: number): string {
  const low = Math.min(minSecPerKm, maxSecPerKm);
  const high = Math.max(minSecPerKm, maxSecPerKm);
  if (Math.abs(high - low) < 3) {
    return `${formatPaceMinSec(low)} min/km`;
  }
  return `${formatPaceMinSec(low)}–${formatPaceMinSec(high)} min/km`;
}

function roundTo5Sec(sec: number): number {
  return Math.round(sec / 5) * 5;
}

/**
 * Parst eine Zielpace-Angabe wie "5:20–5:50 min/km", "5:20-5:50/km", "5:20 bis 5:50 min/km"
 * oder eine Einzelpace wie "5:30 min/km" in Sekunden pro Kilometer.
 * Gibt null zurueck, wenn der Text anstrengungsorientiert (z. B. "Lockeres Gespraechstempo")
 * oder ausserhalb physiologisch plausibler Grenzen liegt.
 */
export function parsePaceRangeSecPerKm(raw: string | null | undefined): ParsedPaceRange | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;

  const matches = Array.from(text.matchAll(/\b(\d{1,2}):([0-5]\d)\b/g));
  if (matches.length === 0) return null;

  const secs = matches
    .map((m) => Number(m[1]) * 60 + Number(m[2]))
    .filter((v) => v >= MIN_VALID_PACE_SEC_PER_KM && v <= MAX_VALID_PACE_SEC_PER_KM);

  if (secs.length === 0) return null;

  if (secs.length === 1) {
    return {
      minSecPerKm: secs[0],
      maxSecPerKm: secs[0],
      midSecPerKm: secs[0],
    };
  }

  const minSecPerKm = Math.min(secs[0], secs[1]);
  const maxSecPerKm = Math.max(secs[0], secs[1]);
  if (maxSecPerKm - minSecPerKm > 95) {
    return null;
  }

  return {
    minSecPerKm,
    maxSecPerKm,
    midSecPerKm: Math.round((minSecPerKm + maxSecPerKm) / 2),
  };
}

export interface AerobicPaceContext {
  /** Reale Durchschnitts-HF aus Strava-Laeufen (nur als Orientierung – niemals allein als Ueberlastungsbeweis!). */
  avgRunHrBpm?: number | null;
  /** Realer Amazfit-Ruhepuls (bpm). */
  restingHrBpm?: number | null;
  /** Zusaetzliche reale Belastungs-/Ermuedungssignale (z. B. erhoehter Ruhepuls vs. 7d-Schnitt, Schlaf/Stress, Profilhinweis). */
  hasElevatedLoadSignals?: boolean;
  /** Aktueller 4-Wochen-Umfang (km/Wo.) fuer Anpassung an Trainingsentwicklung. */
  avgWeeklyRunKm4Weeks?: number | null;
  /** Laengster Lauf der letzten 8 Wochen (km) fuer Anpassung an Trainingsentwicklung. */
  longestRunKmLast8Weeks?: number | null;
  /** Verifizierte Strava-Wettkampfergebnisse (10 km / HM) – einzige gueltige Basis fuer numerische Schwellen-/Intervallpaces! */
  raceBenchmarks?: RaceBenchmarkInput | null;
}

export interface QualityWorkoutReadinessInput {
  phase: WeekPhase;
  weekType: WeekType;
  weekNumber: number;
  totalWeeks: number;
  targetWeeklyKm: number;
  targetRunDays: number;
  history: {
    avgWeeklyRunKm4Weeks: number;
    longestRunKmLast8Weeks: number | null;
    runsLast28Days: number;
  };
  experienceLevel?: ExperienceLevel;
  raceBenchmarks?: RaceBenchmarkInput | null;
  hasElevatedLoadSignals?: boolean;
  fatigueSeverity?: 'none' | 'moderate' | 'strong';
  hasComplaint?: boolean;
  /** Optionale reale Vorwochen-Performance (aus running-coach-evaluate fuer W02–W20). */
  recentActualAvgWeeklyKm?: number | null;
  recentActualAvgRunsPerWeek?: number | null;
}

export interface QualityWorkoutReadiness {
  /** Ob Tempo- und Intervalleinheiten in dieser Woche sportmedizinisch zulaessig sind. */
  allowQualityWorkouts: boolean;
  /** Ob verlaessliche Schwellen-/Wettkampfdaten fuer feste Tempo-/Intervallpaces in min/km vorliegen. */
  hasVerifiedThresholdBasis: boolean;
  /** Konservativ aus verifizierten Wettkampfdaten abgeleitete Schwellenpace (s/km) oder null. */
  verifiedThresholdPaceSecPerKm: number | null;
  /** Klare deutsche Begruendung fuer Prompt, Validierung und Nutzerhinweis. */
  reasonDe: string;
}

/**
 * Leitet eine konservative Schwellenpace (LT2, s/km) AUSSCHLIESSLICH aus verifizierten
 * Strava-Wettkampfergebnissen (10 km oder Halbmarathon, workout_type === 1) ab.
 * Eine durchschnittliche Trainingspace (avgRunPaceSecPerKm) gilt NIEMALS als Schwellenpace!
 */
export function deriveVerifiedThresholdPaceSecPerKm(
  raceBenchmarks?: RaceBenchmarkInput | null
): number | null {
  if (!raceBenchmarks) return null;
  const candidates: number[] = [];

  if (
    typeof raceBenchmarks.recent10kTimeSec === 'number' &&
    Number.isFinite(raceBenchmarks.recent10kTimeSec) &&
    raceBenchmarks.recent10kTimeSec >= 1650 &&
    raceBenchmarks.recent10kTimeSec <= 5400
  ) {
    // 10-km-Wettkampfpace + 10 s/km entspricht konservativ ca. der 60-Min.-Schwellenpace
    candidates.push(roundTo5Sec(raceBenchmarks.recent10kTimeSec / 10 + 10));
  }

  if (
    typeof raceBenchmarks.recentHalfMarathonTimeSec === 'number' &&
    Number.isFinite(raceBenchmarks.recentHalfMarathonTimeSec) &&
    raceBenchmarks.recentHalfMarathonTimeSec >= 3600 &&
    raceBenchmarks.recentHalfMarathonTimeSec <= 12600
  ) {
    const hmPaceSec = raceBenchmarks.recentHalfMarathonTimeSec / 21.0975;
    // Fuer schnellere HM-Laeufer liegt LT2 leicht ueber HM-Pace (-5 s/km), bei > 5:00/km konservativ nahe HM-Pace
    candidates.push(roundTo5Sec(hmPaceSec <= 300 ? hmPaceSec - 5 : hmPaceSec));
  }

  if (candidates.length === 0) return null;
  // Bei mehreren Benchmarks immer den konservativeren (langsameren) Wert waehlen
  return Math.max(...candidates);
}

/**
 * Prueft deterministisch, ob Tempo- und Intervalleinheiten in einer Trainingswoche
 * sportmedizinisch und datenehrlich zulaessig sind:
 * 1. Keine Tempo-/Intervalleinheiten in Regenerations-, Wettkampf- oder Ermuedungswochen.
 * 2. In der fruehen Grundlagenphase (W01–W03 in mehrwoechigen Bloecken sowie gesamte Basisphase
 *    bei noch im Aufbau befindlicher Trainingsbasis) haben lockere aerobe Laeufe klaren Vorrang.
 * 3. Erst bei ausreichender realer Trainingsbasis & Belastungsvertraeglichkeit
 *    (>= 25 km/Wo., >= 3 Laeufe/Wo., Long Run >= 12 km) werden Qualitaetseinheiten freigegeben.
 * 4. Feste numerische Schwellen-/Intervallpaces erfordern verifizierte Wettkampfdaten – niemals
 *    blosse Ableitung aus der durchschnittlichen Strava-Trainingspace!
 */
export function evaluateQualityWorkoutReadiness(
  input: QualityWorkoutReadinessInput
): QualityWorkoutReadiness {
  const verifiedThresholdPaceSecPerKm = deriveVerifiedThresholdPaceSecPerKm(input.raceBenchmarks);
  const hasVerifiedThresholdBasis = verifiedThresholdPaceSecPerKm !== null;

  if (input.weekType === 'recovery' || input.weekType === 'race') {
    return {
      allowQualityWorkouts: false,
      hasVerifiedThresholdBasis,
      verifiedThresholdPaceSecPerKm,
      reasonDe:
        input.weekType === 'recovery'
          ? 'Regenerationswoche: bewusst keine Tempo- oder Intervalleinheiten – nur lockere aerobe Laeufe im Gespraechstempo.'
          : 'Wettkampfwoche: Fokus auf Frische und kurze lockere Shakeout-Laeufe vor dem Wettkampf.',
    };
  }

  if (
    input.hasElevatedLoadSignals ||
    input.hasComplaint ||
    input.fatigueSeverity === 'moderate' ||
    input.fatigueSeverity === 'strong'
  ) {
    return {
      allowQualityWorkouts: false,
      hasVerifiedThresholdBasis,
      verifiedThresholdPaceSecPerKm,
      reasonDe:
        'Aktuelle Ermuedungs- oder Schonungssignale: Tempo- und Intervalleinheiten werden zugunsten lockerer aerober Laeufe ausgesetzt.',
    };
  }

  if (input.targetRunDays < 3 || input.targetWeeklyKm < 25.0) {
    return {
      allowQualityWorkouts: false,
      hasVerifiedThresholdBasis,
      verifiedThresholdPaceSecPerKm,
      reasonDe: `Bei ${formatKmDeNum(input.targetWeeklyKm)} km Wochenumfang (${input.targetRunDays} Laeufe) haben lockere aerobe Laeufe im Gespraechstempo (RPE 3–4/10) Vorrang vor Tempo- oder Intervalleinheiten.`,
    };
  }

  if (input.phase === 'base' && input.totalWeeks >= 8 && input.weekNumber <= 3) {
    return {
      allowQualityWorkouts: false,
      hasVerifiedThresholdBasis,
      verifiedThresholdPaceSecPerKm,
      reasonDe:
        'Fruehe Grundlagenphase (Woche 1–3): Bewusst rein aerobe Laeufe im lockeren Gespraechstempo (RPE 3–4/10), um Sehnen, Gelenke und Lauffrequenz stabil aufzubauen.',
    };
  }

  const effectiveRecentWeeklyKm =
    typeof input.recentActualAvgWeeklyKm === 'number' && Number.isFinite(input.recentActualAvgWeeklyKm)
      ? input.recentActualAvgWeeklyKm
      : input.history.avgWeeklyRunKm4Weeks;
  const effectiveRecentRunsPerWeek =
    typeof input.recentActualAvgRunsPerWeek === 'number' &&
    Number.isFinite(input.recentActualAvgRunsPerWeek)
      ? input.recentActualAvgRunsPerWeek
      : input.history.runsLast28Days / 4;

  const hasSufficientBase =
    effectiveRecentWeeklyKm >= 25.0 &&
    effectiveRecentRunsPerWeek >= 2.75 &&
    (input.history.longestRunKmLast8Weeks ?? 0) >= 12.0;

  if (input.phase === 'base' && (input.experienceLevel === 'beginner' || !hasSufficientBase)) {
    return {
      allowQualityWorkouts: false,
      hasVerifiedThresholdBasis,
      verifiedThresholdPaceSecPerKm,
      reasonDe:
        'Grundlagenphase mit noch aufzubauender Trainingsbasis: Lockere aerobe Laeufe im Gespraechstempo (RPE 3–4/10) haben Vorrang, bevor Tempo- oder Intervalleinheiten eingesetzt werden.',
    };
  }

  if (input.weekNumber <= 2 && !hasSufficientBase) {
    return {
      allowQualityWorkouts: false,
      hasVerifiedThresholdBasis,
      verifiedThresholdPaceSecPerKm,
      reasonDe: `Aktuelle Trainingsbasis (${formatKmDeNum(effectiveRecentWeeklyKm)} km/Woche, ca. ${effectiveRecentRunsPerWeek.toFixed(1).replace('.', ',')} Laeufe/Woche) reicht fuer Tempo-/Intervalleinheiten noch nicht sicher aus – Fokus auf lockere aerobe Laeufe.`,
    };
  }

  // Bei Laufzeit-Wochen (W02–W20 mit echter Vorwochenhistorie) muss die reale Belastungsvertraeglichkeit bestaetigt sein
  if (
    typeof input.recentActualAvgWeeklyKm === 'number' &&
    typeof input.recentActualAvgRunsPerWeek === 'number' &&
    (input.recentActualAvgWeeklyKm < 22.0 || input.recentActualAvgRunsPerWeek < 2.5)
  ) {
    return {
      allowQualityWorkouts: false,
      hasVerifiedThresholdBasis,
      verifiedThresholdPaceSecPerKm,
      reasonDe: `Reale Belastungsvertraeglichkeit der Vorwochen (${formatKmDeNum(input.recentActualAvgWeeklyKm)} km/Woche, ${input.recentActualAvgRunsPerWeek.toFixed(1).replace('.', ',')} Laeufe/Woche) spricht fuer rein aerobe Grundlagenlaeufe ohne Tempo-/Intervallreize.`,
    };
  }

  return {
    allowQualityWorkouts: true,
    hasVerifiedThresholdBasis,
    verifiedThresholdPaceSecPerKm,
    reasonDe: hasVerifiedThresholdBasis
      ? 'Ausreichende Trainingsbasis und verifizierte Wettkampfdaten vorhanden: dosierte Qualitaetsreize mit datenbasierter Orientierungspace plus Gespraechstest/RPE moeglich.'
      : 'Ausreichende Trainingsbasis vorhanden, jedoch keine verifizierten Schwellen-/Wettkampfdaten: Qualitaetsreize ausschliesslich ueber Gespraechstest und subjektives Belastungsempfinden (RPE) steuern, nicht ueber die Trainings-Durchschnittspace.',
  };
}

/**
 * Leitet eine konservative, sportwissenschaftlich aerobe Zielpace-Spanne fuer lockere Laeufe aus
 * echten Strava-Laufdaten (avgRunPaceSecPerKm) ab.
 *
 * WICHTIG (Phase 10.2 & 10.7):
 * - Bei einer gemischten Strava-Durchschnittspace von 5:23 min/km (323 s/km) ergeben sich als
 *   sichere aerobe Orientierungsbereiche:
 *   * Easy (easy_run):     5:55–6:25 min/km (+32 bis +62 s/km)
 *   * Long Run (long_run): 6:00–6:30 min/km (+37 bis +67 s/km)
 *   * Recovery:            6:10–6:40 min/km (+47 bis +77 s/km)
 * - Fuer `tempo` und `intervals` wird die durchschnittliche Strava-Trainingspace NIEMALS als
 *   Schwellenpace interpretiert! Feste Tempo-/Intervallpaces werden AUSSCHLIESSLICH aus
 *   verifizierten 10-km- oder Halbmarathon-Wettkampfdaten (`aerobicContext.raceBenchmarks`)
 *   abgeleitet; fehlen diese, gibt die Funktion `null` zurueck (Steuerung ueber RPE & Gespraechstest).
 * - Eine durchschnittliche HF ueber verschiedene Laeufe gilt NIEMALS allein als Ueberlastungsbeweis.
 * - Niemals fehlende HFmax, Laktatschwellen oder individuelle HF-Zonen erfinden!
 */
export function deriveTargetPaceRangeForWorkout(
  workoutType: WorkoutType,
  avgRunPaceSecPerKm: number | null,
  targetRacePaceSecPerKm?: number | null,
  aerobicContext?: AerobicPaceContext
): ParsedPaceRange | null {
  if (!RUNNING_WORKOUT_TYPES.has(workoutType)) return null;

  const isAerobicBaseRun =
    workoutType === 'easy_run' || workoutType === 'recovery_run' || workoutType === 'long_run';

  // Bei echten zusaetzlichen Belastungs-/Ermuedungssignalen konservativer planen (+15 s/km aerob, +10 s/km Qualitaet).
  // WICHTIG: avgRunHrBpm allein loest KEINE Drosselung aus (gemischte Laeufe sind kein Ueberlastungsbeweis!).
  const hasElevatedSignals = Boolean(aerobicContext?.hasElevatedLoadSignals);

  // Tempo & Intervalle: NIEMALS aus avgRunPaceSecPerKm ableiten! Nur bei verifizierter Wettkampf-/Schwellenbasis.
  if (workoutType === 'tempo' || workoutType === 'intervals') {
    const verifiedThresholdSec = deriveVerifiedThresholdPaceSecPerKm(aerobicContext?.raceBenchmarks);
    if (verifiedThresholdSec === null) {
      return null;
    }
    const shift = hasElevatedSignals ? 10 : 0;
    const lowOffset = workoutType === 'tempo' ? -5 + shift : -20 + shift;
    const highOffset = workoutType === 'tempo' ? 10 + shift : -5 + shift;
    const minSecPerKm = Math.max(
      MIN_VALID_PACE_SEC_PER_KM,
      Math.min(MAX_VALID_PACE_SEC_PER_KM - 15, roundTo5Sec(verifiedThresholdSec + lowOffset))
    );
    const maxSecPerKm = Math.max(
      minSecPerKm + 15,
      Math.min(MAX_VALID_PACE_SEC_PER_KM, roundTo5Sec(verifiedThresholdSec + highOffset))
    );
    return {
      minSecPerKm,
      maxSecPerKm,
      midSecPerKm: Math.round((minSecPerKm + maxSecPerKm) / 2),
    };
  }

  const validAvg =
    typeof avgRunPaceSecPerKm === 'number' &&
    Number.isFinite(avgRunPaceSecPerKm) &&
    avgRunPaceSecPerKm >= MIN_VALID_PACE_SEC_PER_KM &&
    avgRunPaceSecPerKm <= MAX_VALID_PACE_SEC_PER_KM
      ? avgRunPaceSecPerKm
      : null;

  const validRace =
    typeof targetRacePaceSecPerKm === 'number' &&
    Number.isFinite(targetRacePaceSecPerKm) &&
    targetRacePaceSecPerKm >= MIN_VALID_PACE_SEC_PER_KM &&
    targetRacePaceSecPerKm <= MAX_VALID_PACE_SEC_PER_KM
      ? targetRacePaceSecPerKm
      : null;

  const anchor = validAvg ?? validRace;
  if (anchor === null) return null;

  const hasStrongMatureBase =
    !hasElevatedSignals &&
    typeof aerobicContext?.avgWeeklyRunKm4Weeks === 'number' &&
    aerobicContext.avgWeeklyRunKm4Weeks >= 38 &&
    typeof aerobicContext?.longestRunKmLast8Weeks === 'number' &&
    aerobicContext.longestRunKmLast8Weeks >= 22;

  const dynamicShift = hasElevatedSignals
    ? 15
    : hasStrongMatureBase && isAerobicBaseRun
      ? -5
      : 0;

  let lowOffset: number;
  let highOffset: number;
  switch (workoutType) {
    case 'easy_run':
      lowOffset = 32 + dynamicShift;
      highOffset = 62 + dynamicShift;
      break;
    case 'long_run':
      lowOffset = 37 + dynamicShift;
      highOffset = 67 + dynamicShift;
      break;
    case 'recovery_run':
      lowOffset = 47 + dynamicShift;
      highOffset = 77 + dynamicShift;
      break;
    default:
      return null;
  }

  const minSecPerKm = Math.max(
    MIN_VALID_PACE_SEC_PER_KM,
    Math.min(MAX_VALID_PACE_SEC_PER_KM - 15, roundTo5Sec(anchor + lowOffset))
  );
  const maxSecPerKm = Math.max(
    minSecPerKm + 15,
    Math.min(MAX_VALID_PACE_SEC_PER_KM, roundTo5Sec(anchor + highOffset))
  );

  return {
    minSecPerKm,
    maxSecPerKm,
    midSecPerKm: Math.round((minSecPerKm + maxSecPerKm) / 2),
  };
}

/**
 * Erzeugt einen verstaendlichen, datenehrlichen Belastungshinweis ueber Gespraechstest und
 * subjektives Empfinden (RPE) unter Beruecksichtigung vorhandener realer Strava-HF und Amazfit-Ruhepuls.
 * Erfindet NIEMALS HFmax, Laktatschwellen oder individuelle Herzfrequenzzonen!
 */
export function buildAerobicEffortHint(
  workoutType: WorkoutType,
  aerobicContext?: AerobicPaceContext
): string | null {
  if (!RUNNING_WORKOUT_TYPES.has(workoutType)) return null;

  const elevated = Boolean(aerobicContext?.hasElevatedLoadSignals);

  if (workoutType === 'recovery_run') {
    return `${elevated ? 'Konservativ wegen erhoehter Belastungssignale: ' : ''}Gesprächstest: ganze Sätze mühelos · RPE 2–3/10 – nach Gefühl, ohne pauschale HF-Vorgabe.`.slice(
      0,
      140
    );
  }
  if (workoutType === 'easy_run' || workoutType === 'long_run') {
    return `${elevated ? 'Konservativ wegen erhoehter Belastungssignale: ' : ''}Gesprächstest: ganze Sätze möglich · RPE 3–4/10 – ohne erfundene HF-Zonen.`.slice(
      0,
      140
    );
  }
  if (workoutType === 'tempo') {
    return `${elevated ? 'Dosiert wegen erhoehter Belastungssignale: ' : ''}Gesprächstest: kurze Sätze möglich · RPE 6–7/10 – nach Gefühl, ohne geschätzte Schwelle.`.slice(
      0,
      140
    );
  }
  return `${elevated ? 'Vorsichtig wegen erhoehter Belastungssignale: ' : ''}Gesprächstest: nur einzelne Wörter · RPE 7–8/10 – nach Körpergefühl.`.slice(
    0,
    140
  );
}

/**
 * Stellt sicher, dass jede Laufeinheit einen klaren Hinweis zu Gespraechstest UND RPE enthaelt.
 * Falls eine KI-Ausgabe nur einen knappen Hinweis ohne RPE/Gespraechstest liefert, wird der
 * datenehrliche Standardhinweis (`buildAerobicEffortHint`) verwendet.
 */
export function ensureEffortGuidanceHint(
  rawHint: string | null | undefined,
  workoutType: WorkoutType,
  aerobicContext?: AerobicPaceContext
): string | null {
  if (!RUNNING_WORKOUT_TYPES.has(workoutType)) return null;
  const trimmed = typeof rawHint === 'string' ? rawHint.trim() : '';
  const hasRpe = /\brpe\b/i.test(trimmed);
  const hasTalkTest = /(gespr[aä]chs|s[aä]tze|w[oö]rter|unterhalten)/i.test(trimmed);
  if (trimmed.length >= 16 && hasRpe && hasTalkTest) {
    return trimmed.slice(0, 140);
  }
  return buildAerobicEffortHint(workoutType, aerobicContext);
}

export interface ReconcileWorkoutMathInput {
  workoutType: WorkoutType;
  targetDistanceKm: number;
  targetDurationMin: number;
  targetPaceRange: string;
  avgRunPaceSecPerKm: number | null;
  targetRacePaceSecPerKm?: number | null;
  /** Optionale reale HF-/Ruhepuls-/Entwicklungs- und Belastungssignale fuer aerobe Pace-Kalibrierung. */
  aerobicContext?: AerobicPaceContext;
  /** Wochentyp zur Unterscheidung normaler Trainingswochen vs. kurzer Shakeouts in der Wettkampfwoche. */
  weekType?: WeekType;
  /** Kennzeichnet die eigenstaendige Wettkampfeinheit (z. B. 42,195 km Marathon), die NICHT als aerober Long Run gebremst wird. */
  isRaceSession?: boolean;
  /** Exakte Wettkampfdistanz fuer die Zeitberechnung (z. B. 42.195 km bei Marathon). */
  raceDistanceKm?: number;
}

export interface WorkoutDurationBounds {
  exactMinMin: number;
  exactMaxMin: number;
  exactMidMin: number;
  strictMinMin: number;
  strictMaxMin: number;
  recommendedMin: number;
}

/**
 * Berechnet die mathematisch exakten ganzzahligen Minutengrenzen, die vollstaendig
 * innerhalb einer gegebenen Zielpace-Spanne liegen (ohne floor/ceil-Ueberstand).
 */
export function computeWorkoutDurationBoundsMin(
  distanceKm: number,
  paceRange: ParsedPaceRange
): WorkoutDurationBounds {
  const exactMinMin = (distanceKm * paceRange.minSecPerKm) / 60;
  const exactMaxMin = (distanceKm * paceRange.maxSecPerKm) / 60;
  const exactMidMin = (distanceKm * paceRange.midSecPerKm) / 60;
  const ceilMin = Math.ceil(exactMinMin - 1e-9);
  const floorMax = Math.floor(exactMaxMin + 1e-9);

  if (ceilMin <= floorMax) {
    const strictMinMin = Math.max(10, ceilMin);
    const strictMaxMin = Math.max(strictMinMin, floorMax);
    const recommendedMin = Math.max(
      strictMinMin,
      Math.min(strictMaxMin, Math.round(exactMidMin))
    );
    return {
      exactMinMin,
      exactMaxMin,
      exactMidMin,
      strictMinMin,
      strictMaxMin,
      recommendedMin,
    };
  }

  // Sehr enge Spanne oder Einzelpace ohne ganzzahligen Wert strikt im offenen Intervall -> naechstliegende Minute
  const nearest = Math.max(10, Math.round(exactMidMin));
  return {
    exactMinMin,
    exactMaxMin,
    exactMidMin,
    strictMinMin: nearest,
    strictMaxMin: nearest,
    recommendedMin: nearest,
  };
}

export interface ReconcileWorkoutMathResult {
  targetDistanceKm: number;
  targetDurationMin: number;
  targetPaceRange: string;
  parsedPaceRange: ParsedPaceRange | null;
  wasAdjusted: boolean;
  adjustmentNotes: string[];
}

/**
 * Zentrale deterministische Konsistenz-Engine fuer Distanz, Dauer und Zielpace.
 *
 * Definition:
 * - `targetPaceRange` ist stets die angestrebte Zielpace-Spanne (z. B. "5:55–6:25 min/km").
 * - `targetDurationMin` muss mathematisch strikt innerhalb `[strictMinMin, strictMaxMin]`
 *   fuer `targetDistanceKm × Zielpace` liegen (kein floor/ceil-Ueberstand).
 * - Eigenstaendige Marathon-Wettkampfeinheiten (`isRaceSession` bzw. >= 41,5 km in weekType='race')
 *   werden exakt ueber 42,195 km gerechnet und NICHT durch normale aerobe Long-Run-Paces verlangsamt.
 * - `rest`, `strength` und `cross_training` erhalten strikt 0 km Laufdistanz und "Kein Tempo-Ziel".
 */
export function reconcileWorkoutMath(input: ReconcileWorkoutMathInput): ReconcileWorkoutMathResult {
  const notes: string[] = [];
  let wasAdjusted = false;

  if (input.workoutType === 'rest') {
    const changed =
      input.targetDistanceKm !== 0 ||
      input.targetDurationMin !== 0 ||
      input.targetPaceRange !== 'Kein Tempo-Ziel';
    return {
      targetDistanceKm: 0,
      targetDurationMin: 0,
      targetPaceRange: 'Kein Tempo-Ziel',
      parsedPaceRange: null,
      wasAdjusted: changed,
      adjustmentNotes: changed ? ['Ruhetag auf 0 km / 0 Min. normalisiert.'] : [],
    };
  }

  if (input.workoutType === 'strength' || input.workoutType === 'cross_training') {
    const safeDuration =
      Number.isFinite(input.targetDurationMin) && input.targetDurationMin >= 15
        ? Math.min(180, Math.round(input.targetDurationMin))
        : 45;
    const changed =
      input.targetDistanceKm !== 0 ||
      safeDuration !== input.targetDurationMin ||
      input.targetPaceRange !== 'Kein Tempo-Ziel';
    if (changed) {
      notes.push('Nicht-Lauf-Einheit ohne Laufdistanz und ohne Tempo-Ziel normalisiert.');
    }
    return {
      targetDistanceKm: 0,
      targetDurationMin: safeDuration,
      targetPaceRange: 'Kein Tempo-Ziel',
      parsedPaceRange: null,
      wasAdjusted: changed,
      adjustmentNotes: notes,
    };
  }

  const isMarathonRace =
    Boolean(input.isRaceSession) ||
    (input.weekType === 'race' &&
      input.workoutType === 'long_run' &&
      Number.isFinite(input.targetDistanceKm) &&
      input.targetDistanceKm >= 41.5);

  const exactRaceDistKm =
    typeof input.raceDistanceKm === 'number' && Number.isFinite(input.raceDistanceKm) && input.raceDistanceKm > 0
      ? input.raceDistanceKm
      : isMarathonRace
        ? MARATHON_EXACT_DISTANCE_KM
        : null;

  // Echte Laufeinheit: Distanz muss die lauftypabhaengige Mindestdistanz einhalten
  const minKmForWorkout = getMinRunDistanceKm(input.workoutType, input.weekType);
  let distanceKm = Number.isFinite(input.targetDistanceKm)
    ? round1(Math.max(0, Math.min(50, input.targetDistanceKm)))
    : 0;
  if (exactRaceDistKm !== null) {
    const dbRaceKm = round1(exactRaceDistKm);
    if (Math.abs(distanceKm - dbRaceKm) > 0.05) {
      distanceKm = dbRaceKm;
      wasAdjusted = true;
      notes.push(`Wettkampfdistanz exakt auf ${exactRaceDistKm === MARATHON_EXACT_DISTANCE_KM ? '42,195' : formatKmDeNum(exactRaceDistKm)} km (DB ${formatKmDeNum(dbRaceKm)} km) gesetzt.`);
    }
  } else if (distanceKm < minKmForWorkout) {
    distanceKm = minKmForWorkout;
    wasAdjusted = true;
    notes.push(
      `Laufeinheit (${input.workoutType}) unter Mindestdistanz auf ${formatKmDeNum(distanceKm)} km korrigiert.`
    );
  }

  const calcDistanceKm = exactRaceDistKm ?? distanceKm;
  const rawParsedPace = parsePaceRangeSecPerKm(input.targetPaceRange);

  let effectivePace: ParsedPaceRange | null = null;
  let effectivePaceText = input.targetPaceRange.trim();

  if (isMarathonRace) {
    // Eigenstaendige Wettkampfeinheit: NIEMALS durch aerobe Long-Run-Regeln (z. B. 6:00–6:30) verlangsamen!
    const validTargetRacePace =
      typeof input.targetRacePaceSecPerKm === 'number' &&
      Number.isFinite(input.targetRacePaceSecPerKm) &&
      input.targetRacePaceSecPerKm >= MIN_VALID_PACE_SEC_PER_KM &&
      input.targetRacePaceSecPerKm <= MAX_VALID_PACE_SEC_PER_KM
        ? Math.round(input.targetRacePaceSecPerKm)
        : null;

    const derivedRacePace: ParsedPaceRange | null =
      validTargetRacePace !== null
        ? {
            minSecPerKm: Math.max(MIN_VALID_PACE_SEC_PER_KM, validTargetRacePace - 5),
            maxSecPerKm: Math.min(MAX_VALID_PACE_SEC_PER_KM, validTargetRacePace + 5),
            midSecPerKm: validTargetRacePace,
          }
        : typeof input.avgRunPaceSecPerKm === 'number' &&
            Number.isFinite(input.avgRunPaceSecPerKm) &&
            input.avgRunPaceSecPerKm >= MIN_VALID_PACE_SEC_PER_KM &&
            input.avgRunPaceSecPerKm <= MAX_VALID_PACE_SEC_PER_KM
          ? {
              minSecPerKm: roundTo5Sec(input.avgRunPaceSecPerKm + 10),
              maxSecPerKm: roundTo5Sec(input.avgRunPaceSecPerKm + 30),
              midSecPerKm: roundTo5Sec(input.avgRunPaceSecPerKm + 20),
            }
          : null;

    const hasVerifiedRaceBasis =
      deriveVerifiedThresholdPaceSecPerKm(input.aerobicContext?.raceBenchmarks) !== null;
    const provisionalGoalSuffix =
      validTargetRacePace !== null && !hasVerifiedRaceBasis
        ? ' (vorläufige A-Ziel-Orientierung)'
        : '';

    if (
      rawParsedPace &&
      rawParsedPace.minSecPerKm >= 210 &&
      rawParsedPace.maxSecPerKm <= 540
    ) {
      // Falls eine Zielzeit gesetzt ist und Gemini trotzdem eine zu langsame aerobe Pace (> +25 s/km langsamer als Zielpace) liefert -> Zielpace verwenden
      if (
        validTargetRacePace !== null &&
        rawParsedPace.minSecPerKm > validTargetRacePace + 20
      ) {
        effectivePace = derivedRacePace;
        effectivePaceText = `${formatPaceRangeDe(derivedRacePace!.minSecPerKm, derivedRacePace!.maxSecPerKm)}${provisionalGoalSuffix}`;
        wasAdjusted = true;
        notes.push(
          `Marathon-Wettkampfpace auf ${provisionalGoalSuffix ? 'vorläufige A-Ziel-Orientierung' : 'Zielpace-Korridor'} (${effectivePaceText}) statt aerober Long-Run-Pace gesetzt.`
        );
      } else {
        effectivePace = rawParsedPace;
        effectivePaceText = `${formatPaceRangeDe(rawParsedPace.minSecPerKm, rawParsedPace.maxSecPerKm)}${provisionalGoalSuffix}`;
        if (provisionalGoalSuffix && !/vorläufig|a-ziel/i.test(input.targetPaceRange)) {
          wasAdjusted = true;
          notes.push(
            'Marathon-Zielpace mangels verifizierter Leistungsdiagnostik ausdrücklich als vorläufige A-Ziel-Orientierung gekennzeichnet.'
          );
        }
      }
    } else if (derivedRacePace) {
      effectivePace = derivedRacePace;
      effectivePaceText = `${formatPaceRangeDe(derivedRacePace.minSecPerKm, derivedRacePace.maxSecPerKm)}${provisionalGoalSuffix}`;
      wasAdjusted = true;
      notes.push(
        `${provisionalGoalSuffix ? 'Vorläufige A-Ziel-Orientierung' : 'Wettkampfpace'} (${effectivePaceText}) fuer eigenstaendige Wettkampfeinheit gesetzt.`
      );
    } else {
      effectivePace = null;
      effectivePaceText = effectivePaceText || 'Gleichmaessiges Wettkampftempo nach Koerpergefuehl';
    }
  } else {
    const derivedPace = deriveTargetPaceRangeForWorkout(
      input.workoutType,
      input.avgRunPaceSecPerKm,
      input.targetRacePaceSecPerKm,
      input.aerobicContext
    );
    const isAerobicBaseWorkout =
      input.workoutType === 'easy_run' ||
      input.workoutType === 'recovery_run' ||
      input.workoutType === 'long_run';
    const isQualityWorkout =
      input.workoutType === 'tempo' || input.workoutType === 'intervals';
    const hasVerifiedThreshold =
      deriveVerifiedThresholdPaceSecPerKm(input.aerobicContext?.raceBenchmarks) !== null;

    if (isQualityWorkout && !hasVerifiedThreshold) {
      // Ohne verifizierte 10-km- oder Halbmarathon-Wettkampfdaten NIEMALS eine feste
      // Schwellen-/Intervallpace aus der durchschnittlichen Trainingspace ableiten oder uebernehmen!
      effectivePace = null;
      const effortText =
        input.workoutType === 'tempo'
          ? 'Kontrolliert zügig (RPE 6–7/10, kurze Sätze möglich)'
          : 'Zügig nach Körpergefühl (RPE 7–8/10, einzelne Wörter möglich)';
      if (effectivePaceText !== effortText) {
        effectivePaceText = effortText;
        wasAdjusted = true;
        notes.push(
          'Intensive Zielpace mangels verifizierter Schwellen-/Wettkampfdaten auf Steuerung ueber Gespraechstest & RPE umgestellt.'
        );
      }
    } else if (rawParsedPace && derivedPace) {
      if (isAerobicBaseWorkout) {
        // ASYMMETRISCHER SCHUTZ (Phase 10.2):
        // Bewusst langsamere (ruhigere) Easy-, Recovery- und Long-Run-Paces von Gemini duerfen
        // NIEMALS wieder beschleunigt werden! Nur zu schnelle Vorgaben werden konservativ gebremst.
        const isTooFast =
          rawParsedPace.minSecPerKm < derivedPace.minSecPerKm - 10 ||
          rawParsedPace.midSecPerKm < derivedPace.midSecPerKm - 15;
        const isUnrealisticallySlow = rawParsedPace.maxSecPerKm > MAX_VALID_PACE_SEC_PER_KM;

        if (!isTooFast && !isUnrealisticallySlow) {
          effectivePace = rawParsedPace;
          effectivePaceText = formatPaceRangeDe(rawParsedPace.minSecPerKm, rawParsedPace.maxSecPerKm);
        } else {
          effectivePace = derivedPace;
          effectivePaceText = formatPaceRangeDe(derivedPace.minSecPerKm, derivedPace.maxSecPerKm);
          wasAdjusted = true;
          notes.push(
            isTooFast
              ? `Zu schnelle aerobe Zielpace konservativ auf ${effectivePaceText} angepasst.`
              : `Unplausible Zielpace auf datenbasierte Zielpace (${effectivePaceText}) angepasst.`
          );
        }
      } else {
        // Tempo / Intervalle mit verifizierter Wettkampfbasis: Plausibilitaetspruefung gegen Schwellen-Korridor
        const diffFromDerived = Math.abs(rawParsedPace.midSecPerKm - derivedPace.midSecPerKm);
        if (diffFromDerived <= 30) {
          effectivePace = rawParsedPace;
          effectivePaceText = formatPaceRangeDe(rawParsedPace.minSecPerKm, rawParsedPace.maxSecPerKm);
        } else {
          effectivePace = derivedPace;
          effectivePaceText = formatPaceRangeDe(derivedPace.minSecPerKm, derivedPace.maxSecPerKm);
          wasAdjusted = true;
          notes.push(`Unplausible Zielpace auf wettkampfbasierte Zielpace (${effectivePaceText}) angepasst.`);
        }
      }
    } else if (derivedPace) {
      effectivePace = derivedPace;
      effectivePaceText = formatPaceRangeDe(derivedPace.minSecPerKm, derivedPace.maxSecPerKm);
      if (rawParsedPace === null) {
        wasAdjusted = true;
        notes.push(`Zielpace aus echter Laufhistorie ergaenzt (${effectivePaceText}).`);
      }
    } else if (rawParsedPace) {
      effectivePace = rawParsedPace;
      effectivePaceText = formatPaceRangeDe(rawParsedPace.minSecPerKm, rawParsedPace.maxSecPerKm);
    } else {
      effectivePace = null;
      effectivePaceText = effectivePaceText || 'Lockeres Gespraechstempo';
    }
  }

  let durationMin = Number.isFinite(input.targetDurationMin)
    ? Math.round(input.targetDurationMin)
    : 0;

  if (effectivePace) {
    const bounds = computeWorkoutDurationBoundsMin(calcDistanceKm, effectivePace);
    if (durationMin < bounds.strictMinMin || durationMin > bounds.strictMaxMin) {
      durationMin = Math.min(600, bounds.recommendedMin);
      wasAdjusted = true;
      notes.push(
        `Dauer mathematisch strikt an ${exactRaceDistKm === MARATHON_EXACT_DISTANCE_KM ? '42,195' : formatKmDeNum(calcDistanceKm)} km × Zielpace (${effectivePaceText}) -> ca. ${durationMin} Min. angeglichen.`
      );
    }
  } else {
    const minReasonable = Math.max(12, Math.ceil(calcDistanceKm * 4.5));
    const maxReasonable = Math.min(600, Math.floor(calcDistanceKm * 8.0));
    const estimatedSecPerKm =
      typeof input.avgRunPaceSecPerKm === 'number' &&
      Number.isFinite(input.avgRunPaceSecPerKm) &&
      input.avgRunPaceSecPerKm >= MIN_VALID_PACE_SEC_PER_KM &&
      input.avgRunPaceSecPerKm <= MAX_VALID_PACE_SEC_PER_KM
        ? Math.max(300, Math.min(450, Math.round(input.avgRunPaceSecPerKm + 20)))
        : 372; // 6:12 min/km Default inkl. Ein-/Auslaufen
    if (durationMin < minReasonable || durationMin > maxReasonable) {
      durationMin = Math.min(
        maxReasonable,
        Math.max(minReasonable, Math.round((calcDistanceKm * estimatedSecPerKm) / 60))
      );
      wasAdjusted = true;
      notes.push(`Dauer ohne numerische Zielpace plausibel auf ca. ${durationMin} Min. korrigiert.`);
    }
  }

  return {
    targetDistanceKm: distanceKm,
    targetDurationMin: durationMin,
    targetPaceRange: effectivePaceText,
    parsedPaceRange: effectivePace,
    wasAdjusted,
    adjustmentNotes: notes,
  };
}

/**
 * Prueft, ob Distanz, Dauer und Zielpace einer Einheit mathematisch strikt widerspruchsfrei sind
 * (Dauer innerhalb der moeglichen Zeitspanne der angegebenen Zielpace ohne ±1-Min.-Aufweitung)
 * und die lauftypabhaengigen Mindestdistanzen einhalten.
 */
export function isWorkoutMathConsistent(
  session: {
    workoutType: WorkoutType;
    targetDistanceKm: number;
    targetDurationMin: number;
    targetPaceRange: string;
  },
  weekType?: WeekType,
  options?: { isRaceSession?: boolean; raceDistanceKm?: number; hasVerifiedThresholdBasis?: boolean }
): { consistent: boolean; reason?: string } {
  if (session.workoutType === 'rest') {
    if (session.targetDistanceKm !== 0 || session.targetDurationMin !== 0) {
      return { consistent: false, reason: 'Ruhetag darf weder Distanz noch Dauer > 0 enthalten.' };
    }
    return { consistent: true };
  }

  if (session.workoutType === 'strength' || session.workoutType === 'cross_training') {
    if (session.targetDistanceKm !== 0) {
      return { consistent: false, reason: `${session.workoutType} darf keine Laufdistanz (> 0 km) haben.` };
    }
    if (session.targetDurationMin < 10 || session.targetDurationMin > 240) {
      return { consistent: false, reason: `${session.workoutType} benoetigt eine realistische Dauer (10–240 Min.).` };
    }
    if (session.targetPaceRange !== 'Kein Tempo-Ziel') {
      return { consistent: false, reason: `${session.workoutType} darf keine Lauf-Zielpace haben.` };
    }
    return { consistent: true };
  }

  const isMarathonRace =
    Boolean(options?.isRaceSession) ||
    (weekType === 'race' &&
      session.workoutType === 'long_run' &&
      session.targetDistanceKm >= 41.5);
  const calcDistKm =
    typeof options?.raceDistanceKm === 'number' && options.raceDistanceKm > 0
      ? options.raceDistanceKm
      : isMarathonRace
        ? MARATHON_EXACT_DISTANCE_KM
        : session.targetDistanceKm;

  // Laufeinheit: typspezifische Mindestdistanz pruefen
  const minDistKm = getMinRunDistanceKm(session.workoutType, weekType);
  if (session.targetDistanceKm < minDistKm) {
    return {
      consistent: false,
      reason: `Laufeinheit (${session.workoutType}) ist mit ${formatKmDeNum(session.targetDistanceKm)} km zu kurz (Mindestdistanz ${formatKmDeNum(minDistKm)} km).`,
    };
  }
  const minDurationMin = weekType === 'race' ? 12 : 18;
  if (session.targetDurationMin < minDurationMin || session.targetDurationMin > 600) {
    return {
      consistent: false,
      reason: `Laufeinheit (${session.workoutType}) hat eine unplausible Dauer (${session.targetDurationMin} Min., erwartet ${minDurationMin}–600 Min.).`,
    };
  }

  const parsedPace = parsePaceRangeSecPerKm(session.targetPaceRange);
  if (
    options?.hasVerifiedThresholdBasis === false &&
    (session.workoutType === 'tempo' || session.workoutType === 'intervals') &&
    parsedPace !== null
  ) {
    return {
      consistent: false,
      reason: `Intensive Tempo-/Intervallpace (${session.targetPaceRange}) darf ohne verlaessliche Schwellen- oder Wettkampfdaten nicht als feste min/km-Vorgabe abgeleitet werden – bitte ueber Gespraechstest und RPE steuern.`,
    };
  }
  if (parsedPace) {
    const bounds = computeWorkoutDurationBoundsMin(calcDistKm, parsedPace);
    if (session.targetDurationMin < bounds.strictMinMin || session.targetDurationMin > bounds.strictMaxMin) {
      const rangeStr =
        bounds.strictMinMin === bounds.strictMaxMin
          ? `${bounds.strictMinMin} Min.`
          : `${bounds.strictMinMin}–${bounds.strictMaxMin} Min.`;
      return {
        consistent: false,
        reason: `Widerspruch zwischen ${isMarathonRace ? '42,195' : formatKmDeNum(calcDistKm)} km, ${session.targetDurationMin} Min. und Zielpace ${session.targetPaceRange} (strikt erwartet ${rangeStr}).`,
      };
    }
  } else {
    const impliedPaceSec = (session.targetDurationMin * 60) / calcDistKm;
    if (impliedPaceSec < 220 || impliedPaceSec > 540) {
      return {
        consistent: false,
        reason: `Implizierte Pace (${formatPaceMinSec(impliedPaceSec)} min/km) fuer ${formatKmDeNum(calcDistKm)} km in ${session.targetDurationMin} Min. ist unplausibel.`,
      };
    }
  }

  return { consistent: true };
}

/**
 * Zaehlt ausschliesslich echte, konkrete Laufeinheiten oberhalb der jeweiligen Mindestdistanz.
 * Krafttraining, Cross-Training, Ruhetage, 0-km- und Alibi-Laeufe werden NIEMALS als Lauftage gezaehlt.
 */
export function countConcreteRunDays(
  sessions: { workoutType: WorkoutType; targetDistanceKm: number }[],
  weekType?: WeekType
): number {
  return sessions.filter(
    (s) =>
      RUNNING_WORKOUT_TYPES.has(s.workoutType) &&
      s.targetDistanceKm >= getMinRunDistanceKm(s.workoutType, weekType)
  ).length;
}

/**
 * Prueft, ob ein Zahlenvorkommen in einem deutschen Zusammenfassungstext sich auf einen
 * historischen Durchschnitt, einen Spitzenwert, eine Einzeldistanz oder eine spaetere Woche bezieht
 * (und daher NICHT als Woche-1-Gesamtumfang gewertet werden darf).
 */
function isNonWeek1KmContext(prefixBeforeMatch: string): boolean {
  const recent = prefixBeforeMatch.slice(-60);
  // Nur den aktuellen Teilsatz vor der Zahl pruefen, damit ein frueherer Historien-Hinweis
  // (z. B. "Auf Basis deiner 16,9 km/Woche startet Woche 1 mit ...") eine spaetere Woche-1-Angabe
  // im selben Satz nicht versehentlich ausblendet.
  const clauseParts = recent.split(
    /(?:\.\s+(?=[A-ZÄÖÜ])|[;:(]|\s+–\s+|,\s+|\b(?:startet|plant|umfasst|ergibt|enthaelt|enthält)\b)/
  );
  const clause = (clauseParts[clauseParts.length - 1] ?? recent).toLowerCase();
  return /(?:spitze|spitzen|peak|maximum|max\.|basis|historie|schnitt|durchschnitt|bisher|bisherig|aktuell|letzten\s*4\s*wochen|vorwoche|langer\s*lauf|langen\s*lauf|long\s*run|laengster\s*lauf|längster\s*lauf|marathon|wettkampf|woche\s*(?:[2-9]|1\d|2\d)|ø|ueber\s*$|über\s*$|>\s*$|ab\s*$|bis\s+(?:ca\.?\s*)?$|ziel)/i.test(
    clause
  );
}

/**
 * Extrahiert alle expliziten Woche-1- bzw. Wochenumfangs-Angaben aus einem Zusammenfassungstext.
 * Ignoriert bewusst Spitzenwochen-, Historien- (Basis/Schnitt), Marathon- (42,195 km) und
 * Einzeldistanz-Nennungen (Long Run).
 */
export function extractWeeklySummaryKmClaims(text: string): number[] {
  const claims: number[] = [];
  const seenOffsets = new Set<number>();

  // 1. Explizite Phrasen (Start, Wochenumfang, Gesamtumfang, Umfang von/bei, insgesamt, Woche 1 mit/auf/bei)
  const phraseRegex =
    /(?:start(?:\s+(?:ca\.?|mit|bei|von))?|wochenumfang(?:\s+(?:von|bei|ca\.?|liegt\s+bei|betraegt|beträgt))?|gesamtumfang(?:\s+(?:von|bei|ca\.?|liegt\s+bei|betraegt|beträgt))?|(?<![a-zäöüß])umfang(?:\s+(?:von|bei|ca\.?|liegt\s+bei|betraegt|beträgt))?|insgesamt(?:\s+(?:ca\.?|auf))?|woche\s*1(?:\s+(?:mit|bei|auf|umfasst|startet\s+mit|plant|betraegt|beträgt))?(?:\s+ca\.?)?)\s+(\d{1,3}(?:[.,]\d)?)\s*km(?:\s*\/\s*(?:woche|wo\.?))?/gi;

  let m: RegExpExecArray | null;
  while ((m = phraseRegex.exec(text)) !== null) {
    const prefix = text.slice(0, m.index);
    if (isNonWeek1KmContext(prefix)) continue;
    const val = Number(m[1].replace(',', '.'));
    if (Number.isFinite(val) && val > 0 && Math.abs(val - 42.2) > 0.2) {
      const numOffset = m.index + m[0].indexOf(m[1]);
      if (!seenOffsets.has(numOffset)) {
        seenOffsets.add(numOffset);
        claims.push(round1(val));
      }
    }
  }

  // 2. Direkte Wochen-Einheiten wie "20,6 km/Woche", "20,6 km/Wo.", "20,6 km Wochenumfang"
  const unitRegex =
    /(\d{1,3}(?:[.,]\d)?)\s*km(?:\s*\/\s*(?:woche|wo\.?)|\s+(?:wochenumfang|gesamtumfang|laufumfang))/gi;
  while ((m = unitRegex.exec(text)) !== null) {
    const prefix = text.slice(0, m.index);
    if (isNonWeek1KmContext(prefix)) continue;
    const val = Number(m[1].replace(',', '.'));
    if (Number.isFinite(val) && val >= 8 && Math.abs(val - 42.2) > 0.2) {
      const numOffset = m.index;
      if (!seenOffsets.has(numOffset)) {
        seenOffsets.add(numOffset);
        claims.push(round1(val));
      }
    }
  }

  return claims;
}

/**
 * Synchronisiert widerspruechliche Woche-1-Kilometerangaben in einem KI- oder Plan-Zusammenfassungstext
 * deterministisch mit der tatsaechlichen Summe der Tagesdistanzen (actualWeeklyKm).
 * Historienwerte (z. B. "Basis 16,9 km/Wo."), Spitzenwochen ("Spitze ca. 42,7 km/Wo.") und
 * Einzeldistanzen (Long Run / 42,195 km) bleiben dabei vollstaendig unberuehrt.
 */
export function reconcileWeeklyKmTextMentions(
  text: string,
  actualWeeklyKm: number,
  expectedBlueprintKm?: number | null
): string {
  if (!text || !Number.isFinite(actualWeeklyKm) || actualWeeklyKm <= 0) {
    return text;
  }

  const formattedActual = formatKmDeNum(round1(actualWeeklyKm));
  const maxPlausibleWeek1 = Math.max(actualWeeklyKm, expectedBlueprintKm ?? actualWeeklyKm) + 5;
  let updated = text;

  const replaceMatchIfMismatch = (
    fullMatch: string,
    numStr: string,
    offset: number,
    source: string,
    onlyIfMatchesBlueprint: boolean
  ): string => {
    const prefix = source.slice(0, offset);
    if (isNonWeek1KmContext(prefix)) return fullMatch;
    const val = Number(numStr.replace(',', '.'));
    if (!Number.isFinite(val) || val < 8 || Math.abs(val - 42.2) <= 0.2) return fullMatch;
    if (Math.abs(val - actualWeeklyKm) <= 0.05) return fullMatch;
    if (val > maxPlausibleWeek1) return fullMatch;
    if (
      onlyIfMatchesBlueprint &&
      (typeof expectedBlueprintKm !== 'number' || Math.abs(val - expectedBlueprintKm) > 0.25)
    ) {
      return fullMatch;
    }
    const idx = fullMatch.indexOf(numStr);
    if (idx < 0) return fullMatch;
    return `${fullMatch.slice(0, idx)}${formattedActual}${fullMatch.slice(idx + numStr.length)}`;
  };

  // 1. Explizite Wochenumfangs-Phrasen synchronisieren
  updated = updated.replace(
    /(?:start(?:\s+(?:ca\.?|mit|bei|von))?|wochenumfang(?:\s+(?:von|bei|ca\.?|liegt\s+bei|betraegt|beträgt))?|gesamtumfang(?:\s+(?:von|bei|ca\.?|liegt\s+bei|betraegt|beträgt))?|(?<![a-zäöüß])umfang(?:\s+(?:von|bei|ca\.?|liegt\s+bei|betraegt|beträgt))?|insgesamt(?:\s+(?:ca\.?|auf))?|woche\s*1(?:\s+(?:mit|bei|auf|umfasst|startet\s+mit|plant|betraegt|beträgt))?(?:\s+ca\.?)?)\s+(\d{1,3}(?:[.,]\d)?)\s*km(?:\s*\/\s*(?:woche|wo\.?))?/gi,
    (fullMatch, numStr: string, offset: number, source: string) =>
      replaceMatchIfMismatch(fullMatch, numStr, offset, source, false)
  );

  // 2. Direkte "X km/Woche"- bzw. "X km/Wo."-Nennungen fuer Woche 1 synchronisieren
  updated = updated.replace(
    /(\d{1,3}(?:[.,]\d)?)\s*km(?:\s*\/\s*(?:woche|wo\.?)|\s+(?:wochenumfang|gesamtumfang|laufumfang))/gi,
    (fullMatch, numStr: string, offset: number, source: string) =>
      replaceMatchIfMismatch(fullMatch, numStr, offset, source, false)
  );

  // 3. Falls Gemini exakt den alten Blueprint-Zielwert (z. B. "mit 20,6 km") ohne Schluesselwort nannte
  if (
    typeof expectedBlueprintKm === 'number' &&
    Number.isFinite(expectedBlueprintKm) &&
    Math.abs(expectedBlueprintKm - actualWeeklyKm) > 0.05
  ) {
    updated = updated.replace(
      /(?:ca\.?\s*|mit\s+|auf\s+|bei\s+|von\s+)?(\d{1,3}(?:[.,]\d)?)\s*km\b/gi,
      (fullMatch, numStr: string, offset: number, source: string) =>
        replaceMatchIfMismatch(fullMatch, numStr, offset, source, true)
    );
  }

  return updated;
}

export interface PlanQualityValidationInput {
  blueprint: PeriodizationPlanBlueprint;
  profile: PeriodizationProfileInput;
  history: TrainingHistoryInput;
  unavailableMetrics: string[];
  /** Optionale verifizierte Strava-Wettkampfergebnisse (10 km / HM) fuer Schwellenpace-Pruefung. */
  raceBenchmarks?: RaceBenchmarkInput | null;
  daily: {
    workoutType: WorkoutType;
    intensity: WorkoutIntensity;
    targetDistanceKm: number;
    targetDurationMin: number;
    targetPaceRange: string;
    summary: string;
    reasoning: string[];
    dataLimitationsNote: string;
  };
  weeklyPlan: {
    summary: string;
    plannedWeeklyKm: number;
    plannedRunDays: number;
    days: {
      date: string;
      workoutType: WorkoutType;
      intensity: WorkoutIntensity;
      targetDistanceKm: number;
      targetDurationMin: number;
      targetPaceRange: string;
      notes: string;
    }[];
  };
  /** Optionaler Gesamt-Zusammenfassungstext (z. B. planRow.summary), um widerspruechliche Start-/Spitzen-km zu pruefen. */
  planSummary?: string;
}

export interface PlanQualityValidationReport {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  checks: {
    raceDateMatchesProfile: boolean;
    finalWeekContainsRace: boolean;
    marathonDistanceExact: boolean;
    weeksChronologicalAndGapless: boolean;
    weeklyKmMatchesSessions: boolean;
    mathConsistent: boolean;
    concreteRunCountMatches: boolean;
    workoutMixBalanced: boolean;
    recoveryWeeksDeloaded: boolean;
    longRunProgressionPlausible: boolean;
    taperDecreasing: boolean;
    taperEndsAtRaceDay: boolean;
    raceWeekUnambiguous: boolean;
    noAbruptVolumeJumps: boolean;
    allWeeksFeasible: boolean;
    noHiddenRecoverySpikes: boolean;
    noFabricatedMetrics: boolean;
  };
}

/**
 * Serverseitige Qualitaetsvalidierung VOR der Aktivierung eines neuen Trainingsplans (Phase 10 & 10.1).
 * Prueft alle 10+ sportlichen, mathematischen und kalendarischen Kriterien (inkl. Wettkampftag,
 * 42,195 km Marathondistanz, lueckenlose Wochen und Tapering bis zum Wettkampftag).
 * Ein ungueltiger Plan darf nicht aktiviert werden.
 */
export function validatePlanBeforeActivation(
  input: PlanQualityValidationInput
): PlanQualityValidationReport {
  const { blueprint, profile, unavailableMetrics, daily, weeklyPlan } = input;
  const errors: string[] = [];
  const warnings: string[] = [];

  const week1 = blueprint.weeks[0];
  const lastWeek = blueprint.weeks[blueprint.weeks.length - 1];
  const week1Days = week1
    ? weeklyPlan.days.filter((d) => d.date >= week1.startDate && d.date <= week1.endDate)
    : weeklyPlan.days;

  // 0a. Wettkampftag stimmt exakt mit dem Profil ueberein (kein Wettkampf ausserhalb des Plans, keine Woche danach)
  let raceDateMatchesProfile = true;
  if (blueprint.planScope === 'marathon_block' && profile.goalTargetDate) {
    if (blueprint.endDate !== profile.goalTargetDate || !lastWeek || lastWeek.endDate !== profile.goalTargetDate) {
      raceDateMatchesProfile = false;
      errors.push(
        `Planende (${blueprint.endDate}) stimmt nicht exakt mit dem Wettkampftag (${profile.goalTargetDate}) ueberein.`
      );
    }
    if (blueprint.weeks.some((w) => w.endDate > profile.goalTargetDate! || w.startDate > profile.goalTargetDate!)) {
      raceDateMatchesProfile = false;
      errors.push(
        `Der Trainingsplan enthaelt mindestens eine Woche nach dem Wettkampftag (${profile.goalTargetDate}).`
      );
    }
  }

  // 0b. Letzte Trainingswoche enthaelt den tatsaechlichen Wettkampf
  let finalWeekContainsRace = true;
  if (blueprint.planScope === 'marathon_block' && blueprint.totalWeeks >= 2) {
    if (!lastWeek || lastWeek.weekType !== 'race' || lastWeek.phase !== 'race') {
      finalWeekContainsRace = false;
      errors.push('Die letzte Trainingswoche ist nicht als Wettkampfwoche (race) markiert.');
    } else if (
      profile.goalTargetDate &&
      (profile.goalTargetDate < lastWeek.startDate || profile.goalTargetDate > lastWeek.endDate)
    ) {
      finalWeekContainsRace = false;
      errors.push(
        `Der Wettkampftag (${profile.goalTargetDate}) liegt nicht innerhalb der letzten Woche (${lastWeek.startDate} bis ${lastWeek.endDate}).`
      );
    }
  }

  // 0c. Alle Wochen sind lueckenlos, ueberschneidungsfrei und chronologisch korrekt
  let weeksChronologicalAndGapless = blueprint.weeks.length === blueprint.totalWeeks && blueprint.weeks.length > 0;
  if (!weeksChronologicalAndGapless) {
    errors.push(
      `Wochenanzahl (${blueprint.weeks.length}) entspricht nicht totalWeeks (${blueprint.totalWeeks}).`
    );
  }
  for (let i = 0; i < blueprint.weeks.length; i++) {
    const w = blueprint.weeks[i];
    if (w.weekNumber !== i + 1) {
      weeksChronologicalAndGapless = false;
      errors.push(`Wochennummerierung ist nicht fortlaufend (erwartet ${i + 1}, erhalten ${w.weekNumber}).`);
    }
    if (diffDaysIso(w.endDate, w.startDate) < 0) {
      weeksChronologicalAndGapless = false;
      errors.push(`Woche ${w.weekNumber} endet vor ihrem Startdatum (${w.startDate} – ${w.endDate}).`);
    }
    if (i > 0) {
      const prev = blueprint.weeks[i - 1];
      const gap = diffDaysIso(w.startDate, prev.endDate);
      if (gap !== 1) {
        weeksChronologicalAndGapless = false;
        errors.push(
          `Datums-Luecke oder Ueberlappung zwischen Woche ${prev.weekNumber} (bis ${prev.endDate}) und Woche ${w.weekNumber} (ab ${w.startDate}).`
        );
      }
    }
  }

  // 1. Wochenkilometer == Summe aller Tagesdistanzen & im Rahmen des Woche-1-Blueprints
  const sumAllDaysKm = round1(weeklyPlan.days.reduce((sum, d) => sum + d.targetDistanceKm, 0));
  const sumWeek1Km = round1(week1Days.reduce((sum, d) => sum + d.targetDistanceKm, 0));
  const week1MaxRunKm = round1(
    week1Days.reduce((max, d) => (d.targetDistanceKm > max ? d.targetDistanceKm : max), 0)
  );
  let weeklyKmMatchesSessions = Math.abs(sumAllDaysKm - weeklyPlan.plannedWeeklyKm) <= 0.1;
  if (!weeklyKmMatchesSessions) {
    errors.push(
      `Wochenkilometer (${formatKmDeNum(weeklyPlan.plannedWeeklyKm)} km) entsprechen nicht der Summe der Tagesdistanzen (${formatKmDeNum(sumAllDaysKm)} km).`
    );
  }
  if (week1 && week1.dayCount === 7) {
    // Strengerer Woche-1-Korridor (±0,6 km), damit keine stille Drift gegenueber Woche 2 entsteht
    const minTarget = Math.max(8, round1(week1.targetWeeklyKm - 0.6));
    const maxTarget = round1(week1.targetWeeklyKm + 0.6);
    if (sumWeek1Km < minTarget || sumWeek1Km > maxTarget) {
      weeklyKmMatchesSessions = false;
      errors.push(
        `Woche-1-Umfang (${formatKmDeNum(sumWeek1Km)} km) weicht zu stark vom sicheren Zielumfang (${formatKmDeNum(week1.targetWeeklyKm)} km) ab.`
      );
    }

    // Zusaetzlicher Konservativitaets-Schutz gegenueber realer 4-Wochen-Historie:
    // Verhindert zu aggressive Einstiegsspruenge (z. B. +34 % von 16,9 auf 22,6 km in Woche 1).
    // Phase 4.3.19 (Option 2): Ausschliesslich bei explizitem 19-Wochen-Transfer (`skippedInitialWeek === true`)
    // UND real belegten letzten 7 Tagen (`runKmLast7Days >= avgWeeklyRunKm4Weeks`, `avg >= 15 km`)
    // darf die uebernommene neue W01 bis min(runKmLast7Days, avg * 1,22) reichen – niemals darueber!
    const week1EntryCap = evaluateWeek1HistoryEntryCap(
      input.history,
      blueprint.skippedInitialWeek === true
    );
    if (week1EntryCap.applies && week1EntryCap.effectiveValidatorMaxKm !== null) {
      const maxHistoryEntryKm = week1EntryCap.effectiveValidatorMaxKm;
      if (sumWeek1Km > maxHistoryEntryKm) {
        weeklyKmMatchesSessions = false;
        errors.push(
          `Woche-1-Umfang (${formatKmDeNum(sumWeek1Km)} km) steigt gegenueber der realen 4-Wochen-Basis (${formatKmDeNum(input.history.avgWeeklyRunKm4Weeks)} km/Woche) zu stark an (max. ${formatKmDeNum(maxHistoryEntryKm)} km).`
        );
      }
    }
  }

  // 1b. Pruefen, dass Zusammenfassungen (weeklyPlan.summary & optional planSummary) keine
  //     widerspruechlichen Wochen- oder Spitzenkilometer gegenueber den tatsaechlichen Tagesdistanzen nennen!
  for (const claimedKm of extractWeeklySummaryKmClaims(weeklyPlan.summary)) {
    if (Math.abs(claimedKm - sumAllDaysKm) > 0.15) {
      weeklyKmMatchesSessions = false;
      errors.push(
        `Wochenzusammenfassung nennt ${formatKmDeNum(claimedKm)} km, die tatsaechlichen Tagesdistanzen ergeben aber ${formatKmDeNum(sumAllDaysKm)} km.`
      );
    }
  }

  if (input.planSummary) {
    for (const claimedStartKm of extractWeeklySummaryKmClaims(input.planSummary)) {
      if (Math.abs(claimedStartKm - sumWeek1Km) > 0.15) {
        weeklyKmMatchesSessions = false;
        errors.push(
          `Plan-Zusammenfassung nennt Startumfang ${formatKmDeNum(claimedStartKm)} km, die Woche-1-Tagesdistanzen ergeben aber ${formatKmDeNum(sumWeek1Km)} km.`
        );
      }
    }
    const peakMatch = /spitze(?:\s*ca\.?)?\s*(\d{1,3}(?:[.,]\d)?)\s*km/i.exec(input.planSummary);
    if (peakMatch) {
      const claimedPeakKm = round1(Number(peakMatch[1].replace(',', '.')));
      const expectedPeakKm = round1(Math.max(blueprint.peakWeeklyKm, sumWeek1Km));
      if (Number.isFinite(claimedPeakKm) && Math.abs(claimedPeakKm - expectedPeakKm) > 0.15) {
        weeklyKmMatchesSessions = false;
        errors.push(
          `Plan-Zusammenfassung nennt Spitzenumfang ${formatKmDeNum(claimedPeakKm)} km statt ${formatKmDeNum(expectedPeakKm)} km.`
        );
      }
    }
  }

  // 2. Mathematische Konsistenz (Distanz / Dauer / Zielpace & Mindestdistanzen je Lauftyp)
  //    & Einklang daily <-> Tag 0 (sofern Woche 1 heute startet)
  const week1Type = week1?.weekType;
  const week1QualityReadiness = week1
    ? evaluateQualityWorkoutReadiness({
        phase: week1.phase,
        weekType: week1.weekType,
        weekNumber: week1.weekNumber,
        totalWeeks: blueprint.totalWeeks,
        targetWeeklyKm: week1.targetWeeklyKm,
        targetRunDays: week1.targetRunDays,
        history: input.history,
        experienceLevel: profile.experienceLevel,
        raceBenchmarks: input.raceBenchmarks ?? null,
      })
    : null;
  const week1MathOptions = week1QualityReadiness
    ? { hasVerifiedThresholdBasis: week1QualityReadiness.hasVerifiedThresholdBasis }
    : undefined;

  let mathConsistent = true;
  const dailyMath = isWorkoutMathConsistent(daily, week1Type, week1MathOptions);
  if (!dailyMath.consistent) {
    mathConsistent = false;
    errors.push(`Heutige Empfehlung mathematisch inkonsistent: ${dailyMath.reason}`);
  }
  for (const day of weeklyPlan.days) {
    const check = isWorkoutMathConsistent(day, week1Type, week1MathOptions);
    if (!check.consistent) {
      mathConsistent = false;
      errors.push(`Tag ${day.date} mathematisch inkonsistent: ${check.reason}`);
    }
  }
  const day0 = weeklyPlan.days[0];
  const week1StartsAfterTransition = Boolean(blueprint.transitionPeriod);
  if (
    day0 &&
    !week1StartsAfterTransition &&
    (day0.workoutType !== daily.workoutType ||
      Math.abs(day0.targetDistanceKm - daily.targetDistanceKm) > 0.1 ||
      Math.abs(day0.targetDurationMin - daily.targetDurationMin) > 2)
  ) {
    mathConsistent = false;
    errors.push('Heutige Empfehlung (daily) und Tag 1 des Wochenplans stimmen nicht ueberein.');
  }

  // 3. Konkrete Laufanzahl entspricht Soll-Lauftagen (keine 0-km- oder Alibi-Laeufe, kein Krafttraining als Lauf)
  let concreteRunCountMatches = true;
  const concreteRunsAll = countConcreteRunDays(weeklyPlan.days, week1Type);
  const concreteRunsWeek1 = countConcreteRunDays(week1Days, week1Type);

  if (weeklyPlan.plannedRunDays !== concreteRunsAll) {
    concreteRunCountMatches = false;
    errors.push(
      `Angegebene Lauftage (${weeklyPlan.plannedRunDays}) stimmen nicht mit konkreten Laufeinheiten (${concreteRunsAll}) ueberein.`
    );
  }
  if (week1) {
    if (week1.dayCount === 7) {
      if (concreteRunsWeek1 !== week1.targetRunDays) {
        concreteRunCountMatches = false;
        errors.push(
          `Woche 1 enthaelt ${concreteRunsWeek1} echte Laufeinheiten statt der geplanten ${week1.targetRunDays} Lauftage.`
        );
      }
    } else {
      const minExpected = Math.max(1, week1.targetRunDays - 1);
      const maxExpected = Math.min(week1.dayCount, week1.targetRunDays + 1);
      if (concreteRunsWeek1 < minExpected || concreteRunsWeek1 > maxExpected) {
        concreteRunCountMatches = false;
        errors.push(
          `Verkuerzte Woche 1 (${week1.dayCount} Tage) enthaelt ${concreteRunsWeek1} statt ca. ${week1.targetRunDays} Laufeinheiten.`
        );
      }
    }
  }

  // 4. Ausgewogener Mix & keine zwei harten Tage direkt hintereinander
  let workoutMixBalanced = true;
  for (let i = 1; i < weeklyPlan.days.length; i++) {
    const prev = weeklyPlan.days[i - 1];
    const curr = weeklyPlan.days[i];
    const prevHard = isHardSession(prev.workoutType, prev.intensity);
    const currHard = isHardSession(curr.workoutType, curr.intensity);
    const prevLong = prev.workoutType === 'long_run';
    const currLong = curr.workoutType === 'long_run';
    if ((prevHard && currHard) || (prevHard && currLong) || (prevLong && currHard)) {
      workoutMixBalanced = false;
      errors.push(
        `Zwei anspruchsvolle Einheiten direkt hintereinander (${prev.date} & ${curr.date}) muessen getrennt werden.`
      );
    }
  }

  if (week1QualityReadiness && !week1QualityReadiness.allowQualityWorkouts) {
    const forbiddenQualityDays = week1Days.filter(
      (d) => d.workoutType === 'tempo' || d.workoutType === 'intervals'
    );
    if (forbiddenQualityDays.length > 0 || daily.workoutType === 'tempo' || daily.workoutType === 'intervals') {
      workoutMixBalanced = false;
      errors.push(
        `Tempo-/Intervalleinheit in Woche 1 nicht zulaessig: ${week1QualityReadiness.reasonDe}`
      );
    }
  }

  if (week1 && week1.dayCount === 7 && week1.targetRunDays >= 3) {
    const hasLongRun = week1Days.some((d) => d.workoutType === 'long_run' && d.targetDistanceKm >= 6);
    const easyOrRecCount = week1Days.filter(
      (d) =>
        (d.workoutType === 'easy_run' || d.workoutType === 'recovery_run') &&
        d.targetDistanceKm >= MIN_CONCRETE_RUN_KM
    ).length;
    const restCount = week1Days.filter((d) => d.workoutType === 'rest').length;

    if (!hasLongRun) {
      workoutMixBalanced = false;
      errors.push('Bei 3+ Lauftagen pro Woche fehlt ein echter langer Dauerlauf (long_run).');
    }
    if (easyOrRecCount < 2) {
      workoutMixBalanced = false;
      errors.push(
        'Bei 3+ Lauftagen pro Woche muessen mindestens 2 lockere Grundlagen-/Erholungslaeufe enthalten sein.'
      );
    }
    const minReqRest = week1.targetRunDays <= 3 ? 2 : 1;
    if (restCount < minReqRest && week1.targetRunDays <= 5) {
      workoutMixBalanced = false;
      errors.push(`Die Trainingswoche benoetigt mindestens ${minReqRest} vollstaendige(n) Ruhetag(e).`);
    }
  }

  // Effektive Wochenliste mit den tatsaechlich generierten Woche-1-Einheiten ueberlagern,
  // damit saemtliche Uebergaenge (insb. W01 -> W02) auf den finalen Werten geprueft werden!
  const effectiveWeeks: PlannedWeekBlueprint[] = blueprint.weeks.map((w, idx) =>
    idx === 0 && week1Days.length > 0 && sumWeek1Km > 0
      ? {
          ...w,
          targetWeeklyKm: sumWeek1Km,
          targetRunDays: concreteRunsWeek1 > 0 ? concreteRunsWeek1 : w.targetRunDays,
          targetLongRunKm: week1MaxRunKm > 0 ? week1MaxRunKm : w.targetLongRunKm,
        }
      : w
  );

  // 5. Regenerationswochen im Block tatsaechlich entlastet & keine versteckten Einzellauf-Spitzen
  let recoveryWeeksDeloaded = true;
  let noHiddenRecoverySpikes = true;
  let allWeeksFeasible = true;
  let lastBuildWeek: PlannedWeekBlueprint | null = null;
  let prevTaperWeek: PlannedWeekBlueprint | null = null;

  for (const w of effectiveWeeks) {
    // 5a. Machbarkeitspruefung fuer alle 20 Wochen vorab (Mindestdistanzen fuer alle geplanten Laeufe)
    if (w.weekType !== 'race' && w.dayCount === 7 && w.targetRunDays >= 2) {
      const minOther = getMinOtherRunsKm(
        w.targetRunDays,
        w.weekType,
        w.allowQualityWorkouts !== false
      );
      const minLr = getMinRunDistanceKm('long_run', w.weekType);
      if (w.targetWeeklyKm < minLr + minOther - 0.05) {
        allWeeksFeasible = false;
        errors.push(
          `Woche ${w.weekNumber} (${formatKmDeNum(w.targetWeeklyKm)} km bei ${w.targetRunDays} Laeufen) unterschreitet die rechnerische Mindestdistanz (${formatKmDeNum(minLr + minOther)} km).`
        );
      }
      const remainingKm = round1(w.targetWeeklyKm - w.targetLongRunKm);
      if (remainingKm < minOther - 0.05) {
        allWeeksFeasible = false;
        errors.push(
          `Woche ${w.weekNumber}: Nach Abzug des Long Runs (${formatKmDeNum(w.targetLongRunKm)} km) bleiben ${formatKmDeNum(remainingKm)} km fuer ${w.targetRunDays - 1} weitere Laeufe (mindestens ${formatKmDeNum(minOther)} km erforderlich).`
        );
      }
    }

    if (w.weekType === 'recovery' && lastBuildWeek && w.dayCount === 7 && lastBuildWeek.dayCount === 7) {
      if (w.targetWeeklyKm > lastBuildWeek.targetWeeklyKm * 0.86) {
        recoveryWeeksDeloaded = false;
        errors.push(
          `Regenerationswoche ${w.weekNumber} (${formatKmDeNum(w.targetWeeklyKm)} km) entlastet nicht ausreichend gegenueber Woche ${lastBuildWeek.weekNumber} (${formatKmDeNum(lastBuildWeek.targetWeeklyKm)} km).`
        );
      }
      if (w.targetLongRunKm > lastBuildWeek.targetLongRunKm * 0.86) {
        recoveryWeeksDeloaded = false;
        errors.push(
          `Langer Lauf in Regenerationswoche ${w.weekNumber} (${formatKmDeNum(w.targetLongRunKm)} km) ist nicht ausreichend reduziert.`
        );
      }
      // Keine versteckte Einzellauf-Spitze in Regenerationswochen!
      if (w.targetRunDays >= 2 && lastBuildWeek.targetRunDays >= 2) {
        const recOtherAvg = (w.targetWeeklyKm - w.targetLongRunKm) / (w.targetRunDays - 1);
        const buildOtherAvg =
          (lastBuildWeek.targetWeeklyKm - lastBuildWeek.targetLongRunKm) / (lastBuildWeek.targetRunDays - 1);
        if (recOtherAvg > buildOtherAvg + 0.15) {
          noHiddenRecoverySpikes = false;
          errors.push(
            `Versteckte Einzellauf-Spitze in Regenerationswoche ${w.weekNumber}: uebrige Laeufe sind im Schnitt ${formatKmDeNum(recOtherAvg)} km statt <= ${formatKmDeNum(buildOtherAvg)} km in Woche ${lastBuildWeek.weekNumber}.`
          );
        }
      }
    } else if (w.weekType === 'taper' && w.dayCount === 7) {
      if (prevTaperWeek && w.targetRunDays >= 2 && prevTaperWeek.targetRunDays >= 2) {
        const currOtherAvg = (w.targetWeeklyKm - w.targetLongRunKm) / (w.targetRunDays - 1);
        const prevOtherAvg =
          (prevTaperWeek.targetWeeklyKm - prevTaperWeek.targetLongRunKm) / (prevTaperWeek.targetRunDays - 1);
        if (currOtherAvg > prevOtherAvg + 0.15) {
          noHiddenRecoverySpikes = false;
          errors.push(
            `Tapering-Woche ${w.weekNumber} erhoeht die Einzellauf-Distanz (${formatKmDeNum(currOtherAvg)} km vs. ${formatKmDeNum(prevOtherAvg)} km in Woche ${prevTaperWeek.weekNumber}).`
          );
        }
      }
      prevTaperWeek = w;
    } else if (w.weekType === 'build' || w.weekType === 'peak') {
      lastBuildWeek = w;
    }
  }

  // 6. Long-Run-Progression & 9. Doppel-Referenz-Schutz vor abrupten Umfangsspruengen
  //    (prueft JEDE Aufbau-/Peak-Woche auf den finalen effectiveWeeks sowohl gegen die unmittelbar
  //     vorherige Kalenderwoche als auch gegen die letzte regulaere Belastungswoche!)
  let longRunProgressionPlausible = true;
  let noAbruptVolumeJumps = true;
  let prevBuild: PlannedWeekBlueprint | null = null;
  let maxTrainingLongRunKm = 0;
  let seenHmTest = false;

  for (let i = 0; i < effectiveWeeks.length; i++) {
    const w = effectiveWeeks[i];
    const prevCalendar = i > 0 ? effectiveWeeks[i - 1] : null;

    // Konsistente 50-%-Long-Run-Grenze fuer alle Nicht-Wettkampfwochen nach dem HM-Test (W15–W19)
    if (seenHmTest && w.weekType !== 'race' && w.dayCount === 7 && w.targetWeeklyKm > 0) {
      if (w.targetLongRunKm > w.targetWeeklyKm * 0.50 + 0.05) {
        longRunProgressionPlausible = false;
        errors.push(
          `Langer Lauf in Woche ${w.weekNumber} (${formatKmDeNum(w.targetLongRunKm)} km) ueberschreitet die 50-%-Grenze des Wochenumfangs (${formatKmDeNum(w.targetWeeklyKm)} km).`
        );
      }
    }

    // Taper 1 (z. B. W18) muss sich am tatsaechlich erreichten Vorwochenumfang (W17) orientieren
    if (
      w.weekType === 'taper' &&
      prevCalendar &&
      (prevCalendar.weekType === 'peak' || prevCalendar.weekType === 'build') &&
      w.dayCount === 7 &&
      prevCalendar.dayCount === 7 &&
      w.targetWeeklyKm > prevCalendar.targetWeeklyKm * 0.80 + 0.1
    ) {
      noAbruptVolumeJumps = false;
      errors.push(
        `Tapering-Woche ${w.weekNumber} (${formatKmDeNum(w.targetWeeklyKm)} km) reduziert gegenueber Vorwoche ${prevCalendar.weekNumber} (${formatKmDeNum(prevCalendar.targetWeeklyKm)} km) zu wenig.`
      );
    }

    if (w.diagnosticTest === 'half_marathon_test') {
      seenHmTest = true;
    }

    if (w.weekType === 'build' || w.weekType === 'peak') {
      maxTrainingLongRunKm = Math.max(maxTrainingLongRunKm, w.targetLongRunKm);

      // In den ersten 4 Wochen bei 4+ Lauftagen darf der Long-Run-Anteil nicht > 41 % sein
      if (
        blueprint.planScope === 'marathon_block' &&
        w.weekNumber <= 4 &&
        w.dayCount === 7 &&
        w.targetRunDays >= 4 &&
        w.targetWeeklyKm >= 18 &&
        w.targetLongRunKm > w.targetWeeklyKm * 0.415
      ) {
        longRunProgressionPlausible = false;
        errors.push(
          `Langer Lauf in Woche ${w.weekNumber} (${formatKmDeNum(w.targetLongRunKm)} km) uebersteigt 40 % des Wochenumfangs (${formatKmDeNum(w.targetWeeklyKm)} km).`
        );
      }

      // A) Vergleich gegen unmittelbar vorherige Kalenderwoche (inkl. Uebergang nach Regenerationswoche!)
      if (prevCalendar && w.dayCount === 7 && prevCalendar.dayCount === 7) {
        const calKmDelta = round1(w.targetWeeklyKm - prevCalendar.targetWeeklyKm);
        const calLrDelta = round1(w.targetLongRunKm - prevCalendar.targetLongRunKm);

        if (prevCalendar.weekType === 'recovery') {
          const maxReentryKm = Math.min(prevCalendar.targetWeeklyKm * 0.225 + 0.1, 7.1);
          if (calKmDelta > maxReentryKm) {
            noAbruptVolumeJumps = false;
            errors.push(
              `Zu großer Wiedereinstiegssprung nach Regenerationswoche (W${prevCalendar.weekNumber} -> W${w.weekNumber}: +${formatKmDeNum(calKmDelta)} km, max. +${formatKmDeNum(maxReentryKm)} km).`
            );
          }
          const maxReentryLr = Math.min(prevCalendar.targetLongRunKm * 0.24 + 0.1, 4.1);
          if (calLrDelta > maxReentryLr) {
            longRunProgressionPlausible = false;
            errors.push(
              `Zu großer Long-Run-Sprung nach Regenerationswoche (W${prevCalendar.weekNumber} -> W${w.weekNumber}: +${formatKmDeNum(calLrDelta)} km, max. +${formatKmDeNum(maxReentryLr)} km).`
            );
          }
        } else {
          // Regulaere Aufbauwoche: strikt < +10 % (ab 40 km <= +3,5 km) & Long Run <= +2,5 km / <= +15 %
          const regularMaxFactor = 1.105;
          if (w.targetWeeklyKm > prevCalendar.targetWeeklyKm * regularMaxFactor + 0.15) {
            noAbruptVolumeJumps = false;
            errors.push(
              `Abrupter Umfangssprung in Woche ${w.weekNumber} (${formatKmDeNum(prevCalendar.targetWeeklyKm)} -> ${formatKmDeNum(w.targetWeeklyKm)} km).`
            );
          }
          if (prevCalendar.targetWeeklyKm >= 40 && calKmDelta > 3.55) {
            noAbruptVolumeJumps = false;
            errors.push(
              `Umfangssteigerung ab 40 km/Woche in Woche ${w.weekNumber} ueberschreitet +3,5 km (${formatKmDeNum(prevCalendar.targetWeeklyKm)} -> ${formatKmDeNum(w.targetWeeklyKm)} km).`
            );
          }
          if (calLrDelta > 2.55 || (w.weekNumber > 2 && w.targetLongRunKm > prevCalendar.targetLongRunKm * 1.155 + 0.1)) {
            longRunProgressionPlausible = false;
            errors.push(
              `Langer Lauf springt in Woche ${w.weekNumber} gegenueber Vorwoche zu stark (${formatKmDeNum(prevCalendar.targetLongRunKm)} -> ${formatKmDeNum(w.targetLongRunKm)} km).`
            );
          }
        }
      }

      // B) Vergleich gegen letzte regulaere Belastungswoche (Regenerationswoche darf Grenzen nicht umgehen!)
      if (prevBuild && w.dayCount === 7 && prevBuild.dayCount === 7) {
        const afterRecovery = Boolean(prevCalendar && prevCalendar.weekType === 'recovery');
        if (afterRecovery) {
          if (w.targetWeeklyKm > prevBuild.targetWeeklyKm * 1.04 + 0.15) {
            noAbruptVolumeJumps = false;
            errors.push(
              `Wiedereinstieg in Woche ${w.weekNumber} (${formatKmDeNum(w.targetWeeklyKm)} km) ueberschreitet die letzte reguläre Belastungswoche ${prevBuild.weekNumber} (${formatKmDeNum(prevBuild.targetWeeklyKm)} km) zu stark.`
            );
          }
          if (w.targetLongRunKm > prevBuild.targetLongRunKm + 1.45) {
            longRunProgressionPlausible = false;
            errors.push(
              `Langer Lauf in Woche ${w.weekNumber} (${formatKmDeNum(w.targetLongRunKm)} km) springt nach Entlastung ueber die letzte Belastungswoche ${prevBuild.weekNumber} (${formatKmDeNum(prevBuild.targetLongRunKm)} km).`
            );
          }
        } else {
          const regularMaxFactor = 1.105;
          if (w.targetWeeklyKm > prevBuild.targetWeeklyKm * regularMaxFactor + 0.15) {
            noAbruptVolumeJumps = false;
            errors.push(
              `Abrupter Umfangssprung in Woche ${w.weekNumber} (${formatKmDeNum(prevBuild.targetWeeklyKm)} -> ${formatKmDeNum(w.targetWeeklyKm)} km).`
            );
          }
          if (prevBuild.targetWeeklyKm >= 40 && w.targetWeeklyKm - prevBuild.targetWeeklyKm > 3.55) {
            noAbruptVolumeJumps = false;
            errors.push(
              `Umfangssteigerung ab 40 km/Woche in Woche ${w.weekNumber} ueberschreitet +3,5 km (${formatKmDeNum(prevBuild.targetWeeklyKm)} -> ${formatKmDeNum(w.targetWeeklyKm)} km).`
            );
          }
        }
      }
      prevBuild = w;
    }
  }

  // Kein kuenstliches Erzwingen hoher Spitzenumfaenge: bei begrenzter Aufbauzeit transparent warnen!
  if (
    blueprint.planScope === 'marathon_block' &&
    profile.goalType === 'marathon' &&
    blueprint.totalWeeks >= 12 &&
    (blueprint.peakWeeklyKm < 44 || maxTrainingLongRunKm < 25)
  ) {
    warnings.push(
      `Konservativer Aufbau: Bei strikter Begrenzung aller Wochenspruenge bleibt der Spitzenumfang bei ${formatKmDeNum(blueprint.peakWeeklyKm)} km (Long Run ${formatKmDeNum(maxTrainingLongRunKm)} km).`
    );
  }

  // 7. Tapering-Wochen abnehmend & muenden nahtlos in die Wettkampfwoche / den Wettkampftag
  let taperDecreasing = true;
  let taperEndsAtRaceDay = true;
  const peakWeek = blueprint.weeks.find((w) => w.weekType === 'peak');
  const taperWeeks = blueprint.weeks.filter((w) => w.weekType === 'taper');
  const raceWeek = blueprint.weeks.find((w) => w.weekType === 'race');
  if (peakWeek && taperWeeks.length > 0) {
    if (taperWeeks[0].targetWeeklyKm >= peakWeek.targetWeeklyKm) {
      taperDecreasing = false;
      errors.push('Erste Tapering-Woche reduziert den Umfang nicht gegenueber der Spitzenwoche.');
    }
    for (let i = 1; i < taperWeeks.length; i++) {
      if (taperWeeks[i].targetWeeklyKm >= taperWeeks[i - 1].targetWeeklyKm) {
        taperDecreasing = false;
        errors.push(`Tapering-Woche ${taperWeeks[i].weekNumber} faellt nicht weiter ab.`);
      }
    }
    if (raceWeek) {
      const lastTaper = taperWeeks[taperWeeks.length - 1];
      if (diffDaysIso(raceWeek.startDate, lastTaper.endDate) !== 1) {
        taperEndsAtRaceDay = false;
        errors.push('Tapering-Phase schliesst nicht nahtlos an die Wettkampfwoche an.');
      }
      if (profile.goalTargetDate && raceWeek.endDate !== profile.goalTargetDate) {
        taperEndsAtRaceDay = false;
        errors.push('Tapering und Wettkampfwoche enden nicht am hinterlegten Wettkampftag.');
      }
    }
  }

  // 8. Wettkampfwoche eindeutig & Marathon exakt mit 42,195 km gerechnet
  let raceWeekUnambiguous = true;
  let marathonDistanceExact = true;
  if (raceWeek && profile.goalType === 'marathon') {
    const mentionsExactDistance = /42[,.]195/.test(raceWeek.focusSummary);
    const mentionsMarathon = /marathon/i.test(raceWeek.focusSummary);
    const exactRaceDistance =
      typeof raceWeek.raceDistanceKm === 'number' &&
      Math.abs(raceWeek.raceDistanceKm - MARATHON_EXACT_DISTANCE_KM) < 0.001;

    if (!exactRaceDistance || !mentionsExactDistance) {
      marathonDistanceExact = false;
      errors.push('Marathon-Wettkampf wird nicht exakt mit 42,195 km ausgewiesen.');
    }
    if (!mentionsExactDistance || !mentionsMarathon || raceWeek.targetLongRunKm < 42.2 || raceWeek.targetWeeklyKm < 42.2) {
      raceWeekUnambiguous = false;
      errors.push(
        'Wettkampfwoche weist die 42,195-km-Marathondistanz nicht eindeutig aus.'
      );
    }
  }

  // 10. Keine erfundenen Metriken (HRV, Recovery Score, nicht gesetzte Zielzeit)
  let noFabricatedMetrics = true;
  const generatedCorpus = [
    daily.summary,
    ...daily.reasoning,
    weeklyPlan.summary,
    ...weeklyPlan.days.map((d) => d.notes),
  ].join(' \n ');

  if (unavailableMetrics.includes('hrv_rmssd_ms')) {
    if (/\bhrv\b[^.\n]{0,30}\b\d{2,3}\s*ms\b/i.test(generatedCorpus)) {
      noFabricatedMetrics = false;
      errors.push('Plan nennt einen erfundenen HRV-Messwert in ms, obwohl keine HRV-Daten vorliegen.');
    }
  }
  if (unavailableMetrics.includes('recovery_score')) {
    if (/recovery[\s-]?score[^.\n]{0,25}\b\d{1,3}\s*%/i.test(generatedCorpus)) {
      noFabricatedMetrics = false;
      errors.push('Plan nennt einen erfundenen Recovery Score in %, obwohl kein Recovery Score vorliegt.');
    }
  }
  if (!blueprint.hasExplicitTargetTime && profile.goalType === 'marathon') {
    // Keine erfundene Sub-4h / konkrete Zielzeit, wenn goalTargetTimeSec === null
    const hasInventedTargetTime =
      /(?<!keine\s)(?<!ohne\s)\bzielzeit\s*(?:von\s*)?(?:unter\s*)?[234]:\d{2}|\bsub[-\s]?[34]\s*(?:h|stunden?)\b/i.test(
        generatedCorpus
      );
    if (hasInventedTargetTime) {
      noFabricatedMetrics = false;
      errors.push('Plan nennt eine erfundene Marathon-Zielzeit, obwohl im Profil keine Zielzeit hinterlegt ist.');
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    checks: {
      raceDateMatchesProfile,
      finalWeekContainsRace,
      marathonDistanceExact,
      weeksChronologicalAndGapless,
      weeklyKmMatchesSessions,
      mathConsistent,
      concreteRunCountMatches,
      workoutMixBalanced,
      recoveryWeeksDeloaded,
      longRunProgressionPlausible,
      taperDecreasing,
      taperEndsAtRaceDay,
      raceWeekUnambiguous,
      noAbruptVolumeJumps,
      allWeeksFeasible,
      noHiddenRecoverySpikes,
      noFabricatedMetrics,
    },
  };
}

// ----------------------------------------------------------------------------
// 8. Deterministische Wochen-zu-Wochen-Adaption (Phase 10.2)
//    Reagiert serverseitig auf verpasste Einheiten, komplett ausgefallene Wochen,
//    verspaeteten Strava-Sync, ungeplante Zusatzlaeufe und reale Amazfit-Ermuedung,
//    BEVOR Gemini die Tageseinheiten einer neuen Marathon-Woche plant.
// ----------------------------------------------------------------------------

export interface PreviousWeekPerformanceSummary {
  weekNumber: number;
  weekType: WeekType;
  targetWeeklyKm: number;
  targetRunDays: number;
  targetLongRunKm: number | null;
  completedRunSessions: number;
  missedSessions: number;
  uncertainPastSessions: number;
  /** Gesamte tatsaechliche Laufdistanz inkl. ungeplanter Zusatzlaeufe (km). */
  actualRunKm: number;
  unplannedRunKm: number;
  longestActualRunKm: number;
  /** Anzahl Einheiten mit hoeherer/intensiverer realer Belastung als geplant (z. B. harter Halbmarathon-Test). */
  higherLoadSessions?: number;
  /** Optionaler Wochen-Fokus aus training_plan_weeks (z. B. zur Erkennung eines Halbmarathon-Tests). */
  focusSummary?: string;
  /** Ob Strava-Sync fuer diese vergangene Woche bestaetigt aktuell ist (false -> nicht als ausgefallen werten). */
  stravaSyncConfirmed?: boolean;
}

export type NewWeekAdaptationMode =
  | 'blueprint_on_track'
  | 'sync_uncertain_hold'
  | 'single_missed_hold'
  | 'multi_missed_stepback'
  | 'missed_week_reentry'
  | 'multi_week_pause_return'
  | 'higher_actual_load_guard'
  | 'fatigue_conservative';

export interface ComputeAdaptedNewWeekInput {
  plannedWeek: {
    weekNumber: number;
    phase: WeekPhase;
    weekType: WeekType;
    targetWeeklyKm: number;
    targetRunDays: number;
    targetLongRunKm: number | null;
    focusSummary: string;
    diagnosticTest?: 'half_marathon_test' | string | null;
  };
  previousWeeks: PreviousWeekPerformanceSummary[];
  fatigueAnalysis: AmazfitFatigueAnalysis | null;
  profileNotes?: string | null;
  avgWeeklyRunKm4Weeks?: number;
  runsLast28Days?: number;
  longestRunKmLast8Weeks?: number | null;
  experienceLevel?: ExperienceLevel;
  totalWeeks?: number;
  raceBenchmarks?: RaceBenchmarkInput | null;
  /** Optionaler serverseitiger Recovery-Kontext fuer Wochenwechsel (Phase 4.3.17). */
  recovery?: CoachRecoveryContext | null;
  /** Optionale dynamische Moduswahl (Phase 4.3.17: begrenzt W15/W17 im konservativen Modus). */
  trainingMode?: MarathonTrainingModeDecision | null;
}

export interface AdaptedNewWeekTargets {
  mode: NewWeekAdaptationMode;
  targetWeeklyKm: number;
  targetRunDays: number;
  targetLongRunKm: number;
  maxAllowedWeeklyKm: number;
  maxAllowedLongRunKm: number;
  maxAllowedIntensity: 'low' | 'moderate' | 'high';
  allowQualityWorkouts: boolean;
  /** True, wenn der Lange Lauf wegen starker Ermuedung oder Beschwerden (z. B. nach HM-Test) ausgelassen werden darf/soll. */
  allowSkipLongRun?: boolean;
  wasReducedFromBlueprint: boolean;
  consecutiveMissedWeeks: number;
  focusSummary: string;
  adaptationReasonDe: string;
}

/**
 * Berechnet deterministisch die sicheren Ziel- und Obergrenzen fuer eine neu zu
 * generierende Trainingswoche (Woche 2..N) anhand der realen Vorwochen-Leistung,
 * ausgefallener Wochen/Einheiten, ungeplanter Zusatzlaeufe und realer Amazfit-Signale.
 */
export function computeAdaptedNewWeekTargets(
  input: ComputeAdaptedNewWeekInput
): AdaptedNewWeekTargets {
  const { plannedWeek, fatigueAnalysis, profileNotes, recovery = null, trainingMode = null } = input;
  const sortedPrev = [...input.previousWeeks].sort((a, b) => a.weekNumber - b.weekNumber);
  const prevWeek = sortedPrev.length > 0 ? sortedPrev[sortedPrev.length - 1] : null;
  const plannedKm = round1(Math.max(0, plannedWeek.targetWeeklyKm));
  const plannedRunDays = Math.max(1, Math.min(7, Math.round(plannedWeek.targetRunDays)));
  const plannedLongRun = round1(
    plannedWeek.targetLongRunKm && plannedWeek.targetLongRunKm > 0
      ? plannedWeek.targetLongRunKm
      : Math.max(6.5, plannedKm * 0.42)
  );

  const subjective = analyzeSubjectiveComplaintAndFatigue(profileNotes);
  const hasComplaint = subjective.hasPainOrInjury;
  const fatigueSeverity: 'none' | 'moderate' | 'strong' =
    subjective.severity === 'strong'
      ? 'strong'
      : fatigueAnalysis?.overallSeverity === 'strong'
        ? 'strong'
        : fatigueAnalysis?.overallSeverity === 'moderate' || subjective.severity === 'moderate'
          ? 'moderate'
          : 'none';

  const isPostHalfMarathonRecovery = Boolean(
    plannedWeek.weekType === 'recovery' &&
      prevWeek &&
      ((typeof prevWeek.targetLongRunKm === 'number' && prevWeek.targetLongRunKm >= 20.5) ||
        prevWeek.longestActualRunKm >= 20.0 ||
        /halbmarathon/i.test(prevWeek.focusSummary ?? '') ||
        /halbmarathon/i.test(plannedWeek.focusSummary))
  );
  const hadElevatedHalfMarathonLoad = Boolean(
    isPostHalfMarathonRecovery &&
      prevWeek &&
      ((prevWeek.higherLoadSessions ?? 0) > 0 ||
        (prevWeek.targetWeeklyKm > 0 && prevWeek.actualRunKm > prevWeek.targetWeeklyKm * 1.1) ||
        prevWeek.longestActualRunKm >= 22.0)
  );

  // Aufeinanderfolgende bestaetigt komplett ausgefallene Wochen direkt vor der neuen Woche zaehlen
  // WICHTIG: Unsicherer Strava-Sync darf NIEMALS als ausgefallene Woche gezaehlt werden!
  let consecutiveMissedWeeks = 0;
  for (let i = sortedPrev.length - 1; i >= 0; i--) {
    const w = sortedPrev[i];
    const hasSyncUncertainty =
      w.uncertainPastSessions > 0 || w.stravaSyncConfirmed === false;
    if (hasSyncUncertainty && w.missedSessions === 0 && w.actualRunKm < 2.0) {
      break;
    }
    const isConfirmedMissedWeek =
      w.actualRunKm < 2.0 && w.completedRunSessions === 0 && !hasSyncUncertainty;
    if (isConfirmedMissedWeek) {
      consecutiveMissedWeeks++;
    } else {
      break;
    }
  }

  const lastActiveWeek =
    [...sortedPrev]
      .reverse()
      .find((w) => w.actualRunKm >= 5.0 || w.completedRunSessions >= 1) ?? null;
  const lastActiveKm =
    lastActiveWeek?.actualRunKm && lastActiveWeek.actualRunKm > 0
      ? lastActiveWeek.actualRunKm
      : Math.max(0, Number(input.avgWeeklyRunKm4Weeks) || 0);

  // Sonderfall Wettkampfwoche: Wettkampfdistanz nicht kuerzen, aber Shakeout & Hinweise anpassen
  if (plannedWeek.weekType === 'race') {
    const extraHint =
      consecutiveMissedWeeks >= 2
        ? ' Achtung: Nach mehreren ausgefallenen Trainingswochen vor dem Wettkampf besonders defensiv anlaufen und Gesundheit priorisieren.'
        : fatigueSeverity === 'strong' || hasComplaint
          ? ' Aufgrund aktueller Ermuedungs-/Beschwerdesignale Vorbereitungslaeufe besonders kurz und locker halten.'
          : '';
    return {
      mode:
        consecutiveMissedWeeks >= 2
          ? 'multi_week_pause_return'
          : fatigueSeverity !== 'none' || hasComplaint
            ? 'fatigue_conservative'
            : 'blueprint_on_track',
      targetWeeklyKm: plannedKm,
      targetRunDays: plannedRunDays,
      targetLongRunKm: plannedLongRun,
      maxAllowedWeeklyKm: round1(plannedKm + 1.5),
      maxAllowedLongRunKm: round1(plannedLongRun + 0.5),
      maxAllowedIntensity: fatigueSeverity === 'strong' || hasComplaint ? 'low' : 'moderate',
      allowQualityWorkouts: false,
      wasReducedFromBlueprint: false,
      consecutiveMissedWeeks,
      focusSummary: `${plannedWeek.focusSummary}${extraHint}`.trim(),
      adaptationReasonDe:
        extraHint.trim() || 'Wettkampfwoche laut Blueprint mit Fokus auf Frische und Erholung.',
    };
  }

  let mode: NewWeekAdaptationMode = 'blueprint_on_track';
  let targetKm = plannedKm;
  let targetRunDays = plannedRunDays;
  let targetLr = plannedLongRun;
  let maxAllowedIntensity: 'low' | 'moderate' | 'high' =
    plannedWeek.weekType === 'recovery' ? 'low' : 'high';
  let allowQualityWorkouts = plannedWeek.weekType !== 'recovery';
  let allowSkipLongRun = false;
  let reasonDe = 'Vorwoche planmaessig absolviert – neue Woche folgt dem sicheren Aufbauplan.';

  if (consecutiveMissedWeeks >= 2) {
    // Mehrere komplett ausgefallene Wochen (z. B. Krankheit / lange Pause) -> sicherer Wiedereinstieg!
    mode = 'multi_week_pause_return';
    const baseCap =
      lastActiveKm > 0
        ? Math.min(plannedKm * 0.55, lastActiveKm * 0.65)
        : plannedKm * 0.50;
    targetKm = round1(Math.max(12.0, Math.min(22.0, baseCap, plannedKm)));
    targetRunDays = Math.max(2, Math.min(3, plannedRunDays));
    targetLr = round1(Math.max(6.5, Math.min(10.0, targetKm * 0.40, plannedLongRun)));
    maxAllowedIntensity = 'low';
    allowQualityWorkouts = false;
    reasonDe = `Nach ${consecutiveMissedWeeks} komplett ausgefallenen Trainingswochen wird ein sicherer Wiedereinstieg (${formatKmDeNum(targetKm)} km, max. ${targetRunDays} lockere Laeufe, Long Run ${formatKmDeNum(targetLr)} km, keine Tempo-/Intervalleinheiten) geplant. Ausgefallene Kilometer werden nicht nachgeholt.`;
  } else if (consecutiveMissedWeeks === 1) {
    // 1 komplett ausgefallene Woche -> behutsamer Rueckschritt ohne Nachholen
    mode = 'missed_week_reentry';
    const anchor =
      lastActiveKm > 0
        ? Math.min(plannedKm * 0.75, lastActiveKm * 0.80)
        : plannedKm * 0.72;
    targetKm = round1(Math.max(12.0, Math.min(plannedKm, anchor)));
    targetRunDays = Math.max(2, Math.min(plannedRunDays, Math.max(3, plannedRunDays - 1)));
    targetLr = round1(Math.max(6.5, Math.min(plannedLongRun * 0.75, targetKm * 0.46)));
    maxAllowedIntensity = 'moderate';
    allowQualityWorkouts = false;
    reasonDe = `Nach 1 ausgefallener Trainingswoche erfolgt ein kontrollierter Wiedereinstieg (${formatKmDeNum(targetKm)} km statt ${formatKmDeNum(plannedKm)} km, Long Run ${formatKmDeNum(targetLr)} km) ohne Tempo-/Intervalleinheiten und ohne Nachholen verpasster Kilometer.`;
  } else if (prevWeek && prevWeek.uncertainPastSessions > 0 && prevWeek.missedSessions === 0) {
    // Verspaeteter Strava-Sync -> niemals als verpasst abstrafen, aber keinen aggressiven Sprung erzwingen
    mode = 'sync_uncertain_hold';
    const holdKm = Math.max(prevWeek.targetWeeklyKm, prevWeek.actualRunKm);
    targetKm = round1(Math.min(plannedKm, holdKm > 0 ? holdKm : plannedKm));
    targetLr = round1(
      Math.min(plannedLongRun, prevWeek.targetLongRunKm ?? plannedLongRun)
    );
    maxAllowedIntensity = 'moderate';
    allowQualityWorkouts = plannedWeek.weekType !== 'recovery';
    reasonDe =
      'Strava-Synchronisierung fuer die Vorwoche steht teilweise noch aus: Keine falsche Strafreduktion, aber Umfang wird konservativ auf dem bisherigen Niveau gehalten, bis alle Daten vorliegen.';
  } else if (
    prevWeek &&
    (prevWeek.missedSessions >= 2 ||
      (prevWeek.targetWeeklyKm > 0 && prevWeek.actualRunKm < prevWeek.targetWeeklyKm * 0.65))
  ) {
    // Mehrere verpasste Einheiten oder < 65 % realer Umfang -> an echter Vorwochen-Leistung verankern!
    mode = 'multi_missed_stepback';
    const actualAnchor =
      prevWeek.actualRunKm >= 8.0
        ? Math.min(prevWeek.actualRunKm * 1.12, prevWeek.actualRunKm + 3.5)
        : Math.max(12.0, prevWeek.targetWeeklyKm * 0.70);
    targetKm = round1(Math.max(12.0, Math.min(plannedKm, actualAnchor)));
    const lrAnchor =
      prevWeek.longestActualRunKm >= 6.5
        ? prevWeek.longestActualRunKm + 2.0
        : plannedLongRun * 0.80;
    targetLr = round1(Math.max(6.5, Math.min(plannedLongRun, lrAnchor, targetKm * 0.48)));
    maxAllowedIntensity = 'moderate';
    allowQualityWorkouts = false;
    reasonDe = `In der Vorwoche wurden ${prevWeek.missedSessions} Einheiten verpasst (${formatKmDeNum(prevWeek.actualRunKm)} km real statt ${formatKmDeNum(prevWeek.targetWeeklyKm)} km geplant). Umfang wird an deiner tatsaechlichen Belastung (${formatKmDeNum(targetKm)} km) ausgerichtet – kein Nachholen verpasster Kilometer.`;
  } else if (prevWeek && prevWeek.missedSessions === 1) {
    // Einzelne verpasste Einheit -> Umfang stabilisieren, kein Nachholen
    mode = 'single_missed_hold';
    const holdCap = Math.max(prevWeek.actualRunKm * 1.10, prevWeek.targetWeeklyKm * 0.92);
    targetKm = round1(Math.max(12.0, Math.min(plannedKm, holdCap)));
    const lrAnchor =
      prevWeek.longestActualRunKm >= 6.5
        ? prevWeek.longestActualRunKm + 2.0
        : plannedLongRun;
    targetLr = round1(Math.max(6.5, Math.min(plannedLongRun, lrAnchor, targetKm * 0.52)));
    reasonDe = `Nach 1 verpasster Einheit in der Vorwoche (${formatKmDeNum(prevWeek.actualRunKm)} km real) wird die neue Woche stabil bei ${formatKmDeNum(targetKm)} km gehalten, ohne ausgefallene Kilometer aufzuschlagen.`;
  } else if (
    prevWeek &&
    ((prevWeek.targetWeeklyKm > 0 && prevWeek.actualRunKm > prevWeek.targetWeeklyKm * 1.15) ||
      prevWeek.unplannedRunKm >= 5.0)
  ) {
    // Ungeplante Zusatzlaeufe / hoehere reale Vorwochenbelastung -> realen Umfang mitzaehlen & Ueberlastung verhindern!
    mode = 'higher_actual_load_guard';
    const guardCap =
      prevWeek.targetWeeklyKm > 0 ? prevWeek.targetWeeklyKm * 1.04 : plannedKm;
    targetKm = round1(Math.min(plannedKm, guardCap));
    targetLr = round1(
      Math.min(plannedLongRun, (prevWeek.targetLongRunKm ?? plannedLongRun) + 1.0)
    );
    maxAllowedIntensity = 'moderate';
    reasonDe = `Die Vorwoche lag mit ${formatKmDeNum(prevWeek.actualRunKm)} km (inkl. ${formatKmDeNum(prevWeek.unplannedRunKm)} km Zusatzlaeufe) ueber dem Plan. Die neue Woche beruecksichtigt die echte Gesamtbelastung und begrenzt die Steigerung auf ${formatKmDeNum(targetKm)} km.`;
  } else if (
    prevWeek &&
    prevWeek.weekType === 'recovery' &&
    prevWeek.actualRunKm > 0 &&
    (plannedKm > prevWeek.actualRunKm * 1.205 ||
      plannedKm > prevWeek.actualRunKm + 6.05 ||
      prevWeek.actualRunKm < prevWeek.targetWeeklyKm * 0.9 ||
      (typeof prevWeek.targetLongRunKm === 'number' &&
        prevWeek.longestActualRunKm < prevWeek.targetLongRunKm - 2.0) ||
      (prevWeek.longestActualRunKm > 0 &&
        plannedLongRun >
          Math.min(prevWeek.longestActualRunKm * 1.24, prevWeek.longestActualRunKm + 3.4) + 0.1))
  ) {
    // Nach einer reduzierten Regenerationswoche (z. B. verkuerzter/ausgelassener W15-Lauf nach HM,
    // auch wenn das W15-Ziel selbst bereits reduziert gespeichert war):
    // KEIN automatisches Hochspringen zum Aufholen – relative UND absolute Begrenzung streng an
    // der tatsaechlich absolvierten Distanz (Umfang <= +20 %, Long Run <= +24 % & <= +3,4 km & <= 50 % Anteil;
    // auch bei sehr kurzem laengstem Lauf < 5,2 km KEIN Hochziehen auf 6,5 km!).
    const safeReentryKm = floor1(
      Math.min(plannedKm, prevWeek.actualRunKm * 1.20, prevWeek.actualRunKm + 6.0)
    );
    const maxLrFromActual =
      prevWeek.longestActualRunKm > 0
        ? floor1(Math.min(prevWeek.longestActualRunKm * 1.24, prevWeek.longestActualRunKm + 3.4))
        : 0;
    const safeReentryLr =
      maxLrFromActual <= 0
        ? 0
        : floor1(Math.min(plannedLongRun, maxLrFromActual, safeReentryKm * 0.50));
    if (safeReentryKm < targetKm || safeReentryLr < targetLr) {
      targetKm = Math.max(4.0, Math.min(targetKm, safeReentryKm));
      targetLr = Math.min(targetLr, safeReentryLr);
      if (maxAllowedIntensity === 'high') maxAllowedIntensity = 'moderate';
      reasonDe = `Nach reduzierter Erholungswoche (${formatKmDeNum(prevWeek.actualRunKm)} km real, laengster Lauf ${formatKmDeNum(prevWeek.longestActualRunKm)} km) wird der Umfang behutsam auf ${formatKmDeNum(targetKm)} km (laengster Lauf ${formatKmDeNum(targetLr)} km, max. 50 % Anteil) begrenzt – kein automatisches Aufholen des urspruenglichen Plans.`;
    }
  } else if (
    prevWeek &&
    (prevWeek.weekType === 'build' || prevWeek.weekType === 'peak') &&
    (plannedWeek.weekType === 'build' || plannedWeek.weekType === 'peak') &&
    prevWeek.actualRunKm >= 4.0 &&
    (plannedKm > floor1(prevWeek.actualRunKm * 1.10) + 0.001 ||
      (prevWeek.actualRunKm >= 40 && plannedKm > prevWeek.actualRunKm + 3.55) ||
      (prevWeek.longestActualRunKm > 0 &&
        plannedWeek.diagnosticTest !== 'half_marathon_test' &&
        plannedLongRun >
          Math.min(
            prevWeek.longestActualRunKm * 1.125,
            prevWeek.longestActualRunKm + 2.55,
            plannedKm * 0.50 + 0.05
          )))
  ) {
    // Kein automatisches Aufholen nach einer bereits konservativ reduzierten Aufbauwoche (z. B. reduzierte W16 -> Spitzenwoche W17):
    // Steigerung bleibt an der echten Vorwochenbelastung verankert (max. +10 % Umfang, ab 40 km max. +3,5 km, LR max. +12 % & +2,5 km & <= 50 % Anteil).
    const maxStepKm = floor1(
      Math.min(
        plannedKm,
        prevWeek.actualRunKm * 1.10,
        prevWeek.actualRunKm >= 40 ? prevWeek.actualRunKm + 3.5 : Number.POSITIVE_INFINITY
      )
    );
    const maxStepLr =
      prevWeek.longestActualRunKm > 0 && plannedWeek.diagnosticTest !== 'half_marathon_test'
        ? floor1(
            Math.min(
              plannedLongRun,
              floor1(prevWeek.longestActualRunKm * 1.12),
              prevWeek.longestActualRunKm + 2.5,
              maxStepKm * 0.50
            )
          )
        : targetLr;
    if (maxStepKm < targetKm || maxStepLr < targetLr) {
      targetKm = Math.max(4.0, Math.min(targetKm, maxStepKm));
      targetLr = Math.min(targetLr, maxStepLr);
      reasonDe = `Umfang wird an der tatsaechlichen Vorwochenbelastung (${formatKmDeNum(prevWeek.actualRunKm)} km, laengster Lauf ${formatKmDeNum(prevWeek.longestActualRunKm)} km) verankert und auf ${formatKmDeNum(targetKm)} km (laengster Lauf ${formatKmDeNum(targetLr)} km, max. 50 % Anteil) begrenzt – kein automatisches Aufholen des urspruenglichen Plans.`;
    }
  } else if (
    prevWeek &&
    plannedWeek.weekType === 'taper' &&
    (prevWeek.weekType === 'peak' || prevWeek.weekType === 'build') &&
    prevWeek.actualRunKm >= 4.0 &&
    (plannedKm > prevWeek.actualRunKm * 0.745 ||
      (prevWeek.longestActualRunKm > 0 && plannedLongRun > prevWeek.longestActualRunKm * 0.715))
  ) {
    // Tapering Phase 1 (W18) bei real reduziertem W17-Umfang:
    // Muss sich am tatsaechlich erreichten W17-Umfang orientieren (~ -26 % Umfang, ~ -29 % Long Run, <= 50 % Anteil),
    // nicht an einem hoeheren urspruenglichen Blueprint-Peak oder W14!
    const taperKmCap = floor1(Math.min(plannedKm, prevWeek.actualRunKm * 0.74));
    const taperLrCap =
      prevWeek.longestActualRunKm > 0
        ? floor1(
            Math.min(
              plannedLongRun,
              prevWeek.longestActualRunKm * 0.71,
              taperKmCap * 0.50
            )
          )
        : 0;
    if (taperKmCap < targetKm || taperLrCap < targetLr) {
      targetKm = Math.max(4.0, Math.min(targetKm, taperKmCap));
      targetLr = Math.min(targetLr, taperLrCap);
      reasonDe = `Tapering (W${plannedWeek.weekNumber}) orientiert sich am tatsaechlich erreichten Vorwochenumfang (${formatKmDeNum(prevWeek.actualRunKm)} km, laengster Lauf ${formatKmDeNum(prevWeek.longestActualRunKm)} km) und reduziert kontrolliert auf ${formatKmDeNum(targetKm)} km (Long Run ${formatKmDeNum(targetLr)} km, max. 50 % Anteil).`;
    }
  }

  // Reale Amazfit-Ermuedungssignale, tatsaechliche Halbmarathon-Nachbelastung & subjektive Beschwerden
  // als zusaetzliche Schutzschicht (niemals HRV/Recovery erfinden; Beschwerden stechen gute Wearable-Werte!)
  if (isPostHalfMarathonRecovery) {
    allowQualityWorkouts = false;
    maxAllowedIntensity = 'low';
    if (hasComplaint) {
      // Schmerzen / Beschwerden nach dem 21,1-km-Test -> betroffene Laufeinheiten (insb. Long Run) vollstaendig auslassen!
      targetLr = 0;
      allowSkipLongRun = true;
      targetRunDays = Math.min(2, plannedRunDays);
      targetKm = round1(Math.max(0, Math.min(targetKm, plannedKm * 0.35)));
      if (mode !== 'multi_week_pause_return') mode = 'fatigue_conservative';
      reasonDe = `${reasonDe} Nach dem Halbmarathon-Test liegen subjektive Schmerzen/Beschwerden vor: Langer Lauf wird vollstaendig ausgelassen und auch Mi/Fr werden reduziert bzw. ausgelassen (Regeneration hat strikten Vorrang vor dem Trainingsziel; gute Wearable-Werte erzwingen keine Belastung).`;
    } else if (fatigueSeverity === 'strong') {
      // Starke Ermuedung 7 Tage nach dem Halbmarathon -> Ruhetag statt Langem Lauf, max. sehr kurze lockere Einheiten!
      targetLr = 0;
      allowSkipLongRun = true;
      targetRunDays = Math.min(2, plannedRunDays);
      targetKm = round1(Math.max(4.0, Math.min(targetKm, plannedKm * 0.40)));
      if (mode !== 'multi_week_pause_return') mode = 'fatigue_conservative';
      reasonDe = `${reasonDe} 7 Tage nach dem Halbmarathon-Test bestehen starke Ermuedungssignale (${fatigueAnalysis?.summaryDe ?? subjective.summaryDe ?? 'hohe Beanspruchung'}): Ruhetag statt Langem Lauf und nur sehr kurze lockere Einheiten oder Ruhetage (keine Tempo-/Intervalleinheiten).`;
    } else if (fatigueSeverity === 'moderate' || hadElevatedHalfMarathonLoad) {
      // Moderate Ermuedung oder erhoehte reale Halbmarathon-Belastung -> Mi/Fr verkuerzen & Long Run 8–10 km oder Ruhetag (<= 50 % Anteil)!
      const reducedLr = floor1(Math.max(8.0, Math.min(10.0, plannedLongRun * 0.75)));
      targetKm = round1(Math.max(reducedLr * 2, Math.min(plannedKm * 0.78, reducedLr * 2)));
      targetLr = floor1(Math.min(reducedLr, targetKm * 0.50));
      allowSkipLongRun = true;
      if (mode === 'blueprint_on_track') mode = 'fatigue_conservative';
      const modCause = hadElevatedHalfMarathonLoad
        ? 'erhoehter realer Halbmarathon-Belastung in W14'
        : fatigueAnalysis?.summaryDe ?? subjective.summaryDe ?? 'moderaten Ermuedungssignalen';
      reasonDe = `${reasonDe} 7 Tage nach dem Halbmarathon-Test (${modCause}): Mi/Fr werden verkuerzt (oder als Ruhetag genommen) und der Lange Lauf auf ${formatKmDeNum(targetLr)} km (Bereich 8–10 km sehr locker, max. 50 % Anteil) reduziert oder bei Bedarf gestrichen; keine Tempo-/Intervalleinheiten.`;
    } else {
      // Gute Erholung 7 Tage nach dem Halbmarathon -> Orientierungswert 12,0 km (max. 12–14 km locker, <= 50 % Anteil)!
      targetLr = floor1(Math.min(14.0, Math.max(12.0, targetLr), targetKm * 0.50));
      reasonDe = `${reasonDe} Gute Erholung 7 Tage nach dem Halbmarathon-Test: Montag vollstaendiger Ruhetag, Mi/Fr locker nach Gefuehl und Langer Lauf bei ${formatKmDeNum(targetLr)} km (max. 12–14 km, <= 50 % Anteil, keine Tempo-/Intervalleinheiten).`;
    }
  } else if (fatigueSeverity === 'strong' || hasComplaint) {
    targetKm = round1(Math.max(12.0, targetKm * (hasComplaint ? 0.72 : 0.80)));
    targetLr = round1(
      Math.max(6.5, Math.min(targetLr * (hasComplaint ? 0.68 : 0.78), targetKm * 0.46))
    );
    if (hasComplaint) {
      allowSkipLongRun = true;
    }
    maxAllowedIntensity = 'low';
    allowQualityWorkouts = false;
    if (mode !== 'multi_week_pause_return') {
      mode = 'fatigue_conservative';
    }
    const fatigueNote = hasComplaint
      ? subjective.summaryDe || 'Beschwerde-/Schonungshinweis im Profil (Regeneration vor Trainingsziel)'
      : fatigueAnalysis?.summaryDe || subjective.summaryDe || 'deutliche Amazfit-Ermuedungssignale';
    reasonDe = `${reasonDe} Zusaetzliche Sicherheitsreduktion (${hasComplaint ? 'Regeneration vor Trainingsziel, Umfang deutlich reduziert' : '-20 % Umfang'}, nur lockere Intensitaet) wegen: ${fatigueNote}.`;
  } else if (fatigueSeverity === 'moderate') {
    targetKm = round1(Math.max(12.0, targetKm * 0.90));
    targetLr = round1(Math.max(6.5, Math.min(targetLr * 0.88, targetKm * 0.50)));
    if (maxAllowedIntensity === 'high') maxAllowedIntensity = 'moderate';
    allowQualityWorkouts = false;
    if (mode === 'blueprint_on_track') {
      mode = 'fatigue_conservative';
    }
    reasonDe = `${reasonDe} Moderates Ermuedungssignal (${fatigueAnalysis?.summaryDe ?? subjective.summaryDe ?? 'erhoehte Beanspruchung'}): Umfang vorsorglich um 10 % reduziert und ohne harte Qualitaetseinheit geplant.`;
  }

  // Fruehe Grundlagenphase & reale Trainingsbasis-Pruefung fuer Qualitaetseinheiten (W02–W20):
  // Tempo-/Intervalleinheiten erst freigeben, wenn sowohl Phase als auch reale Belastungsvertraeglichkeit passen!
  const recentConfirmedWeeks = sortedPrev.slice(-3).filter((w) => w.stravaSyncConfirmed !== false);
  const recentActualAvgWeeklyKm =
    recentConfirmedWeeks.length > 0
      ? recentConfirmedWeeks.reduce((s, w) => s + w.actualRunKm, 0) / recentConfirmedWeeks.length
      : null;
  const recentActualAvgRunsPerWeek =
    recentConfirmedWeeks.length > 0
      ? recentConfirmedWeeks.reduce((s, w) => s + w.completedRunSessions, 0) /
        recentConfirmedWeeks.length
      : null;
  const recentMaxRunKm = Math.max(
    typeof input.longestRunKmLast8Weeks === 'number' &&
      Number.isFinite(input.longestRunKmLast8Weeks)
      ? input.longestRunKmLast8Weeks
      : 0,
    ...sortedPrev.map((w) => w.longestActualRunKm || 0)
  );
  // Phase 4.3.17: Dynamischer konservativer Modus (mehrtaegige Ermuedung oder aktiver Recovery-Override)
  // begrenzt beim Wochenwechsel W15 flexibel (<= 16 km bzw. <= 14 km bei Override) und entfernt
  // Tempo-/Marathonpace-Reize fuer betroffene neue Wochen, ohne im performance-Modus Zusatzlast zu erzwingen.
  const isConservativeDynamic = Boolean(
    (trainingMode &&
      trainingMode.mode === 'conservative' &&
      (trainingMode.safetyOverrideActive || trainingMode.multiDayFatigueDetected)) ||
      recovery?.safetyOverride.active
  );
  if (isConservativeDynamic) {
    const isHardOverride = Boolean(trainingMode?.safetyOverrideActive || recovery?.safetyOverride.active);
    if (plannedWeek.weekType === 'recovery') {
      const capRecLr = isHardOverride ? 14.0 : 16.0;
      if (targetLr > capRecLr) {
        targetLr = capRecLr;
        targetKm = round1(Math.min(targetKm, Math.max(capRecLr, plannedKm * 0.92)));
      }
      maxAllowedIntensity = 'low';
      allowQualityWorkouts = false;
    } else {
      targetKm = round1(Math.min(targetKm, plannedKm * (isHardOverride ? 0.80 : 0.90)));
      targetLr = round1(Math.min(targetLr, plannedLongRun * (isHardOverride ? 0.80 : 0.88)));
      maxAllowedIntensity = isHardOverride ? 'low' : 'moderate';
      allowQualityWorkouts = false;
    }
    if (!reasonDe) {
      reasonDe = `Dynamischer konservativer Modus aktiv (${trainingMode?.reasons.join('; ') ?? 'Recovery-Schutz'}): Umfang und Intensitaet werden fuer die neue Woche schonend begrenzt.`;
    }
  }

  const qualityReadiness = evaluateQualityWorkoutReadiness({
    phase: plannedWeek.phase,
    weekType: plannedWeek.weekType,
    weekNumber: plannedWeek.weekNumber,
    totalWeeks: input.totalWeeks ?? Math.max(8, plannedWeek.weekNumber),
    targetWeeklyKm: targetKm,
    targetRunDays,
    history: {
      avgWeeklyRunKm4Weeks:
        typeof input.avgWeeklyRunKm4Weeks === 'number'
          ? input.avgWeeklyRunKm4Weeks
          : recentActualAvgWeeklyKm ?? targetKm,
      longestRunKmLast8Weeks: recentMaxRunKm > 0 ? recentMaxRunKm : targetLr,
      runsLast28Days:
        typeof input.runsLast28Days === 'number'
          ? input.runsLast28Days
          : Math.round((recentActualAvgRunsPerWeek ?? targetRunDays) * 4),
    },
    experienceLevel: input.experienceLevel,
    raceBenchmarks: input.raceBenchmarks ?? null,
    fatigueSeverity,
    hasComplaint,
    recentActualAvgWeeklyKm,
    recentActualAvgRunsPerWeek,
  });

  if (allowQualityWorkouts && !qualityReadiness.allowQualityWorkouts) {
    allowQualityWorkouts = false;
    if (maxAllowedIntensity === 'high') {
      maxAllowedIntensity = 'moderate';
    }
    reasonDe = `${reasonDe} ${qualityReadiness.reasonDe}`.trim();
  }

  const wasReducedFromBlueprint = targetKm < plannedKm - 0.2 || !allowQualityWorkouts;
  const headroomKm =
    mode === 'multi_week_pause_return' || mode === 'fatigue_conservative' ? 0.3 : 0.5;

  const focusSummary = wasReducedFromBlueprint
    ? `${plannedWeek.focusSummary} [Adaptiv angepasst: ${reasonDe}]`.slice(0, 480)
    : plannedWeek.focusSummary;

  return {
    mode,
    targetWeeklyKm: targetKm,
    targetRunDays,
    targetLongRunKm: targetLr,
    maxAllowedWeeklyKm: round1(targetKm + headroomKm),
    maxAllowedLongRunKm: targetLr <= 0 ? 0 : round1(targetLr + 0.3),
    maxAllowedIntensity,
    allowQualityWorkouts,
    ...(allowSkipLongRun ? { allowSkipLongRun: true } : {}),
    wasReducedFromBlueprint,
    consecutiveMissedWeeks,
    focusSummary,
    adaptationReasonDe: reasonDe,
  };
}

export interface EnforceableWeekDaySession {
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

/**
 * Setzt die deterministisch berechneten Wochen-Sicherheitsgrenzen (maxAllowedWeeklyKm,
 * maxAllowedLongRunKm, Intensitaet, Qualitaetseinheiten) zwingend auf die von Gemini
 * generierten Tageseinheiten einer neuen Woche durch, damit KI-Ausgaben die Regeln
 * niemals umgehen koennen.
 */
export function enforceNewWeekSafetyCaps<T extends EnforceableWeekDaySession>(params: {
  days: T[];
  adaptedTargets: AdaptedNewWeekTargets;
  avgRunPaceSecPerKm: number | null;
  targetRacePaceSecPerKm?: number | null;
  aerobicContext?: AerobicPaceContext;
  weekType: WeekType;
  raceDate?: string | null;
  goalType?: GoalType;
}): { days: T[]; wasCapped: boolean; appliedCaps: string[] } {
  const {
    adaptedTargets,
    avgRunPaceSecPerKm,
    targetRacePaceSecPerKm,
    aerobicContext,
    weekType,
    raceDate,
    goalType,
  } = params;
  const appliedCaps: string[] = [];
  let wasCapped = false;

  const isMarathonRaceDay = (d: T) =>
    weekType === 'race' &&
    (goalType === 'marathon' || d.targetDistanceKm >= 41.5) &&
    ((raceDate && d.sessionDate === raceDate) ||
      (d.workoutType === 'long_run' && d.targetDistanceKm >= 41.5));

  const intensityRank: Record<WorkoutIntensity, number> = {
    rest: 0,
    low: 1,
    moderate: 2,
    high: 3,
  };
  const maxRank = intensityRank[adaptedTargets.maxAllowedIntensity];

  const adjusted: T[] = params.days.map((day) => {
    const copy: T = { ...day };
    if (!RUNNING_WORKOUT_TYPES.has(copy.workoutType)) {
      return copy;
    }

    // Eigenstaendige Marathon-Wettkampfeinheit (42,195 km) schuetzen und exakt mit Wettkampfpace abgleichen!
    if (isMarathonRaceDay(copy)) {
      const hasVerifiedRaceBasis =
        deriveVerifiedThresholdPaceSecPerKm(aerobicContext?.raceBenchmarks) !== null;
      const isProvisionalGoalPace =
        typeof targetRacePaceSecPerKm === 'number' &&
        targetRacePaceSecPerKm > 0 &&
        !hasVerifiedRaceBasis;
      const rec = reconcileWorkoutMath({
        workoutType: 'long_run',
        targetDistanceKm: round1(MARATHON_EXACT_DISTANCE_KM),
        targetDurationMin: copy.targetDurationMin,
        targetPaceRange: copy.targetPaceRange,
        avgRunPaceSecPerKm,
        targetRacePaceSecPerKm,
        aerobicContext,
        weekType: 'race',
        isRaceSession: true,
        raceDistanceKm: MARATHON_EXACT_DISTANCE_KM,
      });
      copy.workoutType = 'long_run';
      copy.workoutTypeLabel = 'Marathon-Wettkampf (42,195 km)';
      copy.targetDistanceKm = rec.targetDistanceKm;
      copy.targetDurationMin = rec.targetDurationMin;
      copy.targetPaceRange = rec.targetPaceRange;
      if (isProvisionalGoalPace) {
        copy.targetHrHint =
          'Vorläufige A-Ziel-Orientierung (noch unbestätigt) · endgültige Wettkampfpace erst nach 10-km-Test (W10) & HM-Test (W14). Erste Hälfte kontrolliert (RPE 6–7/10).';
        const provisionalNote = `Offizielle Marathondistanz: 42,195 km (DB-Rundung 42,2 km). Pace und Dauer (ca. ${rec.targetDurationMin} Min.) sind nur rechnerische Schätzungen auf Basis des A-Ziels (keine prognostizierte Zielzeit); die verbindliche Wettkampfpace wird erst nach den Leistungsdiagnostiken (W10 & W14) festgelegt.`;
        if (!copy.notes || !/vorläufig|rechnerische Schätzung/i.test(copy.notes)) {
          copy.notes = provisionalNote.slice(0, 400);
        }
      } else if (!copy.notes || !/42[,.]195/.test(copy.notes)) {
        copy.notes = `${copy.notes ? `${copy.notes} ` : ''}Offizielle Marathondistanz: 42,195 km (DB-Rundung 42,2 km).`.slice(0, 400);
      }
      return copy;
    }

    let needsMathReconcile = false;

    // 1. Keine harten Qualitaetseinheiten bei frueher Basisphase / geringer Basis / Wiedereinstieg / Ermuedung
    if (
      !adaptedTargets.allowQualityWorkouts &&
      (copy.workoutType === 'tempo' || copy.workoutType === 'intervals')
    ) {
      copy.workoutType = 'easy_run';
      copy.workoutTypeLabel = 'Grundlagenlauf';
      copy.intensity = 'low';
      copy.title = 'Lockerer Grundlagenlauf (aerob angepasst)';
      copy.targetPaceRange = 'Lockeres Gesprächstempo';
      copy.targetHrHint = buildAerobicEffortHint('easy_run', aerobicContext);
      copy.notes = `${copy.notes ? `${copy.notes} ` : ''}Intensitätssteuerung: Bewusst locker im Gesprächstempo (RPE 3–4/10) statt Tempo-/Intervalleinheit.`.slice(
        0,
        400
      );
      wasCapped = true;
      needsMathReconcile = true;
      appliedCaps.push(`${copy.sessionDate}: Tempo/Intervalle -> lockerer Grundlagenlauf`);
    }

    // 2. Maximale Intensitaet kappen
    if (intensityRank[copy.intensity] > maxRank) {
      copy.intensity = adaptedTargets.maxAllowedIntensity;
      wasCapped = true;
      appliedCaps.push(`${copy.sessionDate}: Intensitaet auf ${adaptedTargets.maxAllowedIntensity} begrenzt`);
    }

    // 3. Long-Run-Obergrenze strikt einhalten (ausser Wettkampf in Wettkampfwoche)
    if (weekType !== 'race' && copy.workoutType === 'long_run' && adaptedTargets.maxAllowedLongRunKm <= 0) {
      copy.workoutType = 'rest';
      copy.workoutTypeLabel = 'Ruhetag';
      copy.title = 'Ruhetag (Regeneration statt Langem Lauf)';
      copy.intensity = 'rest';
      copy.targetDistanceKm = 0;
      copy.targetDurationMin = 0;
      copy.targetPaceRange = 'Kein Tempo-Ziel';
      copy.targetHrHint = null;
      copy.notes =
        'Langer Lauf wegen Beschwerden oder starker Ermüdung ausgelassen – Regeneration hat strikten Vorrang vor dem Trainingsziel.';
      wasCapped = true;
      appliedCaps.push(`${copy.sessionDate}: Long Run wegen Beschwerden/Ermuedung durch Ruhetag ersetzt`);
      return copy;
    }
    if (
      weekType !== 'race' &&
      copy.workoutType === 'long_run' &&
      copy.targetDistanceKm > adaptedTargets.maxAllowedLongRunKm
    ) {
      const beforeKm = copy.targetDistanceKm;
      const minLr = getMinRunDistanceKm('long_run', weekType);
      if (adaptedTargets.maxAllowedLongRunKm < minLr) {
        // Randfall nach stark reduzierter Vorwoche (z. B. laengster Lauf < 5,2 km):
        // NICHT starr auf 6,5 km hochziehen, sondern als kurzen lockeren Grundlagenlauf im relativen Limit belassen!
        copy.workoutType = 'easy_run';
        copy.workoutTypeLabel = 'Grundlagenlauf';
        copy.title = 'Kurzer lockerer Grundlagenlauf (behutsamer Wiedereinstieg)';
        copy.intensity = 'low';
        copy.targetDistanceKm = round1(
          Math.max(
            Math.min(getMinRunDistanceKm('easy_run', weekType), adaptedTargets.maxAllowedLongRunKm),
            Math.min(adaptedTargets.targetLongRunKm, adaptedTargets.maxAllowedLongRunKm)
          )
        );
        copy.targetHrHint = buildAerobicEffortHint('easy_run', aerobicContext);
      } else {
        copy.targetDistanceKm = Math.max(minLr, adaptedTargets.maxAllowedLongRunKm);
      }
      wasCapped = true;
      needsMathReconcile = true;
      appliedCaps.push(
        `${copy.sessionDate}: Long Run von ${formatKmDeNum(beforeKm)} km auf ${formatKmDeNum(copy.targetDistanceKm)} km begrenzt`
      );
    }

    // 3b. Intensive Zielpace ohne verifizierte Wettkampfbasis darf nie als feste min/km-Vorgabe durchschluepfen
    if (
      (copy.workoutType === 'tempo' || copy.workoutType === 'intervals') &&
      deriveVerifiedThresholdPaceSecPerKm(aerobicContext?.raceBenchmarks) === null &&
      parsePaceRangeSecPerKm(copy.targetPaceRange) !== null
    ) {
      needsMathReconcile = true;
      wasCapped = true;
      appliedCaps.push(`${copy.sessionDate}: Schwellenpace ohne Wettkampfdaten -> Steuerung ueber RPE & Gespraechstest`);
    }

    if (needsMathReconcile) {
      const rec = reconcileWorkoutMath({
        workoutType: copy.workoutType,
        targetDistanceKm: copy.targetDistanceKm,
        targetDurationMin: copy.targetDurationMin,
        targetPaceRange: copy.targetPaceRange,
        avgRunPaceSecPerKm,
        targetRacePaceSecPerKm,
        aerobicContext,
        weekType,
      });
      copy.targetDistanceKm = rec.targetDistanceKm;
      copy.targetDurationMin = rec.targetDurationMin;
      copy.targetPaceRange = rec.targetPaceRange;
    }

    copy.targetHrHint = ensureEffortGuidanceHint(copy.targetHrHint, copy.workoutType, aerobicContext);

    return copy;
  });

  // 4. Gesamt-Wochenkilometer fuer Nicht-Wettkampfwochen strikt synchronisieren (Overflow kappen & Unterdeckung abgleichen)
  if (weekType !== 'race') {
    const sumRunKm = () =>
      round1(
        adjusted.reduce(
          (sum, d) => sum + (RUNNING_WORKOUT_TYPES.has(d.workoutType) ? d.targetDistanceKm : 0),
          0
        )
      );

    let totalKm = sumRunKm();
    if (totalKm > adaptedTargets.maxAllowedWeeklyKm) {
      const scale = adaptedTargets.targetWeeklyKm / totalKm;
      for (const day of adjusted) {
        if (!RUNNING_WORKOUT_TYPES.has(day.workoutType)) continue;
        const minKm = getMinRunDistanceKm(day.workoutType, weekType);
        const scaled = round1(Math.max(minKm, day.targetDistanceKm * scale));
        const capped =
          day.workoutType === 'long_run'
            ? Math.min(scaled, adaptedTargets.maxAllowedLongRunKm)
            : scaled;
        if (capped < day.targetDistanceKm) {
          day.targetDistanceKm = capped;
          const rec = reconcileWorkoutMath({
            workoutType: day.workoutType,
            targetDistanceKm: day.targetDistanceKm,
            targetDurationMin: day.targetDurationMin,
            targetPaceRange: day.targetPaceRange,
            avgRunPaceSecPerKm,
            targetRacePaceSecPerKm,
            aerobicContext,
            weekType,
          });
          day.targetDistanceKm = rec.targetDistanceKm;
          day.targetDurationMin = rec.targetDurationMin;
          day.targetPaceRange = rec.targetPaceRange;
        }
      }

      // Falls Summe der Mindestdistanzen immer noch ueber dem Cap liegt (z. B. 4 Laeufe bei 14 km Wiedereinstieg),
      // die kuerzeste Nicht-Long-Run-Einheit sauber in einen Ruhetag umwandeln!
      totalKm = sumRunKm();
      while (totalKm > adaptedTargets.maxAllowedWeeklyKm) {
        const removable = adjusted
          .filter((d) => RUNNING_WORKOUT_TYPES.has(d.workoutType) && d.workoutType !== 'long_run')
          .sort((a, b) => a.targetDistanceKm - b.targetDistanceKm)[0];
        if (!removable) break;
        removable.workoutType = 'rest';
        removable.workoutTypeLabel = 'Ruhetag';
        removable.intensity = 'rest';
        removable.title = 'Ruhetag (Belastungsschutz)';
        removable.targetDistanceKm = 0;
        removable.targetDurationMin = 0;
        removable.targetPaceRange = 'Kein Tempo-Ziel';
        removable.notes =
          'Zur Einhaltung des sicheren Wochenumfangs in einen vollstaendigen Ruhetag geaendert.';
        appliedCaps.push(`${removable.sessionDate}: Zusatzlauf -> Ruhetag (Wochencap)`);
        totalKm = sumRunKm();
      }

      wasCapped = true;
      appliedCaps.push(
        `Wochenumfang auf ${formatKmDeNum(sumRunKm())} km (max. ${formatKmDeNum(adaptedTargets.maxAllowedWeeklyKm)} km) begrenzt`
      );
    }
  } else {
    // Wettkampfwoche: Shakeout-Vorbereitungslaeufe (ohne Marathon) begrenzen, falls sie das Shakeout-Budget ueberschreiten
    const nonRaceRuns = adjusted.filter(
      (d) => RUNNING_WORKOUT_TYPES.has(d.workoutType) && !isMarathonRaceDay(d)
    );
    const hasMarathon = adjusted.some((d) => isMarathonRaceDay(d));
    if (hasMarathon && nonRaceRuns.length > 0) {
      const targetPreRaceKm = Math.max(
        5.0,
        round1(adaptedTargets.targetWeeklyKm - MARATHON_EXACT_DISTANCE_KM)
      );
      const currentPreRaceKm = round1(
        nonRaceRuns.reduce((sum, d) => sum + d.targetDistanceKm, 0)
      );
      if (currentPreRaceKm > targetPreRaceKm + 1.0) {
        const scale = targetPreRaceKm / currentPreRaceKm;
        for (const day of nonRaceRuns) {
          const minKm = getMinRunDistanceKm(day.workoutType, 'race');
          const nextKm = round1(Math.max(minKm, day.targetDistanceKm * scale));
          if (nextKm < day.targetDistanceKm) {
            day.targetDistanceKm = nextKm;
            const rec = reconcileWorkoutMath({
              workoutType: day.workoutType,
              targetDistanceKm: day.targetDistanceKm,
              targetDurationMin: day.targetDurationMin,
              targetPaceRange: day.targetPaceRange,
              avgRunPaceSecPerKm,
              targetRacePaceSecPerKm,
              weekType: 'race',
            });
            day.targetDistanceKm = rec.targetDistanceKm;
            day.targetDurationMin = rec.targetDurationMin;
            day.targetPaceRange = rec.targetPaceRange;
          }
        }
        wasCapped = true;
        appliedCaps.push(
          `Wettkampfwoche: Vorbereitungslaeufe auf ${formatKmDeNum(round1(nonRaceRuns.reduce((s, d) => s + d.targetDistanceKm, 0)))} km begrenzt`
        );
      }
    }
  }

  return { days: adjusted, wasCapped, appliedCaps };
}

// ----------------------------------------------------------------------------
// 9. Sportwissenschaftliche A-/B-/C-Marathon-Zielbewertung (Phase 10.2)
//    Bewertet ein gesetztes ambitioniertes A-Ziel (z. B. 3:50:00 / 5:27 min/km)
//    ausschliesslich anhand echter Strava- & Amazfit-Daten, leitet ein
//    realistisches B-Ziel und gesundes C-Ziel ab und steuert Marathontempo-Reize.
// ----------------------------------------------------------------------------

export type AGoalReadinessStatus =
  | 'on_track'
  | 'ambitious_watch'
  | 'currently_unrealistic';

export type AGoalRecommendationAction =
  | 'keep'
  | 'keep_as_stretch_goal'
  | 'adjust'
  | 'defer';

export const STRAVA_RACE_WORKOUT_TYPE = 1;
export const RACE_BENCHMARK_LOOKBACK_DAYS = 24 * 7; // 24 Wochen = 168 Tage

export interface StravaRaceCandidateActivity {
  activityDate: string; // YYYY-MM-DD (Europe/Vienna)
  sportType: string;
  activityCategory: 'running' | 'strength' | 'other';
  distanceM: number;
  elapsedTimeSec: number;
  isManual: boolean;
  trainer: boolean;
  /** Strava workout_type aus raw_summary (ausschliesslich 1 = Wettkampf/Race!). */
  workoutType: number | null;
}

export interface RaceBenchmarkInput {
  /** Aktuelles 10-km-Wettkampfergebnis in Sekunden (nur verifiziert: Strava workout_type === 1, elapsed_time_sec). */
  recent10kTimeSec?: number | null;
  /** Datum (YYYY-MM-DD) des beruecksichtigten 10-km-Wettkampfs. */
  recent10kDate?: string | null;
  /** Aktuelles Halbmarathon-Wettkampfergebnis in Sekunden (nur verifiziert: Strava workout_type === 1, elapsed_time_sec). */
  recentHalfMarathonTimeSec?: number | null;
  /** Datum (YYYY-MM-DD) des beruecksichtigten Halbmarathon-Wettkampfs. */
  recentHalfMarathonDate?: string | null;
}

/**
 * Liest Stravas offizielles workout_type-Feld sicher aus raw_summary (jsonb) aus.
 */
export function parseStravaWorkoutTypeFromRawSummary(rawSummary: unknown): number | null {
  if (!rawSummary || typeof rawSummary !== 'object' || Array.isArray(rawSummary)) {
    return null;
  }
  const val = (rawSummary as Record<string, unknown>).workout_type;
  if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 99) {
    return val;
  }
  return null;
}

/**
 * Extrahiert ausschliesslich verifizierte 10-km- und Halbmarathon-Wettkampfergebnisse aus Strava-Aktivitaeten.
 *
 * STRENGE REGELN (Phase 10.2 Variante B):
 * - Nur workout_type === 1 (Strava-Wettkampf / Race) — normale Trainingslaeufe zaehlen NIEMALS!
 * - Nur Laufaktivitaeten (activityCategory === 'running').
 * - Keine Laufband- oder virtuellen Laeufe (trainer === false, kein Treadmill/VirtualRun).
 * - Keine manuellen Eintraege ohne GPS-Aufzeichnung (isManual === false).
 * - Distanzkorridor: 10 km = 9,8–10,4 km (9800–10400 m), Halbmarathon = 20,8–21,6 km (20800–21600 m).
 * - Wettkampfzeit immer aus elapsed_time_sec (nicht moving_time_sec).
 * - Aktualitaet: maximal 24 Wochen (168 Tage) alt gegenueber todayVienna.
 */
export function extractVerifiedRaceBenchmarks(
  activities: StravaRaceCandidateActivity[],
  todayVienna: string
): RaceBenchmarkInput {
  let best10k: { date: string; timeSec: number } | null = null;
  let bestHm: { date: string; timeSec: number } | null = null;

  for (const act of activities) {
    if (act.workoutType !== STRAVA_RACE_WORKOUT_TYPE) continue;
    if (act.activityCategory !== 'running') continue;
    if (act.trainer || act.isManual) continue;

    const sportKey = act.sportType.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    if (sportKey.includes('treadmill') || sportKey.includes('virtualrun')) continue;

    const daysAgo = diffDaysIso(todayVienna, act.activityDate);
    if (daysAgo < 0 || daysAgo > RACE_BENCHMARK_LOOKBACK_DAYS) continue;

    const distM = Number(act.distanceM);
    const elapsedSec = Math.round(Number(act.elapsedTimeSec));
    if (!Number.isFinite(distM) || !Number.isFinite(elapsedSec) || elapsedSec <= 0) continue;

    // 10-km-Wettkampf: 9,8–10,4 km und plausible Gesamtzeit (27:30–90:00)
    if (distM >= 9800 && distM <= 10400 && elapsedSec >= 1650 && elapsedSec <= 5400) {
      if (
        !best10k ||
        act.activityDate > best10k.date ||
        (act.activityDate === best10k.date && elapsedSec < best10k.timeSec)
      ) {
        best10k = { date: act.activityDate, timeSec: elapsedSec };
      }
    }

    // Halbmarathon-Wettkampf: 20,8–21,6 km und plausible Gesamtzeit (1:00:00–3:30:00)
    if (distM >= 20800 && distM <= 21600 && elapsedSec >= 3600 && elapsedSec <= 12600) {
      if (
        !bestHm ||
        act.activityDate > bestHm.date ||
        (act.activityDate === bestHm.date && elapsedSec < bestHm.timeSec)
      ) {
        bestHm = { date: act.activityDate, timeSec: elapsedSec };
      }
    }
  }

  return {
    recent10kTimeSec: best10k?.timeSec ?? null,
    recent10kDate: best10k?.date ?? null,
    recentHalfMarathonTimeSec: bestHm?.timeSec ?? null,
    recentHalfMarathonDate: bestHm?.date ?? null,
  };
}

export interface EvaluateMarathonGoalReadinessInput {
  profile: PeriodizationProfileInput;
  history: TrainingHistoryInput;
  fitnessSignals?: AerobicReadinessInput;
  /** Optionale echte Leistungs-/Wettkampfergebnisse (10 km oder Halbmarathon) fuer belastbares B-Ziel. */
  raceBenchmarks?: RaceBenchmarkInput;
  fatigueSeverity?: 'none' | 'moderate' | 'strong';
  weeksRemaining: number;
  projectedPeakWeeklyKm?: number | null;
  projectedMaxLongRunKm?: number | null;
  currentWeekNumber?: number;
  recentMissedSessionRatio?: number | null;
  recovery?: CoachRecoveryContext | null;
}

export interface MarathonGoalReadinessAssessment {
  goalType: GoalType;
  hasExplicitAGoal: boolean;
  aGoal: {
    targetTimeSec: number;
    targetTimeFormatted: string;
    targetPaceSecPerKm: number;
    targetPaceFormatted: string;
    status: AGoalReadinessStatus;
    recommendation: AGoalRecommendationAction;
    gapSummaryDe: string;
    reasoningDe: string;
  } | null;
  bGoal: {
    labelDe: string;
    estimatedTimeRangeDe: string | null;
    estimatedPaceRangeDe: string | null;
    basisDe: string;
    isPreliminary: boolean;
  };
  cGoal: {
    labelDe: string;
    basisDe: string;
  };
  allowMarathonPaceWorkouts: boolean;
  marathonPaceRangeDe: string | null;
  trainingGuidanceDe: string;
  reviewCadenceDe: string;
  dataHonestyNoteDe: string;
}

function formatDurationHms(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatDurationHmApprox(totalSec: number): string {
  const roundedMin = Math.round(totalSec / 60 / 5) * 5;
  const h = Math.floor(roundedMin / 60);
  const m = roundedMin % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

/**
 * Bewertet deterministisch und ohne pauschale Zeitversprechen, wie realistisch ein
 * ambitioniertes A-Ziel (z. B. 3:50:00 Std. beim Vienna City Marathon) auf Basis der
 * realen Strava- und Amazfit-Daten ist, leitet B-Ziel und C-Ziel ab und entscheidet,
 * ob marathonspezifische Tempoabschnitte aktuell schon sinnvoll sind.
 */
export function evaluateMarathonGoalReadiness(
  input: EvaluateMarathonGoalReadinessInput
): MarathonGoalReadinessAssessment {
  const {
    profile,
    history,
    fitnessSignals,
    raceBenchmarks,
    fatigueSeverity = 'none',
    weeksRemaining,
    projectedPeakWeeklyKm = null,
    projectedMaxLongRunKm = null,
    currentWeekNumber = 1,
    recentMissedSessionRatio = null,
    recovery = null,
  } = input;

  const recoveryBlocked =
    Boolean(recovery?.safetyOverride.active) ||
    recovery?.recommendedMaxIntensity === 'rest' ||
    recovery?.recommendedMaxIntensity === 'low' ||
    recovery?.confidence === 'limited';

  const avgKm = Math.max(0, Number(history.avgWeeklyRunKm4Weeks) || 0);
  const longestRun =
    typeof history.longestRunKmLast8Weeks === 'number' && history.longestRunKmLast8Weeks > 0
      ? history.longestRunKmLast8Weeks
      : 0;
  const avgPaceSec =
    typeof history.avgRunPaceSecPerKm === 'number' &&
    history.avgRunPaceSecPerKm >= MIN_VALID_PACE_SEC_PER_KM &&
    history.avgRunPaceSecPerKm <= MAX_VALID_PACE_SEC_PER_KM
      ? history.avgRunPaceSecPerKm
      : null;
  const vo2Max =
    typeof fitnessSignals?.vo2Max === 'number' && Number.isFinite(fitnessSignals.vo2Max)
      ? fitnessSignals.vo2Max
      : null;
  const rhr =
    typeof fitnessSignals?.restingHrBpm === 'number' && Number.isFinite(fitnessSignals.restingHrBpm)
      ? fitnessSignals.restingHrBpm
      : null;
  const hasComplaint = Boolean(
    fitnessSignals?.profileNotes && COMPLAINT_NOTES_REGEX.test(fitnessSignals.profileNotes)
  );
  const highMissedRate =
    typeof recentMissedSessionRatio === 'number' && recentMissedSessionRatio >= 0.30;

  const hasExplicitAGoal =
    profile.goalType === 'marathon' &&
    typeof profile.goalTargetTimeSec === 'number' &&
    Number.isFinite(profile.goalTargetTimeSec) &&
    profile.goalTargetTimeSec >= 7200 &&
    profile.goalTargetTimeSec <= 25200;

  const dataHonestyNoteDe =
    'Bewertung basiert ausschliesslich auf deinen echten Strava-Laufdaten und verfuegbaren Amazfit-Werten (ohne erfundene HRV oder Recovery Score und ohne pauschale Zeitgarantie).';

  const cGoal = {
    labelDe: 'Gesund und erfolgreich finishen (42,195 km)',
    basisDe:
      'Verletzungsfreie Vorbereitung, sauberes Pacing ohne Ueberziehen in der ersten Haelfte und sicheres Ankommen stehen immer ueber einer Wunschzeit.',
  };

  // Realistisches B-Ziel NIEMALS allein aus der durchschnittlichen Strava-Trainingspace
  // oder allein aus hohem Trainingsumfang ableiten!
  // Erforderlich ist zwingend ein verifiziertes aktuelles 10-km- oder Halbmarathon-Wettkampfergebnis
  // (Strava workout_type === 1, elapsed_time_sec, <= 24 Wochen alt); die reale Trainingsentwicklung
  // (Wochenumfang & Long Run) unterstuetzt und kalibriert diese Einschaetzung lediglich.
  const validHmSec =
    typeof raceBenchmarks?.recentHalfMarathonTimeSec === 'number' &&
    Number.isFinite(raceBenchmarks.recentHalfMarathonTimeSec) &&
    raceBenchmarks.recentHalfMarathonTimeSec >= 3600 &&
    raceBenchmarks.recentHalfMarathonTimeSec <= 12600
      ? Math.round(raceBenchmarks.recentHalfMarathonTimeSec)
      : null;
  const valid10kSec =
    typeof raceBenchmarks?.recent10kTimeSec === 'number' &&
    Number.isFinite(raceBenchmarks.recent10kTimeSec) &&
    raceBenchmarks.recent10kTimeSec >= 1650 &&
    raceBenchmarks.recent10kTimeSec <= 5400
      ? Math.round(raceBenchmarks.recent10kTimeSec)
      : null;

  let bGoal: MarathonGoalReadinessAssessment['bGoal'];
  if (validHmSec !== null) {
    // Gute Trainingsentwicklung kalibriert den Umrechnungsfaktor konservativ (ohne Zeitgarantie)
    const lowFactor = avgKm >= 40 && longestRun >= 22 ? 2.08 : avgKm >= 28 && longestRun >= 16 ? 2.12 : 2.16;
    const highFactor = lowFactor + 0.08;
    const bTimeLowSec = validHmSec * lowFactor;
    const bTimeHighSec = validHmSec * highFactor;
    const bPaceLow = roundTo5Sec(bTimeLowSec / MARATHON_EXACT_DISTANCE_KM);
    const bPaceHigh = roundTo5Sec(bTimeHighSec / MARATHON_EXACT_DISTANCE_KM);
    const hmDateNote = raceBenchmarks?.recentHalfMarathonDate
      ? ` vom ${formatIsoDeDate(raceBenchmarks.recentHalfMarathonDate)}`
      : '';

    bGoal = {
      labelDe: 'Realistisches B-Ziel (aus Halbmarathon & Trainingsentwicklung)',
      estimatedTimeRangeDe: `ca. ${formatDurationHmApprox(bTimeLowSec)}–${formatDurationHmApprox(bTimeHighSec)} Std.`,
      estimatedPaceRangeDe: formatPaceRangeDe(bPaceLow, bPaceHigh),
      basisDe: `Abgeleitet aus deinem verifizierten Halbmarathon-Wettkampf (${formatDurationHms(validHmSec)}${hmDateNote}) in Verbindung mit deiner aktuellen Trainingsentwicklung (${formatKmDeNum(avgKm)} km/Wo., laengster Lauf ${formatKmDeNum(longestRun)} km) – Orientierungskorridor ohne Zeitgarantie.`,
      isPreliminary: avgKm < 40 || longestRun < 22,
    };
  } else if (valid10kSec !== null) {
    const lowFactor = avgKm >= 40 && longestRun >= 22 ? 4.65 : avgKm >= 28 && longestRun >= 16 ? 4.75 : 4.85;
    const highFactor = lowFactor + 0.20;
    const bTimeLowSec = valid10kSec * lowFactor;
    const bTimeHighSec = valid10kSec * highFactor;
    const bPaceLow = roundTo5Sec(bTimeLowSec / MARATHON_EXACT_DISTANCE_KM);
    const bPaceHigh = roundTo5Sec(bTimeHighSec / MARATHON_EXACT_DISTANCE_KM);
    const tenKDateNote = raceBenchmarks?.recent10kDate
      ? ` vom ${formatIsoDeDate(raceBenchmarks.recent10kDate)}`
      : '';

    bGoal = {
      labelDe: 'Realistisches B-Ziel (aus 10-km-Wettkampf & Trainingsentwicklung)',
      estimatedTimeRangeDe: `ca. ${formatDurationHmApprox(bTimeLowSec)}–${formatDurationHmApprox(bTimeHighSec)} Std.`,
      estimatedPaceRangeDe: formatPaceRangeDe(bPaceLow, bPaceHigh),
      basisDe: `Abgeleitet aus deinem verifizierten 10-km-Wettkampf (${formatDurationHms(valid10kSec)}${tenKDateNote}) in Verbindung mit deiner aktuellen Trainingsentwicklung (${formatKmDeNum(avgKm)} km/Wo., laengster Lauf ${formatKmDeNum(longestRun)} km) – Orientierungskorridor ohne Zeitgarantie.`,
      isPreliminary: avgKm < 40 || longestRun < 22,
    };
  } else {
    bGoal = {
      labelDe: 'Noch nicht zuverlässig bestimmbar',
      estimatedTimeRangeDe: null,
      estimatedPaceRangeDe: null,
      basisDe:
        'Ohne verifiziertes aktuelles 10-km- oder Halbmarathon-Wettkampfergebnis (Strava-Wettkampf der letzten 24 Wochen) wird bewusst keine Marathon-Zielzeit aus Trainingslaeufen oder Umfang abgeleitet. Ein belastbares B-Ziel entsteht erst anhand eines aktuellen Wettkampfergebnisses zusammen mit deiner tatsaechlichen Trainingsentwicklung.',
      isPreliminary: true,
    };
  }

  if (!hasExplicitAGoal) {
    return {
      goalType: profile.goalType,
      hasExplicitAGoal: false,
      aGoal: null,
      bGoal,
      cGoal,
      allowMarathonPaceWorkouts: false,
      marathonPaceRangeDe: null,
      trainingGuidanceDe:
        'Da keine feste Marathon-Zielzeit gesetzt ist, stehen aerober Grundlagenaufbau, schrittweise laengere Dauerlaeufe und kontrollierte Tempodauerlaeufe an deiner echten Laufpace im Fokus.',
      reviewCadenceDe:
        'Alle 4 Wochen (jeweils nach einer Regenerationswoche) prueft der Coach Umfang, Long-Run-Vertraeglichkeit und Tempoentwicklung neu.',
      dataHonestyNoteDe,
    };
  }

  // Explizites A-Ziel (z. B. 3:50:00 = 13800 s -> 5:27 min/km = 327 s/km) bewerten
  const targetTimeSec = Math.round(profile.goalTargetTimeSec as number);
  const targetPaceSec = Math.round(targetTimeSec / MARATHON_EXACT_DISTANCE_KM);
  const targetTimeFormatted = formatDurationHms(targetTimeSec);
  const targetPaceFormatted = `${formatPaceMinSec(targetPaceSec)} min/km`;

  // 1. Tempogap gegenueber aktueller realer Durchschnittspace
  const paceGapSec = avgPaceSec !== null ? avgPaceSec - targetPaceSec : null;
  // Positive paceGapSec bedeutet: aktuelle Durchschnittspace ist langsamer als Marathon-Zielpace!
  const severePaceGap = paceGapSec !== null && paceGapSec > 32;
  const moderatePaceGap = paceGapSec !== null && paceGapSec > 15 && paceGapSec <= 32;
  const goodBasicSpeed = paceGapSec !== null && paceGapSec <= 12;

  // 2. Physiologisches Potenzial (nur wenn reale Amazfit-Daten vorliegen)
  const expectedMinVo2ForGoal = Math.max(38, Math.min(62, Math.round(52 - (targetPaceSec - 300) * 0.16)));
  const lowVo2ForGoal = vo2Max !== null && vo2Max < expectedMinVo2ForGoal - 4;
  const strongAerobicPotential =
    vo2Max !== null && vo2Max >= expectedMinVo2ForGoal + 3 && (rhr === null || rhr <= 52);

  // 3. Ausdauer-, Kontinuitaets- & Umfangsnachweis fuer 42,195 km in Zielpace
  //    (Phase 4.3.16: Ein 10-km-Test allein genuegt niemals – Long Runs, Umfang, Kontinuitaet & Recovery zaehlen mit!)
  const hasSolidContinuity = (Number(history.runsLast28Days) || 0) >= 10;
  const provenMarathonEndurance = avgKm >= 42 && longestRun >= 24 && hasSolidContinuity;
  const buildingMarathonEndurance = avgKm >= 28 && longestRun >= 16;
  const thinCurrentBase = avgKm < 24 || longestRun < 14;
  const projectedSufficient =
    (projectedPeakWeeklyKm === null || projectedPeakWeeklyKm >= 44) &&
    (projectedMaxLongRunKm === null || projectedMaxLongRunKm >= 25);

  let status: AGoalReadinessStatus;
  let recommendation: AGoalRecommendationAction;
  let gapSummaryDe: string;
  let reasoningDe: string;

  const cannotReachInTime =
    severePaceGap ||
    lowVo2ForGoal ||
    (weeksRemaining <= 8 && (thinCurrentBase || moderatePaceGap)) ||
    (weeksRemaining <= 12 && avgKm < 16 && longestRun < 12) ||
    (fatigueSeverity === 'strong' && weeksRemaining <= 10);

  if (cannotReachInTime) {
    status = 'currently_unrealistic';
    recommendation = weeksRemaining <= 8 ? 'defer' : 'adjust';
    const reasons: string[] = [];
    if (severePaceGap && avgPaceSec !== null) {
      reasons.push(
        `aktuelle Durchschnittspace (${formatPaceMinSec(avgPaceSec)} min/km) liegt ${Math.round(paceGapSec!)} Sek./km hinter der noetigen Marathonpace (${targetPaceFormatted})`
      );
    }
    if (lowVo2ForGoal && vo2Max !== null) {
      reasons.push(`aktueller Amazfit-VO2max (${Math.round(vo2Max)}) liegt unter dem typischen Bereich fuer ${targetTimeFormatted}`);
    }
    if (thinCurrentBase) {
      reasons.push(
        `aktuelle Basis (${formatKmDeNum(avgKm)} km/Wo., laengster Lauf ${formatKmDeNum(longestRun)} km) ist fuer die verbleibenden ${weeksRemaining} Wochen noch zu duenn`
      );
    }
    if (fatigueSeverity === 'strong' || hasComplaint) {
      reasons.push('aktuelle Ermuedungs- oder Beschwerdesignale erfordern Entlastung statt Tempoverschaerfung');
    }
    gapSummaryDe = `Aktuell nicht realistisch abgesichert (${reasons.join('; ')}).`;
    reasoningDe = `Das A-Ziel ${targetTimeFormatted} (${targetPaceFormatted}) ist auf Basis der aktuellen Datenlage kurzfristig nicht realistisch und wird ausdruecklich NICHT durch riskante Umfaenge oder Tempospruenge erzwungen. Empfehlung: ${bGoal.estimatedTimeRangeDe ? `Fokus auf das realistische B-Ziel (${bGoal.estimatedTimeRangeDe})` : 'Zunaechst Grundlagen ausbauen (B-Ziel noch nicht zuverlaessig bestimmbar)'} und gesund und erfolgreich finishen (C-Ziel).`;
  } else if (
    provenMarathonEndurance &&
    projectedSufficient &&
    goodBasicSpeed &&
    fatigueSeverity === 'none' &&
    !hasComplaint &&
    !highMissedRate &&
    !recoveryBlocked
  ) {
    status = 'on_track';
    recommendation = 'keep';
    gapSummaryDe = `Tempo (${avgPaceSec !== null ? formatPaceMinSec(avgPaceSec) : '–'} min/km), Wochenumfang (${formatKmDeNum(avgKm)} km) und Long-Run-Basis (${formatKmDeNum(longestRun)} km) passen gut zum A-Ziel.`;
    reasoningDe = `Die bisherige Trainingsentwicklung stuetzt das A-Ziel ${targetTimeFormatted} (${targetPaceFormatted}). Weiterhin kontrolliert im Plan bleiben, Regenerationswochen einhalten und gezielte Marathontempo-Abschnitte gut dosieren.`;
  } else {
    status = 'ambitious_watch';
    recommendation = 'keep_as_stretch_goal';
    const strengths: string[] = [];
    const gaps: string[] = [];
    if (goodBasicSpeed && avgPaceSec !== null) {
      strengths.push(`Grundgeschwindigkeit (${formatPaceMinSec(avgPaceSec)} min/km im Schnitt)`);
    }
    if (strongAerobicPotential && vo2Max !== null) {
      strengths.push(`gutes aerobes Potenzial (VO2max ${Math.round(vo2Max)}${rhr !== null ? `, Ruhepuls ${Math.round(rhr)} bpm` : ''})`);
    }
    if (thinCurrentBase) {
      gaps.push(
        `Marathon-Umfangs- und Long-Run-Basis (${formatKmDeNum(avgKm)} km/Wo., laengster Lauf ${formatKmDeNum(longestRun)} km) noch nicht nachgewiesen`
      );
    } else if (!provenMarathonEndurance) {
      gaps.push(
        `Ermuedungsresistenz ueber 24+ km und >42 km/Woche befindet sich noch im Aufbau`
      );
    }
    if (!projectedSufficient) {
      const peakPart =
        projectedPeakWeeklyKm !== null
          ? `Spitze ca. ${formatKmDeNum(projectedPeakWeeklyKm)} km/Wo.`
          : null;
      const lrPart =
        projectedMaxLongRunKm !== null
          ? `laengster Lauf ca. ${formatKmDeNum(projectedMaxLongRunKm)} km`
          : null;
      const projectionDetails = [peakPart, lrPart].filter(Boolean).join(', ');
      gaps.push(
        projectionDetails
          ? `konservativer Planaufbau (${projectionDetails}) reicht fuer eine verlaessliche zeitliche Zielabsicherung noch nicht allein aus`
          : 'konservativer Spitzenumfang begrenzt die zeitliche Zielabsicherung'
      );
    }
    if (highMissedRate) {
      gaps.push('erhoehte Ausfallquote in den letzten Einheiten');
    }
    if (fatigueSeverity !== 'none' || hasComplaint) {
      gaps.push('aktuelle Ermuedungs-/Schonungssignale bremsen den Aufbau vorrangig');
    }

    const planProjectionNoteDe =
      projectedPeakWeeklyKm !== null && projectedMaxLongRunKm !== null
        ? !projectedSufficient
          ? `Der aktuell konservativ geplante Aufbau sieht aus Verletzungsschutz maximal ca. ${formatKmDeNum(projectedPeakWeeklyKm)} km/Woche und einen laengsten Lauf von ca. ${formatKmDeNum(projectedMaxLongRunKm)} km vor; fuer ${targetTimeFormatted} (${targetPaceFormatted}) sind im weiteren Verlauf erfahrungsgemaess eher 45+ km/Woche und lange Laeufe ueber 25 km hilfreich, die der Coach im Startentwurf bewusst nicht erzwingt.`
          : `Der geplante Aufbau fuehrt ueber die verbleibenden ${weeksRemaining} Wochen schrittweise bis ca. ${formatKmDeNum(projectedPeakWeeklyKm)} km/Woche und einen laengsten Lauf von ca. ${formatKmDeNum(projectedMaxLongRunKm)} km; entscheidend fuer ${targetTimeFormatted} (${targetPaceFormatted}) bleibt, ob du diesen Umfang und diese langen Laeufe stabil und verletzungsfrei bestaetigst.`
        : `Fuer ${targetTimeFormatted} (${targetPaceFormatted}) muessen ueber die verbleibenden ${weeksRemaining} Wochen zunaechst schrittweiser Umfangsaufbau, lange Laeufe und Verletzungsfreiheit bestaetigt werden.`;

    gapSummaryDe =
      gaps.length > 0
        ? `Ambitioniertes Traumziel (noch nicht nachgewiesen): ${gaps.join('; ')}.`
        : 'Ambitioniertes A-Ziel im realistischen Entwicklungsfenster unter fortlaufender Kontrolle.';
    reasoningDe = `${strengths.length > 0 ? `Positiv: ${strengths.join(' und ')}. ` : ''}${planProjectionNoteDe} Das A-Ziel bleibt als motivierendes Traumziel unter laufender Ueberpruefung bestehen (ohne Zeitversprechen); ${bGoal.estimatedTimeRangeDe ? `das B-Ziel (${bGoal.estimatedTimeRangeDe}) dient als realistischer Richtwert` : 'das B-Ziel ist ohne aktuelles 10-km- oder Halbmarathon-Ergebnis und weitere Trainingsentwicklung noch nicht zuverlaessig bestimmbar'} und das C-Ziel (gesund und erfolgreich finishen) bildet das Fundament.`;
  }

  // Marathontempo-Einheiten (z. B. 5:22–5:32 min/km fuer 3:50:00) NUR freigeben, wenn Basis, Gesundheit & Recovery passen!
  const allowMarathonPaceWorkouts =
    status !== 'currently_unrealistic' &&
    fatigueSeverity === 'none' &&
    !hasComplaint &&
    !highMissedRate &&
    !recoveryBlocked &&
    (buildingMarathonEndurance || (currentWeekNumber >= 7 && avgKm >= 26));

  const marathonPaceRangeDe =
    status !== 'currently_unrealistic'
      ? formatPaceRangeDe(targetPaceSec - 5, targetPaceSec + 5)
      : null;

  const trainingGuidanceDe = allowMarathonPaceWorkouts
    ? `Kontrollierte Marathontempo-Abschnitte im Bereich ${marathonPaceRangeDe} (z. B. 2×3 km oder 4–8 km am Ende eines Dauerlaufs) sowie lockere Grundlagenlaeufe und Schwellenreize sind freigegeben, solange Ermuedung und Ausfallquote niedrig bleiben.`
    : status === 'currently_unrealistic'
      ? 'Keine erzwungenen Marathontempo-Einheiten im A-Ziel-Tempo: Fokus auf aerobe Grundlagen, realistische Schwellenreize an deiner aktuellen Laufpace und verletzungspraeventiven Umfangsaufbau.'
      : `In der aktuellen Aufbauphase zunaechst aerobe Grundlagen, Laufoekonomie und laengere Dauerlaeufe festigen. Gezielte Marathontempo-Bloecke (${marathonPaceRangeDe}) folgen schrittweise ab stabiler Basis (>= 28 km/Woche & >= 16 km Long Run) bei guter Vertraeglichkeit.`;

  return {
    goalType: profile.goalType,
    hasExplicitAGoal: true,
    aGoal: {
      targetTimeSec,
      targetTimeFormatted,
      targetPaceSecPerKm: targetPaceSec,
      targetPaceFormatted,
      status,
      recommendation,
      gapSummaryDe,
      reasoningDe,
    },
    bGoal,
    cGoal,
    allowMarathonPaceWorkouts,
    marathonPaceRangeDe,
    trainingGuidanceDe,
    reviewCadenceDe:
      'Regelmaessige Neubewertung nach jedem 4-Wochen-Zyklus (Woche 4, 8, 12, 16) anhand echter Strava-Pace, Long-Run-Vertraeglichkeit und Amazfit-Erholung.',
    dataHonestyNoteDe,
  };
}

// ----------------------------------------------------------------------------
// 10. Deterministische Vorschau-Tageseinheiten fuer Rahmenwochen (W02–WN)
//     WICHTIG: Nur fuer mode='preview' im Backend! Bei Aktivierung bleiben W02–WN
//     weiterhin adaptive Rahmenwochen (`is_detailed_generated = false`), die erst
//     zu Wochenbeginn durch `running-coach-evaluate` anhand realer Daten erzeugt werden.
// ----------------------------------------------------------------------------

export interface BuildPreviewWeekSessionsInput {
  week: PlannedWeekBlueprint;
  profile: PeriodizationProfileInput & { notes?: string | null };
  avgRunPaceSecPerKm: number | null;
  targetRacePaceSecPerKm: number | null;
  aerobicContext?: AerobicPaceContext;
  raceDate?: string | null;
  eventName?: string | null;
  includeStrengthSessions?: boolean;
  /** Optionaler Recovery-Kontext (Phase 4.3.16: sperrt Marathonpace-Einheiten bei eingeschraenkter Recovery/Override). */
  recovery?: CoachRecoveryContext | null;
  /** Optionaler Trainingsmodus aus selectMarathonTrainingMode (Phase 4.3.17). */
  trainingMode?: MarathonTrainingMode;
  /** Nachweislich gute Trainingsvertraeglichkeit der Vorwochen (Phase 4.3.17: Voraussetzung fuer W17 MP-Finish). */
  hasProvenLoadTolerance?: boolean;
}

export interface DeterministicPreviewDaySession {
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

/**
 * Berechnet fuer eine einzelne Vorschau-Rahmenwoche (z. B. W02–W20) deterministisch einen
 * vollstaendig regelkonformen, mathematisch konsistenten 7-Tage-Richtplan unter strikter
 * Anwendung derselben Backend-Regeln (`reconcileWorkoutMath`, `buildAerobicEffortHint`,
 * `allowQualityWorkouts`, `getMinRunDistanceKm`, Marathon-Wettkampftrennung).
 */
export function buildDeterministicPreviewWeekSessions(
  input: BuildPreviewWeekSessionsInput
): DeterministicPreviewDaySession[] {
  const {
    week,
    profile,
    avgRunPaceSecPerKm,
    targetRacePaceSecPerKm,
    aerobicContext,
    raceDate,
    eventName,
    includeStrengthSessions = false,
    recovery = null,
    trainingMode,
    hasProvenLoadTolerance = true,
  } = input;

  const dayDates: string[] = [];
  for (let i = 0; i < week.dayCount; i++) {
    dayDates.push(addDaysIso(week.startDate, i));
  }

  const makeRestDay = (sessionDate: string, note: string): DeterministicPreviewDaySession => ({
    sessionDate,
    weekday: getWeekdayDe(sessionDate),
    title: 'Ruhetag',
    workoutType: 'rest',
    workoutTypeLabel: 'Ruhetag',
    intensity: 'rest',
    targetDurationMin: 0,
    targetDistanceKm: 0,
    targetPaceRange: 'Kein Tempo-Ziel',
    targetHrHint: null,
    notes: note,
  });

  const makeStrengthDay = (sessionDate: string, durationMin = 45): DeterministicPreviewDaySession => ({
    sessionDate,
    weekday: getWeekdayDe(sessionDate),
    title: 'Krafttraining (Core & Beinstabilität)',
    workoutType: 'strength',
    workoutTypeLabel: 'Krafttraining',
    intensity: 'moderate',
    targetDurationMin: durationMin,
    targetDistanceKm: 0,
    targetPaceRange: 'Kein Tempo-Ziel',
    targetHrHint: null,
    notes: 'Rumpf, Hüftstabilität und laufspezifische Kraft ohne hohe Ermüdung für die nächste Laufeinheit.',
  });

  // Sonderfall: Wettkampfwoche (z. B. W20 mit 42,195 km Marathon oder 21,1 km Halbmarathon)
  if (
    week.weekType === 'race' &&
    (profile.goalType === 'marathon' || profile.goalType === 'half_marathon')
  ) {
    const isMarathon = profile.goalType === 'marathon';
    const exactRaceKm = isMarathon ? MARATHON_EXACT_DISTANCE_KM : 21.0975;
    const effectiveRaceDate =
      raceDate && raceDate >= week.startDate && raceDate <= week.endDate ? raceDate : week.endDate;
    const raceDayIdx = Math.max(0, dayDates.indexOf(effectiveRaceDate));

    const preRaceRunCount = Math.max(1, Math.min(3, week.targetRunDays - 1));
    const preRaceTotalKm =
      typeof week.preRaceTrainingKm === 'number' && week.preRaceTrainingKm > 0
        ? round1(week.preRaceTrainingKm)
        : round1(Math.max(preRaceRunCount * MIN_RACE_WEEK_SHAKEOUT_KM, week.targetWeeklyKm - exactRaceKm));

    // Vorbereitungslaeufe mit Abstand vor dem Wettkampftag platzieren (z. B. Di & Do vor So)
    const candidatePreIndices =
      preRaceRunCount === 1
        ? [Math.max(0, raceDayIdx - 3)]
        : preRaceRunCount === 2
          ? [Math.max(0, raceDayIdx - 5), Math.max(0, raceDayIdx - 3)]
          : [Math.max(0, raceDayIdx - 6), Math.max(0, raceDayIdx - 4), Math.max(0, raceDayIdx - 2)];
    const uniquePreIndices = Array.from(
      new Set(candidatePreIndices.filter((idx) => idx >= 0 && idx < dayDates.length && idx !== raceDayIdx))
    ).sort((a, b) => a - b);

    const shakeoutDists: number[] = [];
    if (uniquePreIndices.length === 1) {
      shakeoutDists.push(preRaceTotalKm);
    } else if (uniquePreIndices.length === 2) {
      const firstKm = round1(Math.max(MIN_RACE_WEEK_SHAKEOUT_KM, Math.min(preRaceTotalKm - MIN_RACE_WEEK_SHAKEOUT_KM, preRaceTotalKm * 0.55)));
      shakeoutDists.push(firstKm, round1(preRaceTotalKm - firstKm));
    } else if (uniquePreIndices.length >= 3) {
      const per = floor1(preRaceTotalKm / uniquePreIndices.length);
      let rem = preRaceTotalKm;
      for (let k = 0; k < uniquePreIndices.length; k++) {
        const d = k === uniquePreIndices.length - 1 ? round1(rem) : Math.max(MIN_RACE_WEEK_SHAKEOUT_KM, per);
        shakeoutDists.push(d);
        rem = round1(rem - d);
      }
    }

    const preSlotMap = new Map<number, { km: number; isLastPre: boolean }>();
    uniquePreIndices.forEach((dayIdx, i) => {
      preSlotMap.set(dayIdx, { km: shakeoutDists[i] ?? MIN_RACE_WEEK_SHAKEOUT_KM, isLastPre: i === uniquePreIndices.length - 1 });
    });

    return dayDates.map((dateIso, idx) => {
      if (idx === raceDayIdx) {
        const hasVerifiedRaceBasis =
          deriveVerifiedThresholdPaceSecPerKm(aerobicContext?.raceBenchmarks) !== null;
        const isProvisionalGoalPace =
          isMarathon &&
          typeof targetRacePaceSecPerKm === 'number' &&
          targetRacePaceSecPerKm > 0 &&
          !hasVerifiedRaceBasis;
        const recRace = reconcileWorkoutMath({
          workoutType: 'long_run',
          targetDistanceKm: round1(exactRaceKm),
          targetDurationMin: 0,
          targetPaceRange: '',
          avgRunPaceSecPerKm,
          targetRacePaceSecPerKm,
          aerobicContext,
          weekType: 'race',
          isRaceSession: isMarathon,
          raceDistanceKm: exactRaceKm,
        });
        const cleanName = eventName?.trim();
        const distLabel = isMarathon ? '42,195 km' : '21,1 km';
        const barePaceText = recRace.targetPaceRange.replace(
          /\s*\(vorläufige A-Ziel-Orientierung\)\s*/i,
          ''
        );
        return {
          sessionDate: dateIso,
          weekday: getWeekdayDe(dateIso),
          title: cleanName ? `${cleanName} (${distLabel})` : `${isMarathon ? 'Marathon' : 'Halbmarathon'}-Wettkampf (${distLabel})`,
          workoutType: 'long_run',
          workoutTypeLabel: `${isMarathon ? 'Marathon' : 'Halbmarathon'}-Wettkampf (${distLabel})`,
          intensity: 'high',
          targetDurationMin: recRace.targetDurationMin,
          targetDistanceKm: recRace.targetDistanceKm,
          targetPaceRange: recRace.targetPaceRange,
          targetHrHint: isProvisionalGoalPace
            ? 'Vorläufige A-Ziel-Orientierung (noch unbestätigt) · endgültige Wettkampfpace erst nach 10-km-Test (W10) & HM-Test (W14). Erste Hälfte kontrolliert (RPE 6–7/10), Verpflegung ab km 5.'
            : 'Gleichmäßiges Wettkampfpacing · erste Hälfte kontrolliert (RPE 6–7/10), Verpflegung ab km 5.',
          notes: isProvisionalGoalPace
            ? `Eigenständige Wettkampfeinheit (${distLabel}) – getrennt von den Vorbereitungsläufen geplant. Pace (${barePaceText}) und Dauer (ca. ${recRace.targetDurationMin} Min.) sind lediglich rechnerische Schätzungen auf Basis des ambitionierten A-Ziels (keine prognostizierte Zielzeit). Die tatsächliche Wettkampfpace wird erst nach dem 10-km-Test (W10) und Halbmarathon-Test (W14) festgelegt.`
            : `Eigenständige Wettkampfeinheit (${distLabel}) – getrennt von den Vorbereitungsläufen geplant.`,
        };
      }

      const preSlot = preSlotMap.get(idx);
      if (preSlot) {
        const wType: WorkoutType = preSlot.isLastPre ? 'recovery_run' : 'easy_run';
        const rec = reconcileWorkoutMath({
          workoutType: wType,
          targetDistanceKm: preSlot.km,
          targetDurationMin: 0,
          targetPaceRange: '',
          avgRunPaceSecPerKm,
          targetRacePaceSecPerKm,
          aerobicContext,
          weekType: 'race',
        });
        return {
          sessionDate: dateIso,
          weekday: getWeekdayDe(dateIso),
          title: preSlot.isLastPre ? 'Kurzer Shakeout-Lauf' : 'Lockerer Aktivierungslauf',
          workoutType: wType,
          workoutTypeLabel: preSlot.isLastPre ? 'Erholungslauf' : 'Grundlagenlauf',
          intensity: 'low',
          targetDurationMin: rec.targetDurationMin,
          targetDistanceKm: rec.targetDistanceKm,
          targetPaceRange: rec.targetPaceRange,
          targetHrHint: buildAerobicEffortHint(wType, aerobicContext),
          notes: preSlot.isLastPre
            ? 'Sehr locker zum Beine lockern – volle Frische für den Wettkampf bewahren.'
            : 'Lockerer Vorbereitungslauf im Gesprächstempo (optional 3–4 kurze Steigerungen à 15 Sek.).',
        };
      }

      return makeRestDay(
        dateIso,
        idx === raceDayIdx - 1
          ? 'Vollständiger Ruhetag vor dem Wettkampf – Kohlenhydrate, Flüssigkeit und Schlaf priorisieren.'
          : 'Ruhetag zur vollständigen Erholung in der Wettkampfwoche.'
      );
    });
  }

  // Regulaere Trainings-, Leistungsdiagnostik-, Regenerations-, Peak- und Tapering-Wochen
  const runDays = Math.max(1, Math.min(dayDates.length, week.targetRunDays));
  const is10kTestWeek = week.diagnosticTest === '10k_test' && dayDates.length === 7;
  const isHmTestWeek = week.diagnosticTest === 'half_marathon_test' && dayDates.length === 7;
  const isPostHmRecoveryWeek =
    week.postDiagnosticRecovery === 'half_marathon_test' && dayDates.length === 7;
  const hasQuality =
    !isHmTestWeek &&
    !isPostHmRecoveryWeek &&
    (is10kTestWeek ||
      (week.allowQualityWorkouts === true &&
        (week.weekType === 'build' || week.weekType === 'peak') &&
        runDays >= 4));

  // Wochentags-Slot-Verteilung fuer 7-Tage-Woche (Long Run am Sonntag, keine 2 harten Tage nacheinander)
  const slotTypes: WorkoutType[] = Array(dayDates.length).fill('rest');
  const longRunIdx = dayDates.length - 1; // Sonntag bei Mo–So-Woche
  slotTypes[longRunIdx] = 'long_run';

  const nonLrCount = runDays - 1;
  const preferredOtherSlots: number[] =
    isPostHmRecoveryWeek && nonLrCount === 2
      ? [2, 4] // Mo vollstaendiger Ruhetag, Di kein belastendes Krafttraining, Mi/Fr locker, So adaptiver Long Run!
      : is10kTestWeek && nonLrCount === 2
        ? [0, 2] // Mo locker, Mi 10-km-Test, Do/Fr/Sa volle Erholung vor So Long Run!
        : dayDates.length === 7
          ? nonLrCount === 1
            ? [2]
            : nonLrCount === 2
              ? [1, 3]
              : nonLrCount === 3
                ? [0, 2, 4]
                : nonLrCount === 4
                  ? [0, 1, 2, 4]
                  : [0, 1, 2, 3, 4]
          : Array.from({ length: nonLrCount }, (_, k) => k).filter((idx) => idx < longRunIdx);

  preferredOtherSlots.slice(0, nonLrCount).forEach((dayIdx, i) => {
    if (isPostHmRecoveryWeek) {
      slotTypes[dayIdx] = 'easy_run';
    } else if (is10kTestWeek && i === 1) {
      slotTypes[dayIdx] = 'tempo';
    } else if (hasQuality && !is10kTestWeek && i === 1) {
      slotTypes[dayIdx] = 'tempo';
    } else if (i === nonLrCount - 1 && nonLrCount >= 2) {
      slotTypes[dayIdx] = 'recovery_run';
    } else {
      slotTypes[dayIdx] = 'easy_run';
    }
  });

  // Krafttraining auf einen freien Tag (z. B. Dienstag bei 4 Laeufen) legen, sofern Nutzer Kraft trainiert
  // und mind. 2 Ruhetage (bzw. 1 bei 5+ Laeufen) erhalten bleiben.
  // In Taper Phase 1 (W18) ein kurzes, nicht-ermuedendes 20-Min.-Erhaltungstraining statt 3 Wochen Vollpause;
  // in Taper Phase 2 (W19), 10-km-Testwoche (W10) und Post-HM-Regenerationswoche (W15) kein belastendes Krafttraining!
  const isTaper1 = week.weekType === 'taper' && runDays >= 4;
  const minRestDays = runDays <= 4 ? 2 : 1;
  const currentRestIndices = slotTypes
    .map((t, idx) => (t === 'rest' ? idx : -1))
    .filter((idx) => idx >= 0);
  if (
    includeStrengthSessions &&
    !is10kTestWeek &&
    !isPostHmRecoveryWeek &&
    (week.weekType !== 'taper' || isTaper1) &&
    currentRestIndices.length > minRestDays
  ) {
    // Bevorzugt Dienstag (idx 1) oder Mittwoch (idx 2), niemals direkt am Tag vor dem Long Run (Sa)
    const strengthCandidate =
      currentRestIndices.find((idx) => idx === 1 || idx === 2) ??
      currentRestIndices.find((idx) => idx !== longRunIdx - 1);
    if (strengthCandidate !== undefined) {
      slotTypes[strengthCandidate] = 'strength';
    }
  }

  // Exakte Distanzverteilung (Summe === week.targetWeeklyKm, LR === week.targetLongRunKm)
  const distByIdx = new Map<number, number>();
  const lrKm = round1(Math.min(week.targetWeeklyKm, week.targetLongRunKm));
  distByIdx.set(longRunIdx, lrKm);

  const otherRunIndices = slotTypes
    .map((t, idx) => ({ t, idx }))
    .filter(({ t, idx }) => idx !== longRunIdx && RUNNING_WORKOUT_TYPES.has(t));

  if (otherRunIndices.length > 0) {
    const remKm = round1(Math.max(0, week.targetWeeklyKm - lrKm));
    if (is10kTestWeek && otherRunIndices.length === 2 && remKm >= 14.0) {
      // Kontrollierter 10-km-Leistungstest exakt 10,0 km + lockerer Montagslauf (max. 8,0 km, Phase 4.3.16)
      const testSlot = otherRunIndices.find((o) => o.t === 'tempo') ?? otherRunIndices[1];
      const easySlot = otherRunIndices.find((o) => o.idx !== testSlot.idx)!;
      const monKm = round1(Math.min(8.0, Math.max(4.0, remKm - 10.0)));
      distByIdx.set(testSlot.idx, 10.0);
      distByIdx.set(easySlot.idx, monKm);
    } else if (is10kTestWeek && otherRunIndices.length === 3 && remKm >= 18.0) {
      // Phase 4.3.16: 10-km-Testwoche mit 4 Laeufen – Montagslauf auf max. 7,5 km begrenzen,
      // Mittwoch exakt 10,0 km Test, Freitag sehr lockerer Erholungslauf (Rest), Di/Do/Sa Ruhetage!
      const testSlot = otherRunIndices.find((o) => o.t === 'tempo') ?? otherRunIndices[1];
      const monSlot = otherRunIndices[0];
      const friSlot = otherRunIndices.find((o) => o.idx !== testSlot.idx && o.idx !== monSlot.idx)!;
      const nonTestRem = round1(Math.max(8.0, remKm - 10.0));
      const monKm = round1(Math.min(7.5, Math.max(4.0, nonTestRem - 4.0)));
      const friKm = round1(Math.max(4.0, nonTestRem - monKm));
      distByIdx.set(monSlot.idx, monKm);
      distByIdx.set(testSlot.idx, 10.0);
      distByIdx.set(friSlot.idx, friKm);
    } else {
      const mins = otherRunIndices.map(({ t }) => getMinRunDistanceKm(t, week.weekType));
      const minSum = round1(mins.reduce((a, b) => a + b, 0));
      const assigned = [...mins];
      let extra = round1(Math.max(0, remKm - minSum));

      // Ueberschuss gleichmaessig in 0,1-km-Schritten auf die Nicht-LR-Laeufe verteilen
      // (Prioritaet: Tempo/Grundlagenlauf leicht vor Erholungslauf)
      const order = otherRunIndices
        .map((item, pos) => ({
          pos,
          priority: item.t === 'tempo' ? 0 : item.t === 'easy_run' ? 1 : 2,
        }))
        .sort((a, b) => a.priority - b.priority)
        .map((x) => x.pos);

      let cursor = 0;
      let guard = 0;
      while (extra >= 0.1 - 1e-9 && guard < 1000) {
        guard++;
        const pos = order[cursor % order.length];
        assigned[pos] = round1(assigned[pos] + 0.1);
        extra = round1(extra - 0.1);
        cursor++;
      }

      otherRunIndices.forEach(({ idx }, pos) => {
        distByIdx.set(idx, assigned[pos]);
      });
    }
  }

  return dayDates.map((dateIso, idx) => {
    const wType = slotTypes[idx];
    if (wType === 'rest') {
      return makeRestDay(
        dateIso,
        isPostHmRecoveryWeek && idx === 0
          ? 'Vollständiger Ruhetag direkt nach dem 21,1-km-Halbmarathon-Test – Regeneration priorisieren.'
          : isPostHmRecoveryWeek && idx === 1
            ? 'Kein belastendes Krafttraining nach dem Halbmarathon – Ruhetag oder höchstens leichte Mobilität.'
            : idx === longRunIdx - 1
              ? isHmTestWeek
                ? 'Vollständiger Ruhetag vor dem Halbmarathon-Testlauf – Kohlenhydrate & Schlaf priorisieren.'
                : 'Vollständiger Ruhetag vor dem Langen Lauf.'
              : is10kTestWeek && idx > 2
                ? 'Erholungstag nach dem 10-km-Leistungstest.'
                : 'Vollständiger Ruhetag zur muskulären Regeneration.'
      );
    }
    if (wType === 'strength') {
      return isTaper1
        ? {
            sessionDate: dateIso,
            weekday: getWeekdayDe(dateIso),
            title: 'Leichtes Core- & Mobilitäts-Erhaltungstraining',
            workoutType: 'strength',
            workoutTypeLabel: 'Krafttraining',
            intensity: 'low',
            targetDurationMin: 20,
            targetDistanceKm: 0,
            targetPaceRange: 'Kein Tempo-Ziel',
            targetHrHint: null,
            notes: 'Kurzer neuromuskulärer Erhaltungsreiz ohne Muskelkater im Tapering.',
          }
        : makeStrengthDay(dateIso, week.weekType === 'recovery' ? 35 : 45);
    }

    const km = distByIdx.get(idx) ?? getMinRunDistanceKm(wType, week.weekType);
    const is10kTestSession = is10kTestWeek && wType === 'tempo';
    const isHmTestSession = isHmTestWeek && wType === 'long_run';
    const isPostHmRecoveryLr =
      week.postDiagnosticRecovery === 'half_marathon_test' && wType === 'long_run';
    const isPeakLongRun = week.weekType === 'peak' && wType === 'long_run';
    // Phase 4.3.16, 4.3.17 & 4.3.23: 1–2 integrierte Marathonpace-Einheiten (z. B. W13 & W15 im
    // 19-Wo.-Block bzw. W14 & W16 im 20-Wo.-Block) innerhalb der bestehenden Mittwoch-Tempoeinheit
    // (0 Zusatzkilometer, Long Runs bleiben ruhig, strikt gesperrt bei Safety-Override, conservative,
    // insufficient oder max. Intensitaet < moderate; bei limited + moderate im performance-Modus
    // als bedingte Richtplan-Einheit vorgesehen, deren Freigabe am Trainingstag live geprueft wird).
    const recoveryAllowsMarathonPace =
      trainingMode !== 'conservative' &&
      (!recovery ||
        (!recovery.safetyOverride.active &&
          recovery.confidence !== 'insufficient' &&
          (recovery.recommendedMaxIntensity === 'high' ||
            (recovery.confidence === 'limited' &&
              recovery.recommendedMaxIntensity === 'moderate'))));
    const isMarathonPaceTargetWeek =
      typeof week.includeMarathonPace === 'boolean'
        ? week.includeMarathonPace
        : week.weekNumber === 14 || week.weekNumber === 16;
    const isIntegratedMarathonPaceSession =
      profile.goalType === 'marathon' &&
      isMarathonPaceTargetWeek &&
      week.weekType === 'build' &&
      week.allowQualityWorkouts === true &&
      !isHmTestWeek &&
      !is10kTestWeek &&
      wType === 'tempo' &&
      week.targetWeeklyKm >= 38.0 &&
      typeof targetRacePaceSecPerKm === 'number' &&
      Number.isFinite(targetRacePaceSecPerKm) &&
      targetRacePaceSecPerKm > 0 &&
      recoveryAllowsMarathonPace;
    const marathonPaceBlockKm = isIntegratedMarathonPaceSession
      ? round1(Math.max(3.0, km - 3.5))
      : 0;
    const marathonPaceRangeText = isIntegratedMarathonPaceSession
      ? `${formatPaceRangeDe((targetRacePaceSecPerKm as number) - 5, (targetRacePaceSecPerKm as number) + 5)} (Marathonpace-Abschnitt)`
      : null;
    const rec = reconcileWorkoutMath({
      workoutType: wType,
      targetDistanceKm: km,
      targetDurationMin: 0,
      targetPaceRange: '',
      avgRunPaceSecPerKm,
      targetRacePaceSecPerKm,
      aerobicContext,
      weekType: week.weekType,
    });

    const titleMap: Record<WorkoutType, string> = {
      easy_run:
        week.weekType === 'recovery'
          ? 'Sehr lockerer Grundlagenlauf'
          : week.weekType === 'taper'
            ? 'Lockerer Tapering-Lauf'
            : 'Lockerer Grundlagenlauf',
      recovery_run: 'Erholungslauf',
      long_run: isHmTestSession
        ? 'Kontrollierter Halbmarathon-Testlauf (21,1 km)'
        : isPostHmRecoveryLr
          ? 'Adaptiver Langer Lauf nach Halbmarathon (Regeneration)'
          : week.weekType === 'recovery'
            ? 'Verkürzter Langer Lauf (Regeneration)'
            : week.weekType === 'taper'
              ? 'Verkürzter Langer Lauf (Tapering)'
              : week.weekType === 'peak'
                ? 'Langer Lauf (Spitzenwoche – Orientierungswert)'
                : 'Langer Dauerlauf',
      tempo: is10kTestSession
        ? 'Kontrollierter 10-km-Leistungstest'
        : isIntegratedMarathonPaceSession
          ? 'Marathonpace-Einheit (integriert, inkl. Ein-/Auslaufen)'
          : 'Kontrollierter Tempolauf (inkl. Ein-/Auslaufen)',
      intervals: 'Dosierte Intervalle (inkl. Ein-/Auslaufen)',
      strength: 'Krafttraining',
      cross_training: 'Alternativtraining',
      rest: 'Ruhetag',
    };

    const labelMap: Record<WorkoutType, string> = {
      easy_run: 'Grundlagenlauf',
      recovery_run: 'Erholungslauf',
      long_run: isHmTestSession ? 'Halbmarathon-Test' : 'Langer Lauf',
      tempo: is10kTestSession
        ? '10-km-Test'
        : isIntegratedMarathonPaceSession
          ? 'Marathonpace-Lauf'
          : 'Tempolauf',
      intervals: 'Intervalle',
      strength: 'Krafttraining',
      cross_training: 'Cross-Training',
      rest: 'Ruhetag',
    };

    const intensity: WorkoutIntensity = is10kTestSession
      ? 'high'
      : isPostHmRecoveryLr || week.weekType === 'recovery'
        ? 'low'
        : wType === 'tempo' || wType === 'intervals' || wType === 'long_run'
          ? 'moderate'
          : 'low';

    const note = is10kTestSession
      ? 'Kontrollierter 10-km-Test (vorher 10 Min. locker aufwärmen): Gleichmäßig nach Gefühl (RPE 7–8/10) ohne erfundene Zielpace – liefert die Basis für realistisches B-Ziel & Pace-Steuerung.'
      : isIntegratedMarathonPaceSession
        ? `Integrierte Marathonpace-Einheit ohne Zusatzkilometer (bedingt): 2 km locker einlaufen, ca. ${formatKmDeNum(marathonPaceBlockKm)} km im Ziel-Marathontempo (~${formatPaceMinSec(targetRacePaceSecPerKm as number)} min/km, kontrolliert RPE 6/10), 1,5 km locker auslaufen. Freigabe erfolgt am Trainingstag anhand deiner aktuellen Recovery-Bewertung – nur bei guter Recovery durchführen (ohne Schmerzen, Krankheit oder erhöhte Ermüdung), sonst komplett als lockeren Grundlagenlauf laufen.`
        : isHmTestSession
        ? 'Halbmarathon-Leistungstest (21,1 km) bei kontrollierter Intensität (RPE 6–7/10, kein All-out-Wettkampf): Ziel ist die realistische Einschätzung von Ausdauer und Leistungsfähigkeit. Erste Hälfte ruhig anlaufen, ab km 5 Verpflegung testen (Gel/Iso).'
        : isPostHmRecoveryLr
          ? `Adaptiver Langer Lauf 7 Tage nach dem 21,1-km-Halbmarathon-Test (Orientierungswert ${formatKmDeNum(rec.targetDistanceKm)} km, max. 50 % Wochenanteil, kein Pflichtlauf): Gute Erholung: max. 12–14 km locker · Moderate Ermüdung: 8–10 km sehr locker oder Ruhetag · Starke Ermüdung: Ruhetag · Schmerzen oder Beschwerden: Lauf vollständig auslassen. Keine Tempo-/Intervalleinheiten in dieser Woche.`
          : isPostHmRecoveryWeek && wType === 'easy_run'
            ? `Orientierungswert (${formatKmDeNum(rec.targetDistanceKm)} km sehr locker im Gesprächstempo) – bei Ermüdung flexibel verkürzen oder durch einen Ruhetag ersetzen; bei Schmerzen oder Beschwerden vollständig auslassen.`
            : isPeakLongRun
            ? typeof targetRacePaceSecPerKm === 'number' &&
              targetRacePaceSecPerKm > 0 &&
              profile.goalType === 'marathon' &&
              recoveryAllowsMarathonPace &&
              hasProvenLoadTolerance &&
              rec.targetDistanceKm >= 24.0
              ? `Orientierungswert (${formatKmDeNum(rec.targetDistanceKm)} km, Spitzenwoche): Ruhiges aerobes Tempo, Verpflegung & Trinken üben (ca. 45–60 g KH/Std.). Optional – nur bei nachweislich guter Trainingsverträglichkeit der Vorwochen und sehr guter Recovery (nicht erzwingen!): letzte 5 km kontrolliert im Marathon-Renntempo (~${formatPaceMinSec(targetRacePaceSecPerKm)} min/km, RPE 6/10); bei Ermüdung komplett locker laufen oder verkürzen.`
              : `Orientierungswert (${formatKmDeNum(rec.targetDistanceKm)} km) – nur bei guter tatsächlicher Belastungsverträglichkeit vollständig laufen; bei Ermüdung oder Beschwerden reduziert der Coach die Distanz automatisch. Ruhiges aerobes Tempo, Verpflegung & Trinken üben (ca. 45–60 g KH/Std.).`
            : wType === 'tempo'
              ? '10 Min. locker einlaufen, Hauptteil kontrolliert zügig, 10 Min. locker auslaufen.'
              : wType === 'long_run'
                ? rec.targetDurationMin >= 90
                  ? 'Ruhiges aerobes Tempo – Verpflegung & Trinken üben (ca. 45–60 g KH/Std.) und auf Herzfrequenz-Drift achten.'
                  : 'Ruhiges, gleichmäßiges aerobes Tempo im Gesprächstempo.'
                : week.weekType === 'taper' && wType === 'easy_run' && idx <= 1
                  ? 'Locker im Gesprächstempo + 4–6 kurze Steigerungen à 15–20 Sek. (volle Gehpause) für neuromuskuläre Spritzigkeit.'
                  : week.weekType === 'taper' && wType === 'easy_run'
                    ? 'Sehr locker im Gesprächstempo – Fokus auf Frische und Erholung im Tapering.'
                    : week.weekType === 'recovery'
                      ? 'Bewusst ruhig und kurz zur gezielten Entlastung.'
                      : week.weekNumber >= 6 && wType === 'easy_run' && idx === 0
                        ? 'Lockeres Grundlagentempo – am Ende optional 4–6 lockere Steigerungen à 15–20 Sek. für Laufökonomie.'
                        : 'Lockeres aerobes Grundlagentempo ohne Leistungsdruck.';

    return {
      sessionDate: dateIso,
      weekday: getWeekdayDe(dateIso),
      title: titleMap[wType],
      workoutType: wType,
      workoutTypeLabel: labelMap[wType],
      intensity,
      targetDurationMin: rec.targetDurationMin,
      targetDistanceKm: rec.targetDistanceKm,
      targetPaceRange: marathonPaceRangeText ?? rec.targetPaceRange,
      targetHrHint: is10kTestSession
        ? 'Gesprächstest: einzelne Wörter · RPE 7–8/10 – gleichmäßig nach Körpergefühl ohne geschätzte Zielzeit.'
        : isHmTestSession
          ? 'Gesprächstest: kurze Sätze in Hälfte 1 · kontrollierte Intensität (RPE 6–7/10, kein All-out-Wettkampf) – Ausdauer & Verpflegung testen.'
          : buildAerobicEffortHint(wType, aerobicContext),
      notes: note,
    };
  });
}
