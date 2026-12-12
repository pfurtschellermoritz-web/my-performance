import React from 'react';
import { Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { PeriodSummaryViewData } from '@/data/dashboard-viewmodel';

import { DashboardCard } from './dashboard-card';
import { createThemedStyles } from '@/context/theme-context';

interface PeriodSummaryCardProps {
  data: PeriodSummaryViewData;
}

export function PeriodSummaryCard({ data }: PeriodSummaryCardProps) {
  const styles = useStyles();
  const fillPct = Math.min(100, Math.round((data.trackedDays / Math.max(1, data.targetDays)) * 100));

  return (
    <DashboardCard
      title={data.title}
      badgeText={data.badgeText}
      badgeColor={
        data.range === '30d' ? FitnessColors.coachViolet : FitnessColors.recoveryGreen
      }
      badgeBackground={
        data.range === '30d'
          ? FitnessColors.coachVioletSoft
          : FitnessColors.recoveryGreenSoft
      }>
      <Text style={styles.dateSpan}>{data.dateSpanText}</Text>
      <Text style={styles.note}>{data.note}</Text>

      {/* Datenabdeckungs-Fortschritt (z. B. 1 / 7 oder 1 / 30 Tage) */}
      <View style={styles.coverageWrap}>
        <View style={styles.coverageHeader}>
          <Text style={styles.coverageLabel}>DATENBASIS IM ZEITRAUM</Text>
          <Text style={styles.coverageValue}>
            {data.trackedDays} von {data.targetDays} Tagen
          </Text>
        </View>
        <View style={styles.coverageTrack}>
          <View
            style={[
              styles.coverageFill,
              {
                width: `${Math.max(data.trackedDays > 0 ? 5 : 0, fillPct)}%`,
                backgroundColor:
                  data.range === '30d'
                    ? FitnessColors.coachViolet
                    : FitnessColors.recoveryGreen,
              },
            ]}
          />
        </View>
      </View>

      {/* Durchschnittswerte nur aus tatsächlich vorhandenen Tagen */}
      {data.averages.length > 0 && (
        <View style={styles.avgGrid}>
          {data.averages.map((item) => (
            <View key={item.label} style={styles.avgTile}>
              <Text style={styles.avgLabel}>{item.label}</Text>
              <View style={styles.avgValueRow}>
                <Text style={[styles.avgValue, item.value === '—' && styles.mutedValue]}>
                  {item.value}
                </Text>
                {item.unit && <Text style={styles.avgUnit}>{item.unit}</Text>}
              </View>
            </View>
          ))}
        </View>
      )}
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  dateSpan: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    marginBottom: 4,
  },
  note: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  coverageWrap: {
    marginTop: FitnessSpacing.md,
    gap: 6,
  },
  coverageHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  coverageLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  coverageValue: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  coverageTrack: {
    height: 7,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surfaceElevated,
    overflow: 'hidden',
  },
  coverageFill: {
    height: '100%',
    borderRadius: FitnessRadius.pill,
  },
  avgGrid: {
    marginTop: FitnessSpacing.lg,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  avgTile: {
    width: '31%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 3,
  },
  avgLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    color: FitnessColors.textMuted,
  },
  avgValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 3,
  },
  avgValue: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  avgUnit: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  mutedValue: {
    color: FitnessColors.textMuted,
  },
}));
