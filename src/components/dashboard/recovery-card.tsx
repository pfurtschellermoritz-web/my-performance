import React from 'react';
import { Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
  getRecoveryColor,
} from '@/constants/fitness-theme';
import type { RecoveryViewData } from '@/data/dashboard-viewmodel';

import { DashboardCard } from './dashboard-card';
import { MetricBarChart } from './metric-charts';
import { createThemedStyles } from '@/context/theme-context';

interface RecoveryCardProps {
  data: RecoveryViewData;
}

export function RecoveryCard({ data }: RecoveryCardProps) {
  const styles = useStyles();
  const hasScore = typeof data.score === 'number' && !Number.isNaN(data.score);
  const scoreColor = hasScore
    ? getRecoveryColor(data.score as number)
    : FitnessColors.textSecondary;

  return (
    <DashboardCard
      title="Recovery-Faktoren"
      accentColor={FitnessColors.recoveryGreen}
      badgeText={data.badgeText}
      badgeColor={data.badgeColor}
      badgeBackground={data.badgeBackground}>
      {/* Fokus auf die 4 realen Recovery-Basiswerte: Schlaf-Score, Schlafdauer, Ruhepuls, Training Load */}
      {data.metrics.length > 0 && (
        <View style={styles.metricsPanel}>
          <View style={styles.metricsRow}>
            {data.metrics.slice(0, 2).map((item, idx) => (
              <React.Fragment key={item.label}>
                {idx > 0 && <View style={styles.verticalDivider} />}
                <View style={styles.metricCell}>
                  <Text style={styles.metricLabel} numberOfLines={1}>
                    {item.label}
                  </Text>
                  <View style={styles.metricValueRow}>
                    <Text
                      style={[
                        styles.metricValue,
                        item.value === '—' && styles.mutedValue,
                        item.accentColor ? { color: item.accentColor } : null,
                      ]}
                      numberOfLines={1}>
                      {item.value}
                    </Text>
                    {item.unit && item.value !== '—' && (
                      <Text style={styles.metricUnit}>{item.unit}</Text>
                    )}
                  </View>
                </View>
              </React.Fragment>
            ))}
          </View>

          {data.metrics.length > 2 && (
            <>
              <View style={styles.horizontalDivider} />
              <View style={styles.metricsRow}>
                {data.metrics.slice(2, 4).map((item, idx) => (
                  <React.Fragment key={item.label}>
                    {idx > 0 && <View style={styles.verticalDivider} />}
                    <View style={styles.metricCell}>
                      <Text style={styles.metricLabel} numberOfLines={1}>
                        {item.label}
                      </Text>
                      <View style={styles.metricValueRow}>
                        <Text
                          style={[
                            styles.metricValue,
                            item.value === '—' && styles.mutedValue,
                            item.accentColor ? { color: item.accentColor } : null,
                          ]}
                          numberOfLines={1}>
                          {item.value}
                        </Text>
                        {item.unit && item.value !== '—' && (
                          <Text style={styles.metricUnit}>{item.unit}</Text>
                        )}
                      </View>
                    </View>
                  </React.Fragment>
                ))}
              </View>
            </>
          )}
        </View>
      )}

      {/* Kompakte Statuszeile ohne doppelten Recovery-Kreis */}
      <View style={styles.statusFooter}>
        <View style={styles.statusLeft}>
          <Text style={styles.statusTitle}>
            {hasScore
              ? `${data.headline}: ${Math.round(data.score as number)} %`
              : data.headline}
          </Text>
          <Text style={styles.statusSub}>{data.summary}</Text>
        </View>
        <View style={styles.statusRight}>
          <Text style={styles.statusPillLabel}>{data.pillLabel}</Text>
          <Text style={[styles.statusPillValue, hasScore && { color: scoreColor }]}>
            {data.pillValue}
          </Text>
        </View>
      </View>

      {/* Mehrtages-Verlauf */}
      <MetricBarChart
        title={data.trendTitle}
        subtitle={data.trendSubtitle}
        points={data.trendPoints}
        accentColor={FitnessColors.recoveryGreen}
        minScale={0}
        maxScale={100}
        emptyNote={data.trendEmptyNote ?? 'Noch keine Verlaufsdaten vorhanden.'}
      />
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  metricsPanel: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  verticalDivider: {
    width: 1,
    height: 36,
    backgroundColor: FitnessColors.border,
    marginHorizontal: 12,
  },
  horizontalDivider: {
    height: 1,
    backgroundColor: FitnessColors.border,
  },
  metricCell: {
    flex: 1,
    gap: 3,
  },
  metricLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
  },
  metricValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  metricValue: {
    fontSize: 28,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.7,
    fontVariant: ['tabular-nums'],
  },
  metricUnit: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  mutedValue: {
    color: FitnessColors.textMuted,
  },
  statusFooter: {
    marginTop: FitnessSpacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 4,
  },
  statusLeft: {
    flex: 1,
    gap: 2,
  },
  statusTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  statusSub: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  statusRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  statusPillLabel: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  statusPillValue: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
}));
