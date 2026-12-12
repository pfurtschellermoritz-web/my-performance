import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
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

import { AdaptationProposalCard } from '@/components/coach/adaptation-proposal-card';
import { CoachProfileEditor } from '@/components/coach/coach-profile-editor';
import { CoachRecoveryCard } from '@/components/coach/coach-recovery-card';
import { CurrentWeekCard } from '@/components/coach/current-week-card';
import { MarathonBlockOverview } from '@/components/coach/marathon-block-overview';
import { PlanGeneratorCard } from '@/components/coach/plan-generator-card';
import { PlanPreviewCard } from '@/components/coach/plan-preview-card';
import { DashboardCard } from '@/components/dashboard/dashboard-card';
import { SettingsButton } from '@/components/settings-button';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useAuth } from '@/context/auth-context';
import { useRecoveryData } from '@/context/recovery-data-context';
import { useSync } from '@/context/sync-context';
import { buildCoachRecoveryOverviewData } from '@/data/coach-recovery-viewmodel';
import { fetchRecentDailyHealthMetrics } from '@/services/daily-health-metrics';
import {
  acceptPlanAdaptation,
  evaluateAdaptiveTrainingPlan,
  extractEvaluatedRecoverySummary,
  fetchActiveAdaptivePlan,
  fetchLatestRunningCoachRecommendations,
  fetchRunningCoachProfile,
  formatIsoDateDe,
  formatIsoTimestampToViennaDate,
  formatTargetTimeSec,
  generateRunningCoachRecommendations,
  getExperienceLabel,
  getGoalLabel,
  getIntensityLabel,
  getUnavailableMetricLabel,
  markSessionManualCompleted,
  rejectPlanAdaptation,
  resolveCoachDailyCardData,
  saveRunningCoachProfile,
  undoSessionManualCompletion,
  type ActiveAdaptivePlanBundle,
  type CoachGenerateMode,
  type CoachIntensity,
  type CoachPlanScope,
  type DailyRecommendationWorkout,
  type EvaluatedRecoverySummary,
  type GenerateCoachResponse,
  type RunningCoachProfileInput,
  type RunningCoachProfileRow,
  type RunningCoachRecommendationRow,
  type WeeklyPlanWorkout,
} from '@/services/running-coach';
import {
  fetchStravaActivities,
  getTodayIsoVienna,
  type StravaActivityRow,
} from '@/services/strava';
import {
  buildAmazfitMarkerKey,
  formatRelativeAgeDe,
  loadCoachEvaluatedAmazfitKey,
  saveCoachEvaluatedAmazfitKey,
} from '@/services/sync-manager';
import { createThemedStyles } from '@/context/theme-context';

function getIntensityColors(intensity: CoachIntensity): { color: string; bg: string } {
  if (intensity === 'high') {
    return { color: FitnessColors.heartCoral, bg: FitnessColors.heartCoralSoft };
  }
  if (intensity === 'moderate') {
    return { color: FitnessColors.trainingBlue, bg: FitnessColors.trainingBlueSoft };
  }
  if (intensity === 'low') {
    return { color: FitnessColors.recoveryGreen, bg: FitnessColors.recoveryGreenSoft };
  }
  return { color: FitnessColors.textSecondary, bg: FitnessColors.surfaceSubtle };
}

function formatSleepMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '–';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function formatKmDe(km: number): string {
  return `${km.toFixed(1).replace('.', ',')} km`;
}

function computeLast7DaysRunKm(activities: StravaActivityRow[]): number | null {
  if (activities.length === 0) return null;
  const todayIso = getTodayIsoVienna();
  const [y, m, d] = todayIso.split('-').map(Number);
  const cutoffMs = Date.UTC(y, (m || 1) - 1, (d || 1) - 6);

  let totalMeters = 0;
  let hasAnyRun = false;

  for (const act of activities) {
    if (act.activity_category !== 'running') continue;
    const [ay, am, ad] = act.activity_date.split('-').map(Number);
    const actMs = Date.UTC(ay, (am || 1) - 1, ad || 1);
    if (actMs >= cutoffMs) {
      totalMeters += Number(act.distance_m) || 0;
      hasAnyRun = true;
    }
  }

  return hasAnyRun ? Math.round((totalMeters / 1000) * 10) / 10 : 0;
}

const EMPTY_PLAN_BUNDLE: ActiveAdaptivePlanBundle = {
  plan: null,
  weeks: [],
  currentWeek: null,
  allSessions: [],
  currentWeekSessions: [],
  pendingAdaptation: null,
};

export default function CoachScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { session, user, isDemoMode, exitDemoMode } = useAuth();
  const {
    syncRevision,
    amazfitRevision,
    amazfitState,
    isAmazfitSyncing,
    triggerAmazfitSync,
  } = useSync();
  const {
    viewModel: recoveryViewModel,
    dataRevision: recoveryDataRevision,
    hasLoadedOnce: hasRecoveryLoadedOnce,
    isInitialLoading: isRecoveryInitialLoading,
    errorMessage: recoveryErrorMessage,
    refreshRecoveryData,
  } = useRecoveryData();
  const userId = session && !isDemoMode ? user?.id ?? null : null;

  const [profile, setProfile] = useState<RunningCoachProfileRow | null>(null);
  const [dailyRec, setDailyRec] =
    useState<RunningCoachRecommendationRow<DailyRecommendationWorkout> | null>(null);
  const [weeklyRec, setWeeklyRec] =
    useState<RunningCoachRecommendationRow<WeeklyPlanWorkout> | null>(null);
  const [adaptivePlan, setAdaptivePlan] = useState<ActiveAdaptivePlanBundle>(EMPTY_PLAN_BUNDLE);
  const [recentRuns, setRecentRuns] = useState<StravaActivityRow[]>([]);
  const [latestHealthDate, setLatestHealthDate] = useState<string | null>(null);

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [isInitialLoading, setIsInitialLoading] = useState(Boolean(userId));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isActivatingPreview, setIsActivatingPreview] = useState(false);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [lastEvaluatedRecoverySummary, setLastEvaluatedRecoverySummary] =
    useState<EvaluatedRecoverySummary | null>(null);
  const [isResolvingAdaptation, setIsResolvingAdaptation] = useState(false);
  const [busySessionId, setBusySessionId] = useState<string | null>(null);
  const [planPreview, setPlanPreview] = useState<{
    response: GenerateCoachResponse;
    requestOptions: {
      planScope: CoachPlanScope;
      totalWeeks?: number;
      skipInitialPartialWeek?: boolean;
      eventName?: string;
    };
  } | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Verhindert doppelte automatische Evaluierungen beim Rendern oder mehrfachen Focus-Events
  const lastAutoEvalSignatureRef = useRef<string | null>(null);
  const hasLoadedOnceRef = useRef(false);
  const latestStateRef = useRef({
    adaptivePlan: EMPTY_PLAN_BUNDLE,
    latestHealthDate: null as string | null,
    syncRevision: 0,
    recoveryDataRevision: 0,
  });

  useEffect(() => {
    latestStateRef.current = {
      adaptivePlan,
      latestHealthDate,
      syncRevision,
      recoveryDataRevision,
    };
  }, [adaptivePlan, latestHealthDate, syncRevision, recoveryDataRevision]);

  const loadCoachData = useCallback(
    async (
      mode: 'initial' | 'refresh' | 'silent'
    ): Promise<{ bundle: ActiveAdaptivePlanBundle; healthDate: string | null }> => {
      if (!userId) {
        setProfile(null);
        setDailyRec(null);
        setWeeklyRec(null);
        setAdaptivePlan(EMPTY_PLAN_BUNDLE);
        setRecentRuns([]);
        setLatestHealthDate(null);
        setIsInitialLoading(false);
        setIsRefreshing(false);
        return { bundle: EMPTY_PLAN_BUNDLE, healthDate: null };
      }

      if (mode === 'initial') {
        setIsInitialLoading(true);
      } else if (mode === 'refresh') {
        setIsRefreshing(true);
      }
      if (mode !== 'silent') {
        setErrorMessage(null);
      }

      let loadedBundle = EMPTY_PLAN_BUNDLE;
      let loadedHealthDate: string | null = latestStateRef.current.latestHealthDate;

      try {
        const [profileRes, recsRes, planRes, runsRes, healthRes] = await Promise.allSettled([
          fetchRunningCoachProfile(userId),
          fetchLatestRunningCoachRecommendations(),
          fetchActiveAdaptivePlan(userId),
          fetchStravaActivities({ category: 'running', limit: 30 }),
          fetchRecentDailyHealthMetrics(14),
        ]);

        if (profileRes.status === 'fulfilled') {
          setProfile(profileRes.value);
        } else {
          setErrorMessage(
            profileRes.reason instanceof Error
              ? profileRes.reason.message
              : 'Laufprofil konnte nicht geladen werden.'
          );
        }

        if (recsRes.status === 'fulfilled') {
          setDailyRec(recsRes.value.daily);
          setWeeklyRec(recsRes.value.weeklyPlan);
        } else if (profileRes.status === 'fulfilled') {
          setErrorMessage(
            recsRes.reason instanceof Error
              ? recsRes.reason.message
              : 'Empfehlungen konnten nicht geladen werden.'
          );
        }

        if (planRes.status === 'fulfilled') {
          loadedBundle = planRes.value;
          setAdaptivePlan(planRes.value);
        }

        if (runsRes.status === 'fulfilled') {
          setRecentRuns(runsRes.value);
        }

        if (healthRes.status === 'fulfilled') {
          // Immer die neueste echte Amazfit-Zeile waehlen (niemals eine reine Strava-only-Zeile!)
          loadedHealthDate = healthRes.value.latestAmazfit?.metric_date ?? null;
          setLatestHealthDate(loadedHealthDate);
        }

        hasLoadedOnceRef.current = true;
      } finally {
        setIsInitialLoading(false);
        setIsRefreshing(false);
      }

      return { bundle: loadedBundle, healthDate: loadedHealthDate };
    },
    [userId]
  );

  // Abgesicherte automatische Evaluierung (stabil ueber Refs -> kein unnoetiges Re-Triggern beim Rendern)
  const triggerSafeEvaluation = useCallback(
    async (opts?: {
      force?: boolean;
      bundleOverride?: ActiveAdaptivePlanBundle;
      healthDateOverride?: string | null;
    }) => {
      if (!userId) return;
      const targetBundle = opts?.bundleOverride ?? latestStateRef.current.adaptivePlan;
      const effectiveHealthDate =
        opts?.healthDateOverride !== undefined
          ? opts.healthDateOverride
          : latestStateRef.current.latestHealthDate;
      const effectiveSyncRev = latestStateRef.current.syncRevision;
      const effectiveRecoveryRev = latestStateRef.current.recoveryDataRevision;

      const plan = targetBundle.plan;
      if (!plan) return;

      const todayIso = getTodayIsoVienna();
      const needsNewWeekDetails = Boolean(
        targetBundle.currentWeek && !targetBundle.currentWeek.is_detailed_generated
      );
      const hasNewerHealth =
        Boolean(effectiveHealthDate) && effectiveHealthDate !== plan.last_evaluated_health_date;
      const signature = `${plan.id}|${effectiveSyncRev}|${effectiveRecoveryRev}|${effectiveHealthDate ?? ''}|${todayIso}|${needsNewWeekDetails ? '1' : '0'}`;

      if (!opts?.force && lastAutoEvalSignatureRef.current === signature) {
        return;
      }

      if (
        !opts?.force &&
        !needsNewWeekDetails &&
        !hasNewerHealth &&
        effectiveSyncRev === 0 &&
        effectiveRecoveryRev === 0
      ) {
        const lastEvalDate = formatIsoTimestampToViennaDate(plan.last_evaluated_at);
        if (lastEvalDate === todayIso && plan.last_evaluated_at) {
          lastAutoEvalSignatureRef.current = signature;
          return;
        }
      }

      lastAutoEvalSignatureRef.current = signature;
      setIsEvaluating(true);
      if (opts?.force) {
        setErrorMessage(null);
        setInfoMessage(null);
      }

      try {
        const evalRes = await evaluateAdaptiveTrainingPlan(userId, {
          force: Boolean(opts?.force),
        });

        if (!evalRes) {
          return;
        }

        if (evalRes.status === 'already_running' || evalRes.status === 'skipped') {
          if (opts?.force) {
            setInfoMessage(
              evalRes.status === 'already_running'
                ? 'Ein Abgleich läuft bereits im Hintergrund.'
                : 'Dein Trainingsplan ist bereits auf dem aktuellen Stand.'
            );
          }
          return;
        }

        // Phase 4.3.18: Serverseitig bestaetigten Recovery-Kontext nur bei echter erfolgreicher
        // Evaluierung uebernehmen (niemals bei skipped, Fehler oder fehlendem recoveryContext).
        const evaluatedRecovery = extractEvaluatedRecoverySummary(evalRes);
        if (evaluatedRecovery) {
          setLastEvaluatedRecoverySummary(evaluatedRecovery);
        }

        const hasVisibleChanges =
          evalRes.updatedSessionCount > 0 ||
          evalRes.generatedNewWeekDetails ||
          evalRes.adaptationStatus === 'created' ||
          Boolean(evalRes.expiredStaleAdaptation) ||
          evalRes.lateReconciledCount > 0;

        if (hasVisibleChanges) {
          await loadCoachData('silent');
        }

        if (evalRes.geminiError && opts?.force) {
          setErrorMessage(evalRes.geminiError);
        } else if (evalRes.adaptationStatus === 'created') {
          setInfoMessage(
            'Neuer KI-Anpassungsvorschlag verfügbar – prüfe ihn unten und entscheide selbst.'
          );
        } else if (evalRes.generatedNewWeekDetails) {
          setInfoMessage(
            `Die konkreten Einheiten für Woche ${evalRes.currentWeekNumber ?? ''} wurden erstellt.`
          );
        } else if (opts?.force) {
          setInfoMessage(
            evalRes.updatedSessionCount > 0
              ? `Abgleich abgeschlossen: ${evalRes.updatedSessionCount} Einheit(en) aktualisiert.`
              : 'Abgleich abgeschlossen – alles liegt im Plan.'
          );
        }
      } catch (err) {
        if (opts?.force) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Trainingsplan konnte derzeit nicht abgeglichen werden.'
          );
        }
      } finally {
        setIsEvaluating(false);
      }
    },
    [userId, loadCoachData]
  );

  // Beim Oeffnen / Fokussieren des Coach-Tabs genau 1x laden & bei Bedarf sicher evaluieren
  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        const { bundle, healthDate } = await loadCoachData(
          hasLoadedOnceRef.current ? 'silent' : 'initial'
        );
        if (active && userId && bundle.plan) {
          await triggerSafeEvaluation({
            bundleOverride: bundle,
            healthDateOverride: healthDate,
          });
        }
      })();
      return () => {
        active = false;
      };
    }, [loadCoachData, userId, triggerSafeEvaluation])
  );

  // Nach erfolgreicher Strava-Synchronisierung (syncRevision > 0) Plan auffrischen & abgleichen
  useEffect(() => {
    if (syncRevision > 0 && userId) {
      void (async () => {
        const { bundle, healthDate } = await loadCoachData('silent');
        if (bundle.plan) {
          await triggerSafeEvaluation({
            bundleOverride: bundle,
            healthDateOverride: healthDate,
          });
        }
      })();
    }
  }, [syncRevision, userId, loadCoachData, triggerSafeEvaluation]);

  // Nach neuem Amazfit-Upload (amazfitRevision > 0) Coach-Daten sicher nachladen.
  // Falls der Snapshot fuer den aktiven Plan noch nicht bewertet wurde, prueft der Coach
  // ohne Strava-Lookback und ohne den aktiven Plan jemals automatisch zu veraendern.
  useEffect(() => {
    if (amazfitRevision > 0 && userId) {
      void (async () => {
        const { bundle } = await loadCoachData('silent');
        const marker = amazfitState?.marker ?? null;
        if (!bundle.plan || !marker) {
          return;
        }
        const markerKey = buildAmazfitMarkerKey(marker);
        if (!markerKey) return;
        const alreadyEvaluatedKey = await loadCoachEvaluatedAmazfitKey(
          userId,
          bundle.plan.id
        );
        if (alreadyEvaluatedKey === markerKey) {
          return;
        }
        try {
          const evalRes = await evaluateAdaptiveTrainingPlan(userId, {
            force: true,
            allowExtendedStravaLookback: false,
          });
          if (evalRes && evalRes.status !== 'already_running') {
            const evaluatedRecovery = extractEvaluatedRecoverySummary(evalRes);
            if (evaluatedRecovery) {
              setLastEvaluatedRecoverySummary(evaluatedRecovery);
            }
            await saveCoachEvaluatedAmazfitKey(userId, bundle.plan.id, markerKey);
            await loadCoachData('silent');
            if (evalRes.adaptationStatus === 'created') {
              setInfoMessage(
                'Neuer KI-Anpassungsvorschlag auf Basis deiner aktuellen Amazfit-Daten verfügbar – prüfe ihn unten und entscheide selbst.'
              );
            }
          }
        } catch {
          // Bestehende Coach-Daten und aktiver Plan bleiben vollstaendig unberuehrt
        }
      })();
    }
  }, [amazfitRevision, userId, amazfitState?.marker, loadCoachData]);

  const handleSaveProfile = async (input: RunningCoachProfileInput) => {
    if (!userId) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setIsSavingProfile(true);
    try {
      const saved = await saveRunningCoachProfile(userId, input);
      setProfile(saved);
      setIsEditingProfile(false);
      setInfoMessage(
        'Laufprofil gespeichert. Du kannst jetzt deinen Plan auf Basis deines Profils erstellen.'
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Laufprofil konnte nicht gespeichert werden.'
      );
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleGenerate = async (options: {
    planScope: CoachPlanScope;
    totalWeeks?: number;
    mode?: CoachGenerateMode;
    skipInitialPartialWeek?: boolean;
    eventName?: string;
  }) => {
    if (!userId) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setIsGenerating(true);
    try {
      const result = await generateRunningCoachRecommendations(options);

      if (options.mode === 'preview' || result.previewOnly) {
        setPlanPreview({
          response: result,
          requestOptions: {
            planScope: options.planScope,
            totalWeeks: options.totalWeeks,
            skipInitialPartialWeek: options.skipInitialPartialWeek,
            eventName: options.eventName,
          },
        });
        const weeksTotal = result.trainingPlan?.total_weeks ?? options.totalWeeks ?? 20;
        setInfoMessage(
          `${weeksTotal}-Wochen-Vorschau wurde erstellt und geprüft. Dein aktueller Plan bleibt unverändert, bis du den Entwurf aktivierst.`
        );
        return;
      }

      if (result.daily) setDailyRec(result.daily);
      if (result.weeklyPlan) setWeeklyRec(result.weeklyPlan);
      setPlanPreview(null);

      // Vollstaendigen aktiven Plan aus Supabase frisch laden
      await loadCoachData('silent');
      lastAutoEvalSignatureRef.current = null;

      if (options.planScope === 'marathon_block') {
        const weeksTotal = result.trainingPlan?.total_weeks ?? options.totalWeeks ?? 16;
        setInfoMessage(
          `Dein ${weeksTotal}-Wochen-Marathonplan inkl. detaillierter Woche 1 wurde aktiviert.`
        );
      } else {
        setInfoMessage(
          'Tagesempfehlung und 7-Tage-Laufplan wurden mit deinen echten Daten aktualisiert.'
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'KI-Empfehlung konnte nicht erstellt werden.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleActivatePreview = async () => {
    if (!userId || !planPreview) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setIsActivatingPreview(true);
    try {
      const result = await generateRunningCoachRecommendations({
        ...planPreview.requestOptions,
        mode: 'activate',
        approvedPreview: planPreview.response.approvedPreview,
      });
      if (result.daily) setDailyRec(result.daily);
      if (result.weeklyPlan) setWeeklyRec(result.weeklyPlan);
      setPlanPreview(null);
      await loadCoachData('silent');
      lastAutoEvalSignatureRef.current = null;
      const weeksTotal =
        result.trainingPlan?.total_weeks ?? planPreview.requestOptions.totalWeeks ?? 20;
      setInfoMessage(
        `Dein geprüfter ${weeksTotal}-Wochen-Marathonplan wurde erfolgreich aktiviert. Der bisherige Plan wurde sicher archiviert.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Der Plan-Entwurf konnte nicht aktiviert werden.'
      );
    } finally {
      setIsActivatingPreview(false);
    }
  };

  const handleDiscardPreview = () => {
    setPlanPreview(null);
    setInfoMessage('Vorschau verworfen – dein bestehender Trainingsplan bleibt unverändert aktiv.');
  };

  const handleMarkManualCompleted = async (params: {
    sessionId: string;
    actualDurationMin: number | null;
    actualDistanceKm: number | null;
    manualNote: string | null;
  }) => {
    setErrorMessage(null);
    setInfoMessage(null);
    setBusySessionId(params.sessionId);
    try {
      const res = await markSessionManualCompleted(params);
      await loadCoachData('silent');
      setInfoMessage(res.message);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Trainingseinheit konnte nicht manuell bestätigt werden.'
      );
    } finally {
      setBusySessionId(null);
    }
  };

  const handleUndoManualCompletion = async (sessionId: string) => {
    setErrorMessage(null);
    setInfoMessage(null);
    setBusySessionId(sessionId);
    try {
      const res = await undoSessionManualCompletion(sessionId);
      await loadCoachData('silent');
      setInfoMessage(res.message);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Manuelle Bestätigung konnte nicht rückgängig gemacht werden.'
      );
    } finally {
      setBusySessionId(null);
    }
  };

  const handleAcceptAdaptation = async (adaptationId: string) => {
    setErrorMessage(null);
    setInfoMessage(null);
    setIsResolvingAdaptation(true);
    try {
      const res = await acceptPlanAdaptation(adaptationId);
      await loadCoachData('silent');
      setInfoMessage(res.message);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Anpassungsvorschlag konnte nicht übernommen werden.'
      );
      await loadCoachData('silent');
    } finally {
      setIsResolvingAdaptation(false);
    }
  };

  const handleRejectAdaptation = async (adaptationId: string) => {
    setErrorMessage(null);
    setInfoMessage(null);
    setIsResolvingAdaptation(true);
    try {
      const res = await rejectPlanAdaptation(adaptationId);
      await loadCoachData('silent');
      setInfoMessage(res.message);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Anpassungsvorschlag konnte nicht abgelehnt werden.'
      );
    } finally {
      setIsResolvingAdaptation(false);
    }
  };

  const currentWeekRunKm = useMemo(() => computeLast7DaysRunKm(recentRuns), [recentRuns]);
  const dataContext = dailyRec?.data_context_summary ?? weeklyRec?.data_context_summary ?? null;

  const coachRecoveryOverview = useMemo(
    () =>
      buildCoachRecoveryOverviewData({
        viewModel: recoveryViewModel,
        isLoading: isRecoveryInitialLoading && !hasRecoveryLoadedOnce,
        errorMessage: recoveryErrorMessage,
        isDemoMode: !session || isDemoMode,
        latestDataContextSummary: dataContext,
        lastEvaluatedRecoverySummary,
      }),
    [
      recoveryViewModel,
      isRecoveryInitialLoading,
      hasRecoveryLoadedOnce,
      recoveryErrorMessage,
      session,
      isDemoMode,
      dataContext,
      lastEvaluatedRecoverySummary,
    ]
  );
  const lastGeneratedAt =
    adaptivePlan.plan?.created_at ?? dailyRec?.updated_at ?? weeklyRec?.updated_at ?? null;
  const todayIso = getTodayIsoVienna();

  const dailyWorkout = dailyRec?.workout_json ?? null;
  const weeklyWorkout = weeklyRec?.workout_json ?? null;
  const hasExistingPlan = Boolean(adaptivePlan.plan || dailyRec || weeklyRec);

  const unavailableList = useMemo(() => {
    const raw = dataContext?.unavailableMetrics ?? ['recovery_score', 'hrv_rmssd_ms'];
    return Array.from(new Set(raw));
  }, [dataContext]);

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
            onRefresh={async () => {
              const { bundle, healthDate } = await loadCoachData('refresh');
              if (bundle.plan) {
                await triggerSafeEvaluation({
                  force: true,
                  bundleOverride: bundle,
                  healthDateOverride: healthDate,
                });
              }
            }}
            tintColor={FitnessColors.coachViolet}
            colors={[FitnessColors.coachViolet]}
          />
        }
        showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={styles.pageHeaderRow}>
          <View style={styles.pageHeader}>
            <Text style={styles.kicker}>ADAPTIVE TRAININGSSTEUERUNG</Text>
            <Text style={styles.pageTitle}>KI-Laufcoach</Text>
          </View>
          <SettingsButton />
        </View>

        {!userId ? (
          <DashboardCard
            title="KI-Laufcoach"
            badgeText="ANMELDUNG ERFORDERLICH"
            badgeColor={FitnessColors.recoveryYellow}
            badgeBackground={FitnessColors.recoveryYellowSoft}>
            <Text style={styles.bodyText}>
              Melde dich mit deinem Supabase-Konto an, um dein Laufprofil zu speichern und
              persönliche Empfehlungen auf Basis deiner echten Strava- und Amazfit-Daten zu
              erhalten.
            </Text>
            <Pressable
              onPress={exitDemoMode}
              style={({ pressed }) => [styles.primaryCta, pressed && styles.pressed]}>
              <Text style={styles.primaryCtaText}>Zum Login</Text>
            </Pressable>
          </DashboardCard>
        ) : isInitialLoading ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color={FitnessColors.coachViolet} />
            <Text style={styles.loadingTitle}>Lade KI-Laufcoach…</Text>
            <Text style={styles.loadingSub}>Profil, Marathonplan & Status werden abgerufen</Text>
          </View>
        ) : (
          <>
            {/* Hinweis im Coach, wenn Amazfit-Gesundheitsdaten aelter als 24 Stunden sind */}
            {amazfitState?.isStale24h && (
              <View style={styles.staleHealthBanner}>
                <View style={styles.staleHealthTextWrap}>
                  <Text style={styles.staleHealthTitle}>
                    Amazfit-Daten älter als 24 Stunden
                  </Text>
                  <Text style={styles.staleHealthDesc}>
                    Letzter Uhr-Upload {formatRelativeAgeDe(amazfitState.lastUploadedAt)}.
                    Synchronisiere deine Balance 2 für aktuelle Ermüdungs- und Erholungssignale.
                  </Text>
                </View>
                <Pressable
                  onPress={() => void triggerAmazfitSync({ waitForWatch: false })}
                  disabled={isAmazfitSyncing}
                  style={({ pressed }) => [
                    styles.staleHealthButton,
                    (pressed || isAmazfitSyncing) && styles.pressed,
                  ]}>
                  <Text style={styles.staleHealthButtonText}>
                    {isAmazfitSyncing ? 'Prüfe…' : 'Prüfen'}
                  </Text>
                </Pressable>
              </View>
            )}

            {/* Info- und Fehlerbanner */}
            {infoMessage && (
              <View style={styles.infoBox}>
                <Text style={styles.infoText}>{infoMessage}</Text>
              </View>
            )}

            {errorMessage && (
              <View style={styles.errorBox}>
                <Text style={styles.errorTitle}>Hinweis</Text>
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            )}

            {/* A) PERSÖNLICHER STATUS */}
            <DashboardCard
              title="Persönlicher Status"
              rightSlot={
                <Pressable
                  onPress={() => setIsEditingProfile((prev) => !prev)}
                  disabled={isGenerating}
                  style={({ pressed }) => [styles.editPill, pressed && styles.pressed]}>
                  <SymbolView
                    name={{ ios: 'slider.horizontal.3', android: 'tune', web: 'tune' }}
                    size={12}
                    tintColor={FitnessColors.coachViolet}
                  />
                  <Text style={styles.editPillText}>
                    {isEditingProfile
                      ? 'Schließen'
                      : profile
                        ? 'Profil bearbeiten'
                        : 'Profil einrichten'}
                  </Text>
                </Pressable>
              }>
              <View style={styles.statusGrid}>
                <View style={styles.statusTile}>
                  <Text style={styles.tileLabel}>LAUFZIEL</Text>
                  <Text style={styles.tileValue}>
                    {getGoalLabel(profile?.goal_type ?? 'general_fitness')}
                  </Text>
                  <Text style={styles.tileHint}>
                    {profile ? getExperienceLabel(profile.experience_level) : 'Standardprofil'}
                  </Text>
                </View>

                <View style={styles.statusTile}>
                  <Text style={styles.tileLabel}>LAUFTAGE / WOCHE</Text>
                  <Text style={styles.tileValue}>{profile?.runs_per_week ?? 3} Tage</Text>
                  <Text style={styles.tileHint}>
                    {profile?.goal_target_date
                      ? `Ziel: ${formatIsoDateDe(profile.goal_target_date)}`
                      : 'Kein Zieldatum'}
                  </Text>
                </View>

                <View style={styles.statusTile}>
                  <Text style={styles.tileLabel}>WOCHEN-KM (7 T.)</Text>
                  <Text
                    style={[
                      styles.tileValue,
                      currentWeekRunKm === null && styles.mutedValue,
                    ]}>
                    {currentWeekRunKm !== null ? formatKmDe(currentWeekRunKm) : '–'}
                  </Text>
                  <Text style={styles.tileHint}>
                    {dataContext?.avgWeeklyRunKm4Weeks !== undefined &&
                    dataContext.avgWeeklyRunKm4Weeks > 0
                      ? `4-Wo-Ø ${formatKmDe(dataContext.avgWeeklyRunKm4Weeks)}`
                      : 'Aus Strava-Läufen'}
                  </Text>
                </View>

                <View style={styles.statusTile}>
                  <Text style={styles.tileLabel}>ZIELZEIT</Text>
                  <Text
                    style={[
                      styles.tileValue,
                      !profile?.goal_target_time_sec && styles.mutedValue,
                    ]}>
                    {profile?.goal_target_time_sec
                      ? formatTargetTimeSec(profile.goal_target_time_sec)
                      : '–'}
                  </Text>
                  <Text style={styles.tileHint}>
                    {profile?.goal_target_time_sec ? 'Persönliches Ziel' : 'Optional'}
                  </Text>
                </View>
              </View>

              {profile?.notes && (
                <View style={styles.notesPreviewBox}>
                  <Text style={styles.tileLabel}>PERSÖNLICHE HINWEISE</Text>
                  <Text style={styles.notesPreviewText}>{profile.notes}</Text>
                </View>
              )}
            </DashboardCard>

            {/* Profil-Editor */}
            {isEditingProfile && (
              <CoachProfileEditor
                initialProfile={profile}
                isSaving={isSavingProfile}
                onSave={handleSaveProfile}
                onCancel={() => setIsEditingProfile(false)}
              />
            )}

            {/* A2) KOMPAKTE RECOVERY-ÜBERSICHT (aus gemeinsamem RecoveryDataProvider, keine doppelte Berechnung) */}
            <CoachRecoveryCard
              data={coachRecoveryOverview}
              onOpenRecovery={() => router.navigate('/recovery')}
              onRetry={() => {
                void refreshRecoveryData('refresh', { force: true });
              }}
            />

            {/* B) OFFENER KI-ANPASSUNGSVORSCHLAG (nur nach ausdrücklicher Bestätigung aktiv) */}
            {adaptivePlan.pendingAdaptation && (
              <AdaptationProposalCard
                adaptation={adaptivePlan.pendingAdaptation}
                isResolving={isResolvingAdaptation}
                onAccept={handleAcceptAdaptation}
                onReject={handleRejectAdaptation}
              />
            )}

            {/* C) PLAN-GENERATOR (7-Tage-Plan vs. Marathon-Plan 12–20 Wochen) */}
            <PlanGeneratorCard
              profile={profile}
              hasExistingPlan={hasExistingPlan}
              lastGeneratedAt={lastGeneratedAt}
              modelName={dailyRec?.model_name ?? null}
              isGenerating={isGenerating}
              isEvaluating={isEvaluating}
              disabled={isSavingProfile || isResolvingAdaptation || isActivatingPreview}
              onGenerate={handleGenerate}
              onManualEvaluate={
                adaptivePlan.plan
                  ? () => triggerSafeEvaluation({ force: true })
                  : undefined
              }
            />

            {/* C2) PLAN-VORSCHAU / ENTWURF (aktiviert erst nach ausdrücklicher Bestätigung) */}
            {planPreview && (
              <PlanPreviewCard
                preview={planPreview.response}
                isActivating={isActivatingPreview}
                onActivate={handleActivatePreview}
                onDiscard={handleDiscardPreview}
              />
            )}

            {/* D) MARATHONBLOCK-ÜBERSICHT (bei mehrwöchigem Plan) */}
            {adaptivePlan.plan &&
              (adaptivePlan.plan.plan_scope === 'marathon_block' ||
                adaptivePlan.plan.total_weeks > 1) && (
                <MarathonBlockOverview
                  plan={adaptivePlan.plan}
                  weeks={adaptivePlan.weeks}
                  currentWeek={adaptivePlan.currentWeek}
                />
              )}

            {/* E) HEUTIGE TRAININGSEMPFEHLUNG (bevorzugt aus aktivem Plan, kein Widerspruch zu Altdaten) */}
            {(() => {
              const resolvedDaily = resolveCoachDailyCardData({
                todayIso: getTodayIsoVienna(),
                adaptivePlan,
                legacyDailyRec: dailyRec,
              });
              if (!resolvedDaily) {
                return (
                  <DashboardCard
                    title="Heutige Trainingsempfehlung"
                    badgeText="BEREIT"
                    badgeColor={FitnessColors.coachViolet}
                    badgeBackground={FitnessColors.coachVioletSoft}>
                    <Text style={styles.bodyText}>
                      Du hast noch keinen KI-Trainingsplan erstellt. Wähle oben zwischen einem
                      7-Tage-Plan oder einem mehrwöchigen Marathon-Plan (12–20 Wochen), um deine
                      persönliche Planung aus deinen echten Strava- und Amazfit-Daten zu starten.
                    </Text>
                  </DashboardCard>
                );
              }
              return (
                <DashboardCard
                  title={resolvedDaily.cardTitle}
                  badgeText={getIntensityLabel(resolvedDaily.intensity).toUpperCase()}
                  badgeColor={getIntensityColors(resolvedDaily.intensity).color}
                  badgeBackground={getIntensityColors(resolvedDaily.intensity).bg}
                  style={styles.dailyCardBorder}>
                  <View style={styles.dailyTopMeta}>
                    <View style={styles.workoutTypePill}>
                      <Text style={styles.workoutTypeText}>{resolvedDaily.workoutTypeLabel}</Text>
                    </View>
                  </View>

                  <Text style={styles.dailyTitle}>{resolvedDaily.title}</Text>
                  <Text style={styles.bodyText}>{resolvedDaily.summary}</Text>

                  <View style={styles.dailyMetricsRow}>
                    {resolvedDaily.workoutType === 'rest' ? (
                      <View style={styles.dailyMetricTile}>
                        <Text style={styles.tileLabel}>EMPFEHLUNG</Text>
                        <Text style={styles.dailyMetricValue}>Ruhetag / Regeneration</Text>
                      </View>
                    ) : (
                      <>
                        <View style={styles.dailyMetricTile}>
                          <Text style={styles.tileLabel}>DAUER</Text>
                          <Text style={styles.dailyMetricValue}>
                            {resolvedDaily.targetDurationMin > 0
                              ? `${resolvedDaily.targetDurationMin} Min.`
                              : '–'}
                          </Text>
                        </View>
                        {resolvedDaily.workoutType !== 'strength' && (
                          <View style={styles.dailyMetricTile}>
                            <Text style={styles.tileLabel}>DISTANZ</Text>
                            <Text style={styles.dailyMetricValue}>
                              {resolvedDaily.targetDistanceKm > 0
                                ? formatKmDe(resolvedDaily.targetDistanceKm)
                                : '–'}
                            </Text>
                          </View>
                        )}
                      </>
                    )}

                    <View style={styles.dailyMetricTile}>
                      <Text style={styles.tileLabel}>ZIELPACE</Text>
                      <Text style={styles.dailyMetricValueSmall} numberOfLines={2}>
                        {resolvedDaily.targetPaceRange || '–'}
                      </Text>
                    </View>

                    <View style={styles.dailyMetricTile}>
                      <Text style={styles.tileLabel}>BELASTUNG / HF</Text>
                      <Text style={styles.dailyMetricValueSmall} numberOfLines={2}>
                        {resolvedDaily.targetHrHint || '–'}
                      </Text>
                    </View>
                  </View>

                  {resolvedDaily.reasoning.length > 0 && (
                    <View style={styles.reasoningBlock}>
                      <Text style={styles.subHeader}>BEGRÜNDUNG ANHAND DEINER DATEN</Text>
                      {resolvedDaily.reasoning.map((reason, idx) => (
                        <View key={idx} style={styles.reasonRow}>
                          <View style={styles.reasonDot} />
                          <Text style={styles.reasonText}>{reason}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                </DashboardCard>
              );
            })()}

            {/* F) AKTUELLE TRAININGSWOCHE (adaptiv aus training_plan_sessions oder Fallback 7-Tage) */}
            <CurrentWeekCard
              todayIso={todayIso}
              currentWeek={adaptivePlan.currentWeek}
              sessions={adaptivePlan.currentWeekSessions}
              legacyWeeklyPlan={weeklyWorkout}
              profileRunsPerWeek={profile?.runs_per_week ?? null}
              busySessionId={busySessionId}
              onMarkManualCompleted={handleMarkManualCompleted}
              onUndoManualCompletion={handleUndoManualCompletion}
            />

            {/* G) TRANSPARENZ: DATENBASIS */}
            <DashboardCard
              title="Transparenz & Datenbasis"
              badgeText="NUR ECHTE DATEN"
              badgeColor={FitnessColors.recoveryGreen}
              badgeBackground={FitnessColors.recoveryGreenSoft}>
              <Text style={styles.subHeader}>VERWENDETE DATEN</Text>
              <View style={styles.contextGrid}>
                <View style={styles.contextTile}>
                  <Text style={styles.tileLabel}>STRAVA (8 WO.)</Text>
                  <Text style={styles.contextValue}>
                    {dataContext?.stravaActivitiesAnalyzed !== undefined
                      ? `${dataContext.stravaActivitiesAnalyzed} Einheiten`
                      : `${recentRuns.length} Läufe`}
                  </Text>
                  <Text style={styles.tileHint}>
                    {dataContext?.avgRunPaceFormatted
                      ? `Ø Pace ${dataContext.avgRunPaceFormatted}`
                      : 'Echte Trainingshistorie'}
                  </Text>
                </View>

                <View style={styles.contextTile}>
                  <Text style={styles.tileLabel}>AMAZFIT (14 T.)</Text>
                  <Text style={styles.contextValue}>
                    {dataContext?.healthDaysAnalyzed !== undefined
                      ? `${dataContext.healthDaysAnalyzed} ${
                          dataContext.healthDaysAnalyzed === 1 ? 'Tag' : 'Tage'
                        }`
                      : '–'}
                  </Text>
                  <Text style={styles.tileHint}>
                    Schlaf {formatSleepMinutes(dataContext?.latestSleepMinutes)} · RHF{' '}
                    {dataContext?.latestRestingHrBpm !== null &&
                    dataContext?.latestRestingHrBpm !== undefined
                      ? `${dataContext.latestRestingHrBpm} bpm`
                      : '–'}
                  </Text>
                </View>

                <View style={styles.contextTile}>
                  <Text style={styles.tileLabel}>VO2MAX / LOAD</Text>
                  <Text style={styles.contextValue}>
                    {dataContext?.latestVo2Max ?? '–'} / {dataContext?.latestTrainingLoad ?? '–'}
                  </Text>
                  <Text style={styles.tileHint}>Amazfit Trainingsstatus</Text>
                </View>

                <View style={styles.contextTile}>
                  <Text style={styles.tileLabel}>LETZTER LAUF</Text>
                  <Text style={styles.contextValue}>
                    {dataContext?.daysSinceLastRun !== null &&
                    dataContext?.daysSinceLastRun !== undefined
                      ? dataContext.daysSinceLastRun === 0
                        ? 'Heute'
                        : `vor ${dataContext.daysSinceLastRun} T.`
                      : '–'}
                  </Text>
                  <Text style={styles.tileHint}>
                    {dataContext?.runsLast28Days !== undefined
                      ? `${dataContext.runsLast28Days} Läufe (28 T.)`
                      : 'Strava'}
                  </Text>
                </View>
              </View>

              <Text style={[styles.subHeader, styles.unavailableHeader]}>
                DERZEIT NICHT VERFÜGBAR (NICHT GESCHÄTZT)
              </Text>
              <View style={styles.unavailableWrap}>
                {unavailableList.map((code) => (
                  <View key={code} style={styles.unavailableChip}>
                    <Text style={styles.unavailableChipText}>
                      {getUnavailableMetricLabel(code)}
                    </Text>
                  </View>
                ))}
              </View>

              {dailyWorkout?.dataLimitationsNote && (
                <Text style={styles.limitationNote}>{dailyWorkout.dataLimitationsNote}</Text>
              )}
            </DashboardCard>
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
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  pageHeader: {
    gap: 3,
    flex: 1,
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
  loadingCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingVertical: 42,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 10,
  },
  loadingTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  loadingSub: {
    fontSize: 12,
    color: FitnessColors.textMuted,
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
  editPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: FitnessColors.coachVioletSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  editPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.coachViolet,
  },
  statusGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statusTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 3,
  },
  tileLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  tileValue: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  tileHint: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  mutedValue: {
    color: FitnessColors.textMuted,
  },
  notesPreviewBox: {
    marginTop: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  notesPreviewText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  primaryCta: {
    marginTop: 12,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryCtaText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  pressed: {
    opacity: 0.78,
  },
  dailyCardBorder: {
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  dailyTopMeta: {
    flexDirection: 'row',
    marginBottom: 8,
  },
  workoutTypePill: {
    backgroundColor: FitnessColors.coachVioletSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  workoutTypeText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.coachViolet,
  },
  dailyTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.3,
    marginBottom: 6,
  },
  bodyText: {
    fontSize: 13,
    lineHeight: 20,
    color: FitnessColors.textSecondary,
  },
  dailyMetricsRow: {
    marginTop: FitnessSpacing.lg,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  dailyMetricTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  dailyMetricValue: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  dailyMetricValueSmall: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    lineHeight: 18,
  },
  reasoningBlock: {
    marginTop: FitnessSpacing.lg,
    paddingTop: FitnessSpacing.md,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: 8,
  },
  subHeader: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: FitnessColors.textMuted,
  },
  reasonRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  reasonDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: FitnessColors.recoveryGreen,
    marginTop: 7,
  },
  reasonText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textPrimary,
  },
  contextGrid: {
    marginTop: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  contextTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 2,
  },
  contextValue: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  unavailableHeader: {
    marginTop: FitnessSpacing.lg,
    marginBottom: 8,
  },
  unavailableWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  unavailableChip: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  unavailableChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  limitationNote: {
    marginTop: 10,
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
  },
  staleHealthBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.38)',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  staleHealthTextWrap: {
    flex: 1,
    gap: 2,
  },
  staleHealthTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
  },
  staleHealthDesc: {
    fontSize: 11,
    lineHeight: 15,
    color: FitnessColors.textPrimary,
  },
  staleHealthButton: {
    backgroundColor: FitnessColors.recoveryRed,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: FitnessRadius.sm,
  },
  staleHealthButtonText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
}));
