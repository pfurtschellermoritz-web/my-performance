/**
 * Zentrale, reine Berechnungs- und Validierungslogik fuer das My Performance HRV-Modul (Phase 2).
 *
 * Grundregeln:
 * 1. Tagesrepraesentativwert:
 *    - Manuell eingetragener Tageswert hat immer Vorrang vor Einzelmessungen.
 *    - Existieren nur Einzelmessungen, gilt deren Median als Tagesrepraesentativwert.
 *    - Existieren beide, bleibt der Tageswert massgeblich; Einzelmessungen bleiben separat erhalten.
 * 2. Persoenliche HRV-Baseline:
 *    - Robuster Median ueber die letzten 30 Kalendertage vor dem Bezugstag (aktueller Tag ausgeschlossen!).
 *    - Belastbare Baseline erst ab mindestens 14 gueltigen Messtagen.
 *    - Niemals allgemeine Bevoelkerungs-Grenzwerte als persoenliche Normalwerte ausgeben.
 * 3. Trends (7 / 30 / 90 Tage):
 *    - Fehlende Messtage werden niemals als Nullwerte (0) dargestellt.
 */

export const HRV_MIN_MS = 1;
export const HRV_MAX_MS = 300;
export const HRV_BASELINE_WINDOW_DAYS = 30;
export const HRV_BASELINE_MIN_DAYS = 14;
export const HRV_DEFAULT_SOURCE = 'Zepp/Amazfit';

export type HrvTrendWindowDays = 7 | 30 | 90;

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
  measurements: HrvMeasurementRow[]; // chronologisch sortiert (HH:MM aufsteigend)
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

export interface HrvTrendPoint {
  metricDate: string;
  valueMs: number;
  representativeKind: HrvRepresentativeKind;
  source: string;
  measurementCount: number;
}

export interface HrvTrendSummary {
  windowDays: HrvTrendWindowDays;
  points: HrvTrendPoint[];
  trackedDays: number;
  medianMs: number | null;
  minMs: number | null;
  maxMs: number | null;
}

export interface HrvCoachContext {
  hasData: boolean;
  isManualData: true;
  latestDate: string | null;
  latestRepresentativeMs: number | null;
  latestRepresentativeKind: HrvRepresentativeKind | null;
  latestSource: string | null;
  baselineStatus: HrvBaselineStatus;
  baselineMs: number | null;
  baselineDaysCollected: number;
  baselineDaysRequired: number;
  deltaMs: number | null;
  deltaPct: number | null;
  direction: HrvBaselineDirection;
  trend7dMedianMs: number | null;
  trend30dMedianMs: number | null;
  trend90dMedianMs: number | null;
  coachNote: string;
}

/**
 * Zukunftssichere Schnittstelle fuer die spaetere Recovery-Score-Phase.
 * In Phase 2 wird ausdruecklich noch kein Recovery Score berechnet (score bleibt null).
 */
export interface FutureRecoveryScoreInput {
  score: null;
  hrvMs: number | null;
  hrvBaselineMs: number | null;
  hrvDeltaPct: number | null;
  restingHrBpm: number | null;
  restingHrBaselineBpm: number | null;
  sleepMinutes: number | null;
  sleepScore: number | null;
  trainingLoad: number | null;
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

// --- Datums- und Zeit-Helfer ---

export function normalizeTimeHHMM(raw: string): string {
  const trimmed = raw.trim();
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!match) return trimmed;
  const hh = String(Number(match[1])).padStart(2, '0');
  const mm = match[2];
  return `${hh}:${mm}`;
}

export function validateIsoDate(raw: string): ValidationResult<string> {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return { ok: false, error: 'Bitte ein gültiges Datum im Format JJJJ-MM-TT angeben.' };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return { ok: false, error: 'Das angegebene Datum existiert nicht.' };
  }
  return { ok: true, value: trimmed };
}

export function validateTimeHHMM(raw: string): ValidationResult<string> {
  const trimmed = raw.trim();
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) {
    return { ok: false, error: 'Bitte eine gültige Uhrzeit im Format HH:MM angeben.' };
  }
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return { ok: false, error: 'Uhrzeit muss zwischen 00:00 und 23:59 liegen.' };
  }
  return { ok: true, value: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` };
}

export function validateHrvValue(raw: string | number): ValidationResult<number> {
  const normalized =
    typeof raw === 'number'
      ? raw
      : Number(raw.trim().replace(',', '.'));

  if (
    (typeof raw === 'string' && raw.trim().length === 0) ||
    !Number.isFinite(normalized)
  ) {
    return { ok: false, error: 'Bitte einen gültigen HRV-Wert (RMSSD in ms) eingeben.' };
  }
  if (normalized <= 0) {
    return { ok: false, error: 'Der HRV-Wert muss größer als 0 ms sein.' };
  }
  if (normalized < HRV_MIN_MS || normalized > HRV_MAX_MS) {
    return {
      ok: false,
      error: `Der HRV-Wert muss zwischen ${HRV_MIN_MS} und ${HRV_MAX_MS} ms liegen.`,
    };
  }
  return { ok: true, value: Math.round(normalized * 10) / 10 };
}

export function validateHrvSource(raw: string | undefined | null): ValidationResult<string> {
  const cleaned = (raw ?? '').trim();
  if (cleaned.length === 0) {
    return { ok: true, value: HRV_DEFAULT_SOURCE };
  }
  if (cleaned.length > 80) {
    return { ok: false, error: 'Die Quellenangabe darf maximal 80 Zeichen lang sein.' };
  }
  return { ok: true, value: cleaned };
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

// --- Robuster Median ---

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

// --- Tagesrepraesentativwert ---

/**
 * Loest fuer alle erfassten Kalendertage den maßgeblichen Tagesrepraesentativwert auf.
 * Rueckgabe ist absteigend nach Datum sortiert (neuester Tag zuerst).
 */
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

// --- Persoenliche HRV-Baseline ---

/**
 * Berechnet die persoenliche HRV-Baseline anhand des robusten Medians der
 * letzten 30 Kalendertage VOR referenceDate (referenceDate wird ausgeschlossen!).
 * Belastbare Baseline erst ab mindestens 14 gueltigen Messtagen.
 */
export function calculatePersonalHrvBaseline(
  resolvedDaysDescending: ResolvedDailyHrv[],
  referenceDate: string,
  currentValueMs?: number | null
): PersonalHrvBaseline {
  const windowStart = shiftIsoDate(referenceDate, -HRV_BASELINE_WINDOW_DAYS);

  // Streng vor referenceDate: metricDate >= windowStart && metricDate < referenceDate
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

// --- 7 / 30 / 90-Tage-Verlaeufe ---

/**
 * Erstellt chronologische Verlaufspunkte (aeltester -> neuester Tag) fuer das
 * gewaehlte Fenster (7, 30 oder 90 Tage). Fehlende Messtage werden NICHT als 0 eingefuegt.
 */
export function buildHrvTrendSummary(
  resolvedDaysDescending: ResolvedDailyHrv[],
  windowDays: HrvTrendWindowDays,
  referenceDate: string
): HrvTrendSummary {
  const windowStart = shiftIsoDate(referenceDate, -(windowDays - 1));

  const inWindow = resolvedDaysDescending
    .filter(
      (day) =>
        day.metricDate >= windowStart &&
        day.metricDate <= referenceDate &&
        isValidPositiveHrv(day.representativeMs)
    )
    .sort((a, b) => a.metricDate.localeCompare(b.metricDate));

  const values = inWindow.map((d) => d.representativeMs);

  return {
    windowDays,
    points: inWindow.map((day) => ({
      metricDate: day.metricDate,
      valueMs: day.representativeMs,
      representativeKind: day.representativeKind,
      source: day.source,
      measurementCount: day.measurements.length,
    })),
    trackedDays: inWindow.length,
    medianMs: calculateMedian(values),
    minMs: values.length > 0 ? Math.min(...values) : null,
    maxMs: values.length > 0 ? Math.max(...values) : null,
  };
}

// --- KI-Laufcoach & Recovery-Score Vorbereitung ---

export function buildHrvCoachContext(
  dataset: HrvDataset,
  referenceDate: string
): HrvCoachContext {
  const resolved = resolveDailyHrvRecords(dataset);
  const latest = resolved[0] ?? null;
  const baselineRefDate = latest?.metricDate ?? referenceDate;
  const baseline = calculatePersonalHrvBaseline(
    resolved,
    baselineRefDate,
    latest?.representativeMs ?? null
  );
  const trend7 = buildHrvTrendSummary(resolved, 7, referenceDate);
  const trend30 = buildHrvTrendSummary(resolved, 30, referenceDate);
  const trend90 = buildHrvTrendSummary(resolved, 90, referenceDate);

  if (!latest) {
    return {
      hasData: false,
      isManualData: true,
      latestDate: null,
      latestRepresentativeMs: null,
      latestRepresentativeKind: null,
      latestSource: null,
      baselineStatus: 'building',
      baselineMs: null,
      baselineDaysCollected: 0,
      baselineDaysRequired: HRV_BASELINE_MIN_DAYS,
      deltaMs: null,
      deltaPct: null,
      direction: 'unknown',
      trend7dMedianMs: null,
      trend30dMedianMs: null,
      trend90dMedianMs: null,
      coachNote:
        'Keine manuell erfassten HRV-Daten vorhanden. HRV wird nicht geschätzt.',
    };
  }

  const kindLabel =
    latest.representativeKind === 'measurements_median'
      ? `Median aus ${latest.measurements.length} manuellen Einzelmessungen`
      : 'manueller Tageswert';

  const baselinePart =
    baseline.status === 'ready' && baseline.baselineMs !== null
      ? `Persönliche 30-Tage-Baseline: ${baseline.baselineMs} ms (Abweichung: ${
          baseline.deltaMs !== null && baseline.deltaMs > 0 ? '+' : ''
        }${baseline.deltaMs ?? 0} ms / ${
          baseline.deltaPct !== null && baseline.deltaPct > 0 ? '+' : ''
        }${baseline.deltaPct ?? 0} %).`
      : `Persönliche Baseline wird aufgebaut (${baseline.daysCollected}/${baseline.daysRequired} Messtage).`;

  return {
    hasData: true,
    isManualData: true,
    latestDate: latest.metricDate,
    latestRepresentativeMs: latest.representativeMs,
    latestRepresentativeKind: latest.representativeKind,
    latestSource: latest.source,
    baselineStatus: baseline.status,
    baselineMs: baseline.baselineMs,
    baselineDaysCollected: baseline.daysCollected,
    baselineDaysRequired: baseline.daysRequired,
    deltaMs: baseline.deltaMs,
    deltaPct: baseline.deltaPct,
    direction: baseline.direction,
    trend7dMedianMs: trend7.medianMs,
    trend30dMedianMs: trend30.medianMs,
    trend90dMedianMs: trend90.medianMs,
    coachNote: `Manuell erfasste HRV (${latest.source}, ${kindLabel}) am ${latest.metricDate}: ${latest.representativeMs} ms. ${baselinePart}`,
  };
}

export function buildFutureRecoveryScoreInput(params: {
  hrvMs: number | null;
  hrvBaselineMs: number | null;
  hrvDeltaPct: number | null;
  restingHrBpm: number | null;
  restingHrBaselineBpm: number | null;
  sleepMinutes: number | null;
  sleepScore: number | null;
  trainingLoad: number | null;
}): FutureRecoveryScoreInput {
  return {
    score: null,
    ...params,
  };
}

export function formatHrvMs(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(1).replace('.', ',');
}

export function getRepresentativeKindLabel(kind: HrvRepresentativeKind): string {
  switch (kind) {
    case 'daily_entry':
      return 'Tageswert';
    case 'daily_entry_with_measurements':
      return 'Tageswert (+ Einzelmessungen)';
    case 'measurements_median':
      return 'Median aus Einzelmessungen';
  }
}
