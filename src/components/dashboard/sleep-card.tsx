import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { SleepViewData } from '@/data/dashboard-viewmodel';

import { DashboardCard } from './dashboard-card';
import { MetricBarChart } from './metric-charts';
import { createThemedStyles } from '@/context/theme-context';

interface SleepCardProps {
  data: SleepViewData;
}

export function SleepCard({ data }: SleepCardProps) {
  const styles = useStyles();
  return (
    <DashboardCard
      title="Schlaf"
      accentColor={FitnessColors.sleepDeep}
      badgeText={data.badgeText}
      badgeColor={data.hasData ? FitnessColors.sleepRem : FitnessColors.textSecondary}
      badgeBackground={data.hasData ? FitnessColors.sleepSoft : FitnessColors.surfaceElevated}>
      {/* Top Hero Row */}
      <View style={styles.topRow}>
        <View style={styles.durationBlock}>
          <View style={styles.durationTitleRow}>
            <SymbolView
              name={{ ios: 'moon.stars.fill', android: 'bedtime', web: 'bedtime' }}
              size={18}
              tintColor={FitnessColors.sleepDeep}
            />
            <Text style={styles.durationPrimary}>{data.durationShort}</Text>
          </View>
          <Text style={styles.durationSub}>{data.durationSub}</Text>
        </View>

        <View style={styles.scoreBlock}>
          <Text style={styles.scoreLabel}>{data.rightPillLabel}</Text>
          <Text style={styles.scoreValue}>{data.rightPillValue}</Text>
        </View>
      </View>

      {/* Proportional Stacked Sleep Phases Bar + Kompakte Legende */}
      {data.phases.length > 0 ? (
        <>
          <View style={styles.phasesBarContainer}>
            <View style={styles.phasesBar}>
              {data.phases.map((phase) => (
                <View
                  key={phase.id}
                  style={[
                    styles.phaseSegment,
                    {
                      flex: Math.max(phase.percent, 1),
                      backgroundColor: phase.color,
                    },
                  ]}
                />
              ))}
            </View>
            <View style={styles.timelineLabels}>
              <Text style={styles.timelineText}>{data.windowStart ?? ''}</Text>
              <Text style={styles.timelineText}>{data.qualitySummary}</Text>
              <Text style={styles.timelineText}>{data.windowEnd ?? ''}</Text>
            </View>
          </View>

          <View style={styles.phasesLegend}>
            {data.phases.map((phase) => (
              <View key={phase.id} style={styles.phaseItem}>
                <View style={styles.phaseItemTop}>
                  <View style={[styles.phaseDot, { backgroundColor: phase.color }]} />
                  <Text style={styles.phaseName}>{phase.label}</Text>
                  <Text style={styles.phasePercent}>{phase.percent}%</Text>
                </View>
                <Text style={styles.phaseDuration}>{phase.duration}</Text>
              </View>
            ))}
          </View>
        </>
      ) : (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>
            {data.phasesEmptyNote ?? 'Keine Schlafphasen für diesen Tag verfügbar.'}
          </Text>
        </View>
      )}

      {data.napNote && <Text style={styles.napNote}>{data.napNote}</Text>}

      {/* Mehrtages-Verlauf Schlafdauer */}
      {data.trendTitle && (
        <MetricBarChart
          title={data.trendTitle}
          subtitle={data.trendSubtitle}
          points={data.trendPoints}
          accentColor={FitnessColors.sleepDeep}
          minScale={0}
          maxScale={600}
          emptyNote="Noch kein Schlafdauer-Verlauf vorhanden."
        />
      )}
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: FitnessSpacing.md,
  },
  durationBlock: {
    flex: 1,
    gap: 4,
  },
  durationTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  durationPrimary: {
    fontSize: 30,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
  },
  durationSub: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  scoreBlock: {
    alignItems: 'flex-end',
    gap: 2,
  },
  scoreLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
  },
  scoreValue: {
    fontSize: 22,
    fontWeight: '800',
    color: FitnessColors.sleepRem,
    fontVariant: ['tabular-nums'],
  },
  phasesBarContainer: {
    marginTop: FitnessSpacing.lg,
    gap: 8,
  },
  phasesBar: {
    flexDirection: 'row',
    height: 12,
    borderRadius: FitnessRadius.pill,
    overflow: 'hidden',
    gap: 3,
    backgroundColor: FitnessColors.surfaceElevated,
  },
  phaseSegment: {
    height: '100%',
    borderRadius: 4,
  },
  timelineLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  timelineText: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  phasesLegend: {
    marginTop: FitnessSpacing.md,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  phaseItem: {
    width: '46%',
    flexGrow: 1,
    gap: 2,
  },
  phaseItemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  phaseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  phaseName: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
    flex: 1,
  },
  phasePercent: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  phaseDuration: {
    fontSize: 15,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
    paddingLeft: 14,
  },
  emptyBox: {
    marginTop: FitnessSpacing.md,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  emptyText: {
    fontSize: 12,
    color: FitnessColors.textMuted,
  },
  napNote: {
    marginTop: FitnessSpacing.md,
    fontSize: 12,
    color: FitnessColors.sleepRem,
    fontWeight: '600',
  },
}));
