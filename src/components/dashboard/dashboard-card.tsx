import React from 'react';
import { StyleProp, Text, View, ViewStyle } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { createThemedStyles } from '@/context/theme-context';

interface DashboardCardProps {
  title?: string;
  accentColor?: string;
  badgeText?: string;
  badgeColor?: string;
  badgeBackground?: string;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * WHOOP-inspirierte, flache Analyse-Sektion auf tiefschwarzem OLED-Hintergrund.
 * Verzichtet auf schwere Kartenrahmen und nutzt stattdessen eine klare Trennlinie
 * und großzügige Typografie-Hierarchie.
 */
export function DashboardCard({
  title,
  accentColor,
  badgeText,
  badgeColor = FitnessColors.textSecondary,
  badgeBackground = FitnessColors.surfaceElevated,
  rightSlot,
  children,
  style,
}: DashboardCardProps) {
  const styles = useStyles();
  return (
    <View style={[styles.section, style]}>
      {(title || badgeText || rightSlot) && (
        <View style={styles.header}>
          {title ? (
            <View style={styles.titleRow}>
              {accentColor ? (
                <View style={[styles.accentBar, { backgroundColor: accentColor }]} />
              ) : null}
              <Text style={styles.title}>{title}</Text>
            </View>
          ) : (
            <View />
          )}
          {rightSlot ? (
            rightSlot
          ) : badgeText ? (
            <View style={[styles.badge, { backgroundColor: badgeBackground }]}>
              <Text style={[styles.badgeText, { color: badgeColor }]} numberOfLines={1}>
                {badgeText}
              </Text>
            </View>
          ) : null}
        </View>
      )}
      {children}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  section: {
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    paddingTop: FitnessSpacing.xl,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: FitnessSpacing.md + 2,
    gap: FitnessSpacing.sm,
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
  title: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.6,
    textTransform: 'uppercase',
    color: FitnessColors.textPrimary,
  },
  badge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: FitnessRadius.pill,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
}));
