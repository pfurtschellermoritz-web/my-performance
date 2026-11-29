import { useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActivityCard } from '@/components/dashboard/activity-card';
import { AmazfitSyncCard } from '@/components/dashboard/amazfit-sync-card';
import { HeartRateCard } from '@/components/dashboard/heart-rate-card';
import {
  TimeRangeSelector,
  type DashboardTimeRange,
} from '@/components/dashboard/metric-charts';
import { PeriodSummaryCard } from '@/components/dashboard/period-summary-card';
import { RecentDaysCard } from '@/components/dashboard/recent-days-card';
import { RecommendationCard } from '@/components/dashboard/recommendation-card';
import { RecoveryCard } from '@/components/dashboard/recovery-card';
import { SleepCard } from '@/components/dashboard/sleep-card';
import { StressSpo2Section } from '@/components/dashboard/stress-spo2-section';
import { TrainingCard } from '@/components/dashboard/training-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useAuth } from '@/context/auth-context';
import { useSync } from '@/context/sync-context';
import {
  buildDemoDashboardViewModel,
  buildLiveDashboardViewModel,
} from '@/data/dashboard-viewmodel';
import { DASHBOARD_DATA, getFormattedGermanDate } from '@/data/mock-dashboard';
import {
  fetchRecentDailyHealthMetrics,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import {
  fetchLatestRunningCoachRecommendations,
  type DailyRecommendationWorkout,
  type RunningCoachRecommendationRow,
} from '@/services/running-coach';
import {
  fetchStravaActivities,
  getStravaConnectionStatus,
  type StravaActivityRow,
  type StravaConnectionStatus,
} from '@/services/strava';
import { formatSyncStatusTime } from '@/services/sync-manager';

export default function DashboardScreen() {
  const insets = useSafeAreaInsets();
  const { session, user, isDemoMode, signOut, exitDemoMode } = useAuth();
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
  const dateLabel = getFormattedGermanDate();

  const [timeRange, setTimeRange] = useState<DashboardTimeRange>('today');
  const [rows, setRows] = useState<DailyHealthMetricRow[]>([]);
  const [stravaStatus, setStravaStatus] = useState<StravaConnectionStatus | null>(null);
  const [latestStravaActivity, setLatestStravaActivity] = useState<StravaActivityRow | null>(null);
  const [coachDaily, setCoachDaily] =
    useState<RunningCoachRecommendationRow<DailyRecommendationWorkout> | null>(null);

  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(Boolean(session));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const hasLoadedOnceRef = useRef(false);

  const loadDashboardData = useCallback(
    async (mode: 'initial' | 'refresh' | 'silent') => {
      if (!session || isDemoMode) {
        setRows([]);
        setStravaStatus(null);
        setLatestStravaActivity(null);
        setCoachDaily(null);
        setIsInitialLoading(false);
        setIsRefreshing(false);
        setErrorMessage(null);
        return;
      }

      if (mode === 'initial') {
        setIsInitialLoading(true);
      } else if (mode === 'refresh') {
        setIsRefreshing(true);
      }
      setErrorMessage(null);

      try {
        // Amazfit-Tagesdaten, Strava-Daten und gespeicherte KI-Empfehlung getrennt & parallel laden
        const [healthRes, stravaStatusRes, latestStravaRes, coachRes] = await Promise.allSettled([
          fetchRecentDailyHealthMetrics(30),
          getStravaConnectionStatus(),
          fetchStravaActivities({ limit: 1 }),
          fetchLatestRunningCoachRecommendations(),
        ]);

        if (healthRes.status === 'fulfilled') {
          setRows(healthRes.value.rows);
        } else {
          const msg =
            healthRes.reason instanceof Error
              ? healthRes.reason.message
              : 'Gesundheitsdaten konnten nicht geladen werden.';
          setErrorMessage(msg);
        }

        if (stravaStatusRes.status === 'fulfilled') {
          setStravaStatus(stravaStatusRes.value);
        }

        if (latestStravaRes.status === 'fulfilled') {
          setLatestStravaActivity(latestStravaRes.value[0] ?? null);
        }

        if (coachRes.status === 'fulfilled') {
          setCoachDaily(coachRes.value.daily);
        }

        hasLoadedOnceRef.current = true;
      } finally {
        setIsInitialLoading(false);
        setIsRefreshing(false);
      }
    },
    [session, isDemoMode]
  );

  // Manueller Pull-to-Refresh: aktualisiert Amazfit-Daten und Strava getrennt & sicher
  // (bei Fehlern bleiben bestehende Gesundheitsdaten vollstaendig sichtbar).
  const handleManualRefresh = useCallback(async () => {
    if (!session || isDemoMode) return;
    setIsRefreshing(true);
    try {
      await Promise.allSettled([
        triggerAmazfitSync({ waitForWatch: false }),
        triggerSync({ manual: true }),
      ]);
      await loadDashboardData('silent');
    } finally {
      setIsRefreshing(false);
    }
  }, [session, isDemoMode, triggerAmazfitSync, triggerSync, loadDashboardData]);

  // Lädt beim ersten Öffnen und aktualisiert still beim Zurückwechseln (z. B. nach Strava-Sync im Training-Tab)
  useFocusEffect(
    useCallback(() => {
      if (!session || isDemoMode) {
        hasLoadedOnceRef.current = false;
        loadDashboardData('silent');
        return;
      }
      loadDashboardData(hasLoadedOnceRef.current ? 'silent' : 'initial');
    }, [session, isDemoMode, loadDashboardData])
  );

  // Nach erfolgreicher Strava- oder Amazfit-Synchronisierung Dashboard automatisch aktualisieren
  useEffect(() => {
    if ((syncRevision > 0 || amazfitRevision > 0) && session && !isDemoMode) {
      loadDashboardData('silent');
    }
  }, [syncRevision, amazfitRevision, session, isDemoMode, loadDashboardData]);

  const viewModel = useMemo(() => {
    if (isDemoMode || !session) {
      return buildDemoDashboardViewModel(timeRange);
    }
    return buildLiveDashboardViewModel(
      rows,
      timeRange,
      {
        status: stravaStatus,
        latestActivity: latestStravaActivity,
      },
      coachDaily
    );
  }, [isDemoMode, session, rows, timeRange, stravaStatus, latestStravaActivity, coachDaily]);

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
        {/* Top Brand & Account Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.dateText}>{dateLabel}</Text>
            <Text style={styles.brandTitle}>{DASHBOARD_DATA.appTitle}</Text>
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
          </View>
        </View>

        {/* Data Source & Sync Info Bar */}
        <View style={[styles.infoBar, isDemo && styles.infoBarDemo]}>
          <View style={styles.infoBarTextWrap}>
            <Text style={styles.infoBarPrimary}>{viewModel.syncSubtitle}</Text>

            {session && !isDemo && (
              <View style={styles.syncStatusRow}>
                {syncStatus === 'syncing' ? (
                  <ActivityIndicator size="small" color={FitnessColors.trainingBlue} />
                ) : (
                  <View
                    style={[
                      styles.syncStatusDot,
                      syncStatus === 'error'
                        ? { backgroundColor: FitnessColors.recoveryRed }
                        : { backgroundColor: FitnessColors.recoveryGreen },
                    ]}
                  />
                )}
                <Text
                  style={[
                    styles.syncStatusLabel,
                    syncStatus === 'syncing' && { color: FitnessColors.trainingBlue },
                    syncStatus === 'error' && { color: FitnessColors.recoveryRed },
                  ]}>
                  {syncStatus === 'syncing'
                    ? 'Wird aktualisiert'
                    : syncStatus === 'error'
                      ? 'Synchronisierung fehlgeschlagen'
                      : 'Aktuell'}
                </Text>
                <Text style={styles.syncStatusSep}>·</Text>
                <Text style={styles.syncStatusTime} numberOfLines={1}>
                  Strava-Sync: {formatSyncStatusTime(lastSyncedAt)}
                </Text>
              </View>
            )}

            {session && !isDemo && syncStatus === 'error' && lastSyncError && (
              <Text style={styles.syncErrorInline} numberOfLines={2}>
                Strava: {lastSyncError} (zuletzt geladene Daten bleiben sichtbar)
              </Text>
            )}

            {user?.email && <Text style={styles.infoBarEmail}>Angemeldet: {user.email}</Text>}
          </View>
          {isDemo && (
            <Pressable
              onPress={exitDemoMode}
              style={({ pressed }) => [styles.demoLoginCta, pressed && styles.pressed]}>
              <Text style={styles.demoLoginCtaText}>Anmelden</Text>
            </Pressable>
          )}
        </View>

        {/* Eigenstaendige Amazfit Balance 2 Synchronisierungskarte (unabhaengig von Strava) */}
        {session && !isDemo && (
          <AmazfitSyncCard
            syncStatus={amazfitStatus}
            stepIndex={amazfitStepIndex}
            stepLabel={amazfitStepLabel}
            waitSecondsLeft={amazfitWaitSecondsLeft}
            state={amazfitState}
            errorMessage={amazfitLastError}
            coachNotice={amazfitCoachNotice}
            isSyncing={isAmazfitSyncing}
            onSyncNow={() => {
              void triggerAmazfitSync({ waitForWatch: false });
            }}
            onWaitForWatch={() => {
              void triggerAmazfitSync({ waitForWatch: true });
            }}
            onCancelWait={cancelAmazfitWait}
          />
        )}

        {/* Zeitraum-Umschalter: Heute · 7 Tage · 30 Tage */}
        <TimeRangeSelector
          value={timeRange}
          onChange={setTimeRange}
          counts={viewModel.counts}
        />

        {/* Error State */}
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

        {/* Initial Loading State */}
        {isInitialLoading ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color={FitnessColors.recoveryGreen} />
            <Text style={styles.loadingTitle}>Gesundheitsdaten werden geladen…</Text>
            <Text style={styles.loadingSub}>
              Verbinde mit Supabase (daily_health_metrics)
            </Text>
          </View>
        ) : (
          <>
            {/* Zeitraum-Zusammenfassung (bei 7 Tage oder 30 Tage ganz oben) */}
            {timeRange !== 'today' && <PeriodSummaryCard data={viewModel.periodSummary} />}

            {/* Recovery Score (ohne erfundenen Wert im Live-Modus) */}
            <RecoveryCard data={viewModel.recovery} />

            {/* Schlaf inkl. Phasen & Verlauf */}
            <SleepCard data={viewModel.sleep} />

            {/* 1. Herzfrequenz (Ruhepuls, Ø, Min, Max, HRV & 7-Tage-Verläufe) */}
            <HeartRateCard data={viewModel.heartRate} />

            {/* 2. Stress & 3. SpO2 */}
            <StressSpo2Section stress={viewModel.stress} spo2={viewModel.spo2} />

            {/* 4. Aktivität (Schritte, Kalorien, echte Ziele & Wochenübersicht) */}
            <ActivityCard data={viewModel.activity} />

            {/* 5. Trainingsbelastung (Amazfit Balance 2) + Strava (Heute & Letztes Training) */}
            <TrainingCard data={viewModel.training} />

            {/* 6. Tagesübersicht im gewählten Zeitraum */}
            <RecentDaysCard
              days={viewModel.recentDays}
              title={timeRange === '30d' ? 'Erfasste Tage (30 Tage)' : 'Letzte 7 Tage'}
            />

            {/* Status / KI-Tagesempfehlung */}
            <RecommendationCard data={viewModel.recommendation} />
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
  contentContainer: {
    paddingHorizontal: 18,
    gap: FitnessSpacing.lg,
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
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
    color: FitnessColors.textMuted,
  },
  brandTitle: {
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: 0.5,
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
  infoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  infoBarDemo: {
    borderColor: 'rgba(245, 183, 49, 0.35)',
  },
  infoBarTextWrap: {
    flex: 1,
    gap: 2,
  },
  infoBarPrimary: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  infoBarEmail: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  syncStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  syncStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  syncStatusLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
  },
  syncStatusSep: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  syncStatusTime: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  syncErrorInline: {
    fontSize: 11,
    lineHeight: 15,
    color: FitnessColors.recoveryRed,
    marginTop: 2,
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
});
