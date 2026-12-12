import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { formatNumberDe, type ActivityViewData } from '@/data/dashboard-viewmodel';

import { DashboardCard } from './dashboard-card';
import { MetricBarChart, ProgressGoalBar } from './metric-charts';
import { createThemedStyles } from '@/context/theme-context';

interface ActivityCardProps {
  data: ActivityViewData;
}

export function ActivityCard({ data }: ActivityCardProps) {
  const styles = useStyles();
  return (
    <DashboardCard
      title="Aktivität"
      accentColor={FitnessColors.recoveryGreen}
      badgeText={data.badgeText}
      badgeColor={data.hasData ? FitnessColors.recoveryGreen : FitnessColors.textSecondary}
      badgeBackground={
        data.hasData ? FitnessColors.recoveryGreenSoft : FitnessColors.surfaceElevated
      }>
      {/* Schritte & Kalorien als klare Analyse-Blöcke */}
      <View style={styles.metricsWrap}>
        <View style={styles.metricBlock}>
          <View style={styles.metricTop}>
            <View style={styles.labelRow}>
              <SymbolView
                name={{ ios: 'figure.walk', android: 'directions_walk', web: 'directions_walk' }}
                size={14}
                tintColor={
                  data.steps !== null ? FitnessColors.recoveryGreen : FitnessColors.textMuted
                }
              />
              <Text style={styles.metricLabel}>SCHRITTE</Text>
            </View>
            {data.stepsTarget === null && data.steps !== null && (
              <Text style={styles.noGoalHint}>Kein Tagesziel hinterlegt</Text>
            )}
          </View>

          <View style={styles.valueRow}>
            <Text style={[styles.bigValue, data.steps === null && styles.mutedValue]}>
              {data.steps !== null ? formatNumberDe(data.steps) : '—'}
            </Text>
            {data.steps !== null && <Text style={styles.unit}>Schritte</Text>}
          </View>

          <ProgressGoalBar
            current={data.steps}
            target={data.stepsTarget}
            accentColor={FitnessColors.recoveryGreen}
          />
        </View>

        <View style={styles.metricDivider} />

        <View style={styles.metricBlock}>
          <View style={styles.metricTop}>
            <View style={styles.labelRow}>
              <SymbolView
                name={{
                  ios: 'flame.fill',
                  android: 'local_fire_department',
                  web: 'local_fire_department',
                }}
                size={14}
                tintColor={
                  data.calories !== null ? FitnessColors.sleepAwake : FitnessColors.textMuted
                }
              />
              <Text style={styles.metricLabel}>KALORIENVERBRAUCH</Text>
            </View>
            {data.caloriesTarget === null && data.calories !== null && (
              <Text style={styles.noGoalHint}>Kein Tagesziel hinterlegt</Text>
            )}
          </View>

          <View style={styles.valueRow}>
            <Text style={[styles.bigValue, data.calories === null && styles.mutedValue]}>
              {data.calories !== null ? formatNumberDe(data.calories) : '—'}
            </Text>
            {data.calories !== null && <Text style={styles.unit}>kcal</Text>}
          </View>

          <ProgressGoalBar
            current={data.calories}
            target={data.caloriesTarget}
            accentColor={FitnessColors.sleepAwake}
            unit="kcal"
          />
        </View>
      </View>

      {/* Kompakte Summen-Zeile */}
      <View style={styles.summaryRow}>
        <View style={styles.summaryCol}>
          <Text style={styles.summaryLabel}>SCHRITTE GESAMT</Text>
          <Text style={styles.summaryValue}>{data.weeklyStepsTotalText}</Text>
        </View>
        <View style={styles.summarySep} />
        <View style={styles.summaryCol}>
          <Text style={styles.summaryLabel}>DURCHSCHNITT</Text>
          <Text style={styles.summaryValue}>{data.weeklyStepsAvgText}</Text>
        </View>
      </View>

      {/* Wochenübersicht Schritte */}
      <MetricBarChart
        title={data.stepsTrendTitle}
        subtitle={data.stepsTrendSubtitle}
        points={data.stepsTrendPoints}
        accentColor={FitnessColors.recoveryGreen}
        minScale={0}
        emptyNote="Noch keine Schrittdaten für die Wochenübersicht vorhanden."
      />
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  metricsWrap: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  metricBlock: {
    gap: 2,
  },
  metricDivider: {
    height: 1,
    backgroundColor: FitnessColors.border,
  },
  metricTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 2,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metricLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: FitnessColors.textSecondary,
  },
  noGoalHint: {
    fontSize: 10,
    color: FitnessColors.textMuted,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  bigValue: {
    fontSize: 30,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
  },
  mutedValue: {
    color: FitnessColors.textMuted,
  },
  unit: {
    fontSize: 13,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: FitnessSpacing.md,
    paddingHorizontal: 6,
  },
  summaryCol: {
    flex: 1,
    gap: 2,
  },
  summarySep: {
    width: 1,
    height: 24,
    backgroundColor: FitnessColors.border,
    marginHorizontal: 12,
  },
  summaryLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  summaryValue: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
}));
