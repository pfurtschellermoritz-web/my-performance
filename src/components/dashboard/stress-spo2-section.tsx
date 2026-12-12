import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { Spo2ViewData, StressViewData } from '@/data/dashboard-viewmodel';

import { DashboardCard } from './dashboard-card';
import { MetricBarChart, RangeGaugeBar } from './metric-charts';
import { createThemedStyles } from '@/context/theme-context';

interface StressSpo2SectionProps {
  stress: StressViewData;
  spo2: Spo2ViewData;
}

export function StressSpo2Section({ stress, spo2 }: StressSpo2SectionProps) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      {/* STRESS */}
      <DashboardCard
        title="Stress"
        accentColor={FitnessColors.recoveryYellow}
        badgeText={stress.badgeText}
        badgeColor={
          stress.hasData ? FitnessColors.recoveryYellow : FitnessColors.textSecondary
        }
        badgeBackground={
          stress.hasData ? FitnessColors.recoveryYellowSoft : FitnessColors.surfaceElevated
        }>
        <View style={styles.heroRow}>
          <View style={styles.heroLeft}>
            <View style={styles.heroIconRow}>
              <SymbolView
                name={{ ios: 'bolt.fill', android: 'bolt', web: 'bolt' }}
                size={16}
                tintColor={
                  stress.hasData ? FitnessColors.recoveryYellow : FitnessColors.textMuted
                }
              />
              <Text style={[styles.heroValue, stress.avg === null && styles.mutedValue]}>
                {stress.avg !== null ? stress.avg : '—'}
              </Text>
              {stress.avg !== null && <Text style={styles.heroUnit}>/ 100</Text>}
            </View>
            <Text style={styles.heroSub}>
              Durchschnittlicher Stresswert
              {stress.sampleCount > 0 ? ` · ${stress.sampleCount} Messungen` : ''}
            </Text>
          </View>
        </View>

        {/* Flache 3-Spalten-Leiste: Durchschnitt, Letzter, Maximum */}
        <View style={styles.triStrip}>
          <View style={styles.triCol}>
            <Text style={styles.triLabel}>DURCHSCHNITT</Text>
            <Text style={[styles.triValue, stress.avg === null && styles.mutedValue]}>
              {stress.avg !== null ? stress.avg : '—'}
            </Text>
          </View>
          <View style={styles.triSep} />
          <View style={styles.triCol}>
            <Text style={styles.triLabel}>LETZTER WERT</Text>
            <Text style={[styles.triValue, stress.latest === null && styles.mutedValue]}>
              {stress.latest !== null ? stress.latest : '—'}
            </Text>
          </View>
          <View style={styles.triSep} />
          <View style={styles.triCol}>
            <Text style={styles.triLabel}>MAXIMUM</Text>
            <Text style={[styles.triValue, stress.max === null && styles.mutedValue]}>
              {stress.max !== null ? stress.max : '—'}
            </Text>
          </View>
        </View>

        {stress.hasData && (
          <RangeGaugeBar
            min={Math.min(
              stress.avg ?? 100,
              stress.latest ?? 100,
              stress.max ?? 100
            )}
            max={stress.max ?? stress.avg ?? stress.latest}
            marker={stress.avg ?? stress.latest}
            scaleMin={0}
            scaleMax={100}
            accentColor={FitnessColors.recoveryYellow}
            leftLabel="0 (Entspannt)"
            centerLabel={stress.avg !== null ? `Ø ${stress.avg}` : undefined}
            rightLabel="100 (Hoch)"
          />
        )}

        <MetricBarChart
          title={stress.trendTitle}
          subtitle={stress.trendSubtitle}
          points={stress.trendPoints}
          accentColor={FitnessColors.recoveryYellow}
          minScale={0}
          maxScale={100}
          emptyNote="Keine Stress-Verlaufsdaten verfügbar."
        />
      </DashboardCard>

      {/* SPO2 */}
      <DashboardCard
        title="Blutsauerstoff (SpO2)"
        accentColor={FitnessColors.trainingBlue}
        badgeText={spo2.badgeText}
        badgeColor={spo2.hasData ? FitnessColors.trainingBlue : FitnessColors.textSecondary}
        badgeBackground={
          spo2.hasData ? FitnessColors.trainingBlueSoft : FitnessColors.surfaceElevated
        }>
        <View style={styles.heroRow}>
          <View style={styles.heroLeft}>
            <View style={styles.heroIconRow}>
              <SymbolView
                name={{ ios: 'lungs.fill', android: 'air', web: 'air' }}
                size={16}
                tintColor={spo2.hasData ? FitnessColors.trainingBlue : FitnessColors.textMuted}
              />
              <Text style={[styles.heroValue, spo2.avg === null && styles.mutedValue]}>
                {spo2.avg !== null ? spo2.avg.toFixed(1).replace('.', ',') : '—'}
              </Text>
              {spo2.avg !== null && <Text style={styles.heroUnit}>%</Text>}
            </View>
            <Text style={styles.heroSub}>Durchschnittliche Sauerstoffsättigung</Text>
          </View>
        </View>

        {/* Flache 3-Spalten-Leiste: Durchschnitt, Minimum, Letzter */}
        <View style={styles.triStrip}>
          <View style={styles.triCol}>
            <Text style={styles.triLabel}>DURCHSCHNITT</Text>
            <Text style={[styles.triValue, spo2.avg === null && styles.mutedValue]}>
              {spo2.avg !== null ? `${spo2.avg.toFixed(1).replace('.', ',')}%` : '—'}
            </Text>
          </View>
          <View style={styles.triSep} />
          <View style={styles.triCol}>
            <Text style={styles.triLabel}>MINIMUM</Text>
            <Text style={[styles.triValue, spo2.min === null && styles.mutedValue]}>
              {spo2.min !== null ? `${spo2.min}%` : '—'}
            </Text>
          </View>
          <View style={styles.triSep} />
          <View style={styles.triCol}>
            <Text style={styles.triLabel}>LETZTER WERT</Text>
            <Text style={[styles.triValue, spo2.latest === null && styles.mutedValue]}>
              {spo2.latest !== null ? `${spo2.latest}%` : '—'}
            </Text>
          </View>
        </View>

        {spo2.hasData && (
          <RangeGaugeBar
            min={spo2.min ?? spo2.avg ?? spo2.latest}
            max={Math.max(spo2.avg ?? 0, spo2.latest ?? 0, spo2.min ?? 0)}
            marker={spo2.avg ?? spo2.latest}
            scaleMin={85}
            scaleMax={100}
            accentColor={FitnessColors.trainingBlue}
            leftLabel="85 %"
            centerLabel={
              spo2.avg !== null ? `Ø ${spo2.avg.toFixed(1).replace('.', ',')} %` : undefined
            }
            rightLabel="100 %"
          />
        )}

        <MetricBarChart
          title={spo2.trendTitle}
          subtitle={spo2.trendSubtitle}
          points={spo2.trendPoints}
          accentColor={FitnessColors.trainingBlue}
          minScale={88}
          maxScale={100}
          emptyNote="Keine SpO2-Verlaufsdaten verfügbar."
        />
      </DashboardCard>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  section: {
    gap: FitnessSpacing.xl,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: FitnessSpacing.md,
  },
  heroLeft: {
    gap: 3,
  },
  heroIconRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 7,
  },
  heroValue: {
    fontSize: 34,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },
  heroUnit: {
    fontSize: 15,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  heroSub: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  triStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    paddingVertical: 11,
    paddingHorizontal: 6,
  },
  triCol: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  triSep: {
    width: 1,
    height: 24,
    backgroundColor: FitnessColors.border,
  },
  triLabel: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  triValue: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  mutedValue: {
    color: FitnessColors.textMuted,
  },
}));
