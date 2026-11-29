import { SymbolView } from 'expo-symbols';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { SleepViewData } from '@/data/dashboard-viewmodel';

import { DashboardCard } from './dashboard-card';
import { MetricBarChart } from './metric-charts';

interface SleepCardProps {
  data: SleepViewData;
}

export function SleepCard({ data }: SleepCardProps) {
  return (
    <DashboardCard
      title="Schlaf"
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

        <View style={styles.qualityPill}>
          <Text style={styles.qualityLabel}>{data.rightPillLabel}</Text>
          <Text style={styles.qualityValue}>{data.rightPillValue}</Text>
        </View>
      </View>

      {/* Proportional Stacked Sleep Phases Bar */}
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

          {/* 2x2 Sleep Phases Breakdown */}
          <View style={styles.phasesGrid}>
            {data.phases.map((phase) => (
              <View key={phase.id} style={styles.phaseTile}>
                <View style={styles.phaseTileHeader}>
                  <View style={[styles.phaseDot, { backgroundColor: phase.color }]} />
                  <Text style={styles.phaseName}>{phase.label}</Text>
                  <Text style={styles.phasePercent}>{phase.percent} %</Text>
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

const styles = StyleSheet.create({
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
    fontSize: 25,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  durationSub: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  qualityPill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'flex-end',
  },
  qualityLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  qualityValue: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.sleepRem,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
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
  phasesGrid: {
    marginTop: FitnessSpacing.lg,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  phaseTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  phaseTileHeader: {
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
  },
  emptyBox: {
    marginTop: FitnessSpacing.lg,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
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
});
