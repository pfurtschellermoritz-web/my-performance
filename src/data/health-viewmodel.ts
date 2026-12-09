/**
 * My Performance 2.0 – AP 1.3: Health ViewModel (Vitalwerte & Aktivitaet)
 *
 * Reine, seiteneffektfreie Datenaufbereitung auf Basis vorhandener Supabase-Daten:
 * - Vitalwerte (Ruhepuls, Ø HF, SpO2, Stress): ausschliesslich echte Amazfit-Zeilen
 *   (filterAmazfitHealthRows -> niemals Strava-only-Zeilen).
 * - HRV (RMSSD): ausschliesslich aus hrv_daily_entries & hrv_measurements
 *   (resolveDailyHrvRecords) – eindeutig als manuell gekennzeichnet.
 * - Aktivitaet (Schritte, Kalorien): ausschliesslich echte Amazfit-Zeilen.
 * - Keine erfundenen oder interpolierten Messwerte: fehlende Tage bleiben strikt null.
 */

import type { SvgBarPoint, SvgSparklinePoint } from '@/components/charts/svg-charts';
import { getMondayOfWeekIso } from '@/data/dashboard-summary-analytics';
import {
  filterAmazfitHealthRows,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import {
  calculateMedian,
  formatHrvMs,
  getRepresentativeKindLabel,
  resolveDailyHrvRecords,
  shiftIsoDate,
  type HrvDataset,
  type HrvTrendWindowDays,
} from '@/services/hrv-analytics';

export type HealthTimeWindow = HrvTrendWindowDays; // 7 | 30 | 90

const WEEKDAYS_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const WEEKDAYS_MON_FIRST = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

function parseIsoUtc(dateIso: string): Date {
  const [y, m, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function formatShortGermanDate(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}.${parts[1]}.`;
}

function formatFullGermanDate(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function formatClockFromIso(isoTimestamp: string | null | undefined): string | null {
  if (!isoTimestamp) return null;
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('de-AT', {
      timeZone: 'Europe/Vienna',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const hh = parts.find((p) => p.type === 'hour')?.value;
    const mm = parts.find((p) => p.type === 'minute')?.value;
    if (hh && mm) return `${hh}:${mm} Uhr`;
  } catch {
    // Fallback auf lokale Zeit
  }
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm} Uhr`;
}

function formatAmazfitTimestamp(dateIso: string, recordedAt?: string | null): string {
  const datePart = formatFullGermanDate(dateIso);
  const timePart = formatClockFromIso(recordedAt);
  return timePart ? `${datePart} · ${timePart}` : datePart;
}

function formatIntDe(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function formatDecimalDe(value: number, decimals = 1): string {
  return value.toFixed(decimals).replace('.', ',');
}

function averageOf(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function buildChronologicalDates(endDate: string, windowDays: HealthTimeWindow): string[] {
  const dates: string[] = [];
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    dates.push(shiftIsoDate(endDate, -offset));
  }
  return dates;
}

function getStressCategoryLabel(stress: number | null): string {
  if (stress === null) return 'Keine Daten';
  if (stress <= 29) return 'Entspannt';
  if (stress <= 59) return 'Normal';
  if (stress <= 79) return 'Moderat';
  return 'Erhöht';
}

// --- Vitalwerte Interfaces ---

export interface HealthVitalMetricSeries {
  key: 'resting_hr' | 'avg_hr' | 'hrv' | 'spo2' | 'stress';
  title: string;
  unit: string;
  hasData: boolean;
  latestValue: number | null;
  latestDisplay: string;
  latestDateIso: string | null;
  latestTimestampLabel: string;
  sourceLabel: string;
  isManual: boolean;
  windowDays: HealthTimeWindow;
  trackedDays: number;
  gapDays: number;
  summaryStatLabel: string; // "Ø" oder "MEDIAN"
  summaryStatDisplay: string;
  minDisplay: string;
  maxDisplay: string;
  points: SvgSparklinePoint[];
  axisStartLabel: string;
  axisMidLabel: string;
  axisEndLabel: string;
  emptyNote: string;
}

export interface HealthAvgHrExtra {
  minBpm: number | null;
  maxBpm: number | null;
  sampleCount: number;
}

export interface HealthHrvExtra {
  representativeKindLabel: string;
  sourceName: string | null;
  measurementCount: number;
  hasDailyOverride: boolean;
}

export interface HealthSpo2Extra {
  minPct: number | null;
  latestPct: number | null;
  sampleCount: number;
}

export interface HealthStressExtra {
  maxStress: number | null;
  latestStress: number | null;
  sampleCount: number;
  categoryLabel: string;
}

export interface HealthVitalsViewData {
  windowDays: HealthTimeWindow;
  amazfitDaysTotal: number;
  restingHr: HealthVitalMetricSeries;
  avgHr: HealthVitalMetricSeries & { extra: HealthAvgHrExtra };
  hrv: HealthVitalMetricSeries & { extra: HealthHrvExtra };
  spo2: HealthVitalMetricSeries & { extra: HealthSpo2Extra };
  stress: HealthVitalMetricSeries & { extra: HealthStressExtra };
}

// --- Aktivitaet Interfaces ---

export interface HealthActivityDayItem {
  dateIso: string;
  weekdayShort: string;
  dateLabel: string;
  isToday: boolean;
  steps: number | null;
  stepsDisplay: string;
  stepsTarget: number | null;
  goalReached: boolean;
  calories: number | null;
  caloriesDisplay: string;
}

export interface HealthActivityViewData {
  windowDays: HealthTimeWindow;
  hasAnyData: boolean;
  today: {
    hasData: boolean;
    dateIso: string | null;
    timestampLabel: string;
    isToday: boolean;
    steps: number | null;
    stepsDisplay: string;
    stepsTarget: number | null;
    stepsGoalPct: number | null;
    calories: number | null;
    caloriesDisplay: string;
    caloriesTarget: number | null;
    caloriesGoalPct: number | null;
  };
  currentWeek: {
    weekRangeLabel: string;
    trackedDays: number;
    stepsTotal: number | null;
    stepsTotalDisplay: string;
    stepsAvgDisplay: string;
    goalHitDays: number;
    goalDaysEvaluated: number;
    caloriesTotal: number | null;
    caloriesTotalDisplay: string;
    caloriesAvgDisplay: string;
    dailyStepsBars: SvgBarPoint[];
    dailyCaloriesBars: SvgBarPoint[];
    days: HealthActivityDayItem[];
  };
  history: {
    windowDays: HealthTimeWindow;
    axisStartLabel: string;
    axisMidLabel: string;
    axisEndLabel: string;
    steps: {
      trackedDays: number;
      gapDays: number;
      avgDisplay: string;
      maxDisplay: string;
      totalDisplay: string;
      points: SvgSparklinePoint[];
      bars7d: SvgBarPoint[];
    };
    calories: {
      trackedDays: number;
      gapDays: number;
      avgDisplay: string;
      maxDisplay: string;
      totalDisplay: string;
      points: SvgSparklinePoint[];
      bars7d: SvgBarPoint[];
    };
  };
}

export interface HealthViewModel {
  referenceDate: string;
  windowDays: HealthTimeWindow;
  vitals: HealthVitalsViewData;
  activity: HealthActivityViewData;
}

export interface BuildHealthViewModelInput {
  referenceDate: string; // YYYY-MM-DD (Europe/Vienna)
  windowDays: HealthTimeWindow;
  healthRows: DailyHealthMetricRow[];
  hrvDataset: HrvDataset;
}

// --- Haupt-Builder ---

export function buildHealthViewModel(input: BuildHealthViewModelInput): HealthViewModel {
  const { referenceDate, windowDays, healthRows, hrvDataset } = input;

  // Strikte Trennung: ausschliesslich echte Amazfit-/Gesundheitszeilen (niemals Strava-only)
  const amazfitRows = filterAmazfitHealthRows(healthRows).filter(
    (r) => r.metric_date <= referenceDate
  );
  const amazfitByDate = new Map<string, DailyHealthMetricRow>();
  for (const row of amazfitRows) {
    amazfitByDate.set(row.metric_date, row);
  }

  const windowDates = buildChronologicalDates(referenceDate, windowDays);
  const axisStartLabel = formatShortGermanDate(windowDates[0]);
  const axisMidLabel = formatShortGermanDate(windowDates[Math.floor(windowDates.length / 2)]);
  const axisEndLabel = formatShortGermanDate(windowDates[windowDates.length - 1]);

  // -------------------------------------------------------------------------
  // 1. VITALWERTE
  // -------------------------------------------------------------------------

  // 1a. Ruhepuls (Amazfit)
  const latestRhrRow =
    amazfitRows.find(
      (r) => r.resting_hr_bpm !== null && r.resting_hr_bpm >= 25 && r.resting_hr_bpm <= 150
    ) ?? null;
  const rhrPoints: SvgSparklinePoint[] = windowDates.map((d) => {
    const row = amazfitByDate.get(d);
    const val =
      row?.resting_hr_bpm != null && row.resting_hr_bpm >= 25 && row.resting_hr_bpm <= 150
        ? row.resting_hr_bpm
        : null;
    return { key: `vrhr-${d}`, label: formatShortGermanDate(d), value: val };
  });
  const validRhr = rhrPoints.map((p) => p.value).filter((v): v is number => v !== null);
  const avgRhr = averageOf(validRhr);

  const restingHr: HealthVitalMetricSeries = {
    key: 'resting_hr',
    title: 'Ruhepuls',
    unit: 'bpm',
    hasData: latestRhrRow !== null,
    latestValue: latestRhrRow?.resting_hr_bpm ?? null,
    latestDisplay: latestRhrRow?.resting_hr_bpm != null ? `${Math.round(latestRhrRow.resting_hr_bpm)}` : '—',
    latestDateIso: latestRhrRow?.metric_date ?? null,
    latestTimestampLabel: latestRhrRow
      ? formatAmazfitTimestamp(latestRhrRow.metric_date, latestRhrRow.last_recorded_at)
      : 'Noch keine Messung vorhanden',
    sourceLabel: 'Amazfit Balance 2',
    isManual: false,
    windowDays,
    trackedDays: validRhr.length,
    gapDays: windowDays - validRhr.length,
    summaryStatLabel: 'Ø',
    summaryStatDisplay: avgRhr !== null ? `${Math.round(avgRhr)} bpm` : '—',
    minDisplay: validRhr.length > 0 ? `${Math.round(Math.min(...validRhr))} bpm` : '—',
    maxDisplay: validRhr.length > 0 ? `${Math.round(Math.max(...validRhr))} bpm` : '—',
    points: rhrPoints,
    axisStartLabel,
    axisMidLabel,
    axisEndLabel,
    emptyNote: 'Im gewählten Zeitraum wurden noch keine Ruhepuls-Daten von der Amazfit Balance 2 synchronisiert.',
  };

  // 1b. Durchschnittliche Herzfrequenz (Amazfit)
  const latestAvgHrRow =
    amazfitRows.find((r) => r.hr_avg_bpm !== null && r.hr_avg_bpm >= 25 && r.hr_avg_bpm <= 230) ??
    null;
  const avgHrPoints: SvgSparklinePoint[] = windowDates.map((d) => {
    const row = amazfitByDate.get(d);
    const val =
      row?.hr_avg_bpm != null && row.hr_avg_bpm >= 25 && row.hr_avg_bpm <= 230
        ? row.hr_avg_bpm
        : null;
    return { key: `vahr-${d}`, label: formatShortGermanDate(d), value: val };
  });
  const validAvgHr = avgHrPoints.map((p) => p.value).filter((v): v is number => v !== null);
  const meanAvgHr = averageOf(validAvgHr);

  const avgHr: HealthVitalMetricSeries & { extra: HealthAvgHrExtra } = {
    key: 'avg_hr',
    title: 'Ø Herzfrequenz',
    unit: 'bpm',
    hasData: latestAvgHrRow !== null,
    latestValue: latestAvgHrRow?.hr_avg_bpm ?? null,
    latestDisplay: latestAvgHrRow?.hr_avg_bpm != null ? `${Math.round(latestAvgHrRow.hr_avg_bpm)}` : '—',
    latestDateIso: latestAvgHrRow?.metric_date ?? null,
    latestTimestampLabel: latestAvgHrRow
      ? formatAmazfitTimestamp(latestAvgHrRow.metric_date, latestAvgHrRow.last_recorded_at)
      : 'Noch keine Messung vorhanden',
    sourceLabel: 'Amazfit Balance 2',
    isManual: false,
    windowDays,
    trackedDays: validAvgHr.length,
    gapDays: windowDays - validAvgHr.length,
    summaryStatLabel: 'Ø',
    summaryStatDisplay: meanAvgHr !== null ? `${Math.round(meanAvgHr)} bpm` : '—',
    minDisplay: validAvgHr.length > 0 ? `${Math.round(Math.min(...validAvgHr))} bpm` : '—',
    maxDisplay: validAvgHr.length > 0 ? `${Math.round(Math.max(...validAvgHr))} bpm` : '—',
    points: avgHrPoints,
    axisStartLabel,
    axisMidLabel,
    axisEndLabel,
    emptyNote: 'Im gewählten Zeitraum liegen noch keine Tages-Herzfrequenzwerte der Amazfit Balance 2 vor.',
    extra: {
      minBpm: latestAvgHrRow?.hr_min_bpm ?? null,
      maxBpm: latestAvgHrRow?.hr_max_bpm ?? null,
      sampleCount: latestAvgHrRow?.hr_sample_count ?? 0,
    },
  };

  // 1c. HRV / RMSSD (ausschliesslich aus hrv_daily_entries & hrv_measurements -> manuell)
  const resolvedHrv = resolveDailyHrvRecords(hrvDataset).filter(
    (d) => d.metricDate <= referenceDate
  );
  const hrvByDate = new Map(resolvedHrv.map((d) => [d.metricDate, d]));
  const latestHrv = resolvedHrv[0] ?? null;

  let hrvTimestampLabel = 'Noch kein manueller HRV-Eintrag vorhanden';
  if (latestHrv) {
    const datePart = formatFullGermanDate(latestHrv.metricDate);
    if (latestHrv.representativeKind === 'measurements_median' && latestHrv.measurements.length > 0) {
      const lastMeas = latestHrv.measurements[latestHrv.measurements.length - 1];
      const hhmm = lastMeas.measured_time?.slice(0, 5);
      hrvTimestampLabel = hhmm ? `${datePart} · zuletzt ${hhmm} Uhr` : datePart;
    } else if (latestHrv.dailyEntry?.updated_at) {
      const clock = formatClockFromIso(latestHrv.dailyEntry.updated_at);
      hrvTimestampLabel = clock ? `${datePart} · erfasst ${clock}` : datePart;
    } else {
      hrvTimestampLabel = datePart;
    }
  }

  const hrvPoints: SvgSparklinePoint[] = windowDates.map((d) => {
    const rec = hrvByDate.get(d);
    return {
      key: `vhrv-${d}`,
      label: formatShortGermanDate(d),
      value: rec ? rec.representativeMs : null,
    };
  });
  const validHrv = hrvPoints.map((p) => p.value).filter((v): v is number => v !== null);
  const medianHrv = calculateMedian(validHrv);

  const hrv: HealthVitalMetricSeries & { extra: HealthHrvExtra } = {
    key: 'hrv',
    title: 'HRV (RMSSD)',
    unit: 'ms',
    hasData: latestHrv !== null,
    latestValue: latestHrv?.representativeMs ?? null,
    latestDisplay: latestHrv ? formatHrvMs(latestHrv.representativeMs) : '—',
    latestDateIso: latestHrv?.metricDate ?? null,
    latestTimestampLabel: hrvTimestampLabel,
    sourceLabel: 'Manuell erfasst',
    isManual: true,
    windowDays,
    trackedDays: validHrv.length,
    gapDays: windowDays - validHrv.length,
    summaryStatLabel: 'MEDIAN',
    summaryStatDisplay: medianHrv !== null ? `${formatHrvMs(medianHrv)} ms` : '—',
    minDisplay: validHrv.length > 0 ? `${formatHrvMs(Math.min(...validHrv))} ms` : '—',
    maxDisplay: validHrv.length > 0 ? `${formatHrvMs(Math.max(...validHrv))} ms` : '—',
    points: hrvPoints,
    axisStartLabel,
    axisMidLabel,
    axisEndLabel,
    emptyNote: 'Noch keine manuellen HRV-Einträge im gewählten Zeitraum. Tippe auf „+ HRV“, um Werte aus Zepp einzutragen.',
    extra: {
      representativeKindLabel: latestHrv
        ? getRepresentativeKindLabel(latestHrv.representativeKind)
        : 'Keine Daten',
      sourceName: latestHrv?.source ?? null,
      measurementCount: latestHrv?.measurements.length ?? 0,
      hasDailyOverride: Boolean(latestHrv?.dailyEntry),
    },
  };

  // 1d. SpO2 (Amazfit)
  const latestSpo2Row =
    amazfitRows.find(
      (r) =>
        (r.spo2_avg_pct !== null && r.spo2_avg_pct >= 50 && r.spo2_avg_pct <= 100) ||
        (r.spo2_latest_pct !== null && r.spo2_latest_pct >= 50 && r.spo2_latest_pct <= 100)
    ) ?? null;
  const latestSpo2Val = latestSpo2Row
    ? latestSpo2Row.spo2_avg_pct ?? latestSpo2Row.spo2_latest_pct
    : null;
  const spo2Points: SvgSparklinePoint[] = windowDates.map((d) => {
    const row = amazfitByDate.get(d);
    const val = row ? row.spo2_avg_pct ?? row.spo2_latest_pct : null;
    return {
      key: `vspo2-${d}`,
      label: formatShortGermanDate(d),
      value: val !== null && val >= 50 && val <= 100 ? Number(val) : null,
    };
  });
  const validSpo2 = spo2Points.map((p) => p.value).filter((v): v is number => v !== null);
  const avgSpo2 = averageOf(validSpo2);

  const spo2: HealthVitalMetricSeries & { extra: HealthSpo2Extra } = {
    key: 'spo2',
    title: 'Blutsauerstoff (SpO₂)',
    unit: '%',
    hasData: latestSpo2Val !== null,
    latestValue: latestSpo2Val !== null ? Number(latestSpo2Val) : null,
    latestDisplay: latestSpo2Val !== null ? formatDecimalDe(Number(latestSpo2Val), 1) : '—',
    latestDateIso: latestSpo2Row?.metric_date ?? null,
    latestTimestampLabel: latestSpo2Row
      ? formatAmazfitTimestamp(latestSpo2Row.metric_date, latestSpo2Row.last_recorded_at)
      : 'Noch keine SpO₂-Messung vorhanden',
    sourceLabel: 'Amazfit Balance 2',
    isManual: false,
    windowDays,
    trackedDays: validSpo2.length,
    gapDays: windowDays - validSpo2.length,
    summaryStatLabel: 'Ø',
    summaryStatDisplay: avgSpo2 !== null ? `${formatDecimalDe(avgSpo2, 1)} %` : '—',
    minDisplay: validSpo2.length > 0 ? `${formatDecimalDe(Math.min(...validSpo2), 1)} %` : '—',
    maxDisplay: validSpo2.length > 0 ? `${formatDecimalDe(Math.max(...validSpo2), 1)} %` : '—',
    points: spo2Points,
    axisStartLabel,
    axisMidLabel,
    axisEndLabel,
    emptyNote: 'Im gewählten Zeitraum wurden keine SpO₂-Messungen von der Amazfit Balance 2 übertragen.',
    extra: {
      minPct: latestSpo2Row?.spo2_min_pct ?? null,
      latestPct: latestSpo2Row?.spo2_latest_pct ?? null,
      sampleCount: latestSpo2Row?.spo2_sample_count ?? 0,
    },
  };

  // 1e. Stress (Amazfit)
  const latestStressRow =
    amazfitRows.find(
      (r) =>
        (r.stress_avg !== null && r.stress_avg >= 1 && r.stress_avg <= 100) ||
        (r.stress_latest !== null && r.stress_latest >= 1 && r.stress_latest <= 100)
    ) ?? null;
  const latestStressVal = latestStressRow
    ? latestStressRow.stress_avg ?? latestStressRow.stress_latest
    : null;
  const stressPoints: SvgSparklinePoint[] = windowDates.map((d) => {
    const row = amazfitByDate.get(d);
    const val = row ? row.stress_avg ?? row.stress_latest : null;
    return {
      key: `vstr-${d}`,
      label: formatShortGermanDate(d),
      value: val !== null && val >= 1 && val <= 100 ? val : null,
    };
  });
  const validStress = stressPoints.map((p) => p.value).filter((v): v is number => v !== null);
  const avgStress = averageOf(validStress);

  const stress: HealthVitalMetricSeries & { extra: HealthStressExtra } = {
    key: 'stress',
    title: 'Stress',
    unit: '/ 100',
    hasData: latestStressVal !== null,
    latestValue: latestStressVal,
    latestDisplay: latestStressVal !== null ? `${Math.round(latestStressVal)}` : '—',
    latestDateIso: latestStressRow?.metric_date ?? null,
    latestTimestampLabel: latestStressRow
      ? formatAmazfitTimestamp(latestStressRow.metric_date, latestStressRow.last_recorded_at)
      : 'Noch keine Stressdaten vorhanden',
    sourceLabel: 'Amazfit Balance 2',
    isManual: false,
    windowDays,
    trackedDays: validStress.length,
    gapDays: windowDays - validStress.length,
    summaryStatLabel: 'Ø',
    summaryStatDisplay: avgStress !== null ? `${Math.round(avgStress)}` : '—',
    minDisplay: validStress.length > 0 ? `${Math.round(Math.min(...validStress))}` : '—',
    maxDisplay: validStress.length > 0 ? `${Math.round(Math.max(...validStress))}` : '—',
    points: stressPoints,
    axisStartLabel,
    axisMidLabel,
    axisEndLabel,
    emptyNote: 'Im gewählten Zeitraum wurden keine Stresswerte von der Amazfit Balance 2 übertragen.',
    extra: {
      maxStress: latestStressRow?.stress_max ?? null,
      latestStress: latestStressRow?.stress_latest ?? null,
      sampleCount: latestStressRow?.stress_sample_count ?? 0,
      categoryLabel: getStressCategoryLabel(latestStressVal),
    },
  };

  // -------------------------------------------------------------------------
  // 2. AKTIVITAET (ausschliesslich Amazfit Schritte & Kalorien)
  // -------------------------------------------------------------------------
  const latestActRow =
    amazfitRows.find((r) => r.steps !== null || r.calories_kcal !== null) ?? null;

  const todaySteps = latestActRow?.steps ?? null;
  const todayStepsTarget =
    latestActRow?.steps_target != null && latestActRow.steps_target > 0
      ? latestActRow.steps_target
      : null;
  const todayCalories = latestActRow?.calories_kcal ?? null;
  const todayCaloriesTarget =
    latestActRow?.calories_target_kcal != null && latestActRow.calories_target_kcal > 0
      ? latestActRow.calories_target_kcal
      : null;

  // Aktuelle Kalenderwoche (Mo - So)
  const weekStartIso = getMondayOfWeekIso(referenceDate);
  const weekEndIso = shiftIsoDate(weekStartIso, 6);
  const weekDays: HealthActivityDayItem[] = [];
  const weekDailyStepsBars: SvgBarPoint[] = [];
  const weekDailyCaloriesBars: SvgBarPoint[] = [];

  const weekStepVals: number[] = [];
  const weekCalVals: number[] = [];
  let goalHitDays = 0;
  let goalDaysEvaluated = 0;

  for (let i = 0; i < 7; i += 1) {
    const dateIso = shiftIsoDate(weekStartIso, i);
    const row = amazfitByDate.get(dateIso) ?? null;
    const steps = row?.steps != null && row.steps >= 0 ? row.steps : null;
    const stepsTarget =
      row?.steps_target != null && row.steps_target > 0 ? row.steps_target : null;
    const calories = row?.calories_kcal != null && row.calories_kcal >= 0 ? row.calories_kcal : null;

    if (steps !== null) weekStepVals.push(steps);
    if (calories !== null) weekCalVals.push(calories);

    const goalReached = Boolean(steps !== null && stepsTarget !== null && steps >= stepsTarget);
    if (steps !== null && stepsTarget !== null) {
      goalDaysEvaluated += 1;
      if (goalReached) goalHitDays += 1;
    }

    const wdLabel = WEEKDAYS_MON_FIRST[i];
    const isToday = dateIso === referenceDate;

    weekDailyStepsBars.push({
      key: `wk-st-${dateIso}`,
      label: wdLabel,
      value: steps !== null && steps > 0 ? steps : null,
      isHighlight: isToday,
    });

    weekDailyCaloriesBars.push({
      key: `wk-cal-${dateIso}`,
      label: wdLabel,
      value: calories !== null && calories > 0 ? calories : null,
      isHighlight: isToday,
    });

    weekDays.push({
      dateIso,
      weekdayShort: wdLabel,
      dateLabel: formatShortGermanDate(dateIso),
      isToday,
      steps,
      stepsDisplay: steps !== null ? formatIntDe(steps) : '—',
      stepsTarget,
      goalReached,
      calories,
      caloriesDisplay: calories !== null ? `${formatIntDe(calories)} kcal` : '—',
    });
  }

  const weekStepsTotal =
    weekStepVals.length > 0 ? weekStepVals.reduce((s, v) => s + v, 0) : null;
  const weekStepsAvg = averageOf(weekStepVals);
  const weekCaloriesTotal =
    weekCalVals.length > 0 ? weekCalVals.reduce((s, v) => s + v, 0) : null;
  const weekCaloriesAvg = averageOf(weekCalVals);
  const weekTrackedDays = weekDays.filter(
    (d) => d.steps !== null || d.calories !== null
  ).length;

  // Historischer Verlauf (7T / 30T / 90T)
  const histStepPoints: SvgSparklinePoint[] = [];
  const histStepBars7d: SvgBarPoint[] = [];
  const histCalPoints: SvgSparklinePoint[] = [];
  const histCalBars7d: SvgBarPoint[] = [];

  for (let i = 0; i < windowDates.length; i += 1) {
    const d = windowDates[i];
    const row = amazfitByDate.get(d);
    const st = row?.steps != null && row.steps >= 0 ? row.steps : null;
    const cal = row?.calories_kcal != null && row.calories_kcal >= 0 ? row.calories_kcal : null;
    const wd = WEEKDAYS_SHORT[parseIsoUtc(d).getUTCDay()] ?? '';
    const isLast = i === windowDates.length - 1;

    histStepPoints.push({ key: `hst-${d}`, label: formatShortGermanDate(d), value: st });
    histCalPoints.push({ key: `hcal-${d}`, label: formatShortGermanDate(d), value: cal });

    if (windowDays === 7) {
      histStepBars7d.push({
        key: `hb-st-${d}`,
        label: isLast ? 'Heute' : wd,
        value: st !== null && st > 0 ? st : null,
        isHighlight: isLast,
      });
      histCalBars7d.push({
        key: `hb-cal-${d}`,
        label: isLast ? 'Heute' : wd,
        value: cal !== null && cal > 0 ? cal : null,
        isHighlight: isLast,
      });
    }
  }

  const validHistSteps = histStepPoints
    .map((p) => p.value)
    .filter((v): v is number => v !== null);
  const validHistCals = histCalPoints
    .map((p) => p.value)
    .filter((v): v is number => v !== null);
  const avgHistSteps = averageOf(validHistSteps);
  const avgHistCals = averageOf(validHistCals);

  const activity: HealthActivityViewData = {
    windowDays,
    hasAnyData: latestActRow !== null,
    today: {
      hasData: latestActRow !== null,
      dateIso: latestActRow?.metric_date ?? null,
      timestampLabel: latestActRow
        ? formatAmazfitTimestamp(latestActRow.metric_date, latestActRow.last_recorded_at)
        : 'Noch keine Aktivitätsdaten vorhanden',
      isToday: latestActRow?.metric_date === referenceDate,
      steps: todaySteps,
      stepsDisplay: todaySteps !== null ? formatIntDe(todaySteps) : '—',
      stepsTarget: todayStepsTarget,
      stepsGoalPct:
        todaySteps !== null && todayStepsTarget !== null
          ? Math.round((todaySteps / todayStepsTarget) * 100)
          : null,
      calories: todayCalories,
      caloriesDisplay: todayCalories !== null ? formatIntDe(todayCalories) : '—',
      caloriesTarget: todayCaloriesTarget,
      caloriesGoalPct:
        todayCalories !== null && todayCaloriesTarget !== null
          ? Math.round((todayCalories / todayCaloriesTarget) * 100)
          : null,
    },
    currentWeek: {
      weekRangeLabel: `${formatShortGermanDate(weekStartIso)} – ${formatShortGermanDate(weekEndIso)}`,
      trackedDays: weekTrackedDays,
      stepsTotal: weekStepsTotal,
      stepsTotalDisplay: weekStepsTotal !== null ? formatIntDe(weekStepsTotal) : '—',
      stepsAvgDisplay: weekStepsAvg !== null ? `${formatIntDe(weekStepsAvg)} / Tag` : '—',
      goalHitDays,
      goalDaysEvaluated,
      caloriesTotal: weekCaloriesTotal,
      caloriesTotalDisplay:
        weekCaloriesTotal !== null ? `${formatIntDe(weekCaloriesTotal)} kcal` : '—',
      caloriesAvgDisplay:
        weekCaloriesAvg !== null ? `${formatIntDe(weekCaloriesAvg)} kcal / Tag` : '—',
      dailyStepsBars: weekDailyStepsBars,
      dailyCaloriesBars: weekDailyCaloriesBars,
      days: weekDays,
    },
    history: {
      windowDays,
      axisStartLabel,
      axisMidLabel,
      axisEndLabel,
      steps: {
        trackedDays: validHistSteps.length,
        gapDays: windowDays - validHistSteps.length,
        avgDisplay: avgHistSteps !== null ? formatIntDe(avgHistSteps) : '—',
        maxDisplay:
          validHistSteps.length > 0 ? formatIntDe(Math.max(...validHistSteps)) : '—',
        totalDisplay:
          validHistSteps.length > 0
            ? formatIntDe(validHistSteps.reduce((s, v) => s + v, 0))
            : '—',
        points: histStepPoints,
        bars7d: histStepBars7d,
      },
      calories: {
        trackedDays: validHistCals.length,
        gapDays: windowDays - validHistCals.length,
        avgDisplay: avgHistCals !== null ? `${formatIntDe(avgHistCals)} kcal` : '—',
        maxDisplay:
          validHistCals.length > 0 ? `${formatIntDe(Math.max(...validHistCals))} kcal` : '—',
        totalDisplay:
          validHistCals.length > 0
            ? `${formatIntDe(validHistCals.reduce((s, v) => s + v, 0))} kcal`
            : '—',
        points: histCalPoints,
        bars7d: histCalBars7d,
      },
    },
  };

  return {
    referenceDate,
    windowDays,
    vitals: {
      windowDays,
      amazfitDaysTotal: amazfitRows.length,
      restingHr,
      avgHr,
      hrv,
      spo2,
      stress,
    },
    activity,
  };
}
