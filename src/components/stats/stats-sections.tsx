import { SymbolView } from 'expo-symbols';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  SvgMiniBarChart,
  SvgSparkline,
} from '@/components/charts/svg-charts';
import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type {
  HealthMetricTrendData,
  PeriodComparisonSummary,
  PersonalRecordsSummary,
  RunningStatsSummary,
  TrainingProgressionData,
  Vo2MaxTrendData,
} from '@/data/stats-analytics';
import { createThemedStyles } from '@/context/theme-context';

export function RunningStatsSection({
  running,
  comparison,
  periodLabel,
}: {
  running: RunningStatsSummary;
  comparison: PeriodComparisonSummary;
  periodLabel: string;
}) {
  const styles = useStyles();
  return (
    <DashboardCard
      title="Laufstatistiken"
      accentColor={FitnessColors.recoveryGreen}
      badgeText={periodLabel.toUpperCase()}
      badgeColor={FitnessColors.recoveryGreen}
      badgeBackground={FitnessColors.recoveryGreenSoft}>
      <View style={styles.kpiGrid}>
        <View style={styles.kpiTile}>
          <Text style={styles.kpiLabel}>GESAMTKILOMETER</Text>
          <Text
            style={[
              styles.kpiValue,
              running.totalDistanceText !== '—'
                ? { color: FitnessColors.recoveryGreen }
                : styles.muted,
            ]}>
            {running.totalDistanceText}
          </Text>
        </View>

        <View style={styles.kpiTile}>
          <Text style={styles.kpiLabel}>LAUFEINHEITEN</Text>
          <Text style={styles.kpiValue}>{running.runCount}</Text>
        </View>

        <View style={styles.kpiTile}>
          <Text style={styles.kpiLabel}>LAUFZEIT</Text>
          <Text
            style={[
              styles.kpiValue,
              running.totalDurationText === '—' && styles.muted,
            ]}>
            {running.totalDurationText}
          </Text>
        </View>

        <View style={styles.kpiTile}>
          <Text style={styles.kpiLabel}>Ø PACE</Text>
          <Text
            style={[
              styles.kpiValue,
              running.avgPaceText === '—' && styles.muted,
            ]}>
            {running.avgPaceText}
          </Text>
        </View>

        <View style={styles.kpiTile}>
          <Text style={styles.kpiLabel}>Ø DISTANZ / LAUF</Text>
          <Text
            style={[
              styles.kpiValue,
              running.avgDistancePerRunText === '—' && styles.muted,
            ]}>
            {running.avgDistancePerRunText}
          </Text>
        </View>

        <View style={styles.kpiTile}>
          <Text style={styles.kpiLabel}>HÖHENMETER</Text>
          <Text
            style={[
              styles.kpiValue,
              running.totalElevationText === '—' && styles.muted,
            ]}>
            {running.totalElevationText}
          </Text>
        </View>
      </View>

      {/* Vergleich mit dem vorherigen Zeitraum */}
      <View style={styles.comparisonBox}>
        <View style={styles.comparisonHeader}>
          <Text style={styles.comparisonTitle}>ZEITRAUMVERGLEICH</Text>
          <Text style={styles.comparisonSub}>{comparison.label}</Text>
        </View>

        {comparison.available ? (
          <View style={styles.comparisonRow}>
            <View style={styles.comparisonCol}>
              <Text style={styles.comparisonMetricLabel}>LAUF-KM</Text>
              <Text
                style={[
                  styles.comparisonMetricValue,
                  comparison.runKmDelta !== null && comparison.runKmDelta > 0
                    ? { color: FitnessColors.recoveryGreen }
                    : comparison.runKmDelta !== null && comparison.runKmDelta < 0
                      ? { color: FitnessColors.recoveryYellow }
                      : null,
                ]}>
                {comparison.runKmDeltaText}
              </Text>
            </View>
            <View style={styles.comparisonCol}>
              <Text style={styles.comparisonMetricLabel}>EINHEITEN</Text>
              <Text style={styles.comparisonMetricValue}>{comparison.sessionsDeltaText}</Text>
            </View>
            <View style={styles.comparisonCol}>
              <Text style={styles.comparisonMetricLabel}>DAUER</Text>
              <Text style={styles.comparisonMetricValue}>{comparison.durationDeltaText}</Text>
            </View>
          </View>
        ) : (
          <Text style={styles.emptyHintText}>{comparison.note}</Text>
        )}
      </View>
    </DashboardCard>
  );
}

type ProgressionChartMode = 'weekly_km' | 'monthly_km' | 'weekly_sessions' | 'duration';

export function TrainingProgressionSection({
  progression,
}: {
  progression: TrainingProgressionData;
}) {
  const styles = useStyles();
  const [chartMode, setChartMode] = useState<ProgressionChartMode>('weekly_km');

  const modeOptions: { id: ProgressionChartMode; label: string }[] = [
    { id: 'weekly_km', label: 'Woche (km)' },
    { id: 'monthly_km', label: 'Monat (km)' },
    { id: 'weekly_sessions', label: 'Einheiten' },
    { id: 'duration', label: 'Dauer' },
  ];

  const hasAnyWeeklyKm = progression.weeklyKmBars.some((b) => b.value !== null);
  const hasAnyMonthlyKm = progression.monthlyKmBars.some((b) => b.value !== null);
  const hasAnySessions = progression.weeklySessionBars.some((b) => b.value !== null);
  const hasAnyDuration = progression.durationSparkline.some((p) => p.value !== null);

  return (
    <DashboardCard
      title="Trainingsentwicklung"
      accentColor={FitnessColors.trainingBlue}
      badgeText={progression.avgSessionsPerWeekText}
      badgeColor={FitnessColors.trainingBlue}
      badgeBackground={FitnessColors.trainingBlueSoft}>
      <View style={styles.metaStatsRow}>
        <View style={styles.metaStatPill}>
          <Text style={styles.metaStatLabel}>EINHEITEN GESAMT</Text>
          <Text style={styles.metaStatValue}>{progression.totalSessionsInPeriod}</Text>
        </View>
        <View style={styles.metaStatPill}>
          <Text style={styles.metaStatLabel}>TRAININGSDAUER</Text>
          <Text style={styles.metaStatValue}>{progression.totalTrainingDurationText}</Text>
        </View>
      </View>

      {/* Kompakter Chart-Umschalter */}
      <View style={styles.chartModeRow}>
        {modeOptions.map((opt) => {
          const active = chartMode === opt.id;
          return (
            <Pressable
              key={opt.id}
              onPress={() => setChartMode(opt.id)}
              style={({ pressed }) => [
                styles.chartModePill,
                active && styles.chartModePillActive,
                pressed && styles.pressed,
              ]}>
              <Text
                style={[
                  styles.chartModeText,
                  active && styles.chartModeTextActive,
                ]}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Aktives Diagramm */}
      <View style={styles.chartFrame}>
        {chartMode === 'weekly_km' ? (
          hasAnyWeeklyKm ? (
            <>
              <Text style={styles.chartCaption}>Laufkilometer pro Kalenderwoche (Mo–So)</Text>
              <SvgMiniBarChart
                points={progression.weeklyKmBars}
                color={FitnessColors.recoveryGreen}
                height={86}
              />
            </>
          ) : (
            <Text style={styles.emptyHintText}>
              Keine Laufkilometer in den Wochen dieses Zeitraums vorhanden.
            </Text>
          )
        ) : chartMode === 'monthly_km' ? (
          hasAnyMonthlyKm ? (
            <>
              <Text style={styles.chartCaption}>Laufkilometer pro Kalendermonat</Text>
              <SvgMiniBarChart
                points={progression.monthlyKmBars}
                color={FitnessColors.trainingBlue}
                height={86}
              />
            </>
          ) : (
            <Text style={styles.emptyHintText}>
              Keine monatlichen Laufkilometer in diesem Zeitraum vorhanden.
            </Text>
          )
        ) : chartMode === 'weekly_sessions' ? (
          hasAnySessions ? (
            <>
              <Text style={styles.chartCaption}>Alle Trainingseinheiten pro Woche</Text>
              <SvgMiniBarChart
                points={progression.weeklySessionBars}
                color={FitnessColors.coachViolet}
                height={86}
              />
            </>
          ) : (
            <Text style={styles.emptyHintText}>
              Keine Trainingseinheiten in diesem Zeitraum vorhanden.
            </Text>
          )
        ) : hasAnyDuration ? (
          <>
            <Text style={styles.chartCaption}>Trainingsdauer pro Woche (Minuten)</Text>
            <SvgSparkline
              points={progression.durationSparkline}
              color={FitnessColors.recoveryGreen}
              height={76}
              gradientId="statsDurationGrad"
            />
          </>
        ) : (
          <Text style={styles.emptyHintText}>
            Keine Trainingsdauer-Daten in diesem Zeitraum vorhanden.
          </Text>
        )}
      </View>
    </DashboardCard>
  );
}

export function PersonalRecordsSection({
  personalRecords,
  onOpenActivity,
}: {
  personalRecords: PersonalRecordsSummary;
  onOpenActivity: (activityId: string) => void;
}) {
  const styles = useStyles();
  return (
    <DashboardCard
      title="Persönliche Bestleistungen"
      accentColor={FitnessColors.recoveryYellow}
      badgeText={`${personalRecords.eligibleGpsRunCount} GPS-LÄUFE`}
      badgeColor={FitnessColors.recoveryYellow}
      badgeBackground={FitnessColors.recoveryYellowSoft}>
      <View style={styles.prList}>
        {personalRecords.records.map((pr) => {
          const content = (
            <View style={styles.prRowInner}>
              <View style={styles.prLeft}>
                <View style={styles.prTitleRow}>
                  <Text style={styles.prDistanceLabel}>{pr.label}</Text>
                  <Text style={styles.prTargetTag}>{pr.targetKmLabel}</Text>
                </View>
                <Text style={styles.prSubText} numberOfLines={1}>
                  {pr.available
                    ? `${pr.activityDateText ?? ''} · ${pr.distanceText ?? ''}${pr.paceText ? ` · ${pr.paceText}` : ''}`
                    : pr.note}
                </Text>
              </View>

              <View style={styles.prRight}>
                <Text style={[styles.prTimeValue, !pr.available && styles.muted]}>
                  {pr.timeText}
                </Text>
                {pr.available && pr.activityId ? (
                  <SymbolView
                    name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                    size={12}
                    tintColor={FitnessColors.textMuted}
                  />
                ) : null}
              </View>
            </View>
          );

          if (pr.available && pr.activityId) {
            return (
              <Pressable
                key={pr.key}
                onPress={() => onOpenActivity(pr.activityId!)}
                accessibilityRole="button"
                accessibilityLabel={`${pr.label} Bestzeit ${pr.timeText} öffnen`}
                style={({ pressed }) => [styles.prCard, pressed && styles.prCardPressed]}>
                {content}
              </Pressable>
            );
          }

          return (
            <View key={pr.key} style={styles.prCard}>
              {content}
            </View>
          );
        })}
      </View>

      <Text style={styles.footnote}>
        Ausschließlich aus vollständig absolvierten Outdoor-GPS-Läufen ermittelt (keine geschätzten
        Wettkampfzeiten; {personalRecords.excludedRunCount} manuelle/Indoor-Läufe ausgeschlossen).
        Teilabschnitts-Bestzeiten (Strava best_efforts) folgen in Phase 2.
      </Text>
    </DashboardCard>
  );
}

export function Vo2MaxSection({ vo2Max }: { vo2Max: Vo2MaxTrendData }) {
  const styles = useStyles();
  return (
    <DashboardCard
      title="VO₂max Entwicklung"
      accentColor={FitnessColors.recoveryGreen}
      badgeText={vo2Max.hasData ? 'AMAZFIT' : 'KEINE DATEN'}
      badgeColor={vo2Max.hasData ? FitnessColors.recoveryGreen : FitnessColors.textMuted}
      badgeBackground={
        vo2Max.hasData ? FitnessColors.recoveryGreenSoft : FitnessColors.surfaceElevated
      }>
      {!vo2Max.hasData ? (
        <Text style={styles.emptyHintText}>{vo2Max.emptyHint}</Text>
      ) : (
        <View style={styles.trendWrap}>
          <View style={styles.trendHeaderRow}>
            <View>
              <Text style={styles.trendBigValue}>{vo2Max.latestValueText}</Text>
              <Text style={styles.trendSubMeta}>
                Letzter Messwert: {vo2Max.latestDateText ?? '—'} ·{' '}
                {vo2Max.changeCount === 0
                  ? 'keine Wertänderung'
                  : `${vo2Max.changeCount} ${vo2Max.changeCount === 1 ? 'Änderung' : 'Änderungen'}`}
              </Text>
            </View>
            {vo2Max.deltaText && (
              <View style={styles.deltaPill}>
                <Text style={styles.deltaPillText}>{vo2Max.deltaText}</Text>
              </View>
            )}
          </View>

          <View style={styles.chartFrame}>
            <SvgSparkline
              points={vo2Max.sparkline}
              color={FitnessColors.recoveryGreen}
              height={68}
              gradientId="statsVo2Grad"
            />
          </View>

          {vo2Max.milestones.length > 0 && (
            <View style={styles.milestoneList}>
              <Text style={styles.milestoneHeader}>
                WERTÄNDERUNGEN (WIEDERHOLTE IDENTISCHE TAGE DEDUPLIZIERT)
              </Text>
              {vo2Max.milestones.map((m) => (
                <View key={`${m.date}-${m.value}`} style={styles.milestoneRow}>
                  <Text style={styles.milestoneDate}>{m.dateText}</Text>
                  <Text style={styles.milestoneVal}>
                    {String(m.value).replace('.', ',')} ml/kg/min
                  </Text>
                  <Text
                    style={[
                      styles.milestoneDelta,
                      m.deltaFromPrev !== null && m.deltaFromPrev > 0
                        ? { color: FitnessColors.recoveryGreen }
                        : m.deltaFromPrev !== null && m.deltaFromPrev < 0
                          ? { color: FitnessColors.recoveryYellow }
                          : styles.muted,
                    ]}>
                    {m.deltaFromPrev === null
                      ? 'Ausgangswert'
                      : `${m.deltaFromPrev > 0 ? '+' : ''}${String(m.deltaFromPrev).replace('.', ',')}`}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}
    </DashboardCard>
  );
}

export function HealthTrendCard({
  trend,
  color,
}: {
  trend: HealthMetricTrendData;
  color: string;
}) {
  const styles = useStyles();
  return (
    <View style={styles.healthCard}>
      <View style={styles.healthHeaderRow}>
        <View style={styles.healthTitleGroup}>
          <Text style={styles.healthTitle}>{trend.title}</Text>
          {trend.isManual && (
            <View style={styles.manualBadge}>
              <Text style={styles.manualBadgeText}>MANUELL</Text>
            </View>
          )}
        </View>
        <Text style={styles.healthCountMeta}>
          {trend.hasData ? `${trend.dataPointsCount} Messwerte` : 'Keine Daten'}
        </Text>
      </View>

      {!trend.hasData ? (
        <Text style={styles.emptyHintText}>{trend.emptyHint}</Text>
      ) : (
        <>
          <View style={styles.healthValuesRow}>
            <View>
              <Text style={styles.healthMiniLabel}>AKTUELL ({trend.latestDateText ?? '—'})</Text>
              <Text style={[styles.healthBigValue, { color }]}>{trend.latestText}</Text>
            </View>
            <View style={styles.healthRightStats}>
              <Text style={styles.healthMiniLabel}>Ø ZEITRAUM</Text>
              <Text style={styles.healthAvgValue}>{trend.avgText}</Text>
              {trend.rangeText && <Text style={styles.healthRangeText}>{trend.rangeText}</Text>}
            </View>
          </View>

          <SvgSparkline
            points={trend.sparkline}
            color={color}
            height={58}
            gradientId={`statsHealth_${trend.key}`}
          />

          {trend.deltaText && <Text style={styles.healthDeltaText}>{trend.deltaText}</Text>}
        </>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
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
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 3,
  },
  kpiLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  kpiValue: {
    fontSize: 18,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  muted: {
    color: FitnessColors.textMuted,
  },
  comparisonBox: {
    marginTop: 12,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
    gap: 8,
  },
  comparisonHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  comparisonTitle: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.textSecondary,
  },
  comparisonSub: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  comparisonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  comparisonCol: {
    flex: 1,
    gap: 2,
  },
  comparisonMetricLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: FitnessColors.textMuted,
  },
  comparisonMetricValue: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  metaStatsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  metaStatPill: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 2,
  },
  metaStatLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  metaStatValue: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  chartModeRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 10,
  },
  chartModePill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    paddingHorizontal: 4,
    borderRadius: FitnessRadius.sm,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
  },
  chartModePillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  chartModeText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  chartModeTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  chartFrame: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
    gap: 8,
  },
  chartCaption: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  emptyHintText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  prList: {
    gap: 8,
  },
  prCard: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  prCardPressed: {
    opacity: 0.84,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  prRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  prLeft: {
    flex: 1,
    gap: 3,
  },
  prTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  prDistanceLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  prTargetTag: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  prSubText: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  prRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  prTimeValue: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
    fontVariant: ['tabular-nums'],
  },
  footnote: {
    marginTop: 10,
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
  },
  trendWrap: {
    gap: 10,
  },
  trendHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  trendBigValue: {
    fontSize: 22,
    fontWeight: '900',
    color: FitnessColors.recoveryGreen,
    fontVariant: ['tabular-nums'],
  },
  trendSubMeta: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    marginTop: 2,
  },
  deltaPill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  deltaPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  milestoneList: {
    gap: 6,
    marginTop: 2,
  },
  milestoneHeader: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  milestoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  milestoneDate: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  milestoneVal: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  milestoneDelta: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  healthCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.lg,
    gap: 10,
  },
  healthHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  healthTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  healthTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  manualBadge: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  manualBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.7,
    color: FitnessColors.recoveryGreen,
  },
  healthCountMeta: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  healthValuesRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 12,
  },
  healthMiniLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  healthBigValue: {
    fontSize: 22,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  healthRightStats: {
    alignItems: 'flex-end',
    gap: 2,
  },
  healthAvgValue: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  healthRangeText: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  healthDeltaText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.78,
  },
}));
