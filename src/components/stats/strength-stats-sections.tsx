import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import {
  SvgMiniBarChart,
  SvgSparkline,
} from '@/components/charts/svg-charts';
import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type {
  StrengthStatsDashboardViewModel,
} from '@/data/strength-stats-analytics';
import { EQUIPMENT_LABELS, MUSCLE_GROUP_LABELS } from '@/types/strength';
import { createThemedStyles } from '@/context/theme-context';

interface StrengthStatsContainerProps {
  stats: StrengthStatsDashboardViewModel;
  isLoading: boolean;
  errorMessage: string | null;
  onRetry: () => void;
}

export function StrengthStatsContainer({
  stats,
  isLoading,
  errorMessage,
  onRetry,
}: StrengthStatsContainerProps) {
  const styles = useStyles();
  const [freqMode, setFreqMode] = useState<'week' | 'month'>('week');
  const [volMode, setVolMode] = useState<'week' | 'month' | 'trend'>('week');
  const [selectedExerciseId, setSelectedExerciseId] = useState<string | null>(null);

  const selectedExercise = useMemo(() => {
    const list = stats.exercises.topExercises;
    if (list.length === 0) return null;
    if (selectedExerciseId) {
      const found = list.find((e) => e.exerciseId === selectedExerciseId);
      if (found) return found;
    }
    return list[0];
  }, [stats.exercises.topExercises, selectedExerciseId]);

  const hasWeeklyFreq = stats.frequency.weeklySessionBars.some((b) => (b.value ?? 0) > 0);
  const hasMonthlyFreq = stats.frequency.monthlySessionBars.some((b) => (b.value ?? 0) > 0);
  const hasWeeklyVol = stats.volume.weeklyVolumeBars.some((b) => b.value !== null && b.value > 0);
  const hasMonthlyVol = stats.volume.monthlyVolumeBars.some((b) => b.value !== null && b.value > 0);
  const hasTrendVol = stats.volume.volumeSparkline.length >= 2;

  return (
    <View style={styles.root}>
      {/* Abschnittskopf zur klaren optischen Trennung von Laufstatistiken */}
      <View style={styles.sectionHeaderRow}>
        <Text style={styles.sectionKicker}>KRAFTTRAINING-STATISTIKEN</Text>
        <Text style={styles.sectionSub}>{stats.periodLabel}</Text>
      </View>

      {isLoading && !stats.hasAnyData && (
        <View style={styles.stateCard}>
          <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
          <Text style={styles.stateText}>Lade Krafttrainings-Statistiken…</Text>
        </View>
      )}

      {errorMessage && (
        <View style={styles.errorCard}>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Pressable
            onPress={onRetry}
            style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}>
            <Text style={styles.retryBtnText}>Erneut versuchen</Text>
          </Pressable>
        </View>
      )}

      {/* A. Trainingshaeufigkeit & Konstanz */}
      <DashboardCard
        title="Trainingshäufigkeit"
        accentColor={FitnessColors.recoveryGreen}
        badgeText={stats.frequency.sessionsPerWeekText}
        badgeColor={FitnessColors.recoveryGreen}
        badgeBackground={FitnessColors.recoveryGreenSoft}>
        <View style={styles.kpiGrid}>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>EINHEITEN</Text>
            <Text
              style={[
                styles.kpiValue,
                stats.frequency.sessionCount > 0 && { color: FitnessColors.recoveryGreen },
              ]}>
              {stats.frequency.sessionCount}
            </Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>PRO WOCHE</Text>
            <Text
              style={[
                styles.kpiValue,
                stats.frequency.sessionsPerWeek === null && styles.muted,
              ]}>
              {stats.frequency.sessionsPerWeekText}
            </Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>PRO MONAT</Text>
            <Text
              style={[
                styles.kpiValue,
                stats.frequency.sessionsPerMonth === null && styles.muted,
              ]}>
              {stats.frequency.sessionsPerMonthText}
            </Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>GESAMTDAUER</Text>
            <Text
              style={[
                styles.kpiValue,
                stats.frequency.totalDurationMin === null && styles.muted,
              ]}>
              {stats.frequency.totalDurationText}
            </Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>Ø DAUER</Text>
            <Text
              style={[
                styles.kpiValue,
                stats.frequency.avgDurationMin === null && styles.muted,
              ]}>
              {stats.frequency.avgDurationText}
            </Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>KONSTANZ</Text>
            <Text
              style={[
                styles.kpiValue,
                stats.frequency.consistencyPct === null && styles.muted,
              ]}>
              {stats.frequency.consistencyText}
            </Text>
          </View>
        </View>

        {stats.frequency.sessionCount > 0 && (
          <View style={styles.hybridHintBox}>
            <Text style={styles.hybridHintText}>
              {stats.frequency.sessionsWithDetailsCount} mit dokumentierten Übungen
              {stats.frequency.stravaOnlyCount > 0
                ? ` · ${stats.frequency.stravaOnlyCount} nur Strava (ohne Übungsdetails)`
                : ''}
              {stats.frequency.detachedCount > 0
                ? ` · ${stats.frequency.detachedCount} erhalten (Strava entfernt)`
                : ''}
            </Text>
          </View>
        )}

        {/* Konstanz-Balkendiagramm */}
        <View style={styles.chartToggleRow}>
          {(
            [
              { id: 'week', label: 'Wochen' },
              { id: 'month', label: 'Monate' },
            ] as const
          ).map((opt) => {
            const active = freqMode === opt.id;
            return (
              <Pressable
                key={opt.id}
                onPress={() => setFreqMode(opt.id)}
                style={[styles.togglePill, active && styles.togglePillActive]}>
                <Text style={[styles.toggleText, active && styles.toggleTextActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {freqMode === 'week' ? (
          hasWeeklyFreq ? (
            <SvgMiniBarChart
              points={stats.frequency.weeklySessionBars}
              color={FitnessColors.recoveryGreen}
              height={96}
            />
          ) : (
            <Text style={styles.emptyChartText}>
              Im Zeitraum {stats.periodLabel} liegen keine Krafttrainingseinheiten vor.
            </Text>
          )
        ) : hasMonthlyFreq ? (
          <SvgMiniBarChart
            points={stats.frequency.monthlySessionBars}
            color={FitnessColors.recoveryGreen}
            height={96}
          />
        ) : (
          <Text style={styles.emptyChartText}>
            Im Zeitraum {stats.periodLabel} liegen keine monatlichen Kraftdaten vor.
          </Text>
        )}
      </DashboardCard>

      {/* B. Trainingsvolumen */}
      <DashboardCard
        title="Trainingsvolumen"
        accentColor={FitnessColors.trainingBlue}
        badgeText={stats.volume.totalVolumeText}
        badgeColor={FitnessColors.trainingBlue}
        badgeBackground={FitnessColors.trainingBlueSoft}>
        <View style={styles.kpiGrid}>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>GESAMTVOLUMEN</Text>
            <Text
              style={[
                styles.kpiValue,
                stats.volume.totalVolumeKg !== null
                  ? { color: FitnessColors.recoveryGreen }
                  : styles.muted,
              ]}>
              {stats.volume.totalVolumeText}
            </Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>Ø VOLUMEN / TRAINING</Text>
            <Text
              style={[
                styles.kpiValue,
                stats.volume.avgVolumePerWorkoutKg === null && styles.muted,
              ]}>
              {stats.volume.avgVolumePerWorkoutText}
            </Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>SÄTZE DOKUMENTIERT</Text>
            <Text
              style={[
                styles.kpiValue,
                stats.volume.totalDocumentedSets === 0 && styles.muted,
              ]}>
              {stats.volume.totalDocumentedSets > 0 ? stats.volume.totalDocumentedSets : '—'}
            </Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>WIEDERHOLUNGEN</Text>
            <Text
              style={[
                styles.kpiValue,
                stats.volume.totalDocumentedReps === 0 && styles.muted,
              ]}>
              {stats.volume.totalDocumentedReps > 0 ? stats.volume.totalDocumentedReps : '—'}
            </Text>
          </View>
        </View>

        {stats.volume.unweightedSetsCount > 0 && (
          <View style={styles.hybridHintBox}>
            <Text style={styles.hybridHintText}>
              Nur Sätze mit dokumentiertem Gewicht zählen ins Volumen (zzgl.{' '}
              {stats.volume.unweightedSetsCount}{' '}
              {stats.volume.unweightedSetsCount === 1 ? 'Satz' : 'Sätze'} Körpergewicht / ohne
              Gewichtsangabe).
            </Text>
          </View>
        )}

        <View style={styles.chartToggleRow}>
          {(
            [
              { id: 'week', label: 'Woche (kg)' },
              { id: 'month', label: 'Monat (kg)' },
              { id: 'trend', label: 'Verlauf' },
            ] as const
          ).map((opt) => {
            const active = volMode === opt.id;
            return (
              <Pressable
                key={opt.id}
                onPress={() => setVolMode(opt.id)}
                style={[styles.togglePill, active && styles.togglePillActive]}>
                <Text style={[styles.toggleText, active && styles.toggleTextActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {volMode === 'week' ? (
          hasWeeklyVol ? (
            <SvgMiniBarChart
              points={stats.volume.weeklyVolumeBars}
              color={FitnessColors.trainingBlue}
              height={96}
            />
          ) : (
            <Text style={styles.emptyChartText}>
              Noch kein dokumentiertes Gewichtsvolumen im gewählten Zeitraum.
            </Text>
          )
        ) : volMode === 'month' ? (
          hasMonthlyVol ? (
            <SvgMiniBarChart
              points={stats.volume.monthlyVolumeBars}
              color={FitnessColors.trainingBlue}
              height={96}
            />
          ) : (
            <Text style={styles.emptyChartText}>
              Noch kein monatliches Gewichtsvolumen im gewählten Zeitraum.
            </Text>
          )
        ) : hasTrendVol ? (
          <SvgSparkline
            points={stats.volume.volumeSparkline}
            color={FitnessColors.recoveryGreen}
            height={78}
            gradientId="strengthVolumeGrad"
          />
        ) : (
          <Text style={styles.emptyChartText}>
            Für den Volumenverlauf werden mindestens zwei Krafttrainings mit Gewicht benötigt.
          </Text>
        )}
      </DashboardCard>

      {/* C. Uebungen & Fortschritt */}
      <DashboardCard
        title="Übungen & Fortschritt"
        accentColor={FitnessColors.recoveryGreen}
        badgeText={`${stats.exercises.trackedExercisesCount} ÜBUNGEN`}
        badgeColor={FitnessColors.recoveryGreen}
        badgeBackground={FitnessColors.recoveryGreenSoft}>
        {stats.exercises.topExercises.length === 0 ? (
          <Text style={styles.emptyChartText}>
            Sobald du Übungen und Sätze in deinen Krafttrainings erfasst, erscheinen hier deine
            häufigsten Übungen, reale Bestleistungen und Gewichtsentwicklungen.
          </Text>
        ) : (
          <View style={styles.exercisesWrap}>
            {/* Haeufigste Uebungen */}
            {stats.exercises.topExercises.slice(0, 6).map((ex) => {
              const isSelected = selectedExercise?.exerciseId === ex.exerciseId;
              return (
                <Pressable
                  key={ex.exerciseId}
                  onPress={() => setSelectedExerciseId(ex.exerciseId)}
                  style={[styles.exerciseRow, isSelected && styles.exerciseRowActive]}>
                  <View style={styles.exerciseRowMain}>
                    <Text style={styles.exerciseName} numberOfLines={1}>
                      {ex.name}
                    </Text>
                    <Text style={styles.exerciseMeta}>
                      {ex.workoutCount} {ex.workoutCount === 1 ? 'Einheit' : 'Einheiten'} ·{' '}
                      {ex.setCount} Sätze · {ex.totalReps} Wdh.
                      {ex.muscleGroup ? ` · ${MUSCLE_GROUP_LABELS[ex.muscleGroup]}` : ''}
                    </Text>
                  </View>
                  <View style={styles.exerciseRowRight}>
                    <Text style={styles.exerciseBest}>{ex.bestWeightText}</Text>
                    {ex.weightDeltaText && (
                      <Text
                        style={[
                          styles.exerciseDelta,
                          (ex.weightDeltaKg ?? 0) > 0 && { color: FitnessColors.recoveryGreen },
                        ]}>
                        {ex.weightDeltaText}
                      </Text>
                    )}
                  </View>
                </Pressable>
              );
            })}

            {/* Fortschrittsdiagramm fuer die ausgewaehlte Uebung */}
            {selectedExercise && (
              <View style={styles.progressDetailBox}>
                <View style={styles.progressHeader}>
                  <View style={styles.flex1}>
                    <Text style={styles.progressTitle}>{selectedExercise.name}</Text>
                    <Text style={styles.progressSub}>
                      {selectedExercise.equipment
                        ? EQUIPMENT_LABELS[selectedExercise.equipment]
                        : 'Übung'}{' '}
                      · Volumen: {selectedExercise.totalVolumeText}
                    </Text>
                  </View>
                  <Text style={styles.progressBestBadge}>{selectedExercise.bestWeightText}</Text>
                </View>

                {selectedExercise.weightSparkline.filter((p) => p.value !== null).length >= 2 ? (
                  <View style={styles.sparkWrap}>
                    <Text style={styles.sparkLabel}>GEWICHTSENTWICKLUNG (MAX. KG)</Text>
                    <SvgSparkline
                      points={selectedExercise.weightSparkline}
                      color={FitnessColors.recoveryGreen}
                      height={64}
                      gradientId="exerciseWeightGrad"
                    />
                  </View>
                ) : selectedExercise.repsSparkline.length >= 2 ? (
                  <View style={styles.sparkWrap}>
                    <Text style={styles.sparkLabel}>WIEDERHOLUNGSENTWICKLUNG (MAX. WDH.)</Text>
                    <SvgSparkline
                      points={selectedExercise.repsSparkline}
                      color={FitnessColors.trainingBlue}
                      height={64}
                      gradientId="exerciseRepsGrad"
                    />
                  </View>
                ) : (
                  <Text style={styles.smallMutedText}>
                    Für eine Verlaufskurve werden mindestens 2 Trainingstage mit dieser Übung
                    benötigt.
                  </Text>
                )}
              </View>
            )}

            {/* Reale Persoenliche Bestleistungen (kein geschaetztes 1RM) */}
            {stats.exercises.personalBests.length > 0 && (
              <View style={styles.prSection}>
                <View style={styles.prHeaderRow}>
                  <Text style={styles.prKicker}>PERSÖNLICHE BESTLEISTUNGEN</Text>
                  <Text style={styles.prNote}>Nur reale Sätze</Text>
                </View>
                {stats.exercises.personalBests.slice(0, 5).map((pr) => (
                  <View key={pr.exerciseId} style={styles.prRow}>
                    <Text style={styles.prName} numberOfLines={1}>
                      {pr.name}
                    </Text>
                    <Text style={styles.prValue}>{pr.valueText}</Text>
                    <Text style={styles.prDate}>{pr.dateText}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
      </DashboardCard>

      {/* D. Muskelgruppen-Verteilung */}
      <DashboardCard
        title="Muskelgruppen"
        accentColor={FitnessColors.coachViolet}
        badgeText={stats.muscleGroups.topMuscleGroupLabel ?? 'KEINE DATEN'}
        badgeColor={FitnessColors.coachViolet}
        badgeBackground={FitnessColors.coachVioletSoft}>
        {stats.muscleGroups.active.length === 0 ? (
          <Text style={styles.emptyChartText}>
            Noch keine dokumentierten Sätze im Zeitraum {stats.periodLabel}. Die Zuordnung erfolgt
            ausschließlich über die Muskelgruppe aus der Übungsbibliothek.
          </Text>
        ) : (
          <View style={styles.mgList}>
            {stats.muscleGroups.active.map((mg) => (
              <View key={mg.muscleGroup} style={styles.mgRow}>
                <View style={styles.mgTopRow}>
                  <Text style={styles.mgLabel}>{mg.label}</Text>
                  <Text style={styles.mgStats}>
                    {mg.setCount} {mg.setCount === 1 ? 'Satz' : 'Sätze'} ({mg.setSharePct} %) ·{' '}
                    {mg.volumeText}
                  </Text>
                </View>
                <View style={styles.mgBarTrack}>
                  <View
                    style={[
                      styles.mgBarFill,
                      { width: `${Math.max(4, Math.min(100, mg.setSharePct))}%` },
                    ]}
                  />
                </View>
              </View>
            ))}
          </View>
        )}
      </DashboardCard>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  root: {
    gap: FitnessSpacing.lg,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  sectionKicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: FitnessColors.textMuted,
  },
  sectionSub: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  kpiLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  kpiValue: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  muted: {
    color: FitnessColors.textMuted,
  },
  hybridHintBox: {
    marginTop: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  hybridHintText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  chartToggleRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    marginBottom: 10,
  },
  togglePill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  togglePillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  toggleText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  toggleTextActive: {
    color: FitnessColors.recoveryGreen,
    fontWeight: '800',
  },
  emptyChartText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
    paddingVertical: 6,
  },
  exercisesWrap: {
    gap: 8,
  },
  exerciseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  exerciseRowActive: {
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  exerciseRowMain: {
    flex: 1,
    gap: 2,
  },
  exerciseName: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  exerciseMeta: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
  },
  exerciseRowRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  exerciseBest: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  exerciseDelta: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  progressDetailBox: {
    marginTop: 4,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    borderRadius: FitnessRadius.md,
    padding: 12,
    gap: 8,
  },
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  flex1: {
    flex: 1,
  },
  progressTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  progressSub: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
  },
  progressBestBadge: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
    fontVariant: ['tabular-nums'],
  },
  sparkWrap: {
    gap: 4,
  },
  sparkLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  smallMutedText: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  prSection: {
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: 6,
  },
  prHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  prKicker: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  prNote: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
  },
  prRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  prName: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  prValue: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
    fontVariant: ['tabular-nums'],
  },
  prDate: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  mgList: {
    gap: 10,
  },
  mgRow: {
    gap: 5,
  },
  mgTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  mgLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  mgStats: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  mgBarTrack: {
    height: 7,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surfaceElevated,
    overflow: 'hidden',
  },
  mgBarFill: {
    height: '100%',
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.recoveryGreen,
  },
  stateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  stateText: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  errorCard: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    borderRadius: FitnessRadius.md,
    padding: 12,
    gap: 8,
    alignItems: 'flex-start',
  },
  errorText: {
    fontSize: 12,
    color: FitnessColors.recoveryRed,
    fontWeight: '600',
  },
  retryBtn: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  retryBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  pressed: {
    opacity: 0.78,
  },
}));
