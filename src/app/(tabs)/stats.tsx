import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import { SettingsButton } from '@/components/settings-button';
import {
  HealthTrendCard,
  PersonalRecordsSection,
  RunningStatsSection,
  TrainingProgressionSection,
  Vo2MaxSection,
} from '@/components/stats/stats-sections';
import { StrengthStatsContainer } from '@/components/stats/strength-stats-sections';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useAuth } from '@/context/auth-context';
import { useRecoveryData } from '@/context/recovery-data-context';
import { useSync } from '@/context/sync-context';
import {
  buildStatsDashboardViewModel,
  STATS_PERIOD_OPTIONS,
  type StatsTimePeriod,
} from '@/data/stats-analytics';
import { buildStrengthStatsViewModel } from '@/data/strength-stats-analytics';
import {
  fetchRecentDailyHealthMetrics,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import { fetchHrvDataset } from '@/services/hrv';
import type { HrvDataset } from '@/services/hrv-analytics';
import {
  fetchStravaActivities,
  getTodayIsoVienna,
  type StravaActivityRow,
} from '@/services/strava';
import {
  fetchAllExercises,
  fetchSetsForWorkouts,
  fetchStrengthWorkouts,
  type StrengthExerciseRow,
  type StrengthSetRow,
  type StrengthWorkoutRow,
} from '@/services/strength';
import { createThemedStyles } from '@/context/theme-context';

type StatsDomainTab = 'all' | 'running' | 'strength';

const EXTENDED_PERIODS: StatsTimePeriod[] = ['6m', '12m', 'all'];

export default function StatsScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { session, isDemoMode, exitDemoMode } = useAuth();
  const {
    healthRows: cachedHealthRows,
    hrvDataset: cachedHrvDataset,
    stravaActivities: cachedStravaActivities,
    refreshRecoveryData,
  } = useRecoveryData();
  const { syncRevision, amazfitRevision } = useSync();

  const [period, setPeriod] = useState<StatsTimePeriod>('30d');
  const [domainTab, setDomainTab] = useState<StatsDomainTab>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingExtended, setIsLoadingExtended] = useState(false);
  const [extendedError, setExtendedError] = useState<string | null>(null);

  // Krafttrainings-Daten ueber AP-3.2-Services
  const [strengthWorkouts, setStrengthWorkouts] = useState<StrengthWorkoutRow[]>([]);
  const [strengthSets, setStrengthSets] = useState<StrengthSetRow[]>([]);
  const [strengthExercises, setStrengthExercises] = useState<StrengthExerciseRow[]>([]);
  const [isLoadingStrength, setIsLoadingStrength] = useState(false);
  const [strengthError, setStrengthError] = useState<string | null>(null);
  const strengthFetchInFlightRef = useRef(false);

  // On-Demand-Cache fuer laengere Zeitraeume (6M / 12M / Gesamt), um unnoetige DB-Abfragen zu vermeiden
  const [extendedData, setExtendedData] = useState<{
    revisionKey: string;
    healthRows: DailyHealthMetricRow[];
    hrvDataset: HrvDataset;
    activities: StravaActivityRow[];
  } | null>(null);

  const extendedFetchInFlightRef = useRef(false);
  const isLive = Boolean(session && !isDemoMode);
  const currentRevisionKey = `${syncRevision}:${amazfitRevision}`;
  const needsExtendedHistory = EXTENDED_PERIODS.includes(period);
  const hasFreshExtendedData = extendedData?.revisionKey === currentRevisionKey;

  const loadExtendedHistory = useCallback(async () => {
    if (!isLive || extendedFetchInFlightRef.current) return;
    extendedFetchInFlightRef.current = true;
    setIsLoadingExtended(true);
    setExtendedError(null);
    try {
      const [healthRes, hrvRes, activitiesRes] = await Promise.all([
        fetchRecentDailyHealthMetrics(365),
        fetchHrvDataset(365),
        fetchStravaActivities({ limit: 500 }),
      ]);
      setExtendedData({
        revisionKey: currentRevisionKey,
        healthRows: healthRes.rows,
        hrvDataset: {
          dailyEntries: hrvRes.dailyEntries,
          measurements: hrvRes.measurements,
        },
        activities: activitiesRes,
      });
    } catch (err) {
      setExtendedError(
        err instanceof Error
          ? err.message
          : 'Erweiterte Verlaufsdaten konnten nicht vollständig geladen werden.'
      );
    } finally {
      extendedFetchInFlightRef.current = false;
      setIsLoadingExtended(false);
    }
  }, [isLive, currentRevisionKey]);

  useEffect(() => {
    if (isLive && needsExtendedHistory && !hasFreshExtendedData) {
      const timer = setTimeout(() => {
        void loadExtendedHistory();
      }, 0);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [isLive, needsExtendedHistory, hasFreshExtendedData, loadExtendedHistory]);

  const loadStrengthStatsData = useCallback(async () => {
    if (!isLive || strengthFetchInFlightRef.current) return;
    strengthFetchInFlightRef.current = true;
    setIsLoadingStrength(true);
    setStrengthError(null);
    try {
      const [workouts, exercises] = await Promise.all([
        fetchStrengthWorkouts({ limit: 500 }),
        fetchAllExercises(),
      ]);
      const sets =
        workouts.length > 0
          ? await fetchSetsForWorkouts(workouts.map((w) => w.id))
          : [];
      setStrengthWorkouts(workouts);
      setStrengthExercises(exercises);
      setStrengthSets(sets);
    } catch (err) {
      setStrengthError(
        err instanceof Error
          ? err.message
          : 'Krafttrainings-Statistiken konnten nicht geladen werden.'
      );
    } finally {
      strengthFetchInFlightRef.current = false;
      setIsLoadingStrength(false);
    }
  }, [isLive]);

  useFocusEffect(
    useCallback(() => {
      if (!isLive) return;
      void loadStrengthStatsData();
    }, [isLive, loadStrengthStatsData])
  );

  const handlePullRefresh = useCallback(async () => {
    if (!isLive) return;
    setIsRefreshing(true);
    setExtendedError(null);
    try {
      await Promise.all([
        refreshRecoveryData('refresh', { force: true }),
        loadStrengthStatsData(),
      ]);
      if (needsExtendedHistory) {
        await loadExtendedHistory();
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [isLive, refreshRecoveryData, loadStrengthStatsData, needsExtendedHistory, loadExtendedHistory]);

  const handleOpenActivity = useCallback((activityId: string) => {
    const clean = activityId.trim();
    if (!clean) return;
    router.push({
      pathname: '/activity/[id]',
      params: { id: clean },
    });
  }, []);

  const effectiveActivities =
    extendedData && extendedData.activities.length >= cachedStravaActivities.length
      ? extendedData.activities
      : cachedStravaActivities;
  const effectiveHealthRows =
    extendedData && extendedData.healthRows.length >= cachedHealthRows.length
      ? extendedData.healthRows
      : cachedHealthRows;
  const effectiveHrvDataset =
    extendedData &&
    extendedData.hrvDataset.dailyEntries.length >= cachedHrvDataset.dailyEntries.length
      ? extendedData.hrvDataset
      : cachedHrvDataset;

  const todayIso = getTodayIsoVienna();

  const statsVm = useMemo(
    () =>
      buildStatsDashboardViewModel({
        period,
        activities: effectiveActivities,
        healthRows: effectiveHealthRows,
        hrvDataset: effectiveHrvDataset,
        todayIso,
      }),
    [period, effectiveActivities, effectiveHealthRows, effectiveHrvDataset, todayIso]
  );

  const strengthStatsVm = useMemo(
    () =>
      buildStrengthStatsViewModel({
        period,
        stravaActivities: effectiveActivities,
        strengthWorkouts,
        strengthSets,
        exercises: strengthExercises,
        todayIso,
      }),
    [period, effectiveActivities, strengthWorkouts, strengthSets, strengthExercises, todayIso]
  );

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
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
        <View style={styles.header}>
          <View>
            <Text style={styles.kicker}>PERFORMANCE-CENTER</Text>
            <Text style={styles.title}>Statistiken</Text>
          </View>
          <View style={styles.headerRight}>
            {isLive && (
              <View style={styles.coveragePill}>
                <Text style={styles.coveragePillText}>
                  {statsVm.dataCoverage.activitiesInPeriod} TR ·{' '}
                  {statsVm.dataCoverage.amazfitDaysInPeriod} TAGE
                </Text>
              </View>
            )}
            <SettingsButton />
          </View>
        </View>

        {!isLive ? (
          <DashboardCard
            title="Persönliche Statistiken"
            badgeText="ANMELDUNG ERFORDERLICH"
            badgeColor={FitnessColors.recoveryYellow}
            badgeBackground={FitnessColors.recoveryYellowSoft}>
            <Text style={styles.emptyDesc}>
              Melde dich mit deinem Supabase-Konto an, um deine Laufstatistiken, Bestleistungen,
              VO₂max-Entwicklung und Vitaldaten über alle Zeiträume auszuwerten.
            </Text>
            <Pressable
              onPress={exitDemoMode}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Zum Login</Text>
            </Pressable>
          </DashboardCard>
        ) : (
          <>
            {/* Einheitliche Zeitraum-Auswahl */}
            <View style={styles.periodBar}>
              {STATS_PERIOD_OPTIONS.map((opt) => {
                const active = period === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => setPeriod(opt.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Zeitraum ${opt.label}`}
                    style={({ pressed }) => [
                      styles.periodButton,
                      active && styles.periodButtonActive,
                      pressed && styles.pressed,
                    ]}>
                    <Text
                      style={[
                        styles.periodButtonText,
                        active && styles.periodButtonTextActive,
                      ]}>
                      {opt.shortLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Bereichsauswahl: Alle / Laufen / Krafttraining (optisch klar getrennt) */}
            <View style={styles.domainBar}>
              {(
                [
                  { id: 'all', label: 'Alle' },
                  { id: 'running', label: 'Laufen' },
                  { id: 'strength', label: 'Krafttraining' },
                ] as const
              ).map((tab) => {
                const active = domainTab === tab.id;
                return (
                  <Pressable
                    key={tab.id}
                    onPress={() => setDomainTab(tab.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Statistikbereich ${tab.label}`}
                    style={({ pressed }) => [
                      styles.domainButton,
                      active && styles.domainButtonActive,
                      pressed && styles.pressed,
                    ]}>
                    <Text
                      style={[
                        styles.domainButtonText,
                        active && styles.domainButtonTextActive,
                      ]}>
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {isLoadingExtended && (
              <View style={styles.loadingBanner}>
                <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
                <Text style={styles.loadingBannerText}>
                  Lade erweiterte Historie für {statsVm.periodLabel}…
                </Text>
              </View>
            )}

            {extendedError && (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{extendedError}</Text>
              </View>
            )}

            {/* 1. Laufstatistiken & Zeitraumvergleich (unveraendert erhalten) */}
            {(domainTab === 'all' || domainTab === 'running') && (
              <>
                <RunningStatsSection
                  running={statsVm.running}
                  comparison={statsVm.comparison}
                  periodLabel={statsVm.periodLabel}
                />

                {/* 2. Trainingsentwicklung (Wochen-/Monatsbalken, Einheiten, Dauer) */}
                <TrainingProgressionSection progression={statsVm.progression} />

                {/* 3. Persönliche Bestleistungen */}
                <PersonalRecordsSection
                  personalRecords={statsVm.personalRecords}
                  onOpenActivity={handleOpenActivity}
                />
              </>
            )}

            {/* 4. Krafttrainings-Statistiken (AP 3.4 – Hybrid Strava + Manuell) */}
            {(domainTab === 'all' || domainTab === 'strength') && (
              <StrengthStatsContainer
                stats={strengthStatsVm}
                isLoading={isLoadingStrength}
                errorMessage={strengthError}
                onRetry={() => void loadStrengthStatsData()}
              />
            )}

            {/* 5. Performance & Gesundheit */}
            {domainTab === 'all' && (
              <>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionKicker}>PERFORMANCE & GESUNDHEIT</Text>
                  <Text style={styles.sectionSub}>{statsVm.periodLabel}</Text>
                </View>

                <Vo2MaxSection vo2Max={statsVm.vo2Max} />

                <HealthTrendCard
                  trend={statsVm.healthTrends.restingHr}
                  color={FitnessColors.heartCoral}
                />

                <HealthTrendCard
                  trend={statsVm.healthTrends.hrv}
                  color={FitnessColors.recoveryGreen}
                />

                <HealthTrendCard
                  trend={statsVm.healthTrends.sleep}
                  color={FitnessColors.sleepDeep}
                />

                <HealthTrendCard
                  trend={statsVm.healthTrends.trainingLoad}
                  color={FitnessColors.trainingBlue}
                />
              </>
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
  scroll: {
    flex: 1,
  },
  content: {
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
  kicker: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.5,
    color: FitnessColors.textMuted,
  },
  title: {
    fontSize: 28,
    fontWeight: '900',
    letterSpacing: -0.4,
    color: FitnessColors.textPrimary,
    marginTop: 2,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  coveragePill: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  coveragePillText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  periodBar: {
    flexDirection: 'row',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 4,
    gap: 4,
  },
  periodButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: FitnessRadius.md,
  },
  periodButtonActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  periodButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  periodButtonTextActive: {
    color: FitnessColors.recoveryGreen,
    fontWeight: '800',
  },
  loadingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  loadingBannerText: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  errorBanner: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorBannerText: {
    fontSize: 12,
    color: FitnessColors.textPrimary,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginTop: 2,
  },
  sectionKicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    color: FitnessColors.textMuted,
  },
  sectionSub: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  emptyDesc: {
    fontSize: 13,
    lineHeight: 20,
    color: FitnessColors.textSecondary,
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
  domainBar: {
    flexDirection: 'row',
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    padding: 4,
    gap: 4,
  },
  domainButton: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: FitnessRadius.pill,
    alignItems: 'center',
  },
  domainButtonActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  domainButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  domainButtonTextActive: {
    color: FitnessColors.recoveryGreen,
    fontWeight: '800',
  },
}));
