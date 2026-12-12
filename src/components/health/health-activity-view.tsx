import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { SvgMiniBarChart, SvgSparkline } from '@/components/charts/svg-charts';
import { ProgressGoalBar } from '@/components/dashboard/metric-charts';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type {
  HealthActivityViewData,
  HealthTimeWindow,
} from '@/data/health-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

const WINDOWS: HealthTimeWindow[] = [7, 30, 90];

interface HealthActivityViewProps {
  data: HealthActivityViewData;
  onChangeWindow: (next: HealthTimeWindow) => void;
}

export function HealthActivityView({
  data,
  onChangeWindow,
}: HealthActivityViewProps) {
  const styles = useStyles();
  return (
    <View style={styles.container}>
      {/* Transparente Quellenzeile */}
      <View style={styles.toolbarRow}>
        <View style={styles.sourceNote}>
          <SymbolView
            name={{ ios: 'figure.walk', android: 'directions_walk', web: 'directions_walk' }}
            size={13}
            tintColor={FitnessColors.recoveryGreen}
          />
          <Text style={styles.sourceNoteText}>
            Tägliche Aktivität · Amazfit Balance 2
          </Text>
        </View>
      </View>

      {/* Leerzustand bei komplett fehlenden Amazfit-Aktivitaetsdaten */}
      {!data.hasAnyData ? (
        <View style={styles.card}>
          <Text style={styles.emptyTitle}>Noch keine Aktivitätsdaten vorhanden</Text>
          <Text style={styles.emptyDesc}>
            Sobald deine Amazfit Balance 2 Schritte und Kalorien synchronisiert, erscheinen hier
            deine Tagesübersicht, deine aktuelle Woche (Mo–So) und der 7-/30-/90-Tage-Verlauf.
          </Text>
        </View>
      ) : (
        <>
          {/* 1. Tagesuebersicht (Schritte & Kalorien) */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.titleRow}>
                <View
                  style={[styles.accentBar, { backgroundColor: FitnessColors.recoveryGreen }]}
                />
                <Text style={styles.cardTitle}>
                  {data.today.isToday ? 'TAGESÜBERSICHT · HEUTE' : 'LETZTER ERFASSTER TAG'}
                </Text>
              </View>
              <Text style={styles.timestampSmall}>{data.today.timestampLabel}</Text>
            </View>

            <View style={styles.dualGrid}>
              <View style={styles.bentoTile}>
                <View style={styles.tileIconRow}>
                  <SymbolView
                    name={{ ios: 'figure.walk', android: 'directions_walk', web: 'directions_walk' }}
                    size={13}
                    tintColor={
                      data.today.steps !== null
                        ? FitnessColors.recoveryGreen
                        : FitnessColors.textMuted
                    }
                  />
                  <Text style={styles.microLabel}>SCHRITTE</Text>
                </View>
                <Text
                  style={[
                    styles.heroMetric,
                    data.today.steps !== null
                      ? { color: FitnessColors.recoveryGreen }
                      : styles.mutedText,
                  ]}>
                  {data.today.stepsDisplay}
                </Text>
                <ProgressGoalBar
                  current={data.today.steps}
                  target={data.today.stepsTarget}
                  accentColor={FitnessColors.recoveryGreen}
                />
                {data.today.stepsTarget === null && (
                  <Text style={styles.tinySub}>Kein Tagesziel hinterlegt</Text>
                )}
              </View>

              <View style={styles.bentoTile}>
                <View style={styles.tileIconRow}>
                  <SymbolView
                    name={{
                      ios: 'flame.fill',
                      android: 'local_fire_department',
                      web: 'local_fire_department',
                    }}
                    size={13}
                    tintColor={
                      data.today.calories !== null
                        ? FitnessColors.sleepAwake
                        : FitnessColors.textMuted
                    }
                  />
                  <Text style={styles.microLabel}>KALORIEN</Text>
                </View>
                <View style={styles.valUnitRow}>
                  <Text
                    style={[
                      styles.heroMetric,
                      data.today.calories !== null
                        ? { color: FitnessColors.sleepAwake }
                        : styles.mutedText,
                    ]}>
                    {data.today.caloriesDisplay}
                  </Text>
                  {data.today.calories !== null && (
                    <Text style={styles.unitSmall}>kcal</Text>
                  )}
                </View>
                <ProgressGoalBar
                  current={data.today.calories}
                  target={data.today.caloriesTarget}
                  accentColor={FitnessColors.sleepAwake}
                  unit="kcal"
                />
                {data.today.caloriesTarget === null && (
                  <Text style={styles.tinySub}>Kein Tagesziel hinterlegt</Text>
                )}
              </View>
            </View>
          </View>

          {/* 2. Aktuelle Wochenuebersicht (Mo - So) */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.titleRow}>
                <View
                  style={[styles.accentBar, { backgroundColor: FitnessColors.recoveryGreen }]}
                />
                <Text style={styles.cardTitle}>WOCHENÜBERSICHT</Text>
              </View>
              <Text style={styles.badgeMuted}>{data.currentWeek.weekRangeLabel}</Text>
            </View>

            <View style={styles.statsStrip}>
              <View style={styles.statCol}>
                <Text style={styles.microLabel}>SCHRITTE GESAMT</Text>
                <Text
                  style={[
                    styles.statValue,
                    data.currentWeek.stepsTotal === null && styles.mutedText,
                  ]}>
                  {data.currentWeek.stepsTotalDisplay}
                </Text>
                <Text style={styles.tinySub}>{data.currentWeek.stepsAvgDisplay}</Text>
              </View>
              <View style={styles.vSep} />
              <View style={styles.statCol}>
                <Text style={styles.microLabel}>KALORIEN GESAMT</Text>
                <Text
                  style={[
                    styles.statValue,
                    data.currentWeek.caloriesTotal === null && styles.mutedText,
                  ]}>
                  {data.currentWeek.caloriesTotalDisplay}
                </Text>
                <Text style={styles.tinySub}>{data.currentWeek.caloriesAvgDisplay}</Text>
              </View>
              <View style={styles.vSep} />
              <View style={styles.statCol}>
                <Text style={styles.microLabel}>ERFASST</Text>
                <Text style={styles.statValue}>{data.currentWeek.trackedDays}/7 T.</Text>
                <Text style={styles.tinySub}>
                  {data.currentWeek.goalDaysEvaluated > 0
                    ? `${data.currentWeek.goalHitDays}× Ziel erreicht`
                    : 'Mo–So'}
                </Text>
              </View>
            </View>

            {/* Wochen-Balken Schritte (Mo - So) */}
            <View style={styles.chartBlock}>
              <Text style={styles.microLabel}>SCHRITTE JE WOCHENTAG (MO–SO)</Text>
              <SvgMiniBarChart
                points={data.currentWeek.dailyStepsBars}
                color={FitnessColors.recoveryGreen}
                height={58}
              />
            </View>

            {/* Kompakte 7-Tage-Tagesliste */}
            <View style={styles.daysList}>
              {data.currentWeek.days.map((day) => (
                <View
                  key={day.dateIso}
                  style={[styles.dayRow, day.isToday && styles.dayRowToday]}>
                  <View style={styles.dayLeft}>
                    <Text
                      style={[
                        styles.dayWeekday,
                        day.isToday && { color: FitnessColors.recoveryGreen },
                      ]}>
                      {day.weekdayShort}
                    </Text>
                    <Text style={styles.dayDate}>{day.dateLabel}</Text>
                  </View>

                  <View style={styles.dayRight}>
                    <Text
                      style={[
                        styles.daySteps,
                        day.steps === null && styles.mutedText,
                      ]}>
                      {day.steps !== null ? `${day.stepsDisplay} Schr.` : '—'}
                    </Text>
                    <Text style={styles.dotSep}>·</Text>
                    <Text
                      style={[
                        styles.dayCals,
                        day.calories === null && styles.mutedText,
                      ]}>
                      {day.caloriesDisplay}
                    </Text>
                    {day.goalReached && (
                      <View style={styles.goalDot} />
                    )}
                  </View>
                </View>
              ))}
            </View>
          </View>

          {/* 3. Aktivitaetsverlauf (7T · 30T · 90T) */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.titleRow}>
                <View
                  style={[styles.accentBar, { backgroundColor: FitnessColors.sleepAwake }]}
                />
                <Text style={styles.cardTitle}>AKTIVITÄTSVERLAUF</Text>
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

            {/* Schritte-Verlauf */}
            <View style={styles.historySection}>
              <View style={styles.historyHeader}>
                <Text style={styles.microLabel}>
                  SCHRITTE ({data.history.steps.trackedDays}/{data.windowDays} T. ERFASST
                  {data.history.steps.gapDays > 0
                    ? ` · ${data.history.steps.gapDays} LÜCKEN`
                    : ''}
                  )
                </Text>
                <Text style={styles.historyMeta}>
                  Ø {data.history.steps.avgDisplay} · Max {data.history.steps.maxDisplay}
                </Text>
              </View>

              {data.history.steps.trackedDays === 0 ? (
                <Text style={styles.emptyInline}>
                  Keine Schrittdaten im gewählten Zeitraum vorhanden.
                </Text>
              ) : data.windowDays === 7 ? (
                <SvgMiniBarChart
                  points={data.history.steps.bars7d}
                  color={FitnessColors.recoveryGreen}
                  height={58}
                />
              ) : (
                <View style={styles.sparkWrap}>
                  <SvgSparkline
                    points={data.history.steps.points}
                    color={FitnessColors.recoveryGreen}
                    height={56}
                    minScale={0}
                    gradientId="healthStepsHistGrad"
                  />
                  <View style={styles.axisRow}>
                    <Text style={styles.axisLabel}>{data.history.axisStartLabel}</Text>
                    <Text style={styles.axisLabel}>{data.history.axisMidLabel}</Text>
                    <Text style={styles.axisLabel}>{data.history.axisEndLabel}</Text>
                  </View>
                </View>
              )}
            </View>

            <View style={styles.divider} />

            {/* Kalorien-Verlauf */}
            <View style={styles.historySection}>
              <View style={styles.historyHeader}>
                <Text style={styles.microLabel}>
                  KALORIEN ({data.history.calories.trackedDays}/{data.windowDays} T. ERFASST
                  {data.history.calories.gapDays > 0
                    ? ` · ${data.history.calories.gapDays} LÜCKEN`
                    : ''}
                  )
                </Text>
                <Text style={styles.historyMeta}>
                  Ø {data.history.calories.avgDisplay}
                </Text>
              </View>

              {data.history.calories.trackedDays === 0 ? (
                <Text style={styles.emptyInline}>
                  Keine Kaloriendaten im gewählten Zeitraum vorhanden.
                </Text>
              ) : data.windowDays === 7 ? (
                <SvgMiniBarChart
                  points={data.history.calories.bars7d}
                  color={FitnessColors.sleepAwake}
                  height={58}
                />
              ) : (
                <View style={styles.sparkWrap}>
                  <SvgSparkline
                    points={data.history.calories.points}
                    color={FitnessColors.sleepAwake}
                    height={56}
                    minScale={0}
                    gradientId="healthCalHistGrad"
                  />
                  <View style={styles.axisRow}>
                    <Text style={styles.axisLabel}>{data.history.axisStartLabel}</Text>
                    <Text style={styles.axisLabel}>{data.history.axisMidLabel}</Text>
                    <Text style={styles.axisLabel}>{data.history.axisEndLabel}</Text>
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
  },
  sourceNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sourceNoteText: {
    fontSize: 11,
    fontWeight: '600',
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
  timestampSmall: {
    fontSize: 10,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  badgeMuted: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  dualGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  bentoTile: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
    gap: 4,
  },
  tileIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  microLabel: {
    fontSize: 8.5,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  heroMetric: {
    fontSize: 24,
    fontWeight: '900',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  valUnitRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  unitSmall: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  tinySub: {
    fontSize: 10,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  mutedText: {
    color: FitnessColors.textMuted,
  },
  statsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingVertical: 10,
    paddingHorizontal: 6,
  },
  statCol: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  vSep: {
    width: 1,
    height: 30,
    backgroundColor: FitnessColors.border,
  },
  statValue: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  chartBlock: {
    gap: 6,
  },
  daysList: {
    gap: 5,
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  dayRowToday: {
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  dayLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dayWeekday: {
    width: 24,
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  dayDate: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  dayRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  daySteps: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  dotSep: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  dayCals: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  goalDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: FitnessColors.recoveryGreen,
  },
  windowRow: {
    flexDirection: 'row',
    gap: 4,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    padding: 3,
  },
  windowPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: FitnessRadius.pill,
  },
  windowPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  windowPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  windowPillTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  historySection: {
    gap: 8,
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  historyMeta: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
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
