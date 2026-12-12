import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { RecommendationViewData } from '@/data/dashboard-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

interface RecommendationCardProps {
  data: RecommendationViewData;
}

export function RecommendationCard({ data }: RecommendationCardProps) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.badgeRow}>
          <SymbolView
            name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
            size={14}
            tintColor={FitnessColors.recoveryGreen}
          />
          <Text style={styles.badgeText}>{data.badge}</Text>
        </View>
        <Text style={styles.workoutType}>{data.workoutType}</Text>
      </View>

      <Text style={styles.title}>{data.title}</Text>
      <Text style={styles.description}>{data.description}</Text>

      {/* Target Chips */}
      <View style={styles.targetsRow}>
        {data.targets.map((target) => (
          <View key={target.label} style={styles.targetChip}>
            <Text style={styles.targetLabel}>{target.label}</Text>
            <Text style={styles.targetValue}>{target.value}</Text>
          </View>
        ))}
      </View>

      {/* Interactive Jump to KI-Laufcoach Tab */}
      <Pressable
        onPress={() => router.navigate('/coach')}
        style={({ pressed }) => [styles.ctaButton, pressed && styles.ctaPressed]}>
        <Text style={styles.ctaText}>Im KI-Laufcoach ansehen</Text>
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          size={13}
          tintColor={FitnessColors.background}
        />
      </Pressable>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  card: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    padding: FitnessSpacing.xl,
    gap: FitnessSpacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: FitnessColors.recoveryGreenSoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: FitnessRadius.pill,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.1,
    color: FitnessColors.recoveryGreen,
  },
  workoutType: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.3,
  },
  description: {
    fontSize: 14,
    lineHeight: 21,
    color: FitnessColors.textSecondary,
  },
  targetsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  targetChip: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  targetLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    textTransform: 'uppercase',
    color: FitnessColors.textMuted,
  },
  targetValue: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
    marginTop: 3,
  },
  ctaButton: {
    marginTop: 4,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 13,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  ctaPressed: {
    opacity: 0.85,
  },
  ctaText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
    letterSpacing: 0.2,
  },
}));
