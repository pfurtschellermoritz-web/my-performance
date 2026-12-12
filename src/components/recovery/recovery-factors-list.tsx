import React from 'react';
import { Text, View } from 'react-native';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
  getRecoveryColor,
} from '@/constants/fitness-theme';
import type { RecoveryFactorViewItem } from '@/data/recovery-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

interface RecoveryFactorsListProps {
  factors: RecoveryFactorViewItem[];
  coveragePct: number;
}

export function RecoveryFactorsList({
  factors,
  coveragePct,
}: RecoveryFactorsListProps) {
  const styles = useStyles();
  return (
    <DashboardCard
      title="Recovery-Faktoren"
      accentColor={FitnessColors.trainingBlue}
      badgeText={`${coveragePct} % ABDECKUNG`}
      badgeColor={FitnessColors.trainingBlue}
      badgeBackground={FitnessColors.trainingBlueSoft}>
      <View style={styles.list}>
        {factors.map((factor) => {
          const scoreColor =
            factor.factorScore !== null
              ? getRecoveryColor(factor.factorScore)
              : FitnessColors.textMuted;

          return (
            <View
              key={factor.key}
              style={[styles.row, !factor.available && styles.rowInactive]}>
              {/* Kopfzeile: Faktor-Name, Datenqualität, Einzel-Score */}
              <View style={styles.topRow}>
                <View style={styles.titleBlock}>
                  <Text style={styles.factorLabel}>{factor.label}</Text>
                  <Text style={styles.qualityLabel}>{factor.dataQualityLabel}</Text>
                </View>

                <View style={styles.scoreWrap}>
                  <Text style={[styles.factorScore, { color: scoreColor }]}>
                    {factor.factorScore !== null ? Math.round(factor.factorScore) : '—'}
                  </Text>
                  {factor.factorScore !== null && <Text style={styles.scoreMax}>/100</Text>}
                </View>
              </View>

              {/* Messwert · Baseline · Abweichung */}
              <View style={styles.metricsRow}>
                <View style={styles.metricCell}>
                  <Text style={styles.microLabel}>AKTUELL</Text>
                  <Text style={styles.metricVal} numberOfLines={1}>
                    {factor.rawDisplay}
                  </Text>
                </View>
                <View style={styles.metricCell}>
                  <Text style={styles.microLabel}>BASELINE</Text>
                  <Text style={styles.metricVal} numberOfLines={1}>
                    {factor.baselineDisplay}
                  </Text>
                </View>
                <View style={styles.metricCellRight}>
                  <Text style={styles.microLabel}>ABWEICHUNG</Text>
                  <Text style={styles.metricVal} numberOfLines={1}>
                    {factor.deviationDisplay}
                  </Text>
                </View>
              </View>

              {/* Transparente Gewichtung: Zielgewicht vs. Effektives Gewicht + Beitrag */}
              <View style={styles.weightsRow}>
                <Text style={styles.weightText}>
                  Ziel {factor.targetWeightPct} % · Effektiv {factor.effectiveWeightPct} %
                </Text>
                <Text
                  style={[
                    styles.pointsText,
                    factor.available && { color: FitnessColors.textPrimary },
                  ]}>
                  {factor.available
                    ? `+${factor.pointsContribution.toFixed(1).replace('.', ',')} Pkt.`
                    : 'Nicht gewichtet'}
                </Text>
              </View>

              <Text style={styles.explanation}>{factor.explanation}</Text>
            </View>
          );
        })}
      </View>
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  list: {
    gap: 10,
  },
  row: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 13,
    gap: 9,
  },
  rowInactive: {
    opacity: 0.72,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  factorLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  qualityLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  scoreWrap: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  factorScore: {
    fontSize: 22,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  scoreMax: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
    marginLeft: 1,
  },
  metricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    paddingTop: 8,
  },
  metricCell: {
    flex: 1,
    gap: 2,
  },
  metricCellRight: {
    flex: 0.9,
    alignItems: 'flex-end',
    gap: 2,
  },
  microLabel: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  metricVal: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  weightsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  weightText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  pointsText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  explanation: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
}));
