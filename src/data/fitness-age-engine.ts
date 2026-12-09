/**
 * My Performance 2.0 – Phase 5.3 (v1.1.0): Fitness Age & Fitness Score Engine
 *
 * Reine, deterministische, React-unabhaengige Berechnungs-Engine gemaess der
 * verabschiedeten Spezifikation v1.1.0:
 *
 * 1. Fitness Age & VO2max-Referenz (HUNT3, Loe et al., PLoS ONE 2013):
 *    - Kontinuierliche lineare Interpolation von Mittelwert ± SD zwischen Dekaden-Mittelpunkten
 *      (kein harter Geburtstagssprung zwischen Altersdekaden).
 *    - Primäre Einordnung: z-Wert & geschätztes Perzentil; Fitness Age nur als nachgeordnete
 *      Übersetzung innerhalb des gültigen Referenzbereichs (keine Extrapolation).
 *    - Ehrlicher VO2max-Aktualitätsstatus auf Basis tatsächlicher Wertänderungen / Ersterfassung
 *      (wiederholte unveränderte Syncs verlängern die Aktualität NICHT künstlich).
 *
 * 2. Fitness Score (0-100, eigene My-Performance-Produktentscheidung – keine medizinische Skala):
 *    - Ausgewogene Gewichtung: 25 / 20 / 20 / 20 / 15 % (Designentscheidung).
 *    - Klare Trennung in Capacity (Herz-Kreislauf 25 %) und Habits (Ausdauer 20 %, Kraft 20 %,
 *      Schlaf 20 %, Alltagsaktivität 15 %).
 *    - Gleitendes 28-Tage-Fenster mit internen 4×7-Tage-Blöcken (architektonisch erweiterbar).
 *    - Striktes 3-Stufen-Datenmodell je Säule: `valid` | `true_zero` | `insufficient_data`.
 *    - Alltagsaktivität bevorzugt bei ≥ 4 lauf-freien Amazfit-Tagen deren Median (sonst Hinweis).
 *    - HRV bleibt vollständig außerhalb beider Kennzahlen (Teil des Recovery-Systems).
 */

import type { SvgSparklinePoint } from '@/components/charts/svg-charts';
import {
  filterAmazfitHealthRows,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import {
  calculateChronologicalAgeYears,
  type FitnessReferenceGroup,
  type LocalFitnessProfile,
} from '@/services/fitness-profile';
import { shiftIsoDate } from '@/services/hrv-analytics';
import type { StravaActivityRow } from '@/services/strava';
import { mergeStravaAndStrengthWorkouts } from '@/services/strength/strength-linking';
import type { StrengthWorkoutRow } from '@/types/strength';

export const FITNESS_MODEL_VERSION = '1.1.0' as const;
/** Maximales Aktualitaetsfenster (in Tagen) fuer historische VO2max-Verbindungslinien. */
export const VO2_HISTORY_VALIDITY_DAYS = 30 as const;

// --- FRIEND 2022 Laufband-CPET Referenzwerte (Kaminsky et al., Mayo Clin Proc 2022, PMID 34809986; RER >= 1.10) ---
// Quelle verifiziert gegen JimPeterman/FRIENDanalysis/R/FRIENDpercentile.R (ref_edition = 2, Treadmill).
// Stuetzstellen in 5er-Schritten von P5 bis P95 (keine Extrapolation ueber P95 oder unter P5).

export const FRIEND_2022_PERCENTILE_STEPS = [
  5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95,
] as const;

export interface Friend2022DecadeRow {
  label: string;
  minAge: number;
  maxAge: number;
  /** VO2max-Stuetzstellen (ml/kg/min) fuer P5, P10, ..., P95 (aufsteigend). */
  values: readonly number[];
}

export const FRIEND_2022_TREADMILL_TABLE: Record<'male' | 'female', readonly Friend2022DecadeRow[]> = {
  male: [
    {
      label: '20–29',
      minAge: 20,
      maxAge: 29,
      values: [24.8, 28.8, 32.0, 34.8, 37.3, 39.2, 41.0, 42.8, 44.2, 45.4, 46.9, 48.2, 49.4, 50.9, 52.6, 54.2, 56.0, 57.8, 62.1],
    },
    {
      label: '30–39',
      minAge: 30,
      maxAge: 39,
      values: [20.6, 25.0, 27.2, 29.4, 31.3, 32.8, 34.3, 35.9, 37.4, 38.6, 40.1, 41.9, 43.5, 45.1, 46.5, 48.7, 51.2, 54.3, 57.9],
    },
    {
      label: '40–49',
      minAge: 40,
      maxAge: 49,
      values: [19.7, 22.9, 25.4, 26.9, 28.4, 29.7, 31.1, 32.1, 33.4, 34.8, 36.0, 37.2, 38.5, 40.0, 41.8, 44.0, 46.1, 49.5, 53.2],
    },
    {
      label: '50–59',
      minAge: 50,
      maxAge: 59,
      values: [16.5, 19.2, 21.4, 22.7, 23.9, 25.3, 26.2, 27.2, 28.2, 29.4, 30.7, 31.8, 32.9, 34.1, 35.5, 37.5, 40.1, 42.7, 46.8],
    },
    {
      label: '60–69',
      minAge: 60,
      maxAge: 69,
      values: [13.8, 16.1, 17.5, 18.6, 19.7, 20.8, 21.8, 22.8, 23.6, 24.4, 25.3, 26.5, 27.6, 28.7, 29.9, 31.6, 33.6, 36.4, 40.2],
    },
    {
      label: '70–79',
      minAge: 70,
      maxAge: 79,
      values: [11.6, 13.6, 15.0, 16.0, 16.8, 17.6, 18.5, 19.3, 19.9, 20.6, 21.5, 22.3, 22.9, 23.9, 25.0, 26.3, 27.6, 29.6, 35.2],
    },
    {
      label: '80–89',
      minAge: 80,
      maxAge: 89,
      values: [12.2, 13.2, 13.9, 15.3, 15.9, 16.1, 16.3, 16.7, 17.0, 17.7, 18.3, 18.8, 19.5, 20.4, 20.9, 21.8, 22.3, 23.6, 25.6],
    },
  ],
  female: [
    {
      label: '20–29',
      minAge: 20,
      maxAge: 29,
      values: [19.3, 22.2, 24.5, 26.6, 28.6, 29.9, 31.3, 32.7, 34.2, 35.6, 36.8, 38.0, 39.6, 41.2, 42.2, 44.1, 45.4, 47.3, 50.1],
    },
    {
      label: '30–39',
      minAge: 30,
      maxAge: 39,
      values: [16.6, 19.2, 20.7, 22.1, 23.1, 24.3, 25.4, 26.4, 27.3, 28.3, 29.4, 30.7, 31.9, 33.3, 34.5, 36.2, 38.4, 41.1, 45.5],
    },
    {
      label: '40–49',
      minAge: 40,
      maxAge: 49,
      values: [15.3, 17.4, 19.0, 20.0, 21.3, 22.2, 23.2, 24.2, 24.9, 25.9, 26.6, 27.7, 28.6, 29.8, 30.9, 32.8, 34.7, 37.5, 40.7],
    },
    {
      label: '50–59',
      minAge: 50,
      maxAge: 59,
      values: [14.5, 16.6, 17.6, 18.7, 19.5, 20.3, 21.0, 21.7, 22.3, 23.1, 23.7, 24.7, 25.5, 26.4, 27.3, 28.4, 30.0, 31.8, 35.3],
    },
    {
      label: '60–69',
      minAge: 60,
      maxAge: 69,
      values: [12.0, 13.5, 14.7, 15.5, 16.4, 17.0, 17.7, 18.3, 18.8, 19.4, 20.1, 20.8, 21.6, 22.2, 23.1, 24.1, 25.5, 27.3, 29.7],
    },
    {
      label: '70–79',
      minAge: 70,
      maxAge: 79,
      values: [11.3, 12.3, 13.7, 14.1, 14.8, 15.3, 15.7, 16.1, 16.7, 17.1, 17.7, 18.2, 18.8, 19.2, 20.0, 20.6, 21.4, 22.8, 24.2],
    },
    {
      label: '80–89',
      minAge: 80,
      maxAge: 89,
      values: [10.7, 11.4, 11.9, 12.4, 12.8, 13.4, 13.8, 14.3, 14.6, 15.1, 15.3, 15.5, 15.8, 16.6, 17.2, 18.0, 18.5, 19.9, 20.7],
    },
  ],
} as const;

export type Friend2022Status =
  | 'classified'
  | 'above_p95'
  | 'below_p5'
  | 'needs_sex_group'
  | 'missing_age'
  | 'age_out_of_range'
  | 'missing_vo2max';

export type Friend2022Category =
  | 'unterdurchschnittlich'
  | 'durchschnittlich'
  | 'überdurchschnittlich'
  | null;

export interface Friend2022ClassificationResult {
  status: Friend2022Status;
  category: Friend2022Category;
  categoryLabel: string | null;
  /** Grober Perzentilbereich (z. B. "ungefähr im Bereich P85–P90"), niemals scheinpräzise. */
  bandLabel: string | null;
  ageDecadeLabel: string | null;
  /** Z. B. "FRIEND 2022 · Laufband-CPET · Männer 20–29". */
  referenceLabel: string | null;
  reason: string | null;
}

/**
 * Reine, deterministische FRIEND-2022-Einordnung (Laufband-CPET, RER >= 1.10).
 * Gibt ausschliesslich grobe Perzentilbereiche (5er-Bloecke P5..P95) aus – keine
 * Nachkommastellen und keine Extrapolation oberhalb von P95 oder unterhalb von P5.
 */
export function classifyFriend2022TreadmillVo2(params: {
  vo2Max: number | null;
  chronologicalAge: number | null;
  referenceGroup: FitnessReferenceGroup;
}): Friend2022ClassificationResult {
  const { vo2Max, chronologicalAge, referenceGroup } = params;

  if (chronologicalAge === null || !Number.isFinite(chronologicalAge)) {
    return {
      status: 'missing_age',
      category: null,
      categoryLabel: null,
      bandLabel: null,
      ageDecadeLabel: null,
      referenceLabel: null,
      reason: 'Geburtsdatum fehlt – für die FRIEND-2022-Altersdekade erforderlich.',
    };
  }

  if (referenceGroup === 'neutral') {
    return {
      status: 'needs_sex_group',
      category: null,
      categoryLabel: null,
      bandLabel: null,
      ageDecadeLabel: null,
      referenceLabel: null,
      reason:
        'FRIEND 2022 (RER ≥ 1,10) ist nach Geschlecht getrennt tabelliert – wähle im lokalen Profil Männlich oder Weiblich für die Perzentileinordnung.',
    };
  }

  const table = FRIEND_2022_TREADMILL_TABLE[referenceGroup];
  const decade = table.find(
    (row) => chronologicalAge >= row.minAge && chronologicalAge <= row.maxAge
  );
  if (!decade) {
    return {
      status: 'age_out_of_range',
      category: null,
      categoryLabel: null,
      bandLabel: null,
      ageDecadeLabel: null,
      referenceLabel: null,
      reason: `Alter ${chronologicalAge} liegt außerhalb der FRIEND-2022-Referenzdekaden (20–89 Jahre).`,
    };
  }

  const groupLabel = referenceGroup === 'male' ? 'Männer' : 'Frauen';
  const referenceLabel = `FRIEND 2022 · Laufband-CPET · ${groupLabel} ${decade.label}`;

  if (vo2Max === null || !Number.isFinite(vo2Max) || vo2Max <= 0) {
    return {
      status: 'missing_vo2max',
      category: null,
      categoryLabel: null,
      bandLabel: null,
      ageDecadeLabel: decade.label,
      referenceLabel,
      reason: 'Noch keine gültige Amazfit-VO₂max-Schätzung vorhanden.',
    };
  }

  const vals = decade.values;
  const steps = FRIEND_2022_PERCENTILE_STEPS;
  const minVal = vals[0]; // P5
  const maxVal = vals[vals.length - 1]; // P95

  if (vo2Max > maxVal) {
    return {
      status: 'above_p95',
      category: 'überdurchschnittlich',
      categoryLabel: 'Überdurchschnittlich',
      bandLabel: 'oberhalb von P95 (höchste Referenzstützstelle)',
      ageDecadeLabel: decade.label,
      referenceLabel,
      reason: null,
    };
  }

  if (vo2Max < minVal) {
    return {
      status: 'below_p5',
      category: 'unterdurchschnittlich',
      categoryLabel: 'Unterdurchschnittlich',
      bandLabel: 'unterhalb von P5',
      ageDecadeLabel: decade.label,
      referenceLabel,
      reason: null,
    };
  }

  // Passendes 5er-Perzentil-Intervall finden (z. B. P85–P90 fuer 57 bei 56.0..57.8)
  let lowP: number = steps[0];
  let highP: number = steps[1];
  for (let i = 0; i < vals.length - 1; i += 1) {
    const lowV = vals[i];
    const highV = vals[i + 1];
    if (vo2Max >= lowV && (vo2Max < highV || (i === vals.length - 2 && vo2Max <= highV))) {
      lowP = steps[i];
      highP = steps[i + 1];
      break;
    }
  }

  const category: Friend2022Category =
    lowP >= 75
      ? 'überdurchschnittlich'
      : highP <= 25
        ? 'unterdurchschnittlich'
        : 'durchschnittlich';
  const categoryLabel =
    category === 'überdurchschnittlich'
      ? 'Überdurchschnittlich'
      : category === 'unterdurchschnittlich'
        ? 'Unterdurchschnittlich'
        : 'Durchschnittlich';

  return {
    status: 'classified',
    category,
    categoryLabel,
    bandLabel: `ungefähr im Bereich P${lowP}–P${highP}`,
    ageDecadeLabel: decade.label,
    referenceLabel,
    reason: null,
  };
}

// --- HUNT3 Referenzwerte (Loe et al., PLoS ONE 2013) – Mittelwert ± SD ---

export interface Hunt3AgeBand {
  label: string;
  minAge: number;
  maxAge: number;
  midAge: number;
  mean: number;
  sd: number;
}

export const HUNT3_REFERENCE_TABLE: Record<FitnessReferenceGroup, readonly Hunt3AgeBand[]> = {
  male: [
    { label: '20–29', minAge: 20, maxAge: 29, midAge: 25, mean: 54.4, sd: 8.4 },
    { label: '30–39', minAge: 30, maxAge: 39, midAge: 35, mean: 49.1, sd: 7.5 },
    { label: '40–49', minAge: 40, maxAge: 49, midAge: 45, mean: 47.2, sd: 7.7 },
    { label: '50–59', minAge: 50, maxAge: 59, midAge: 55, mean: 42.6, sd: 7.4 },
    { label: '60–69', minAge: 60, maxAge: 69, midAge: 65, mean: 39.2, sd: 6.7 },
  ],
  female: [
    { label: '20–29', minAge: 20, maxAge: 29, midAge: 25, mean: 43.0, sd: 7.7 },
    { label: '30–39', minAge: 30, maxAge: 39, midAge: 35, mean: 40.0, sd: 6.8 },
    { label: '40–49', minAge: 40, maxAge: 49, midAge: 45, mean: 38.4, sd: 6.9 },
    { label: '50–59', minAge: 50, maxAge: 59, midAge: 55, mean: 34.4, sd: 5.7 },
    { label: '60–69', minAge: 60, maxAge: 69, midAge: 65, mean: 31.1, sd: 5.1 },
  ],
  neutral: [
    { label: '20–29', minAge: 20, maxAge: 29, midAge: 25, mean: 48.7, sd: 8.1 },
    { label: '30–39', minAge: 30, maxAge: 39, midAge: 35, mean: 44.6, sd: 7.2 },
    { label: '40–49', minAge: 40, maxAge: 49, midAge: 45, mean: 42.8, sd: 7.3 },
    { label: '50–59', minAge: 50, maxAge: 59, midAge: 55, mean: 38.5, sd: 6.6 },
    { label: '60–69', minAge: 60, maxAge: 69, midAge: 65, mean: 35.2, sd: 5.9 },
  ],
} as const;

export type FitnessHistoryWindowDays = 30 | 90 | 365;
export type FitnessConfidenceLevel = 'unavailable' | 'provisional' | 'solid';
export type Vo2FreshnessStatus = 'aktuell' | 'verzoegert' | 'veraltet' | 'unbekannt';
export type FitnessPillarDataStatus = 'valid' | 'true_zero' | 'insufficient_data';
export type FitnessPillarCategory = 'capacity' | 'habits';

export type FitnessAgeStatus =
  | 'missing_profile'
  | 'age_out_of_range'
  | 'missing_vo2max'
  | 'in_reference_range'
  | 'above_reference_range'
  | 'below_reference_range';

export type Vo2EquivalentFitnessAgeStatus =
  | 'determinable'
  | 'above_reference_range'
  | 'below_reference_range'
  | 'missing_vo2max'
  | 'missing_chronological_age';

export interface Vo2EquivalentReferenceUsed {
  youngestMidAge: number;
  youngestMean: number;
  oldestMidAge: number;
  oldestMean: number;
  lowerBand: Hunt3AgeBand | null;
  upperBand: Hunt3AgeBand | null;
}

export interface Vo2EquivalentFitnessAgeResult {
  fitnessAgeYears: number | null;
  ageDeltaYears: number | null;
  status: Vo2EquivalentFitnessAgeStatus;
  reason: string | null;
  referenceGroup: FitnessReferenceGroup;
  referenceUsed: Vo2EquivalentReferenceUsed;
}

export interface FitnessAgeResult {
  status: FitnessAgeStatus;
  chronologicalAge: number | null;
  referenceGroup: FitnessReferenceGroup;
  ageBandLabel: string | null;
  /** Kontinuierlich fuer das exakte Alter interpolierter HUNT3-Mittelwert. */
  referenceMean: number | null;
  /** Kontinuierlich fuer das exakte Alter interpolierte HUNT3-Standardabweichung. */
  referenceSd: number | null;
  vo2Max: number | null;
  vo2DistinctValuesCount: number;
  vo2ValueChangesCount: number;
  /** Datum der letzten beobachteten VO2max-Wertaenderung bzw. Ersterfassung. */
  vo2LastChangeDate: string | null;
  vo2DaysSinceLastChange: number | null;
  vo2Freshness: Vo2FreshnessStatus;
  vo2FreshnessLabel: string;
  zScore: number | null;
  estimatedPercentile: number | null;
  /** Sekundaere Uebersetzung – nur innerhalb des gueltigen HUNT3-Referenzbereichs gesetzt. */
  fitnessAgeYears: number | null;
  ageDeltaYears: number | null;
  /** Strukturierte, reine VO2max-Altersaequivalenz (HUNT3-Mittelwerte, ohne Extrapolation). */
  vo2Equivalence: Vo2EquivalentFitnessAgeResult;
  /** Grobe, nicht-parametrische FRIEND-2022-Perzentileinordnung (Laufband-CPET, RER >= 1.10). */
  friend2022: Friend2022ClassificationResult;
  /** Primaere Einordnung (Perzentil / z-Wert bzw. Status). */
  primaryHeadlineText: string;
  /** Sekundaere Fitness-Age-Uebersetzung (oder ehrlicher Referenzhinweis). */
  secondaryAgeText: string;
  sublineText: string;
  confidence: FitnessConfidenceLevel;
  confidenceLabel: string;
  confidenceReasons: string[];
  uncertaintyNotes: string[];
}

export type FitnessPillarKey =
  | 'cardio'
  | 'endurance'
  | 'strength'
  | 'sleep'
  | 'activity';

export interface FitnessScorePillar {
  key: FitnessPillarKey;
  category: FitnessPillarCategory;
  label: string;
  targetWeightPct: number;
  effectiveWeightPct: number;
  dataStatus: FitnessPillarDataStatus;
  available: boolean;
  score: number | null;
  valueSummary: string;
  explanation: string;
  improvementTip: string | null;
}

export interface FitnessScoreResult {
  modelVersion: typeof FITNESS_MODEL_VERSION;
  available: boolean;
  score: number | null;
  /** Teilscore Capacity (Herz-Kreislauf-Fitness). */
  capacityScore: number | null;
  /** Teilscore Habits (Ausdauer, Kraft, Schlaf, Alltagsaktivitaet). */
  habitsScore: number | null;
  statusLabel: string;
  windowDays: number;
  activePillarsCount: number;
  activeWeightCoveragePct: number;
  totalPillarsCount: 5;
  amazfitDaysInWindow: number;
  minRequiredAmazfitDays: number;
  minRequiredPillars: number;
  confidence: FitnessConfidenceLevel;
  confidenceLabel: string;
  pillars: FitnessScorePillar[];
  methodologyNote: string;
  improvementTips: string[];
}

export interface FitnessHistoryPoint {
  modelVersion: typeof FITNESS_MODEL_VERSION;
  dateIso: string;
  label: string;
  /** Kalenderproportionale Position 0..1 innerhalb des gewaehlten Zeitfensters. */
  xPosition: number;
  fitnessScore: number | null;
  capacityScore: number | null;
  habitsScore: number | null;
  vo2Max: number | null;
  fitnessAgeYears: number | null;
  activePillarsCount: number;
  activeWeightCoveragePct: number;
  /** true, wenn die Saeulenabdeckung einen fairen historischen Vergleich erlaubt. */
  isComparable: boolean;
}

export interface FitnessAgeDashboardViewModel {
  modelVersion: typeof FITNESS_MODEL_VERSION;
  referenceDate: string;
  historyWindowDays: FitnessHistoryWindowDays;
  fitnessAge: FitnessAgeResult;
  fitnessScore: FitnessScoreResult;
  history: {
    windowDays: FitnessHistoryWindowDays;
    points: FitnessHistoryPoint[];
    comparableScoreCount: number;
    vo2MilestoneCount: number;
    scoreSparkline: SvgSparklinePoint[];
    vo2Sparkline: SvgSparklinePoint[];
    fitnessAgeSparkline: SvgSparklinePoint[];
    axisStartLabel: string;
    axisMidLabel: string;
    axisEndLabel: string;
  };
  dataReadiness: {
    hasBirthDate: boolean;
    hasSpecificReferenceGroup: boolean;
    amazfitDays28: number;
    targetAmazfitDays: number;
    vo2DistinctValuesCount: number;
    vo2ValueChangesCount: number;
    vo2Freshness: Vo2FreshnessStatus;
    outdoorRuns28: number;
    stravaOnlyExcluded: number;
  };
  medicalDisclaimer: string;
}

export interface BuildFitnessAgeInput {
  referenceDate: string; // YYYY-MM-DD (Europe/Vienna)
  profile: LocalFitnessProfile | null;
  healthRows: readonly DailyHealthMetricRow[];
  stravaActivities: readonly StravaActivityRow[];
  strengthWorkouts: readonly StrengthWorkoutRow[];
  /** Standard: 28 Tage (4×7-Tage-Bloecke; architektonisch erweiterbar). */
  scoreWindowDays?: number;
  historyWindowDays?: FitnessHistoryWindowDays;
  /** Optionale explizite Nutzerbestaetigungen fuer true_zero. */
  confirmations?: {
    confirmedNoEnduranceInWindow?: boolean;
    confirmedNoStrengthInWindow?: boolean;
  };
}

// --- Reine mathematische & Datumshelfer ---

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatDe1(value: number): string {
  return round1(value).toFixed(1).replace('.', ',');
}

function formatShortDateDe(isoDate: string, includeYear = false): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  if (includeYear) {
    return `${parts[2]}.${parts[1]}.${parts[0].slice(-2)}`;
  }
  return `${parts[2]}.${parts[1]}.`;
}

/**
 * Erzeugt ein rueckwaerts vom Referenzdatum aufgebautes, einheitliches 7-Tage-Stichtagsraster.
 * 30T, 90T und 365T teilen dadurch exakt dasselbe Wochenraster ohne unregelmaessige Endintervalle.
 */
export function buildBackwardWeeklySnapshotDates(
  referenceDate: string,
  historyWindowDays: FitnessHistoryWindowDays
): string[] {
  const dates: string[] = [];
  for (let offset = 0; offset <= historyWindowDays; offset += 7) {
    dates.push(shiftIsoDate(referenceDate, -offset));
  }
  dates.reverse();
  return dates;
}

/**
 * Berechnet die kalenderproportionale X-Position (0..1) eines Datums im Fenster [windowStartIso, referenceDate].
 */
export function computeCalendarXPosition(
  dateIso: string,
  windowStartIso: string,
  windowDays: number
): number {
  if (windowDays <= 0) return 1;
  const elapsed = diffCalendarDays(windowStartIso, dateIso);
  return Math.round(clamp(elapsed / windowDays, 0, 1) * 10000) / 10000;
}

/**
 * Baut den VO2max-Verlauf ausschliesslich aus tatsaechlichen Ersterfassungen & Wertaenderungen auf.
 * - Unveraenderte Synchronisierungen erzeugen KEINE zusaetzlichen Messpunkte.
 * - Liegen zwei Beobachtungen weiter als `VO2_HISTORY_VALIDITY_DAYS` auseinander, wird eine
 *   explizite null-Luecke eingefuegt (kein unbegrenztes Carry-Forward).
 */
export function buildVo2MilestoneSparkline(params: {
  milestones: readonly { dateIso: string; value: number }[];
  windowStartIso: string;
  referenceDate: string;
  windowDays: number;
  includeYear: boolean;
}): { points: SvgSparklinePoint[]; milestoneCount: number } {
  const { milestones, windowStartIso, referenceDate, windowDays, includeYear } = params;
  const inWindow = milestones.filter(
    (m) => m.dateIso >= windowStartIso && m.dateIso <= referenceDate
  );

  if (inWindow.length === 0) {
    return { points: [], milestoneCount: 0 };
  }

  const sparkPoints: SvgSparklinePoint[] = [];
  for (let i = 0; i < inWindow.length; i += 1) {
    const curr = inWindow[i];
    if (i > 0) {
      const prev = inWindow[i - 1];
      const gapDays = diffCalendarDays(prev.dateIso, curr.dateIso);
      if (gapDays > VO2_HISTORY_VALIDITY_DAYS) {
        sparkPoints.push({
          key: `fvo2-gap-${prev.dateIso}-${curr.dateIso}`,
          value: null,
        });
      }
    }
    sparkPoints.push({
      key: `fvo2-${curr.dateIso}`,
      label: formatShortDateDe(curr.dateIso, includeYear),
      value: curr.value,
      xPosition: computeCalendarXPosition(curr.dateIso, windowStartIso, windowDays),
    });
  }

  return { points: sparkPoints, milestoneCount: inWindow.length };
}

function diffCalendarDays(earlierIso: string, laterIso: string): number {
  const [y1, m1, d1] = earlierIso.split('-').map(Number);
  const [y2, m2, d2] = laterIso.split('-').map(Number);
  const ms1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const ms2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((ms2 - ms1) / 86_400_000);
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Standardnormal-Verteilungsfunktion Phi(z) (Abramowitz & Stegun 7.1.26).
 * Dient ausschliesslich als geschaetzte Perzentil-Naeherung aus HUNT3 Mean ± SD.
 */
export function approximateNormalPercentile(zScore: number): number {
  const sign = zScore < 0 ? -1 : 1;
  const x = Math.abs(zScore) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t);
  const erf = 1 - poly * Math.exp(-x * x);
  const cdf = 0.5 * (1 + sign * erf);
  return clamp(Math.round(cdf * 100), 1, 99);
}

/**
 * Kontinuierliche lineare Interpolation von HUNT3 Mittelwert & SD fuer ein exaktes Alter (20..69).
 * Vermeidet harte Dekaden-Spruenge am Geburtstag (z. B. 29 -> 30 Jahre).
 */
export function interpolateHunt3ReferenceForAge(
  age: number,
  group: FitnessReferenceGroup
): { mean: number; sd: number; ageBandLabel: string } | null {
  if (age < 20 || age > 69) return null;
  const table = HUNT3_REFERENCE_TABLE[group];
  const decadeBand =
    table.find((b) => age >= b.minAge && age <= b.maxAge) ?? table[table.length - 1];

  const first = table[0];
  const last = table[table.length - 1];

  if (age <= first.midAge) {
    return { mean: first.mean, sd: first.sd, ageBandLabel: decadeBand.label };
  }
  if (age >= last.midAge) {
    return { mean: last.mean, sd: last.sd, ageBandLabel: decadeBand.label };
  }

  for (let i = 0; i < table.length - 1; i += 1) {
    const lower = table[i];
    const upper = table[i + 1];
    if (age >= lower.midAge && age <= upper.midAge) {
      const t = (age - lower.midAge) / (upper.midAge - lower.midAge);
      return {
        mean: round1(lower.mean + t * (upper.mean - lower.mean)),
        sd: round1(lower.sd + t * (upper.sd - lower.sd)),
        ageBandLabel: decadeBand.label,
      };
    }
  }

  return { mean: last.mean, sd: last.sd, ageBandLabel: decadeBand.label };
}

function prepareAmazfitRowsUpTo(
  rawRows: readonly DailyHealthMetricRow[],
  maxDateIso: string
): {
  rowsAsc: DailyHealthMetricRow[];
  stravaOnlyExcluded: number;
} {
  const amazfitOnly = filterAmazfitHealthRows([...rawRows]);
  const stravaOnlyExcluded = rawRows.length - amazfitOnly.length;

  const byDate = new Map<string, DailyHealthMetricRow>();
  for (const row of amazfitOnly) {
    if (!row.metric_date || row.metric_date > maxDateIso) continue;
    const existing = byDate.get(row.metric_date);
    if (!existing) {
      byDate.set(row.metric_date, row);
      continue;
    }
    const exTs = Date.parse(existing.last_recorded_at || existing.updated_at || '') || 0;
    const candTs = Date.parse(row.last_recorded_at || row.updated_at || '') || 0;
    if (candTs >= exTs) {
      byDate.set(row.metric_date, row);
    }
  }

  const rowsAsc = Array.from(byDate.values()).sort((a, b) =>
    a.metric_date.localeCompare(b.metric_date)
  );
  return { rowsAsc, stravaOnlyExcluded };
}

/**
 * Dedupliziert wiederholte identische Amazfit-VO2max-Werte.
 * WICHTIG: `lastChangeDate` ist das Datum der letzten tatsaechlichen Wertaenderung bzw.
 * Ersterfassung – wiederholte unveraenderte Syncs verlaengern die Aktualitaet NICHT!
 */
export function extractDeduplicatedVo2Series(
  amazfitRowsAsc: readonly DailyHealthMetricRow[]
): {
  latestVo2: number | null;
  lastChangeDate: string | null;
  distinctValuesCount: number;
  valueChangesCount: number;
  milestones: { dateIso: string; value: number }[];
} {
  const milestones: { dateIso: string; value: number }[] = [];
  const distinctValues = new Set<number>();

  for (const row of amazfitRowsAsc) {
    if (typeof row.vo2_max === 'number' && Number.isFinite(row.vo2_max) && row.vo2_max > 0) {
      const val = round1(row.vo2_max);
      distinctValues.add(val);
      const last = milestones[milestones.length - 1];
      if (!last || last.value !== val) {
        milestones.push({ dateIso: row.metric_date, value: val });
      }
    }
  }

  const latestMilestone = milestones.length > 0 ? milestones[milestones.length - 1] : null;

  return {
    latestVo2: latestMilestone?.value ?? null,
    lastChangeDate: latestMilestone?.dateIso ?? null,
    distinctValuesCount: distinctValues.size,
    valueChangesCount: Math.max(0, milestones.length - 1),
    milestones,
  };
}

function classifyVo2Freshness(daysSinceLastChange: number | null): {
  status: Vo2FreshnessStatus;
  label: string;
} {
  if (daysSinceLastChange === null || daysSinceLastChange < 0) {
    return { status: 'unbekannt', label: 'Unbekannt' };
  }
  if (daysSinceLastChange <= 14) {
    return { status: 'aktuell', label: 'Aktuell' };
  }
  if (daysSinceLastChange <= 30) {
    return { status: 'verzoegert', label: `Unverändert (${daysSinceLastChange}T)` };
  }
  return { status: 'veraltet', label: `Veraltet (${daysSinceLastChange}T)` };
}

/**
 * Reine, deterministische VO2max-Altersaequivalenz auf Basis der HUNT3-Gruppenmittelwerte
 * (Loe et al., PLoS ONE 2013).
 *
 * Strikte Grenzen:
 * - Lineare Interpolation ausschliesslich zwischen benachbarten HUNT3-Altersgruppenmitten.
 * - Keine Extrapolation oberhalb des juengsten oder unterhalb des aeltesten Mittelwerts.
 * - Kein HRV, kein Ruhepuls, kein Schlaf, kein Trainingsvolumen.
 */
export function calculateVo2EquivalentFitnessAge(params: {
  vo2Max: number | null;
  chronologicalAge: number | null;
  referenceGroup: FitnessReferenceGroup;
}): Vo2EquivalentFitnessAgeResult {
  const { vo2Max, chronologicalAge, referenceGroup } = params;
  const table = HUNT3_REFERENCE_TABLE[referenceGroup];
  const youngest = table[0];
  const oldest = table[table.length - 1];

  const baseRef: Vo2EquivalentReferenceUsed = {
    youngestMidAge: youngest.midAge,
    youngestMean: youngest.mean,
    oldestMidAge: oldest.midAge,
    oldestMean: oldest.mean,
    lowerBand: null,
    upperBand: null,
  };

  if (chronologicalAge === null || !Number.isFinite(chronologicalAge)) {
    return {
      fitnessAgeYears: null,
      ageDeltaYears: null,
      status: 'missing_chronological_age',
      reason: 'Chronologisches Alter fehlt – hinterlege dein Geburtsdatum lokal auf diesem Gerät.',
      referenceGroup,
      referenceUsed: baseRef,
    };
  }

  if (vo2Max === null || !Number.isFinite(vo2Max) || vo2Max <= 0) {
    return {
      fitnessAgeYears: null,
      ageDeltaYears: null,
      status: 'missing_vo2max',
      reason: 'Noch kein gültiger Amazfit-VO₂max-Wert vorhanden.',
      referenceGroup,
      referenceUsed: baseRef,
    };
  }

  if (vo2Max > youngest.mean) {
    return {
      fitnessAgeYears: null,
      ageDeltaYears: null,
      status: 'above_reference_range',
      reason: 'Dein VO₂max liegt über dem Mittelwert der jüngsten verfügbaren HUNT3-Referenzgruppe.',
      referenceGroup,
      referenceUsed: {
        ...baseRef,
        upperBand: youngest,
      },
    };
  }

  if (vo2Max < oldest.mean) {
    return {
      fitnessAgeYears: null,
      ageDeltaYears: null,
      status: 'below_reference_range',
      reason: 'Dein VO₂max liegt unter dem Mittelwert der ältesten verfügbaren HUNT3-Referenzgruppe.',
      referenceGroup,
      referenceUsed: {
        ...baseRef,
        lowerBand: oldest,
      },
    };
  }

  for (let i = 0; i < table.length - 1; i += 1) {
    const upper = table[i];
    const lower = table[i + 1];
    if (vo2Max <= upper.mean && vo2Max >= lower.mean) {
      const span = upper.mean - lower.mean;
      const ratio = span > 0 ? (upper.mean - vo2Max) / span : 0;
      const years = round1(upper.midAge + ratio * (lower.midAge - upper.midAge));
      const delta = round1(years - chronologicalAge);
      return {
        fitnessAgeYears: years,
        ageDeltaYears: delta,
        status: 'determinable',
        reason: null,
        referenceGroup,
        referenceUsed: {
          ...baseRef,
          upperBand: upper,
          lowerBand: lower,
        },
      };
    }
  }

  const years = round1(oldest.midAge);
  return {
    fitnessAgeYears: years,
    ageDeltaYears: round1(years - chronologicalAge),
    status: 'determinable',
    reason: null,
    referenceGroup,
    referenceUsed: {
      ...baseRef,
      lowerBand: oldest,
      upperBand: oldest,
    },
  };
}

// --- 1. Fitness Age Berechnung (strikt VO2max + kontinuierliches HUNT3 Mean ± SD) ---

function computeFitnessAgeAtDate(params: {
  asOfDate: string;
  profile: LocalFitnessProfile | null;
  amazfitRowsAsc: readonly DailyHealthMetricRow[];
  stravaActivitiesUpTo: readonly StravaActivityRow[];
}): FitnessAgeResult {
  const { asOfDate, profile, amazfitRowsAsc, stravaActivitiesUpTo } = params;
  const referenceGroup: FitnessReferenceGroup = profile?.referenceGroup ?? 'neutral';
  const chronologicalAge = calculateChronologicalAgeYears(profile?.birthDate, asOfDate);

  const windowStart28 = shiftIsoDate(asOfDate, -27);
  const amazfitDays28 = amazfitRowsAsc.filter((r) => r.metric_date >= windowStart28).length;
  const outdoorRuns28 = stravaActivitiesUpTo.filter(
    (a) =>
      a.activity_category === 'running' &&
      !a.trainer &&
      !a.is_manual &&
      a.activity_date >= windowStart28
  ).length;

  const vo2Info = extractDeduplicatedVo2Series(amazfitRowsAsc);
  const daysSinceLastChange =
    vo2Info.lastChangeDate !== null
      ? Math.max(0, diffCalendarDays(vo2Info.lastChangeDate, asOfDate))
      : null;
  const freshness = classifyVo2Freshness(daysSinceLastChange);

  const uncertaintyNotes = [
    'Smartwatch-Schätzung (Amazfit/Zepp OS) statt direkter Labor-Spiroergometrie.',
    'HUNT3-Referenzwerte sind Gruppenmittelwerte mit großer Streuung (±5,1 bis ±8,4 ml/kg/min je Altersdekade).',
    'Wiederholte unveränderte Sync-Tage gelten nicht als neue VO₂max-Messung; Aktualität richtet sich nach dem letzten beobachteten Wertwechsel.',
  ];

  const vo2Equivalence = calculateVo2EquivalentFitnessAge({
    vo2Max: vo2Info.latestVo2,
    chronologicalAge,
    referenceGroup,
  });
  const friend2022 = classifyFriend2022TreadmillVo2({
    vo2Max: vo2Info.latestVo2,
    chronologicalAge,
    referenceGroup,
  });

  if (chronologicalAge === null) {
    return {
      status: 'missing_profile',
      chronologicalAge: null,
      referenceGroup,
      ageBandLabel: null,
      referenceMean: null,
      referenceSd: null,
      vo2Max: vo2Info.latestVo2,
      vo2DistinctValuesCount: vo2Info.distinctValuesCount,
      vo2ValueChangesCount: vo2Info.valueChangesCount,
      vo2LastChangeDate: vo2Info.lastChangeDate,
      vo2DaysSinceLastChange: daysSinceLastChange,
      vo2Freshness: freshness.status,
      vo2FreshnessLabel: freshness.label,
      zScore: null,
      estimatedPercentile: null,
      fitnessAgeYears: null,
      ageDeltaYears: null,
      vo2Equivalence,
      friend2022,
      primaryHeadlineText: 'Geburtsdatum fehlt',
      secondaryAgeText: '—',
      sublineText:
        'Hinterlege dein Geburtsdatum lokal auf diesem Gerät, um deinen VO₂max mit der HUNT3-Referenz zu vergleichen.',
      confidence: 'unavailable',
      confidenceLabel: 'Nicht verfügbar',
      confidenceReasons: ['Lokales Geburtsdatum noch nicht eingetragen.'],
      uncertaintyNotes,
    };
  }

  const refForAge = interpolateHunt3ReferenceForAge(chronologicalAge, referenceGroup);
  if (!refForAge) {
    return {
      status: 'age_out_of_range',
      chronologicalAge,
      referenceGroup,
      ageBandLabel: null,
      referenceMean: null,
      referenceSd: null,
      vo2Max: vo2Info.latestVo2,
      vo2DistinctValuesCount: vo2Info.distinctValuesCount,
      vo2ValueChangesCount: vo2Info.valueChangesCount,
      vo2LastChangeDate: vo2Info.lastChangeDate,
      vo2DaysSinceLastChange: daysSinceLastChange,
      vo2Freshness: freshness.status,
      vo2FreshnessLabel: freshness.label,
      zScore: null,
      estimatedPercentile: null,
      fitnessAgeYears: null,
      ageDeltaYears: null,
      vo2Equivalence,
      friend2022,
      primaryHeadlineText: 'Außerhalb HUNT3-Altersbereich',
      secondaryAgeText: '—',
      sublineText:
        'Die dokumentierten HUNT3-Referenzwerte (Mean ± SD) decken Erwachsene von 20 bis 69 Jahren ab.',
      confidence: 'unavailable',
      confidenceLabel: 'Nicht verfügbar',
      confidenceReasons: [`Alter ${chronologicalAge} liegt außerhalb des Referenzbereichs 20–69 Jahre.`],
      uncertaintyNotes,
    };
  }

  if (vo2Info.latestVo2 === null) {
    return {
      status: 'missing_vo2max',
      chronologicalAge,
      referenceGroup,
      ageBandLabel: refForAge.ageBandLabel,
      referenceMean: refForAge.mean,
      referenceSd: refForAge.sd,
      vo2Max: null,
      vo2DistinctValuesCount: 0,
      vo2ValueChangesCount: 0,
      vo2LastChangeDate: null,
      vo2DaysSinceLastChange: null,
      vo2Freshness: 'unbekannt',
      vo2FreshnessLabel: 'Unbekannt',
      zScore: null,
      estimatedPercentile: null,
      fitnessAgeYears: null,
      ageDeltaYears: null,
      vo2Equivalence,
      friend2022,
      primaryHeadlineText: 'Kein VO₂max vorhanden',
      secondaryAgeText: '—',
      sublineText:
        'Sobald deine Amazfit Balance 2 einen VO₂max-Wert übermittelt, erscheint hier deine HUNT3-Einordnung.',
      confidence: 'unavailable',
      confidenceLabel: 'Nicht verfügbar',
      confidenceReasons: ['Noch kein gültiger Amazfit-VO₂max-Wert gespeichert.'],
      uncertaintyNotes,
    };
  }

  const vo2Max = vo2Info.latestVo2;
  const zScore = round1((vo2Max - refForAge.mean) / refForAge.sd);
  const estimatedPercentile = approximateNormalPercentile(zScore);
  const youngestBand = HUNT3_REFERENCE_TABLE[referenceGroup][0];
  const oldestBand =
    HUNT3_REFERENCE_TABLE[referenceGroup][HUNT3_REFERENCE_TABLE[referenceGroup].length - 1];

  const confidenceReasons: string[] = [];
  if (amazfitDays28 < 28) {
    confidenceReasons.push(`Beobachtungszeitraum im Aufbau (${amazfitDays28}/28 Amazfit-Tage).`);
  }
  if (referenceGroup === 'neutral') {
    confidenceReasons.push('Neutrale Referenzgruppe gewählt (größere Streuung als geschlechtsspezifisch).');
  }
  if (outdoorRuns28 < 4) {
    confidenceReasons.push(
      `${outdoorRuns28} Outdoor-Läufe in 28 Tagen (für stabile Smartwatch-Schätzung sind ≥ 4 hilfreich).`
    );
  }
  if (freshness.status === 'veraltet') {
    confidenceReasons.push(
      `Letzte beobachtete VO₂max-Änderung liegt ${daysSinceLastChange} Tage zurück (Aktualität veraltet).`
    );
  } else if (freshness.status === 'verzoegert') {
    confidenceReasons.push(
      `VO₂max seit ${daysSinceLastChange} Tagen unverändert (wiederholte Syncs sind keine neuen Messungen).`
    );
  }
  confidenceReasons.push(
    vo2Info.valueChangesCount === 0
      ? 'Bislang 1 gespeicherter VO₂max-Wert ohne beobachtete Wertänderung.'
      : `${vo2Info.valueChangesCount} beobachtete Wertänderung (${vo2Info.distinctValuesCount} verschiedene gespeicherte Werte).`
  );

  const isSolid =
    amazfitDays28 >= 28 &&
    referenceGroup !== 'neutral' &&
    outdoorRuns28 >= 4 &&
    freshness.status === 'aktuell';
  const confidence: FitnessConfidenceLevel = isSolid ? 'solid' : 'provisional';
  const confidenceLabel = isSolid ? 'Solide (Smartwatch-Schätzung)' : 'Vorläufig';

  const zSign = zScore > 0 ? '+' : '';
  const primaryHeadlineText = `~${estimatedPercentile}. Perzentil · ${zSign}${formatDe1(zScore)} SD`;
  const refDetail = `Interpolierte HUNT3-Referenz (${chronologicalAge} J.): ${formatDe1(refForAge.mean)} ± ${formatDe1(refForAge.sd)} ml/kg/min`;

  if (vo2Equivalence.status === 'above_reference_range') {
    return {
      status: 'above_reference_range',
      chronologicalAge,
      referenceGroup,
      ageBandLabel: refForAge.ageBandLabel,
      referenceMean: refForAge.mean,
      referenceSd: refForAge.sd,
      vo2Max,
      vo2DistinctValuesCount: vo2Info.distinctValuesCount,
      vo2ValueChangesCount: vo2Info.valueChangesCount,
      vo2LastChangeDate: vo2Info.lastChangeDate,
      vo2DaysSinceLastChange: daysSinceLastChange,
      vo2Freshness: freshness.status,
      vo2FreshnessLabel: freshness.label,
      zScore,
      estimatedPercentile,
      fitnessAgeYears: null,
      ageDeltaYears: null,
      vo2Equivalence,
      friend2022,
      primaryHeadlineText,
      secondaryAgeText: 'Über 20–29-Referenzmittelwert',
      sublineText: `VO₂max ${formatDe1(vo2Max)} liegt über dem HUNT3-Mittelwert der 20–29-Jährigen (${formatDe1(youngestBand.mean)} ± ${formatDe1(youngestBand.sd)}) – keine künstliche Alters-Extrapolation. ${refDetail}.`,
      confidence,
      confidenceLabel,
      confidenceReasons,
      uncertaintyNotes,
    };
  }

  if (vo2Equivalence.status === 'below_reference_range') {
    return {
      status: 'below_reference_range',
      chronologicalAge,
      referenceGroup,
      ageBandLabel: refForAge.ageBandLabel,
      referenceMean: refForAge.mean,
      referenceSd: refForAge.sd,
      vo2Max,
      vo2DistinctValuesCount: vo2Info.distinctValuesCount,
      vo2ValueChangesCount: vo2Info.valueChangesCount,
      vo2LastChangeDate: vo2Info.lastChangeDate,
      vo2DaysSinceLastChange: daysSinceLastChange,
      vo2Freshness: freshness.status,
      vo2FreshnessLabel: freshness.label,
      zScore,
      estimatedPercentile,
      fitnessAgeYears: null,
      ageDeltaYears: null,
      vo2Equivalence,
      friend2022,
      primaryHeadlineText,
      secondaryAgeText: 'Unter 60–69-Referenzmittelwert',
      sublineText: `VO₂max ${formatDe1(vo2Max)} liegt unter dem HUNT3-Mittelwert der 60–69-Jährigen (${formatDe1(oldestBand.mean)} ± ${formatDe1(oldestBand.sd)}). ${refDetail}.`,
      confidence,
      confidenceLabel,
      confidenceReasons,
      uncertaintyNotes,
    };
  }

  const fitnessAgeYears = vo2Equivalence.fitnessAgeYears as number;
  const ageDeltaYears = vo2Equivalence.ageDeltaYears as number;
  return {
    status: 'in_reference_range',
    chronologicalAge,
    referenceGroup,
    ageBandLabel: refForAge.ageBandLabel,
    referenceMean: refForAge.mean,
    referenceSd: refForAge.sd,
    vo2Max,
    vo2DistinctValuesCount: vo2Info.distinctValuesCount,
    vo2ValueChangesCount: vo2Info.valueChangesCount,
    vo2LastChangeDate: vo2Info.lastChangeDate,
    vo2DaysSinceLastChange: daysSinceLastChange,
    vo2Freshness: freshness.status,
    vo2FreshnessLabel: freshness.label,
    zScore,
    estimatedPercentile,
    fitnessAgeYears,
    ageDeltaYears,
    vo2Equivalence,
    friend2022,
    primaryHeadlineText,
    secondaryAgeText: `Orientierendes Fitness Age: ${formatDe1(fitnessAgeYears)} Jahre`,
    sublineText: refDetail,
    confidence,
    confidenceLabel,
    confidenceReasons,
    uncertaintyNotes,
  };
}

// --- 2. Fitness Score (0-100) – v1.1.0 (25/20/20/20/15, Capacity vs. Habits, true_zero) ---

function scoreRestingHrCorridor(rhrMedian: number): { score: number; note: string } {
  if (rhrMedian >= 45 && rhrMedian <= 55) {
    return { score: 100, note: 'Im sportlichen Optimal-Korridor (45–55 bpm)' };
  }
  if (rhrMedian < 45) {
    return {
      score: 95,
      note: 'Sehr niedriger Ruhepuls (< 45 bpm) – neutral gedeckelt, kein Zusatzbonus',
    };
  }
  if (rhrMedian <= 60) {
    return {
      score: Math.round(100 - ((rhrMedian - 55) / 5) * 10),
      note: 'Sehr guter Ruhebereich (56–60 bpm)',
    };
  }
  if (rhrMedian <= 70) {
    return {
      score: Math.round(90 - ((rhrMedian - 60) / 10) * 20),
      note: 'Normaler Ruhebereich (61–70 bpm)',
    };
  }
  if (rhrMedian <= 85) {
    return {
      score: Math.round(70 - ((rhrMedian - 70) / 15) * 35),
      note: 'Erhöhter Ruhepuls (> 70 bpm)',
    };
  }
  return { score: 30, note: 'Deutlich erhöhter Ruhepuls (> 85 bpm)' };
}

function scoreDailyStepsSaturation(stepsMedian: number): number {
  if (stepsMedian >= 8500) return 100;
  if (stepsMedian >= 7500) return Math.round(92 + ((stepsMedian - 7500) / 1000) * 8);
  if (stepsMedian >= 6000) return Math.round(76 + ((stepsMedian - 6000) / 1500) * 16);
  if (stepsMedian >= 4000) return Math.round(50 + ((stepsMedian - 4000) / 2000) * 26);
  return clamp(Math.round((stepsMedian / 4000) * 50), 15, 50);
}

function scoreSleepDurationCorridor(medianMin: number): number {
  if (medianMin >= 420 && medianMin <= 540) return 100;
  if (medianMin < 420) {
    if (medianMin >= 360) return Math.round(70 + ((medianMin - 360) / 60) * 30);
    return clamp(Math.round((medianMin / 360) * 70), 20, 70);
  }
  if (medianMin <= 600) return Math.round(100 - ((medianMin - 540) / 60) * 15);
  return 80;
}

function computeFitnessScoreAtDate(params: {
  asOfDate: string;
  windowDays: number;
  amazfitRowsAsc: readonly DailyHealthMetricRow[];
  stravaActivitiesUpTo: readonly StravaActivityRow[];
  strengthWorkoutsUpTo: readonly StrengthWorkoutRow[];
  fitnessAge: FitnessAgeResult;
  confirmations?: {
    confirmedNoEnduranceInWindow?: boolean;
    confirmedNoStrengthInWindow?: boolean;
  };
}): FitnessScoreResult {
  const {
    asOfDate,
    windowDays,
    amazfitRowsAsc,
    stravaActivitiesUpTo,
    strengthWorkoutsUpTo,
    fitnessAge,
    confirmations,
  } = params;

  const startDate = shiftIsoDate(asOfDate, -(windowDays - 1));
  const windowAmazfit = amazfitRowsAsc.filter((r) => r.metric_date >= startDate);
  const amazfitDaysInWindow = windowAmazfit.length;

  // Interne 4×7-Tage-Bloecke innerhalb des gleitenden 28T-Fensters
  const weekCount = Math.max(1, Math.round(windowDays / 7));
  const weekBuckets: { start: string; end: string }[] = [];
  for (let w = 0; w < weekCount; w += 1) {
    const end = shiftIsoDate(asOfDate, -w * 7);
    const start = shiftIsoDate(end, -6);
    weekBuckets.push({ start, end });
  }

  // Aktive Strava-Erfassung im Fenster: nur wenn im Fenster mindestens eine Aktivitaet
  // synchronisiert wurde, ist sichergestellt, dass Strava aktuell aktiv aufzeichnet.
  const anyStravaInWindow = stravaActivitiesUpTo.some((a) => a.activity_date >= startDate);

  // --- Saeule 1 (Capacity): Herz-Kreislauf-Fitness (25 %) ---
  const rhrValues = windowAmazfit
    .map((r) => r.resting_hr_bpm)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const rhrMedian = medianOf(rhrValues);
  const vo2Z = fitnessAge.zScore;

  let cardioStatus: FitnessPillarDataStatus = 'insufficient_data';
  let cardioScore: number | null = null;
  let cardioSummary = '—';
  let cardioExplanation = 'Keine ausreichenden Ruhepuls- oder VO₂max-Daten im 28T-Fenster.';
  let cardioTip: string | null = null;

  const vo2SubScore =
    vo2Z !== null ? clamp(Math.round(70 + vo2Z * 25), 25, 100) : null;
  const rhrEval = rhrMedian !== null ? scoreRestingHrCorridor(rhrMedian) : null;

  if (vo2SubScore !== null && rhrEval !== null) {
    cardioStatus = 'valid';
    cardioScore = Math.round(vo2SubScore * 0.5 + rhrEval.score * 0.5);
    cardioSummary = `VO₂max ${formatDe1(fitnessAge.vo2Max!)} · RHR ${Math.round(rhrMedian!)} bpm`;
    cardioExplanation = `Kombiniert VO₂max-Referenz (HUNT3) und 28T-Ruhepuls-Median (${rhrEval.note}).`;
  } else if (rhrEval !== null) {
    cardioStatus = 'valid';
    cardioScore = rhrEval.score;
    cardioSummary = `RHR-Median ${Math.round(rhrMedian!)} bpm`;
    cardioExplanation = `${rhrEval.note} (VO₂max-Referenz ohne Geburtsdatum/Wert).`;
  } else if (vo2SubScore !== null) {
    cardioStatus = 'valid';
    cardioScore = vo2SubScore;
    cardioSummary = `VO₂max ${formatDe1(fitnessAge.vo2Max!)} ml/kg/min`;
    cardioExplanation = 'Basiert auf dem deduplizierten Amazfit-VO₂max-Referenzvergleich.';
  }
  if (cardioScore !== null && cardioScore < 80) {
    cardioTip = 'Regelmäßiges Grundlagen-Ausdauertraining stärkt Herz-Kreislauf-Ökonomie und VO₂max.';
  }

  // --- Saeule 2 (Habits): Ausdauertraining (20 %) – 4×7T-Bloecke (Wochen-Median + Konstanz) ---
  const windowAerobic = stravaActivitiesUpTo.filter(
    (a) =>
      a.activity_date >= startDate &&
      a.activity_category !== 'strength' &&
      a.moving_time_sec > 0
  );
  const aerobicMinutesPerWeek = weekBuckets.map((b) => {
    const sec = windowAerobic
      .filter((a) => a.activity_date >= b.start && a.activity_date <= b.end)
      .reduce((sum, a) => sum + a.moving_time_sec, 0);
    return Math.round(sec / 60);
  });
  const activeAerobicWeeks = aerobicMinutesPerWeek.filter((m) => m > 0).length;
  const medianWeeklyAerobicMin = medianOf(aerobicMinutesPerWeek) ?? 0;

  let enduranceStatus: FitnessPillarDataStatus = 'insufficient_data';
  let enduranceScore: number | null = null;
  let enduranceSummary = '—';
  let enduranceExplanation = 'Keine gesicherte Ausdauer-Erfassung im 28T-Fenster.';
  let enduranceTip: string | null = null;

  if (windowAerobic.length > 0) {
    enduranceStatus = 'valid';
    const consistencySub = Math.round((activeAerobicWeeks / weekCount) * 100);
    const volumeSub = clamp(Math.round((medianWeeklyAerobicMin / 180) * 100), 10, 100);
    enduranceScore = Math.round(consistencySub * 0.5 + volumeSub * 0.5);
    enduranceSummary = `Median ${Math.round(medianWeeklyAerobicMin)} Min./Wo. · ${activeAerobicWeeks}/${weekCount} Wo.`;
    enduranceExplanation =
      'Vier 7-Tage-Blöcke (Wochen-Median + Konstanz), damit einzelne Spitzenwochen nicht verzerren.';
    if (enduranceScore < 80) {
      enduranceTip =
        'Gleichmäßige Ausdauereinheiten über alle vier 7-Tage-Blöcke heben deinen Ausdauer-Score.';
    }
  } else if (anyStravaInWindow || confirmations?.confirmedNoEnduranceInWindow) {
    // Ausreichende Datenerfassung im Fenster sichergestellt (oder explizit bestaetigt) -> echtes true_zero (Score 0)
    enduranceStatus = 'true_zero';
    enduranceScore = 0;
    enduranceSummary = '0 Ausdauereinheiten (28T)';
    enduranceExplanation =
      'Aktive Erfassung im 28T-Fenster bestätigt, aber 0 dokumentierte Ausdauereinheiten (true_zero).';
    enduranceTip = 'Regelmäßige lockere Ausdauereinheiten aktivieren deine Ausdauer-Säule.';
  }

  // --- Saeule 3 (Habits): Krafttraining (20 %) – Hybrid Strava + Manuell duplikatfrei ---
  const mergedStrength = mergeStravaAndStrengthWorkouts(
    stravaActivitiesUpTo,
    strengthWorkoutsUpTo
  ).filter((e) => e.date >= startDate && e.date <= asOfDate);

  const strengthPerWeek = weekBuckets.map((b) =>
    mergedStrength.filter((e) => e.date >= b.start && e.date <= b.end).length
  );
  const activeStrengthWeeks = strengthPerWeek.filter((c) => c > 0).length;
  const medianWeeklyStrength = medianOf(strengthPerWeek) ?? 0;

  let strengthStatus: FitnessPillarDataStatus = 'insufficient_data';
  let strengthScore: number | null = null;
  let strengthSummary = '—';
  let strengthExplanation =
    'Keine gesicherte Krafttrainings-Erfassung im 28T-Fenster (wird nicht als 0 bewertet).';
  let strengthTip: string | null = null;

  if (mergedStrength.length > 0) {
    strengthStatus = 'valid';
    const consistencySub = Math.round((activeStrengthWeeks / weekCount) * 100);
    const freqSub = clamp(Math.round((medianWeeklyStrength / 2) * 100), 15, 100);
    strengthScore = Math.round(consistencySub * 0.5 + freqSub * 0.5);
    strengthSummary = `${mergedStrength.length} Einh. · Median ${formatDe1(medianWeeklyStrength)}/Wo.`;
    strengthExplanation =
      'Duplikatfreie Hybrid-Auswertung über vier 7-Tage-Blöcke (Ziel: ~2 Einheiten/Woche).';
    if (strengthScore < 80) {
      strengthTip = '2 konstante Krafttrainings pro Woche stärken deine Kraft-Säule nachhaltig.';
    }
  } else if (anyStravaInWindow || confirmations?.confirmedNoStrengthInWindow) {
    // Strava zeichnet im aktuellen 28T-Fenster aktiv auf (oder Nutzer bestaetigt) -> echtes true_zero
    strengthStatus = 'true_zero';
    strengthScore = 0;
    strengthSummary = '0 Krafttrainings (28T)';
    strengthExplanation =
      'Aktive Erfassung im 28T-Fenster vorhanden, aber 0 Krafttrainings dokumentiert (true_zero, keine künstliche Aufwertung durch Weglassen).';
    strengthTip = 'Bereits 1–2 Krafttrainings pro Woche verbessern deine Gesamtbalance spürbar.';
  }

  // --- Saeule 4 (Habits): Schlaf & Regeneration (20 %) ---
  const sleepValues = windowAmazfit
    .map((r) => r.sleep_total_minutes)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const sleepMedian = medianOf(sleepValues);

  let sleepStatus: FitnessPillarDataStatus = 'insufficient_data';
  let sleepScore: number | null = null;
  let sleepSummary = '—';
  let sleepExplanation = 'Keine Schlafdauer-Daten im 28T-Fenster erfasst.';
  let sleepTip: string | null = null;

  if (sleepMedian !== null) {
    sleepStatus = 'valid';
    const durationSub = scoreSleepDurationCorridor(sleepMedian);
    const inCorridorCount = sleepValues.filter((m) => m >= 420 && m <= 540).length;
    const corridorShareSub = Math.round((inCorridorCount / sleepValues.length) * 100);
    sleepScore = Math.round(durationSub * 0.6 + corridorShareSub * 0.4);
    const h = Math.floor(Math.round(sleepMedian) / 60);
    const m = Math.round(sleepMedian) % 60;
    sleepSummary = `Median ${h}h ${String(m).padStart(2, '0')}m · ${inCorridorCount}/${sleepValues.length} im Ziel`;
    sleepExplanation =
      'Bewertet 28T-Median Schlafdauer im Korridor 7–9 Std. und Anteil stabiler Nächte.';
    if (sleepScore < 80) {
      sleepTip = 'Konstante Schlafdauer zwischen 7 und 9 Stunden stärkt Regeneration und Schlaf-Säule.';
    }
  }

  // --- Saeule 5 (Habits): Alltagsaktivitaet (15 %) – lauf-freie Tage bevorzugt ---
  const runDateSet = new Set(
    stravaActivitiesUpTo
      .filter((a) => a.activity_date >= startDate && a.activity_category === 'running')
      .map((a) => a.activity_date)
  );
  const allStepRows = windowAmazfit.filter(
    (r) => typeof r.steps === 'number' && Number.isFinite(r.steps) && r.steps >= 0
  );
  const nonRunStepValues = allStepRows
    .filter((r) => !runDateSet.has(r.metric_date))
    .map((r) => r.steps as number);
  const allStepValues = allStepRows.map((r) => r.steps as number);

  let activityStatus: FitnessPillarDataStatus = 'insufficient_data';
  let activityScore: number | null = null;
  let activitySummary = '—';
  let activityExplanation = 'Keine Schrittdaten im 28T-Fenster erfasst.';
  let activityTip: string | null = null;

  if (allStepValues.length > 0) {
    activityStatus = 'valid';
    const useNonRunDays = nonRunStepValues.length >= 4;
    const chosenMedian = useNonRunDays
      ? (medianOf(nonRunStepValues) as number)
      : (medianOf(allStepValues) as number);
    activityScore = scoreDailyStepsSaturation(chosenMedian);
    const roundedSteps = Math.round(chosenMedian)
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    activitySummary = useNonRunDays
      ? `Median ${roundedSteps} Schr. (${nonRunStepValues.length} lauf-freie T.)`
      : `Median ${roundedSteps} Schr./Tag (alle ${allStepValues.length} T.)`;
    activityExplanation = useNonRunDays
      ? 'Basiert auf dem Median deiner lauf-freien Amazfit-Tage (vermeidet Doppelzählung von Laufschritten; Sättigungskurve ab ~8.000 Schr./Tag).'
      : 'Enthält an Lauftagen auch Laufschritte (< 4 lauf-freie Tage im Fenster; Sättigungskurve ab ~8.000 Schr./Tag).';
    if (activityScore < 85) {
      activityTip =
        'Alltagsbewegung an lauf-freien Tagen Richtung ~8.000 Schritte/Tag steigert deine Aktivitäts-Säule.';
    }
  }

  const rawPillars: Omit<FitnessScorePillar, 'effectiveWeightPct'>[] = [
    {
      key: 'cardio',
      category: 'capacity',
      label: 'Herz-Kreislauf-Fitness',
      targetWeightPct: 25,
      dataStatus: cardioStatus,
      available: cardioStatus !== 'insufficient_data',
      score: cardioScore,
      valueSummary: cardioSummary,
      explanation: cardioExplanation,
      improvementTip: cardioTip,
    },
    {
      key: 'endurance',
      category: 'habits',
      label: 'Ausdauertraining',
      targetWeightPct: 20,
      dataStatus: enduranceStatus,
      available: enduranceStatus !== 'insufficient_data',
      score: enduranceScore,
      valueSummary: enduranceSummary,
      explanation: enduranceExplanation,
      improvementTip: enduranceTip,
    },
    {
      key: 'strength',
      category: 'habits',
      label: 'Krafttraining',
      targetWeightPct: 20,
      dataStatus: strengthStatus,
      available: strengthStatus !== 'insufficient_data',
      score: strengthScore,
      valueSummary: strengthSummary,
      explanation: strengthExplanation,
      improvementTip: strengthTip,
    },
    {
      key: 'sleep',
      category: 'habits',
      label: 'Schlaf & Regeneration',
      targetWeightPct: 20,
      dataStatus: sleepStatus,
      available: sleepStatus !== 'insufficient_data',
      score: sleepScore,
      valueSummary: sleepSummary,
      explanation: sleepExplanation,
      improvementTip: sleepTip,
    },
    {
      key: 'activity',
      category: 'habits',
      label: 'Alltagsaktivität',
      targetWeightPct: 15,
      dataStatus: activityStatus,
      available: activityStatus !== 'insufficient_data',
      score: activityScore,
      valueSummary: activitySummary,
      explanation: activityExplanation,
      improvementTip: activityTip,
    },
  ];

  // Sowohl `valid` als auch `true_zero` bleiben im Nenner! Nur `insufficient_data` wird neu gewichtet.
  const includedPillars = rawPillars.filter(
    (p) => p.dataStatus !== 'insufficient_data' && p.score !== null
  );
  const activeWeightCoveragePct = includedPillars.reduce((sum, p) => sum + p.targetWeightPct, 0);

  const pillars: FitnessScorePillar[] = rawPillars.map((p) => ({
    ...p,
    effectiveWeightPct:
      p.dataStatus !== 'insufficient_data' && activeWeightCoveragePct > 0
        ? Math.round((p.targetWeightPct / activeWeightCoveragePct) * 100)
        : 0,
  }));

  const minRequiredPillars = 3;
  const minRequiredAmazfitDays = 7;
  const meetsMinimum =
    includedPillars.length >= minRequiredPillars && amazfitDaysInWindow >= minRequiredAmazfitDays;

  let totalScore: number | null = null;
  if (meetsMinimum && activeWeightCoveragePct > 0) {
    const weighted = includedPillars.reduce(
      (sum, p) => sum + (p.score ?? 0) * (p.targetWeightPct / activeWeightCoveragePct),
      0
    );
    totalScore = clamp(Math.round(weighted), 0, 100);
  }

  // Teilscores: Capacity vs. Habits
  const capacityPillar = pillars.find((p) => p.category === 'capacity');
  const capacityScore =
    capacityPillar && capacityPillar.dataStatus !== 'insufficient_data'
      ? capacityPillar.score
      : null;

  const activeHabits = pillars.filter(
    (p) => p.category === 'habits' && p.dataStatus !== 'insufficient_data' && p.score !== null
  );
  const habitsWeightSum = activeHabits.reduce((sum, p) => sum + p.targetWeightPct, 0);
  const habitsScore =
    activeHabits.length > 0 && habitsWeightSum > 0
      ? clamp(
          Math.round(
            activeHabits.reduce(
              (sum, p) => sum + (p.score ?? 0) * (p.targetWeightPct / habitsWeightSum),
              0
            )
          ),
          0,
          100
        )
      : null;

  let confidence: FitnessConfidenceLevel = 'unavailable';
  let confidenceLabel = 'Im Aufbau';
  if (meetsMinimum) {
    if (amazfitDaysInWindow >= 21 && includedPillars.length === 5) {
      confidence = 'solid';
      confidenceLabel = 'Solide Datenbasis';
    } else {
      confidence = 'provisional';
      confidenceLabel = 'Vorläufig';
    }
  }

  const statusLabel =
    totalScore === null
      ? 'Datenbasis im Aufbau'
      : totalScore >= 85
        ? 'Sehr stark'
        : totalScore >= 70
          ? 'Stark'
          : totalScore >= 55
            ? 'Solide'
            : 'Ausbaufähig';

  const improvementTips = pillars
    .filter((p) => p.dataStatus !== 'insufficient_data' && p.improvementTip !== null)
    .sort((a, b) => (a.score ?? 100) - (b.score ?? 100))
    .slice(0, 3)
    .map((p) => p.improvementTip!);

  return {
    modelVersion: FITNESS_MODEL_VERSION,
    available: meetsMinimum,
    score: totalScore,
    capacityScore,
    habitsScore,
    statusLabel,
    windowDays,
    activePillarsCount: includedPillars.length,
    activeWeightCoveragePct,
    totalPillarsCount: 5,
    amazfitDaysInWindow,
    minRequiredAmazfitDays,
    minRequiredPillars,
    confidence,
    confidenceLabel,
    pillars,
    methodologyNote:
      'Eigene My-Performance-Produktentscheidung (v1.1.0 · 28T in vier 7T-Blöcken · Gewichte 25/20/20/20/15 % sind Designentscheidungen, keine wissenschaftlich bewiesene Formel). HRV bleibt vollständig im Recovery-Modul.',
    improvementTips,
  };
}

// --- 3. Hauptfunktion inkl. historischem Verlauf (strikt ohne Zukunftsdaten) ---

export function buildFitnessAgeDashboardViewModel(
  input: BuildFitnessAgeInput
): FitnessAgeDashboardViewModel {
  const referenceDate = input.referenceDate;
  const scoreWindowDays = input.scoreWindowDays ?? 28;
  const historyWindowDays: FitnessHistoryWindowDays = input.historyWindowDays ?? 90;

  const { rowsAsc, stravaOnlyExcluded } = prepareAmazfitRowsUpTo(
    input.healthRows,
    referenceDate
  );
  const stravaUpToRef = input.stravaActivities.filter((a) => a.activity_date <= referenceDate);
  const strengthUpToRef = input.strengthWorkouts.filter((w) => w.workout_date <= referenceDate);

  const fitnessAge = computeFitnessAgeAtDate({
    asOfDate: referenceDate,
    profile: input.profile,
    amazfitRowsAsc: rowsAsc,
    stravaActivitiesUpTo: stravaUpToRef,
  });

  const fitnessScore = computeFitnessScoreAtDate({
    asOfDate: referenceDate,
    windowDays: scoreWindowDays,
    amazfitRowsAsc: rowsAsc,
    stravaActivitiesUpTo: stravaUpToRef,
    strengthWorkoutsUpTo: strengthUpToRef,
    fitnessAge,
    confirmations: input.confirmations,
  });

  const includeYear = historyWindowDays === 365;
  const windowStartIso = shiftIsoDate(referenceDate, -historyWindowDays);
  const windowMidIso = shiftIsoDate(referenceDate, -Math.round(historyWindowDays / 2));
  const snapshotDates = buildBackwardWeeklySnapshotDates(referenceDate, historyWindowDays);

  const points: FitnessHistoryPoint[] = snapshotDates.map((snapDate) => {
    const snapAmazfit = rowsAsc.filter((r) => r.metric_date <= snapDate);
    const snapStrava = stravaUpToRef.filter((a) => a.activity_date <= snapDate);
    const snapStrength = strengthUpToRef.filter((w) => w.workout_date <= snapDate);

    const snapAge = computeFitnessAgeAtDate({
      asOfDate: snapDate,
      profile: input.profile,
      amazfitRowsAsc: snapAmazfit,
      stravaActivitiesUpTo: snapStrava,
    });
    const snapScore = computeFitnessScoreAtDate({
      asOfDate: snapDate,
      windowDays: scoreWindowDays,
      amazfitRowsAsc: snapAmazfit,
      stravaActivitiesUpTo: snapStrava,
      strengthWorkoutsUpTo: snapStrength,
      fitnessAge: snapAge,
    });

    const isComparable =
      snapScore.available &&
      snapScore.activeWeightCoveragePct >= 80 &&
      snapScore.activePillarsCount >= 4;

    // Kein unbegrenztes VO2max-Carry-Forward: nur innerhalb des Aktualitaetsfensters gueltig
    const vo2WithinValidity =
      snapAge.vo2Max !== null &&
      snapAge.vo2DaysSinceLastChange !== null &&
      snapAge.vo2DaysSinceLastChange <= VO2_HISTORY_VALIDITY_DAYS;

    return {
      modelVersion: FITNESS_MODEL_VERSION,
      dateIso: snapDate,
      label: formatShortDateDe(snapDate, includeYear),
      xPosition: computeCalendarXPosition(snapDate, windowStartIso, historyWindowDays),
      fitnessScore: snapScore.available ? snapScore.score : null,
      capacityScore: snapScore.capacityScore,
      habitsScore: snapScore.habitsScore,
      vo2Max: vo2WithinValidity ? snapAge.vo2Max : null,
      fitnessAgeYears: vo2WithinValidity ? snapAge.fitnessAgeYears : null,
      activePillarsCount: snapScore.activePillarsCount,
      activeWeightCoveragePct: snapScore.activeWeightCoveragePct,
      isComparable,
    };
  });

  const comparableScoreCount = points.filter(
    (p) => p.isComparable && p.fitnessScore !== null
  ).length;

  const vo2Series = extractDeduplicatedVo2Series(rowsAsc);
  const vo2MilestoneHistory = buildVo2MilestoneSparkline({
    milestones: vo2Series.milestones,
    windowStartIso,
    referenceDate,
    windowDays: historyWindowDays,
    includeYear,
  });

  const windowStart28 = shiftIsoDate(referenceDate, -27);
  const amazfitDays28 = rowsAsc.filter((r) => r.metric_date >= windowStart28).length;
  const outdoorRuns28 = stravaUpToRef.filter(
    (a) =>
      a.activity_category === 'running' &&
      !a.trainer &&
      !a.is_manual &&
      a.activity_date >= windowStart28
  ).length;

  return {
    modelVersion: FITNESS_MODEL_VERSION,
    referenceDate,
    historyWindowDays,
    fitnessAge,
    fitnessScore,
    history: {
      windowDays: historyWindowDays,
      points,
      comparableScoreCount,
      vo2MilestoneCount: vo2MilestoneHistory.milestoneCount,
      scoreSparkline: points.map((p) => ({
        key: `fscore-${p.dateIso}`,
        label: p.label,
        value: p.isComparable ? p.fitnessScore : null,
        xPosition: p.xPosition,
      })),
      vo2Sparkline: vo2MilestoneHistory.points,
      fitnessAgeSparkline: points.map((p) => ({
        key: `fage-${p.dateIso}`,
        label: p.label,
        value: p.fitnessAgeYears,
        xPosition: p.xPosition,
      })),
      axisStartLabel: formatShortDateDe(windowStartIso, includeYear),
      axisMidLabel: formatShortDateDe(windowMidIso, includeYear),
      axisEndLabel: formatShortDateDe(referenceDate, includeYear),
    },
    dataReadiness: {
      hasBirthDate: fitnessAge.chronologicalAge !== null,
      hasSpecificReferenceGroup: (input.profile?.referenceGroup ?? 'neutral') !== 'neutral',
      amazfitDays28,
      targetAmazfitDays: 28,
      vo2DistinctValuesCount: fitnessAge.vo2DistinctValuesCount,
      vo2ValueChangesCount: fitnessAge.vo2ValueChangesCount,
      vo2Freshness: fitnessAge.vo2Freshness,
      outdoorRuns28,
      stravaOnlyExcluded,
    },
    medicalDisclaimer:
      'Keine medizinische Diagnose. VO₂max-Referenz/Fitness Age (HUNT3) und Fitness Score (eigene My-Performance-Produktmethodik v1.1.0) sind Trainingsindikatoren auf Basis von Smartwatch- und Aktivitätsdaten.',
  };
}
