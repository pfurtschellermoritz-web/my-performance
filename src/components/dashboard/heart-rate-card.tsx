import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { HeartRateViewData } from '@/data/dashboard-viewmodel';
import type { HrvDataset } from '@/services/hrv-analytics';

import { DashboardCard } from './dashboard-card';
import { HrvSection } from './hrv-section';
import { MetricBarChart, RangeGaugeBar } from './metric-charts';
import { createThemedStyles } from '@/context/theme-context';

interface HeartRateCardProps {
  data: HeartRateViewData;
  hrvDataset?: HrvDataset;
  isDemoMode?: boolean;
  hrvMigrationPending?: boolean;
  onOpenHrvModal?: (mode?: 'daily' | 'measurements', dateIso?: string) => void;
}

const EMPTY_HRV_DATASET: HrvDataset = { dailyEntries: [], measurements: [] };

export function HeartRateCard({
  data,
  hrvDataset = EMPTY_HRV_DATASET,
  isDemoMode = false,
  hrvMigrationPending = false,
  onOpenHrvModal,
}: HeartRateCardProps) {
  const styles = useStyles();
  return (
    <DashboardCard
      title="Herzfrequenz & HRV"
      accentColor={FitnessColors.heartCoral}
      badgeText={data.badgeText}
      badgeColor={data.hasData ? FitnessColors.heartCoral : FitnessColors.textSecondary}
      badgeBackground={
        data.hasData ? FitnessColors.heartCoralSoft : FitnessColors.surfaceElevated
      }>
      {/* Zusammenhängende Hero-Kennzahlen: Ruhepuls & Tages-Ø */}
      <View style={styles.heroRow}>
        <View style={styles.heroCol}>
          <View style={styles.labelRow}>
            <SymbolView
              name={{ ios: 'heart.fill', android: 'favorite', web: 'favorite' }}
              size={12}
              tintColor={
                data.restingBpm !== null ? FitnessColors.heartCoral : FitnessColors.textMuted
              }
            />
            <Text style={styles.heroLabel}>RUHEPULS</Text>
          </View>
          <View style={styles.valueRow}>
            <Text style={[styles.bigValue, data.restingBpm === null && styles.mutedValue]}>
              {data.restingBpm !== null ? data.restingBpm : '—'}
            </Text>
            {data.restingBpm !== null && <Text style={styles.unit}>bpm</Text>}
          </View>
          <Text style={styles.heroSub}>{data.restingBaselineText}</Text>
        </View>

        <View style={styles.verticalDivider} />

        <View style={styles.heroCol}>
          <View style={styles.labelRow}>
            <SymbolView
              name={{
                ios: 'waveform.path.ecg',
                android: 'monitor_heart',
                web: 'monitor_heart',
              }}
              size={12}
              tintColor={data.avgBpm !== null ? FitnessColors.heartCoral : FitnessColors.textMuted}
            />
            <Text style={styles.heroLabel}>DURCHSCHNITT</Text>
          </View>
          <View style={styles.valueRow}>
            <Text style={[styles.bigValue, data.avgBpm === null && styles.mutedValue]}>
              {data.avgBpm !== null ? data.avgBpm : '—'}
            </Text>
            {data.avgBpm !== null && <Text style={styles.unit}>bpm</Text>}
          </View>
          <Text style={styles.heroSub}>
            {data.sampleCount > 0 ? `${data.sampleCount} Messpunkte` : 'Tagesdurchschnitt'}
          </Text>
        </View>
      </View>

      {/* Flache Min / Max / Spannweite Leiste */}
      <View style={styles.inlineStatsRow}>
        <View style={styles.inlineStat}>
          <Text style={styles.inlineLabel}>MINIMUM</Text>
          <Text style={[styles.inlineValue, data.minBpm === null && styles.mutedValue]}>
            {data.minBpm !== null ? `${data.minBpm} bpm` : '—'}
          </Text>
        </View>
        <View style={styles.inlineStat}>
          <Text style={styles.inlineLabel}>MAXIMUM</Text>
          <Text style={[styles.inlineValue, data.maxBpm === null && styles.mutedValue]}>
            {data.maxBpm !== null ? `${data.maxBpm} bpm` : '—'}
          </Text>
        </View>
        <View style={styles.inlineStat}>
          <Text style={styles.inlineLabel}>SPANNWEITE</Text>
          <Text
            style={[
              styles.inlineValue,
              (data.minBpm === null || data.maxBpm === null) && styles.mutedValue,
            ]}>
            {data.minBpm !== null && data.maxBpm !== null
              ? `${data.maxBpm - data.minBpm} bpm`
              : '—'}
          </Text>
        </View>
      </View>

      {/* Visuelle Tages-Bandbreite */}
      {(data.minBpm !== null || data.avgBpm !== null || data.maxBpm !== null) && (
        <RangeGaugeBar
          min={data.minBpm}
          max={data.maxBpm}
          marker={data.avgBpm}
          scaleMin={40}
          scaleMax={Math.max(180, (data.maxBpm ?? 160) + 10)}
          accentColor={FitnessColors.heartCoral}
          leftLabel={data.minBpm !== null ? `Min ${data.minBpm}` : 'Min —'}
          centerLabel={data.avgBpm !== null ? `Ø ${data.avgBpm} bpm` : undefined}
          rightLabel={data.maxBpm !== null ? `Max ${data.maxBpm}` : 'Max —'}
        />
      )}

      {/* Verlaufsgrafiken im Vordergrund */}
      <MetricBarChart
        title={data.restingTrendTitle}
        subtitle={data.restingTrendSubtitle}
        points={data.restingTrendPoints}
        accentColor={FitnessColors.heartCoral}
        minScale={35}
        emptyNote="Noch kein Ruhepuls-Verlauf vorhanden."
      />

      <MetricBarChart
        title={data.avgTrendTitle}
        subtitle={data.avgTrendSubtitle}
        points={data.avgTrendPoints}
        accentColor={FitnessColors.heartCoral}
        minScale={40}
        emptyNote="Noch kein Herzfrequenz-Verlauf vorhanden."
      />

      {/* Echte HRV-Analyse inkl. Baseline, 7/30/90-Tage-Verlauf, Einzelmessungen & "HRV erfassen" */}
      <HrvSection
        dataset={hrvDataset}
        isDemoMode={isDemoMode}
        demoValueText={data.hrv.available ? data.hrv.valueText : undefined}
        demoNote={data.hrv.note}
        migrationPending={hrvMigrationPending}
        onOpenModal={(mode, dateIso) => onOpenHrvModal?.(mode, dateIso)}
      />
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  heroCol: {
    flex: 1,
    gap: 3,
  },
  verticalDivider: {
    width: 1,
    height: 48,
    backgroundColor: FitnessColors.border,
    marginHorizontal: 12,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  heroLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  bigValue: {
    fontSize: 34,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -1,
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
  heroSub: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
  },
  inlineStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: FitnessSpacing.md,
    paddingHorizontal: 4,
  },
  inlineStat: {
    flex: 1,
    gap: 2,
  },
  inlineLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  inlineValue: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  hrvRow: {
    marginTop: FitnessSpacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  hrvLeft: {
    flex: 1,
    gap: 2,
  },
  hrvTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hrvLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textSecondary,
  },
  hrvBadgePill: {
    backgroundColor: FitnessColors.surfaceSubtle,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: FitnessRadius.pill,
  },
  hrvNote: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  hrvValue: {
    fontSize: 18,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
    fontVariant: ['tabular-nums'],
  },
  hrvBadge: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
}));
