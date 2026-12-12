import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  buildActivityCardMetrics,
  type ActivityDetailMetricItem,
} from '@/data/training-viewmodel';
import {
  formatActivityDateTime,
  getGermanCategoryLabel,
  getGermanSportLabel,
  type StravaActivityCategory,
  type StravaActivityRow,
} from '@/services/strava';
import { createThemedStyles } from '@/context/theme-context';

function getCategoryVisuals(category: StravaActivityCategory): {
  color: string;
  soft: string;
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
} {
  if (category === 'running') {
    return {
      color: FitnessColors.recoveryGreen,
      soft: FitnessColors.recoveryGreenSoft,
      icon: { ios: 'figure.run', android: 'directions_run', web: 'directions_run' },
    };
  }
  if (category === 'strength') {
    return {
      color: FitnessColors.coachViolet,
      soft: FitnessColors.coachVioletSoft,
      icon: { ios: 'dumbbell.fill', android: 'fitness_center', web: 'fitness_center' },
    };
  }
  return {
    color: FitnessColors.trainingBlue,
    soft: FitnessColors.trainingBlueSoft,
    icon: { ios: 'figure.mixed.cardio', android: 'sports', web: 'sports' },
  };
}

function resolveAccentColor(accent?: ActivityDetailMetricItem['accent']): string | undefined {
  if (accent === 'green') return FitnessColors.recoveryGreen;
  if (accent === 'blue') return FitnessColors.trainingBlue;
  if (accent === 'coral') return FitnessColors.heartCoral;
  if (accent === 'violet') return FitnessColors.coachViolet;
  return undefined;
}

interface ActivityListItemProps {
  activity: StravaActivityRow;
  onPress?: (activity: StravaActivityRow) => void;
}

export function ActivityListItem({ activity, onPress }: ActivityListItemProps) {
  const styles = useStyles();
  const visual = getCategoryVisuals(activity.activity_category);
  const sportLabel = getGermanSportLabel(activity.sport_type);
  const categoryLabel = getGermanCategoryLabel(activity.activity_category);
  const dateTimeText = formatActivityDateTime(activity.start_date);
  const metrics = buildActivityCardMetrics(activity);

  const cardBody = (
    <>
      {/* Kopfzeile mit Icon, Name, Sportart, Datum & Detail-Pfeil */}
      <View style={styles.headerRow}>
        <View style={[styles.iconBox, { backgroundColor: visual.soft }]}>
          <SymbolView name={visual.icon} size={18} tintColor={visual.color} />
        </View>

        <View style={styles.headerMeta}>
          <View style={styles.titleLine}>
            <Text style={styles.title} numberOfLines={1}>
              {activity.name}
            </Text>
            {activity.is_private && (
              <View style={styles.privatePill}>
                <SymbolView
                  name={{ ios: 'lock.fill', android: 'lock', web: 'lock' }}
                  size={10}
                  tintColor={FitnessColors.textMuted}
                />
                <Text style={styles.privateText}>Privat</Text>
              </View>
            )}
          </View>

          <Text style={styles.dateText}>{dateTimeText}</Text>
        </View>

        <View style={styles.headerRight}>
          <View style={[styles.sportBadge, { backgroundColor: visual.soft }]}>
            <Text style={[styles.sportBadgeText, { color: visual.color }]} numberOfLines={1}>
              {sportLabel}
            </Text>
          </View>
          {onPress ? (
            <SymbolView
              name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
              size={13}
              tintColor={FitnessColors.textMuted}
            />
          ) : null}
        </View>
      </View>

      {/* Kategorie-Zeile (wenn Sportart und Kategorie sich unterscheiden) */}
      {sportLabel.toLowerCase() !== categoryLabel.toLowerCase() && (
        <Text style={styles.categoryHint}>Kategorie: {categoryLabel}</Text>
      )}

      {/* Kennzahlen-Raster (ausschliesslich echte vorhandene Werte, keine erfundenen 0-Werte) */}
      <View style={styles.metricsGrid}>
        {metrics.map((m) => {
          const accentColor = resolveAccentColor(m.accent);
          return (
            <View key={m.key} style={styles.metricCell}>
              <Text style={styles.metricLabel}>{m.label}</Text>
              <Text
                style={[
                  styles.metricValue,
                  m.isMissing && styles.mutedValue,
                  accentColor ? { color: accentColor } : null,
                ]}
                numberOfLines={1}>
                {m.value}
              </Text>
            </View>
          );
        })}
      </View>
    </>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={() => onPress(activity)}
        accessibilityRole="button"
        accessibilityLabel={`${activity.name}, ${sportLabel}, ${dateTimeText}. Details öffnen`}
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}>
        {cardBody}
      </Pressable>
    );
  }

  return <View style={styles.card}>{cardBody}</View>;
}

const useStyles = createThemedStyles((FitnessColors) => ({
  card: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.lg,
    gap: FitnessSpacing.md,
  },
  cardPressed: {
    opacity: 0.86,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: FitnessRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerMeta: {
    flex: 1,
    gap: 3,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    flexShrink: 1,
  },
  privatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  privateText: {
    fontSize: 9,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  dateText: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  sportBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: FitnessRadius.pill,
    maxWidth: 108,
  },
  sportBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  categoryHint: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    marginTop: -6,
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metricCell: {
    width: '31%',
    minWidth: 94,
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 3,
  },
  metricLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  metricValue: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  mutedValue: {
    color: FitnessColors.textMuted,
  },
}));
