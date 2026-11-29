import AsyncStorage from '@react-native-async-storage/async-storage';

export const AUTO_SYNC_COOLDOWN_MS = 30 * 60 * 1000; // 30 Minuten
export const AUTO_SYNC_ERROR_BACKOFF_MS = 60 * 1000; // 60 Sek. Schutz gegen Endlos-Retries bei Offline-Fehlern

const LAST_SYNC_STORAGE_PREFIX = 'my-performance:last-sync-at:';

// Modulweiter In-Memory-Cache pro Benutzer (ueberlebt auch React-Remounts / Fast Refresh)
const memoryLastSyncByUser = new Map<string, string>();

export function getLastSyncStorageKey(userId: string): string {
  return `${LAST_SYNC_STORAGE_PREFIX}${userId}`;
}

export function getMemoryLastSyncAt(userId: string): string | null {
  return memoryLastSyncByUser.get(userId) ?? null;
}

export function setMemoryLastSyncAt(userId: string, isoTimestamp: string): void {
  const current = memoryLastSyncByUser.get(userId) ?? null;
  const latest = pickLatestIsoTimestamp(current, isoTimestamp);
  if (latest) {
    memoryLastSyncByUser.set(userId, latest);
  }
}

/**
 * Waehlt aus mehreren optionalen ISO-Zeitstempeln den juengsten gueltigen Zeitstempel aus.
 * Verhindert, dass ein neuerer Sync-Zeitstempel durch einen aelteren Wert ueberschrieben wird.
 */
export function pickLatestIsoTimestamp(
  ...candidates: (string | null | undefined)[]
): string | null {
  let bestIso: string | null = null;
  let bestMs = -Infinity;

  for (const candidate of candidates) {
    if (!candidate) continue;
    const ms = Date.parse(candidate);
    if (!Number.isFinite(ms)) continue;
    if (ms > bestMs) {
      bestMs = ms;
      bestIso = candidate;
    }
  }

  return bestIso;
}

/**
 * Prueft, ob seit der letzten erfolgreichen Synchronisierung mindestens 30 Minuten vergangen sind.
 */
export function isAutoSyncDue(
  lastSyncedAtIso: string | null,
  nowMs: number = Date.now(),
  cooldownMs: number = AUTO_SYNC_COOLDOWN_MS
): boolean {
  if (!lastSyncedAtIso) {
    return true;
  }

  const lastMs = Date.parse(lastSyncedAtIso);
  if (!Number.isFinite(lastMs)) {
    return true;
  }

  return nowMs - lastMs >= cooldownMs;
}

export async function loadPersistedLastSyncAt(userId: string): Promise<string | null> {
  const memoryValue = getMemoryLastSyncAt(userId);
  try {
    const raw = await AsyncStorage.getItem(getLastSyncStorageKey(userId));
    const latest = pickLatestIsoTimestamp(memoryValue, raw);
    if (latest) {
      memoryLastSyncByUser.set(userId, latest);
    }
    return latest;
  } catch (err) {
    if (__DEV__) {
      console.warn('[SyncManager] AsyncStorage.getItem fehlgeschlagen:', err);
    }
    return memoryValue;
  }
}

export async function savePersistedLastSyncAt(
  userId: string,
  isoTimestamp: string
): Promise<void> {
  setMemoryLastSyncAt(userId, isoTimestamp);
  try {
    await AsyncStorage.setItem(getLastSyncStorageKey(userId), isoTimestamp);
  } catch (err) {
    if (__DEV__) {
      console.warn('[SyncManager] AsyncStorage.setItem fehlgeschlagen:', err);
    }
  }
}

export function formatSyncStatusTime(isoString: string | null): string {
  if (!isoString) return 'Noch nicht synchronisiert';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Noch nicht synchronisiert';

  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}. · ${hh}:${min} Uhr`;
}

// ============================================================================
// Amazfit Balance 2 – getrennte Sync-Status- und Alters-Helfer (unabhaengig von Strava)
// ============================================================================

export const AMAZFIT_DUE_THRESHOLD_HOURS = 14;
export const AMAZFIT_STALE_THRESHOLD_HOURS = 24;
export const AMAZFIT_STALE_THRESHOLD_MS = AMAZFIT_STALE_THRESHOLD_HOURS * 60 * 60 * 1000;

const AMAZFIT_MARKER_STORAGE_PREFIX = 'my-performance:amazfit-last-marker:';
const COACH_AMAZFIT_EVAL_PREFIX = 'my-performance:coach-eval-amazfit-marker:';

export interface AmazfitSnapshotMarker {
  snapshotId: string | null;
  recordedAt: string | null;
  metricDate: string | null;
  snapshotCount: number;
}

const memoryAmazfitMarkerByUser = new Map<string, AmazfitSnapshotMarker>();
const memoryCoachEvalMarkerByKey = new Map<string, string>();

export function buildAmazfitMarkerKey(marker: AmazfitSnapshotMarker | null | undefined): string {
  if (!marker) return '';
  return [
    marker.snapshotId ?? '',
    marker.recordedAt ?? '',
    marker.metricDate ?? '',
    String(marker.snapshotCount ?? 0),
  ].join('|');
}

/**
 * Erkennt zuverlaessig einen neuen Amazfit-Upload – auch wenn morgens und abends
 * am selben Kalendertag synchronisiert wird (Snapshot-ID, Zeitstempel & Snapshot-Zaehler).
 */
export function isNewerAmazfitSnapshot(
  previous: AmazfitSnapshotMarker | null | undefined,
  candidate: AmazfitSnapshotMarker | null | undefined
): boolean {
  if (!candidate) return false;
  const candidateHasSignal = Boolean(
    candidate.snapshotId || candidate.recordedAt || candidate.metricDate
  );
  if (!candidateHasSignal) return false;

  if (!previous) return true;
  const prevHasSignal = Boolean(
    previous.snapshotId || previous.recordedAt || previous.metricDate
  );
  if (!prevHasSignal) return true;

  // 1. Eindeutige Snapshot-ID geaendert (sicherster Nachweis, auch am selben Tag!)
  if (candidate.snapshotId && previous.snapshotId && candidate.snapshotId !== previous.snapshotId) {
    const prevMs = previous.recordedAt ? Date.parse(previous.recordedAt) : NaN;
    const candMs = candidate.recordedAt ? Date.parse(candidate.recordedAt) : NaN;
    if (Number.isFinite(prevMs) && Number.isFinite(candMs)) {
      return candMs >= prevMs;
    }
    return true;
  }

  // 2. Zeitstempel des letzten Snapshots ist juenger (z. B. Abend-Sync nach Morgen-Sync)
  const prevMs = previous.recordedAt ? Date.parse(previous.recordedAt) : NaN;
  const candMs = candidate.recordedAt ? Date.parse(candidate.recordedAt) : NaN;
  if (Number.isFinite(candMs) && Number.isFinite(prevMs)) {
    if (candMs > prevMs) return true;
    if (candMs < prevMs) return false;
  } else if (Number.isFinite(candMs) && !Number.isFinite(prevMs)) {
    return true;
  }

  // 3. Snapshot-ID neu vorhanden, vorher fehlte sie
  if (candidate.snapshotId && !previous.snapshotId) {
    return true;
  }

  // 4. Gleicher Kalendertag, aber hoehere Snapshot-Anzahl (z. B. 1 -> 2 Syncs heute)
  if (
    candidate.metricDate &&
    previous.metricDate &&
    candidate.metricDate === previous.metricDate &&
    candidate.snapshotCount > previous.snapshotCount
  ) {
    return true;
  }

  // 5. Neueres Kalendertagsdatum
  if (
    candidate.metricDate &&
    previous.metricDate &&
    candidate.metricDate > previous.metricDate
  ) {
    return true;
  }

  return false;
}

export function getAmazfitDataAgeHours(
  lastAmazfitAtIso: string | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (!lastAmazfitAtIso) return null;
  const lastMs = Date.parse(lastAmazfitAtIso);
  if (!Number.isFinite(lastMs)) return null;
  const diffMs = Math.max(0, nowMs - lastMs);
  return diffMs / (60 * 60 * 1000);
}

export function isAmazfitDataStale24h(
  lastAmazfitAtIso: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  const ageHours = getAmazfitDataAgeHours(lastAmazfitAtIso, nowMs);
  if (ageHours === null) return false;
  return ageHours > AMAZFIT_STALE_THRESHOLD_HOURS;
}

export function formatRelativeAgeDe(
  isoString: string | null | undefined,
  nowMs: number = Date.now()
): string {
  if (!isoString) return 'Noch kein Upload';
  const ts = Date.parse(isoString);
  if (!Number.isFinite(ts)) return 'Unbekannt';

  const diffMs = Math.max(0, nowMs - ts);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'Gerade eben';
  if (diffMin < 60) return `vor ${diffMin} Min.`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 48) {
    return `vor ${diffHours} ${diffHours === 1 ? 'Stunde' : 'Stunden'}`;
  }

  const diffDays = Math.floor(diffHours / 24);
  return `vor ${diffDays} Tagen`;
}

export async function loadPersistedAmazfitMarker(
  userId: string
): Promise<AmazfitSnapshotMarker | null> {
  const mem = memoryAmazfitMarkerByUser.get(userId) ?? null;
  try {
    const raw = await AsyncStorage.getItem(`${AMAZFIT_MARKER_STORAGE_PREFIX}${userId}`);
    if (!raw) return mem;
    const parsed = JSON.parse(raw) as Partial<AmazfitSnapshotMarker>;
    const stored: AmazfitSnapshotMarker = {
      snapshotId: typeof parsed.snapshotId === 'string' ? parsed.snapshotId : null,
      recordedAt: typeof parsed.recordedAt === 'string' ? parsed.recordedAt : null,
      metricDate: typeof parsed.metricDate === 'string' ? parsed.metricDate : null,
      snapshotCount: typeof parsed.snapshotCount === 'number' ? parsed.snapshotCount : 0,
    };
    const chosen = isNewerAmazfitSnapshot(mem, stored) ? stored : mem ?? stored;
    memoryAmazfitMarkerByUser.set(userId, chosen);
    return chosen;
  } catch {
    return mem;
  }
}

export async function savePersistedAmazfitMarker(
  userId: string,
  marker: AmazfitSnapshotMarker
): Promise<void> {
  const existing = memoryAmazfitMarkerByUser.get(userId) ?? null;
  const next = isNewerAmazfitSnapshot(existing, marker) ? marker : existing ?? marker;
  memoryAmazfitMarkerByUser.set(userId, next);
  try {
    await AsyncStorage.setItem(
      `${AMAZFIT_MARKER_STORAGE_PREFIX}${userId}`,
      JSON.stringify(next)
    );
  } catch (err) {
    if (__DEV__) {
      console.warn('[SyncManager] Amazfit-Marker konnte nicht gespeichert werden:', err);
    }
  }
}

export async function loadCoachEvaluatedAmazfitKey(
  userId: string,
  planId: string
): Promise<string | null> {
  const mapKey = `${userId}:${planId}`;
  const mem = memoryCoachEvalMarkerByKey.get(mapKey) ?? null;
  if (mem) return mem;
  try {
    const raw = await AsyncStorage.getItem(`${COACH_AMAZFIT_EVAL_PREFIX}${mapKey}`);
    if (raw) {
      memoryCoachEvalMarkerByKey.set(mapKey, raw);
      return raw;
    }
    return null;
  } catch {
    return mem;
  }
}

export async function saveCoachEvaluatedAmazfitKey(
  userId: string,
  planId: string,
  markerKey: string
): Promise<void> {
  const mapKey = `${userId}:${planId}`;
  memoryCoachEvalMarkerByKey.set(mapKey, markerKey);
  try {
    await AsyncStorage.setItem(`${COACH_AMAZFIT_EVAL_PREFIX}${mapKey}`, markerKey);
  } catch {
    // Non-fatal
  }
}
