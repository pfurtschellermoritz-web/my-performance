/**
 * My Performance – Phase 3.1: Deterministische Recovery Engine
 *
 * Reine, seiteneffektfreie Berechnungslogik (keine Supabase-Abfragen).
 *
 * Verbindliche Zielgewichtung (bei vollstaendigen Daten & aktiven Baselines):
 * - HRV (RMSSD):         30 % (Kernfaktor, aktiv erst ab >= 14 gueltigen Vortagen im 30T-Fenster)
 * - Schlaf:              30 % (Kernfaktor)
 * - Ruhepuls (RHF):      20 % (Kernfaktor)
 * - Trainingsbelastung:  15 % (Kernfaktor)
 * - Stress / SpO2:        5 % (Zusatzfaktor; SpO2 primaer als Auffaelligkeitshinweis)
 *
 * Grundsaetze:
 * - Keine erfundenen Messwerte, keine Simulation fehlender HRV-Daten.
 * - Keine allgemeinen Bevoelkerungsdurchschnittswerte als persoenliche Baseline.
 * - Fehlende Werte werden niemals als 0 behandelt.
 * - Mindestens 2 geeignete Kernfaktoren erforderlich, sonst score = null ("Unzureichende Daten").
 * - Schmerzen oder Krankheitsgefuehl im Check-in ueberschreiben positive Wearable-Werte
 *   mit einer verbindlichen Sicherheitswarnung (keine medizinische Diagnose).
 * - Der aktive Marathon-Trainingsplan wird niemals automatisch veraendert.
 */

import {
  calculateMedian,
  calculatePersonalHrvBaseline,
  resolveDailyHrvRecords,
  shiftIsoDate,
  type HrvDataset,
  type PersonalHrvBaseline,
  type ResolvedDailyHrv,
} from './hrv-analytics.ts';

/** Strukturelle Entsprechung zu public.daily_health_metrics (Deno-kompatibel). */
export interface DailyHealthMetricRow {
  id?: string;
  user_id?: string;
  metric_date: string;
  resting_hr_bpm: number | null;
  hr_avg_bpm?: number | null;
  hr_min_bpm?: number | null;
  hr_max_bpm?: number | null;
  hr_sample_count?: number;
  sleep_total_minutes: number | null;
  sleep_score: number | null;
  sleep_deep_minutes: number | null;
  sleep_rem_minutes: number | null;
  sleep_light_minutes: number | null;
  sleep_wake_minutes: number | null;
  stress_avg: number | null;
  stress_max?: number | null;
  stress_latest: number | null;
  stress_sample_count?: number;
  spo2_avg_pct: number | null;
  spo2_min_pct: number | null;
  spo2_latest_pct: number | null;
  spo2_sample_count?: number;
  steps?: number | null;
  calories_kcal?: number | null;
  vo2_max?: number | null;
  training_load: number | null;
  full_recovery_time_raw?: string | null;
  hrv_rmssd_ms?: number | null;
  data_sources?: string[] | null;
  last_snapshot_id?: string | null;
  snapshot_count?: number | null;
}

/** Strukturelle Entsprechung zu public.strava_activities (Deno-kompatibel). */
export interface StravaActivityRow {
  id?: string;
  user_id?: string;
  activity_date: string;
  activity_category: 'running' | 'strength' | 'other' | string;
  moving_time_sec: number;
  distance_m: number;
  average_heartrate: number | null;
  has_heartrate?: boolean;
}

// --- Verbindliche Konstanten ---

export const RECOVERY_BASELINE_WINDOW_DAYS = 30;
export const RECOVERY_BASELINE_MIN_DAYS = 14;
export const RECOVERY_MIN_CORE_FACTORS = 2;

export const RECOVERY_TARGET_WEIGHTS = {
  hrv: 0.3,
  sleep: 0.3,
  restingHr: 0.2,
  trainingLoad: 0.15,
  stressSpo2: 0.05,
} as const;

export type RecoveryFactorKey = keyof typeof RECOVERY_TARGET_WEIGHTS;

const CORE_FACTOR_KEYS: readonly RecoveryFactorKey[] = [
  'hrv',
  'sleep',
  'restingHr',
  'trainingLoad',
];

// --- Eingabe-Typen ---

export interface DailyRecoveryCheckIn {
  metricDate: string; // YYYY-MM-DD
  feelingLevel: 1 | 2 | 3 | 4 | 5; // 1 = sehr schlecht, 5 = sehr gut
  sorenessLevel: 0 | 1 | 2 | 3; // 0 = kein Muskelkater, 3 = stark
  hasPain: boolean;
  painArea?: string | null;
  feelsSick: boolean;
  notes?: string | null;
}

export interface RecoveryEngineInput {
  referenceDate: string; // YYYY-MM-DD (Europe/Vienna)
  healthRows: DailyHealthMetricRow[];
  hrvDataset: HrvDataset;
  stravaActivities?: StravaActivityRow[];
  checkIn?: DailyRecoveryCheckIn | null;
}

// --- Baseline-Typen ---

export type MetricBaselineStatus = 'building' | 'ready';

export interface PersonalMetricBaseline {
  metric: 'restingHr' | 'sleepDuration' | 'stress' | 'trainingLoad' | 'spo2';
  status: MetricBaselineStatus;
  baselineValue: number | null;
  /** Median Absolute Deviation (robuste persoenliche Streuung im 30T-Fenster). */
  mad: number | null;
  daysCollected: number;
  daysRequired: number;
  windowDays: number;
  referenceDate: string;
}

export interface RecoveryBaselines {
  hrv: PersonalHrvBaseline;
  restingHr: PersonalMetricBaseline;
  sleepDuration: PersonalMetricBaseline;
  stress: PersonalMetricBaseline;
  trainingLoad: PersonalMetricBaseline;
  spo2: PersonalMetricBaseline;
}

// --- Breakdown-, Confidence- & Ergebnis-Typen ---

export type RecoveryFactorQuality =
  | 'optimal'
  | 'provisional_no_baseline'
  | 'baseline_building'
  | 'missing';

export interface RecoveryFactorBreakdown {
  key: RecoveryFactorKey;
  label: string;
  isCore: boolean;
  available: boolean;
  dataQuality: RecoveryFactorQuality;
  rawValue: number | null;
  rawDisplay: string;
  baselineValue: number | null;
  baselineDisplay: string;
  deviationValue: number | null;
  deviationDisplay: string;
  factorScore: number | null; // 0 - 100
  targetWeight: number; // 0.00 - 1.00
  effectiveWeight: number; // 0.00 - 1.00 (renormalisiert)
  pointsContribution: number; // Beitrag zum Gesamt-Score (0 - 100)
  explanation: string;
}

export type RecoveryConfidenceLevel = 'high' | 'medium' | 'limited' | 'insufficient';
export type RecoveryStatus = 'ready' | 'provisional' | 'insufficient_data';
export type RecoveryZone = 'green' | 'yellow' | 'red' | 'unavailable';
export type SafeTrainingIntensity = 'rest' | 'low' | 'moderate' | 'high' | 'unknown';
export type RecoverySafetyReason = string;

export interface RecoverySafetyOverride {
  active: boolean;
  hasPain: boolean;
  painArea: string | null;
  feelsSick: boolean;
  maxRecommendedIntensity: SafeTrainingIntensity;
  warningTitle: string | null;
  warningMessage: string | null;
  reasons: string[];
}

export interface RecoveryEvaluationResult {
  referenceDate: string;
  score: number | null; // 0 - 100 oder null bei unzureichenden Daten
  status: RecoveryStatus;
  statusLabel: string;
  zone: RecoveryZone;
  isProvisional: boolean;
  confidence: RecoveryConfidenceLevel;
  confidenceLabel: string;
  coveragePct: number; // 0 - 100 (Summe der Zielgewichte verfuegbarer Faktoren)
  availableCoreFactors: number;
  baselines: RecoveryBaselines;
  breakdown: RecoveryFactorBreakdown[];
  safetyOverride: RecoverySafetyOverride;
  recommendedIntensity: SafeTrainingIntensity;
  spo2AnomalyNotice: string | null;
  summary: string;
  notices: string[];
}

export interface RecoveryTrendPoint {
  metricDate: string;
  score: number | null;
  confidence: RecoveryConfidenceLevel;
  isProvisional: boolean;
  safetyOverrideActive: boolean;
}

export type RecoveryTrendDirection = 'improving' | 'stable' | 'declining' | 'insufficient';

export interface RecoveryTrendResult {
  windowDays: number;
  points: RecoveryTrendPoint[];
  validDays: number;
  medianScore: number | null;
  deltaVsWindowStart: number | null;
  consecutiveDecliningDays: number;
  direction: RecoveryTrendDirection;
  trendNotice: string | null;
}

export type RecoveryTrendSummary = RecoveryTrendResult;

// --- Mathematische Hilfsfunktionen ---

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatDeNumber(value: number, decimals = 0): string {
  if (decimals === 0) return String(Math.round(value));
  return value.toFixed(decimals).replace('.', ',');
}

function formatMinutesCompact(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * Gedämpfte lineare Interpolation zwischen (xMin -> yMin), (xMid -> yMid), (xMax -> yMax).
 * Werte ausserhalb [xMin, xMax] werden auf [xMin, xMax] geklemmt, damit Ausreisser
 * den Score nicht unbegrenzt dominieren.
 */
function piecewiseDampedScore(
  value: number,
  xMin: number,
  yMin: number,
  xMid: number,
  yMid: number,
  xMax: number,
  yMax: number
): number {
  const clamped = clamp(value, xMin, xMax);
  if (clamped <= xMid) {
    const ratio = xMid === xMin ? 0 : (clamped - xMin) / (xMid - xMin);
    return round1(yMin + ratio * (yMid - yMin));
  }
  const ratio = xMax === xMid ? 0 : (clamped - xMid) / (xMax - xMid);
  return round1(yMid + ratio * (yMax - yMid));
}

// --- 1. Persoenliche Baselines (30-Tage-Median, aktueller Tag ausgeschlossen) ---

export function calculateMetricBaseline(
  metric: PersonalMetricBaseline['metric'],
  healthRows: DailyHealthMetricRow[],
  referenceDate: string,
  extractor: (row: DailyHealthMetricRow) => number | null
): PersonalMetricBaseline {
  const windowStart = shiftIsoDate(referenceDate, -RECOVERY_BASELINE_WINDOW_DAYS);
  const valueByDate = new Map<string, number>();

  for (const row of healthRows) {
    // Streng vor referenceDate: aktueller Tag fliesst NIEMALS in die eigene Baseline ein
    if (row.metric_date < windowStart || row.metric_date >= referenceDate) {
      continue;
    }
    const extracted = extractor(row);
    if (typeof extracted === 'number' && Number.isFinite(extracted) && extracted > 0) {
      valueByDate.set(row.metric_date, extracted);
    }
  }

  const values = [...valueByDate.values()];
  const daysCollected = values.length;
  const isReady = daysCollected >= RECOVERY_BASELINE_MIN_DAYS;
  const baselineValue = isReady ? calculateMedian(values) : null;

  let mad: number | null = null;
  if (baselineValue !== null) {
    const absDeviations = values.map((v) => Math.abs(v - baselineValue)).sort((a, b) => a - b);
    const mid = Math.floor(absDeviations.length / 2);
    const rawMad =
      absDeviations.length % 2 === 1
        ? absDeviations[mid]
        : (absDeviations[mid - 1] + absDeviations[mid]) / 2;
    mad = round1(rawMad);
  }

  return {
    metric,
    status: isReady ? 'ready' : 'building',
    baselineValue,
    mad,
    daysCollected,
    daysRequired: RECOVERY_BASELINE_MIN_DAYS,
    windowDays: RECOVERY_BASELINE_WINDOW_DAYS,
    referenceDate,
  };
}

export function calculateRecoveryBaselines(
  healthRows: DailyHealthMetricRow[],
  resolvedHrvDays: ResolvedDailyHrv[],
  referenceDate: string
): RecoveryBaselines {
  const todayHrv =
    resolvedHrvDays.find((d) => d.metricDate === referenceDate)?.representativeMs ?? null;

  return {
    // Bestehende HRV-Analytics wiederverwenden (keine doppelte Logik)
    hrv: calculatePersonalHrvBaseline(resolvedHrvDays, referenceDate, todayHrv),
    restingHr: calculateMetricBaseline('restingHr', healthRows, referenceDate, (r) =>
      r.resting_hr_bpm !== null && r.resting_hr_bpm >= 25 && r.resting_hr_bpm <= 150
        ? r.resting_hr_bpm
        : null
    ),
    sleepDuration: calculateMetricBaseline('sleepDuration', healthRows, referenceDate, (r) =>
      r.sleep_total_minutes !== null && r.sleep_total_minutes > 0 && r.sleep_total_minutes <= 1200
        ? r.sleep_total_minutes
        : null
    ),
    stress: calculateMetricBaseline('stress', healthRows, referenceDate, (r) => {
      const s = r.stress_avg ?? r.stress_latest;
      return s !== null && s >= 1 && s <= 100 ? s : null;
    }),
    trainingLoad: calculateMetricBaseline('trainingLoad', healthRows, referenceDate, (r) =>
      r.training_load !== null && r.training_load > 0 && r.training_load <= 1000
        ? r.training_load
        : null
    ),
    spo2: calculateMetricBaseline('spo2', healthRows, referenceDate, (r) => {
      const o2 = r.spo2_avg_pct ?? r.spo2_latest_pct;
      return o2 !== null && o2 >= 70 && o2 <= 100 ? Number(o2) : null;
    }),
  };
}

// --- 2. Faktor-Bewertungsfunktionen (gedaempft, 0 - 100) ---

export function scoreHrvFactor(
  resolvedHrvDays: ResolvedDailyHrv[],
  hrvBaseline: PersonalHrvBaseline,
  referenceDate: string
): RecoveryFactorBreakdown {
  const todayHrv = resolvedHrvDays.find((d) => d.metricDate === referenceDate) ?? null;

  if (hrvBaseline.status !== 'ready' || hrvBaseline.baselineMs === null) {
    return {
      key: 'hrv',
      label: 'HRV (RMSSD)',
      isCore: true,
      available: false,
      dataQuality: 'baseline_building',
      rawValue: todayHrv?.representativeMs ?? null,
      rawDisplay: todayHrv ? `${formatDeNumber(todayHrv.representativeMs, 1)} ms` : '—',
      baselineValue: null,
      baselineDisplay: `Im Aufbau (${hrvBaseline.daysCollected}/${hrvBaseline.daysRequired} Tage)`,
      deviationValue: null,
      deviationDisplay: '—',
      factorScore: null,
      targetWeight: RECOVERY_TARGET_WEIGHTS.hrv,
      effectiveWeight: 0,
      pointsContribution: 0,
      explanation: `HRV-Baseline wird aufgebaut (${hrvBaseline.daysCollected}/${hrvBaseline.daysRequired} Messtage) – wird noch nicht gewichtet.`,
    };
  }

  if (!todayHrv) {
    return {
      key: 'hrv',
      label: 'HRV (RMSSD)',
      isCore: true,
      available: false,
      dataQuality: 'missing',
      rawValue: null,
      rawDisplay: '—',
      baselineValue: hrvBaseline.baselineMs,
      baselineDisplay: `${formatDeNumber(hrvBaseline.baselineMs, 1)} ms`,
      deviationValue: null,
      deviationDisplay: '—',
      factorScore: null,
      targetWeight: RECOVERY_TARGET_WEIGHTS.hrv,
      effectiveWeight: 0,
      pointsContribution: 0,
      explanation: 'Für diesen Tag liegt keine HRV-Messung vor.',
    };
  }

  const deltaPct = round1(
    ((todayHrv.representativeMs - hrvBaseline.baselineMs) / hrvBaseline.baselineMs) * 100
  );
  // Robuste HRV-Kurve mit plausiblem Optimalbereich (+10% bis +25%) und Abflachung darueber:
  // - <= 0%:   -25% -> 20, 0% -> 75 (geklemmt bei -25%)
  // - 0..+15%: 75 -> 94 (plausibler positiver Erholungsbereich)
  // - +15..+25%: 94 -> 95 (Plateau, keine lineare Ueberbelohnung)
  // - > +25%:  sanfte Daempfung von 95 (+25%) auf 78 (>= +50%), da extreme Ausreisser nach oben
  //            auf Messartefakte oder parasympathische Ueberreaktion hindeuten koennen.
  let factorScore: number;
  if (deltaPct <= 0) {
    factorScore = piecewiseDampedScore(deltaPct, -25, 20, 0, 75, 0, 75);
  } else if (deltaPct <= 15) {
    factorScore = piecewiseDampedScore(deltaPct, 0, 75, 15, 94, 15, 94);
  } else if (deltaPct <= 25) {
    factorScore = piecewiseDampedScore(deltaPct, 15, 94, 25, 95, 25, 95);
  } else {
    factorScore = piecewiseDampedScore(deltaPct, 25, 95, 50, 78, 50, 78);
  }

  const deltaSign = deltaPct > 0 ? '+' : '';
  const anomalyHint =
    deltaPct > 25
      ? ' Ungewöhnlich hohe HRV-Abweichung – Messqualität oder mögliche Ermüdungsreaktion prüfen.'
      : deltaPct < -25
        ? ' Deutlicher HRV-Abfall – Erholung und Belastung aufmerksam beobachten.'
        : '';

  return {
    key: 'hrv',
    label: 'HRV (RMSSD)',
    isCore: true,
    available: true,
    dataQuality: 'optimal',
    rawValue: todayHrv.representativeMs,
    rawDisplay: `${formatDeNumber(todayHrv.representativeMs, 1)} ms`,
    baselineValue: hrvBaseline.baselineMs,
    baselineDisplay: `${formatDeNumber(hrvBaseline.baselineMs, 1)} ms`,
    deviationValue: deltaPct,
    deviationDisplay: `${deltaSign}${formatDeNumber(deltaPct, 1)} %`,
    factorScore,
    targetWeight: RECOVERY_TARGET_WEIGHTS.hrv,
    effectiveWeight: 0,
    pointsContribution: 0,
    explanation: `HRV ${formatDeNumber(todayHrv.representativeMs, 1)} ms (${deltaSign}${formatDeNumber(deltaPct, 1)} % vs. 30T-Median ${formatDeNumber(hrvBaseline.baselineMs, 1)} ms).${anomalyHint}`,
  };
}

export function scoreSleepFactor(
  todayRow: DailyHealthMetricRow | null,
  sleepBaseline: PersonalMetricBaseline
): RecoveryFactorBreakdown {
  const sleepMin =
    todayRow && todayRow.sleep_total_minutes !== null && todayRow.sleep_total_minutes > 0
      ? todayRow.sleep_total_minutes
      : null;
  const sleepScore =
    todayRow && todayRow.sleep_score !== null && todayRow.sleep_score > 0
      ? clamp(todayRow.sleep_score, 0, 100)
      : null;

  if (sleepMin === null && sleepScore === null) {
    return {
      key: 'sleep',
      label: 'Schlaf',
      isCore: true,
      available: false,
      dataQuality: 'missing',
      rawValue: null,
      rawDisplay: '—',
      baselineValue: sleepBaseline.baselineValue,
      baselineDisplay:
        sleepBaseline.baselineValue !== null
          ? formatMinutesCompact(sleepBaseline.baselineValue)
          : `Im Aufbau (${sleepBaseline.daysCollected}/${sleepBaseline.daysRequired} Tage)`,
      deviationValue: null,
      deviationDisplay: '—',
      factorScore: null,
      targetWeight: RECOVERY_TARGET_WEIGHTS.sleep,
      effectiveWeight: 0,
      pointsContribution: 0,
      explanation: 'Keine Schlafdaten für diesen Tag vorhanden.',
    };
  }

  let durationScore: number | null = null;
  let deviationPct: number | null = null;
  const hasPersonalBaseline =
    sleepBaseline.status === 'ready' && sleepBaseline.baselineValue !== null;

  if (sleepMin !== null) {
    if (hasPersonalBaseline && sleepBaseline.baselineValue !== null) {
      deviationPct = round1(
        ((sleepMin - sleepBaseline.baselineValue) / sleepBaseline.baselineValue) * 100
      );
      // Gedaempfte Dauer-Bewertung relativ zur persoenlichen 30T-Baseline:
      // -35% -> 25, 0% -> 80, +20% -> 100
      durationScore = piecewiseDampedScore(deviationPct, -35, 25, 0, 80, 20, 100);
    } else {
      // Vorlaeufig ohne 14T-Baseline: konservative Dauer-Skala (240 min -> 25, 450 min -> 82, 540 min -> 96)
      durationScore = piecewiseDampedScore(sleepMin, 240, 25, 450, 82, 540, 96);
    }
  }

  // Kombination nur aus real vorhandenen Teilwerten (niemals fehlende Werte als 0)
  let combinedScore: number;
  if (durationScore !== null && sleepScore !== null) {
    combinedScore = durationScore * 0.6 + sleepScore * 0.4;
  } else if (durationScore !== null) {
    combinedScore = durationScore;
  } else {
    combinedScore = sleepScore as number;
  }

  // Optionaler sanfter Schlafphasen-Hinweis (max. +/- 4 Punkte, nur wenn Tief & REM vorhanden)
  if (
    sleepMin !== null &&
    todayRow &&
    todayRow.sleep_deep_minutes !== null &&
    todayRow.sleep_rem_minutes !== null &&
    todayRow.sleep_deep_minutes >= 0 &&
    todayRow.sleep_rem_minutes >= 0
  ) {
    const restorativeShare = (todayRow.sleep_deep_minutes + todayRow.sleep_rem_minutes) / sleepMin;
    if (restorativeShare >= 0.35) {
      combinedScore += 4;
    } else if (restorativeShare < 0.2) {
      combinedScore -= 4;
    }
  }

  const finalScore = round1(clamp(combinedScore, 0, 100));
  const rawDisplay = [
    sleepMin !== null ? formatMinutesCompact(sleepMin) : null,
    sleepScore !== null ? `Score ${Math.round(sleepScore)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const deviationDisplay =
    deviationPct !== null
      ? `${deviationPct > 0 ? '+' : ''}${formatDeNumber(deviationPct, 1)} %`
      : '—';

  return {
    key: 'sleep',
    label: 'Schlaf',
    isCore: true,
    available: true,
    dataQuality: hasPersonalBaseline ? 'optimal' : 'provisional_no_baseline',
    rawValue: sleepMin ?? sleepScore,
    rawDisplay,
    baselineValue: sleepBaseline.baselineValue,
    baselineDisplay:
      sleepBaseline.baselineValue !== null
        ? formatMinutesCompact(sleepBaseline.baselineValue)
        : `Im Aufbau (${sleepBaseline.daysCollected}/${sleepBaseline.daysRequired} Tage)`,
    deviationValue: deviationPct,
    deviationDisplay,
    factorScore: finalScore,
    targetWeight: RECOVERY_TARGET_WEIGHTS.sleep,
    effectiveWeight: 0,
    pointsContribution: 0,
    explanation: hasPersonalBaseline
      ? `Schlaf ${rawDisplay} (${deviationDisplay} vs. 30T-Median).`
      : `Schlaf ${rawDisplay} (vorläufig ohne 14-Tage-Schlaf-Baseline).`,
  };
}

export function scoreRestingHrFactor(
  todayRow: DailyHealthMetricRow | null,
  rhrBaseline: PersonalMetricBaseline
): RecoveryFactorBreakdown {
  const currentRhr =
    todayRow &&
    todayRow.resting_hr_bpm !== null &&
    todayRow.resting_hr_bpm >= 25 &&
    todayRow.resting_hr_bpm <= 150
      ? todayRow.resting_hr_bpm
      : null;

  if (rhrBaseline.status !== 'ready' || rhrBaseline.baselineValue === null) {
    return {
      key: 'restingHr',
      label: 'Ruhepuls',
      isCore: true,
      available: false,
      dataQuality: 'baseline_building',
      rawValue: currentRhr,
      rawDisplay: currentRhr !== null ? `${Math.round(currentRhr)} bpm` : '—',
      baselineValue: null,
      baselineDisplay: `Im Aufbau (${rhrBaseline.daysCollected}/${rhrBaseline.daysRequired} Tage)`,
      deviationValue: null,
      deviationDisplay: '—',
      factorScore: null,
      targetWeight: RECOVERY_TARGET_WEIGHTS.restingHr,
      effectiveWeight: 0,
      pointsContribution: 0,
      explanation: `Ruhepuls-Baseline wird aufgebaut (${rhrBaseline.daysCollected}/${rhrBaseline.daysRequired} Tage) – kein allgemeiner Durchschnittswert verwendet.`,
    };
  }

  if (currentRhr === null) {
    return {
      key: 'restingHr',
      label: 'Ruhepuls',
      isCore: true,
      available: false,
      dataQuality: 'missing',
      rawValue: null,
      rawDisplay: '—',
      baselineValue: rhrBaseline.baselineValue,
      baselineDisplay: `${formatDeNumber(rhrBaseline.baselineValue, 1)} bpm`,
      deviationValue: null,
      deviationDisplay: '—',
      factorScore: null,
      targetWeight: RECOVERY_TARGET_WEIGHTS.restingHr,
      effectiveWeight: 0,
      pointsContribution: 0,
      explanation: 'Für diesen Tag liegt kein Ruhepuls vor.',
    };
  }

  const deltaBpm = round1(currentRhr - rhrBaseline.baselineValue);
  // Persoenliche Streuung ueber skalierte MAD (robust gegen Ausreisser, Minimum 2,0 bpm):
  const spreadBpm = Math.max(2.0, (rhrBaseline.mad ?? 1.5) * 1.4826);
  const z = deltaBpm / spreadBpm;

  // Robuste RHF-Kurve (keine 100-Punkte-Ueberbewertung bei extrem tiefem Puls):
  // - z >= 0 (erhoeht):  0 -> 80, +3.5*spread -> 20 (geklemmt bei +3.5)
  // - -1.5 <= z < 0:     0 -> 80, -1.5*spread -> 93 (plausibler Optimalbereich)
  // - z < -1.5 (sehr tief): sanfte Daempfung von 93 auf 78 (<= -3.5*spread)
  let factorScore: number;
  if (z >= 0) {
    factorScore = piecewiseDampedScore(z, 0, 80, 3.5, 20, 3.5, 20);
  } else if (z >= -1.5) {
    factorScore = piecewiseDampedScore(z, -1.5, 93, 0, 80, 0, 80);
  } else {
    factorScore = piecewiseDampedScore(z, -3.5, 78, -1.5, 93, -1.5, 93);
  }

  const sign = deltaBpm > 0 ? '+' : '';
  const lowHint =
    z < -2.5
      ? ' Ungewöhnlich niedriger Ruhepuls im Vergleich zur persönlichen Streuung.'
      : '';

  return {
    key: 'restingHr',
    label: 'Ruhepuls',
    isCore: true,
    available: true,
    dataQuality: 'optimal',
    rawValue: currentRhr,
    rawDisplay: `${Math.round(currentRhr)} bpm`,
    baselineValue: rhrBaseline.baselineValue,
    baselineDisplay: `${formatDeNumber(rhrBaseline.baselineValue, 1)} bpm`,
    deviationValue: deltaBpm,
    deviationDisplay: `${sign}${formatDeNumber(deltaBpm, 1)} bpm`,
    factorScore,
    targetWeight: RECOVERY_TARGET_WEIGHTS.restingHr,
    effectiveWeight: 0,
    pointsContribution: 0,
    explanation: `Ruhepuls ${Math.round(currentRhr)} bpm (${sign}${formatDeNumber(deltaBpm, 1)} bpm vs. 30T-Median ${formatDeNumber(rhrBaseline.baselineValue, 1)} bpm, Streuung ±${formatDeNumber(spreadBpm, 1)} bpm).${lowHint}`,
  };
}

export function scoreTrainingLoadFactor(
  todayRow: DailyHealthMetricRow | null,
  loadBaseline: PersonalMetricBaseline,
  stravaActivities: StravaActivityRow[],
  referenceDate: string
): RecoveryFactorBreakdown {
  const currentLoad =
    todayRow && todayRow.training_load !== null && todayRow.training_load > 0
      ? todayRow.training_load
      : null;

  // Primaer: Amazfit Training Load gegen persoenlichen 30T-Median (ungerundetes Verhaeltnis!)
  if (
    currentLoad !== null &&
    loadBaseline.status === 'ready' &&
    loadBaseline.baselineValue !== null &&
    loadBaseline.baselineValue > 0
  ) {
    const ratio = currentLoad / loadBaseline.baselineValue;
    const deltaPct = round1((ratio - 1) * 100);
    // Gedaempfte Belastungs-Erholungs-Skala:
    // ratio 0.5 (sehr leicht/erholt) -> 95, ratio 1.0 (gewohnte Belastung) -> 78, ratio 1.8 (sehr hoch) -> 25
    const factorScore = piecewiseDampedScore(ratio, 0.5, 95, 1.0, 78, 1.8, 25);
    const sign = deltaPct > 0 ? '+' : '';

    return {
      key: 'trainingLoad',
      label: 'Trainingsbelastung',
      isCore: true,
      available: true,
      dataQuality: 'optimal',
      rawValue: currentLoad,
      rawDisplay: `Load ${Math.round(currentLoad)}`,
      baselineValue: loadBaseline.baselineValue,
      baselineDisplay: `Median ${formatDeNumber(loadBaseline.baselineValue, 0)}`,
      deviationValue: deltaPct,
      deviationDisplay: `${sign}${formatDeNumber(deltaPct, 0)} %`,
      factorScore,
      targetWeight: RECOVERY_TARGET_WEIGHTS.trainingLoad,
      effectiveWeight: 0,
      pointsContribution: 0,
      explanation: `Amazfit Training Load ${Math.round(currentLoad)} (${sign}${formatDeNumber(deltaPct, 0)} % vs. 30T-Median).`,
    };
  }

  // Sekundaer: Strava Akut- (7T) vs. gewohnte 28T-Wochenbelastung (rein selbstreferenziell)
  const start28 = shiftIsoDate(referenceDate, -28);
  const start7 = shiftIsoDate(referenceDate, -7);
  const windowActs = stravaActivities.filter(
    (a) => a.activity_date >= start28 && a.activity_date < referenceDate && a.moving_time_sec > 0
  );

  if (windowActs.length >= 4) {
    const acuteMin =
      windowActs
        .filter((a) => a.activity_date >= start7)
        .reduce((sum, a) => sum + a.moving_time_sec, 0) / 60;
    const chronicWeeklyMin = windowActs.reduce((sum, a) => sum + a.moving_time_sec, 0) / 60 / 4;

    if (chronicWeeklyMin > 0) {
      const ratio = acuteMin / chronicWeeklyMin;
      const deltaPct = round1((ratio - 1) * 100);
      const factorScore = piecewiseDampedScore(ratio, 0.5, 92, 1.0, 78, 1.8, 30);
      const sign = deltaPct > 0 ? '+' : '';

      return {
        key: 'trainingLoad',
        label: 'Trainingsbelastung',
        isCore: true,
        available: true,
        dataQuality: 'provisional_no_baseline',
        rawValue: Math.round(acuteMin),
        rawDisplay: `${Math.round(acuteMin)} Min. (7T Strava)`,
        baselineValue: Math.round(chronicWeeklyMin),
        baselineDisplay: `${Math.round(chronicWeeklyMin)} Min./Wo.`,
        deviationValue: deltaPct,
        deviationDisplay: `${sign}${formatDeNumber(deltaPct, 0)} %`,
        factorScore,
        targetWeight: RECOVERY_TARGET_WEIGHTS.trainingLoad,
        effectiveWeight: 0,
        pointsContribution: 0,
        explanation: `Strava 7T-Umfang ${Math.round(acuteMin)} Min. (${sign}${formatDeNumber(deltaPct, 0)} % vs. 28T-Wochenschnitt).`,
      };
    }
  }

  return {
    key: 'trainingLoad',
    label: 'Trainingsbelastung',
    isCore: true,
    available: false,
    dataQuality: currentLoad !== null ? 'baseline_building' : 'missing',
    rawValue: currentLoad,
    rawDisplay: currentLoad !== null ? `Load ${Math.round(currentLoad)}` : '—',
    baselineValue: loadBaseline.baselineValue,
    baselineDisplay: `Im Aufbau (${loadBaseline.daysCollected}/${loadBaseline.daysRequired} Tage)`,
    deviationValue: null,
    deviationDisplay: '—',
    factorScore: null,
    targetWeight: RECOVERY_TARGET_WEIGHTS.trainingLoad,
    effectiveWeight: 0,
    pointsContribution: 0,
    explanation: 'Noch keine ausreichende persönliche Belastungs-Baseline vorhanden.',
  };
}

export function scoreStressSpo2Factor(
  todayRow: DailyHealthMetricRow | null,
  stressBaseline: PersonalMetricBaseline,
  spo2Baseline: PersonalMetricBaseline
): { breakdown: RecoveryFactorBreakdown; spo2AnomalyNotice: string | null } {
  const currentStress =
    todayRow !== null ? (todayRow.stress_avg ?? todayRow.stress_latest) : null;
  const validStress =
    currentStress !== null && currentStress >= 1 && currentStress <= 100 ? currentStress : null;

  const rawSpo2 =
    todayRow !== null ? (todayRow.spo2_avg_pct ?? todayRow.spo2_latest_pct) : null;
  const validSpo2 =
    rawSpo2 !== null && Number(rawSpo2) >= 70 && Number(rawSpo2) <= 100 ? Number(rawSpo2) : null;

  // SpO2 nur als Auffaelligkeitshinweis (kein linearer Haupttreiber!)
  let spo2AnomalyNotice: string | null = null;
  let spo2Penalty = 0;

  if (validSpo2 !== null) {
    if (
      spo2Baseline.status === 'ready' &&
      spo2Baseline.baselineValue !== null &&
      validSpo2 <= spo2Baseline.baselineValue - 2.0
    ) {
      const drop = round1(spo2Baseline.baselineValue - validSpo2);
      spo2AnomalyNotice = `SpO₂ (${formatDeNumber(validSpo2, 1)} %) liegt ${formatDeNumber(drop, 1)} %-Punkte unter deinem 30T-Normalwert (${formatDeNumber(spo2Baseline.baselineValue, 1)} %).`;
      spo2Penalty = 15;
    } else if (validSpo2 < 94) {
      spo2AnomalyNotice = `SpO₂-Messwert (${formatDeNumber(validSpo2, 1)} %) ist auffällig niedrig – bei Unwohlsein oder erneuter Auffälligkeit bitte prüfen (keine medizinische Diagnose).`;
      spo2Penalty = 15;
    }
  }

  if (
    validStress === null ||
    stressBaseline.status !== 'ready' ||
    stressBaseline.baselineValue === null
  ) {
    return {
      spo2AnomalyNotice,
      breakdown: {
        key: 'stressSpo2',
        label: 'Stress / SpO₂',
        isCore: false,
        available: false,
        dataQuality: validStress !== null ? 'baseline_building' : 'missing',
        rawValue: validStress,
        rawDisplay: validStress !== null ? `Stress ${Math.round(validStress)}` : '—',
        baselineValue: stressBaseline.baselineValue,
        baselineDisplay:
          stressBaseline.baselineValue !== null
            ? `Median ${formatDeNumber(stressBaseline.baselineValue, 0)}`
            : `Im Aufbau (${stressBaseline.daysCollected}/${stressBaseline.daysRequired} Tage)`,
        deviationValue: null,
        deviationDisplay: '—',
        factorScore: null,
        targetWeight: RECOVERY_TARGET_WEIGHTS.stressSpo2,
        effectiveWeight: 0,
        pointsContribution: 0,
        explanation:
          spo2AnomalyNotice ??
          'Stress-Baseline wird noch aufgebaut; SpO₂ dient ausschließlich als Auffälligkeitshinweis.',
      },
    };
  }

  const deltaStress = round1(validStress - stressBaseline.baselineValue);
  // Gedaempfte Stress-Skala: -25 -> 96, 0 -> 78, +30 -> 25
  const baseStressScore = piecewiseDampedScore(deltaStress, -25, 96, 0, 78, 30, 25);
  const finalScore = round1(clamp(baseStressScore - spo2Penalty, 0, 100));
  const sign = deltaStress > 0 ? '+' : '';

  return {
    spo2AnomalyNotice,
    breakdown: {
      key: 'stressSpo2',
      label: 'Stress / SpO₂',
      isCore: false,
      available: true,
      dataQuality: 'optimal',
      rawValue: validStress,
      rawDisplay:
        validSpo2 !== null
          ? `Stress ${Math.round(validStress)} · SpO₂ ${formatDeNumber(validSpo2, 1)} %`
          : `Stress ${Math.round(validStress)}`,
      baselineValue: stressBaseline.baselineValue,
      baselineDisplay: `Median ${formatDeNumber(stressBaseline.baselineValue, 0)}`,
      deviationValue: deltaStress,
      deviationDisplay: `${sign}${formatDeNumber(deltaStress, 0)}`,
      factorScore: finalScore,
      targetWeight: RECOVERY_TARGET_WEIGHTS.stressSpo2,
      effectiveWeight: 0,
      pointsContribution: 0,
      explanation: spo2AnomalyNotice
        ? `Stress ${Math.round(validStress)} (${sign}${formatDeNumber(deltaStress, 0)} vs. 30T-Median). Hinweis: ${spo2AnomalyNotice}`
        : `Stress ${Math.round(validStress)} (${sign}${formatDeNumber(deltaStress, 0)} vs. 30T-Median).`,
    },
  };
}

// --- 3. Subjektiver Check-in & Sicherheits-Override ---

export function evaluateSafetyOverride(
  checkIn?: DailyRecoveryCheckIn | null
): RecoverySafetyOverride {
  if (!checkIn) {
    return {
      active: false,
      hasPain: false,
      painArea: null,
      feelsSick: false,
      maxRecommendedIntensity: 'high',
      warningTitle: null,
      warningMessage: null,
      reasons: [],
    };
  }

  const hasMildDiscomfort = !checkIn.hasPain && !checkIn.feelsSick && (checkIn.sorenessLevel >= 2 || checkIn.feelingLevel <= 2);

  if (!checkIn.hasPain && !checkIn.feelsSick && !hasMildDiscomfort) {
    return {
      active: false,
      hasPain: false,
      painArea: null,
      feelsSick: false,
      maxRecommendedIntensity: 'high',
      warningTitle: null,
      warningMessage: null,
      reasons: [],
    };
  }

  const reasons: string[] = [];
  if (checkIn.feelsSick) {
    reasons.push('Krankheitsgefühl im Tages-Check-in gemeldet.');
  }
  if (checkIn.hasPain) {
    const areaText = checkIn.painArea?.trim() ? ` (${checkIn.painArea.trim()})` : '';
    reasons.push(`Schmerzen / Beschwerden${areaText} im Tages-Check-in gemeldet.`);
  }
  if (hasMildDiscomfort) {
    reasons.push('Deutlicher Muskelkater oder gedrücktes Befinden im Tages-Check-in gemeldet.');
  }

  // Verbindliche Sicherheitsregeln:
  // - Krankheitsgefuehl oder Schmerzen -> zwingend 'rest'
  // - Leichte Beschwerden / deutlicher Muskelkater ohne Schmerzen -> maximal 'low'
  const maxIntensity: SafeTrainingIntensity =
    checkIn.feelsSick || checkIn.hasPain ? 'rest' : 'low';

  const warningTitle = checkIn.feelsSick
    ? 'Sicherheitshinweis: Krankheitsgefühl hat Vorrang'
    : checkIn.hasPain
      ? 'Sicherheitshinweis: Schmerzen haben Vorrang'
      : 'Hinweis: Belastung heute niedrig halten';

  const warningMessage = checkIn.feelsSick
    ? 'Bei Krankheitsgefühl wird unabhängig vom Wearable-Score kein Training empfohlen. Bitte schone dich und kläre anhaltende Symptome ärztlich ab (keine medizinische Diagnose).'
    : checkIn.hasPain
      ? 'Gemeldete Schmerzen haben immer Vorrang vor Wearable-Werten. Heute bitte pausieren und Beschwerden bei Bedarf ärztlich abklären (keine medizinische Diagnose).'
      : 'Leichte Beschwerden bzw. deutlicher Muskelkater gemeldet – heute maximal lockere, niedrige Belastung einplanen.';

  return {
    active: true,
    hasPain: checkIn.hasPain,
    painArea: checkIn.painArea?.trim() || null,
    feelsSick: checkIn.feelsSick,
    maxRecommendedIntensity: maxIntensity,
    warningTitle,
    warningMessage,
    reasons,
  };
}

// --- 4. Confidence & Gesamt-Score ---

export function determineConfidenceLevel(
  coveragePct: number,
  hrvAvailable: boolean,
  availableCoreFactors: number,
  hasProvisionalCoreFactor = false
): { level: RecoveryConfidenceLevel; label: string } {
  if (availableCoreFactors < RECOVERY_MIN_CORE_FACTORS) {
    return { level: 'insufficient', label: 'Unzureichende Daten' };
  }
  // Confidence 'high' nur bei >= 80% Abdeckung, aktiver HRV-Baseline UND echten Baselines fuer alle aktiven Kernfaktoren
  if (coveragePct >= 80 && hrvAvailable && !hasProvisionalCoreFactor) {
    return { level: 'high', label: 'Hoch' };
  }
  if (coveragePct >= 50) {
    return { level: 'medium', label: 'Mittel' };
  }
  return { level: 'limited', label: 'Eingeschränkt' };
}

function getZoneForScore(score: number | null): RecoveryZone {
  if (score === null) return 'unavailable';
  if (score >= 67) return 'green';
  if (score >= 34) return 'yellow';
  return 'red';
}

function getBaseIntensityForScore(score: number | null): SafeTrainingIntensity {
  if (score === null) return 'unknown';
  if (score >= 67) return 'high';
  if (score >= 34) return 'moderate';
  return 'low';
}

const INTENSITY_RANK: Record<SafeTrainingIntensity, number> = {
  unknown: -1,
  rest: 0,
  low: 1,
  moderate: 2,
  high: 3,
};

function capIntensity(
  desired: SafeTrainingIntensity,
  maxAllowed: SafeTrainingIntensity
): SafeTrainingIntensity {
  if (desired === 'unknown') return maxAllowed;
  return INTENSITY_RANK[desired] <= INTENSITY_RANK[maxAllowed] ? desired : maxAllowed;
}

/**
 * Zentrale Einstiegsfunktion der Recovery Engine fuer einen konkreten Referenztag.
 */
export function evaluateDailyRecovery(input: RecoveryEngineInput): RecoveryEvaluationResult {
  const { referenceDate, healthRows, hrvDataset, stravaActivities = [], checkIn = null } = input;

  const resolvedHrvDays = resolveDailyHrvRecords(hrvDataset);
  const baselines = calculateRecoveryBaselines(healthRows, resolvedHrvDays, referenceDate);
  const todayRow = healthRows.find((r) => r.metric_date === referenceDate) ?? null;

  const hrvFactor = scoreHrvFactor(resolvedHrvDays, baselines.hrv, referenceDate);
  const sleepFactor = scoreSleepFactor(todayRow, baselines.sleepDuration);
  const rhrFactor = scoreRestingHrFactor(todayRow, baselines.restingHr);
  const loadFactor = scoreTrainingLoadFactor(
    todayRow,
    baselines.trainingLoad,
    stravaActivities,
    referenceDate
  );
  const { breakdown: stressFactor, spo2AnomalyNotice } = scoreStressSpo2Factor(
    todayRow,
    baselines.stress,
    baselines.spo2
  );

  const rawFactors: RecoveryFactorBreakdown[] = [
    hrvFactor,
    sleepFactor,
    rhrFactor,
    loadFactor,
    stressFactor,
  ];

  const availableFactors = rawFactors.filter((f) => f.available && f.factorScore !== null);
  const availableCoreFactors = availableFactors.filter((f) =>
    CORE_FACTOR_KEYS.includes(f.key)
  ).length;

  const rawTargetWeightSum = availableFactors.reduce((sum, f) => sum + f.targetWeight, 0);
  const coveragePct = Math.round(rawTargetWeightSum * 100);
  const hrvAvailable = hrvFactor.available;
  const hasProvisionalCoreFactor = availableFactors.some(
    (f) => CORE_FACTOR_KEYS.includes(f.key) && f.dataQuality === 'provisional_no_baseline'
  );

  const safetyOverride = evaluateSafetyOverride(checkIn);
  const { level: confidence, label: confidenceLabel } = determineConfidenceLevel(
    coveragePct,
    hrvAvailable,
    availableCoreFactors,
    hasProvisionalCoreFactor
  );

  const notices: string[] = [];
  if (baselines.hrv.status !== 'ready') {
    notices.push(
      `HRV-Baseline im Aufbau (${baselines.hrv.daysCollected}/${baselines.hrv.daysRequired} Messtage) – vorläufige Bewertung ohne HRV.`
    );
  }
  if (hrvFactor.available && hrvFactor.deviationValue !== null && hrvFactor.deviationValue > 25) {
    notices.push(
      `Ungewöhnlich hohe HRV-Abweichung (+${formatDeNumber(hrvFactor.deviationValue, 1)} %) – Messqualität oder mögliche Ermüdungsreaktion prüfen.`
    );
  }
  if (spo2AnomalyNotice) {
    notices.push(spo2AnomalyNotice);
  }
  if (safetyOverride.active && safetyOverride.warningMessage) {
    notices.unshift(safetyOverride.warningMessage);
  }

  // Mindestbedingung: mindestens 2 Kernfaktoren erforderlich
  if (availableCoreFactors < RECOVERY_MIN_CORE_FACTORS || rawTargetWeightSum <= 0) {
    return {
      referenceDate,
      score: null,
      status: 'insufficient_data',
      statusLabel: 'Unzureichende Daten',
      zone: 'unavailable',
      isProvisional: false,
      confidence: 'insufficient',
      confidenceLabel: 'Unzureichende Daten',
      coveragePct,
      availableCoreFactors,
      baselines,
      breakdown: rawFactors,
      safetyOverride,
      recommendedIntensity: safetyOverride.active
        ? safetyOverride.maxRecommendedIntensity
        : 'unknown',
      spo2AnomalyNotice,
      summary: safetyOverride.active
        ? safetyOverride.warningMessage ?? 'Sicherheitshinweis aktiv.'
        : 'Nicht genügend Daten für eine verlässliche Einschätzung.',
      notices,
    };
  }

  // Dynamische Neugewichtung (Renormalisierung der verfuegbaren Faktoren auf 100 %)
  let weightedSum = 0;
  const breakdown: RecoveryFactorBreakdown[] = rawFactors.map((factor) => {
    if (!factor.available || factor.factorScore === null) {
      return {
        ...factor,
        effectiveWeight: 0,
        pointsContribution: 0,
      };
    }
    const effectiveWeight = factor.targetWeight / rawTargetWeightSum;
    const contribution = factor.factorScore * effectiveWeight;
    weightedSum += contribution;
    return {
      ...factor,
      effectiveWeight: round1(effectiveWeight * 100) / 100,
      pointsContribution: round1(contribution),
    };
  });

  const score = Math.round(clamp(weightedSum, 0, 100));
  const isProvisional = !hrvAvailable || coveragePct < 80 || hasProvisionalCoreFactor;
  const status: RecoveryStatus = isProvisional ? 'provisional' : 'ready';
  const statusLabel = isProvisional ? 'Vorläufiger Recovery Score' : 'Recovery Score';
  const zone = getZoneForScore(score);

  const baseIntensity = getBaseIntensityForScore(score);
  // Bei eingeschraenkter Aussagekraft (confidence === 'limited') maximal 'moderate' empfehlen;
  // der Recovery Score selbst bleibt vollstaendig unveraendert.
  const confidenceCappedIntensity =
    confidence === 'limited' ? capIntensity(baseIntensity, 'moderate') : baseIntensity;
  const recommendedIntensity = safetyOverride.active
    ? capIntensity(confidenceCappedIntensity, safetyOverride.maxRecommendedIntensity)
    : confidenceCappedIntensity;

  const summary = safetyOverride.active
    ? `${safetyOverride.warningTitle}: Trotz rechnerischem Wearable-Wert (${score}/100) haben gemeldete Beschwerden Vorrang.`
    : isProvisional
      ? `Vorläufiger Recovery Score ${score}/100 (Aussagekraft: ${confidenceLabel}, ${coveragePct} % Datenabdeckung).`
      : `Recovery Score ${score}/100 (Aussagekraft: ${confidenceLabel}, ${coveragePct} % Datenabdeckung inkl. HRV-Baseline).`;

  return {
    referenceDate,
    score,
    status,
    statusLabel,
    zone,
    isProvisional,
    confidence,
    confidenceLabel,
    coveragePct,
    availableCoreFactors,
    baselines,
    breakdown,
    safetyOverride,
    recommendedIntensity,
    spo2AnomalyNotice,
    summary,
    notices,
  };
}

// --- 5. Mehrtages-Trendanalyse ---

export function calculateRecoveryTrend(params: {
  endDate: string; // YYYY-MM-DD
  windowDays?: number; // z. B. 7 oder 14
  healthRows: DailyHealthMetricRow[];
  hrvDataset: HrvDataset;
  stravaActivities?: StravaActivityRow[];
  checkInsByDate?: Record<string, DailyRecoveryCheckIn>;
}): RecoveryTrendResult {
  const windowDays = Math.max(2, params.windowDays ?? 7);
  const points: RecoveryTrendPoint[] = [];

  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    const dayIso = shiftIsoDate(params.endDate, -offset);
    const evaluated = evaluateDailyRecovery({
      referenceDate: dayIso,
      healthRows: params.healthRows,
      hrvDataset: params.hrvDataset,
      stravaActivities: params.stravaActivities ?? [],
      checkIn: params.checkInsByDate?.[dayIso] ?? null,
    });

    points.push({
      metricDate: dayIso,
      score: evaluated.score,
      confidence: evaluated.confidence,
      isProvisional: evaluated.isProvisional,
      safetyOverrideActive: evaluated.safetyOverride.active,
    });
  }

  const validPoints = points.filter((p): p is RecoveryTrendPoint & { score: number } => p.score !== null);
  const validScores = validPoints.map((p) => p.score);
  const medianScore = calculateMedian(validScores);

  let deltaVsWindowStart: number | null = null;
  let direction: RecoveryTrendDirection = 'insufficient';
  let consecutiveDecliningDays = 0;

  if (validPoints.length >= 2) {
    const first = validPoints[0].score;
    const last = validPoints[validPoints.length - 1].score;
    deltaVsWindowStart = Math.round(last - first);

    if (deltaVsWindowStart >= 5) {
      direction = 'improving';
    } else if (deltaVsWindowStart <= -5) {
      direction = 'declining';
    } else {
      direction = 'stable';
    }

    for (let i = validPoints.length - 1; i > 0; i -= 1) {
      if (validPoints[i].score < validPoints[i - 1].score) {
        consecutiveDecliningDays += 1;
      } else {
        break;
      }
    }
  }

  let trendNotice: string | null = null;
  if (consecutiveDecliningDays >= 3) {
    trendNotice = `Recovery-Trend rückläufig (${consecutiveDecliningDays} Tage in Folge gesunken) – Belastung im Blick behalten.`;
  } else if (direction === 'improving' && deltaVsWindowStart !== null) {
    trendNotice = `Recovery-Trend steigend (+${deltaVsWindowStart} Punkte im ${windowDays}-Tage-Verlauf).`;
  } else if (direction === 'declining' && deltaVsWindowStart !== null) {
    trendNotice = `Recovery-Trend leicht fallend (${deltaVsWindowStart} Punkte im ${windowDays}-Tage-Verlauf).`;
  }

  return {
    windowDays,
    points,
    validDays: validPoints.length,
    medianScore,
    deltaVsWindowStart,
    consecutiveDecliningDays,
    direction,
    trendNotice,
  };
}
