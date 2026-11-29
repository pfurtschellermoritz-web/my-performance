import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import { ActivityListItem } from '@/components/training/activity-list-item';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useAuth } from '@/context/auth-context';
import { useSync } from '@/context/sync-context';
import {
  disconnectStrava,
  fetchStravaActivities,
  formatDistanceKmShort,
  formatShortDateTime,
  formatStravaSyncSuccessMessage,
  formatTotalDurationSummary,
  getStravaConnectionStatus,
  startStravaOAuth,
  translateStravaOAuthReason,
  type StravaActivityCategory,
  type StravaActivityRow,
  type StravaConnectionStatus,
} from '@/services/strava';

type ActivityFilter = 'all' | StravaActivityCategory;

const PAGE_SIZE = 25;

export default function TrainingScreen() {
  const insets = useSafeAreaInsets();
  const { session, isDemoMode, exitDemoMode } = useAuth();
  const { syncRevision, isSyncing: isGlobalSyncing, triggerSync } = useSync();

  const [status, setStatus] = useState<StravaConnectionStatus | null>(null);
  const [activities, setActivities] = useState<StravaActivityRow[]>([]);
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [includePrivate, setIncludePrivate] = useState(false);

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

  const loadTrainingData = useCallback(
    async (mode: 'initial' | 'refresh') => {
      if (!session || isDemoMode) {
        setStatus(null);
        setActivities([]);
        setIsInitialLoading(false);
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
        const [connStatus, loadedActivities] = await Promise.all([
          getStravaConnectionStatus(),
          fetchStravaActivities({ limit: 500 }),
        ]);
        setStatus(connStatus);
        setActivities(loadedActivities);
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
    [session, isDemoMode]
  );

  useEffect(() => {
    loadTrainingData('initial');
  }, [loadTrainingData]);

  // Nach automatischer oder Dashboard-Synchronisierung Trainingsliste automatisch auffrischen
  useEffect(() => {
    if (syncRevision > 0 && session && !isDemoMode) {
      loadTrainingData('refresh');
    }
  }, [syncRevision, session, isDemoMode, loadTrainingData]);

  // Bei Filterwechsel die sichtbare Liste sauber auf den Anfang setzen
  const handleSelectFilter = (next: ActivityFilter) => {
    setFilter(next);
    setVisibleLimit(PAGE_SIZE);
  };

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
      performDisconnect();
      return;
    }

    Alert.alert(
      'Strava trennen?',
      'Deine Strava-Zugangsdaten werden serverseitig gelöscht. Bereits importierte Trainings bleiben in deiner Übersicht erhalten.',
      [
        { text: 'Abbrechen', style: 'cancel' },
        { text: 'Trennen', style: 'destructive', onPress: performDisconnect },
      ]
    );
  };

  // Zähler je Kategorie aus den tatsächlich importierten Aktivitäten
  const categoryCounts = useMemo(() => {
    let running = 0;
    let strength = 0;
    let other = 0;
    for (const act of activities) {
      if (act.activity_category === 'running') running++;
      else if (act.activity_category === 'strength') strength++;
      else other++;
    }
    return { all: activities.length, running, strength, other };
  }, [activities]);

  const filteredActivities = useMemo(() => {
    if (filter === 'all') return activities;
    return activities.filter((act) => act.activity_category === filter);
  }, [activities, filter]);

  // Echte Kennzahlen ausschließlich aus den tatsächlich importierten Aktivitäten (je aktivem Filter)
  const summary = useMemo(() => {
    const count = filteredActivities.length;
    let totalDurationSec = 0;
    let totalDistanceM = 0;
    let distanceActivityCount = 0;
    let totalElevationM = 0;
    let elevationActivityCount = 0;

    for (const act of filteredActivities) {
      totalDurationSec += Math.max(0, Number(act.moving_time_sec) || 0);

      // Distanz & Höhenmeter nur für passende (Nicht-Krafttraining) Aktivitäten mit echten Werten
      if (act.activity_category !== 'strength') {
        const dist = Number(act.distance_m) || 0;
        if (dist > 0) {
          totalDistanceM += dist;
          distanceActivityCount++;
        }
        const elev = Number(act.total_elevation_gain_m) || 0;
        if (elev > 0) {
          totalElevationM += elev;
          elevationActivityCount++;
        }
      }
    }

    return {
      count,
      durationText: count > 0 ? formatTotalDurationSummary(totalDurationSec) : '–',
      distanceText:
        distanceActivityCount > 0 ? formatDistanceKmShort(totalDistanceM) : '–',
      elevationText:
        elevationActivityCount > 0
          ? `${Math.round(totalElevationM).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} hm`
          : '–',
    };
  }, [filteredActivities]);

  const visibleActivities = useMemo(
    () => filteredActivities.slice(0, visibleLimit),
    [filteredActivities, visibleLimit]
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
        text: 'VERBUNDEN',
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

  const filterOptions: { id: ActivityFilter; label: string; count: number }[] = [
    { id: 'all', label: 'Alle', count: categoryCounts.all },
    { id: 'running', label: 'Laufen', count: categoryCounts.running },
    { id: 'strength', label: 'Kraft / Gym', count: categoryCounts.strength },
    { id: 'other', label: 'Sonstige', count: categoryCounts.other },
  ];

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
            tintColor={FitnessColors.trainingBlue}
            colors={[FitnessColors.trainingBlue]}
          />
        }
        showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={styles.pageHeader}>
          <Text style={styles.kicker}>STRAVA TRAININGS-CENTER</Text>
          <Text style={styles.pageTitle}>Training</Text>
        </View>

        {/* Demo-Modus Hinweis */}
        {(!session || isDemoMode) ? (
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
            {/* Verbindungsbereich */}
            <DashboardCard
              title="Strava-Verbindung"
              badgeText={connectionBadge.text}
              badgeColor={connectionBadge.color}
              badgeBackground={connectionBadge.bg}>
              {isInitialLoading ? (
                <View style={styles.inlineLoading}>
                  <ActivityIndicator color={FitnessColors.trainingBlue} />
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
                      onPress={() => handleSync('auto')}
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
                    onPress={handleConnect}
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

            {/* Trainingsübersicht (nur echte importierte Aktivitäten) */}
            {(isConnected || activities.length > 0) && (
              <>
                <DashboardCard
                  title="Trainingsübersicht"
                  badgeText={
                    filter === 'all'
                      ? 'ALLE (12 MON.)'
                      : filter === 'running'
                        ? 'LAUFEN'
                        : filter === 'strength'
                          ? 'KRAFT / GYM'
                          : 'SONSTIGE'
                  }
                  badgeColor={FitnessColors.trainingBlue}
                  badgeBackground={FitnessColors.trainingBlueSoft}>
                  <View style={styles.kpiGrid}>
                    <View style={styles.kpiTile}>
                      <Text style={styles.kpiLabel}>TRAININGS</Text>
                      <Text style={styles.kpiValue}>{summary.count}</Text>
                    </View>
                    <View style={styles.kpiTile}>
                      <Text style={styles.kpiLabel}>GESAMTDAUER</Text>
                      <Text
                        style={[
                          styles.kpiValue,
                          summary.durationText === '–' && styles.mutedValue,
                        ]}>
                        {summary.durationText}
                      </Text>
                    </View>
                    <View style={styles.kpiTile}>
                      <Text style={styles.kpiLabel}>GESAMTDISTANZ</Text>
                      <Text
                        style={[
                          styles.kpiValue,
                          summary.distanceText === '–' && styles.mutedValue,
                        ]}>
                        {summary.distanceText}
                      </Text>
                    </View>
                    <View style={styles.kpiTile}>
                      <Text style={styles.kpiLabel}>HÖHENMETER</Text>
                      <Text
                        style={[
                          styles.kpiValue,
                          summary.elevationText === '–' && styles.mutedValue,
                        ]}>
                        {summary.elevationText}
                      </Text>
                    </View>
                  </View>
                </DashboardCard>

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

                {/* Trainingsliste */}
                <View style={styles.listSection}>
                  <View style={styles.listHeaderRow}>
                    <Text style={styles.sectionTitle}>AKTIVITÄTEN</Text>
                    <Text style={styles.sectionCount}>
                      {filteredActivities.length}{' '}
                      {filteredActivities.length === 1 ? 'Einheit' : 'Einheiten'}
                    </Text>
                  </View>

                  {filteredActivities.length === 0 ? (
                    <View style={styles.emptyListCard}>
                      <Text style={styles.emptyListTitle}>Keine Trainings in dieser Kategorie</Text>
                      <Text style={styles.emptyListText}>
                        {activities.length === 0
                          ? 'Tippe oben auf „Jetzt synchronisieren“, um deine Strava-Aktivitäten der letzten 12 Monate abzurufen.'
                          : 'Für den gewählten Filter sind aktuell keine importierten Einheiten vorhanden.'}
                      </Text>
                    </View>
                  ) : (
                    <>
                      {visibleActivities.map((activity) => (
                        <ActivityListItem key={activity.id} activity={activity} />
                      ))}

                      {visibleActivities.length < filteredActivities.length && (
                        <Pressable
                          onPress={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                          style={({ pressed }) => [
                            styles.loadMoreButton,
                            pressed && styles.pressed,
                          ]}>
                          <Text style={styles.loadMoreText}>
                            Weitere Aktivitäten anzeigen ({filteredActivities.length - visibleActivities.length}{' '}
                            verbleibend)
                          </Text>
                        </Pressable>
                      )}
                    </>
                  )}
                </View>
              </>
            )}

            {/* Sinnvoller leerer Zustand bei nicht verbundener Strava-Verbindung */}
            {!isConnected && activities.length === 0 && !isInitialLoading && (
              <View style={styles.emptyStateCard}>
                <View style={styles.emptyIconCircle}>
                  <SymbolView
                    name={{ ios: 'figure.run', android: 'directions_run', web: 'directions_run' }}
                    size={26}
                    tintColor={FitnessColors.trainingBlue}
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

const styles = StyleSheet.create({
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
  pageHeader: {
    gap: 3,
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
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderColor: FitnessColors.trainingBlue,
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
    color: FitnessColors.trainingBlue,
  },
  listSection: {
    gap: 12,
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
    borderColor: FitnessColors.borderStrong,
    paddingVertical: 13,
    alignItems: 'center',
  },
  loadMoreText: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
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
    backgroundColor: FitnessColors.trainingBlueSoft,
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
});
