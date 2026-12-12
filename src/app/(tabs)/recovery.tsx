import { useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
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

import {
  HrvEntryModal,
  type HrvModalMode,
} from '@/components/dashboard/hrv-entry-modal';
import { HrvSection } from '@/components/dashboard/hrv-section';
import { RecoveryCheckInCard } from '@/components/dashboard/recovery-checkin-card';
import { RecoveryCheckInModal } from '@/components/dashboard/recovery-checkin-modal';
import { HealthActivityView } from '@/components/health/health-activity-view';
import { HealthDataQualityView } from '@/components/health/health-data-quality-view';
import { HealthFitnessAgeView } from '@/components/health/health-fitness-age-view';
import { HealthSleepView } from '@/components/health/health-sleep-view';
import { HealthVitalsView } from '@/components/health/health-vitals-view';
import { RecoveryFactorsList } from '@/components/recovery/recovery-factors-list';
import { RecoveryHero } from '@/components/recovery/recovery-hero';
import {
  RecoveryRestingHrDetail,
  RecoverySleepDetail,
  RecoveryTrainingLoadDetail,
} from '@/components/recovery/recovery-metric-details';
import { RecoveryTrendChart } from '@/components/recovery/recovery-trend-chart';
import { SettingsButton } from '@/components/settings-button';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useAuth } from '@/context/auth-context';
import { useRecoveryData } from '@/context/recovery-data-context';
import { useAppTheme, createThemedStyles } from '@/context/theme-context';
import {
  buildHealthDataQualityViewData,
  buildHealthSleepViewData,
} from '@/data/health-center-analytics';
import { buildHealthViewModel } from '@/data/health-viewmodel';
import { getFormattedGermanDate } from '@/data/mock-dashboard';

type HealthSegment = 'recovery' | 'vitals' | 'sleep' | 'activity' | 'fitness_age' | 'quality';

const HEALTH_SEGMENTS: { id: HealthSegment; label: string }[] = [
  { id: 'recovery', label: 'Recovery' },
  { id: 'vitals', label: 'Vitalwerte' },
  { id: 'sleep', label: 'Schlaf' },
  { id: 'activity', label: 'Aktivität' },
  { id: 'fitness_age', label: 'Fitness' },
  { id: 'quality', label: 'Datenqualität' },
];

export default function RecoveryScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { resolvedScheme } = useAppTheme();
  const { session, isDemoMode, exitDemoMode } = useAuth();
  const {
    referenceDate: todayIso,
    windowDays,
    setWindowDays,
    healthRows,
    hrvDataset,
    hrvMigrationPending,
    stravaActivities,
    checkInRows,
    viewModel,
    hasLoadedOnce,
    isInitialLoading,
    isRefreshing,
    errorMessage,
    checkInError,
    applyHrvMutation,
    applyRecoveryCheckIn,
    refreshRecoveryData,
  } = useRecoveryData();

  const dateLabel = getFormattedGermanDate();
  const [activeSegment, setActiveSegment] = useState<HealthSegment>('recovery');

  // Modals (HRV & Check-in)
  const [hrvModalVisible, setHrvModalVisible] = useState(false);
  const [hrvModalMode, setHrvModalMode] = useState<HrvModalMode>('daily');
  const [hrvModalDate, setHrvModalDate] = useState<string | undefined>(undefined);

  const [checkInModalVisible, setCheckInModalVisible] = useState(false);
  const [checkInModalDate, setCheckInModalDate] = useState<string>(todayIso);

  useFocusEffect(
    useCallback(() => {
      if (!session || isDemoMode) {
        return;
      }
      void refreshRecoveryData(hasLoadedOnce ? 'silent' : 'initial', {
        minAgeMs: 15_000,
      });
    }, [session, isDemoMode, hasLoadedOnce, refreshRecoveryData])
  );

  const modalExistingCheckIn = useMemo(
    () => checkInRows.find((r) => r.metric_date === checkInModalDate) ?? null,
    [checkInRows, checkInModalDate]
  );

  const healthViewModel = useMemo(() => {
    void resolvedScheme;
    return buildHealthViewModel({
      referenceDate: todayIso,
      windowDays,
      healthRows,
      hrvDataset,
    });
  }, [resolvedScheme, todayIso, windowDays, healthRows, hrvDataset]);

  const sleepViewData = useMemo(
    () =>
      buildHealthSleepViewData({
        referenceDate: todayIso,
        windowDays,
        healthRows,
      }),
    [todayIso, windowDays, healthRows]
  );

  const dataQualityViewData = useMemo(
    () =>
      buildHealthDataQualityViewData({
        referenceDate: todayIso,
        windowDays,
        healthRows,
        hrvDataset,
        stravaActivities,
      }),
    [todayIso, windowDays, healthRows, hrvDataset, stravaActivities]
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
            onRefresh={() => {
              void refreshRecoveryData('refresh', { force: true });
            }}
            tintColor={FitnessColors.recoveryGreen}
            colors={[FitnessColors.recoveryGreen]}
          />
        }
        showsVerticalScrollIndicator={false}>
        {/* Header: Health-Bereich (umfasst Recovery & zukünftige Vital-/Aktivitätsmodule) */}
        <View style={styles.header}>
          <View>
            <Text style={styles.dateText}>{dateLabel} · HEALTH</Text>
            <Text style={styles.screenTitle}>Health &amp; Recovery</Text>
          </View>
          <View style={styles.headerRight}>
            <View style={styles.modePill}>
              <View
                style={[
                  styles.modeDot,
                  {
                    backgroundColor:
                      session && !isDemoMode
                        ? FitnessColors.recoveryGreen
                        : FitnessColors.recoveryYellow,
                  },
                ]}
              />
              <Text style={styles.modeText}>
                {session && !isDemoMode ? 'ECHTE DATEN' : 'DEMO-MODUS'}
              </Text>
            </View>
            <SettingsButton />
          </View>
        </View>

        {/* Interaktive horizontal scrollbare Bereichsleiste fuer Health (5 Segmente) */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.healthSectionScroll}
          contentContainerStyle={styles.healthSectionBar}>
          {HEALTH_SEGMENTS.map((seg) => {
            const active = activeSegment === seg.id;
            return (
              <Pressable
                key={seg.id}
                onPress={() => setActiveSegment(seg.id)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.healthSectionPill,
                  active && styles.healthSectionPillActive,
                  pressed && styles.pressed,
                ]}>
                <Text
                  style={[
                    styles.healthSectionTextMuted,
                    active && styles.healthSectionTextActive,
                  ]}>
                  {seg.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Demo-Modus: klare Trennung, keine Vermischung echter & fiktiver Daten */}
        {!session || isDemoMode ? (
          <View style={styles.demoCard}>
            <Text style={styles.demoTitle}>Anmeldung für persönliche Recovery nötig</Text>
            <Text style={styles.demoText}>
              Im Demo-Modus werden keine fiktiven Recovery Scores berechnet oder mit echten
              Daten vermischt. Melde dich an, um deinen persönlichen Recovery Score, deine
              Baselines und deine 7-/30-/90-Tage-Verläufe zu sehen.
            </Text>
            <Pressable
              onPress={exitDemoMode}
              style={({ pressed }) => [styles.loginBtn, pressed && styles.pressed]}>
              <Text style={styles.loginBtnText}>Jetzt anmelden</Text>
            </Pressable>
          </View>
        ) : isInitialLoading || !viewModel ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color={FitnessColors.recoveryGreen} />
            <Text style={styles.loadingTitle}>Recovery-Daten werden geladen…</Text>
            <Text style={styles.loadingSub}>
              Amazfit, HRV, Strava &amp; Check-ins (90T + Baseline-Vorlauf)
            </Text>
          </View>
        ) : (
          <>
            {errorMessage && (
              <View style={styles.errorCard}>
                <Text style={styles.errorTitle}>Daten konnten nicht vollständig geladen werden</Text>
                <Text style={styles.errorText}>{errorMessage}</Text>
                <Pressable
                  onPress={() => {
                    void refreshRecoveryData('refresh', { force: true });
                  }}
                  style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}>
                  <Text style={styles.retryBtnText}>Erneut versuchen</Text>
                </Pressable>
              </View>
            )}

            {activeSegment === 'recovery' ? (
              <>
                {/* 1. Recovery Hero */}
                <RecoveryHero data={viewModel.hero} />

                {/* 2. Recovery-Verlauf (7T / 30T / 90T) */}
                <RecoveryTrendChart
                  data={viewModel.trend}
                  onChangeWindow={setWindowDays}
                />

                {/* 3. Recovery-Faktoren (5 Faktoren mit Ziel- & effektivem Gewicht) */}
                <RecoveryFactorsList
                  factors={viewModel.factors}
                  coveragePct={viewModel.hero.coveragePct}
                />

                {/* 4. HRV-Analyse (Wiederverwendung von HrvSection) */}
                <HrvSection
                  dataset={hrvDataset}
                  isDemoMode={false}
                  migrationPending={hrvMigrationPending}
                  onOpenModal={(mode = 'daily', dateIso) => {
                    setHrvModalMode(mode);
                    setHrvModalDate(dateIso);
                    setHrvModalVisible(true);
                  }}
                />

                {/* 5. Schlafanalyse */}
                <RecoverySleepDetail data={viewModel.sleep} />

                {/* 6. Ruhepuls */}
                <RecoveryRestingHrDetail data={viewModel.restingHr} />

                {/* 7. Training Load & Strava */}
                <RecoveryTrainingLoadDetail data={viewModel.trainingLoad} />

                {/* 8. Persönlicher Check-in (Wiederverwendung von RecoveryCheckInCard) */}
                <RecoveryCheckInCard
                  todayEntry={viewModel.checkIn.todayEntry}
                  historyRows={checkInRows}
                  evaluation={viewModel.evaluation}
                  isLoading={false}
                  errorMessage={checkInError}
                  isDemoMode={false}
                  onRetry={() => {
                    void refreshRecoveryData('refresh', { force: true });
                  }}
                  onOpenCheckIn={(dateIso) => {
                    setCheckInModalDate(dateIso);
                    setCheckInModalVisible(true);
                  }}
                />
              </>
            ) : activeSegment === 'vitals' ? (
              <HealthVitalsView
                data={healthViewModel.vitals}
                onChangeWindow={setWindowDays}
                onOpenHrvModal={() => {
                  setHrvModalMode('daily');
                  setHrvModalDate(todayIso);
                  setHrvModalVisible(true);
                }}
              />
            ) : activeSegment === 'sleep' ? (
              <HealthSleepView
                data={sleepViewData}
                onChangeWindow={setWindowDays}
              />
            ) : activeSegment === 'activity' ? (
              <HealthActivityView
                data={healthViewModel.activity}
                onChangeWindow={setWindowDays}
              />
            ) : activeSegment === 'fitness_age' ? (
              <HealthFitnessAgeView
                userId={session.user.id}
                referenceDate={todayIso}
                healthRows={healthRows}
                stravaActivities={stravaActivities}
              />
            ) : (
              <HealthDataQualityView
                data={dataQualityViewData}
                onChangeWindow={setWindowDays}
              />
            )}
          </>
        )}
      </ScrollView>

      <HrvEntryModal
        visible={hrvModalVisible}
        initialMode={hrvModalMode}
        initialDate={hrvModalDate}
        dataset={hrvDataset}
        isDemoMode={!session || isDemoMode}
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
        isDemoMode={!session || isDemoMode}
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
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    gap: FitnessSpacing.xl,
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
  dateText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
    color: FitnessColors.textMuted,
    textTransform: 'uppercase',
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: '900',
    color: FitnessColors.textPrimary,
    marginTop: 2,
  },
  headerRight: {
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
  modeDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  modeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: FitnessColors.textSecondary,
  },
  healthSectionScroll: {
    flexGrow: 0,
  },
  healthSectionBar: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 4,
    minWidth: '100%',
  },
  healthSectionPill: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: FitnessRadius.md,
  },
  healthSectionPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  healthSectionTextActive: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  healthSectionTextMuted: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  demoCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 20,
    gap: 10,
  },
  demoTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  demoText: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
  },
  loginBtn: {
    marginTop: 4,
    alignSelf: 'flex-start',
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  loginBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  loadingCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    paddingVertical: 40,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 10,
  },
  loadingTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  loadingSub: {
    fontSize: 12,
    color: FitnessColors.textMuted,
    textAlign: 'center',
  },
  errorCard: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 6,
  },
  errorTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
  },
  errorText: {
    fontSize: 12,
    color: FitnessColors.textPrimary,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    backgroundColor: FitnessColors.recoveryRed,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: FitnessRadius.md,
    marginTop: 4,
  },
  retryBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  pressed: {
    opacity: 0.78,
  },
}));
