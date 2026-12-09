/**
 * Serverseitiger, Deno-kompatibler Port der reinen HRV-Analytik (Phase 4.2.1).
 * Fachlich 100 % identisch zu src/services/hrv-analytics.ts (abgesichert per Paritaetstest).
 */

export const HRV_MIN_MS = 1;
export const HRV_MAX_MS = 300;
export const HRV_BASELINE_WINDOW_DAYS = 30;
export const HRV_BASELINE_MIN_DAYS = 14;
export const HRV_DEFAULT_SOURCE = 'Zepp/Amazfit';

export interface HrvDailyEntryRow {
  id: string;
  user_id: string;
  metric_date: string; // YYYY-MM-DD
  rmssd_ms: number;
  source: string;
  entry_mode: 'manual_daily';
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HrvMeasurementRow {
  id: string;
  user_id: string;
  metric_date: string; // YYYY-MM-DD
  measured_time: string; // HH:MM oder HH:MM:SS
  rmssd_ms: number;
  source: string;
  entry_mode: 'manual_measurement';
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HrvDataset {
  dailyEntries: HrvDailyEntryRow[];
  measurements: HrvMeasurementRow[];
}

export type HrvRepresentativeKind =
  | 'daily_entry'
  | 'daily_entry_with_measurements'
  | 'measurements_median';

export interface ResolvedDailyHrv {
  metricDate: string;
  representativeMs: number;
  representativeKind: HrvRepresentativeKind;
  source: string;
  dailyEntry: HrvDailyEntryRow | null;
  measurements: HrvMeasurementRow[];
  measurementsMedianMs: number | null;
}

export type HrvBaselineStatus = 'building' | 'ready';
export type HrvBaselineDirection = 'above' | 'within' | 'below' | 'unknown';

export interface PersonalHrvBaseline {
  status: HrvBaselineStatus;
  baselineMs: number | null;
  daysCollected: number;
  daysRequired: number;
  windowDays: number;
  referenceDate: string;
  statusLabel: string;
  deltaMs: number | null;
  deltaPct: number | null;
  direction: HrvBaselineDirection;
}

export function normalizeTimeHHMM(raw: string): string {
  const trimmed = raw.trim();
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!match) return trimmed;
  const hh = String(Number(match[1])).padStart(2, '0');
  const mm = match[2];
  return `${hh}:${mm}`;
}

export function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function isValidPositiveHrv(value: number | null | undefined): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= HRV_MIN_MS &&
    value <= HRV_MAX_MS
  );
}

export function calculateMedian(values: number[]): number | null {
  const valid = values
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);

  if (valid.length === 0) return null;

  const mid = Math.floor(valid.length / 2);
  const rawMedian =
    valid.length % 2 === 1
      ? valid[mid]
      : (valid[mid - 1] + valid[mid]) / 2;

  return Math.round(rawMedian * 10) / 10;
}

export function resolveDailyHrvRecords(dataset: HrvDataset): ResolvedDailyHrv[] {
  const dailyByDate = new Map<string, HrvDailyEntryRow>();
  for (const entry of dataset.dailyEntries) {
    if (!isValidPositiveHrv(Number(entry.rmssd_ms))) continue;
    dailyByDate.set(entry.metric_date, {
      ...entry,
      rmssd_ms: Number(entry.rmssd_ms),
    });
  }

  const measurementsByDate = new Map<string, HrvMeasurementRow[]>();
  for (const m of dataset.measurements) {
    if (!isValidPositiveHrv(Number(m.rmssd_ms))) continue;
    const normalized: HrvMeasurementRow = {
      ...m,
      measured_time: normalizeTimeHHMM(m.measured_time),
      rmssd_ms: Number(m.rmssd_ms),
    };
    const list = measurementsByDate.get(m.metric_date) ?? [];
    list.push(normalized);
    measurementsByDate.set(m.metric_date, list);
  }

  const allDates = new Set<string>([
    ...dailyByDate.keys(),
    ...measurementsByDate.keys(),
  ]);

  const resolved: ResolvedDailyHrv[] = [];

  for (const metricDate of allDates) {
    const dailyEntry = dailyByDate.get(metricDate) ?? null;
    const measurements = (measurementsByDate.get(metricDate) ?? []).sort((a, b) =>
      a.measured_time.localeCompare(b.measured_time)
    );
    const measurementsMedianMs = calculateMedian(measurements.map((m) => m.rmssd_ms));

    if (dailyEntry) {
      resolved.push({
        metricDate,
        representativeMs: dailyEntry.rmssd_ms,
        representativeKind:
          measurements.length > 0 ? 'daily_entry_with_measurements' : 'daily_entry',
        source: dailyEntry.source || HRV_DEFAULT_SOURCE,
        dailyEntry,
        measurements,
        measurementsMedianMs,
      });
    } else if (measurementsMedianMs !== null) {
      const latestMeasurement = measurements[measurements.length - 1];
      resolved.push({
        metricDate,
        representativeMs: measurementsMedianMs,
        representativeKind: 'measurements_median',
        source: latestMeasurement?.source || HRV_DEFAULT_SOURCE,
        dailyEntry: null,
        measurements,
        measurementsMedianMs,
      });
    }
  }

  return resolved.sort((a, b) => b.metricDate.localeCompare(a.metricDate));
}

export function calculatePersonalHrvBaseline(
  resolvedDaysDescending: ResolvedDailyHrv[],
  referenceDate: string,
  currentValueMs?: number | null
): PersonalHrvBaseline {
  const windowStart = shiftIsoDate(referenceDate, -HRV_BASELINE_WINDOW_DAYS);

  const baselineWindowDays = resolvedDaysDescending.filter(
    (day) =>
      day.metricDate >= windowStart &&
      day.metricDate < referenceDate &&
      isValidPositiveHrv(day.representativeMs)
  );

  const daysCollected = baselineWindowDays.length;
  const isReady = daysCollected >= HRV_BASELINE_MIN_DAYS;
  const baselineMs = isReady
    ? calculateMedian(baselineWindowDays.map((d) => d.representativeMs))
    : null;

  const comparisonValue =
    currentValueMs !== undefined
      ? currentValueMs
      : resolvedDaysDescending.find((d) => d.metricDate === referenceDate)?.representativeMs ??
        resolvedDaysDescending[0]?.representativeMs ??
        null;

  let deltaMs: number | null = null;
  let deltaPct: number | null = null;
  let direction: HrvBaselineDirection = 'unknown';

  if (baselineMs !== null && isValidPositiveHrv(comparisonValue)) {
    deltaMs = Math.round((comparisonValue - baselineMs) * 10) / 10;
    deltaPct = Math.round(((comparisonValue - baselineMs) / baselineMs) * 100);
    if (deltaPct >= 5) {
      direction = 'above';
    } else if (deltaPct <= -5) {
      direction = 'below';
    } else {
      direction = 'within';
    }
  }

  return {
    status: isReady ? 'ready' : 'building',
    baselineMs,
    daysCollected,
    daysRequired: HRV_BASELINE_MIN_DAYS,
    windowDays: HRV_BASELINE_WINDOW_DAYS,
    referenceDate,
    statusLabel: isReady
      ? 'Persönliche Baseline aktiv'
      : `Baseline wird aufgebaut (${daysCollected}/${HRV_BASELINE_MIN_DAYS} Tage)`,
    deltaMs,
    deltaPct,
    direction,
  };
}
