import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { useAuth } from '@/context/auth-context';
import {
  removeHrvDailyEntryFromDataset,
  removeHrvMeasurementFromDataset,
  shouldSkipRecoveryRefresh,
  upsertHrvDailyEntryInDataset,
  upsertHrvMeasurementsInDataset,
  upsertRecoveryCheckInInRows,
  type RecoveryRefreshMode,
} from '@/context/recovery-data-store';
import { useSync } from '@/context/sync-context';
import {
  buildRecoveryDashboardViewModel,
  RECOVERY_FETCH_DAYS_FOR_90D,
  type RecoveryDashboardViewModel,
  type RecoveryTimeWindow,
} from '@/data/recovery-viewmodel';
import {
  fetchRecentDailyHealthMetrics,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import { fetchHrvDataset } from '@/services/hrv';
import type {
  HrvDailyEntryRow,
  HrvDataset,
  HrvMeasurementRow,
} from '@/services/hrv-analytics';
import {
  fetchRecoveryCheckIns,
  type RecoveryCheckInRow,
} from '@/services/recovery-checkins';
import {
  fetchStravaActivities,
  getTodayIsoVienna,
  type StravaActivityRow,
} from '@/services/strava';

export type { RecoveryRefreshMode };

export type HrvDataMutation =
  | { kind: 'upsert_daily'; entry: HrvDailyEntryRow }
  | { kind: 'delete_daily'; id: string }
  | { kind: 'upsert_measurements'; entries: HrvMeasurementRow[] }
  | { kind: 'delete_measurement'; id: string };

export interface RefreshRecoveryOptions {
  /**
   * Ueberspringt einen stillen Abruf, wenn der letzte vollstaendig erfolgreiche Abruf
   * juenger als minAgeMs Millisekunden ist (vermeidet doppelte Supabase-Abfragen).
   */
  minAgeMs?: number;
  /** Erzwingt einen sofortigen Abruf (z. B. nach HRV-/Check-in-Speicherung oder Sync). */
  force?: boolean;
}

interface RecoveryDataContextValue {
  /** Aktuelles Referenzdatum (Europe/Vienna, YYYY-MM-DD). */
  referenceDate: string;
  /** Aktuell gewaehltes Verlaufsfenster im Recovery-Tab (7 / 30 / 90 Tage). */
  windowDays: RecoveryTimeWindow;
  setWindowDays: (days: RecoveryTimeWindow) => void;

  /** Rohdaten aus Supabase (gemeinsam genutzt von Dashboard & Recovery-Tab). */
  healthRows: DailyHealthMetricRow[];
  hrvDataset: HrvDataset;
  hrvMigrationPending: boolean;
  stravaActivities: StravaActivityRow[];
  checkInRows: RecoveryCheckInRow[];

  /**
   * Einheitliches Recovery-ViewModel direkt aus buildRecoveryDashboardViewModel.
   * Dashboard und Recovery-Tab lesen exakt dieselbe Instanz (hero & evaluation).
   */
  viewModel: RecoveryDashboardViewModel | null;

  /** Monoton steigende Revision bei jeder bestaetigten Datenaktualisierung. */
  dataRevision: number;

  /** Lade- und Fehlerzustaende. */
  hasLoadedOnce: boolean;
  isInitialLoading: boolean;
  isRefreshing: boolean;
  errorMessage: string | null;
  hrvError: string | null;
  checkInError: string | null;
  lastUpdatedAt: string | null;

  /**
   * Uebernimmt einen bereits in Supabase bestaetigten HRV-Schreibvorgang sofort
   * in den gemeinsamen State und invalidiert aeltere laufende Abrufe.
   */
  applyHrvMutation: (mutation: HrvDataMutation) => void;

  /**
   * Uebernimmt einen bereits in Supabase bestaetigten Recovery Check-in sofort
   * in den gemeinsamen State und invalidiert aeltere laufende Abrufe.
   */
  applyRecoveryCheckIn: (entry: RecoveryCheckInRow) => void;

  /** Zentrale, sequenz- und single-flight-gesicherte Aktualisierung aller Recovery-Daten. */
  refreshRecoveryData: (
    mode?: RecoveryRefreshMode,
    options?: RefreshRecoveryOptions
  ) => Promise<void>;
}

const RecoveryDataContext = createContext<RecoveryDataContextValue | undefined>(undefined);

const DEFAULT_FOCUS_MIN_AGE_MS = 15_000;

export function RecoveryDataProvider({ children }: { children: React.ReactNode }) {
  const { session, user, isDemoMode } = useAuth();
  const { syncRevision, amazfitRevision } = useSync();

  const [referenceDate, setReferenceDate] = useState<string>(() => getTodayIsoVienna());
  const [windowDays, setWindowDays] = useState<RecoveryTimeWindow>(7);

  const [healthRows, setHealthRows] = useState<DailyHealthMetricRow[]>([]);
  const [hrvDataset, setHrvDataset] = useState<HrvDataset>({
    dailyEntries: [],
    measurements: [],
  });
  const [hrvMigrationPending, setHrvMigrationPending] = useState(false);
  const [stravaActivities, setStravaActivities] = useState<StravaActivityRow[]>([]);
  const [checkInRows, setCheckInRows] = useState<RecoveryCheckInRow[]>([]);

  const [dataRevision, setDataRevision] = useState<number>(0);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(
    Boolean(session && !isDemoMode)
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hrvError, setHrvError] = useState<string | null>(null);
  const [checkInError, setCheckInError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const lastSuccessfulFetchAtMsRef = useRef<number>(0);
  const hasLoadedOnceRef = useRef<boolean>(false);
  const inFlightPromiseRef = useRef<Promise<void> | null>(null);
  const requestSeqRef = useRef<number>(0);
  const activeUserIdRef = useRef<string | null>(null);

  const isAuthenticatedLive = Boolean(session && !isDemoMode);
  const currentUserId = isAuthenticatedLive ? (user?.id ?? session?.user?.id ?? null) : null;

  const resetState = useCallback(() => {
    requestSeqRef.current += 1;
    inFlightPromiseRef.current = null;
    setHealthRows([]);
    setHrvDataset({ dailyEntries: [], measurements: [] });
    setHrvMigrationPending(false);
    setStravaActivities([]);
    setCheckInRows([]);
    setDataRevision(0);
    setHasLoadedOnce(false);
    hasLoadedOnceRef.current = false;
    lastSuccessfulFetchAtMsRef.current = 0;
    setIsInitialLoading(false);
    setIsRefreshing(false);
    setErrorMessage(null);
    setHrvError(null);
    setCheckInError(null);
    setLastUpdatedAt(null);
  }, []);

  const applyHrvMutation = useCallback((mutation: HrvDataMutation) => {
    // Monotone Sequenz erhoehen, damit kein aelterer laufender Abruf diesen Write ueberschreibt
    requestSeqRef.current += 1;
    lastSuccessfulFetchAtMsRef.current = 0;

    setHrvDataset((prev) => {
      switch (mutation.kind) {
        case 'upsert_daily':
          return upsertHrvDailyEntryInDataset(prev, mutation.entry);
        case 'delete_daily':
          return removeHrvDailyEntryFromDataset(prev, mutation.id);
        case 'upsert_measurements':
          return upsertHrvMeasurementsInDataset(prev, mutation.entries);
        case 'delete_measurement':
          return removeHrvMeasurementFromDataset(prev, mutation.id);
      }
    });
    setHrvError(null);
    setLastUpdatedAt(new Date().toISOString());
    setDataRevision((prev) => prev + 1);
  }, []);

  const applyRecoveryCheckIn = useCallback((entry: RecoveryCheckInRow) => {
    // Monotone Sequenz erhoehen, damit kein aelterer laufender Abruf diesen Write ueberschreibt
    requestSeqRef.current += 1;
    lastSuccessfulFetchAtMsRef.current = 0;

    setCheckInRows((prev) => upsertRecoveryCheckInInRows(prev, entry));
    setCheckInError(null);
    setLastUpdatedAt(new Date().toISOString());
    setDataRevision((prev) => prev + 1);
  }, []);

  const refreshRecoveryData = useCallback(
    async (
      mode: RecoveryRefreshMode = 'silent',
      options?: RefreshRecoveryOptions
    ): Promise<void> => {
      const todayIso = getTodayIsoVienna();
      setReferenceDate(todayIso);

      if (!isAuthenticatedLive) {
        resetState();
        return;
      }

      const force = Boolean(options?.force);
      const minAgeMs = options?.minAgeMs ?? 0;

      // Doppelte Abfragen bei kurz aufeinanderfolgendem Tab-Wechsel vermeiden
      if (
        shouldSkipRecoveryRefresh({
          force,
          mode,
          hasLoadedOnce: hasLoadedOnceRef.current,
          lastSuccessfulFetchAtMs: lastSuccessfulFetchAtMsRef.current,
          minAgeMs,
          nowMs: Date.now(),
        })
      ) {
        return;
      }

      // Single-Flight: Falls bereits ein Abruf laeuft und kein force gesetzt ist, warten
      if (inFlightPromiseRef.current && !force) {
        return inFlightPromiseRef.current;
      }

      const seq = ++requestSeqRef.current;

      const runFetch = async () => {
        if (mode === 'initial' && !hasLoadedOnceRef.current) {
          setIsInitialLoading(true);
        } else if (mode === 'refresh') {
          setIsRefreshing(true);
        }

        setErrorMessage(null);
        setHrvError(null);
        setCheckInError(null);

        try {
          const [healthRes, hrvRes, stravaRes, checkInRes] = await Promise.allSettled([
            fetchRecentDailyHealthMetrics(RECOVERY_FETCH_DAYS_FOR_90D),
            fetchHrvDataset(RECOVERY_FETCH_DAYS_FOR_90D),
            fetchStravaActivities({ limit: 250 }),
            fetchRecoveryCheckIns(95),
          ]);

          // Veralteten Abruf verwerfen, falls inzwischen ein neuerer Write oder force-Refresh lief
          if (seq !== requestSeqRef.current) {
            return;
          }

          let allSucceeded = true;

          if (healthRes.status === 'fulfilled') {
            setHealthRows(healthRes.value.rows);
          } else {
            allSucceeded = false;
            setErrorMessage(
              healthRes.reason instanceof Error
                ? healthRes.reason.message
                : 'Gesundheitsdaten konnten nicht geladen werden.'
            );
          }

          if (hrvRes.status === 'fulfilled') {
            setHrvDataset({
              dailyEntries: hrvRes.value.dailyEntries,
              measurements: hrvRes.value.measurements,
            });
            setHrvMigrationPending(Boolean(hrvRes.value.migrationPending));
            setHrvError(null);
          } else {
            allSucceeded = false;
            setHrvError(
              hrvRes.reason instanceof Error
                ? hrvRes.reason.message
                : 'HRV-Daten konnten nicht geladen werden.'
            );
          }

          if (stravaRes.status === 'fulfilled') {
            setStravaActivities(stravaRes.value);
          } else {
            allSucceeded = false;
          }

          if (checkInRes.status === 'fulfilled') {
            setCheckInRows(checkInRes.value.rows);
            setCheckInError(null);
          } else {
            allSucceeded = false;
            setCheckInError(
              checkInRes.reason instanceof Error
                ? checkInRes.reason.message
                : 'Recovery Check-in konnte nicht geladen werden.'
            );
          }

          const nowIso = new Date().toISOString();
          setLastUpdatedAt(nowIso);
          if (allSucceeded) {
            lastSuccessfulFetchAtMsRef.current = Date.now();
          }
          hasLoadedOnceRef.current = true;
          setHasLoadedOnce(true);
          setDataRevision((prev) => prev + 1);
        } finally {
          if (seq === requestSeqRef.current) {
            setIsInitialLoading(false);
            setIsRefreshing(false);
          }
        }
      };

      const promise = runFetch().finally(() => {
        if (inFlightPromiseRef.current === promise) {
          inFlightPromiseRef.current = null;
        }
      });
      inFlightPromiseRef.current = promise;
      return promise;
    },
    [isAuthenticatedLive, resetState]
  );

  // Bei Login / Logout / Benutzerwechsel sauber zuruecksetzen bzw. initial laden
  useEffect(() => {
    if (!isAuthenticatedLive) {
      activeUserIdRef.current = null;
      resetState();
      return;
    }

    if (activeUserIdRef.current !== currentUserId) {
      activeUserIdRef.current = currentUserId;
      hasLoadedOnceRef.current = false;
      lastSuccessfulFetchAtMsRef.current = 0;
      setHasLoadedOnce(false);
      void refreshRecoveryData('initial', { force: true });
    }
  }, [isAuthenticatedLive, currentUserId, resetState, refreshRecoveryData]);

  // Nach erfolgreicher Strava- oder Amazfit-Synchronisierung genau EINMAL aktualisieren
  useEffect(() => {
    if ((syncRevision > 0 || amazfitRevision > 0) && isAuthenticatedLive) {
      void refreshRecoveryData('silent', { force: true });
    }
  }, [syncRevision, amazfitRevision, isAuthenticatedLive, refreshRecoveryData]);

  // Bei Rueckkehr aus dem Hintergrund (z. B. nach Tageswechsel) bei Bedarf aktualisieren
  useEffect(() => {
    if (!isAuthenticatedLive) return;
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        const nextToday = getTodayIsoVienna();
        const dateChanged = nextToday !== referenceDate;
        void refreshRecoveryData('silent', {
          force: dateChanged,
          minAgeMs: DEFAULT_FOCUS_MIN_AGE_MS,
        });
      }
    });
    return () => sub.remove();
  }, [isAuthenticatedLive, referenceDate, refreshRecoveryData]);

  const viewModel = useMemo<RecoveryDashboardViewModel | null>(() => {
    if (!isAuthenticatedLive) return null;
    return buildRecoveryDashboardViewModel({
      referenceDate,
      windowDays,
      healthRows,
      hrvDataset,
      stravaActivities,
      checkInRows,
      lastUpdatedAt,
    });
  }, [
    isAuthenticatedLive,
    referenceDate,
    windowDays,
    healthRows,
    hrvDataset,
    stravaActivities,
    checkInRows,
    lastUpdatedAt,
  ]);

  const value = useMemo<RecoveryDataContextValue>(
    () => ({
      referenceDate,
      windowDays,
      setWindowDays,
      healthRows,
      hrvDataset,
      hrvMigrationPending,
      stravaActivities,
      checkInRows,
      viewModel,
      dataRevision,
      hasLoadedOnce,
      isInitialLoading,
      isRefreshing,
      errorMessage,
      hrvError,
      checkInError,
      lastUpdatedAt,
      applyHrvMutation,
      applyRecoveryCheckIn,
      refreshRecoveryData,
    }),
    [
      referenceDate,
      windowDays,
      healthRows,
      hrvDataset,
      hrvMigrationPending,
      stravaActivities,
      checkInRows,
      viewModel,
      dataRevision,
      hasLoadedOnce,
      isInitialLoading,
      isRefreshing,
      errorMessage,
      hrvError,
      checkInError,
      lastUpdatedAt,
      applyHrvMutation,
      applyRecoveryCheckIn,
      refreshRecoveryData,
    ]
  );

  return (
    <RecoveryDataContext.Provider value={value}>{children}</RecoveryDataContext.Provider>
  );
}

export function useRecoveryData(): RecoveryDataContextValue {
  const ctx = useContext(RecoveryDataContext);
  if (!ctx) {
    throw new Error('useRecoveryData muss innerhalb von RecoveryDataProvider verwendet werden.');
  }
  return ctx;
}
