import { SymbolView } from 'expo-symbols';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { HeartRateViewData } from '@/data/dashboard-viewmodel';

import { DashboardCard } from './dashboard-card';
import { MetricBarChart, RangeGaugeBar } from './metric-charts';

interface HeartRateCardProps {
  data: HeartRateViewData;
}

export function HeartRateCard({ data }: HeartRateCardProps) {
  return (
    <DashboardCard
      title="Herzfrequenz"
      badgeText={data.badgeText}
      badgeColor={data.hasData ? FitnessColors.heartCoral : FitnessColors.textSecondary}
      badgeBackground={
        data.hasData ? FitnessColors.heartCoralSoft : FitnessColors.surfaceElevated
      }>
      {/* Primär-Kacheln: Ruhepuls & Tages-Ø */}
      <View style={styles.primaryRow}>
        <View style={styles.primaryTile}>
          <View style={styles.tileHeader}>
            <SymbolView
              name={{ ios: 'heart.fill', android: 'favorite', web: 'favorite' }}
              size={13}
              tintColor={
                data.restingBpm !== null ? FitnessColors.heartCoral : FitnessColors.textMuted
              }
            />
            <Text style={styles.tileLabel}>RUHEPULS</Text>
          </View>
          <View style={styles.valueRow}>
            <Text style={[styles.bigValue, data.restingBpm === null && styles.mutedValue]}>
              {data.restingBpm !== null ? data.restingBpm : '—'}
            </Text>
            {data.restingBpm !== null && <Text style={styles.unit}>bpm</Text>}
          </View>
          <Text style={styles.tileSub}>{data.restingBaselineText}</Text>
        </View>

        <View style={styles.primaryTile}>
          <View style={styles.tileHeader}>
            <SymbolView
              name={{ ios: 'waveform.path.ecg', android: 'monitor_heart', web: 'monitor_heart' }}
              size={13}
              tintColor={data.avgBpm !== null ? FitnessColors.heartCoral : FitnessColors.textMuted}
            />
            <Text style={styles.tileLabel}>DURCHSCHNITT</Text>
          </View>
          <View style={styles.valueRow}>
            <Text style={[styles.bigValue, data.avgBpm === null && styles.mutedValue]}>
              {data.avgBpm !== null ? data.avgBpm : '—'}
            </Text>
            {data.avgBpm !== null && <Text style={styles.unit}>bpm</Text>}
          </View>
          <Text style={styles.tileSub}>
            {data.sampleCount > 0 ? `${data.sampleCount} Messpunkte` : 'Tagesdurchschnitt'}
          </Text>
        </View>
      </View>

      {/* Min / Max Kacheln */}
      <View style={styles.minMaxRow}>
        <View style={styles.miniTile}>
          <Text style={styles.miniLabel}>MINIMUM</Text>
          <Text style={[styles.miniValue, data.minBpm === null && styles.mutedValue]}>
            {data.minBpm !== null ? `${data.minBpm} bpm` : '—'}
          </Text>
        </View>
        <View style={styles.miniTile}>
          <Text style={styles.miniLabel}>MAXIMUM</Text>
          <Text style={[styles.miniValue, data.maxBpm === null && styles.mutedValue]}>
            {data.maxBpm !== null ? `${data.maxBpm} bpm` : '—'}
          </Text>
        </View>
        <View style={styles.miniTile}>
          <Text style={styles.miniLabel}>SPANNWEITE</Text>
          <Text
            style={[
              styles.miniValue,
              (data.minBpm === null || data.maxBpm === null) && styles.mutedValue,
            ]}>
            {data.minBpm !== null && data.maxBpm !== null
              ? `${data.maxBpm - data.minBpm} bpm`
              : '—'}
          </Text>
        </View>
      </View>

      {/* Visuelle Tages-Bandbreite (Min – Ø – Max) */}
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

      {/* HRV-Hinweis (ehrlich: nicht verfügbar, solange kein echter Wert in Supabase existiert) */}
      <View style={styles.hrvRow}>
        <View style={styles.hrvLeft}>
          <Text style={styles.hrvLabel}>HRV (RMSSD)</Text>
          <Text style={styles.hrvNote}>{data.hrv.note}</Text>
        </View>
        <View style={styles.hrvRight}>
          <Text style={[styles.hrvValue, !data.hrv.available && styles.mutedValue]}>
            {data.hrv.available ? `${data.hrv.valueText} ${data.hrv.unit}` : '—'}
          </Text>
          <Text style={styles.hrvBadge}>{data.hrv.badgeText}</Text>
        </View>
      </View>

      {/* 7-Tage Ruhepuls Verlauf */}
      <MetricBarChart
        title={data.restingTrendTitle}
        subtitle={data.restingTrendSubtitle}
        points={data.restingTrendPoints}
        accentColor={FitnessColors.heartCoral}
        minScale={35}
        emptyNote="Noch kein Ruhepuls-Verlauf vorhanden."
      />

      {/* 7-Tage Ø-Herzfrequenz Verlauf */}
      <MetricBarChart
        title={data.avgTrendTitle}
        subtitle={data.avgTrendSubtitle}
        points={data.avgTrendPoints}
        accentColor={FitnessColors.heartCoral}
        minScale={40}
        emptyNote="Noch kein Herzfrequenz-Verlauf vorhanden."
      />
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  primaryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryTile: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 4,
  },
  tileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tileLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    marginTop: 2,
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
  tileSub: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  minMaxRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  miniTile: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 3,
  },
  miniLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  miniValue: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  hrvRow: {
    marginTop: FitnessSpacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  hrvLeft: {
    flex: 1,
    gap: 2,
  },
  hrvLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textSecondary,
  },
  hrvNote: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  hrvRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  hrvValue: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
    fontVariant: ['tabular-nums'],
  },
  hrvBadge: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
});
