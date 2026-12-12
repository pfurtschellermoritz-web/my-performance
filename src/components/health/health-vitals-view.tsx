import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { SvgSparkline } from '@/components/charts/svg-charts';
import { RangeGaugeBar } from '@/components/dashboard/metric-charts';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type {
  HealthTimeWindow,
  HealthVitalMetricSeries,
  HealthVitalsViewData,
} from '@/data/health-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

const WINDOWS: HealthTimeWindow[] = [7, 30, 90];

interface HealthVitalsViewProps {
  data: HealthVitalsViewData;
  onChangeWindow: (next: HealthTimeWindow) => void;
  onOpenHrvModal: () => void;
}

interface VitalMetricCardProps {
  metric: HealthVitalMetricSeries;
  accentColor: string;
  gradientId: string;
  minScale?: number;
  maxScale?: number;
  rightAction?: React.ReactNode;
  extraContent?: React.ReactNode;
}

function VitalMetricCard({
  metric,
  accentColor,
  gradientId,
  minScale,
  maxScale,
  rightAction,
  extraContent,
}: VitalMetricCardProps) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      {/* Kartenkopf mit Akzentbalken, Titel & eindeutiger Quellen-Kennzeichnung */}
      <View style={styles.cardHeader}>
        <View style={styles.titleRow}>
          <View style={[styles.accentBar, { backgroundColor: accentColor }]} />
          <Text style={styles.cardTitle}>{metric.title.toUpperCase()}</Text>
        </View>

        <View style={styles.headerRight}>
          <View
            style={[
              styles.sourcePill,
              metric.isManual ? styles.sourcePillManual : styles.sourcePillAmazfit,
            ]}>
            <Text
              style={[
                styles.sourcePillText,
                metric.isManual
                  ? { color: FitnessColors.recoveryYellow }
                  : { color: FitnessColors.textSecondary },
              ]}>
              {metric.isManual ? 'MANUELL' : 'AMAZFIT'}
            </Text>
          </View>
          {rightAction}
        </View>
      </View>

      {/* Aktueller / letzter Messwert + Datum & Uhrzeit */}
      <View style={styles.heroRow}>
        <View style={styles.heroLeft}>
          <View style={styles.valueRow}>
            <Text
              style={[
                styles.heroValue,
                metric.hasData ? { color: FitnessColors.textPrimary } : styles.mutedText,
              ]}>
              {metric.latestDisplay}
            </Text>
            {metric.hasData && <Text style={styles.heroUnit}>{metric.unit}</Text>}
          </View>
          <Text style={styles.timestampText} numberOfLines={1}>
            {metric.latestTimestampLabel}
          </Text>
        </View>

        <View style={styles.coverageBox}>
          <Text style={styles.microLabel}>ERFASST ({metric.windowDays}T)</Text>
          <Text style={styles.coverageValue}>
            {metric.trackedDays}/{metric.windowDays} T.
          </Text>
          {metric.gapDays > 0 && (
            <Text style={styles.gapHint}>{metric.gapDays} Lücken</Text>
          )}
        </View>
      </View>

      {/* Optionale Detailzeile (z. B. HR-Spanne, Stress-Kategorie, SpO2-Min, HRV-Modus) */}
      {extraContent}

      {/* 3-Spalten-Statistikleiste (Ø/Median · Min · Max) */}
      <View style={styles.statsStrip}>
        <View style={styles.statCol}>
          <Text style={styles.microLabel}>
            {metric.summaryStatLabel} ({metric.windowDays}T)
          </Text>
          <Text
            style={[
              styles.statValue,
              metric.summaryStatDisplay === '—' && styles.mutedText,
            ]}>
            {metric.summaryStatDisplay}
          </Text>
        </View>
        <View style={styles.vSep} />
        <View style={styles.statCol}>
          <Text style={styles.microLabel}>MIN</Text>
          <Text
            style={[styles.statValue, metric.minDisplay === '—' && styles.mutedText]}>
            {metric.minDisplay}
          </Text>
        </View>
        <View style={styles.vSep} />
        <View style={styles.statCol}>
          <Text style={styles.microLabel}>MAX</Text>
          <Text
            style={[styles.statValue, metric.maxDisplay === '—' && styles.mutedText]}>
            {metric.maxDisplay}
          </Text>
        </View>
      </View>

      {/* SVG-Verlauf mit echten Daten & expliziten Luecken (niemals 0) */}
      {metric.trackedDays === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>{metric.emptyNote}</Text>
        </View>
      ) : (
        <View style={styles.chartWrap}>
          <SvgSparkline
            points={metric.points}
            color={accentColor}
            height={58}
            minScale={minScale}
            maxScale={maxScale}
            gradientId={gradientId}
          />
          <View style={styles.axisRow}>
            <Text style={styles.axisLabel}>{metric.axisStartLabel}</Text>
            <Text style={styles.axisLabel}>{metric.axisMidLabel}</Text>
            <Text style={styles.axisLabel}>{metric.axisEndLabel}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

export function HealthVitalsView({
  data,
  onChangeWindow,
  onOpenHrvModal,
}: HealthVitalsViewProps) {
  const styles = useStyles();
  return (
    <View style={styles.container}>
      {/* Zeitraum-Umschalter (7T · 30T · 90T) */}
      <View style={styles.toolbarRow}>
        <View style={styles.sourceNote}>
          <SymbolView
            name={{ ios: 'checkmark.shield.fill', android: 'verified_user', web: 'verified_user' }}
            size={13}
            tintColor={FitnessColors.recoveryGreen}
          />
          <Text style={styles.sourceNoteText} numberOfLines={1}>
            Amazfit Balance 2 · HRV manuell
          </Text>
        </View>

        <View style={styles.windowRow}>
          {WINDOWS.map((w) => {
            const active = data.windowDays === w;
            return (
              <Pressable
                key={w}
                onPress={() => onChangeWindow(w)}
                style={({ pressed }) => [
                  styles.windowPill,
                  active && styles.windowPillActive,
                  pressed && styles.pressed,
                ]}>
                <Text
                  style={[
                    styles.windowPillText,
                    active && styles.windowPillTextActive,
                  ]}>
                  {w}T
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Hinweis bei sehr geringer Datenbasis */}
      {data.amazfitDaysTotal === 0 && (
        <View style={styles.infoBanner}>
          <Text style={styles.infoBannerTitle}>Noch keine Amazfit-Vitalwerte vorhanden</Text>
          <Text style={styles.infoBannerText}>
            Synchronisiere deine Amazfit Balance 2, um Ruhepuls, Herzfrequenz, SpO₂ und Stress
            hier im Verlauf zu sehen. Manuelle HRV-Werte können jederzeit direkt eingetragen werden.
          </Text>
        </View>
      )}

      {/* 1. Ruhepuls */}
      <VitalMetricCard
        metric={data.restingHr}
        accentColor={FitnessColors.heartCoral}
        gradientId="healthRhrGrad"
      />

      {/* 2. Durchschnittliche Herzfrequenz */}
      <VitalMetricCard
        metric={data.avgHr}
        accentColor={FitnessColors.trainingBlue}
        gradientId="healthAvgHrGrad"
        extraContent={
          data.avgHr.hasData &&
          (data.avgHr.extra.minBpm !== null || data.avgHr.extra.maxBpm !== null) ? (
            <RangeGaugeBar
              min={data.avgHr.extra.minBpm}
              max={data.avgHr.extra.maxBpm}
              marker={data.avgHr.latestValue}
              scaleMin={35}
              scaleMax={190}
              accentColor={FitnessColors.trainingBlue}
              leftLabel={
                data.avgHr.extra.minBpm !== null ? `Min ${data.avgHr.extra.minBpm}` : 'Min —'
              }
              centerLabel={
                data.avgHr.extra.sampleCount > 0
                  ? `${data.avgHr.extra.sampleCount} Messp.`
                  : undefined
              }
              rightLabel={
                data.avgHr.extra.maxBpm !== null ? `Max ${data.avgHr.extra.maxBpm}` : 'Max —'
              }
            />
          ) : null
        }
      />

      {/* 3. HRV / RMSSD (eindeutig als manuelle Datenquelle gekennzeichnet) */}
      <VitalMetricCard
        metric={data.hrv}
        accentColor={FitnessColors.recoveryGreen}
        gradientId="healthHrvGrad"
        rightAction={
          <Pressable
            onPress={onOpenHrvModal}
            style={({ pressed }) => [styles.hrvAddBtn, pressed && styles.pressed]}>
            <Text style={styles.hrvAddBtnText}>+ HRV</Text>
          </Pressable>
        }
        extraContent={
          <View style={styles.metaLine}>
            <Text style={styles.metaLineText}>
              {data.hrv.hasData
                ? `${data.hrv.extra.representativeKindLabel}${
                    data.hrv.extra.sourceName ? ` · Quelle: ${data.hrv.extra.sourceName}` : ''
                  }`
                : 'Manuelle Eingabe aus Zepp-App (keine automatische Zepp-OS-4.0-API)'}
            </Text>
          </View>
        }
      />

      {/* 4. SpO2 */}
      <VitalMetricCard
        metric={data.spo2}
        accentColor={FitnessColors.sleepRem}
        gradientId="healthSpo2Grad"
        minScale={88}
        maxScale={100}
        extraContent={
          data.spo2.hasData ? (
            <View style={styles.metaLine}>
              <Text style={styles.metaLineText}>
                Letzter Wert:{' '}
                {data.spo2.extra.latestPct !== null ? `${data.spo2.extra.latestPct} %` : '—'}
                {' · '}Minimum:{' '}
                {data.spo2.extra.minPct !== null ? `${data.spo2.extra.minPct} %` : '—'}
                {data.spo2.extra.sampleCount > 0
                  ? ` · ${data.spo2.extra.sampleCount} Messungen`
                  : ''}
              </Text>
            </View>
          ) : null
        }
      />

      {/* 5. Stress */}
      <VitalMetricCard
        metric={data.stress}
        accentColor={FitnessColors.recoveryYellow}
        gradientId="healthStressGrad"
        minScale={0}
        maxScale={100}
        extraContent={
          data.stress.hasData ? (
            <View style={styles.metaLine}>
              <Text style={styles.metaLineText}>
                Status: {data.stress.extra.categoryLabel}
                {' · '}Letzter: {data.stress.extra.latestStress ?? '—'}
                {' · '}Max: {data.stress.extra.maxStress ?? '—'}
                {data.stress.extra.sampleCount > 0
                  ? ` · ${data.stress.extra.sampleCount} Mess.`
                  : ''}
              </Text>
            </View>
          ) : null
        }
      />
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  container: {
    gap: FitnessSpacing.md + 2,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sourceNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  sourceNoteText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  windowRow: {
    flexDirection: 'row',
    gap: 4,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    padding: 3,
  },
  windowPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: FitnessRadius.pill,
  },
  windowPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  windowPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  windowPillTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  infoBanner: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 14,
    gap: 4,
  },
  infoBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  infoBannerText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  card: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.lg,
    gap: FitnessSpacing.md,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  accentBar: {
    width: 3,
    height: 13,
    borderRadius: 2,
  },
  cardTitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.3,
    color: FitnessColors.textPrimary,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sourcePill: {
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  sourcePillAmazfit: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
  },
  sourcePillManual: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 183, 49, 0.35)',
  },
  sourcePillText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  hrvAddBtn: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  hrvAddBtnText: {
    fontSize: 10,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  heroLeft: {
    flex: 1,
    gap: 3,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  heroValue: {
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: -0.7,
    fontVariant: ['tabular-nums'],
  },
  heroUnit: {
    fontSize: 13,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  timestampText: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  coverageBox: {
    alignItems: 'flex-end',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 1,
  },
  coverageValue: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  gapHint: {
    fontSize: 9,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  metaLine: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  metaLineText: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  statsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingVertical: 9,
    paddingHorizontal: 6,
  },
  statCol: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  vSep: {
    width: 1,
    height: 24,
    backgroundColor: FitnessColors.border,
  },
  microLabel: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  statValue: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  mutedText: {
    color: FitnessColors.textMuted,
  },
  chartWrap: {
    gap: 4,
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  axisLabel: {
    fontSize: 9,
    fontWeight: '600',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  emptyBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
  },
  emptyText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textMuted,
  },
  pressed: {
    opacity: 0.76,
  },
}));
