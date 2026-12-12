import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CompactSyncStrip } from '@/components/dashboard/compact-sync-strip';
import {
  HrvEntryModal,
  type HrvModalMode,
} from '@/components/dashboard/hrv-entry-modal';
import {
  DashboardActivityBentoCard,
  DashboardRecoveryQuickCard,
  DashboardSleepCompactCard,
  DashboardVitalsBentoCard,
  DashboardVo2LoadCard,
  DashboardWeekComparisonCard,
  DashboardWeeklyTrainingCard,
} from '@/components/dashboard/premium-dashboard-cards';
import { RecommendationCard } from '@/components/dashboard/recommendation-card';
import { RecoveryCheckInModal } from '@/components/dashboard/recovery-checkin-modal';
import { TopRingsOverview } from '@/components/dashboard/top-rings-overview';
import { SettingsButton } from '@/components/settings-button';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useAuth } from '@/context/auth-context';
import { useRecoveryData } from '@/context/recovery-data-context';
import { useSync } from '@/context/sync-context';
import { useAppTheme, createThemedStyles } from '@/context/theme-context';
import {
  buildCurrentWeekTrainingSummary,
  buildDashboardSparklines,
  buildWeekOverWeekComparison,
} from '@/data/dashboard-summary-analytics';
import {
  buildDemoDashboardViewModel,
  buildLiveDashboardViewModel,
} from '@/data/dashboard-viewmodel';
import { DASHBOARD_DATA, getFormattedGermanDate } from '@/data/mock-dashboard';
import { buildDashboardRecoveryRingData } from '@/data/recovery-viewmodel';
import {
  fetchActiveAdaptivePlan,
  type ActiveAdaptivePlanBundle,
} from '@/services/running-coach';
import {
  getStravaConnectionStatus,
  getTodayIsoVienna,
  type StravaConnectionStatus,
} from '@/services/strava';

export default function DashboardScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { resolvedScheme } = useAppTheme();
  const { session, isDemoMode, signOut, exitDemoMode } = useAuth();
  const {
    syncStatus,
    lastSyncedAt,
    lastSyncError,
    syncRevision,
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
  } = useSync();
  const {
    referenceDate: todayIso,
    healthRows: rows,
    hrvDataset,
    hrvMigrationPending,
    stravaActivities: recentStravaActivities,
    checkInRows,
    viewModel: recoveryViewModel,
    hasLoadedOnce: hasRecoveryLoadedOnce,
    isInitialLoading: isRecoveryInitialLoading,
    errorMessage: recoveryErrorMessage,
    applyHrvMutation,
    applyRecoveryCheckIn,
    refreshRecoveryData,
  } = useRecoveryData();
  const [liveTodayIso, setLiveTodayIso] = useState<string>(() => getTodayIsoVienna());
  const effectiveTodayIso = liveTodayIso || todayIso;
  const dateLabel = useMemo(() => {
    void effectiveTodayIso;
    return getFormattedGermanDate();
  }, [effectiveTodayIso]);

  const [stravaStatus, setStravaStatus] = useState<StravaConnectionStatus | null>(null);
  const [activeCoachPlan, setActiveCoachPlan] = useState<ActiveAdaptivePlanBundle | null>(null);
  const [hrvModalVisible, setHrvModalVisible] = useState(false);
  const [hrvModalMode, setHrvModalMode] = useState<HrvModalMode>('daily');
  const [hrvModalDate, setHrvModalDate] = useState<string | undefined>(undefined);

  const [checkInModalVisible, setCheckInModalVisible] = useState(false);
  const [checkInModalDate, setCheckInModalDate] = useState<string>(todayIso);

  const [isRefreshing, setIsRefreshing] = useState(false);
  const extrasLoadedAtRef = useRef<number>(0);

  const loadDashboardExtras = useCallback(
    async (options?: { force?: boolean }) => {
      if (!session || isDemoMode) {
        setStravaStatus(null);
        setActiveCoachPlan(null);
        extrasLoadedAtRef.current = 0;
        return;
      }

      if (!options?.force && Date.now() - extrasLoadedAtRef.current < 15_000) {
        return;
      }

      const [stravaStatusRes, activePlanRes] = await Promise.allSettled([
        getStravaConnectionStatus(),
        fetchActiveAdaptivePlan(session.user.id),
      ]);

      if (stravaStatusRes.status === 'fulfilled') {
        setStravaStatus(stravaStatusRes.value);
      }

      if (activePlanRes.status === 'fulfilled') {
        setActiveCoachPlan(activePlanRes.value);
      }

      extrasLoadedAtRef.current = Date.now();
    },
    [session, isDemoMode]
  );

  const loadDashboardData = useCallback(
    async (mode: 'initial' | 'refresh' | 'silent', options?: { force?: boolean }) => {
      if (!session || isDemoMode) {
        setStravaStatus(null);
        setActiveCoachPlan(null);
        setIsRefreshing(false);
        return;
      }

      if (mode === 'refresh') {
        setIsRefreshing(true);
      }

      try {
        await Promise.allSettled([
          refreshRecoveryData(mode, {
            force: options?.force ?? mode === 'refresh',
            minAgeMs: mode === 'silent' && !options?.force ? 15_000 : 0,
          }),
          loadDashboardExtras({ force: options?.force ?? mode === 'refresh' }),
        ]);
      } finally {
        if (mode === 'refresh') {
          setIsRefreshing(false);
        }
      }
    },
    [session, isDemoMode, refreshRecoveryData, loadDashboardExtras]
  );

  const handleManualRefresh = useCallback(async () => {
    if (!session || isDemoMode) return;
    setIsRefreshing(true);
    try {
      await Promise.allSettled([
        triggerAmazfitSync({ waitForWatch: false }),
        triggerSync({ manual: true }),
      ]);
      await loadDashboardData('silent', { force: true });
    } finally {
      setIsRefreshing(false);
    }
  }, [session, isDemoMode, triggerAmazfitSync, triggerSync, loadDashboardData]);

  useFocusEffect(
    useCallback(() => {
      const currentVienna = getTodayIsoVienna();
      setLiveTodayIso((prev) => (prev !== currentVienna ? currentVienna : prev));
      if (!session || isDemoMode) {
        void loadDashboardExtras();
        return;
      }
      void loadDashboardData(hasRecoveryLoadedOnce ? 'silent' : 'initial');
    }, [session, isDemoMode, hasRecoveryLoadedOnce, loadDashboardData, loadDashboardExtras])
  );

  // Tageswechsel ueber Mitternacht (Europe/Vienna) & Rueckkehr in den Vordergrund erkennen
  useEffect(() => {
    const syncViennaDay = (forceRefreshOnForeground = false) => {
      const currentVienna = getTodayIsoVienna();
      setLiveTodayIso((prev) => {
        const dayChanged = prev !== currentVienna;
        if ((dayChanged || forceRefreshOnForeground) && session && !isDemoMode) {
          void loadDashboardData('silent', { force: dayChanged });
        }
        return dayChanged ? currentVienna : prev;
      });
    };

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncViennaDay(true);
      }
    });

    const intervalId = setInterval(() => {
      syncViennaDay(false);
    }, 30_000);

    return () => {
      appStateSub.remove();
      clearInterval(intervalId);
    };
  }, [session, isDemoMode, loadDashboardData]);

  useEffect(() => {
    if ((syncRevision > 0 || amazfitRevision > 0) && session && !isDemoMode) {
      const timer = setTimeout(() => {
        void loadDashboardExtras({ force: true });
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [syncRevision, amazfitRevision, session, isDemoMode, loadDashboardExtras]);

  const latestStravaActivity = recentStravaActivities[0] ?? null;
  const recoveryHero = recoveryViewModel?.hero ?? null;

  const viewModel = useMemo(() => {
    void resolvedScheme;
    if (isDemoMode || !session) {
      return buildDemoDashboardViewModel('today');
    }
    return buildLiveDashboardViewModel(
      rows,
      'today',
      {
        status: stravaStatus,
        latestActivity: latestStravaActivity,
      },
      activeCoachPlan,
      recoveryHero,
      effectiveTodayIso
    );
  }, [
    resolvedScheme,
    isDemoMode,
    session,
    rows,
    stravaStatus,
    latestStravaActivity,
    activeCoachPlan,
    recoveryHero,
    effectiveTodayIso,
  ]);

  const recoveryRing = useMemo(() => {
    void resolvedScheme;
    return buildDashboardRecoveryRingData(recoveryHero, {
      isLoading: isRecoveryInitialLoading && !hasRecoveryLoadedOnce,
      errorMessage: recoveryErrorMessage,
      isDemoMode: !session || isDemoMode,
    });
  }, [
    resolvedScheme,
    recoveryHero,
    isRecoveryInitialLoading,
    hasRecoveryLoadedOnce,
    recoveryErrorMessage,
    session,
    isDemoMode,
  ]);

  const currentWeekTraining = useMemo(
    () => buildCurrentWeekTrainingSummary(recentStravaActivities, todayIso),
    [recentStravaActivities, todayIso]
  );

  const weekComparison = useMemo(
    () => buildWeekOverWeekComparison(rows, recentStravaActivities, todayIso),
    [rows, recentStravaActivities, todayIso]
  );

  const sparklines = useMemo(
    () => buildDashboardSparklines(rows, todayIso),
    [rows, todayIso]
  );

  const todayCheckInRow = useMemo(
    () => checkInRows.find((r) => r.metric_date === todayIso) ?? null,
    [checkInRows, todayIso]
  );

  const modalExistingCheckIn = useMemo(
    () => checkInRows.find((r) => r.metric_date === checkInModalDate) ?? null,
    [checkInRows, checkInModalDate]
  );

  const isInitialLoading = Boolean(
    session && !isDemoMode && isRecoveryInitialLoading && !hasRecoveryLoadedOnce
  );
  const errorMessage = recoveryErrorMessage;

  const isLive = viewModel.mode === 'live';
  const isDemo = viewModel.mode === 'demo';
  const dotColor = isLive
    ? FitnessColors.recoveryGreen
    : isDemo
      ? FitnessColors.recoveryYellow
      : FitnessColors.textMuted;

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.contentContainer,
          {
            paddingTop: insets.top + (Platform.OS === 'web' ? 24 : 12),
            paddingBottom: insets.bottom + 104,
          },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleManualRefresh}
            tintColor={FitnessColors.recoveryGreen}
            colors={[FitnessColors.recoveryGreen]}
          />
        }
        showsVerticalScrollIndicator={false}>
        {/* 1. Brand & Account Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.dateText}>{dateLabel}</Text>
            <View style={styles.brandRow}>
              <View style={styles.brandMark}>
                <View style={styles.brandMarkInner} />
              </View>
              <Text style={styles.brandTitle}>{DASHBOARD_DATA.appTitle}</Text>
            </View>
          </View>

          <View style={styles.headerActions}>
            <View
              style={[
                styles.modePill,
                isLive && styles.modePillLive,
                isDemo && styles.modePillDemo,
              ]}>
              <View style={[styles.modeDot, { backgroundColor: dotColor }]} />
              <Text
                style={[
                  styles.modeText,
                  isLive && { color: FitnessColors.recoveryGreen },
                  isDemo && { color: FitnessColors.recoveryYellow },
                ]}>
                {viewModel.dataSourceLabel}
              </Text>
            </View>

            {session ? (
              <Pressable
                onPress={signOut}
                accessibilityLabel="Abmelden"
                style={({ pressed }) => [styles.authButton, pressed && styles.pressed]}>
                <SymbolView
                  name={{
                    ios: 'rectangle.portrait.and.arrow.right',
                    android: 'logout',
                    web: 'logout',
                  }}
                  size={14}
                  tintColor={FitnessColors.textSecondary}
                />
                <Text style={styles.authButtonText}>Logout</Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={exitDemoMode}
                style={({ pressed }) => [styles.authButton, pressed && styles.pressed]}>
                <Text style={styles.authButtonText}>Login</Text>
              </Pressable>
            )}
            <SettingsButton />
          </View>
        </View>

        {/* 2. Tagesuebersicht: 3 SVG-Ringe (SCHLAF · RECOVERY · BELASTUNG) + Kernwerte */}
        <TopRingsOverview
          rings={viewModel.topRings}
          overview={viewModel.dailyOverview}
          recoveryRing={recoveryRing}
          onPressRecovery={() => router.navigate('/recovery')}
        />

        {/* 3. Kompakte Synchronisierungsanzeige (Balance 2 + Strava, aufklappbar) */}
        {session && !isDemo ? (
          <CompactSyncStrip
            syncStatus={syncStatus}
            lastSyncedAt={lastSyncedAt}
            lastSyncError={lastSyncError}
            amazfitStatus={amazfitStatus}
            amazfitStepIndex={amazfitStepIndex}
            amazfitStepLabel={amazfitStepLabel}
            amazfitWaitSecondsLeft={amazfitWaitSecondsLeft}
            amazfitState={amazfitState}
            amazfitLastError={amazfitLastError}
            amazfitCoachNotice={amazfitCoachNotice}
            isAmazfitSyncing={isAmazfitSyncing}
            onSyncAmazfitNow={() => {
              void triggerAmazfitSync({ waitForWatch: false });
            }}
            onWaitForWatch={() => {
              void triggerAmazfitSync({ waitForWatch: true });
            }}
            onCancelWait={cancelAmazfitWait}
          />
        ) : (
          <View style={styles.demoStrip}>
            <Text style={styles.demoStripText} numberOfLines={2}>
              {viewModel.syncSubtitle}
            </Text>
            <Pressable
              onPress={exitDemoMode}
              style={({ pressed }) => [styles.demoLoginCta, pressed && styles.pressed]}>
              <Text style={styles.demoLoginCtaText}>Anmelden</Text>
            </Pressable>
          </View>
        )}

        {/* Fehleranzeige */}
        {errorMessage && (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Daten konnten nicht geladen werden</Text>
            <Text style={styles.errorText}>{errorMessage}</Text>
            <Pressable
              onPress={() => loadDashboardData('refresh')}
              style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}>
              <Text style={styles.retryButtonText}>Erneut versuchen</Text>
            </Pressable>
          </View>
        )}

        {/* Initialer Ladezustand */}
        {isInitialLoading ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color={FitnessColors.recoveryGreen} />
            <Text style={styles.loadingTitle}>Gesundheitsdaten werden geladen…</Text>
            <Text style={styles.loadingSub}>
              Verbinde mit Supabase (Amazfit, HRV &amp; Strava)
            </Text>
          </View>
        ) : (
          <>
            {/* 4. Recovery & Check-in Schnellzugriff */}
            <DashboardRecoveryQuickCard
              hero={recoveryHero}
              todayCheckIn={todayCheckInRow}
              isDemo={isDemo}
              onOpenRecovery={() => router.navigate('/recovery')}
              onOpenCheckIn={() => {
                setCheckInModalDate(todayIso);
                setCheckInModalVisible(true);
              }}
            />

            {/* 5. Trainingsuebersicht aktuelle Woche + Letzte Aktivitaet (direkt klickbar) */}
            <DashboardWeeklyTrainingCard
              week={currentWeekTraining}
              latestActivity={latestStravaActivity}
              isStravaConnected={Boolean(stravaStatus?.is_connected)}
            />

            {/* 6. Schlafuebersicht */}
            <DashboardSleepCompactCard
              data={viewModel.sleep}
              sparkline={sparklines.sleep7d}
            />

            {/* 7. Herzfrequenz, Ruhepuls & HRV */}
            <DashboardVitalsBentoCard
              data={viewModel.heartRate}
              hrvDataset={hrvDataset}
              sparkline={sparklines.restingHr7d}
              onOpenHrvModal={() => {
                setHrvModalMode('daily');
                setHrvModalDate(todayIso);
                setHrvModalVisible(true);
              }}
            />

            {/* 8. Schritte & Kalorien */}
            <DashboardActivityBentoCard
              data={viewModel.activity}
              stepsBars={sparklines.steps7d}
            />

            {/* 9. VO2max & Trainingsbelastung */}
            <DashboardVo2LoadCard
              vo2Max={sparklines.latestVo2Max ?? viewModel.training.vo2Max}
              vo2MaxDateLabel={sparklines.latestVo2MaxDateLabel}
              vo2MaxDelta30d={sparklines.vo2MaxDelta30d}
              vo2MaxSparkline={sparklines.vo2Max30d}
              trainingLoad={viewModel.training.trainingLoad}
              fullRecoveryTimeRaw={viewModel.training.fullRecoveryTimeRaw}
            />

            {/* 10. Wochenvergleich (nur wenn genuegend echte Daten vorliegen) */}
            {!isDemo && <DashboardWeekComparisonCard comparison={weekComparison} />}

            {/* 11. Bestehende KI-Laufcoach Tagesempfehlung (unveraendert) */}
            <RecommendationCard data={viewModel.recommendation} />
          </>
        )}
      </ScrollView>

      <HrvEntryModal
        visible={hrvModalVisible}
        initialMode={hrvModalMode}
        initialDate={hrvModalDate}
        dataset={hrvDataset}
        isDemoMode={isDemo}
        migrationPending={hrvMigrationPending}
        onClose={() => setHrvModalVisible(false)}
        onChanged={async (mutation) => {
          if (mutation) {
            applyHrvMutation(mutation);
          }
          await refreshRecoveryData('silent', { force: true });
        }}
      />

      <RecoveryCheckInModal
        visible={checkInModalVisible}
        metricDate={checkInModalDate}
        existingEntry={modalExistingCheckIn}
        isDemoMode={isDemo}
        onClose={() => setCheckInModalVisible(false)}
        onSaved={async (savedEntry) => {
          if (savedEntry) {
            applyRecoveryCheckIn(savedEntry);
          }
          await refreshRecoveryData('silent', { force: true });
        }}
      />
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
  contentContainer: {
    paddingHorizontal: 18,
    gap: FitnessSpacing.md + 2,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerLeft: {
    gap: 3,
    flexShrink: 1,
  },
  dateText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.5,
    color: FitnessColors.textMuted,
    textTransform: 'uppercase',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandMark: {
    width: 14,
    height: 14,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: FitnessColors.recoveryGreen,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandMarkInner: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: FitnessColors.recoveryGreen,
  },
  brandTitle: {
    fontSize: 21,
    fontWeight: '900',
    letterSpacing: 0.3,
    color: FitnessColors.textPrimary,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: FitnessRadius.pill,
  },
  modePillLive: {
    borderColor: FitnessColors.recoveryGreenBorder,
    backgroundColor: FitnessColors.recoveryGreenSoft,
  },
  modePillDemo: {
    borderColor: 'rgba(245, 183, 49, 0.35)',
    backgroundColor: FitnessColors.recoveryYellowSoft,
  },
  modeDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  modeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: FitnessColors.textPrimary,
  },
  authButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: FitnessRadius.pill,
  },
  authButtonText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  pressed: {
    opacity: 0.75,
  },
  demoStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  demoStripText: {
    flex: 1,
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  demoLoginCta: {
    backgroundColor: FitnessColors.recoveryYellow,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: FitnessRadius.pill,
  },
  demoLoginCtaText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  loadingCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingVertical: 40,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 10,
  },
  loadingTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    marginTop: 4,
  },
  loadingSub: {
    fontSize: 12,
    color: FitnessColors.textMuted,
  },
  errorCard: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.lg,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.38)',
    padding: FitnessSpacing.lg,
    gap: 8,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.recoveryRed,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textPrimary,
  },
  retryButton: {
    alignSelf: 'flex-start',
    backgroundColor: FitnessColors.recoveryRed,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: FitnessRadius.md,
    marginTop: 4,
  },
  retryButtonText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
}));
