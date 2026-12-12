import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import { StrengthOverviewSection } from '@/components/strength/strength-overview-section';
import { StrengthWorkoutCard } from '@/components/strength/strength-workout-card';
import { ActivityListItem } from '@/components/training/activity-list-item';
import { SettingsButton } from '@/components/settings-button';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useAuth } from '@/context/auth-context';
import { useRecoveryData } from '@/context/recovery-data-context';
import { useSync } from '@/context/sync-context';
import {
  buildStrengthEntryRoute,
  computeStrengthOverviewSummary,
  filterMergedStrengthByPeriod,
} from '@/data/strength-viewmodel';
import {
  buildActivityDetailRoute,
  computeTrainingOverviewSummary,
  filterActivitiesByPeriod,
  groupActivitiesByMonth,
  sortActivitiesChronologicallyDesc,
  type TrainingActivityFilter,
  type TrainingOverviewPeriod,
} from '@/data/training-viewmodel';
import {
  disconnectStrava,
  fetchStravaActivities,
  formatShortDateTime,
  formatStravaSyncSuccessMessage,
  getStravaConnectionStatus,
  getTodayIsoVienna,
  startStravaOAuth,
  translateStravaOAuthReason,
  type StravaActivityRow,
  type StravaConnectionStatus,
} from '@/services/strava';
import {
  fetchStrengthWorkouts,
  mergeStravaAndStrengthWorkouts,
  type MergedStrengthEntry,
  type StrengthWorkoutRow,
} from '@/services/strength';
import { createThemedStyles } from '@/context/theme-context';

const PAGE_SIZE = 25;

const PERIOD_OPTIONS: { id: TrainingOverviewPeriod; label: string; badge: string }[] = [
  { id: '7d', label: '7 Tage', badge: 'LETZTE 7 TAGE' },
  { id: '30d', label: '30 Tage', badge: 'LETZTE 30 TAGE' },
  { id: 'all', label: 'Gesamt', badge: 'GESAMT (12 MON.)' },
];

export default function TrainingScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { session, isDemoMode, exitDemoMode } = useAuth();
  const { stravaActivities: cachedStravaActivities } = useRecoveryData();
  const { syncRevision, isSyncing: isGlobalSyncing, triggerSync } = useSync();

  const [status, setStatus] = useState<StravaConnectionStatus | null>(null);
  const [loadedActivities, setLoadedActivities] = useState<StravaActivityRow[] | null>(null);
  const [strengthWorkouts, setStrengthWorkouts] = useState<StrengthWorkoutRow[]>([]);
  const [isStrengthLoading, setIsStrengthLoading] = useState(Boolean(session && !isDemoMode));
  const [strengthErrorMessage, setStrengthErrorMessage] = useState<string | null>(null);
  const [filter, setFilter] = useState<TrainingActivityFilter>('all');
  const [period, setPeriod] = useState<TrainingOverviewPeriod>('30d');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [includePrivate, setIncludePrivate] = useState(false);
  const [showConnectionDetails, setShowConnectionDetails] = useState(false);

  const [isInitialLoading, setIsInitialLoading] = useState(Boolean(session && !isDemoMode));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [isBackfilling, setIsBackfilling] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);

  const syncInFlightRef = useRef(false);
  const isSyncing = isManualSyncing || isBackfilling || isGlobalSyncing;

  // Wiederverwendung des bestehenden Strava-Caches fuer sofortige Darstellung ohne Flackern
  const activities = useMemo(() => {
    const source = loadedActivities ?? cachedStravaActivities;
    return sortActivitiesChronologicallyDesc(source);
  }, [loadedActivities, cachedStravaActivities]);

  const loadStrengthData = useCallback(async () => {
    if (!session || isDemoMode) {
      setStrengthWorkouts([]);
      setIsStrengthLoading(false);
      setStrengthErrorMessage(null);
      return;
    }
    setIsStrengthLoading(true);
    setStrengthErrorMessage(null);
    try {
      const workouts = await fetchStrengthWorkouts({ limit: 500 });
      setStrengthWorkouts(workouts);
    } catch (err) {
      setStrengthErrorMessage(
        err instanceof Error ? err.message : 'Krafttrainings konnten nicht geladen werden.'
      );
    } finally {
      setIsStrengthLoading(false);
    }
  }, [session, isDemoMode]);

  const loadTrainingData = useCallback(
    async (mode: 'initial' | 'refresh') => {
      if (!session || isDemoMode) {
        setStatus(null);
        setLoadedActivities([]);
        setStrengthWorkouts([]);
        setIsInitialLoading(false);
        setIsStrengthLoading(false);
        setIsRefreshing(false);
        return;
      }

      if (mode === 'initial') {
        setIsInitialLoading(true);
      } else {
        setIsRefreshing(true);
      }
      setErrorMessage(null);

      try {
        const [connStatus, fetchedActivities] = await Promise.all([
          getStravaConnectionStatus(),
          fetchStravaActivities({ limit: 500 }),
          loadStrengthData(),
        ]);
        setStatus(connStatus);
        setLoadedActivities(fetchedActivities);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Trainingsdaten konnten nicht aus Supabase geladen werden.';
        setErrorMessage(msg);
      } finally {
        setIsInitialLoading(false);
        setIsRefreshing(false);
      }
    },
    [session, isDemoMode, loadStrengthData]
  );

  // Bei Rueckkehr aus dem Krafttrainings-Editor oder Vorlagen-Screen Krafttrainings auffrischen
  useFocusEffect(
    useCallback(() => {
      if (!session || isDemoMode) return;
      void loadStrengthData();
    }, [session, isDemoMode, loadStrengthData])
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadTrainingData('initial');
    }, 0);
    return () => clearTimeout(timer);
  }, [loadTrainingData]);

  // Nach automatischer oder Dashboard-Synchronisierung Trainingsliste automatisch auffrischen
  useEffect(() => {
    if (syncRevision > 0 && session && !isDemoMode) {
      const timer = setTimeout(() => {
        void loadTrainingData('refresh');
      }, 0);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [syncRevision, session, isDemoMode, loadTrainingData]);

  const handleSelectFilter = (next: TrainingActivityFilter) => {
    setFilter(next);
    setVisibleLimit(PAGE_SIZE);
  };

  const handleSelectPeriod = (next: TrainingOverviewPeriod) => {
    setPeriod(next);
    setVisibleLimit(PAGE_SIZE);
  };

  const handleOpenActivity = useCallback((activity: StravaActivityRow) => {
    const route = buildActivityDetailRoute(activity);
    if (!route) return;
    router.push(route);
  }, []);

  const handleOpenStrengthEntry = useCallback((entry: MergedStrengthEntry) => {
    const route = buildStrengthEntryRoute(entry);
    if (!route) return;
    router.push(route);
  }, []);

  const handleStartStrengthWorkout = useCallback(() => {
    router.push('/strength/new');
  }, []);

  const handleOpenExerciseLibrary = useCallback(() => {
    router.push('/strength/exercises');
  }, []);

  const handleOpenStrengthTemplates = useCallback(() => {
    router.push('/strength/templates');
  }, []);

  const handleSync = useCallback(
    async (mode: 'auto' | 'backfill' | 'incremental' = 'auto') => {
      if (syncInFlightRef.current || isGlobalSyncing) {
        return;
      }
      syncInFlightRef.current = true;
      setErrorMessage(null);
      setInfoBanner(null);
      if (mode === 'backfill') {
        setIsBackfilling(true);
      } else {
        setIsManualSyncing(true);
      }
      try {
        // Nutzt den zentralen SyncProvider (Single-Flight-Schutz, authentifizierte Supabase-Sitzung,
        // ruft intern syncStravaActivities({ mode }) auf – ohne manuelles JWT-Handling)
        const outcome = await triggerSync({ manual: true, stravaMode: mode });
        await loadTrainingData('refresh');

        if (outcome.status === 'error') {
          setErrorMessage(
            outcome.error ??
              (mode === 'backfill'
                ? 'Vollständiger Strava-Abgleich ist fehlgeschlagen.'
                : 'Synchronisierung mit Strava ist fehlgeschlagen.')
          );
          return;
        }

        if (outcome.status === 'skipped') {
          setInfoBanner('Ein Strava-Abgleich läuft bereits oder konnte nicht gestartet werden.');
          return;
        }

        if (outcome.stravaResult) {
          setInfoBanner(formatStravaSyncSuccessMessage(outcome.stravaResult));
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : mode === 'backfill'
              ? 'Vollständiger Strava-Abgleich ist fehlgeschlagen.'
              : 'Synchronisierung mit Strava ist fehlgeschlagen.';
        setErrorMessage(msg);
      } finally {
        syncInFlightRef.current = false;
        setIsManualSyncing(false);
        setIsBackfilling(false);
      }
    },
    [isGlobalSyncing, triggerSync, loadTrainingData]
  );

  const handleBackfillPrompt = useCallback(() => {
    if (syncInFlightRef.current || isSyncing || isConnecting || isDisconnecting) {
      return;
    }

    const message =
      'Es werden deine Strava-Aktivitäten der letzten 12 Monate erneut abgeglichen (inkl. Wettkampf-Markierungen). Bestehende Trainingspläne bleiben unverändert.';

    if (Platform.OS === 'web') {
      const confirmed =
        typeof window !== 'undefined' && typeof window.confirm === 'function'
          ? window.confirm(`Vollständigen Strava-Abgleich starten?\n\n${message}`)
          : false;
      if (confirmed) {
        void handleSync('backfill');
      }
      return;
    }

    Alert.alert('Vollständigen Strava-Abgleich starten?', message, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Abgleich starten', onPress: () => void handleSync('backfill') },
    ]);
  }, [handleSync, isSyncing, isConnecting, isDisconnecting]);

  const handlePullRefresh = useCallback(async () => {
    if (!session || isDemoMode) return;
    setIsRefreshing(true);
    setErrorMessage(null);
    try {
      const outcome = await triggerSync({ manual: true });
      await loadTrainingData('refresh');
      if (outcome.status === 'error' && outcome.error) {
        setErrorMessage(outcome.error);
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [session, isDemoMode, triggerSync, loadTrainingData]);

  const handleConnect = async () => {
    setErrorMessage(null);
    setInfoBanner(null);
    setIsConnecting(true);

    try {
      const oauthResult = await startStravaOAuth({ includePrivate });

      if (oauthResult.status === 'cancelled') {
        setInfoBanner('Strava-Verbindung wurde abgebrochen.');
        return;
      }

      if (oauthResult.status === 'error') {
        setErrorMessage(translateStravaOAuthReason(oauthResult.reason));
        return;
      }

      // Verbindung erfolgreich -> Status laden und 12-Monats-Erstimport direkt starten
      await loadTrainingData('refresh');
      setInfoBanner(
        'Strava erfolgreich verbunden! Importiere jetzt deine Aktivitäten der letzten 12 Monate…'
      );
      setIsConnecting(false);
      await handleSync('auto');
      return;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Strava-Verbindung konnte nicht gestartet werden.';
      setErrorMessage(msg);
    } finally {
      setIsConnecting(false);
    }
  };

  const performDisconnect = async () => {
    setErrorMessage(null);
    setInfoBanner(null);
    setIsDisconnecting(true);
    try {
      await disconnectStrava();
      await loadTrainingData('refresh');
      setShowConnectionDetails(false);
      setInfoBanner(
        'Strava wurde sicher getrennt und alle Tokens wurden serverseitig entfernt.'
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Strava-Verbindung konnte nicht getrennt werden.';
      setErrorMessage(msg);
    } finally {
      setIsDisconnecting(false);
    }
  };

  const handleDisconnectPrompt = () => {
    if (Platform.OS === 'web') {
      void performDisconnect();
      return;
    }

    Alert.alert(
      'Strava trennen?',
      'Deine Strava-Zugangsdaten werden serverseitig gelöscht. Bereits importierte Trainings bleiben in deiner Übersicht erhalten.',
      [
        { text: 'Abbrechen', style: 'cancel' },
        { text: 'Trennen', style: 'destructive', onPress: () => void performDisconnect() },
      ]
    );
  };

  const todayIso = getTodayIsoVienna();

  // Hybrid-Krafttraining: Strava-Kraftaktivitaeten + eigene Workouts ohne Duplikate zusammenfuehren
  const mergedStrengthEntries = useMemo(
    () => mergeStravaAndStrengthWorkouts(activities, strengthWorkouts),
    [activities, strengthWorkouts]
  );

  const periodStrengthEntries = useMemo(
    () => filterMergedStrengthByPeriod(mergedStrengthEntries, period, todayIso),
    [mergedStrengthEntries, period, todayIso]
  );

  const strengthSummary = useMemo(
    () => computeStrengthOverviewSummary(periodStrengthEntries),
    [periodStrengthEntries]
  );

  // Unverknuepfte manuelle & getrennte Krafttrainings (fuer den "Alle"-Filter ohne Duplikate)
  const standaloneStrengthEntries = useMemo(
    () =>
      mergedStrengthEntries.filter(
        (entry) => entry.origin === 'manual_only' || entry.origin === 'strava_detached'
      ),
    [mergedStrengthEntries]
  );

  // Zähler je Kategorie (Kraft / Gym nutzt die duplikatfreie Hybrid-Liste)
  const categoryCounts = useMemo(() => {
    let running = 0;
    let other = 0;
    for (const act of activities) {
      if (act.activity_category === 'running') running++;
      else if (act.activity_category !== 'strength') other++;
    }
    const strength = mergedStrengthEntries.length;
    return { all: running + strength + other, running, strength, other };
  }, [activities, mergedStrengthEntries.length]);

  // Kategorie-Filter für die chronologische Liste
  const filteredActivities = useMemo(() => {
    if (filter === 'all') return activities;
    return activities.filter((act) => act.activity_category === filter);
  }, [activities, filter]);

  // Zeitraum-Filter für die KPI-Übersichtskarte (7 Tage / 30 Tage / Gesamt)
  const periodActivities = useMemo(
    () => filterActivitiesByPeriod(filteredActivities, period, todayIso),
    [filteredActivities, period, todayIso]
  );

  const summary = useMemo(
    () => computeTrainingOverviewSummary(periodActivities),
    [periodActivities]
  );

  const visibleActivities = useMemo(
    () => filteredActivities.slice(0, visibleLimit),
    [filteredActivities, visibleLimit]
  );

  const groupedVisibleActivities = useMemo(
    () => groupActivitiesByMonth(visibleActivities),
    [visibleActivities]
  );

  const isConnected = Boolean(status?.is_connected);
  const busy = isConnecting || isSyncing || isDisconnecting;

  const connectionBadge = (() => {
    if (isSyncing || status?.last_sync_status === 'syncing') {
      return {
        text: 'SYNCHRONISIERT…',
        color: FitnessColors.trainingBlue,
        bg: FitnessColors.trainingBlueSoft,
      };
    }
    if (isConnected && status?.last_sync_status === 'error') {
      return {
        text: 'SYNC-FEHLER',
        color: FitnessColors.recoveryRed,
        bg: FitnessColors.recoveryRedSoft,
      };
    }
    if (isConnected) {
      return {
        text: 'STRAVA AKTIV',
        color: FitnessColors.recoveryGreen,
        bg: FitnessColors.recoveryGreenSoft,
      };
    }
    return {
      text: 'NICHT VERBUNDEN',
      color: FitnessColors.textSecondary,
      bg: FitnessColors.surfaceElevated,
    };
  })();

  const filterOptions: { id: TrainingActivityFilter; label: string; count: number }[] = [
    { id: 'all', label: 'Alle', count: categoryCounts.all },
    { id: 'running', label: 'Laufen', count: categoryCounts.running },
    { id: 'strength', label: 'Kraft / Gym', count: categoryCounts.strength },
    { id: 'other', label: 'Sonstige', count: categoryCounts.other },
  ];

  const activePeriodBadge =
    PERIOD_OPTIONS.find((opt) => opt.id === period)?.badge ?? 'GESAMT';

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + (Platform.OS === 'web' ? 24 : 12),
            paddingBottom: insets.bottom + 104,
          },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handlePullRefresh}
            tintColor={FitnessColors.recoveryGreen}
            colors={[FitnessColors.recoveryGreen]}
          />
        }
        showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={styles.pageHeaderRow}>
          <View style={styles.pageHeader}>
            <Text style={styles.kicker}>STRAVA TRAININGS-CENTER</Text>
            <Text style={styles.pageTitle}>Training</Text>
          </View>

          <View style={styles.pageHeaderActions}>
            {session && !isDemoMode && isConnected && (
              <Pressable
                onPress={() => void handleSync('auto')}
                disabled={busy}
                accessibilityLabel="Strava jetzt synchronisieren"
                style={({ pressed }) => [
                  styles.quickSyncPill,
                  (pressed || busy) && styles.pressed,
                ]}>
                {isManualSyncing || (isGlobalSyncing && !isBackfilling) ? (
                  <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
                ) : (
                  <SymbolView
                    name={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
                    size={13}
                    tintColor={FitnessColors.recoveryGreen}
                  />
                )}
                <Text style={styles.quickSyncText}>
                  {isManualSyncing || (isGlobalSyncing && !isBackfilling) ? 'Sync…' : 'Sync'}
                </Text>
              </Pressable>
            )}
            <SettingsButton />
          </View>
        </View>

        {/* Demo-Modus Hinweis */}
        {!session || isDemoMode ? (
          <DashboardCard
            title="Strava-Anbindung"
            badgeText="ANMELDUNG ERFORDERLICH"
            badgeColor={FitnessColors.recoveryYellow}
            badgeBackground={FitnessColors.recoveryYellowSoft}>
            <Text style={styles.emptyDesc}>
              Melde dich mit deinem Supabase-Konto an, um Strava sicher zu verbinden und deine
              Trainings der letzten 12 Monate zu importieren.
            </Text>
            <Pressable
              onPress={exitDemoMode}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Zum Login</Text>
            </Pressable>
          </DashboardCard>
        ) : (
          <>
            {/* Kompakte Strava-Statuszeile (wenn verbunden) */}
            {isConnected && !isInitialLoading && (
              <View style={styles.compactStravaStrip}>
                <View style={styles.compactStravaLeft}>
                  <View
                    style={[
                      styles.compactStatusDot,
                      { backgroundColor: connectionBadge.color },
                    ]}
                  />
                  <View style={styles.compactStravaTextWrap}>
                    <Text style={styles.compactStravaTitle} numberOfLines={1}>
                      {status?.athlete_display_name || 'Strava verbunden'} ·{' '}
                      {status?.synced_activity_count ?? activities.length} Trainings
                    </Text>
                    <Text style={styles.compactStravaSub}>
                      Letzter Sync:{' '}
                      {status?.last_sync_at ? formatShortDateTime(status.last_sync_at) : 'Noch nie'}
                    </Text>
                  </View>
                </View>

                <Pressable
                  onPress={() => setShowConnectionDetails((prev) => !prev)}
                  style={({ pressed }) => [styles.manageButton, pressed && styles.pressed]}>
                  <Text style={styles.manageButtonText}>
                    {showConnectionDetails ? 'Schließen' : 'Verwalten'}
                  </Text>
                </Pressable>
              </View>
            )}

            {/* Erweiterte Strava-Verwaltung (bei Bedarf aufklappbar oder wenn nicht verbunden) */}
            {(isInitialLoading || !isConnected || showConnectionDetails) && (
              <DashboardCard
                title="Strava-Verbindung"
                badgeText={connectionBadge.text}
                badgeColor={connectionBadge.color}
                badgeBackground={connectionBadge.bg}>
                {isInitialLoading ? (
                  <View style={styles.inlineLoading}>
                    <ActivityIndicator color={FitnessColors.recoveryGreen} />
                    <Text style={styles.inlineLoadingText}>Lade Strava-Status…</Text>
                  </View>
                ) : isConnected ? (
                  <View style={styles.connectedWrap}>
                    <View style={styles.accountRow}>
                      <View style={styles.stravaIconBox}>
                        <SymbolView
                          name={{ ios: 'figure.run', android: 'directions_run', web: 'directions_run' }}
                          size={18}
                          tintColor={FitnessColors.sleepAwake}
                        />
                      </View>
                      <View style={styles.accountMeta}>
                        <Text style={styles.accountName}>
                          {status?.athlete_display_name || 'Verbundenes Strava-Konto'}
                        </Text>
                        <Text style={styles.accountSub}>
                          {status?.includes_private
                            ? 'Leserechte inkl. privater Aktivitäten'
                            : 'Leserechte (öffentliche Aktivitäten)'}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.syncMetaRow}>
                      <View style={styles.syncMetaBox}>
                        <Text style={styles.syncMetaLabel}>LETZTER SYNC</Text>
                        <Text style={styles.syncMetaValue}>
                          {status?.last_sync_at ? formatShortDateTime(status.last_sync_at) : 'Noch nie'}
                        </Text>
                      </View>
                      <View style={styles.syncMetaBox}>
                        <Text style={styles.syncMetaLabel}>IMPORTIERT</Text>
                        <Text style={styles.syncMetaValue}>
                          {status?.synced_activity_count ?? activities.length} Trainings
                        </Text>
                      </View>
                    </View>

                    {status?.last_sync_error && !errorMessage && (
                      <View style={styles.errorBox}>
                        <Text style={styles.errorText}>
                          Letzter Sync-Fehler: {status.last_sync_error}
                        </Text>
                      </View>
                    )}

                    <View style={styles.actionsRow}>
                      <Pressable
                        onPress={() => void handleSync('auto')}
                        disabled={busy}
                        style={({ pressed }) => [
                          styles.syncButton,
                          (pressed || busy) && styles.pressed,
                        ]}>
                        {isManualSyncing || (isGlobalSyncing && !isBackfilling) ? (
                          <ActivityIndicator size="small" color={FitnessColors.background} />
                        ) : (
                          <SymbolView
                            name={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
                            size={14}
                            tintColor={FitnessColors.background}
                          />
                        )}
                        <Text style={styles.syncButtonText}>
                          {isManualSyncing || (isGlobalSyncing && !isBackfilling)
                            ? 'Synchronisiere…'
                            : 'Jetzt synchronisieren'}
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={handleDisconnectPrompt}
                        disabled={busy}
                        style={({ pressed }) => [
                          styles.disconnectButton,
                          (pressed || busy) && styles.pressed,
                        ]}>
                        {isDisconnecting ? (
                          <ActivityIndicator size="small" color={FitnessColors.recoveryRed} />
                        ) : (
                          <Text style={styles.disconnectButtonText}>Strava trennen</Text>
                        )}
                      </Pressable>
                    </View>

                    <Pressable
                      onPress={handleBackfillPrompt}
                      disabled={busy}
                      style={({ pressed }) => [
                        styles.backfillButton,
                        (pressed || busy) && styles.pressed,
                      ]}>
                      {isBackfilling ? (
                        <ActivityIndicator size="small" color={FitnessColors.trainingBlue} />
                      ) : (
                        <SymbolView
                          name={{
                            ios: 'clock.arrow.circlepath',
                            android: 'history',
                            web: 'history',
                          }}
                          size={14}
                          tintColor={FitnessColors.trainingBlue}
                        />
                      )}
                      <Text style={styles.backfillButtonText}>
                        {isBackfilling
                          ? 'Gleiche 12 Monate ab…'
                          : 'Vollständigen Strava-Abgleich starten'}
                      </Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={styles.disconnectedWrap}>
                    <Text style={styles.emptyDesc}>
                      Verbinde dein Strava-Konto, um deine Läufe, Krafttrainings und weiteren
                      Aktivitäten der letzten 12 Monate automatisch zu importieren.
                    </Text>

                    <View style={styles.scopeToggleRow}>
                      <View style={styles.scopeTextWrap}>
                        <Text style={styles.scopeTitle}>Auch private Aktivitäten lesen</Text>
                        <Text style={styles.scopeHint}>
                          Optional (activity:read_all). Es werden niemals Aktivitäten veröffentlicht
                          oder verändert.
                        </Text>
                      </View>
                      <Switch
                        value={includePrivate}
                        onValueChange={setIncludePrivate}
                        disabled={busy}
                        trackColor={{
                          false: FitnessColors.surfaceSubtle,
                          true: FitnessColors.recoveryGreenBorder,
                        }}
                        thumbColor={
                          includePrivate ? FitnessColors.recoveryGreen : FitnessColors.textSecondary
                        }
                      />
                    </View>

                    <Pressable
                      onPress={() => void handleConnect()}
                      disabled={busy}
                      style={({ pressed }) => [
                        styles.connectButton,
                        (pressed || busy) && styles.pressed,
                      ]}>
                      {isConnecting ? (
                        <ActivityIndicator size="small" color={FitnessColors.textPrimary} />
                      ) : (
                        <SymbolView
                          name={{ ios: 'link', android: 'link', web: 'link' }}
                          size={15}
                          tintColor={FitnessColors.textPrimary}
                        />
                      )}
                      <Text style={styles.connectButtonText}>
                        {isConnecting ? 'Verbinde mit Strava…' : 'Mit Strava verbinden'}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </DashboardCard>
            )}

            {/* Info- und Fehlerbanner */}
            {infoBanner && (
              <View style={styles.infoBox}>
                <Text style={styles.infoText}>{infoBanner}</Text>
              </View>
            )}

            {errorMessage && (
              <View style={styles.errorBox}>
                <Text style={styles.errorTitle}>Hinweis</Text>
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            )}

            {/* Trainingsübersicht & Hybrid-Krafttraining */}
            {(isConnected || activities.length > 0 || mergedStrengthEntries.length > 0 || !isInitialLoading) && (
              <>
                {/* Schnellstart-Leiste fuer Krafttraining (ausser wenn Kraft-Ansicht selbst den CTA zeigt) */}
                {filter !== 'strength' && (
                  <View style={styles.strengthQuickBar}>
                    <Pressable
                      onPress={handleStartStrengthWorkout}
                      style={({ pressed }) => [
                        styles.strengthStartPill,
                        pressed && styles.pressed,
                      ]}>
                      <SymbolView
                        name={{ ios: 'plus.circle.fill', android: 'add_circle', web: 'add_circle' }}
                        size={15}
                        tintColor={FitnessColors.background}
                      />
                      <Text style={styles.strengthStartPillText}>Krafttraining starten</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleOpenExerciseLibrary}
                      style={({ pressed }) => [
                        styles.strengthToolPill,
                        pressed && styles.pressed,
                      ]}>
                      <Text style={styles.strengthToolPillText}>Übungen</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleOpenStrengthTemplates}
                      style={({ pressed }) => [
                        styles.strengthToolPill,
                        pressed && styles.pressed,
                      ]}>
                      <Text style={styles.strengthToolPillText}>Vorlagen</Text>
                    </Pressable>
                  </View>
                )}

                {/* Kategorie-Filter */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.filterRow}>
                  {filterOptions.map((opt) => {
                    const active = filter === opt.id;
                    return (
                      <Pressable
                        key={opt.id}
                        onPress={() => handleSelectFilter(opt.id)}
                        style={({ pressed }) => [
                          styles.filterPill,
                          active && styles.filterPillActive,
                          pressed && styles.pressed,
                        ]}>
                        <Text
                          style={[
                            styles.filterLabel,
                            active && styles.filterLabelActive,
                          ]}>
                          {opt.label}
                        </Text>
                        <Text
                          style={[
                            styles.filterCount,
                            active && styles.filterCountActive,
                          ]}>
                          {opt.count}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {filter === 'strength' ? (
                  <>
                    {/* Zeitraum-Umschalter auch fuer Krafttraining */}
                    <View style={styles.periodSwitcher}>
                      {PERIOD_OPTIONS.map((opt) => {
                        const active = period === opt.id;
                        return (
                          <Pressable
                            key={opt.id}
                            onPress={() => handleSelectPeriod(opt.id)}
                            style={({ pressed }) => [
                              styles.periodSegment,
                              active && styles.periodSegmentActive,
                              pressed && styles.pressed,
                            ]}>
                            <Text
                              style={[
                                styles.periodSegmentText,
                                active && styles.periodSegmentTextActive,
                              ]}>
                              {opt.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    <StrengthOverviewSection
                      entries={periodStrengthEntries}
                      summary={strengthSummary}
                      periodBadge={activePeriodBadge}
                      isLoading={isStrengthLoading}
                      errorMessage={strengthErrorMessage}
                      onRetry={() => void loadStrengthData()}
                      onStartWorkout={handleStartStrengthWorkout}
                      onOpenLibrary={handleOpenExerciseLibrary}
                      onOpenTemplates={handleOpenStrengthTemplates}
                      onPressEntry={handleOpenStrengthEntry}
                    />
                  </>
                ) : (
                  <>
                    {(isConnected || activities.length > 0) && (
                      <DashboardCard
                        title="Trainingsübersicht"
                        accentColor={FitnessColors.recoveryGreen}
                        badgeText={activePeriodBadge}
                        badgeColor={FitnessColors.recoveryGreen}
                        badgeBackground={FitnessColors.recoveryGreenSoft}>
                        {/* Zeitraum-Umschalter */}
                        <View style={styles.periodSwitcher}>
                          {PERIOD_OPTIONS.map((opt) => {
                            const active = period === opt.id;
                            return (
                              <Pressable
                                key={opt.id}
                                onPress={() => handleSelectPeriod(opt.id)}
                                style={({ pressed }) => [
                                  styles.periodSegment,
                                  active && styles.periodSegmentActive,
                                  pressed && styles.pressed,
                                ]}>
                                <Text
                                  style={[
                                    styles.periodSegmentText,
                                    active && styles.periodSegmentTextActive,
                                  ]}>
                                  {opt.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>

                        <View style={styles.kpiGrid}>
                          <View style={styles.kpiTile}>
                            <Text style={styles.kpiLabel}>EINHEITEN</Text>
                            <Text style={styles.kpiValue}>{summary.count}</Text>
                          </View>
                          <View style={styles.kpiTile}>
                            <Text style={styles.kpiLabel}>GESAMTDAUER</Text>
                            <Text
                              style={[
                                styles.kpiValue,
                                summary.durationText === '—' && styles.mutedValue,
                              ]}>
                              {summary.durationText}
                            </Text>
                          </View>
                          <View style={styles.kpiTile}>
                            <Text style={styles.kpiLabel}>GESAMTDISTANZ</Text>
                            <Text
                              style={[
                                styles.kpiValue,
                                summary.distanceText !== '—'
                                  ? { color: FitnessColors.recoveryGreen }
                                  : styles.mutedValue,
                              ]}>
                              {summary.distanceText}
                            </Text>
                          </View>
                          <View style={styles.kpiTile}>
                            <Text style={styles.kpiLabel}>
                              {filter === 'running' ? 'Ø LAUFPACE' : 'HÖHENMETER'}
                            </Text>
                            <Text
                              style={[
                                styles.kpiValue,
                                (filter === 'running'
                                  ? summary.avgRunPaceText === '—'
                                  : summary.elevationText === '—') && styles.mutedValue,
                              ]}>
                              {filter === 'running' ? summary.avgRunPaceText : summary.elevationText}
                            </Text>
                          </View>
                        </View>
                      </DashboardCard>
                    )}

                    {/* Manuelle & getrennte Krafttrainings im "Alle"-Filter (ohne Duplikate) */}
                    {filter === 'all' && standaloneStrengthEntries.length > 0 && (
                      <View style={styles.listSection}>
                        <View style={styles.listHeaderRow}>
                          <Text style={styles.sectionTitle}>MANUELLE KRAFTTRAININGS</Text>
                          <Text style={styles.sectionCount}>
                            {standaloneStrengthEntries.length}{' '}
                            {standaloneStrengthEntries.length === 1 ? 'Einheit' : 'Einheiten'}
                          </Text>
                        </View>
                        {standaloneStrengthEntries.slice(0, 5).map((entry) => (
                          <StrengthWorkoutCard
                            key={entry.id}
                            entry={entry}
                            onPress={handleOpenStrengthEntry}
                          />
                        ))}
                      </View>
                    )}

                    {/* Chronologische Trainingsliste */}
                    {(isConnected || activities.length > 0) && (
                      <View style={styles.listSection}>
                        <View style={styles.listHeaderRow}>
                          <Text style={styles.sectionTitle}>AKTIVITÄTEN</Text>
                          <Text style={styles.sectionCount}>
                            {filteredActivities.length}{' '}
                            {filteredActivities.length === 1 ? 'Einheit' : 'Einheiten'} · Tippen für
                            Details
                          </Text>
                        </View>

                        {filteredActivities.length === 0 ? (
                          <View style={styles.emptyListCard}>
                            <Text style={styles.emptyListTitle}>
                              Keine Trainings in dieser Kategorie
                            </Text>
                            <Text style={styles.emptyListText}>
                              {activities.length === 0
                                ? 'Tippe oben auf „Sync“, um deine Strava-Aktivitäten der letzten 12 Monate abzurufen.'
                                : 'Für den gewählten Filter sind aktuell keine importierten Einheiten vorhanden.'}
                            </Text>
                          </View>
                        ) : (
                          <>
                            {groupedVisibleActivities.map((group) => (
                              <View key={group.monthKey} style={styles.monthGroup}>
                                <View style={styles.monthHeaderRow}>
                                  <Text style={styles.monthLabel}>
                                    {group.label.toUpperCase()}
                                  </Text>
                                  <Text style={styles.monthMeta}>
                                    {group.count} {group.count === 1 ? 'Einheit' : 'Einheiten'}
                                    {group.distanceText ? ` · ${group.distanceText}` : ''}
                                  </Text>
                                </View>

                                {group.activities.map((activity) => (
                                  <ActivityListItem
                                    key={activity.id}
                                    activity={activity}
                                    onPress={handleOpenActivity}
                                  />
                                ))}
                              </View>
                            ))}

                            {visibleActivities.length < filteredActivities.length && (
                              <Pressable
                                onPress={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                                style={({ pressed }) => [
                                  styles.loadMoreButton,
                                  pressed && styles.pressed,
                                ]}>
                                <Text style={styles.loadMoreText}>
                                  Weitere Aktivitäten anzeigen (
                                  {filteredActivities.length - visibleActivities.length} verbleibend)
                                </Text>
                              </Pressable>
                            )}
                          </>
                        )}
                      </View>
                    )}
                  </>
                )}
              </>
            )}

            {/* Sinnvoller leerer Zustand bei nicht verbundener Strava-Verbindung */}
            {!isConnected &&
              activities.length === 0 &&
              mergedStrengthEntries.length === 0 &&
              filter !== 'strength' &&
              !isInitialLoading && (
              <View style={styles.emptyStateCard}>
                <View style={styles.emptyIconCircle}>
                  <SymbolView
                    name={{ ios: 'figure.run', android: 'directions_run', web: 'directions_run' }}
                    size={26}
                    tintColor={FitnessColors.recoveryGreen}
                  />
                </View>
                <Text style={styles.emptyStateTitle}>Noch keine Trainings importiert</Text>
                <Text style={styles.emptyStateDesc}>
                  Sobald du Strava oben verbindest, importiert My Performance automatisch deine
                  Läufe, Krafttrainings und weiteren Aktivitäten der letzten 12 Monate – ohne
                  Duplikate und getrennt von deinen Amazfit-Gesundheitsdaten.
                </Text>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  root: {
    flex: 1,
    backgroundColor: FitnessColors.background,
  },
  scrollView: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    gap: FitnessSpacing.lg,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  pageHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 12,
  },
  pageHeader: {
    gap: 3,
    flex: 1,
  },
  pageHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
    color: FitnessColors.textMuted,
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: '900',
    letterSpacing: -0.4,
    color: FitnessColors.textPrimary,
  },
  quickSyncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  quickSyncText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  compactStravaStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  compactStravaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  compactStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  compactStravaTextWrap: {
    flex: 1,
    gap: 2,
  },
  compactStravaTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  compactStravaSub: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  manageButton: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  manageButtonText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  inlineLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  inlineLoadingText: {
    fontSize: 13,
    color: FitnessColors.textSecondary,
  },
  connectedWrap: {
    gap: FitnessSpacing.md,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stravaIconBox: {
    width: 42,
    height: 42,
    borderRadius: FitnessRadius.md,
    backgroundColor: 'rgba(255, 138, 91, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountMeta: {
    flex: 1,
    gap: 2,
  },
  accountName: {
    fontSize: 16,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  accountSub: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  syncMetaRow: {
    flexDirection: 'row',
    gap: 10,
  },
  syncMetaBox: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  syncMetaLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  syncMetaValue: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  syncButton: {
    flex: 1.4,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  syncButtonText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  disconnectButton: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    paddingVertical: 12,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disconnectButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.recoveryRed,
  },
  backfillButton: {
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(92, 168, 255, 0.35)',
    paddingVertical: 11,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  backfillButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  disconnectedWrap: {
    gap: FitnessSpacing.md,
  },
  emptyDesc: {
    fontSize: 13,
    lineHeight: 20,
    color: FitnessColors.textSecondary,
  },
  scopeToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  scopeTextWrap: {
    flex: 1,
    gap: 3,
  },
  scopeTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  scopeHint: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
  },
  connectButton: {
    backgroundColor: '#FC4C02',
    borderRadius: FitnessRadius.md,
    paddingVertical: 13,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  connectButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  primaryButton: {
    marginTop: 12,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  pressed: {
    opacity: 0.78,
  },
  infoBox: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  infoText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textPrimary,
    fontWeight: '600',
  },
  errorBox: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 3,
  },
  errorTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.recoveryRed,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textPrimary,
  },
  periodSwitcher: {
    flexDirection: 'row',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 3,
    gap: 4,
    marginBottom: 12,
  },
  periodSegment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: FitnessRadius.sm,
  },
  periodSegmentActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  periodSegmentText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  periodSegmentTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 4,
  },
  kpiLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  kpiValue: {
    fontSize: 20,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  mutedValue: {
    color: FitnessColors.textMuted,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  filterPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  filterLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  filterLabelActive: {
    color: FitnessColors.textPrimary,
  },
  filterCount: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  filterCountActive: {
    color: FitnessColors.recoveryGreen,
  },
  listSection: {
    gap: 14,
  },
  listHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
    color: FitnessColors.textMuted,
  },
  sectionCount: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  monthGroup: {
    gap: 10,
  },
  monthHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingTop: 2,
  },
  monthLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: FitnessColors.textSecondary,
  },
  monthMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  emptyListCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.xl,
    gap: 6,
  },
  emptyListTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  emptyListText: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
  },
  loadMoreButton: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    paddingVertical: 13,
    alignItems: 'center',
  },
  loadMoreText: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
  },
  emptyStateCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.xl,
    alignItems: 'center',
    gap: 10,
  },
  emptyIconCircle: {
    width: 54,
    height: 54,
    borderRadius: FitnessRadius.lg,
    backgroundColor: FitnessColors.recoveryGreenSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyStateTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    textAlign: 'center',
  },
  emptyStateDesc: {
    fontSize: 13,
    lineHeight: 20,
    color: FitnessColors.textSecondary,
    textAlign: 'center',
  },
  strengthQuickBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  strengthStartPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  strengthStartPillText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  strengthToolPill: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  strengthToolPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
}));
