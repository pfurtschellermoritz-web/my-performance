import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { useAuth } from '@/context/auth-context';
import {
  fetchAmazfitSyncState,
  translateAmazfitSyncError,
  type AmazfitSyncSnapshotState,
} from '@/services/amazfit-sync';
import {
  evaluateAdaptiveTrainingPlan,
  fetchActiveAdaptivePlan,
} from '@/services/running-coach';
import {
  getStravaConnectionStatus,
  syncStravaActivities,
  type StravaSyncResult,
} from '@/services/strava';
import {
  AUTO_SYNC_ERROR_BACKOFF_MS,
  buildAmazfitMarkerKey,
  getMemoryLastSyncAt,
  isAutoSyncDue,
  isNewerAmazfitSnapshot,
  loadCoachEvaluatedAmazfitKey,
  loadPersistedAmazfitMarker,
  loadPersistedLastSyncAt,
  pickLatestIsoTimestamp,
  saveCoachEvaluatedAmazfitKey,
  savePersistedAmazfitMarker,
  savePersistedLastSyncAt,
  type AmazfitSnapshotMarker,
} from '@/services/sync-manager';

export type SyncDisplayStatus = 'idle' | 'syncing' | 'up_to_date' | 'error';

export type AmazfitSyncDisplayStatus =
  | 'idle'
  | 'checking'
  | 'waiting_watch'
  | 'updating_dashboard'
  | 'updating_coach'
  | 'new_data'
  | 'up_to_date'
  | 'no_new_data'
  | 'error';

export interface TriggerAmazfitSyncOptions {
  /** Wenn true, wartet die App bis zu 30 Sek. (3-Sek.-Intervall) auf einen neuen Uhr-Upload. */
  waitForWatch?: boolean;
  /** Stiller Hintergrund-Abruf beim App-Start / Tab-Wechsel ohne Fortschritts-Banner. */
  silent?: boolean;
}

export interface AmazfitSyncOutcome {
  status: 'new_data' | 'up_to_date' | 'no_new_data' | 'cancelled' | 'skipped' | 'error';
  hasNewUpload: boolean;
  coachUpdated: boolean;
  coachProposalCreated: boolean;
  coachNotice?: string;
  state?: AmazfitSyncSnapshotState;
  error?: string;
}

export interface SyncRunOutcome {
  status: 'synced' | 'skipped' | 'error';
  reason?: 'unauthenticated' | 'cooldown' | 'error_backoff' | 'already_running';
  stravaSynced: boolean;
  stravaResult?: StravaSyncResult;
  syncedAt?: string;
  error?: string;
}

export interface TriggerSyncOptions {
  /** Manuelle Aktualisierung umgeht die 30-Minuten-Sperre. */
  manual?: boolean;
  /** Optionaler Modus fuer Strava-Sync (Standard: 'auto'). */
  stravaMode?: 'auto' | 'backfill' | 'incremental';
}

interface SyncContextValue {
  // Strava-Synchronisierung (bestehende Logik bleibt vollstaendig erhalten)
  syncStatus: SyncDisplayStatus;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  /** Wird nach jeder erfolgreichen Strava-Synchronisierung erhoeht. */
  syncRevision: number;
  isSyncing: boolean;
  triggerSync: (options?: TriggerSyncOptions) => Promise<SyncRunOutcome>;

  // Amazfit Balance 2 Synchronisierung (vollstaendig unabhaengig von Strava)
  amazfitStatus: AmazfitSyncDisplayStatus;
  amazfitStepIndex: number;
  amazfitStepLabel: string | null;
  amazfitWaitSecondsLeft: number;
  amazfitState: AmazfitSyncSnapshotState | null;
  amazfitLastError: string | null;
  amazfitCoachNotice: string | null;
  amazfitRevision: number;
  isAmazfitSyncing: boolean;
  triggerAmazfitSync: (options?: TriggerAmazfitSyncOptions) => Promise<AmazfitSyncOutcome>;
  cancelAmazfitWait: () => void;
}

// Modulweiter Single-Flight-Lock pro Benutzer (verhindert parallele Syncs auch ueber Remounts hinweg)
const inFlightSyncByUser = new Map<string, Promise<SyncRunOutcome>>();
const inFlightAmazfitByUser = new Map<string, Promise<AmazfitSyncOutcome>>();

const AMAZFIT_WAIT_TOTAL_SECONDS = 30;
const AMAZFIT_POLL_INTERVAL_MS = 3000;

function sleepWithAbort(ms: number, isCancelled: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      if (isCancelled() || Date.now() - start >= ms) {
        resolve();
        return;
      }
      setTimeout(tick, Math.min(250, ms - (Date.now() - start)));
    };
    tick();
  });
}

const SyncContext = createContext<SyncContextValue | null>(null);

export function SyncProvider({ children }: { children: React.ReactNode }) {
  const { session, user, isDemoMode } = useAuth();
  const userId = session && !isDemoMode ? user?.id ?? null : null;

  const [syncStatus, setSyncStatus] = useState<SyncDisplayStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [syncRevision, setSyncRevision] = useState(0);

  // Getrennter Zustand fuer Amazfit Balance 2 (vollstaendig unabhaengig von Strava)
  const [amazfitStatus, setAmazfitStatus] = useState<AmazfitSyncDisplayStatus>('idle');
  const [amazfitStepIndex, setAmazfitStepIndex] = useState<number>(0);
  const [amazfitStepLabel, setAmazfitStepLabel] = useState<string | null>(null);
  const [amazfitWaitSecondsLeft, setAmazfitWaitSecondsLeft] = useState<number>(0);
  const [amazfitState, setAmazfitState] = useState<AmazfitSyncSnapshotState | null>(null);
  const [amazfitLastError, setAmazfitLastError] = useState<string | null>(null);
  const [amazfitCoachNotice, setAmazfitCoachNotice] = useState<string | null>(null);
  const [amazfitRevision, setAmazfitRevision] = useState<number>(0);

  const lastSyncedAtRef = useRef<string | null>(null);
  const lastErrorAtMsRef = useRef<number>(0);
  const wasInBackgroundRef = useRef<boolean>(false);
  const hydratedUserIdRef = useRef<string | null>(null);
  const amazfitMarkerRef = useRef<AmazfitSnapshotMarker | null>(null);
  const amazfitWaitCancelledRef = useRef<boolean>(false);
  const amazfitHydratedUserIdRef = useRef<string | null>(null);

  const cancelAmazfitWait = useCallback(() => {
    amazfitWaitCancelledRef.current = true;
    setAmazfitWaitSecondsLeft(0);
  }, []);

  const applyKnownLastSyncedAt = useCallback((candidateIso: string | null) => {
    const latest = pickLatestIsoTimestamp(lastSyncedAtRef.current, candidateIso);
    if (latest) {
      lastSyncedAtRef.current = latest;
      setLastSyncedAt(latest);
    }
    return latest;
  }, []);

  const triggerSync = useCallback(
    async (options?: TriggerSyncOptions): Promise<SyncRunOutcome> => {
      const manual = Boolean(options?.manual);

      if (!userId) {
        return {
          status: 'skipped',
          reason: 'unauthenticated',
          stravaSynced: false,
        };
      }

      // 1. Modulweiter Single-Flight-Lock verhindert parallele oder doppelte Synchronisierungen strikt
      const existingInFlight = inFlightSyncByUser.get(userId);
      if (existingInFlight) {
        return existingInFlight;
      }

      // 2. Bei automatischer Synchronisierung Fehler-Backoff und sofortigen Speicherstand pruefen
      if (!manual) {
        const knownMemorySync = pickLatestIsoTimestamp(
          lastSyncedAtRef.current,
          getMemoryLastSyncAt(userId)
        );
        if (knownMemorySync && !isAutoSyncDue(knownMemorySync)) {
          applyKnownLastSyncedAt(knownMemorySync);
          setSyncStatus((prev) => (prev === 'idle' ? 'up_to_date' : prev));
          return {
            status: 'skipped',
            reason: 'cooldown',
            stravaSynced: false,
            syncedAt: knownMemorySync,
          };
        }

        if (
          lastErrorAtMsRef.current > 0 &&
          Date.now() - lastErrorAtMsRef.current < AUTO_SYNC_ERROR_BACKOFF_MS
        ) {
          return {
            status: 'skipped',
            reason: 'error_backoff',
            stravaSynced: false,
          };
        }
      }

      const runPromise = (async (): Promise<SyncRunOutcome> => {
        try {
          // 3. Vor automatischem Start zusaetzlich persistenten AsyncStorage-Stand pruefen
          if (!manual) {
            const persisted = await loadPersistedLastSyncAt(userId);
            const effectiveLocal = applyKnownLastSyncedAt(persisted);
            if (effectiveLocal && !isAutoSyncDue(effectiveLocal)) {
              setSyncStatus((prev) => (prev === 'idle' ? 'up_to_date' : prev));
              return {
                status: 'skipped',
                reason: 'cooldown',
                stravaSynced: false,
                syncedAt: effectiveLocal,
              };
            }
          }

          setSyncStatus('syncing');
          setLastSyncError(null);

          let stravaSynced = false;
          let stravaResult: StravaSyncResult | undefined;

          // Strava-Verbindungsstatus pruefen (niemals synchronisieren, wenn nicht verbunden)
          const stravaConnection = await getStravaConnectionStatus();

          // Zusaetzliche serverseitige 30-Minuten-Absicherung:
          // Falls Strava laut Supabase bereits innerhalb der letzten 30 Minuten erfolgreich synchronisiert wurde
          // (z. B. nach lokalem Cache-Verlust), keinen erneuten Auto-Sync starten und echten Zeitstempel uebernehmen.
          if (
            !manual &&
            stravaConnection?.is_connected &&
            stravaConnection.last_sync_status === 'success' &&
            stravaConnection.last_sync_at &&
            !isAutoSyncDue(stravaConnection.last_sync_at)
          ) {
            const serverSyncedAt = stravaConnection.last_sync_at;
            await savePersistedLastSyncAt(userId, serverSyncedAt);
            applyKnownLastSyncedAt(serverSyncedAt);
            setSyncStatus('up_to_date');
            setLastSyncError(null);
            return {
              status: 'skipped',
              reason: 'cooldown',
              stravaSynced: false,
              syncedAt: serverSyncedAt,
            };
          }

          if (stravaConnection?.is_connected) {
            stravaResult = await syncStravaActivities({
              mode: options?.stravaMode ?? 'auto',
            });
            stravaSynced = true;
          }

          // Zeitstempel ausschliesslich nach tatsaechlich erfolgreichem Sync speichern
          const completedAtIso = stravaResult?.syncedAt ?? new Date().toISOString();
          lastErrorAtMsRef.current = 0;

          await savePersistedLastSyncAt(userId, completedAtIso);
          applyKnownLastSyncedAt(completedAtIso);
          setSyncStatus('up_to_date');
          setLastSyncError(null);
          setSyncRevision((prev) => prev + 1);

          return {
            status: 'synced',
            stravaSynced,
            stravaResult,
            syncedAt: completedAtIso,
          };
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Synchronisierung konnte nicht abgeschlossen werden.';

          lastErrorAtMsRef.current = Date.now();
          setSyncStatus('error');
          setLastSyncError(message);

          if (manual) {
            setSyncRevision((prev) => prev + 1);
          }

          return {
            status: 'error',
            stravaSynced: false,
            error: message,
          };
        } finally {
          inFlightSyncByUser.delete(userId);
        }
      })();

      inFlightSyncByUser.set(userId, runPromise);
      return runPromise;
    },
    [userId, applyKnownLastSyncedAt]
  );

  /**
   * Eigenstaendige Amazfit-Balance-2-Synchronisierung (rein lesend aus Supabase +
   * optionales 30-Sek.-Live-Warten auf einen neuen Uhr-Upload + sichere Coach-Aktualisierung).
   * Loest niemals Strava-Syncs aus und loescht bei Fehlern niemals vorhandene Daten.
   */
  const triggerAmazfitSync = useCallback(
    async (options?: TriggerAmazfitSyncOptions): Promise<AmazfitSyncOutcome> => {
      const silent = Boolean(options?.silent);
      const waitForWatch = Boolean(options?.waitForWatch) && !silent;

      if (!userId) {
        return {
          status: 'skipped',
          hasNewUpload: false,
          coachUpdated: false,
          coachProposalCreated: false,
        };
      }

      // Single-Flight-Schutz verhindert parallele Amazfit-Abgleiche
      const existingInFlight = inFlightAmazfitByUser.get(userId);
      if (existingInFlight) {
        return existingInFlight;
      }

      const runPromise = (async (): Promise<AmazfitSyncOutcome> => {
        amazfitWaitCancelledRef.current = false;

        try {
          if (!silent) {
            setAmazfitStatus('checking');
            setAmazfitStepIndex(1);
            setAmazfitStepLabel('Prüfe neue Amazfit-Daten in Supabase…');
            setAmazfitLastError(null);
            setAmazfitCoachNotice(null);
            setAmazfitWaitSecondsLeft(0);
          }

          const persistedMarker =
            amazfitMarkerRef.current ?? (await loadPersistedAmazfitMarker(userId));
          const hadBaselineBeforeFetch = Boolean(
            persistedMarker &&
              (persistedMarker.snapshotId ||
                persistedMarker.recordedAt ||
                persistedMarker.metricDate)
          );

          // Schritt 1: Aktuellen Amazfit-Stand aus Supabase abrufen
          let latestFetched = await fetchAmazfitSyncState();
          let hasNewUpload =
            hadBaselineBeforeFetch &&
            isNewerAmazfitSnapshot(persistedMarker, latestFetched.marker);

          // Schritt 2: Optionales Live-Warten (bis zu 30 Sek.), bis der Upload von der Uhr eintrifft
          if (waitForWatch && !hasNewUpload) {
            const baselineForWait = latestFetched.marker ?? persistedMarker;
            setAmazfitStatus('waiting_watch');
            setAmazfitStepIndex(2);
            setAmazfitStepLabel(
              'Warte auf Upload der Balance 2 (Zepp-App kurz öffnen, dann auf der Uhr synchronisieren)…'
            );

            const deadlineMs = Date.now() + AMAZFIT_WAIT_TOTAL_SECONDS * 1000;
            while (Date.now() < deadlineMs && !amazfitWaitCancelledRef.current) {
              const remainingSec = Math.max(
                1,
                Math.ceil((deadlineMs - Date.now()) / 1000)
              );
              setAmazfitWaitSecondsLeft(remainingSec);

              await sleepWithAbort(AMAZFIT_POLL_INTERVAL_MS, () => amazfitWaitCancelledRef.current);
              if (amazfitWaitCancelledRef.current) {
                break;
              }

              const polled = await fetchAmazfitSyncState();
              latestFetched = polled;

              if (isNewerAmazfitSnapshot(baselineForWait, polled.marker)) {
                hasNewUpload = true;
                break;
              }
            }

            setAmazfitWaitSecondsLeft(0);

            if (amazfitWaitCancelledRef.current && !hasNewUpload) {
              setAmazfitState(latestFetched);
              setAmazfitStatus('up_to_date');
              setAmazfitStepIndex(0);
              setAmazfitStepLabel(null);
              return {
                status: 'cancelled',
                hasNewUpload: false,
                coachUpdated: false,
                coachProposalCreated: false,
                state: latestFetched,
              };
            }
          }

          // Schritt 3: Neuen Amazfit-Stand uebernehmen & Dashboard zur Aktualisierung anstoessen
          if (latestFetched.marker) {
            amazfitMarkerRef.current = latestFetched.marker;
            await savePersistedAmazfitMarker(userId, latestFetched.marker);
          }

          setAmazfitState(latestFetched);
          setAmazfitLastError(null);

          if (!silent || hasNewUpload) {
            if (!silent) {
              setAmazfitStatus('updating_dashboard');
              setAmazfitStepIndex(3);
              setAmazfitStepLabel('Dashboard wird aktualisiert…');
            }
            setAmazfitRevision((prev) => prev + 1);
          }

          // Schritt 4: Sichere Aktualisierung des KI-Laufcoaches NUR bei echtem neuem Snapshot
          // (allowExtendedStravaLookback: false -> Strava bleibt komplett unberuehrt;
          //  aktiver Plan wird serverseitig niemals automatisch ueberschrieben oder aktiviert!)
          let coachUpdated = false;
          let coachProposalCreated = false;
          let coachNotice: string | undefined;

          if (hasNewUpload && latestFetched.marker) {
            const markerKey = buildAmazfitMarkerKey(latestFetched.marker);
            try {
              const activePlanBundle = await fetchActiveAdaptivePlan(userId);
              if (activePlanBundle.plan) {
                const lastEvaluatedKey = await loadCoachEvaluatedAmazfitKey(
                  userId,
                  activePlanBundle.plan.id
                );

                if (markerKey && markerKey !== lastEvaluatedKey) {
                  if (!silent) {
                    setAmazfitStatus('updating_coach');
                    setAmazfitStepIndex(4);
                    setAmazfitStepLabel('KI-Laufcoach prüft neue Gesundheitsdaten…');
                  }

                  const evalRes = await evaluateAdaptiveTrainingPlan(userId, {
                    force: true,
                    allowExtendedStravaLookback: false,
                  });

                  if (evalRes && evalRes.status !== 'already_running') {
                    await saveCoachEvaluatedAmazfitKey(
                      userId,
                      activePlanBundle.plan.id,
                      markerKey
                    );
                    coachUpdated = true;

                    if (evalRes.adaptationStatus === 'created') {
                      coachProposalCreated = true;
                      coachNotice =
                        'KI-Laufcoach hat einen neuen Anpassungsvorschlag erstellt (wartet auf deine Bestätigung im Coach-Tab).';
                    } else if (evalRes.status === 'evaluated') {
                      coachNotice =
                        'KI-Laufcoach mit neuen Gesundheitsdaten abgeglichen – aktiver Plan bleibt unverändert.';
                    }
                    // Coach-Tab ebenfalls zum Nachladen informieren
                    setAmazfitRevision((prev) => prev + 1);
                  }
                }
              }
            } catch {
              // Ein Fehler im KI-Abgleich darf die Amazfit-Daten im Dashboard niemals beeintraechtigen
              coachNotice =
                'Gesundheitsdaten aktualisiert. Der KI-Laufcoach prüft sie automatisch beim nächsten Öffnen.';
            }
          }

          if (coachNotice) {
            setAmazfitCoachNotice(coachNotice);
          }

          if (hasNewUpload) {
            setAmazfitStatus('new_data');
            setAmazfitStepIndex(4);
            setAmazfitStepLabel('Neue Amazfit-Daten erfolgreich übernommen.');
            return {
              status: 'new_data',
              hasNewUpload: true,
              coachUpdated,
              coachProposalCreated,
              coachNotice,
              state: latestFetched,
            };
          }

          if (silent) {
            setAmazfitStatus('up_to_date');
            setAmazfitStepIndex(0);
            setAmazfitStepLabel(null);
            return {
              status: 'up_to_date',
              hasNewUpload: false,
              coachUpdated: false,
              coachProposalCreated: false,
              state: latestFetched,
            };
          }

          setAmazfitStatus('no_new_data');
          setAmazfitStepIndex(0);
          setAmazfitStepLabel(null);
          return {
            status: 'no_new_data',
            hasNewUpload: false,
            coachUpdated: false,
            coachProposalCreated: false,
            state: latestFetched,
          };
        } catch (err) {
          const message = translateAmazfitSyncError(err);
          // WICHTIG: Bestehende amazfitState-Daten niemals loeschen!
          setAmazfitWaitSecondsLeft(0);
          setAmazfitStepIndex(0);
          setAmazfitStepLabel(null);
          if (!silent) {
            setAmazfitStatus('error');
            setAmazfitLastError(message);
          }
          return {
            status: 'error',
            hasNewUpload: false,
            coachUpdated: false,
            coachProposalCreated: false,
            error: message,
          };
        } finally {
          inFlightAmazfitByUser.delete(userId);
        }
      })();

      inFlightAmazfitByUser.set(userId, runPromise);
      return runPromise;
    },
    [userId]
  );

  // Beim App-Start / Login lokalen Zeitstempel laden und nur bei abgelaufener 30-Min-Sperre syncen
  useEffect(() => {
    let cancelled = false;

    if (!userId) {
      hydratedUserIdRef.current = null;
      amazfitHydratedUserIdRef.current = null;
      amazfitMarkerRef.current = null;
      amazfitWaitCancelledRef.current = true;
      lastSyncedAtRef.current = null;
      lastErrorAtMsRef.current = 0;
      wasInBackgroundRef.current = false;
      setLastSyncedAt(null);
      setSyncStatus('idle');
      setLastSyncError(null);
      setAmazfitStatus('idle');
      setAmazfitStepIndex(0);
      setAmazfitStepLabel(null);
      setAmazfitWaitSecondsLeft(0);
      setAmazfitState(null);
      setAmazfitLastError(null);
      setAmazfitCoachNotice(null);
      return;
    }

    (async () => {
      const persisted = await loadPersistedLastSyncAt(userId);
      if (cancelled) return;

      hydratedUserIdRef.current = userId;
      const effectiveLastSync = applyKnownLastSyncedAt(persisted);

      if (isAutoSyncDue(effectiveLastSync)) {
        await triggerSync({ manual: false });
      } else {
        setSyncStatus('up_to_date');
      }
    })();

    // Unabhaengige Amazfit-Status-Hydrierung beim App-Start / Login (rein lesend)
    (async () => {
      const persistedMarker = await loadPersistedAmazfitMarker(userId);
      if (cancelled) return;
      amazfitMarkerRef.current = persistedMarker;
      amazfitHydratedUserIdRef.current = userId;
      await triggerAmazfitSync({ silent: true });
    })();

    return () => {
      cancelled = true;
    };
  }, [userId, triggerSync, triggerAmazfitSync, applyKnownLastSyncedAt]);

  // Nur bei echtem Wechsel aus dem Hintergrund (background -> active) pruefen:
  // - Strava: weiterhin strikt mit 30-Minuten-Regel
  // - Amazfit: stiller Lese-Check auf neuen Uhr-Upload (unabhaengig von Strava!)
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'background') {
        wasInBackgroundRef.current = true;
        return;
      }

      if (nextState === 'active' && wasInBackgroundRef.current) {
        wasInBackgroundRef.current = false;

        if (userId && hydratedUserIdRef.current === userId) {
          const effectiveLastSync = pickLatestIsoTimestamp(
            lastSyncedAtRef.current,
            getMemoryLastSyncAt(userId)
          );
          if (isAutoSyncDue(effectiveLastSync)) {
            void triggerSync({ manual: false });
          }
        }

        if (userId && amazfitHydratedUserIdRef.current === userId) {
          void triggerAmazfitSync({ silent: true });
        }
      }
    });

    return () => {
      subscription.remove();
    };
  }, [userId, triggerSync, triggerAmazfitSync]);

  const isAmazfitSyncing =
    amazfitStatus === 'checking' ||
    amazfitStatus === 'waiting_watch' ||
    amazfitStatus === 'updating_dashboard' ||
    amazfitStatus === 'updating_coach';

  return (
    <SyncContext.Provider
      value={{
        syncStatus,
        lastSyncedAt,
        lastSyncError,
        syncRevision,
        isSyncing: syncStatus === 'syncing',
        triggerSync,
        amazfitStatus,
        amazfitStepIndex,
        amazfitStepLabel,
        amazfitWaitSecondsLeft,
        amazfitState,
        amazfitLastError,
        amazfitCoachNotice,
        amazfitRevision,
        isAmazfitSyncing,
        triggerAmazfitSync,
        cancelAmazfitWait,
      }}>
      {children}
    </SyncContext.Provider>
  );
}

export function useSync(): SyncContextValue {
  const context = useContext(SyncContext);
  if (!context) {
    throw new Error('useSync muss innerhalb eines SyncProvider verwendet werden.');
  }
  return context;
}
