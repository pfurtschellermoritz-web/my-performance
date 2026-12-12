import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  buildStrengthOriginBadge,
  formatStrengthDate,
  formatStrengthDuration,
} from '@/data/strength-viewmodel';
import type { MergedStrengthEntry } from '@/types/strength';
import { createThemedStyles } from '@/context/theme-context';

interface StrengthWorkoutCardProps {
  entry: MergedStrengthEntry;
  onPress: (entry: MergedStrengthEntry) => void;
}

function getTonePalette(tone: 'green' | 'blue' | 'violet' | 'yellow' | 'neutral') {
  if (tone === 'green') {
    return {
      bg: FitnessColors.recoveryGreenSoft,
      border: FitnessColors.recoveryGreenBorder,
      text: FitnessColors.recoveryGreen,
    };
  }
  if (tone === 'blue') {
    return {
      bg: FitnessColors.trainingBlueSoft,
      border: 'rgba(56, 189, 248, 0.32)',
      text: FitnessColors.trainingBlue,
    };
  }
  if (tone === 'violet') {
    return {
      bg: FitnessColors.coachVioletSoft,
      border: 'rgba(167, 139, 250, 0.32)',
      text: FitnessColors.coachViolet,
    };
  }
  if (tone === 'yellow') {
    return {
      bg: FitnessColors.recoveryYellowSoft,
      border: 'rgba(245, 183, 49, 0.35)',
      text: FitnessColors.recoveryYellow,
    };
  }
  return {
    bg: FitnessColors.surfaceElevated,
    border: FitnessColors.border,
    text: FitnessColors.textSecondary,
  };
}

export function StrengthWorkoutCard({ entry, onPress }: StrengthWorkoutCardProps) {
  const styles = useStyles();
  const badge = buildStrengthOriginBadge(entry.origin);
  const palette = getTonePalette(badge.tone);
  const avgHr =
    entry.stravaActivity?.has_heartrate && entry.stravaActivity.average_heartrate
      ? `${Math.round(entry.stravaActivity.average_heartrate)} bpm`
      : null;

  return (
    <Pressable
      onPress={() => onPress(entry)}
      accessibilityRole="button"
      accessibilityLabel={`Krafttraining ${entry.displayTitle} öffnen`}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.topRow}>
        <View style={styles.titleWrap}>
          <View style={styles.badgesRow}>
            <View
              style={[
                styles.originPill,
                { backgroundColor: palette.bg, borderColor: palette.border },
              ]}>
              <Text style={[styles.originPillText, { color: palette.text }]}>
                {badge.label}
              </Text>
            </View>
            {entry.canAddStrengthDetails && (
              <View style={styles.hintPill}>
                <Text style={styles.hintPillText}>Übungen ergänzbar</Text>
              </View>
            )}
          </View>
          <Text style={styles.title} numberOfLines={1}>
            {entry.displayTitle}
          </Text>
          <Text style={styles.dateText}>{formatStrengthDate(entry.date)}</Text>
        </View>

        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          size={14}
          tintColor={FitnessColors.textMuted}
        />
      </View>

      <View style={styles.metricsRow}>
        <View style={styles.metricChip}>
          <Text style={styles.metricLabel}>DAUER</Text>
          <Text style={styles.metricValue}>{formatStrengthDuration(entry.durationMin)}</Text>
        </View>

        {avgHr && (
          <View style={styles.metricChip}>
            <Text style={styles.metricLabel}>Ø HF</Text>
            <Text style={[styles.metricValue, { color: FitnessColors.heartCoral }]}>
              {avgHr}
            </Text>
          </View>
        )}

        <View style={styles.metricChip}>
          <Text style={styles.metricLabel}>STATUS</Text>
          <Text
            style={[
              styles.metricValue,
              entry.hasStrengthWorkout && { color: FitnessColors.recoveryGreen },
            ]}>
            {entry.hasStrengthWorkout ? 'Übungen erfasst' : 'Nur Strava-Daten'}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  card: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.lg,
    padding: FitnessSpacing.md,
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleWrap: {
    flex: 1,
    gap: 4,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  originPill: {
    borderWidth: 1,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  originPillText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  hintPill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  hintPillText: {
    fontSize: 9,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  title: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  dateText: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  metricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metricChip: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 2,
  },
  metricLabel: {
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  metricValue: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.78,
  },
}));
