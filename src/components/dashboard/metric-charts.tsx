import React from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { createThemedStyles } from '@/context/theme-context';

export type DashboardTimeRange = 'today' | '7d' | '30d';

export interface ChartDataPoint {
  key: string;
  label: string;
  value: number;
  displayValue?: string;
  color?: string;
  isLatest?: boolean;
}

/**
 * Einheitlicher Zeitraum-Umschalter (Heute · 7 Tage · 30 Tage).
 */
export function TimeRangeSelector({
  value,
  onChange,
  counts,
}: {
  value: DashboardTimeRange;
  onChange: (next: DashboardTimeRange) => void;
  counts?: { days7: number; days30: number };
}) {
  const styles = useStyles();
  const options: { id: DashboardTimeRange; label: string; sub?: string }[] = [
    { id: 'today', label: 'Heute' },
    {
      id: '7d',
      label: '7 Tage',
      sub: counts ? `${counts.days7}/7` : undefined,
    },
    {
      id: '30d',
      label: '30 Tage',
      sub: counts ? `${counts.days30}/30` : undefined,
    },
  ];

  return (
    <View style={styles.segmentContainer}>
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <Pressable
            key={opt.id}
            onPress={() => onChange(opt.id)}
            style={({ pressed }) => [
              styles.segmentItem,
              active && styles.segmentItemActive,
              pressed && styles.pressed,
            ]}>
            <Text style={[styles.segmentLabel, active && styles.segmentLabelActive]}>
              {opt.label}
            </Text>
            {opt.sub && (
              <Text style={[styles.segmentSub, active && styles.segmentSubActive]}>
                {opt.sub}
              </Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Einheitliches Balkendiagramm für Mehrtages-Verläufe.
 * Sieht auch bei nur 1 vorhandenem Tagesdatensatz bewusst und aufgeräumt aus
 * und erzeugt niemals künstliche Daten für fehlende Tage.
 */
export function MetricBarChart({
  title,
  subtitle,
  points,
  accentColor,
  minScale,
  maxScale,
  emptyNote = 'Keine Verlaufsdaten verfügbar.',
  singleDayNote = '1 Tag erfasst – Mehrtages-Verlauf entsteht nach weiteren Syncs.',
}: {
  title: string;
  subtitle?: string;
  points: ChartDataPoint[];
  accentColor: string;
  minScale?: number;
  maxScale?: number;
  emptyNote?: string;
  singleDayNote?: string;
}) {
  const styles = useStyles();
  const values = points.map((p) => p.value);
  const dataMin = values.length > 0 ? Math.min(...values) : 0;
  const dataMax = values.length > 0 ? Math.max(...values) : 100;

  const lower = minScale !== undefined ? Math.min(minScale, dataMin) : Math.max(0, dataMin * 0.85);
  const upper = maxScale !== undefined ? Math.max(maxScale, dataMax) : Math.max(dataMax, lower + 1);
  const span = Math.max(1, upper - lower);

  return (
    <View style={styles.chartSection}>
      <View style={styles.chartHeader}>
        <Text style={styles.chartTitle}>{title}</Text>
        {subtitle ? <Text style={styles.chartSub}>{subtitle}</Text> : null}
      </View>

      {points.length === 0 ? (
        <Text style={styles.emptyNote}>{emptyNote}</Text>
      ) : points.length === 1 ? (
        <View style={styles.singleDayWrap}>
          <View style={styles.singleBarCol}>
            <Text style={styles.barValueActive}>
              {points[0].displayValue ?? Math.round(points[0].value)}
            </Text>
            <View style={[styles.barTrack, styles.singleBarTrack]}>
              <View
                style={[
                  styles.barFill,
                  {
                    height: Math.max(
                      18,
                      Math.min(54, Math.round(((points[0].value - lower) / span) * 44 + 10))
                    ),
                    backgroundColor: points[0].color ?? accentColor,
                  },
                ]}
              />
            </View>
            <Text style={[styles.barLabel, { color: points[0].color ?? accentColor, fontWeight: '700' }]}>
              {points[0].label}
            </Text>
          </View>
          <View style={styles.singleDayInfo}>
            <Text style={styles.singleDayInfoTitle}>Erster Datensatz erfasst</Text>
            <Text style={styles.singleDayInfoText}>{singleDayNote}</Text>
          </View>
        </View>
      ) : (
        <View style={styles.barsContainer}>
          <View style={styles.gridLines} pointerEvents="none">
            <View style={styles.gridLine} />
            <View style={styles.gridLine} />
            <View style={styles.gridLine} />
          </View>
          <View style={styles.barsRow}>
            {points.map((point) => {
              const barColor = point.color ?? accentColor;
              const ratio = (point.value - lower) / span;
              const height = Math.max(12, Math.min(58, Math.round(ratio * 46 + 12)));
              return (
                <View key={point.key} style={styles.barCol}>
                  <Text
                    style={[
                      styles.barValue,
                      point.isLatest && [styles.barValueActive, { color: barColor }],
                    ]}
                    numberOfLines={1}>
                    {point.displayValue ?? Math.round(point.value)}
                  </Text>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        {
                          height,
                          backgroundColor: barColor,
                          opacity: point.isLatest ? 1 : 0.45,
                        },
                      ]}
                    />
                  </View>
                  <Text
                    style={[
                      styles.barLabel,
                      point.isLatest && { color: FitnessColors.textPrimary, fontWeight: '700' },
                    ]}
                    numberOfLines={1}>
                    {point.label}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
}

/**
 * Visuelle Bereichs-Anzeige (Min – Ø – Max) auf einer klaren Skala.
 * Macht Tageswerte auch bei nur einem vorhandenen Tag sofort visuell greifbar.
 */
export function RangeGaugeBar({
  min,
  max,
  marker,
  scaleMin,
  scaleMax,
  accentColor,
  leftLabel,
  centerLabel,
  rightLabel,
}: {
  min: number | null;
  max: number | null;
  marker: number | null;
  scaleMin: number;
  scaleMax: number;
  accentColor: string;
  leftLabel: string;
  centerLabel?: string;
  rightLabel: string;
}) {
  const styles = useStyles();
  const span = Math.max(1, scaleMax - scaleMin);
  const clampPct = (val: number) =>
    Math.max(0, Math.min(100, ((val - scaleMin) / span) * 100));

  const effectiveMin = min ?? marker ?? max;
  const effectiveMax = max ?? marker ?? min;

  const hasRange = effectiveMin !== null && effectiveMax !== null;
  const startPct = hasRange ? clampPct(Math.min(effectiveMin, effectiveMax)) : 0;
  const endPct = hasRange ? clampPct(Math.max(effectiveMin, effectiveMax)) : 0;
  const widthPct = hasRange ? Math.max(4, endPct - startPct) : 0;
  const markerPct = marker !== null ? clampPct(marker) : null;

  return (
    <View style={styles.rangeWrap}>
      <View style={styles.rangeTrack}>
        {hasRange && (
          <View
            style={[
              styles.rangeSpan,
              {
                left: `${startPct}%`,
                width: `${Math.min(100 - startPct, widthPct)}%`,
                backgroundColor: accentColor,
              },
            ]}
          />
        )}
        {markerPct !== null && (
          <View
            style={[
              styles.rangeMarker,
              {
                left: `${markerPct}%`,
                borderColor: accentColor,
              },
            ]}
          />
        )}
      </View>

      <View style={styles.rangeLabels}>
        <Text style={styles.rangeLabelText}>{leftLabel}</Text>
        {centerLabel ? <Text style={styles.rangeLabelCenter}>{centerLabel}</Text> : null}
        <Text style={styles.rangeLabelText}>{rightLabel}</Text>
      </View>
    </View>
  );
}

/**
 * Fortschrittsbalken für echte Tagesziele (wird nur gerendert, wenn ein echtes Ziel existiert).
 */
export function ProgressGoalBar({
  current,
  target,
  accentColor,
  unit = '',
}: {
  current: number | null;
  target: number | null;
  accentColor: string;
  unit?: string;
}) {
  const styles = useStyles();
  if (target === null || target <= 0) {
    return null;
  }

  const pct = current !== null ? Math.round((current / target) * 100) : 0;
  const fillPct = Math.max(0, Math.min(100, pct));

  return (
    <View style={styles.goalWrap}>
      <View style={styles.goalHeader}>
        <Text style={styles.goalLabel}>
          Ziel: {target.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}
          {unit ? ` ${unit}` : ''}
        </Text>
        <Text style={[styles.goalPct, { color: accentColor }]}>{pct} %</Text>
      </View>
      <View style={styles.goalTrack}>
        <View
          style={[
            styles.goalFill,
            {
              width: `${fillPct}%`,
              backgroundColor: accentColor,
            },
          ]}
        />
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors, isDark) => ({
  segmentContainer: {
    flexDirection: 'row',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 4,
    gap: 4,
  },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: FitnessRadius.md,
  },
  segmentItemActive: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  segmentLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  segmentLabelActive: {
    color: FitnessColors.textPrimary,
  },
  segmentSub: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  segmentSubActive: {
    color: FitnessColors.recoveryGreen,
  },
  pressed: {
    opacity: 0.78,
  },

  // MetricBarChart
  chartSection: {
    marginTop: FitnessSpacing.lg,
    paddingTop: FitnessSpacing.md,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
  },
  chartHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: FitnessSpacing.md,
    gap: 8,
  },
  chartTitle: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: FitnessColors.textMuted,
    textTransform: 'uppercase',
  },
  chartSub: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  emptyNote: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textMuted,
  },
  singleDayWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: FitnessSpacing.lg,
  },
  singleBarCol: {
    width: 56,
    alignItems: 'center',
    gap: 5,
  },
  singleBarTrack: {
    width: 28,
  },
  singleDayInfo: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  singleDayInfoTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  singleDayInfoText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
  },
  barsContainer: {
    position: 'relative',
  },
  gridLines: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 20,
    height: 58,
    justifyContent: 'space-between',
  },
  gridLine: {
    height: 1,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.07)',
  },
  barsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    gap: 6,
  },
  barCol: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
  },
  barValue: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  barValueActive: {
    fontSize: 10,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    width: '100%',
    maxWidth: 24,
    height: 58,
    borderRadius: 6,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.06)',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
    borderRadius: 6,
  },
  barLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },

  // RangeGaugeBar
  rangeWrap: {
    marginTop: FitnessSpacing.md,
    gap: 7,
  },
  rangeTrack: {
    height: 10,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surfaceElevated,
    position: 'relative',
    justifyContent: 'center',
  },
  rangeSpan: {
    position: 'absolute',
    height: '100%',
    borderRadius: FitnessRadius.pill,
    opacity: 0.45,
  },
  rangeMarker: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: FitnessColors.textPrimary,
    borderWidth: 3,
    marginLeft: -7,
  },
  rangeLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rangeLabelText: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  rangeLabelCenter: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },

  // ProgressGoalBar
  goalWrap: {
    marginTop: 10,
    gap: 6,
  },
  goalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  goalLabel: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  goalPct: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  goalTrack: {
    height: 8,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surfaceSubtle,
    overflow: 'hidden',
  },
  goalFill: {
    height: '100%',
    borderRadius: FitnessRadius.pill,
  },
}));
