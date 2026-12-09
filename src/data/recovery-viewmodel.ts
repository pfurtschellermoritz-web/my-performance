/**
 * My Performance – Phase 3.4 (Schritt 1): Recovery Dashboard ViewModel
 *
 * Reine, seiteneffektfreie Datenaufbereitung fuer den WHOOP-inspirierten Recovery-Tab.
 * Nutzt ausschliesslich die bestehende Recovery Engine (recovery-engine.ts) sowie die
 * vorhandenen Datenservices (hrv-analytics.ts, recovery-checkins.ts, daily-health-metrics.ts,
 * strava.ts, fitness-theme.ts) – keine zweite Recovery-Berechnungslogik.
 */

import {
  FitnessColors,
  getRecoveryColor,
  getRecoveryLabel,
  getRecoverySoftColor,
} from '@/constants/fitness-theme';
import {
  filterAmazfitHealthRows,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import {
  buildHrvTrendSummary,
  calculateMedian,
  formatHrvMs,
  getRepresentativeKindLabel,
  resolveDailyHrvRecords,
  shiftIsoDate,
  type HrvDataset,
  type HrvMeasurementRow,
  type HrvRepresentativeKind,
  type HrvTrendWindowDays,
} from '@/services/hrv-analytics';
import {
  buildRecentCheckInHistory,
  indexCheckInsByDate,
  mapCheckInRowToEngineInput,
  type CheckInHistoryDayItem,
  type RecoveryCheckInRow,
} from '@/services/recovery-checkins';
import {
  calculateRecoveryTrend,
  evaluateDailyRecovery,
  type RecoveryConfidenceLevel,
  type RecoveryEvaluationResult,
  type RecoveryFactorKey,
  type RecoveryFactorQuality,
  type RecoverySafetyOverride,
  type RecoveryStatus,
  type RecoveryTrendDirection,
  type RecoveryZone,
  type SafeTrainingIntensity,
} from '@/services/recovery-engine';
import { getTodayIsoVienna, type StravaActivityRow } from '@/services/strava';

export type RecoveryTimeWindow = HrvTrendWindowDays; // 7 | 30 | 90

/** 90 Tage Verlaufsfenster + 30 Tage Baseline-Vorlauf + Puffer */
export const RECOVERY_FETCH_DAYS_FOR_90D = 125;

export const RECOVERY_HISTORICAL_TRANSPARENCY_NOTE =
  'Historische Recovery Scores werden rückwirkend anhand deiner gespeicherten Messwerte berechnet. Nachträgliche Ergänzungen und Korrekturen können frühere Werte verändern.';

// --- Eingabe ---

export interface BuildRecoveryViewModelInput {
  referenceDate?: string; // YYYY-MM-DD (Standard: heute Europe/Vienna)
  windowDays: RecoveryTimeWindow; // 7 | 30 | 90
  healthRows: DailyHealthMetricRow[];
  hrvDataset: HrvDataset;
  stravaActivities: StravaActivityRow[];
  checkInRows: RecoveryCheckInRow[];
  lastUpdatedAt?: string | null;
}

// --- Ausgabe-Interfaces (8 Bereiche) ---

export interface RecoveryHeroViewData {
  referenceDate: string;
  score: number | null;
  status: RecoveryStatus;
  statusLabel: string;
  zone: RecoveryZone;
  zoneLabel: string;
  ringColor: string;
  ringSoftColor: string;
  isProvisional: boolean;
  confidence: RecoveryConfidenceLevel;
  confidenceLabel: string;
  coveragePct: number;
  availableCoreFactors: number;
  recommendedIntensity: SafeTrainingIntensity;
  recommendedIntensityLabel: string;
  safetyOverride: RecoverySafetyOverride;
  summary: string;
  lastUpdatedLabel: string;
  notices: string[];
}

export interface RecoveryHistoryChartPoint {
  metricDate: string;
  shortDateLabel: string;
  score: number | null; // null = Datenluecke (niemals 0!)
  isGap: boolean;
  confidence: RecoveryConfidenceLevel;
  isProvisional: boolean;
  safetyOverrideActive: boolean;
  hasCheckIn: boolean;
  checkInStatusLabel: string;
}

export interface RecoveryTrendViewData {
  windowDays: RecoveryTimeWindow;
  points: RecoveryHistoryChartPoint[];
  validDays: number;
  gapDays: number;
  medianScore: number | null;
  deltaVsWindowStart: number | null;
  consecutiveDecliningDays: number;
  direction: RecoveryTrendDirection;
  trendNotice: string | null;
  isRetroactivelyCalculated: true;
  transparencyNote: string;
}

export interface RecoveryFactorViewItem {
  key: RecoveryFactorKey;
  label: string;
  isCore: boolean;
  available: boolean;
  dataQuality: RecoveryFactorQuality;
  dataQualityLabel: string;
  rawDisplay: string;
  baselineDisplay: string;
  deviationDisplay: string;
  factorScore: number | null;
  targetWeightPct: number; // Urspr. Zielgewicht (z. B. 30 %)
  effectiveWeightPct: number; // Tatsaechliches dynamisches Gewicht aus recovery-engine.ts
  pointsContribution: number; // Tatsaechlicher Punktebeitrag
  explanation: string;
}

export interface MetricSeriesPoint {
  metricDate: string;
  shortDateLabel: string;
  value: number | null; // null = Datenluecke (niemals 0!)
  displayValue: string;
  isGap: boolean;
}

export interface RecoveryHrvViewData {
  hasData: boolean;
  latestDate: string | null;
  latestValueMs: number | null;
  latestValueDisplay: string;
  representativeKind: HrvRepresentativeKind | null;
  representativeKindLabel: string;
  source: string | null;
  baselineStatus: 'building' | 'ready';
  baselineMs: number | null;
  baselineDisplay: string;
  daysCollected: number;
  daysRequired: number;
  deltaMs: number | null;
  deltaPct: number | null;
  deltaDisplay: string;
  windowDays: RecoveryTimeWindow;
  trackedDays: number;
  medianMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  points: MetricSeriesPoint[];
  latestMeasurements: HrvMeasurementRow[];
}

export interface RecoverySleepPhaseItem {
  id: 'deep' | 'rem' | 'light' | 'awake';
  label: string;
  minutes: number;
  durationDisplay: string;
  percent: number;
  color: string;
}

export interface RecoverySleepViewData {
  hasData: boolean;
  latestDate: string | null;
  durationMinutes: number | null;
  durationDisplay: string;
  sleepScore: number | null;
  sleepScoreDisplay: string;
  baselineMinutes: number | null;
  baselineDisplay: string;
  deviationDisplay: string;
  phases: RecoverySleepPhaseItem[];
  phasesAvailable: boolean;
  windowDays: RecoveryTimeWindow;
  trackedDays: number;
  avgMinutes: number | null;
  avgDurationDisplay: string;
  avgScore: number | null;
  points: MetricSeriesPoint[];
}

export interface RecoveryRestingHrViewData {
  hasData: boolean;
  latestDate: string | null;
  currentBpm: number | null;
  currentDisplay: string;
  baselineStatus: 'building' | 'ready';
  baselineBpm: number | null;
  baselineDisplay: string;
  madBpm: number | null;
  deviationBpm: number | null;
  deviationDisplay: string;
  windowDays: RecoveryTimeWindow;
  trackedDays: number;
  medianBpm: number | null;
  minBpm: number | null;
  maxBpm: number | null;
  points: MetricSeriesPoint[];
}

export interface RecoveryTrainingLoadViewData {
  sourceUsed: 'amazfit' | 'strava_fallback' | 'none';
  currentAmazfitLoad: number | null;
  currentAmazfitDisplay: string;
  baselineLoad: number | null;
  baselineDisplay: string;
  deviationDisplay: string;
  fullRecoveryTimeRaw: string | null;
  peakLoadNote: string | null;
  windowDays: RecoveryTimeWindow;
  amazfitTrackedDays: number;
  amazfitPoints: MetricSeriesPoint[];
  stravaSummary: {
    windowDays: RecoveryTimeWindow;
    activityCount: number;
    runCount: number;
    strengthCount: number;
    totalDurationMin: number;
    totalDistanceKm: number;
    totalElevationM: number;
  };
}

export interface RecoveryCheckInViewData {
  todayEntry: RecoveryCheckInRow | null;
  recentHistory: CheckInHistoryDayItem[];
  checkInsInWindowCount: number;
  safetyOverrideActive: boolean;
}

export interface RecoveryDashboardViewModel {
  referenceDate: string;
  windowDays: RecoveryTimeWindow;
  evaluation: RecoveryEvaluationResult;
  hero: RecoveryHeroViewData;
  trend: RecoveryTrendViewData;
  factors: RecoveryFactorViewItem[];
  hrv: RecoveryHrvViewData;
  sleep: RecoverySleepViewData;
  restingHr: RecoveryRestingHrViewData;
  trainingLoad: RecoveryTrainingLoadViewData;
  checkIn: RecoveryCheckInViewData;
}

// --- Formatierungs-Helfer ---

function formatShortGermanDate(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}.${parts[1]}.`;
}

function formatMinutesShort(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h === 0) return `${m} Min.`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function formatUpdatedTimestamp(isoString: string | null | undefined): string {
  if (!isoString) return 'Aktuell geladen';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'Aktuell geladen';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `Aktualisiert ${dd}.${mm}. · ${hh}:${min} Uhr`;
}

function getIntensityLabelDe(intensity: SafeTrainingIntensity): string {
  switch (intensity) {
    case 'rest':
      return 'Ruhetag (REST)';
    case 'low':
      return 'Niedrig (LOW)';
    case 'moderate':
      return 'Moderat';
    case 'high':
      return 'Intensiv möglich';
    case 'unknown':
      return 'Noch keine Einschätzung';
  }
}

function getDataQualityLabelDe(quality: RecoveryFactorQuality): string {
  switch (quality) {
    case 'optimal':
      return 'Baseline aktiv';
    case 'provisional_no_baseline':
      return 'Vorläufig (ohne 14T-Baseline)';
    case 'baseline_building':
      return 'Baseline im Aufbau';
    case 'missing':
      return 'Nicht verfügbar';
  }
}

function buildChronologicalDates(endDate: string, windowDays: RecoveryTimeWindow): string[] {
  const dates: string[] = [];
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    dates.push(shiftIsoDate(endDate, -offset));
  }
  return dates;
}

function averageOf(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

// --- Haupt-ViewModel-Builder ---

export function buildRecoveryDashboardViewModel(
  input: BuildRecoveryViewModelInput
): RecoveryDashboardViewModel {
  const referenceDate = input.referenceDate ?? getTodayIsoVienna();
  const windowDays = input.windowDays;

  // Strava-only-Zeilen strikt ausfiltern, damit echte Amazfit-Gesundheitsdaten nicht verdraengt werden
  const amazfitRows = filterAmazfitHealthRows(input.healthRows);
  const amazfitByDate = new Map<string, DailyHealthMetricRow>();
  for (const row of amazfitRows) {
    amazfitByDate.set(row.metric_date, row);
  }

  const checkInsByDate = indexCheckInsByDate(input.checkInRows);
  const checkInRowByDate = new Map<string, RecoveryCheckInRow>();
  for (const row of input.checkInRows) {
    checkInRowByDate.set(row.metric_date, row);
  }

  const todayCheckInRow = checkInRowByDate.get(referenceDate) ?? null;

  // 1. Aktuelle Recovery-Auswertung direkt ueber recovery-engine.ts
  const evaluation = evaluateDailyRecovery({
    referenceDate,
    healthRows: amazfitRows,
    hrvDataset: input.hrvDataset,
    stravaActivities: input.stravaActivities,
    checkIn: todayCheckInRow ? mapCheckInRowToEngineInput(todayCheckInRow) : null,
  });

  // 2. Historischer Recovery-Verlauf fuer 7 / 30 / 90 Tage direkt ueber calculateRecoveryTrend
  const rawTrend = calculateRecoveryTrend({
    endDate: referenceDate,
    windowDays,
    healthRows: amazfitRows,
    hrvDataset: input.hrvDataset,
    stravaActivities: input.stravaActivities,
    checkInsByDate,
  });

  const historyPoints: RecoveryHistoryChartPoint[] = rawTrend.points.map((pt) => {
    const chk = checkInRowByDate.get(pt.metricDate) ?? null;
    let checkInStatusLabel = 'Keine Angabe';
    if (chk) {
      if (chk.feels_sick) checkInStatusLabel = 'Krankheitsgefühl';
      else if (chk.has_pain) checkInStatusLabel = chk.pain_area ? `Schmerzen (${chk.pain_area})` : 'Schmerzen';
      else checkInStatusLabel = `Befinden ${chk.feeling_level}/5`;
    }
    return {
      metricDate: pt.metricDate,
      shortDateLabel: formatShortGermanDate(pt.metricDate),
      score: pt.score,
      isGap: pt.score === null,
      confidence: pt.confidence,
      isProvisional: pt.isProvisional,
      safetyOverrideActive: pt.safetyOverrideActive,
      hasCheckIn: chk !== null,
      checkInStatusLabel,
    };
  });

  const trend: RecoveryTrendViewData = {
    windowDays,
    points: historyPoints,
    validDays: rawTrend.validDays,
    gapDays: historyPoints.length - rawTrend.validDays,
    medianScore: rawTrend.medianScore,
    deltaVsWindowStart: rawTrend.deltaVsWindowStart,
    consecutiveDecliningDays: rawTrend.consecutiveDecliningDays,
    direction: rawTrend.direction,
    trendNotice: rawTrend.trendNotice,
    isRetroactivelyCalculated: true,
    transparencyNote: RECOVERY_HISTORICAL_TRANSPARENCY_NOTE,
  };

  // Bereich 1: Hero
  const hasScore = evaluation.score !== null;
  const hero: RecoveryHeroViewData = {
    referenceDate,
    score: evaluation.score,
    status: evaluation.status,
    statusLabel: evaluation.statusLabel,
    zone: evaluation.zone,
    zoneLabel: hasScore
      ? getRecoveryLabel(evaluation.score as number)
      : 'UNZUREICHENDE DATEN',
    ringColor: hasScore
      ? getRecoveryColor(evaluation.score as number)
      : FitnessColors.textMuted,
    ringSoftColor: hasScore
      ? getRecoverySoftColor(evaluation.score as number)
      : FitnessColors.surfaceElevated,
    isProvisional: evaluation.isProvisional,
    confidence: evaluation.confidence,
    confidenceLabel: evaluation.confidenceLabel,
    coveragePct: evaluation.coveragePct,
    availableCoreFactors: evaluation.availableCoreFactors,
    recommendedIntensity: evaluation.recommendedIntensity,
    recommendedIntensityLabel: getIntensityLabelDe(evaluation.recommendedIntensity),
    safetyOverride: evaluation.safetyOverride,
    summary: evaluation.summary,
    lastUpdatedLabel: formatUpdatedTimestamp(input.lastUpdatedAt),
    notices: evaluation.notices,
  };

  // Bereich 3: Die 5 Recovery-Faktoren mit Zielgewicht UND effektivem Gewicht
  const factors: RecoveryFactorViewItem[] = evaluation.breakdown.map((b) => ({
    key: b.key,
    label: b.label,
    isCore: b.isCore,
    available: b.available,
    dataQuality: b.dataQuality,
    dataQualityLabel: getDataQualityLabelDe(b.dataQuality),
    rawDisplay: b.rawDisplay,
    baselineDisplay: b.baselineDisplay,
    deviationDisplay: b.deviationDisplay,
    factorScore: b.factorScore,
    targetWeightPct: Math.round(b.targetWeight * 100),
    effectiveWeightPct: Math.round(b.effectiveWeight * 100),
    pointsContribution: b.pointsContribution,
    explanation: b.explanation,
  }));

  const windowDates = buildChronologicalDates(referenceDate, windowDays);
  const windowStart = windowDates[0];

  // Bereich 4: HRV-Analyse (direkt aus hrv-analytics.ts)
  const resolvedHrvDays = resolveDailyHrvRecords(input.hrvDataset);
  const hrvByDate = new Map(resolvedHrvDays.map((d) => [d.metricDate, d]));
  const latestHrv =
    resolvedHrvDays.find((d) => d.metricDate <= referenceDate) ?? null;
  const hrvTrend = buildHrvTrendSummary(resolvedHrvDays, windowDays, referenceDate);
  const hrvBaseline = evaluation.baselines.hrv;

  const hrvPoints: MetricSeriesPoint[] = windowDates.map((d) => {
    const rec = hrvByDate.get(d) ?? null;
    return {
      metricDate: d,
      shortDateLabel: formatShortGermanDate(d),
      value: rec ? rec.representativeMs : null,
      displayValue: rec ? `${formatHrvMs(rec.representativeMs)} ms` : '—',
      isGap: rec === null,
    };
  });

  const hrvDeltaDisplay =
    hrvBaseline.deltaMs !== null && hrvBaseline.deltaPct !== null
      ? `${hrvBaseline.deltaMs > 0 ? '+' : ''}${formatHrvMs(hrvBaseline.deltaMs)} ms (${
          hrvBaseline.deltaPct > 0 ? '+' : ''
        }${hrvBaseline.deltaPct} %)`
      : '—';

  const hrv: RecoveryHrvViewData = {
    hasData: latestHrv !== null,
    latestDate: latestHrv?.metricDate ?? null,
    latestValueMs: latestHrv?.representativeMs ?? null,
    latestValueDisplay: latestHrv ? `${formatHrvMs(latestHrv.representativeMs)} ms` : '—',
    representativeKind: latestHrv?.representativeKind ?? null,
    representativeKindLabel: latestHrv
      ? getRepresentativeKindLabel(latestHrv.representativeKind)
      : 'Keine Daten',
    source: latestHrv?.source ?? null,
    baselineStatus: hrvBaseline.status,
    baselineMs: hrvBaseline.baselineMs,
    baselineDisplay:
      hrvBaseline.baselineMs !== null
        ? `${formatHrvMs(hrvBaseline.baselineMs)} ms`
        : `Im Aufbau (${hrvBaseline.daysCollected}/${hrvBaseline.daysRequired} Tage)`,
    daysCollected: hrvBaseline.daysCollected,
    daysRequired: hrvBaseline.daysRequired,
    deltaMs: hrvBaseline.deltaMs,
    deltaPct: hrvBaseline.deltaPct,
    deltaDisplay: hrvDeltaDisplay,
    windowDays,
    trackedDays: hrvTrend.trackedDays,
    medianMs: hrvTrend.medianMs,
    minMs: hrvTrend.minMs,
    maxMs: hrvTrend.maxMs,
    points: hrvPoints,
    latestMeasurements: latestHrv?.measurements ?? [],
  };

  // Bereich 5: Schlafanalyse (ohne Schaetzung fehlender Schlafphasen)
  const latestSleepRow =
    amazfitRows.find(
      (r) =>
        r.metric_date <= referenceDate &&
        (r.sleep_total_minutes !== null || r.sleep_score !== null)
    ) ?? null;

  const sleepBreakdown = evaluation.breakdown.find((b) => b.key === 'sleep');
  const rawPhaseCandidates: {
    id: 'deep' | 'rem' | 'light' | 'awake';
    label: string;
    minutes: number | null;
    color: string;
  }[] = latestSleepRow
    ? [
        { id: 'deep', label: 'Tiefschlaf', minutes: latestSleepRow.sleep_deep_minutes, color: FitnessColors.sleepDeep },
        { id: 'rem', label: 'REM-Schlaf', minutes: latestSleepRow.sleep_rem_minutes, color: FitnessColors.sleepRem },
        { id: 'light', label: 'Leichtschlaf', minutes: latestSleepRow.sleep_light_minutes, color: FitnessColors.sleepLight },
        { id: 'awake', label: 'Wach', minutes: latestSleepRow.sleep_wake_minutes, color: FitnessColors.sleepAwake },
      ]
    : [];

  const phaseSum = rawPhaseCandidates.reduce(
    (sum, p) => sum + (p.minutes !== null && p.minutes > 0 ? p.minutes : 0),
    0
  );
  const sleepPhases: RecoverySleepPhaseItem[] =
    phaseSum > 0
      ? rawPhaseCandidates
          .filter((p) => p.minutes !== null && p.minutes >= 0)
          .map((p) => ({
            id: p.id,
            label: p.label,
            minutes: p.minutes as number,
            durationDisplay: formatMinutesShort(p.minutes as number),
            percent: Math.round(((p.minutes as number) / phaseSum) * 100),
            color: p.color,
          }))
      : [];

  const sleepPoints: MetricSeriesPoint[] = windowDates.map((d) => {
    const row = amazfitByDate.get(d) ?? null;
    const mins =
      row && row.sleep_total_minutes !== null && row.sleep_total_minutes > 0
        ? row.sleep_total_minutes
        : null;
    return {
      metricDate: d,
      shortDateLabel: formatShortGermanDate(d),
      value: mins,
      displayValue: mins !== null ? formatMinutesShort(mins) : '—',
      isGap: mins === null,
    };
  });

  const validSleepMins = sleepPoints
    .map((p) => p.value)
    .filter((v): v is number => v !== null);
  const validSleepScores = windowDates
    .map((d) => amazfitByDate.get(d)?.sleep_score ?? null)
    .filter((v): v is number => typeof v === 'number' && v > 0);
  const avgSleepMin = averageOf(validSleepMins);
  const avgSleepScore = averageOf(validSleepScores);

  const sleep: RecoverySleepViewData = {
    hasData: latestSleepRow !== null,
    latestDate: latestSleepRow?.metric_date ?? null,
    durationMinutes: latestSleepRow?.sleep_total_minutes ?? null,
    durationDisplay:
      latestSleepRow?.sleep_total_minutes != null
        ? formatMinutesShort(latestSleepRow.sleep_total_minutes)
        : '—',
    sleepScore: latestSleepRow?.sleep_score ?? null,
    sleepScoreDisplay:
      latestSleepRow?.sleep_score != null ? `${Math.round(latestSleepRow.sleep_score)} %` : '—',
    baselineMinutes: evaluation.baselines.sleepDuration.baselineValue,
    baselineDisplay:
      evaluation.baselines.sleepDuration.baselineValue !== null
        ? formatMinutesShort(evaluation.baselines.sleepDuration.baselineValue)
        : `Im Aufbau (${evaluation.baselines.sleepDuration.daysCollected}/${evaluation.baselines.sleepDuration.daysRequired} Tage)`,
    deviationDisplay: sleepBreakdown?.deviationDisplay ?? '—',
    phases: sleepPhases,
    phasesAvailable: sleepPhases.length > 0,
    windowDays,
    trackedDays: validSleepMins.length,
    avgMinutes: avgSleepMin !== null ? Math.round(avgSleepMin) : null,
    avgDurationDisplay: avgSleepMin !== null ? formatMinutesShort(avgSleepMin) : '—',
    avgScore: avgSleepScore !== null ? Math.round(avgSleepScore) : null,
    points: sleepPoints,
  };

  // Bereich 6: Ruhepuls (ohne allgemeine medizinische Grenzwerte)
  const latestRhrRow =
    amazfitRows.find(
      (r) =>
        r.metric_date <= referenceDate &&
        r.resting_hr_bpm !== null &&
        r.resting_hr_bpm >= 25 &&
        r.resting_hr_bpm <= 150
    ) ?? null;

  const rhrBreakdown = evaluation.breakdown.find((b) => b.key === 'restingHr');
  const rhrPoints: MetricSeriesPoint[] = windowDates.map((d) => {
    const row = amazfitByDate.get(d) ?? null;
    const bpm =
      row && row.resting_hr_bpm !== null && row.resting_hr_bpm >= 25 && row.resting_hr_bpm <= 150
        ? row.resting_hr_bpm
        : null;
    return {
      metricDate: d,
      shortDateLabel: formatShortGermanDate(d),
      value: bpm,
      displayValue: bpm !== null ? `${Math.round(bpm)} bpm` : '—',
      isGap: bpm === null,
    };
  });

  const validRhrValues = rhrPoints
    .map((p) => p.value)
    .filter((v): v is number => v !== null);

  const restingHr: RecoveryRestingHrViewData = {
    hasData: latestRhrRow !== null,
    latestDate: latestRhrRow?.metric_date ?? null,
    currentBpm: latestRhrRow?.resting_hr_bpm ?? null,
    currentDisplay:
      latestRhrRow?.resting_hr_bpm != null ? `${Math.round(latestRhrRow.resting_hr_bpm)} bpm` : '—',
    baselineStatus: evaluation.baselines.restingHr.status,
    baselineBpm: evaluation.baselines.restingHr.baselineValue,
    baselineDisplay:
      evaluation.baselines.restingHr.baselineValue !== null
        ? `${evaluation.baselines.restingHr.baselineValue.toFixed(1).replace('.', ',')} bpm`
        : `Im Aufbau (${evaluation.baselines.restingHr.daysCollected}/${evaluation.baselines.restingHr.daysRequired} Tage)`,
    madBpm: evaluation.baselines.restingHr.mad,
    deviationBpm: rhrBreakdown?.deviationValue ?? null,
    deviationDisplay: rhrBreakdown?.deviationDisplay ?? '—',
    windowDays,
    trackedDays: validRhrValues.length,
    medianBpm: calculateMedian(validRhrValues),
    minBpm: validRhrValues.length > 0 ? Math.min(...validRhrValues) : null,
    maxBpm: validRhrValues.length > 0 ? Math.max(...validRhrValues) : null,
    points: rhrPoints,
  };

  // Bereich 7: Training Load & Strava (keine Doppelzaehlung, keine WHOOP-Strain-Umrechnung)
  const loadBreakdown = evaluation.breakdown.find((b) => b.key === 'trainingLoad');
  const latestLoadRow =
    amazfitRows.find(
      (r) =>
        r.metric_date <= referenceDate &&
        r.training_load !== null &&
        r.training_load > 0
    ) ?? null;

  const sourceUsed: RecoveryTrainingLoadViewData['sourceUsed'] = !loadBreakdown?.available
    ? 'none'
    : loadBreakdown.dataQuality === 'optimal'
      ? 'amazfit'
      : 'strava_fallback';

  const amazfitLoadPoints: MetricSeriesPoint[] = windowDates.map((d) => {
    const row = amazfitByDate.get(d) ?? null;
    const load = row && row.training_load !== null && row.training_load > 0 ? row.training_load : null;
    return {
      metricDate: d,
      shortDateLabel: formatShortGermanDate(d),
      value: load,
      displayValue: load !== null ? String(Math.round(load)) : '—',
      isGap: load === null,
    };
  });

  const stravaInWindow = input.stravaActivities.filter(
    (a) => a.activity_date >= windowStart && a.activity_date <= referenceDate
  );

  const stravaSummary = {
    windowDays,
    activityCount: stravaInWindow.length,
    runCount: stravaInWindow.filter((a) => a.activity_category === 'running').length,
    strengthCount: stravaInWindow.filter((a) => a.activity_category === 'strength').length,
    totalDurationMin: Math.round(
      stravaInWindow.reduce((sum, a) => sum + Math.max(0, a.moving_time_sec), 0) / 60
    ),
    totalDistanceKm:
      Math.round(
        (stravaInWindow.reduce((sum, a) => sum + Math.max(0, Number(a.distance_m) || 0), 0) / 1000) *
          10
      ) / 10,
    totalElevationM: Math.round(
      stravaInWindow.reduce(
        (sum, a) => sum + Math.max(0, Number(a.total_elevation_gain_m) || 0),
        0
      )
    ),
  };

  let peakLoadNote: string | null = null;
  if (loadBreakdown?.available && loadBreakdown.deviationValue !== null && loadBreakdown.deviationValue >= 25) {
    peakLoadNote = `Belastungsspitze erkannt (${loadBreakdown.deviationDisplay} über deinem Normalwert) – erhöhte Regenerationszeit einplanen.`;
  }

  const trainingLoad: RecoveryTrainingLoadViewData = {
    sourceUsed,
    currentAmazfitLoad: latestLoadRow?.training_load ?? null,
    currentAmazfitDisplay:
      latestLoadRow?.training_load != null ? String(Math.round(latestLoadRow.training_load)) : '—',
    baselineLoad: evaluation.baselines.trainingLoad.baselineValue,
    baselineDisplay:
      evaluation.baselines.trainingLoad.baselineValue !== null
        ? String(Math.round(evaluation.baselines.trainingLoad.baselineValue))
        : `Im Aufbau (${evaluation.baselines.trainingLoad.daysCollected}/${evaluation.baselines.trainingLoad.daysRequired} Tage)`,
    deviationDisplay: loadBreakdown?.deviationDisplay ?? '—',
    fullRecoveryTimeRaw: latestLoadRow?.full_recovery_time_raw ?? null,
    peakLoadNote,
    windowDays,
    amazfitTrackedDays: amazfitLoadPoints.filter((p) => !p.isGap).length,
    amazfitPoints: amazfitLoadPoints,
    stravaSummary,
  };

  // Bereich 8: Persönliche Recovery Check-ins
  const recentHistory = buildRecentCheckInHistory(input.checkInRows, referenceDate, 7);
  const checkInsInWindowCount = input.checkInRows.filter(
    (r) => r.metric_date >= windowStart && r.metric_date <= referenceDate
  ).length;

  const checkIn: RecoveryCheckInViewData = {
    todayEntry: todayCheckInRow,
    recentHistory,
    checkInsInWindowCount,
    safetyOverrideActive: evaluation.safetyOverride.active,
  };

  return {
    referenceDate,
    windowDays,
    evaluation,
    hero,
    trend,
    factors,
    hrv,
    sleep,
    restingHr,
    trainingLoad,
    checkIn,
  };
}

// --- Phase 3.4 (Schritt 3): Live-Recovery-Kreis fuer das Haupt-Dashboard ---

export type DashboardRecoveryRingState =
  | 'loading'
  | 'error'
  | 'demo'
  | 'insufficient'
  | 'ready';

export interface DashboardRecoveryRingData {
  state: DashboardRecoveryRingState;
  score: number | null;
  progress: number | null;
  ringColor: string;
  valueText: string;
  unitText?: string;
  innerSubText?: string;
  innerSubColor?: string;
  statusText: string;
  statusColor: string;
  confidence: RecoveryConfidenceLevel | null;
  confidenceText: string | null;
  confidenceColor: string;
  isProvisional: boolean;
  isPlaceholder: boolean;
  isMuted: boolean;
  safetyOverrideActive: boolean;
  recommendedIntensity: SafeTrainingIntensity | null;
  accessibilityLabel: string;
}

export interface BuildDashboardRecoveryRingOptions {
  isLoading?: boolean;
  errorMessage?: string | null;
  isDemoMode?: boolean;
}

function getZoneStatusShortDe(zone: RecoveryZone): string {
  switch (zone) {
    case 'green':
      return 'Optimal';
    case 'yellow':
      return 'Moderat';
    case 'red':
      return 'Niedrig';
    default:
      return 'Datenbasis unzureichend';
  }
}

function getConfidenceColor(confidence: RecoveryConfidenceLevel): string {
  switch (confidence) {
    case 'high':
      return FitnessColors.recoveryGreen;
    case 'medium':
      return FitnessColors.trainingBlue;
    case 'limited':
      return FitnessColors.recoveryYellow;
    default:
      return FitnessColors.textMuted;
  }
}

/**
 * Leitet die kompakte Darstellung des Recovery-Kreises auf dem Haupt-Dashboard
 * direkt und ohne eigene Berechnungslogik aus RecoveryHeroViewData ab.
 */
export function buildDashboardRecoveryRingData(
  hero: RecoveryHeroViewData | null,
  options?: BuildDashboardRecoveryRingOptions
): DashboardRecoveryRingData {
  const isLoading = Boolean(options?.isLoading);
  const errorMessage = options?.errorMessage ?? null;
  const isDemoMode = Boolean(options?.isDemoMode);

  if (isDemoMode) {
    return {
      state: 'demo',
      score: null,
      progress: null,
      ringColor: FitnessColors.surfaceSubtle,
      valueText: '—',
      innerSubText: 'ANMELDEN',
      innerSubColor: FitnessColors.textMuted,
      statusText: 'Anmeldung nötig',
      statusColor: FitnessColors.textMuted,
      confidence: null,
      confidenceText: 'Keine Demo-Scores',
      confidenceColor: FitnessColors.textMuted,
      isProvisional: false,
      isPlaceholder: true,
      isMuted: true,
      safetyOverrideActive: false,
      recommendedIntensity: null,
      accessibilityLabel: 'Recovery: Anmeldung nötig. Tippen, um den Recovery-Bereich zu öffnen.',
    };
  }

  if (isLoading && !hero) {
    return {
      state: 'loading',
      score: null,
      progress: null,
      ringColor: FitnessColors.surfaceSubtle,
      valueText: '…',
      innerSubText: 'LÄDT…',
      innerSubColor: FitnessColors.textMuted,
      statusText: 'Wird geladen…',
      statusColor: FitnessColors.textMuted,
      confidence: null,
      confidenceText: null,
      confidenceColor: FitnessColors.textMuted,
      isProvisional: false,
      isPlaceholder: true,
      isMuted: true,
      safetyOverrideActive: false,
      recommendedIntensity: null,
      accessibilityLabel: 'Recovery wird geladen.',
    };
  }

  if (errorMessage && (!hero || hero.score === null)) {
    return {
      state: 'error',
      score: null,
      progress: null,
      ringColor: FitnessColors.recoveryRed,
      valueText: '!',
      innerSubText: 'FEHLER',
      innerSubColor: FitnessColors.recoveryRed,
      statusText: 'Ladefehler',
      statusColor: FitnessColors.recoveryRed,
      confidence: null,
      confidenceText: 'Tippen für Details',
      confidenceColor: FitnessColors.textMuted,
      isProvisional: false,
      isPlaceholder: true,
      isMuted: true,
      safetyOverrideActive: false,
      recommendedIntensity: null,
      accessibilityLabel: 'Recovery konnte nicht geladen werden. Tippen für Details.',
    };
  }

  if (!hero || hero.score === null || hero.confidence === 'insufficient') {
    const overrideActive = Boolean(hero?.safetyOverride.active);
    const isRest =
      overrideActive && hero?.safetyOverride.maxRecommendedIntensity === 'rest';
    const overrideColor = isRest
      ? FitnessColors.recoveryRed
      : FitnessColors.recoveryYellow;

    return {
      state: 'insufficient',
      score: null,
      progress: null,
      ringColor: FitnessColors.surfaceSubtle,
      valueText: '—',
      innerSubText: overrideActive ? (isRest ? 'PAUSE' : 'NIEDRIG') : 'UNZUREICHEND',
      innerSubColor: overrideActive ? overrideColor : FitnessColors.textMuted,
      statusText: overrideActive
        ? isRest
          ? 'Ruhetag empfohlen'
          : 'Belastung reduziert'
        : 'Datenbasis unzureichend',
      statusColor: overrideActive ? overrideColor : FitnessColors.textMuted,
      confidence: 'insufficient',
      confidenceText: overrideActive ? 'Datenbasis unzureichend' : null,
      confidenceColor: FitnessColors.textMuted,
      isProvisional: false,
      isPlaceholder: true,
      isMuted: true,
      safetyOverrideActive: overrideActive,
      recommendedIntensity: hero?.recommendedIntensity ?? 'unknown',
      accessibilityLabel: overrideActive
        ? `Recovery: Datenbasis unzureichend, Sicherheitshinweis aktiv (${
            isRest ? 'Ruhetag empfohlen' : 'Belastung reduziert'
          }). Tippen für Details.`
        : 'Recovery: Datenbasis unzureichend. Tippen, um den Recovery-Bereich zu öffnen.',
    };
  }

  const roundedScore = Math.round(hero.score);
  const overrideActive = hero.safetyOverride.active;
  const isRest = overrideActive && hero.safetyOverride.maxRecommendedIntensity === 'rest';
  const overrideColor = isRest ? FitnessColors.recoveryRed : FitnessColors.recoveryYellow;
  const confColor = getConfidenceColor(hero.confidence);

  const innerSubText = overrideActive
    ? isRest
      ? 'PAUSE'
      : 'NIEDRIG'
    : hero.isProvisional
      ? 'VORLÄUFIG'
      : hero.zoneLabel;

  const innerSubColor = overrideActive
    ? overrideColor
    : hero.confidence === 'limited'
      ? FitnessColors.recoveryYellow
      : hero.isProvisional
        ? FitnessColors.trainingBlue
        : hero.ringColor;

  const statusText = overrideActive
    ? isRest
      ? 'Ruhetag'
      : 'Reduziert'
    : getZoneStatusShortDe(hero.zone);

  const statusColor = overrideActive ? overrideColor : hero.ringColor;

  const confidenceText =
    hero.confidence === 'limited'
      ? 'Vorläufig · Eingeschr.'
      : hero.confidence === 'medium'
        ? hero.isProvisional
          ? 'Vorläufig · Mittel'
          : 'Mittel'
        : 'Hoch';

  return {
    state: 'ready',
    score: hero.score,
    progress: Math.max(0, Math.min(1, hero.score / 100)),
    ringColor: hero.ringColor,
    valueText: String(roundedScore),
    unitText: '%',
    innerSubText,
    innerSubColor,
    statusText,
    statusColor,
    confidence: hero.confidence,
    confidenceText,
    confidenceColor: confColor,
    isProvisional: hero.isProvisional,
    isPlaceholder: false,
    isMuted: false,
    safetyOverrideActive: overrideActive,
    recommendedIntensity: hero.recommendedIntensity,
    accessibilityLabel: `Recovery ${roundedScore} Prozent, ${statusText}${
      hero.isProvisional ? ', Vorläufig' : ''
    }, Aussagekraft ${hero.confidenceLabel}. Tippen, um den Recovery-Bereich zu öffnen.`,
  };
}
