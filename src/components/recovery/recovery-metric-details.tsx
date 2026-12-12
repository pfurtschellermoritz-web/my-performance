import React from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import { MetricBarChart, type ChartDataPoint } from '@/components/dashboard/metric-charts';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type {
  MetricSeriesPoint,
  RecoveryRestingHrViewData,
  RecoverySleepViewData,
  RecoveryTrainingLoadViewData,
} from '@/data/recovery-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

function toResponsiveChartPoints(
  points: MetricSeriesPoint[],
  accentColor: string,
  maxBars: number,
  displayFormatter?: (val: number) => string
): ChartDataPoint[] {
  // Nur echte Werte ohne Datenluecken als 0; maximal maxBars fuer saubere iPhone-Lesbarkeit
  const valid = points.filter((p): p is MetricSeriesPoint & { value: number } => !p.isGap && p.value !== null);
  const sliced = valid.length > maxBars ? valid.slice(valid.length - maxBars) : valid;
  return sliced.map((p, idx) => ({
    key: `${p.metricDate}`,
    label: p.shortDateLabel,
    value: p.value,
    displayValue: displayFormatter ? displayFormatter(p.value) : String(Math.round(p.value)),
    color: accentColor,
    isLatest: idx === sliced.length - 1,
  }));
}

export function RecoverySleepDetail({ data }: { data: RecoverySleepViewData }) {
  const styles = useStyles();
  const { width } = useWindowDimensions();
  const maxBars = width < 400 ? 7 : 10;
  const chartPoints = toResponsiveChartPoints(
    data.points,
    FitnessColors.sleepDeep,
    maxBars,
    (mins) => `${(mins / 60).toFixed(1).replace('.', ',')}h`
  );

  return (
    <DashboardCard
      title="Schlafanalyse"
      accentColor={FitnessColors.sleepDeep}
      badgeText={data.sleepScore !== null ? `SCORE ${Math.round(data.sleepScore)} %` : 'KEIN SCORE'}
      badgeColor={data.hasData ? FitnessColors.sleepRem : FitnessColors.textSecondary}
      badgeBackground={data.hasData ? FitnessColors.sleepSoft : FitnessColors.surfaceElevated}>
      <View style={styles.heroRow}>
        <View style={styles.heroCol}>
          <Text style={styles.microLabel}>GESAMTDAUER</Text>
          <Text style={[styles.heroValue, !data.hasData && styles.muted]}>
            {data.durationDisplay}
          </Text>
          <Text style={styles.heroSub}>Baseline: {data.baselineDisplay}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.heroCol}>
          <Text style={styles.microLabel}>Ø ({data.windowDays}T)</Text>
          <Text style={[styles.heroValueSmall, data.avgMinutes === null && styles.muted]}>
            {data.avgDurationDisplay}
          </Text>
          <Text style={styles.heroSub}>
            {data.avgScore !== null ? `Ø Score ${data.avgScore} %` : `${data.trackedDays} Tage erfasst`}
          </Text>
        </View>
      </View>

      {data.phasesAvailable ? (
        <>
          <View style={styles.phasesBar}>
            {data.phases.map((p) => (
              <View
                key={p.id}
                style={[styles.phaseSeg, { flex: Math.max(p.percent, 1), backgroundColor: p.color }]}
              />
            ))}
          </View>
          <View style={styles.phasesGrid}>
            {data.phases.map((p) => (
              <View key={p.id} style={styles.phaseItem}>
                <View style={styles.phaseHeader}>
                  <View style={[styles.phaseDot, { backgroundColor: p.color }]} />
                  <Text style={styles.phaseName}>{p.label}</Text>
                  <Text style={styles.phasePct}>{p.percent}%</Text>
                </View>
                <Text style={styles.phaseDur}>{p.durationDisplay}</Text>
              </View>
            ))}
          </View>
        </>
      ) : (
        <Text style={styles.emptyHint}>
          Für den aktuellen Tag liegen keine Schlafphasen vor (werden nicht geschätzt).
        </Text>
      )}

      <MetricBarChart
        title={`${data.windowDays}-TAGE SCHLAFDAUER`}
        subtitle={`${data.trackedDays} Tage · Ø ${data.avgDurationDisplay}`}
        points={chartPoints}
        accentColor={FitnessColors.sleepDeep}
        minScale={0}
        maxScale={600}
        emptyNote={`Keine Schlafdaten in den letzten ${data.windowDays} Tagen.`}
      />
    </DashboardCard>
  );
}

export function RecoveryRestingHrDetail({ data }: { data: RecoveryRestingHrViewData }) {
  const styles = useStyles();
  const { width } = useWindowDimensions();
  const maxBars = width < 400 ? 7 : 10;
  const chartPoints = toResponsiveChartPoints(data.points, FitnessColors.heartCoral, maxBars);

  return (
    <DashboardCard
      title="Ruhepuls"
      accentColor={FitnessColors.heartCoral}
      badgeText={data.baselineStatus === 'ready' ? 'BASELINE AKTIV' : 'IM AUFBAU'}
      badgeColor={data.hasData ? FitnessColors.heartCoral : FitnessColors.textSecondary}
      badgeBackground={data.hasData ? FitnessColors.heartCoralSoft : FitnessColors.surfaceElevated}>
      <View style={styles.heroRow}>
        <View style={styles.heroCol}>
          <Text style={styles.microLabel}>AKTUELL</Text>
          <Text style={[styles.heroValue, !data.hasData && styles.muted]}>
            {data.currentDisplay}
          </Text>
          <Text style={styles.heroSub}>Abweichung: {data.deviationDisplay}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.heroCol}>
          <Text style={styles.microLabel}>PERSÖNLICHE BASELINE</Text>
          <Text style={[styles.heroValueSmall, data.baselineBpm === null && styles.muted]}>
            {data.baselineDisplay}
          </Text>
          <Text style={styles.heroSub}>
            {data.minBpm !== null && data.maxBpm !== null
              ? `Spanne ${data.minBpm}–${data.maxBpm} bpm`
              : `${data.trackedDays} Tage erfasst`}
          </Text>
        </View>
      </View>

      <MetricBarChart
        title={`${data.windowDays}-TAGE RUHEPULS`}
        subtitle={
          data.medianBpm !== null
            ? `Median ${Math.round(data.medianBpm)} bpm · ${data.trackedDays} Tage`
            : '0 Tage'
        }
        points={chartPoints}
        accentColor={FitnessColors.heartCoral}
        minScale={35}
        emptyNote={`Keine Ruhepuls-Daten in den letzten ${data.windowDays} Tagen.`}
      />
    </DashboardCard>
  );
}

export function RecoveryTrainingLoadDetail({ data }: { data: RecoveryTrainingLoadViewData }) {
  const styles = useStyles();
  const { width } = useWindowDimensions();
  const maxBars = width < 400 ? 7 : 10;
  const chartPoints = toResponsiveChartPoints(
    data.amazfitPoints,
    FitnessColors.trainingBlue,
    maxBars
  );

  const sourceBadge =
    data.sourceUsed === 'amazfit'
      ? 'QUELLE: AMAZFIT'
      : data.sourceUsed === 'strava_fallback'
        ? 'FALLBACK: STRAVA'
        : 'IM AUFBAU';

  return (
    <DashboardCard
      title="Training Load & Strava"
      accentColor={FitnessColors.trainingBlue}
      badgeText={sourceBadge}
      badgeColor={FitnessColors.trainingBlue}
      badgeBackground={FitnessColors.trainingBlueSoft}>
      <View style={styles.heroRow}>
        <View style={styles.heroCol}>
          <Text style={styles.microLabel}>AMAZFIT LOAD (ROHWERT)</Text>
          <Text style={[styles.heroValue, data.currentAmazfitLoad === null && styles.muted]}>
            {data.currentAmazfitDisplay}
          </Text>
          <Text style={styles.heroSub}>Abweichung: {data.deviationDisplay}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.heroCol}>
          <Text style={styles.microLabel}>30T-MEDIAN</Text>
          <Text style={[styles.heroValueSmall, data.baselineLoad === null && styles.muted]}>
            {data.baselineDisplay}
          </Text>
          <Text style={styles.heroSub}>
            {data.fullRecoveryTimeRaw
              ? `Erholungszeit (roh): ${data.fullRecoveryTimeRaw}`
              : 'Keine Strain-Umrechnung'}
          </Text>
        </View>
      </View>

      {data.peakLoadNote && (
        <View style={styles.peakBanner}>
          <Text style={styles.peakText}>{data.peakLoadNote}</Text>
        </View>
      )}

      <MetricBarChart
        title={`${data.windowDays}-TAGE AMAZFIT LOAD`}
        subtitle={`${data.amazfitTrackedDays} Tage erfasst`}
        points={chartPoints}
        accentColor={FitnessColors.trainingBlue}
        minScale={0}
        emptyNote={`Keine Amazfit-Load-Daten in den letzten ${data.windowDays} Tagen.`}
      />

      {/* Separate Strava-Übersicht (niemals doppelt gezählt) */}
      <View style={styles.stravaBox}>
        <Text style={styles.microLabel}>
          STRAVA-AKTIVITÄTEN ({data.stravaSummary.windowDays} TAGE · SEPARAT)
        </Text>
        <View style={styles.stravaRow}>
          <View style={styles.stravaCol}>
            <Text style={styles.stravaVal}>{data.stravaSummary.activityCount}</Text>
            <Text style={styles.stravaLbl}>Einheiten</Text>
          </View>
          <View style={styles.stravaCol}>
            <Text style={styles.stravaVal}>
              {data.stravaSummary.totalDistanceKm.toFixed(1).replace('.', ',')} km
            </Text>
            <Text style={styles.stravaLbl}>Distanz</Text>
          </View>
          <View style={styles.stravaCol}>
            <Text style={styles.stravaVal}>{data.stravaSummary.totalDurationMin} Min.</Text>
            <Text style={styles.stravaLbl}>Dauer</Text>
          </View>
          <View style={styles.stravaCol}>
            <Text style={styles.stravaVal}>{data.stravaSummary.totalElevationM} hm</Text>
            <Text style={styles.stravaLbl}>Höhenm.</Text>
          </View>
        </View>
      </View>
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 14,
  },
  heroCol: {
    flex: 1,
    gap: 3,
  },
  divider: {
    width: 1,
    height: 44,
    backgroundColor: FitnessColors.border,
    marginHorizontal: 12,
  },
  microLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  heroValue: {
    fontSize: 26,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.7,
    fontVariant: ['tabular-nums'],
  },
  heroValueSmall: {
    fontSize: 19,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  heroSub: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
  },
  muted: {
    color: FitnessColors.textMuted,
  },
  phasesBar: {
    flexDirection: 'row',
    height: 10,
    borderRadius: FitnessRadius.pill,
    overflow: 'hidden',
    gap: 3,
    marginTop: FitnessSpacing.md,
    backgroundColor: FitnessColors.surfaceElevated,
  },
  phaseSeg: {
    height: '100%',
    borderRadius: 3,
  },
  phasesGrid: {
    marginTop: 12,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  phaseItem: {
    width: '46%',
    flexGrow: 1,
    gap: 2,
  },
  phaseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  phaseDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  phaseName: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  phasePct: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  phaseDur: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    paddingLeft: 13,
    fontVariant: ['tabular-nums'],
  },
  emptyHint: {
    marginTop: 10,
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  peakBanner: {
    marginTop: 10,
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderRadius: FitnessRadius.md,
    padding: 10,
  },
  peakText: {
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
    color: FitnessColors.recoveryYellow,
  },
  stravaBox: {
    marginTop: FitnessSpacing.md,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    padding: 12,
    gap: 8,
  },
  stravaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  stravaCol: {
    flex: 1,
    gap: 2,
  },
  stravaVal: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  stravaLbl: {
    fontSize: 9,
    color: FitnessColors.textMuted,
  },
}));
