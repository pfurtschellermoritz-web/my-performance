import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
  getRecoveryColor,
} from '@/constants/fitness-theme';
import type {
  RecoveryTimeWindow,
  RecoveryTrendViewData,
} from '@/data/recovery-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

interface RecoveryTrendChartProps {
  data: RecoveryTrendViewData;
  onChangeWindow: (next: RecoveryTimeWindow) => void;
}

const WINDOWS: RecoveryTimeWindow[] = [7, 30, 90];

export function RecoveryTrendChart({
  data,
  onChangeWindow,
}: RecoveryTrendChartProps) {
  const styles = useStyles();
  const isDetailed7d = data.windowDays === 7;
  const firstPoint = data.points[0];
  const midPoint = data.points[Math.floor(data.points.length / 2)];
  const lastPoint = data.points[data.points.length - 1];

  return (
    <DashboardCard
      title="Recovery-Verlauf"
      accentColor={FitnessColors.recoveryGreen}
      rightSlot={
        <View style={styles.windowRow}>
          {WINDOWS.map((w) => {
            const active = data.windowDays === w;
            return (
              <Pressable
                key={w}
                onPress={() => onChangeWindow(w)}
                style={[styles.windowPill, active && styles.windowPillActive]}>
                <Text
                  style={[
                    styles.windowPillText,
                    active && styles.windowPillTextActive,
                  ]}>
                  {w}T
                </Text>
              </Pressable>
            );
          })}
        </View>
      }>
      {/* Kompakte Kennzahlen-Leiste */}
      <View style={styles.statsStrip}>
        <View style={styles.statCol}>
          <Text style={styles.statLabel}>MEDIAN</Text>
          <Text style={styles.statValue}>
            {data.medianScore !== null ? `${Math.round(data.medianScore)} %` : '—'}
          </Text>
        </View>
        <View style={styles.statSep} />
        <View style={styles.statCol}>
          <Text style={styles.statLabel}>BERECHNET</Text>
          <Text style={styles.statValue}>
            {data.validDays}/{data.windowDays} T.
          </Text>
        </View>
        <View style={styles.statSep} />
        <View style={styles.statCol}>
          <Text style={styles.statLabel}>LÜCKEN</Text>
          <Text style={[styles.statValue, data.gapDays > 0 && styles.mutedValue]}>
            {data.gapDays} T.
          </Text>
        </View>
      </View>

      {/* Diagramm: Echte Werte + explizite Lücken (niemals 0!) */}
      {data.validDays === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>
            Im gewählten {data.windowDays}-Tage-Fenster liegen noch keine berechenbaren
            Recovery Scores vor (mindestens 2 Kernfaktoren erforderlich).
          </Text>
        </View>
      ) : isDetailed7d ? (
        <View style={styles.chart7Wrap}>
          <View style={styles.bars7Row}>
            {data.points.map((pt, idx) => {
              const isLatest = idx === data.points.length - 1;
              const barColor =
                pt.score !== null ? getRecoveryColor(pt.score) : 'transparent';
              const barHeight =
                pt.score !== null
                  ? Math.max(10, Math.round((pt.score / 100) * 68))
                  : 0;

              return (
                <View key={pt.metricDate} style={styles.bar7Col}>
                  <Text
                    style={[
                      styles.barValue,
                      pt.isGap && styles.mutedValue,
                      isLatest && pt.score !== null && { color: barColor, fontWeight: '800' },
                    ]}
                    numberOfLines={1}>
                    {pt.score !== null ? Math.round(pt.score) : '—'}
                  </Text>

                  <View style={[styles.bar7Track, pt.isGap && styles.barGapTrack]}>
                    {!pt.isGap && (
                      <View
                        style={[
                          styles.bar7Fill,
                          {
                            height: barHeight,
                            backgroundColor: barColor,
                            opacity: isLatest ? 1 : 0.72,
                          },
                        ]}
                      />
                    )}
                  </View>

                  <Text
                    style={[
                      styles.barLabel,
                      isLatest && { color: FitnessColors.textPrimary, fontWeight: '700' },
                    ]}
                    numberOfLines={1}>
                    {pt.shortDateLabel}
                  </Text>

                  {/* Check-in / Safety-Override Indikatorpunkt */}
                  <View
                    style={[
                      styles.checkInDot,
                      pt.safetyOverrideActive
                        ? { backgroundColor: FitnessColors.recoveryRed }
                        : pt.hasCheckIn
                          ? { backgroundColor: FitnessColors.trainingBlue }
                          : { backgroundColor: 'transparent' },
                    ]}
                  />
                </View>
              );
            })}
          </View>
        </View>
      ) : (
        /* 30T / 90T kompakte Timeline ohne überfüllte Labels */
        <View style={styles.denseWrap}>
          <View style={styles.denseBarsRow}>
            {data.points.map((pt, idx) => {
              const isLatest = idx === data.points.length - 1;
              if (pt.isGap || pt.score === null) {
                return <View key={pt.metricDate} style={styles.denseGapSlot} />;
              }
              const barColor = getRecoveryColor(pt.score);
              const height = Math.max(6, Math.round((pt.score / 100) * 68));
              return (
                <View key={pt.metricDate} style={styles.denseCol}>
                  <View
                    style={[
                      styles.denseFill,
                      {
                        height,
                        backgroundColor: barColor,
                        opacity: isLatest ? 1 : 0.75,
                      },
                    ]}
                  />
                  {pt.safetyOverrideActive && <View style={styles.denseOverrideDot} />}
                </View>
              );
            })}
          </View>

          <View style={styles.denseAxisRow}>
            <Text style={styles.axisLabel}>{firstPoint?.shortDateLabel ?? ''}</Text>
            <Text style={styles.axisLabel}>{midPoint?.shortDateLabel ?? ''}</Text>
            <Text style={[styles.axisLabel, styles.axisLabelActive]}>
              {lastPoint?.shortDateLabel ?? ''}
            </Text>
          </View>
        </View>
      )}

      {/* Legende Check-in-Punkte & Trend-Hinweis */}
      <View style={styles.legendRow}>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: FitnessColors.trainingBlue }]} />
          <Text style={styles.legendText}>Check-in</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: FitnessColors.recoveryRed }]} />
          <Text style={styles.legendText}>Schutz-Override</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, styles.legendGapDot]} />
          <Text style={styles.legendText}>Datenlücke</Text>
        </View>
      </View>

      {data.trendNotice && <Text style={styles.trendNotice}>{data.trendNotice}</Text>}

      {/* Pflicht-Transparenzhinweis zur rückwirkenden historischen Berechnung */}
      <Text style={styles.transparencyNote}>{data.transparencyNote}</Text>
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors, isDark) => ({
  windowRow: {
    flexDirection: 'row',
    gap: 4,
  },
  windowPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surface,
  },
  windowPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
  },
  windowPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  windowPillTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  statsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    paddingVertical: 10,
    paddingHorizontal: 6,
    marginBottom: FitnessSpacing.md,
  },
  statCol: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statSep: {
    width: 1,
    height: 22,
    backgroundColor: FitnessColors.border,
  },
  statLabel: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  statValue: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  mutedValue: {
    color: FitnessColors.textMuted,
  },
  emptyBox: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  emptyText: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  chart7Wrap: {
    paddingTop: 4,
  },
  bars7Row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 6,
  },
  bar7Col: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  barValue: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  bar7Track: {
    width: '100%',
    maxWidth: 26,
    height: 68,
    borderRadius: 6,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.06)',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barGapTrack: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.16)',
    backgroundColor: 'transparent',
  },
  bar7Fill: {
    width: '100%',
    borderRadius: 6,
  },
  barLabel: {
    fontSize: 9,
    fontWeight: '600',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  checkInDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  denseWrap: {
    gap: 8,
  },
  denseBarsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 76,
    gap: 1.5,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  denseCol: {
    flex: 1,
    height: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  denseFill: {
    width: '100%',
    borderRadius: 2,
  },
  denseGapSlot: {
    flex: 1,
    height: 2,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.12)',
  },
  denseOverrideDot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: FitnessColors.recoveryRed,
    marginTop: 2,
  },
  denseAxisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  axisLabel: {
    fontSize: 10,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  axisLabelActive: {
    color: FitnessColors.textPrimary,
    fontWeight: '700',
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    marginTop: FitnessSpacing.md,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  legendGapDot: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: FitnessColors.textMuted,
  },
  legendText: {
    fontSize: 10,
    color: FitnessColors.textMuted,
  },
  trendNotice: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  transparencyNote: {
    marginTop: 10,
    fontSize: 10,
    lineHeight: 15,
    color: FitnessColors.textMuted,
  },
}));
