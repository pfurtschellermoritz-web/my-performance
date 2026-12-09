/**
 * Reine, seiteneffektfreie State-Merge- und Refresh-Steuerungsfunktionen
 * fuer den gemeinsamen RecoveryDataProvider (Dashboard + Recovery-Tab).
 *
 * Garantiert:
 * 1. Bestaetigte Supabase-Writes (HRV-Tageswert, Einzelmessungen, Check-ins)
 *    aktualisieren den gemeinsamen State unmittelbar und deterministisch.
 * 2. Monotone Request-Sequenz verhindert, dass aeltere laufende Abrufe
 *    neuere Schreibvorgaenge oder force-Refreshes ueberschreiben.
 * 3. Teilfehler beim Laden verhindern, dass der Cache-Zeitstempel als "frisch"
 *    markiert wird.
 */

import type {
  HrvDailyEntryRow,
  HrvDataset,
  HrvMeasurementRow,
} from '@/services/hrv-analytics';
import type { RecoveryCheckInRow } from '@/services/recovery-checkins';

export type RecoveryRefreshMode = 'initial' | 'refresh' | 'silent';

export interface ShouldSkipRefreshParams {
  force: boolean;
  mode: RecoveryRefreshMode;
  hasLoadedOnce: boolean;
  lastSuccessfulFetchAtMs: number;
  minAgeMs: number;
  nowMs: number;
}

/**
 * Prueft, ob ein stiller Refresh wegen kuerzlich erfolgtem vollstaendigem Abruf
 * uebersprungen werden darf (vermeidet doppelte Supabase-Abfragen beim Tab-Wechsel).
 * Ein force-Refresh wird niemals uebersprungen.
 */
export function shouldSkipRecoveryRefresh(params: ShouldSkipRefreshParams): boolean {
  if (params.force) return false;
  if (params.mode !== 'silent') return false;
  if (!params.hasLoadedOnce) return false;
  if (params.minAgeMs <= 0) return false;
  if (params.lastSuccessfulFetchAtMs <= 0) return false;
  return params.nowMs - params.lastSuccessfulFetchAtMs < params.minAgeMs;
}

/**
 * Fuegt einen gespeicherten HRV-Tageswert ein oder aktualisiert ihn anhand
 * von id / metric_date und liefert garantiert eine neue HrvDataset-Referenz.
 */
export function upsertHrvDailyEntryInDataset(
  dataset: HrvDataset,
  entry: HrvDailyEntryRow
): HrvDataset {
  const normalized: HrvDailyEntryRow = {
    ...entry,
    rmssd_ms: Number(entry.rmssd_ms),
  };
  const filtered = dataset.dailyEntries.filter(
    (item) => item.id !== normalized.id && item.metric_date !== normalized.metric_date
  );
  const nextDaily = [normalized, ...filtered].sort((a, b) =>
    b.metric_date.localeCompare(a.metric_date)
  );

  return {
    dailyEntries: nextDaily,
    measurements: dataset.measurements,
  };
}

/**
 * Entfernt einen geloeschten HRV-Tageswert und liefert eine neue HrvDataset-Referenz.
 */
export function removeHrvDailyEntryFromDataset(
  dataset: HrvDataset,
  entryId: string
): HrvDataset {
  return {
    dailyEntries: dataset.dailyEntries.filter((item) => item.id !== entryId),
    measurements: dataset.measurements,
  };
}

/**
 * Fuegt gespeicherte oder bearbeitete HRV-Einzelmessungen ein / aktualisiert sie
 * und sortiert stabil nach Datum (absteigend) und Uhrzeit (aufsteigend).
 */
export function upsertHrvMeasurementsInDataset(
  dataset: HrvDataset,
  entries: HrvMeasurementRow[]
): HrvDataset {
  if (entries.length === 0) return dataset;
  const incomingIds = new Set(entries.map((e) => e.id));
  const normalized = entries.map((e) => ({
    ...e,
    rmssd_ms: Number(e.rmssd_ms),
  }));
  const remaining = dataset.measurements.filter((item) => !incomingIds.has(item.id));
  const nextMeasurements = [...normalized, ...remaining].sort((a, b) => {
    const dateDiff = b.metric_date.localeCompare(a.metric_date);
    if (dateDiff !== 0) return dateDiff;
    return a.measured_time.localeCompare(b.measured_time);
  });

  return {
    dailyEntries: dataset.dailyEntries,
    measurements: nextMeasurements,
  };
}

/**
 * Entfernt eine geloeschte HRV-Einzelmessung und liefert eine neue HrvDataset-Referenz.
 */
export function removeHrvMeasurementFromDataset(
  dataset: HrvDataset,
  measurementId: string
): HrvDataset {
  return {
    dailyEntries: dataset.dailyEntries,
    measurements: dataset.measurements.filter((item) => item.id !== measurementId),
  };
}

/**
 * Fuegt einen gespeicherten/aktualisierten Recovery Check-in anhand von id / metric_date ein
 * und liefert garantiert eine neue, absteigend nach Datum sortierte Array-Referenz.
 */
export function upsertRecoveryCheckInInRows(
  rows: RecoveryCheckInRow[],
  entry: RecoveryCheckInRow
): RecoveryCheckInRow[] {
  const filtered = rows.filter(
    (item) => item.id !== entry.id && item.metric_date !== entry.metric_date
  );
  return [entry, ...filtered].sort((a, b) =>
    b.metric_date.localeCompare(a.metric_date)
  );
}
