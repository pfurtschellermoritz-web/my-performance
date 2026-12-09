/**
 * My Performance 2.0 – Phase 4 / AP 4.2: Health Center Analytics
 *
 * Reine, deterministische, React-unabhaengige Analytics-Schicht fuer:
 * - A. Schlaf-Analytics (`buildHealthSleepViewData`)
 * - B. Datenqualitaets-Analytics (`buildHealthDataQualityViewData`)
 *
 * Grundsaetze:
 * - Nutzt ausschliesslich vorhandene Daten (daily_health_metrics + manueller HRV-Datensatz).
 * - Strava-only-Zeilen werden strikt ueber `filterAmazfitHealthRows()` ausgeschlossen.
 * - HRV wird ausschliesslich aus `hrvDataset` (`resolveDailyHrvRecords`) bezogen,
 *   niemals aus `daily_health_metrics.hrv_rmssd_ms`.
 * - Fehlende Tage/Werte bleiben strikt `null`, niemals `0` oder interpoliert.
 * - Doppelte Tageszeilen fuer dasselbe `metric_date` werden deterministisch dedupliziert.
 */

import type { SvgBarPoint, SvgSparklinePoint } from '@/components/charts/svg-charts';
import type { HealthTimeWindow } from '@/data/health-viewmodel';
import {
  filterAmazfitHealthRows,
  isAmazfitHealthRow,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import {
  resolveDailyHrvRecords,
  shiftIsoDate,
  type HrvDataset,
} from '@/services/hrv-analytics';

const VIENNA_TZ = 'Europe/Vienna';
const WINDOWS: readonly HealthTimeWindow[] = [7, 30, 90] as const;

// --- Typen: Schlaf-Analytics ---

export interface SleepStageMetric {
  minutes: number | null;
  pct: number | null;
  minutesDisplay: string;
  pctDisplay: string;
}

export interface HealthSleepLatestNight {
  hasData: boolean;
  dateIso: string | null;
  dateLabel: string;
  timestampLabel: string;
  totalMinutes: number | null;
  totalDisplay: string;
  sleepScore: number | null;
  sleepScoreDisplay: string;
  sleepQualityLabel: string;
  hasAnyStages: boolean;
  stageSumMinutes: number | null;
  stageSumDisplay: string;
  stages: {
    deep: SleepStageMetric;
    rem: SleepStageMetric;
    light: SleepStageMetric;
    wake: SleepStageMetric;
  };
  hasUnclassified: boolean;
  unclassified: SleepStageMetric;
  napMinutes: number | null;
  napDisplay: string;
  bedtimeMinute: number | null;
  bedtimeDisplay: string | null;
  wakeTimeMinute: number | null;
  wakeTimeDisplay: string | null;
}

export interface WindowSleepCoverage {
  windowDays: HealthTimeWindow;
  validNights: number;
  expectedNights: number;
  missingNights: number;
  coveragePct: number;
}

export interface HealthSleepHistory {
  windowDays: HealthTimeWindow;
  expectedNights: number;
  validNightsCount: number;
  missingNightsCount: number;
  coveragePct: number;
  missingDateIsos: string[];
  avgDurationMinutes: number | null;
  avgDurationDisplay: string;
  avgSleepScore: number | null;
  avgSleepScoreDisplay: string;
  avgDeepPct: number | null;
  avgDeepPctDisplay: string;
  avgRemPct: number | null;
  avgRemPctDisplay: string;
  durationPoints: SvgSparklinePoint[];
  durationBars7d: SvgBarPoint[];
  scorePoints: SvgSparklinePoint[];
  axisStartLabel: string;
  axisMidLabel: string;
  axisEndLabel: string;
}

export interface HealthSleepViewData {
  windowDays: HealthTimeWindow;
  hasAnyData: boolean;
  latestNight: HealthSleepLatestNight;
  history: HealthSleepHistory;
  coverageByWindow: Record<HealthTimeWindow, WindowSleepCoverage>;
}

export interface BuildHealthSleepInput {
  referenceDate: string; // YYYY-MM-DD (Europe/Vienna)
  windowDays: HealthTimeWindow;
  healthRows: readonly DailyHealthMetricRow[];
}

// --- Typen: Datenqualitaets-Analytics ---

export type HealthSyncFreshnessStatus = 'aktuell' | 'verzoegert' | 'veraltet' | 'unbekannt';

export type DataQualityMetricKey =
  | 'activity'
  | 'sleep'
  | 'resting_hr'
  | 'stress'
  | 'spo2'
  | 'hrv';

export interface DataQualityMetricCoverage {
  key: DataQualityMetricKey;
  label: string;
  sourceLabel: 'Amazfit' | 'Manuell';
  validDays: number;
  expectedDays: number;
  missingDays: number;
  coveragePct: number;
  missingDateIsos: string[];
}

export interface MissingFieldReport {
  fieldKey: string;
  label: string;
  presentDays: number;
  totalAmazfitDays: number;
  missingDays: number;
}

export interface HealthDataQualityViewData {
  windowDays: HealthTimeWindow;
  syncStatus: {
    hasValidTimestamp: boolean;
    lastAmazfitRecordedAt: string | null;
    lastAmazfitRecordedLabel: string;
    lastAmazfitDateIso: string | null;
    ageMinutes: number | null;
    ageLabel: string;
    status: HealthSyncFreshnessStatus;
    statusLabel: string;
    totalSnapshots: number;
  };
  sources: {
    amazfit: {
      name: string;
      active: boolean;
      totalDays: number;
      latestDateIso: string | null;
    };
    manualHrv: {
      name: string;
      active: boolean;
      totalDays: number;
      latestDateIso: string | null;
    };
    strava: {
      name: string;
      active: boolean;
      stravaOnlyRowsExcluded: number;
      activitiesCount: number;
    };
  };
  coverage: {
    windowDays: HealthTimeWindow;
    metrics: DataQualityMetricCoverage[];
    byWindow: Record<HealthTimeWindow, DataQualityMetricCoverage[]>;
  };
  diagnostics: {
    totalRawRows: number;
    amazfitRowsDeduplicated: number;
    duplicateAmazfitRowsCollapsed: number;
    stravaOnlyRowsExcluded: number;
    missingFieldsSummary: MissingFieldReport[];
  };
}

export interface BuildHealthDataQualityInput {
  referenceDate: string; // YYYY-MM-DD (Europe/Vienna)
  windowDays: HealthTimeWindow;
  healthRows: readonly DailyHealthMetricRow[];
  hrvDataset: HrvDataset;
  stravaActivities?: readonly { id: string; activity_date: string }[];
  /** Optionaler Referenz-Zeitstempel (ISO) fuer deterministische Tests. */
  nowIso?: string;
}

// --- Reine Datums-, Zeit- und Formatierungshelfer ---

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

function formatClockFromIsoVienna(isoTimestamp: string | null | undefined): string | null {
  if (!isoTimestamp || typeof isoTimestamp !== 'string') return null;
  const parsedMs = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsedMs)) return null;
  const d = new Date(parsedMs);
  try {
    const parts = new Intl.DateTimeFormat('de-AT', {
      timeZone: VIENNA_TZ,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const hh = parts.find((p) => p.type === 'hour')?.value;
    const mm = parts.find((p) => p.type === 'minute')?.value;
    if (hh && mm) return `${hh}:${mm} Uhr`;
  } catch {
    // Fallback
  }
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} Uhr`;
}

function formatFullDateTimeVienna(isoTimestamp: string | null | undefined): string | null {
  if (!isoTimestamp || typeof isoTimestamp !== 'string') return null;
  const parsedMs = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsedMs)) return null;
  const d = new Date(parsedMs);
  try {
    const parts = new Intl.DateTimeFormat('de-AT', {
      timeZone: VIENNA_TZ,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const dd = parts.find((p) => p.type === 'day')?.value;
    const mo = parts.find((p) => p.type === 'month')?.value;
    const yyyy = parts.find((p) => p.type === 'year')?.value;
    const hh = parts.find((p) => p.type === 'hour')?.value;
    const mm = parts.find((p) => p.type === 'minute')?.value;
    if (dd && mo && yyyy && hh && mm) {
      return `${dd}.${mo}.${yyyy} · ${hh}:${mm} Uhr`;
    }
  } catch {
    // Fallback
  }
  return isoTimestamp;
}

export function formatSleepDurationMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes <= 0) {
    return '—';
  }
  const rounded = Math.round(minutes);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h === 0) return `${m} Min.`;
  return `${h} Std. ${String(m).padStart(2, '0')} Min.`;
}

function formatStageMinutes(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return '—';
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} Min.`;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function formatMinuteOfDay(minuteOfDay: number): string {
  const rounded = Math.round(minuteOfDay);
  const h = Math.floor(rounded / 60) % 24;
  const m = rounded % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} Uhr`;
}

/**
 * Validiert Einschlaf- und Aufwachminuten (0..1439).
 * WICHTIG: `sleep_end_minute = 0` wird ausdruecklich als ungueltig (`null`) gewertet,
 * da fehlende Zepp-OS-Aufwachzeiten teils als 0 uebertragen werden.
 */
export function parseValidSleepClockMinute(
  rawMinute: number | null | undefined,
  kind: 'start' | 'end'
): number | null {
  if (rawMinute === null || rawMinute === undefined || !Number.isFinite(rawMinute)) {
    return null;
  }
  const rounded = Math.round(rawMinute);
  if (rounded < 0 || rounded >= 1440) {
    return null;
  }
  if (kind === 'end' && rounded === 0) {
    return null;
  }
  return rounded;
}

function getSleepQualityLabel(score: number | null): string {
  if (score === null || !Number.isFinite(score)) return 'Keine Daten';
  if (score >= 85) return 'Sehr gut';
  if (score >= 70) return 'Gut';
  if (score >= 55) return 'Moderat';
  return 'Niedrig';
}

function buildChronologicalDates(referenceDate: string, windowDays: HealthTimeWindow): string[] {
  const dates: string[] = [];
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    dates.push(shiftIsoDate(referenceDate, -offset));
  }
  return dates;
}

function isPositiveFinite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNonNegativeFinite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function averageOf(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/**
 * Dedupliziert Amazfit-Zeilen deterministisch pro `metric_date`,
 * sodass doppelte Tagesdatensaetze niemals mehrfach gezaehlt werden.
 */
function deduplicateAmazfitRowsByDate(rawRows: readonly DailyHealthMetricRow[]): {
  dedupedDescending: DailyHealthMetricRow[];
  byDate: Map<string, DailyHealthMetricRow>;
  duplicatesCollapsed: number;
  stravaOnlyExcluded: number;
} {
  let stravaOnlyExcluded = 0;
  for (const row of rawRows) {
    if (!isAmazfitHealthRow(row)) {
      stravaOnlyExcluded += 1;
    }
  }

  const amazfitRows = filterAmazfitHealthRows([...rawRows]);
  const byDate = new Map<string, DailyHealthMetricRow>();
  let duplicatesCollapsed = 0;

  for (const row of amazfitRows) {
    const key = row.metric_date?.trim();
    if (!key) continue;
    const existing = byDate.get(key);
    if (!existing) {
      byDate.set(key, row);
      continue;
    }
    duplicatesCollapsed += 1;
    const existingTs = Date.parse(existing.last_recorded_at || existing.updated_at || '') || 0;
    const candidateTs = Date.parse(row.last_recorded_at || row.updated_at || '') || 0;
    if (
      candidateTs > existingTs ||
      (candidateTs === existingTs && (row.snapshot_count ?? 0) > (existing.snapshot_count ?? 0))
    ) {
      byDate.set(key, row);
    }
  }

  const dedupedDescending = Array.from(byDate.values()).sort((a, b) =>
    b.metric_date.localeCompare(a.metric_date)
  );

  return {
    dedupedDescending,
    byDate,
    duplicatesCollapsed,
    stravaOnlyExcluded,
  };
}

function hasValidSleepRow(row: DailyHealthMetricRow | undefined): boolean {
  if (!row) return false;
  return isPositiveFinite(row.sleep_total_minutes) || isPositiveFinite(row.sleep_score);
}

function computeRowStageDistribution(row: DailyHealthMetricRow) {
  const deepMin = isNonNegativeFinite(row.sleep_deep_minutes) ? Math.round(row.sleep_deep_minutes) : null;
  const remMin = isNonNegativeFinite(row.sleep_rem_minutes) ? Math.round(row.sleep_rem_minutes) : null;
  const lightMin = isNonNegativeFinite(row.sleep_light_minutes) ? Math.round(row.sleep_light_minutes) : null;
  const wakeMin = isNonNegativeFinite(row.sleep_wake_minutes) ? Math.round(row.sleep_wake_minutes) : null;

  const presentParts = [deepMin, remMin, lightMin, wakeMin].filter(
    (v): v is number => v !== null
  );
  const stageSum = presentParts.reduce((s, v) => s + v, 0);
  const hasAnyStages = presentParts.length > 0 && stageSum > 0;

  const validTotal = isPositiveFinite(row.sleep_total_minutes)
    ? Math.round(row.sleep_total_minutes)
    : null;
  const denominator = hasAnyStages ? Math.max(validTotal ?? 0, stageSum) : 0;

  const unclassifiedMinutes =
    hasAnyStages && validTotal !== null ? Math.max(0, validTotal - stageSum) : null;
  const hasUnclassified = unclassifiedMinutes !== null && unclassifiedMinutes > 0;

  // Prozentwerte ueber groesste-Rest-Methode (Hamilton) auf Basis `denominator`,
  // sodass vorhandene Kategorien exakt 100 % ergeben ohne 0-Minuten-Phasen zu verfaelschen.
  const pctByKey = new Map<string, number>();
  if (hasAnyStages && denominator > 0) {
    const entries: { key: string; minutes: number }[] = [];
    if (deepMin !== null) entries.push({ key: 'deep', minutes: deepMin });
    if (remMin !== null) entries.push({ key: 'rem', minutes: remMin });
    if (lightMin !== null) entries.push({ key: 'light', minutes: lightMin });
    if (wakeMin !== null) entries.push({ key: 'wake', minutes: wakeMin });
    if (hasUnclassified && unclassifiedMinutes !== null) {
      entries.push({ key: 'unclassified', minutes: unclassifiedMinutes });
    }

    const totalAccounted = entries.reduce((sum, e) => sum + e.minutes, 0);
    if (totalAccounted === denominator) {
      const exact = entries.map((e) => {
        const raw = (e.minutes / denominator) * 100;
        const floored = Math.floor(raw);
        return { key: e.key, minutes: e.minutes, floored, remainder: raw - floored };
      });
      let remaining = 100 - exact.reduce((sum, e) => sum + e.floored, 0);
      const sortedByRem = [...exact]
        .filter((e) => e.minutes > 0)
        .sort((a, b) => b.remainder - a.remainder);
      const bonus = new Set<string>();
      for (let i = 0; i < remaining && i < sortedByRem.length; i += 1) {
        bonus.add(sortedByRem[i].key);
      }
      for (const e of exact) {
        pctByKey.set(e.key, e.floored + (bonus.has(e.key) ? 1 : 0));
      }
    } else {
      for (const e of entries) {
        pctByKey.set(e.key, Math.round((e.minutes / denominator) * 100));
      }
    }
  }

  const makeStage = (key: string, min: number | null): SleepStageMetric => {
    const pct = min !== null && hasAnyStages ? (pctByKey.get(key) ?? null) : null;
    return {
      minutes: min,
      pct,
      minutesDisplay: formatStageMinutes(min),
      pctDisplay: pct !== null ? `${pct} %` : '—',
    };
  };

  return {
    hasAnyStages,
    stageSumMinutes: hasAnyStages ? stageSum : null,
    stageSumDisplay: hasAnyStages ? formatSleepDurationMinutes(stageSum) : '—',
    deep: makeStage('deep', deepMin),
    rem: makeStage('rem', remMin),
    light: makeStage('light', lightMin),
    wake: makeStage('wake', wakeMin),
    hasUnclassified,
    unclassified: hasUnclassified
      ? makeStage('unclassified', unclassifiedMinutes)
      : {
          minutes: unclassifiedMinutes,
          pct: null,
          minutesDisplay: '—',
          pctDisplay: '—',
        },
  };
}

// --- A. Schlaf-Analytics ---

/**
 * Erstellt die vollstaendige Schlaf-Auswertung fuer das Health Center
 * (letzte Nacht, Schlafphasen, historische 7T/30T/90T-Verlaeufe & Abdeckung).
 */
export function buildHealthSleepViewData(
  input: BuildHealthSleepInput
): HealthSleepViewData {
  const { referenceDate, windowDays } = input;
  const { dedupedDescending, byDate } = deduplicateAmazfitRowsByDate(input.healthRows);

  const latestSleepRow =
    dedupedDescending.find(
      (row) => row.metric_date <= referenceDate && hasValidSleepRow(row)
    ) ?? null;

  const emptyStage: SleepStageMetric = {
    minutes: null,
    pct: null,
    minutesDisplay: '—',
    pctDisplay: '—',
  };

  let latestNight: HealthSleepLatestNight;
  if (!latestSleepRow) {
    latestNight = {
      hasData: false,
      dateIso: null,
      dateLabel: '—',
      timestampLabel: 'Keine Schlafdaten vorhanden',
      totalMinutes: null,
      totalDisplay: '—',
      sleepScore: null,
      sleepScoreDisplay: '—',
      sleepQualityLabel: 'Keine Daten',
      hasAnyStages: false,
      stageSumMinutes: null,
      stageSumDisplay: '—',
      stages: {
        deep: emptyStage,
        rem: emptyStage,
        light: emptyStage,
        wake: emptyStage,
      },
      hasUnclassified: false,
      unclassified: emptyStage,
      napMinutes: null,
      napDisplay: '—',
      bedtimeMinute: null,
      bedtimeDisplay: null,
      wakeTimeMinute: null,
      wakeTimeDisplay: null,
    };
  } else {
    const totalMinutes = isPositiveFinite(latestSleepRow.sleep_total_minutes)
      ? Math.round(latestSleepRow.sleep_total_minutes)
      : null;
    const sleepScore = isPositiveFinite(latestSleepRow.sleep_score)
      ? Math.round(latestSleepRow.sleep_score)
      : null;
    const stageDist = computeRowStageDistribution(latestSleepRow);
    const napMinutes = isPositiveFinite(latestSleepRow.nap_total_minutes)
      ? Math.round(latestSleepRow.nap_total_minutes)
      : null;

    const wakeTimeMinute = parseValidSleepClockMinute(latestSleepRow.sleep_end_minute, 'end');
    const rawBedtimeMinute = parseValidSleepClockMinute(latestSleepRow.sleep_start_minute, 'start');
    // Falls sleep_start_minute = 0 ohne gueltige Aufwachzeit vorliegt, nicht als 00:00 raten
    const bedtimeMinute =
      rawBedtimeMinute === 0 && wakeTimeMinute === null ? null : rawBedtimeMinute;

    const clockLabel = formatClockFromIsoVienna(latestSleepRow.last_recorded_at);
    latestNight = {
      hasData: true,
      dateIso: latestSleepRow.metric_date,
      dateLabel: formatFullGermanDate(latestSleepRow.metric_date),
      timestampLabel: clockLabel
        ? `${formatFullGermanDate(latestSleepRow.metric_date)} · ${clockLabel}`
        : formatFullGermanDate(latestSleepRow.metric_date),
      totalMinutes,
      totalDisplay: formatSleepDurationMinutes(totalMinutes),
      sleepScore,
      sleepScoreDisplay: sleepScore !== null ? String(sleepScore) : '—',
      sleepQualityLabel: getSleepQualityLabel(sleepScore),
      hasAnyStages: stageDist.hasAnyStages,
      stageSumMinutes: stageDist.stageSumMinutes,
      stageSumDisplay: stageDist.stageSumDisplay,
      stages: {
        deep: stageDist.deep,
        rem: stageDist.rem,
        light: stageDist.light,
        wake: stageDist.wake,
      },
      hasUnclassified: stageDist.hasUnclassified,
      unclassified: stageDist.unclassified,
      napMinutes,
      napDisplay: napMinutes !== null ? formatSleepDurationMinutes(napMinutes) : '—',
      bedtimeMinute,
      bedtimeDisplay: bedtimeMinute !== null ? formatMinuteOfDay(bedtimeMinute) : null,
      wakeTimeMinute,
      wakeTimeDisplay: wakeTimeMinute !== null ? formatMinuteOfDay(wakeTimeMinute) : null,
    };
  }

  // Abdeckung fuer alle drei Zeitraeume (7T / 30T / 90T)
  const coverageByWindow = {} as Record<HealthTimeWindow, WindowSleepCoverage>;
  for (const w of WINDOWS) {
    const dates = buildChronologicalDates(referenceDate, w);
    let valid = 0;
    for (const d of dates) {
      const row = byDate.get(d);
      if (row && isPositiveFinite(row.sleep_total_minutes)) {
        valid += 1;
      }
    }
    coverageByWindow[w] = {
      windowDays: w,
      validNights: valid,
      expectedNights: dates.length,
      missingNights: dates.length - valid,
      coveragePct: Math.round((valid / dates.length) * 100),
    };
  }

  // Detailverlauf fuer das aktive Fenster
  const activeDates = buildChronologicalDates(referenceDate, windowDays);
  const durations: number[] = [];
  const scores: number[] = [];
  const deepPcts: number[] = [];
  const remPcts: number[] = [];
  const missingDateIsos: string[] = [];

  const durationPoints: SvgSparklinePoint[] = [];
  const durationBars7d: SvgBarPoint[] = [];
  const scorePoints: SvgSparklinePoint[] = [];

  for (const dateIso of activeDates) {
    const row = byDate.get(dateIso);
    const shortLabel = formatShortGermanDate(dateIso);
    const dur = row && isPositiveFinite(row.sleep_total_minutes)
      ? Math.round(row.sleep_total_minutes)
      : null;
    const score = row && isPositiveFinite(row.sleep_score)
      ? Math.round(row.sleep_score)
      : null;

    if (dur !== null) {
      durations.push(dur);
    } else {
      missingDateIsos.push(dateIso);
    }
    if (score !== null) {
      scores.push(score);
    }

    if (row) {
      const dist = computeRowStageDistribution(row);
      if (dist.deep.pct !== null) deepPcts.push(dist.deep.pct);
      if (dist.rem.pct !== null) remPcts.push(dist.rem.pct);
    }

    durationPoints.push({
      key: `sleep-dur-${dateIso}`,
      label: shortLabel,
      value: dur !== null ? Math.round((dur / 60) * 100) / 100 : null,
    });
    scorePoints.push({
      key: `sleep-score-${dateIso}`,
      label: shortLabel,
      value: score,
    });
  }

  const last7Dates = activeDates.slice(-7);
  for (const dateIso of last7Dates) {
    const row = byDate.get(dateIso);
    const dur = row && isPositiveFinite(row.sleep_total_minutes)
      ? Math.round((row.sleep_total_minutes / 60) * 100) / 100
      : null;
    durationBars7d.push({
      key: `sleep-bar-${dateIso}`,
      label: formatShortGermanDate(dateIso),
      value: dur,
    });
  }

  const avgDurRaw = averageOf(durations);
  const avgDurationMinutes = avgDurRaw !== null ? Math.round(avgDurRaw) : null;
  const avgScoreRaw = averageOf(scores);
  const avgSleepScore = avgScoreRaw !== null ? Math.round(avgScoreRaw) : null;
  const avgDeepRaw = averageOf(deepPcts);
  const avgDeepPct = avgDeepRaw !== null ? Math.round(avgDeepRaw) : null;
  const avgRemRaw = averageOf(remPcts);
  const avgRemPct = avgRemRaw !== null ? Math.round(avgRemRaw) : null;

  const validNightsCount = durations.length;
  const expectedNights = activeDates.length;
  const midIdx = Math.floor(activeDates.length / 2);

  return {
    windowDays,
    hasAnyData: latestNight.hasData || validNightsCount > 0,
    latestNight,
    history: {
      windowDays,
      expectedNights,
      validNightsCount,
      missingNightsCount: expectedNights - validNightsCount,
      coveragePct: expectedNights > 0 ? Math.round((validNightsCount / expectedNights) * 100) : 0,
      missingDateIsos,
      avgDurationMinutes,
      avgDurationDisplay: formatSleepDurationMinutes(avgDurationMinutes),
      avgSleepScore,
      avgSleepScoreDisplay: avgSleepScore !== null ? String(avgSleepScore) : '—',
      avgDeepPct,
      avgDeepPctDisplay: avgDeepPct !== null ? `${avgDeepPct} %` : '—',
      avgRemPct,
      avgRemPctDisplay: avgRemPct !== null ? `${avgRemPct} %` : '—',
      durationPoints,
      durationBars7d,
      scorePoints,
      axisStartLabel: activeDates[0] ? formatShortGermanDate(activeDates[0]) : '',
      axisMidLabel: activeDates[midIdx] ? formatShortGermanDate(activeDates[midIdx]) : '',
      axisEndLabel: activeDates[activeDates.length - 1]
        ? formatShortGermanDate(activeDates[activeDates.length - 1])
        : '',
    },
    coverageByWindow,
  };
}

// --- B. Datenqualitaets-Analytics ---

function formatAgeMinutes(ageMinutes: number | null): string {
  if (ageMinutes === null || !Number.isFinite(ageMinutes) || ageMinutes < 0) {
    return '—';
  }
  if (ageMinutes < 2) return 'gerade eben';
  if (ageMinutes < 60) return `vor ${Math.round(ageMinutes)} Min.`;
  const hours = Math.round(ageMinutes / 60);
  if (hours < 48) return `vor ${hours} Std.`;
  const days = Math.round(ageMinutes / 1440);
  return `vor ${days} Tagen`;
}

function classifyFreshness(ageMinutes: number | null): {
  status: HealthSyncFreshnessStatus;
  label: string;
} {
  if (ageMinutes === null || !Number.isFinite(ageMinutes) || ageMinutes < 0) {
    return { status: 'unbekannt', label: 'Unbekannt' };
  }
  if (ageMinutes <= 18 * 60) {
    return { status: 'aktuell', label: 'Aktuell' };
  }
  if (ageMinutes <= 48 * 60) {
    return { status: 'verzoegert', label: 'Verzögert' };
  }
  return { status: 'veraltet', label: 'Veraltet' };
}

function buildCoverageListForWindow(
  referenceDate: string,
  windowDays: HealthTimeWindow,
  amazfitByDate: ReadonlyMap<string, DailyHealthMetricRow>,
  manualHrvDateSet: ReadonlySet<string>
): DataQualityMetricCoverage[] {
  const dates = buildChronologicalDates(referenceDate, windowDays);
  const expectedDays = dates.length;

  const evalMetric = (
    key: DataQualityMetricKey,
    label: string,
    sourceLabel: 'Amazfit' | 'Manuell',
    predicate: (dateIso: string, row: DailyHealthMetricRow | undefined) => boolean
  ): DataQualityMetricCoverage => {
    let validDays = 0;
    const missingDateIsos: string[] = [];
    for (const d of dates) {
      const row = amazfitByDate.get(d);
      if (predicate(d, row)) {
        validDays += 1;
      } else {
        missingDateIsos.push(d);
      }
    }
    return {
      key,
      label,
      sourceLabel,
      validDays,
      expectedDays,
      missingDays: expectedDays - validDays,
      coveragePct: expectedDays > 0 ? Math.round((validDays / expectedDays) * 100) : 0,
      missingDateIsos,
    };
  };

  return [
    evalMetric(
      'activity',
      'Aktivität',
      'Amazfit',
      (_d, row) => Boolean(row && (isNonNegativeFinite(row.steps) || isNonNegativeFinite(row.calories_kcal)))
    ),
    evalMetric(
      'sleep',
      'Schlaf',
      'Amazfit',
      (_d, row) => Boolean(row && isPositiveFinite(row.sleep_total_minutes))
    ),
    evalMetric(
      'resting_hr',
      'Ruhepuls',
      'Amazfit',
      (_d, row) => Boolean(row && isPositiveFinite(row.resting_hr_bpm))
    ),
    evalMetric(
      'stress',
      'Stress',
      'Amazfit',
      (_d, row) =>
        Boolean(
          row &&
            (isPositiveFinite(row.stress_avg) ||
              isPositiveFinite(row.stress_latest) ||
              isPositiveFinite(row.stress_max))
        )
    ),
    evalMetric(
      'spo2',
      'SpO₂',
      'Amazfit',
      (_d, row) =>
        Boolean(
          row &&
            (isPositiveFinite(row.spo2_avg_pct) ||
              isPositiveFinite(row.spo2_latest_pct) ||
              isPositiveFinite(row.spo2_min_pct))
        )
    ),
    // HRV strikt ausschliesslich aus dem manuellen HRV-Datensatz (niemals daily_health_metrics.hrv_rmssd_ms)
    evalMetric(
      'hrv',
      'HRV (manuell)',
      'Manuell',
      (d) => manualHrvDateSet.has(d)
    ),
  ];
}

/**
 * Erstellt die vollstaendige Datenqualitaets-Auswertung fuer das Health Center:
 * Datenquellen, Sync-Aktualitaet, 7T/30T/90T-Abdeckung je Metrik & fehlende Felder.
 */
export function buildHealthDataQualityViewData(
  input: BuildHealthDataQualityInput
): HealthDataQualityViewData {
  const { referenceDate, windowDays, healthRows, hrvDataset, stravaActivities } = input;
  const {
    dedupedDescending,
    byDate: amazfitByDate,
    duplicatesCollapsed,
    stravaOnlyExcluded,
  } = deduplicateAmazfitRowsByDate(healthRows);

  // Manueller HRV-Datensatz (strikt getrennt von daily_health_metrics)
  const dailyHrvRecords = resolveDailyHrvRecords(hrvDataset);
  const manualHrvDateSet = new Set<string>();
  let latestManualHrvDate: string | null = null;
  for (const rec of dailyHrvRecords) {
    if (isPositiveFinite(rec.representativeMs)) {
      manualHrvDateSet.add(rec.metricDate);
      if (!latestManualHrvDate || rec.metricDate > latestManualHrvDate) {
        latestManualHrvDate = rec.metricDate;
      }
    }
  }

  // Synchronisationsstatus: neuesten gueltigen Amazfit-Zeitstempel bestimmen
  let lastAmazfitRecordedAt: string | null = null;
  let lastAmazfitMs: number | null = null;
  let totalSnapshots = 0;

  for (const row of dedupedDescending) {
    if (typeof row.snapshot_count === 'number' && Number.isFinite(row.snapshot_count)) {
      totalSnapshots += Math.max(0, row.snapshot_count);
    }
    if (row.last_recorded_at) {
      const ms = Date.parse(row.last_recorded_at);
      if (Number.isFinite(ms) && (lastAmazfitMs === null || ms > lastAmazfitMs)) {
        lastAmazfitMs = ms;
        lastAmazfitRecordedAt = row.last_recorded_at;
      }
    }
  }

  const nowMs =
    input.nowIso && Number.isFinite(Date.parse(input.nowIso))
      ? Date.parse(input.nowIso)
      : Date.now();
  const ageMinutes =
    lastAmazfitMs !== null ? Math.max(0, Math.round((nowMs - lastAmazfitMs) / 60_000)) : null;
  const freshness = classifyFreshness(ageMinutes);

  const byWindow = {} as Record<HealthTimeWindow, DataQualityMetricCoverage[]>;
  for (const w of WINDOWS) {
    byWindow[w] = buildCoverageListForWindow(referenceDate, w, amazfitByDate, manualHrvDateSet);
  }

  // Fehlende Felder auf den erfassten Amazfit-Tagen im aktiven Zeitraum transparent auflisten
  const activeDatesSet = new Set(buildChronologicalDates(referenceDate, windowDays));
  const activeAmazfitRows = dedupedDescending.filter((r) => activeDatesSet.has(r.metric_date));
  const totalActiveAmazfit = activeAmazfitRows.length;

  const fieldChecks: {
    fieldKey: string;
    label: string;
    present: (r: DailyHealthMetricRow) => boolean;
  }[] = [
    {
      fieldKey: 'sleep_end_minute',
      label: 'Aufwachzeit (Uhrzeit)',
      present: (r) => parseValidSleepClockMinute(r.sleep_end_minute, 'end') !== null,
    },
    {
      fieldKey: 'sleep_start_minute',
      label: 'Einschlafzeit (Uhrzeit)',
      present: (r) => {
        const start = parseValidSleepClockMinute(r.sleep_start_minute, 'start');
        const end = parseValidSleepClockMinute(r.sleep_end_minute, 'end');
        return start !== null && !(start === 0 && end === null);
      },
    },
    {
      fieldKey: 'nap_total_minutes',
      label: 'Nickerchen',
      present: (r) => isPositiveFinite(r.nap_total_minutes),
    },
    {
      fieldKey: 'sleep_total_minutes',
      label: 'Schlafdauer',
      present: (r) => isPositiveFinite(r.sleep_total_minutes),
    },
    {
      fieldKey: 'resting_hr_bpm',
      label: 'Ruhepuls',
      present: (r) => isPositiveFinite(r.resting_hr_bpm),
    },
    {
      fieldKey: 'stress_avg',
      label: 'Stress-Durchschnitt',
      present: (r) => isPositiveFinite(r.stress_avg),
    },
    {
      fieldKey: 'spo2_avg_pct',
      label: 'SpO₂-Durchschnitt',
      present: (r) => isPositiveFinite(r.spo2_avg_pct),
    },
    {
      fieldKey: 'steps',
      label: 'Schritte',
      present: (r) => isNonNegativeFinite(r.steps),
    },
  ];

  const missingFieldsSummary: MissingFieldReport[] = [];
  if (totalActiveAmazfit > 0) {
    for (const check of fieldChecks) {
      let presentDays = 0;
      for (const row of activeAmazfitRows) {
        if (check.present(row)) presentDays += 1;
      }
      const missingDays = totalActiveAmazfit - presentDays;
      if (missingDays > 0) {
        missingFieldsSummary.push({
          fieldKey: check.fieldKey,
          label: check.label,
          presentDays,
          totalAmazfitDays: totalActiveAmazfit,
          missingDays,
        });
      }
    }
  }

  const latestAmazfitDateIso = dedupedDescending[0]?.metric_date ?? null;
  const activitiesCount = Array.isArray(stravaActivities) ? stravaActivities.length : 0;

  return {
    windowDays,
    syncStatus: {
      hasValidTimestamp: lastAmazfitRecordedAt !== null,
      lastAmazfitRecordedAt,
      lastAmazfitRecordedLabel:
        formatFullDateTimeVienna(lastAmazfitRecordedAt) ?? 'Kein Sync dokumentiert',
      lastAmazfitDateIso: latestAmazfitDateIso,
      ageMinutes,
      ageLabel: formatAgeMinutes(ageMinutes),
      status: freshness.status,
      statusLabel: freshness.label,
      totalSnapshots,
    },
    sources: {
      amazfit: {
        name: 'Amazfit Balance 2 / Zepp OS',
        active: dedupedDescending.length > 0,
        totalDays: dedupedDescending.length,
        latestDateIso: latestAmazfitDateIso,
      },
      manualHrv: {
        name: 'Manuelle HRV (RMSSD)',
        active: manualHrvDateSet.size > 0,
        totalDays: manualHrvDateSet.size,
        latestDateIso: latestManualHrvDate,
      },
      strava: {
        name: 'Strava Aktivitäten',
        active: activitiesCount > 0 || stravaOnlyExcluded > 0,
        stravaOnlyRowsExcluded: stravaOnlyExcluded,
        activitiesCount,
      },
    },
    coverage: {
      windowDays,
      metrics: byWindow[windowDays],
      byWindow,
    },
    diagnostics: {
      totalRawRows: healthRows.length,
      amazfitRowsDeduplicated: dedupedDescending.length,
      duplicateAmazfitRowsCollapsed: duplicatesCollapsed,
      stravaOnlyRowsExcluded: stravaOnlyExcluded,
      missingFieldsSummary,
    },
  };
}
