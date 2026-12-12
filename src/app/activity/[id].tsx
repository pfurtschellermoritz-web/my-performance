import { router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import { StravaStrengthDetailCard } from '@/components/strength/strava-strength-detail-card';
import {
  ActivityHrZonesCard,
  ActivityRouteMapCard,
  ActivitySplitsCard,
} from '@/components/training/activity-detail-sections';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useAuth } from '@/context/auth-context';
import { useRecoveryData } from '@/context/recovery-data-context';
import {
  buildHrZonesViewModel,
  buildRouteMapViewModel,
  buildSplitsViewModel,
} from '@/data/activity-detail-viewmodel';
import {
  buildActivityDetailMetrics,
  findCachedActivityByIdentifier,
  parseActivityLookupKey,
  type ActivityDetailMetricItem,
} from '@/data/training-viewmodel';
import { supabase } from '@/lib/supabase';
import {
  formatActivityDateTime,
  formatShortDateTime,
  getGermanCategoryLabel,
  getGermanSportLabel,
  type StravaActivityRow,
} from '@/services/strava';
import {
  loadStravaActivityDetail,
  type StravaActivityDetailRow,
} from '@/services/strava-activity-detail';
import { createThemedStyles } from '@/context/theme-context';

function resolveAccentColor(accent?: ActivityDetailMetricItem['accent']): string | undefined {
  if (accent === 'green') return FitnessColors.recoveryGreen;
  if (accent === 'blue') return FitnessColors.trainingBlue;
  if (accent === 'coral') return FitnessColors.heartCoral;
  if (accent === 'violet') return FitnessColors.coachViolet;
  return undefined;
}

export default function ActivityDetailScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const lookupKey = useMemo(() => parseActivityLookupKey(id), [id]);
  const lookupCacheKey =
    lookupKey.kind === 'invalid' ? null : `${lookupKey.kind}:${String(lookupKey.value)}`;

  const { session, isDemoMode } = useAuth();
  const { stravaActivities } = useRecoveryData();

  const cachedActivity = useMemo(
    () => findCachedActivityByIdentifier(stravaActivities, id),
    [stravaActivities, id]
  );

  const [retryNonce, setRetryNonce] = useState(0);
  const [fetchState, setFetchState] = useState<{
    key: string | null;
    nonce: number;
    activity: StravaActivityRow | null;
    error: string | null;
  }>({ key: null, nonce: 0, activity: null, error: null });

  const needsFetch = Boolean(
    !cachedActivity && lookupKey.kind !== 'invalid' && lookupCacheKey && session && !isDemoMode
  );

  useEffect(() => {
    if (!needsFetch || lookupKey.kind === 'invalid' || !lookupCacheKey) {
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const baseQuery = supabase
          .from('strava_activities')
          .select(
            'id, user_id, strava_activity_id, name, sport_type, legacy_type, activity_category, start_date, activity_date, timezone, moving_time_sec, elapsed_time_sec, distance_m, total_elevation_gain_m, average_speed_mps, max_speed_mps, average_pace_sec_per_km, has_heartrate, average_heartrate, max_heartrate, calories_kcal, is_private, is_manual, trainer, synced_at'
          );

        const { data, error } =
          lookupKey.kind === 'uuid'
            ? await baseQuery.eq('id', lookupKey.value).maybeSingle()
            : await baseQuery.eq('strava_activity_id', lookupKey.value).maybeSingle();

        if (cancelled) return;
        if (error) {
          setFetchState({
            key: lookupCacheKey,
            nonce: retryNonce,
            activity: null,
            error: error.message,
          });
        } else {
          setFetchState({
            key: lookupCacheKey,
            nonce: retryNonce,
            activity: (data as StravaActivityRow | null) ?? null,
            error: null,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setFetchState({
            key: lookupCacheKey,
            nonce: retryNonce,
            activity: null,
            error:
              err instanceof Error ? err.message : 'Aktivität konnte nicht geladen werden.',
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [needsFetch, lookupKey, lookupCacheKey, retryNonce]);

  const hasCurrentFetchResult =
    fetchState.key === lookupCacheKey && fetchState.nonce === retryNonce;
  const isLoading = needsFetch && !hasCurrentFetchResult;
  const errorMessage = hasCurrentFetchResult ? fetchState.error : null;
  const activity = cachedActivity ?? (hasCurrentFetchResult ? fetchState.activity : null);

  // On-Demand Strava-Detaildaten (GPS-Laufkarte, Kilometer-Splits, persoenliche HF-Zonen)
  const [detailRetryNonce, setDetailRetryNonce] = useState(0);
  const [detailFetchState, setDetailFetchState] = useState<{
    activityId: string | null;
    nonce: number;
    source: 'cache' | 'strava' | 'cache_partial_fallback' | null;
    detail: StravaActivityDetailRow | null;
    warnings: string[];
    error: string | null;
  }>({
    activityId: null,
    nonce: 0,
    source: null,
    detail: null,
    warnings: [],
    error: null,
  });

  const canLoadStravaDetail = Boolean(activity?.id && session && !isDemoMode);

  useEffect(() => {
    if (!canLoadStravaDetail || !activity?.id) {
      return;
    }

    let cancelled = false;
    const targetId = activity.id;

    (async () => {
      try {
        const result = await loadStravaActivityDetail(targetId);
        if (cancelled) return;
        setDetailFetchState({
          activityId: targetId,
          nonce: detailRetryNonce,
          source: result.source,
          detail: result.detail,
          warnings: result.warnings,
          error: null,
        });
      } catch (err) {
        if (!cancelled) {
          setDetailFetchState({
            activityId: targetId,
            nonce: detailRetryNonce,
            source: null,
            detail: null,
            warnings: [],
            error:
              err instanceof Error
                ? err.message
                : 'Detaildaten konnten nicht von Strava abgerufen werden.',
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canLoadStravaDetail, activity?.id, detailRetryNonce]);

  const hasCurrentDetailResult =
    Boolean(activity?.id) &&
    detailFetchState.activityId === activity?.id &&
    detailFetchState.nonce === detailRetryNonce;
  const isDetailLoading = canLoadStravaDetail && !hasCurrentDetailResult;
  const activityDetail = hasCurrentDetailResult ? detailFetchState.detail : null;
  const detailSource = hasCurrentDetailResult ? detailFetchState.source : null;
  const detailWarnings = hasCurrentDetailResult ? detailFetchState.warnings : [];
  const detailError = hasCurrentDetailResult ? detailFetchState.error : null;

  const detailMetrics = useMemo(
    () => (activity ? buildActivityDetailMetrics(activity) : null),
    [activity]
  );

  const routeMapVm = useMemo(
    () => (activityDetail ? buildRouteMapViewModel(activityDetail) : null),
    [activityDetail]
  );

  const splitsVm = useMemo(
    () => (activityDetail ? buildSplitsViewModel(activityDetail) : null),
    [activityDetail]
  );

  const hrZonesVm = useMemo(
    () => (activityDetail ? buildHrZonesViewModel(activityDetail) : null),
    [activityDetail]
  );

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/training');
    }
  };

  const handleGoToTraining = () => {
    router.replace('/training');
  };

  const handleRetry = () => {
    setRetryNonce((prev) => prev + 1);
  };

  const handleRetryDetail = () => {
    setDetailRetryNonce((prev) => prev + 1);
  };

  const showSplitsCard = Boolean(
    activity && (activity.activity_category !== 'strength' || splitsVm?.hasSplits)
  );

  return (
    <View style={styles.root}>
      {/* Top Bar */}
      <View
        style={[
          styles.topBar,
          { paddingTop: insets.top + (Platform.OS === 'web' ? 16 : 8) },
        ]}>
        <Pressable
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel="Zurück zur Trainingsübersicht"
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}>
          <SymbolView
            name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
            size={16}
            tintColor={FitnessColors.textPrimary}
          />
          <Text style={styles.backText}>Zurück</Text>
        </Pressable>
        <Text style={styles.topBarTitle} numberOfLines={1}>
          Aktivitätsdetail
        </Text>
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 40 },
        ]}
        showsVerticalScrollIndicator={false}>
        {lookupKey.kind === 'invalid' ? (
          <View style={styles.stateCard}>
            <Text style={styles.stateTitle}>Ungültige Aktivitäts-ID</Text>
            <Text style={styles.stateDesc}>
              Die angeforderte Aktivität konnte nicht eindeutig zugeordnet werden.
            </Text>
            <Pressable
              onPress={handleGoToTraining}
              style={({ pressed }) => [styles.stateActionButton, pressed && styles.pressed]}>
              <Text style={styles.stateActionText}>Zur Trainingsübersicht</Text>
            </Pressable>
          </View>
        ) : isLoading ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="large" color={FitnessColors.recoveryGreen} />
            <Text style={styles.stateTitle}>Aktivität wird geladen…</Text>
            <Text style={styles.stateDesc}>Echte Strava-Daten werden aus Supabase abgerufen.</Text>
          </View>
        ) : errorMessage ? (
          <View style={styles.stateCard}>
            <Text style={styles.errorTitle}>Fehler beim Laden</Text>
            <Text style={styles.stateDesc}>{errorMessage}</Text>
            <Pressable
              onPress={handleRetry}
              style={({ pressed }) => [styles.stateActionButton, pressed && styles.pressed]}>
              <Text style={styles.stateActionText}>Erneut versuchen</Text>
            </Pressable>
          </View>
        ) : !activity || !detailMetrics ? (
          <View style={styles.stateCard}>
            <Text style={styles.stateTitle}>Aktivität nicht gefunden</Text>
            <Text style={styles.stateDesc}>
              Für diese ID liegt aktuell keine importierte Aktivität vor.
            </Text>
            <Pressable
              onPress={handleGoToTraining}
              style={({ pressed }) => [styles.stateActionButton, pressed && styles.pressed]}>
              <Text style={styles.stateActionText}>Zur Trainingsübersicht</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Aktivitaets-Kopf & Kern-Kennzahlen */}
            <View style={styles.heroCard}>
              <View style={styles.heroBadges}>
                <View style={styles.sportPill}>
                  <Text style={styles.sportPillText}>
                    {getGermanSportLabel(activity.sport_type)}
                  </Text>
                </View>
                <View style={styles.categoryPill}>
                  <Text style={styles.categoryPillText}>
                    {getGermanCategoryLabel(activity.activity_category)}
                  </Text>
                </View>
                {activity.is_private && (
                  <View style={styles.categoryPill}>
                    <Text style={styles.categoryPillText}>Privat</Text>
                  </View>
                )}
              </View>

              <Text style={styles.activityName}>{activity.name}</Text>
              <Text style={styles.activityDate}>
                {formatActivityDateTime(activity.start_date)}
              </Text>

              {/* Kern-Kennzahlen (ausschliesslich echte gespeicherte Werte) */}
              <View style={styles.kpiGrid}>
                {detailMetrics.primaryMetrics.map((item) => {
                  const accentColor = resolveAccentColor(item.accent);
                  return (
                    <View key={item.key} style={styles.kpiTile}>
                      <Text style={styles.kpiLabel}>{item.label}</Text>
                      <Text
                        style={[
                          styles.kpiValue,
                          item.isMissing && styles.muted,
                          accentColor ? { color: accentColor } : null,
                        ]}>
                        {item.value}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>

            {/* AP 3.3: Hybrid-Krafttraining – Uebungen & Saetze fuer Strava-Kraftaktivitaeten */}
            {activity.activity_category === 'strength' && session && !isDemoMode && (
              <StravaStrengthDetailCard activity={activity} />
            )}

            {/* Detailanalysen: GPS-Laufkarte, Kilometer-Splits & persoenliche HF-Zonen */}
            {canLoadStravaDetail && (
              <>
                {isDetailLoading ? (
                  <View style={styles.detailLoadingCard}>
                    <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
                    <View style={styles.detailLoadingTextWrap}>
                      <Text style={styles.detailLoadingTitle}>
                        Lade GPS-Strecke, Splits & HF-Zonen…
                      </Text>
                      <Text style={styles.detailLoadingSub}>
                        Prüfe Detail-Cache und rufe fehlende Daten bei Bedarf von Strava ab.
                      </Text>
                    </View>
                  </View>
                ) : detailError ? (
                  <View style={styles.detailErrorCard}>
                    <Text style={styles.errorTitle}>Detaildaten derzeit nicht verfügbar</Text>
                    <Text style={styles.detailErrorText}>{detailError}</Text>
                    <Pressable
                      onPress={handleRetryDetail}
                      style={({ pressed }) => [
                        styles.stateActionButton,
                        pressed && styles.pressed,
                      ]}>
                      <Text style={styles.stateActionText}>Erneut versuchen</Text>
                    </Pressable>
                  </View>
                ) : (
                  <>
                    {/* Kompakter Cache-/Abruf-Status */}
                    {activityDetail && detailSource && (
                      <View style={styles.detailSourceStrip}>
                        <View style={styles.detailSourceBadge}>
                          <Text style={styles.detailSourceBadgeText}>
                            {detailSource === 'cache'
                              ? 'CACHE-HIT'
                              : detailSource === 'strava'
                                ? 'STRAVA LIVE'
                                : 'CACHE-FALLBACK'}
                          </Text>
                        </View>
                        <Text style={styles.detailSourceMeta}>
                          Detaildaten Stand: {formatShortDateTime(activityDetail.fetched_at)}
                        </Text>
                      </View>
                    )}

                    {/* Optionale Hinweise bei teilweise verfuegbaren Daten */}
                    {detailWarnings.length > 0 && (
                      <View style={styles.warningBox}>
                        {detailWarnings.map((w, idx) => (
                          <Text key={idx} style={styles.warningText}>
                            {w}
                          </Text>
                        ))}
                      </View>
                    )}

                    {/* AP 2.3: GPS-Laufkarte */}
                    {routeMapVm && <ActivityRouteMapCard routeMap={routeMapVm} />}

                    {/* AP 2.4: Kilometer-Splits */}
                    {showSplitsCard && splitsVm && <ActivitySplitsCard splits={splitsVm} />}

                    {/* AP 2.5: Persoenliche Herzfrequenzzonen (dynamisch) */}
                    {hrZonesVm && <ActivityHrZonesCard hrZones={hrZonesVm} />}
                  </>
                )}
              </>
            )}

            {/* Weitere Kennzahlen & Metadaten (ausschliesslich echte gespeicherte Werte) */}
            <DashboardCard
              title="Weitere Kennzahlen & Details"
              accentColor={FitnessColors.recoveryGreen}>
              <View style={styles.kpiGrid}>
                {detailMetrics.secondaryMetrics.map((item) => (
                  <View key={item.key} style={styles.kpiTile}>
                    <Text style={styles.kpiLabel}>{item.label}</Text>
                    <Text style={[styles.kpiValue, item.isMissing && styles.muted]}>
                      {item.value}
                    </Text>
                  </View>
                ))}
              </View>

              <View style={styles.metaList}>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Strava-Aktivitäts-ID</Text>
                  <Text style={styles.metaValue}>#{activity.strava_activity_id}</Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Aufzeichnung</Text>
                  <Text style={styles.metaValue}>
                    {activity.is_manual
                      ? 'Manuell erfasst'
                      : activity.trainer
                        ? 'Indoor / Gerät'
                        : 'GPS / Sensor'}
                  </Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Synchronisiert</Text>
                  <Text style={styles.metaValue}>
                    {formatShortDateTime(activity.synced_at)}
                  </Text>
                </View>
              </View>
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: FitnessColors.border,
    backgroundColor: FitnessColors.background,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
  },
  backText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  topBarTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: 0.3,
  },
  topBarSpacer: {
    width: 72,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 18,
    gap: FitnessSpacing.lg,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  heroCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.lg,
    gap: 10,
  },
  heroBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  sportPill: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  sportPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  categoryPill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  categoryPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  activityName: {
    fontSize: 22,
    fontWeight: '900',
    color: FitnessColors.textPrimary,
  },
  activityDate: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 4,
  },
  kpiTile: {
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
  kpiLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  kpiValue: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  muted: {
    color: FitnessColors.textMuted,
  },
  detailLoadingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.lg,
  },
  detailLoadingTextWrap: {
    flex: 1,
    gap: 2,
  },
  detailLoadingTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  detailLoadingSub: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
  },
  detailErrorCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    padding: FitnessSpacing.lg,
    alignItems: 'center',
    gap: 8,
  },
  detailErrorText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
    textAlign: 'center',
  },
  detailSourceStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 4,
  },
  detailSourceBadge: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  detailSourceBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: FitnessColors.recoveryGreen,
  },
  detailSourceMeta: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  warningBox: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 196, 81, 0.35)',
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 13,
    paddingVertical: 9,
    gap: 3,
  },
  warningText: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textPrimary,
  },
  metaList: {
    marginTop: 12,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    paddingTop: 10,
    gap: 8,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  metaLabel: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  metaValue: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  stateCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 28,
    alignItems: 'center',
    gap: 10,
  },
  stateTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    textAlign: 'center',
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
    textAlign: 'center',
  },
  stateDesc: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
    textAlign: 'center',
  },
  stateActionButton: {
    marginTop: 6,
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  stateActionText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  pressed: {
    opacity: 0.78,
  },
}));
