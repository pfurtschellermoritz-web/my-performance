import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { TrainingViewData } from '@/data/dashboard-viewmodel';

import { DashboardCard } from './dashboard-card';
import { MetricBarChart } from './metric-charts';
import { createThemedStyles } from '@/context/theme-context';

interface TrainingCardProps {
  data: TrainingViewData;
}

export function TrainingCard({ data }: TrainingCardProps) {
  const styles = useStyles();
  const { strava } = data;
  const latest = strava.latestActivity;

  return (
    <DashboardCard
      title="Training & Performance"
      accentColor={FitnessColors.trainingBlue}
      badgeText={data.badgeText}
      badgeColor={FitnessColors.trainingBlue}
      badgeBackground={FitnessColors.trainingBlueSoft}>
      {data.isDemoRun && data.demoTiles ? (
        <>
          <View style={styles.titleRow}>
            <View style={styles.runIconBadge}>
              <SymbolView
                name={{ ios: 'figure.run', android: 'directions_run', web: 'directions_run' }}
                size={20}
                tintColor={FitnessColors.trainingBlue}
              />
            </View>
            <View style={styles.runMeta}>
              <Text style={styles.runTitle}>{data.title}</Text>
              <Text style={styles.runSub}>{data.subtitle}</Text>
            </View>
          </View>

          <View style={styles.statsGrid}>
            {data.demoTiles.map((tile) => (
              <View key={tile.label} style={styles.statTile}>
                <Text style={styles.statLabel}>{tile.label}</Text>
                <View style={styles.statValueRow}>
                  <Text
                    style={[
                      styles.statValue,
                      tile.valueColor ? { color: tile.valueColor } : null,
                    ]}>
                    {tile.value}
                  </Text>
                  {tile.unit && <Text style={styles.statUnit}>{tile.unit}</Text>}
                </View>
                {tile.hint && <Text style={styles.statHint}>{tile.hint}</Text>}
              </View>
            ))}
          </View>

          {data.demoZones && data.demoZones.length > 0 && (
            <View style={styles.zonesSection}>
              <View style={styles.zonesHeader}>
                <Text style={styles.zonesTitle}>HERZFREQUENZZONEN</Text>
                {data.demoZonesSummary && (
                  <Text style={styles.zonesSummary}>{data.demoZonesSummary}</Text>
                )}
              </View>
              <View style={styles.zonesBar}>
                {data.demoZones.map((z) => (
                  <View
                    key={z.zone}
                    style={[styles.zoneSegment, { flex: z.percent, backgroundColor: z.color }]}
                  />
                ))}
              </View>
            </View>
          )}
        </>
      ) : (
        <>
          {/* QUELLE 1: AMAZFIT BALANCE 2 (unveränderte Gesundheits-/Belastungswerte) */}
          <View style={styles.sourceHeader}>
            <View style={styles.sourcePillAmazfit}>
              <Text style={styles.sourcePillAmazfitText}>QUELLE: AMAZFIT BALANCE 2</Text>
            </View>
            <Text style={styles.sourceMeta}>{data.subtitle}</Text>
          </View>

          <View style={styles.heroMetricsRow}>
            <View style={styles.heroMetricCol}>
              <Text style={styles.statLabel}>VO2MAX</Text>
              <View style={styles.statValueRow}>
                <Text style={[styles.statValue, data.vo2Max === null && styles.mutedValue]}>
                  {data.vo2Max !== null ? data.vo2Max : '–'}
                </Text>
                {data.vo2Max !== null && <Text style={styles.statUnit}>ml/kg</Text>}
              </View>
              <Text style={styles.statHint}>
                {data.vo2Max !== null ? 'Zepp Trainingsstatus' : 'Nicht verfügbar'}
              </Text>
            </View>

            <View style={styles.heroMetricDivider} />

            <View style={styles.heroMetricCol}>
              <Text style={styles.statLabel}>TRAINING LOAD</Text>
              <View style={styles.statValueRow}>
                <Text style={[styles.statValue, data.trainingLoad === null && styles.mutedValue]}>
                  {data.trainingLoad !== null ? data.trainingLoad : '–'}
                </Text>
              </View>
              <Text style={styles.statHint}>
                {data.trainingLoad !== null ? 'Aktuelle Belastung' : 'Nicht verfügbar'}
              </Text>
            </View>
          </View>

          {/* Full Recovery Time als unveränderter Rohwert */}
          <View style={styles.recoveryRawBox}>
            <View style={styles.recoveryRawHeader}>
              <Text style={styles.statLabel}>FULL RECOVERY TIME (ROHWERT)</Text>
              <View style={styles.rawPill}>
                <Text style={styles.rawPillText}>UNVERÄNDERT</Text>
              </View>
            </View>
            <Text
              style={[
                styles.recoveryRawValue,
                data.fullRecoveryTimeRaw === null && styles.mutedValue,
              ]}>
              {data.fullRecoveryTimeRaw !== null ? data.fullRecoveryTimeRaw : 'Nicht verfügbar'}
            </Text>
          </View>

          {/* Mehrtages-Verlauf Training Load */}
          <MetricBarChart
            title={data.loadTrendTitle}
            subtitle={data.loadTrendSubtitle}
            points={data.loadTrendPoints}
            accentColor={FitnessColors.trainingBlue}
            minScale={0}
            emptyNote="Noch kein Training-Load-Verlauf vorhanden."
          />

          {/* QUELLE 2: STRAVA (Heute + Letztes Training) */}
          <View style={styles.stravaSection}>
            <View style={styles.stravaHeader}>
              <View style={styles.sourcePillStrava}>
                <SymbolView
                  name={{ ios: 'figure.run', android: 'directions_run', web: 'directions_run' }}
                  size={12}
                  tintColor={FitnessColors.sleepAwake}
                />
                <Text style={styles.sourcePillStravaText}>QUELLE: STRAVA</Text>
              </View>

              <View
                style={[
                  styles.stravaBadge,
                  strava.isConnected && styles.stravaBadgeActive,
                ]}>
                <Text
                  style={[
                    styles.stravaBadgeText,
                    strava.isConnected && styles.stravaBadgeTextActive,
                  ]}>
                  {strava.isConnected ? 'VERBUNDEN' : 'NICHT VERBUNDEN'}
                </Text>
              </View>
            </View>

            {/* Kompakte Trainingsübersicht für den aktuellen Tag */}
            {strava.hasTodayData ? (
              <View style={styles.todaySummaryBox}>
                <Text style={styles.subSectionLabel}>
                  HEUTE ({strava.todayDateLabel}) · TAGESÜBERSICHT
                </Text>
                <View style={styles.todayGrid}>
                  <View style={styles.todayItem}>
                    <Text style={styles.todayLabel}>EINHEITEN</Text>
                    <Text style={styles.todayValue}>{strava.todayWorkoutCount ?? '–'}</Text>
                  </View>
                  <View style={styles.todayItem}>
                    <Text style={styles.todayLabel}>DAUER</Text>
                    <Text style={styles.todayValue}>{strava.todayDurationText}</Text>
                  </View>
                  <View style={styles.todayItem}>
                    <Text style={styles.todayLabel}>DISTANZ</Text>
                    <Text style={styles.todayValue}>{strava.todayDistanceKmText}</Text>
                  </View>
                  <View style={styles.todayItem}>
                    <Text style={styles.todayLabel}>HÖHENM.</Text>
                    <Text style={styles.todayValue}>{strava.todayElevationText}</Text>
                  </View>
                </View>
              </View>
            ) : strava.isConnected ? (
              <View style={styles.todayEmptyPill}>
                <Text style={styles.todayEmptyText}>
                  Heute ({strava.todayDateLabel}) noch keine Strava-Aktivität synchronisiert.
                </Text>
              </View>
            ) : null}

            {/* Letztes echtes Strava-Training */}
            {latest ? (
              <View style={styles.latestBox}>
                <View style={styles.latestTopRow}>
                  <View style={styles.latestTitleWrap}>
                    <Text style={styles.subSectionLabel}>LETZTES TRAINING</Text>
                    <Text style={styles.latestName} numberOfLines={1}>
                      {latest.name}
                    </Text>
                    <Text style={styles.latestDate}>{latest.dateTimeText}</Text>
                  </View>
                  <View style={styles.sportBadge}>
                    <Text style={styles.sportBadgeText}>{latest.sportLabel}</Text>
                  </View>
                </View>

                <View style={styles.latestMetricsGrid}>
                  <View style={styles.latestTile}>
                    <Text style={styles.todayLabel}>TRAININGSART</Text>
                    <Text style={styles.latestValue} numberOfLines={1}>
                      {latest.categoryLabel}
                    </Text>
                  </View>
                  <View style={styles.latestTile}>
                    <Text style={styles.todayLabel}>DAUER</Text>
                    <Text style={styles.latestValue}>{latest.durationText}</Text>
                  </View>

                  {latest.distanceText !== null && (
                    <View style={styles.latestTile}>
                      <Text style={styles.todayLabel}>DISTANZ</Text>
                      <Text style={[styles.latestValue, { color: FitnessColors.trainingBlue }]}>
                        {latest.distanceText}
                      </Text>
                    </View>
                  )}

                  {latest.paceText !== null && (
                    <View style={styles.latestTile}>
                      <Text style={styles.todayLabel}>PACE</Text>
                      <Text style={styles.latestValue}>{latest.paceText}</Text>
                    </View>
                  )}

                  <View style={styles.latestTile}>
                    <Text style={styles.todayLabel}>HERZFREQUENZ</Text>
                    <Text
                      style={[
                        styles.latestValue,
                        latest.avgHeartRateText === '–'
                          ? styles.mutedValue
                          : { color: FitnessColors.heartCoral },
                      ]}>
                      {latest.avgHeartRateText}
                    </Text>
                    {latest.maxHeartRateText !== '–' && (
                      <Text style={styles.latestSubHint}>Max {latest.maxHeartRateText}</Text>
                    )}
                  </View>
                </View>

                <Pressable
                  onPress={() => router.navigate('/training')}
                  style={({ pressed }) => [styles.linkButton, pressed && styles.pressed]}>
                  <Text style={styles.linkButtonText}>Alle Trainings im Training-Tab ansehen</Text>
                  <SymbolView
                    name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                    size={12}
                    tintColor={FitnessColors.trainingBlue}
                  />
                </Pressable>
              </View>
            ) : !strava.isConnected ? (
              <View style={styles.notConnectedBox}>
                <Text style={styles.stravaEmptyText}>
                  Strava ist noch nicht verbunden. Verbinde dein Konto im Training-Tab, um deine
                  echten Läufe, Krafttrainings und Tageswerte hier anzuzeigen.
                </Text>
                <Pressable
                  onPress={() => router.navigate('/training')}
                  style={({ pressed }) => [styles.connectCta, pressed && styles.pressed]}>
                  <Text style={styles.connectCtaText}>Im Training-Tab verbinden</Text>
                  <SymbolView
                    name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                    size={12}
                    tintColor={FitnessColors.background}
                  />
                </Pressable>
              </View>
            ) : (
              <View style={styles.notConnectedBox}>
                <Text style={styles.stravaEmptyText}>
                  Strava ist verbunden, aber es wurden noch keine Aktivitäten synchronisiert.
                </Text>
                <Pressable
                  onPress={() => router.navigate('/training')}
                  style={({ pressed }) => [styles.linkButton, pressed && styles.pressed]}>
                  <Text style={styles.linkButtonText}>Im Training-Tab synchronisieren</Text>
                  <SymbolView
                    name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                    size={12}
                    tintColor={FitnessColors.trainingBlue}
                  />
                </Pressable>
              </View>
            )}
          </View>
        </>
      )}
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: FitnessSpacing.md,
    marginBottom: FitnessSpacing.lg,
  },
  runIconBadge: {
    width: 42,
    height: 42,
    borderRadius: FitnessRadius.md,
    backgroundColor: FitnessColors.trainingBlueSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  runMeta: {
    flex: 1,
    gap: 2,
  },
  runTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.2,
  },
  runSub: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  sourceHeader: {
    gap: 6,
    marginBottom: FitnessSpacing.md,
  },
  sourcePillAmazfit: {
    alignSelf: 'flex-start',
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  sourcePillAmazfitText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.trainingBlue,
  },
  sourceMeta: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  heroMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  heroMetricCol: {
    flex: 1,
  },
  heroMetricDivider: {
    width: 1,
    height: 46,
    backgroundColor: FitnessColors.border,
    marginHorizontal: 12,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  statLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
    marginBottom: 4,
  },
  statValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  statValue: {
    fontSize: 26,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  mutedValue: {
    color: FitnessColors.textMuted,
  },
  statUnit: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  statHint: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  recoveryRawBox: {
    marginTop: 10,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 4,
  },
  recoveryRawHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rawPill: {
    backgroundColor: FitnessColors.surfaceSubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: FitnessRadius.pill,
  },
  rawPillText: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textSecondary,
  },
  recoveryRawValue: {
    fontSize: 20,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  recoveryRawHint: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  stravaSection: {
    marginTop: FitnessSpacing.lg,
    paddingTop: FitnessSpacing.lg,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: 12,
  },
  stravaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sourcePillStrava: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 138, 91, 0.14)',
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  sourcePillStravaText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.sleepAwake,
  },
  stravaBadge: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: FitnessRadius.pill,
  },
  stravaBadgeActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  stravaBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  stravaBadgeTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  subSectionLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
  },
  todaySummaryBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
    gap: 10,
  },
  todayGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  todayItem: {
    flex: 1,
    gap: 2,
  },
  todayLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  todayValue: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  todayEmptyPill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  todayEmptyText: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  latestBox: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 12,
  },
  latestTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  latestTitleWrap: {
    flex: 1,
    gap: 3,
  },
  latestName: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  latestDate: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  sportBadge: {
    backgroundColor: FitnessColors.trainingBlueSoft,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: FitnessRadius.pill,
  },
  sportBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  latestMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  latestTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  latestValue: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  latestSubHint: {
    fontSize: 10,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  notConnectedBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 14,
    gap: 10,
  },
  stravaEmptyText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  connectCta: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 11,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  connectCtaText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  linkButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: FitnessRadius.sm,
    backgroundColor: FitnessColors.trainingBlueSoft,
  },
  linkButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  pressed: {
    opacity: 0.78,
  },
  zonesSection: {
    marginTop: FitnessSpacing.lg,
    paddingTop: FitnessSpacing.md,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: 8,
  },
  zonesHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  zonesTitle: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: FitnessColors.textMuted,
  },
  zonesSummary: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.trainingBlue,
  },
  zonesBar: {
    flexDirection: 'row',
    height: 10,
    borderRadius: FitnessRadius.pill,
    overflow: 'hidden',
    gap: 2,
  },
  zoneSegment: {
    height: '100%',
    borderRadius: 3,
  },
}));
