import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { SvgMiniBarChart, SvgSparkline } from '@/components/charts/svg-charts';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { HealthSleepViewData } from '@/data/health-center-analytics';
import type { HealthTimeWindow } from '@/data/health-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

const WINDOWS: readonly HealthTimeWindow[] = [7, 30, 90] as const;

interface HealthSleepViewProps {
  data: HealthSleepViewData;
  onChangeWindow: (next: HealthTimeWindow) => void;
}

export function HealthSleepView({ data, onChangeWindow }: HealthSleepViewProps) {
  const styles = useStyles();
  const { latestNight, history } = data;

  const stageItems = [
    {
      key: 'deep',
      label: 'Tiefschlaf',
      color: FitnessColors.sleepDeep,
      metric: latestNight.stages.deep,
    },
    {
      key: 'rem',
      label: 'REM',
      color: FitnessColors.sleepRem,
      metric: latestNight.stages.rem,
    },
    {
      key: 'light',
      label: 'Leichtschlaf',
      color: FitnessColors.sleepLight,
      metric: latestNight.stages.light,
    },
    {
      key: 'wake',
      label: 'Wach',
      color: FitnessColors.sleepAwake,
      metric: latestNight.stages.wake,
    },
  ];

  const hasScorePoints = history.scorePoints.some((p) => p.value !== null);

  return (
    <View style={styles.container}>
      {/* Kopfzeile mit Quelle & Zeitraum-Umschalter */}
      <View style={styles.toolbarRow}>
        <View style={styles.sourceNote}>
          <SymbolView
            name={{ ios: 'moon.stars.fill', android: 'bedtime', web: 'bedtime' }}
            size={13}
            tintColor={FitnessColors.sleepDeep}
          />
          <Text style={styles.sourceNoteText} numberOfLines={1}>
            Schlafanalyse · Amazfit Balance 2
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

      {!data.hasAnyData ? (
        <View style={styles.card}>
          <Text style={styles.emptyTitle}>Noch keine Schlafdaten vorhanden</Text>
          <Text style={styles.emptyDesc}>
            Sobald deine Amazfit Balance 2 Schlafdauer, Sleep Score und Schlafphasen synchronisiert,
            erscheinen hier deine letzte Nacht und der 7-/30-/90-Tage-Verlauf.
          </Text>
        </View>
      ) : (
        <>
          {/* 1. Letzte Nacht: Gesamtdauer, Score, Schlafphasen & optionale Zeiten */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.titleRow}>
                <View style={[styles.accentBar, { backgroundColor: FitnessColors.sleepDeep }]} />
                <Text style={styles.cardTitle}>LETZTE NACHT</Text>
              </View>
              <Text style={styles.timestampSmall}>{latestNight.timestampLabel}</Text>
            </View>

            <View style={styles.heroRow}>
              <View style={styles.heroLeft}>
                <Text style={styles.microLabel}>GESAMTSCHLAFDAUER</Text>
                <Text
                  style={[
                    styles.heroValue,
                    latestNight.totalMinutes === null && styles.mutedText,
                  ]}>
                  {latestNight.totalDisplay}
                </Text>
              </View>

              <View style={styles.scoreBox}>
                <Text style={styles.microLabel}>SLEEP SCORE</Text>
                <Text
                  style={[
                    styles.scoreValue,
                    latestNight.sleepScore !== null
                      ? { color: FitnessColors.recoveryGreen }
                      : styles.mutedText,
                  ]}>
                  {latestNight.sleepScoreDisplay}
                </Text>
                <Text style={styles.scoreQuality}>{latestNight.sleepQualityLabel}</Text>
              </View>
            </View>

            {/* Einschlaf-/Aufwachzeit & Nickerchen strikt nur bei echten gueltigen Werten */}
            {(latestNight.bedtimeDisplay !== null ||
              latestNight.wakeTimeDisplay !== null ||
              latestNight.napMinutes !== null) && (
              <View style={styles.timesRow}>
                {latestNight.bedtimeDisplay !== null && (
                  <View style={styles.timePill}>
                    <Text style={styles.microLabel}>EINGESCHLAFEN</Text>
                    <Text style={styles.timeValue}>{latestNight.bedtimeDisplay}</Text>
                  </View>
                )}
                {latestNight.wakeTimeDisplay !== null && (
                  <View style={styles.timePill}>
                    <Text style={styles.microLabel}>AUFGEWACHT</Text>
                    <Text style={styles.timeValue}>{latestNight.wakeTimeDisplay}</Text>
                  </View>
                )}
                {latestNight.napMinutes !== null && (
                  <View style={styles.timePill}>
                    <Text style={styles.microLabel}>NICKERCHEN</Text>
                    <Text style={styles.timeValue}>{latestNight.napDisplay}</Text>
                  </View>
                )}
              </View>
            )}

            {/* Gestapelter Schlafphasen-Balken + Legende */}
            <View style={styles.stagesBlock}>
              <Text style={styles.microLabel}>SCHLAFPHASEN</Text>
              {latestNight.hasAnyStages ? (
                <>
                  <View style={styles.stackedBar}>
                    {stageItems.map((stage) => {
                      const pct = stage.metric.pct ?? 0;
                      if (pct <= 0) return null;
                      return (
                        <View
                          key={stage.key}
                          style={[
                            styles.stackedSeg,
                            { flex: pct, backgroundColor: stage.color },
                          ]}
                        />
                      );
                    })}
                    {latestNight.hasUnclassified &&
                      (latestNight.unclassified.pct ?? 0) > 0 && (
                        <View
                          key="unclassified"
                          style={[
                            styles.stackedSeg,
                            {
                              flex: latestNight.unclassified.pct ?? 1,
                              backgroundColor: FitnessColors.borderStrong,
                            },
                          ]}
                        />
                      )}
                  </View>

                  <View style={styles.legendGrid}>
                    {stageItems.map((stage) => (
                      <View key={stage.key} style={styles.legendTile}>
                        <View style={styles.legendTop}>
                          <View
                            style={[styles.legendDot, { backgroundColor: stage.color }]}
                          />
                          <Text style={styles.legendLabel}>{stage.label}</Text>
                        </View>
                        <Text
                          style={[
                            styles.legendValue,
                            stage.metric.minutes === null && styles.mutedText,
                          ]}>
                          {stage.metric.minutesDisplay}
                          {stage.metric.pct !== null ? ` · ${stage.metric.pctDisplay}` : ''}
                        </Text>
                      </View>
                    ))}
                  </View>

                  {latestNight.hasUnclassified && (
                    <View style={styles.unclassifiedNotice}>
                      <View style={styles.unclassifiedDot} />
                      <Text style={styles.unclassifiedText}>
                        {latestNight.unclassified.minutesDisplay} (
                        {latestNight.unclassified.pctDisplay}) keiner Schlafphase zugeordnet
                        {latestNight.stageSumMinutes !== null && latestNight.totalMinutes !== null
                          ? ` · Phasensumme ${latestNight.stageSumDisplay} von ${latestNight.totalDisplay}`
                          : ''}
                      </Text>
                    </View>
                  )}
                </>
              ) : (
                <Text style={styles.emptyInline}>
                  Für diese Nacht wurden keine Schlafphasen übermittelt.
                </Text>
              )}
            </View>
          </View>

          {/* 2. Historischer Schlafverlauf (7T / 30T / 90T) */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.titleRow}>
                <View
                  style={[styles.accentBar, { backgroundColor: FitnessColors.recoveryGreen }]}
                />
                <Text style={styles.cardTitle}>SCHLAFVERLAUF ({history.windowDays} TAGE)</Text>
              </View>
              <Text style={styles.coveragePill}>
                {history.validNightsCount}/{history.expectedNights} Nächte · {history.coveragePct} %
              </Text>
            </View>

            <View style={styles.statsStrip}>
              <View style={styles.statCol}>
                <Text style={styles.microLabel}>Ø DAUER</Text>
                <Text
                  style={[
                    styles.statValue,
                    history.avgDurationMinutes === null && styles.mutedText,
                  ]}>
                  {history.avgDurationDisplay}
                </Text>
              </View>
              <View style={styles.vSep} />
              <View style={styles.statCol}>
                <Text style={styles.microLabel}>Ø SCORE</Text>
                <Text
                  style={[
                    styles.statValue,
                    history.avgSleepScore === null && styles.mutedText,
                  ]}>
                  {history.avgSleepScoreDisplay}
                </Text>
              </View>
              <View style={styles.vSep} />
              <View style={styles.statCol}>
                <Text style={styles.microLabel}>Ø TIEF</Text>
                <Text
                  style={[
                    styles.statValue,
                    history.avgDeepPct === null && styles.mutedText,
                  ]}>
                  {history.avgDeepPctDisplay}
                </Text>
              </View>
              <View style={styles.vSep} />
              <View style={styles.statCol}>
                <Text style={styles.microLabel}>Ø REM</Text>
                <Text
                  style={[
                    styles.statValue,
                    history.avgRemPct === null && styles.mutedText,
                  ]}>
                  {history.avgRemPctDisplay}
                </Text>
              </View>
            </View>

            {/* Schlafdauer-Diagramm */}
            <View style={styles.chartSection}>
              <Text style={styles.microLabel}>
                SCHLAFDAUER IN STUNDEN
                {history.missingNightsCount > 0
                  ? ` · ${history.missingNightsCount} FEHLENDE NÄCHTE`
                  : ''}
              </Text>

              {history.validNightsCount === 0 ? (
                <Text style={styles.emptyInline}>
                  Im Zeitraum {history.windowDays}T liegen keine gültigen Schlafnächte vor.
                </Text>
              ) : history.windowDays === 7 ? (
                <SvgMiniBarChart
                  points={history.durationBars7d}
                  color={FitnessColors.sleepDeep}
                  height={62}
                />
              ) : (
                <View style={styles.sparkWrap}>
                  <SvgSparkline
                    points={history.durationPoints}
                    color={FitnessColors.sleepDeep}
                    height={58}
                    minScale={0}
                    gradientId="healthSleepDurGrad"
                  />
                  <View style={styles.axisRow}>
                    <Text style={styles.axisLabel}>{history.axisStartLabel}</Text>
                    <Text style={styles.axisLabel}>{history.axisMidLabel}</Text>
                    <Text style={styles.axisLabel}>{history.axisEndLabel}</Text>
                  </View>
                </View>
              )}
            </View>

            <View style={styles.divider} />

            {/* Sleep-Score-Diagramm */}
            <View style={styles.chartSection}>
              <Text style={styles.microLabel}>SLEEP-SCORE-VERLAUF</Text>
              {!hasScorePoints ? (
                <Text style={styles.emptyInline}>
                  Im gewählten Zeitraum wurden keine Sleep-Score-Werte erfasst.
                </Text>
              ) : (
                <View style={styles.sparkWrap}>
                  <SvgSparkline
                    points={history.scorePoints}
                    color={FitnessColors.recoveryGreen}
                    height={56}
                    minScale={30}
                    maxScale={100}
                    gradientId="healthSleepScoreGrad"
                  />
                  <View style={styles.axisRow}>
                    <Text style={styles.axisLabel}>{history.axisStartLabel}</Text>
                    <Text style={styles.axisLabel}>{history.axisMidLabel}</Text>
                    <Text style={styles.axisLabel}>{history.axisEndLabel}</Text>
                  </View>
                </View>
              )}
            </View>
          </View>
        </>
      )}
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
  timestampSmall: {
    fontSize: 10,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  coveragePill: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
    fontVariant: ['tabular-nums'],
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  heroLeft: {
    flex: 1,
    gap: 4,
  },
  heroValue: {
    fontSize: 26,
    fontWeight: '900',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  scoreBox: {
    alignItems: 'flex-end',
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 2,
  },
  scoreValue: {
    fontSize: 22,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  scoreQuality: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  timesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  timePill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 2,
  },
  timeValue: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  stagesBlock: {
    gap: 10,
  },
  stackedBar: {
    flexDirection: 'row',
    height: 12,
    borderRadius: FitnessRadius.pill,
    overflow: 'hidden',
    backgroundColor: FitnessColors.surfaceElevated,
    gap: 2,
  },
  stackedSeg: {
    height: '100%',
    borderRadius: 3,
  },
  legendGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  legendTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 3,
  },
  legendTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  legendValue: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  unclassifiedNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  unclassifiedDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: FitnessColors.borderStrong,
  },
  unclassifiedText: {
    flex: 1,
    fontSize: 11,
    lineHeight: 16,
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
    paddingVertical: 10,
    paddingHorizontal: 4,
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
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  mutedText: {
    color: FitnessColors.textMuted,
  },
  chartSection: {
    gap: 8,
  },
  sparkWrap: {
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
  divider: {
    height: 1,
    backgroundColor: FitnessColors.border,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  emptyDesc: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  emptyInline: {
    fontSize: 12,
    color: FitnessColors.textMuted,
  },
  pressed: {
    opacity: 0.76,
  },
}));
