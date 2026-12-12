import { router } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { formatSetSummaryLine } from '@/data/strength-viewmodel';
import type { StravaActivityRow } from '@/services/strava';
import {
  ensureWorkoutForStravaActivity,
  fetchStrengthWorkoutByStravaActivityId,
  fetchStrengthWorkoutWithSets,
  type StrengthWorkoutWithSets,
} from '@/services/strength';
import { createThemedStyles } from '@/context/theme-context';

interface StravaStrengthDetailCardProps {
  activity: StravaActivityRow;
}

/**
 * Hybrid-Karte in den Strava-Aktivitaetsdetails (ausschliesslich fuer Krafttrainings).
 * - Wenn noch kein verknuepftes Workout existiert: CTA "Uebungen und Saetze ergaenzen"
 *   -> legt idempotent ueber `ensureWorkoutForStravaActivity()` an.
 * - Wenn bereits ein verknuepftes Workout existiert: laedt und zeigt alle Uebungen & Saetze.
 */
export function StravaStrengthDetailCard({ activity }: StravaStrengthDetailCardProps) {
  const styles = useStyles();
  const [linkedWorkout, setLinkedWorkout] = useState<StrengthWorkoutWithSets | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadLinked = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const existing = await fetchStrengthWorkoutByStravaActivityId(activity.id);
      if (!existing) {
        setLinkedWorkout(null);
        return;
      }
      const full = await fetchStrengthWorkoutWithSets(existing.id);
      setLinkedWorkout(full);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Verknüpfte Übungsdaten konnten nicht geladen werden.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [activity.id]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadLinked();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadLinked]);

  const handleEnrichStravaWorkout = async () => {
    if (isCreating) return;
    setIsCreating(true);
    setErrorMessage(null);
    try {
      const { workout } = await ensureWorkoutForStravaActivity(activity);
      router.push({
        pathname: '/strength/[id]',
        params: { id: workout.id, mode: 'edit' },
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Krafttraining konnte nicht mit dieser Strava-Aktivität verknüpft werden.'
      );
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <DashboardCard
      title="Übungen & Sätze"
      accentColor={FitnessColors.recoveryGreen}
      badgeText={linkedWorkout ? 'VERKNÜPFT' : 'HYBRID'}
      badgeColor={FitnessColors.recoveryGreen}
      badgeBackground={FitnessColors.recoveryGreenSoft}>
      {isLoading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
          <Text style={styles.loadingText}>Prüfe gespeicherte Übungen…</Text>
        </View>
      ) : errorMessage ? (
        <View style={styles.errorWrap}>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Pressable
            onPress={() => void loadLinked()}
            style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}>
            <Text style={styles.secondaryBtnText}>Erneut versuchen</Text>
          </Pressable>
        </View>
      ) : !linkedWorkout ? (
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyDesc}>
            Strava liefert Dauer und Herzfrequenz, aber keine einzelnen Übungen oder Gewichte.
            Ergänze deine Übungen und Sätze direkt zu dieser Aktivität.
          </Text>
          <Pressable
            onPress={() => void handleEnrichStravaWorkout()}
            disabled={isCreating}
            style={({ pressed }) => [
              styles.primaryBtn,
              (pressed || isCreating) && styles.pressed,
            ]}>
            {isCreating ? (
              <ActivityIndicator size="small" color={FitnessColors.background} />
            ) : (
              <Text style={styles.primaryBtnText}>Übungen und Sätze ergänzen</Text>
            )}
          </Pressable>
        </View>
      ) : (
        <View style={styles.linkedWrap}>
          {linkedWorkout.exercises.length === 0 ? (
            <Text style={styles.emptyDesc}>
              Diese Strava-Aktivität ist bereits verknüpft, enthält aber noch keine Sätze.
            </Text>
          ) : (
            <View style={styles.exercisesList}>
              {linkedWorkout.exercises.map((group) => {
                const isBw = Boolean(group.exercise?.is_bodyweight);
                return (
                  <View key={`${group.exerciseId}-${group.exerciseOrder}`} style={styles.exBlock}>
                    <Text style={styles.exName}>
                      {group.exercise?.name ?? 'Übung (nicht im Katalog)'}
                    </Text>
                    {group.sets.map((s) => (
                      <Text key={s.id} style={styles.setLine}>
                        Satz {s.set_number}: {formatSetSummaryLine(s, isBw)}
                      </Text>
                    ))}
                  </View>
                );
              })}
            </View>
          )}

          <View style={styles.actionsRow}>
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/strength/[id]',
                  params: { id: linkedWorkout.workout.id, mode: 'edit' },
                })
              }
              style={({ pressed }) => [styles.primaryBtn, styles.flex1, pressed && styles.pressed]}>
              <Text style={styles.primaryBtnText}>Übungen bearbeiten</Text>
            </Pressable>
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/strength/[id]',
                  params: { id: linkedWorkout.workout.id },
                })
              }
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}>
              <Text style={styles.secondaryBtnText}>Details</Text>
            </Pressable>
          </View>
        </View>
      )}
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  loadingText: {
    fontSize: 13,
    color: FitnessColors.textSecondary,
  },
  emptyWrap: {
    gap: 12,
  },
  emptyDesc: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
  },
  linkedWrap: {
    gap: 12,
  },
  exercisesList: {
    gap: 8,
  },
  exBlock: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 3,
  },
  exName: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  setLine: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  flex1: {
    flex: 1,
  },
  primaryBtn: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.pill,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  secondaryBtn: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  errorWrap: {
    gap: FitnessSpacing.sm,
    alignItems: 'flex-start',
  },
  errorText: {
    fontSize: 12,
    color: FitnessColors.recoveryRed,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.78,
  },
}));
