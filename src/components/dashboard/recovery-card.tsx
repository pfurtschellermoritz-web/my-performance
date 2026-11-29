import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { RecoveryViewData } from '@/data/dashboard-viewmodel';

import { CircularProgressRing } from './circular-progress-ring';
import { DashboardCard } from './dashboard-card';
import { MetricBarChart } from './metric-charts';

interface RecoveryCardProps {
  data: RecoveryViewData;
}

export function RecoveryCard({ data }: RecoveryCardProps) {
  return (
    <DashboardCard
      title="Recovery Score"
      badgeText={data.badgeText}
      badgeColor={data.badgeColor}
      badgeBackground={data.badgeBackground}>
      <View style={styles.heroRow}>
        <CircularProgressRing
          value={data.score}
          size={156}
          strokeWidth={13}
          label={data.ringLabel}
          statusText={data.ringStatusText}
        />

        <View style={styles.heroInfo}>
          <Text style={styles.headline}>{data.headline}</Text>
          <Text style={styles.summary}>{data.summary}</Text>

          <View style={styles.strainPill}>
            <Text style={styles.strainLabel}>{data.pillLabel}</Text>
            <Text style={styles.strainValue}>{data.pillValue}</Text>
          </View>
        </View>
      </View>

      {/* Einheitliches Trend-Diagramm */}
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

const styles = StyleSheet.create({
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: FitnessSpacing.lg,
  },
  heroInfo: {
    flex: 1,
    gap: FitnessSpacing.sm,
  },
  headline: {
    fontSize: 16,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.2,
  },
  summary: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
  },
  strainPill: {
    marginTop: 4,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: FitnessColors.border,
  },
  strainLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  strainValue: {
    fontSize: 15,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
});
