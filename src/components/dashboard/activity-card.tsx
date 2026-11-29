import { SymbolView } from 'expo-symbols';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { formatNumberDe, type ActivityViewData } from '@/data/dashboard-viewmodel';

import { DashboardCard } from './dashboard-card';
import { MetricBarChart, ProgressGoalBar } from './metric-charts';

interface ActivityCardProps {
  data: ActivityViewData;
}

export function ActivityCard({ data }: ActivityCardProps) {
  return (
    <DashboardCard
      title="Aktivität"
      badgeText={data.badgeText}
      badgeColor={data.hasData ? FitnessColors.recoveryGreen : FitnessColors.textSecondary}
      badgeBackground={
        data.hasData ? FitnessColors.recoveryGreenSoft : FitnessColors.surfaceElevated
      }>
      {/* Schritte-Block */}
      <View style={styles.metricBlock}>
        <View style={styles.metricTop}>
          <View style={styles.labelRow}>
            <SymbolView
              name={{ ios: 'figure.walk', android: 'directions_walk', web: 'directions_walk' }}
              size={15}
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

        {/* Fortschrittsbalken nur bei tatsächlich vorhandenem Tagesziel */}
        <ProgressGoalBar
          current={data.steps}
          target={data.stepsTarget}
          accentColor={FitnessColors.recoveryGreen}
        />
      </View>

      {/* Kalorien-Block */}
      <View style={[styles.metricBlock, styles.blockSpacing]}>
        <View style={styles.metricTop}>
          <View style={styles.labelRow}>
            <SymbolView
              name={{ ios: 'flame.fill', android: 'local_fire_department', web: 'local_fire_department' }}
              size={15}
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

        {/* Fortschrittsbalken nur bei tatsächlich vorhandenem Tagesziel */}
        <ProgressGoalBar
          current={data.calories}
          target={data.caloriesTarget}
          accentColor={FitnessColors.sleepAwake}
          unit="kcal"
        />
      </View>

      {/* Kompakte Summen-Zeile */}
      <View style={styles.summaryRow}>
        <View style={styles.summaryTile}>
          <Text style={styles.summaryLabel}>SCHRITTE GESAMT</Text>
          <Text style={styles.summaryValue}>{data.weeklyStepsTotalText}</Text>
        </View>
        <View style={styles.summaryTile}>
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

const styles = StyleSheet.create({
  metricBlock: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  blockSpacing: {
    marginTop: 10,
  },
  metricTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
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
    fontSize: 28,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.7,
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
    gap: 10,
    marginTop: 10,
  },
  summaryTile: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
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
});
