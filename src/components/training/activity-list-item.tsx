import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  formatActivityDateTime,
  formatActivityDuration,
  formatDistanceKm,
  formatPaceMinPerKm,
  getGermanCategoryLabel,
  getGermanSportLabel,
  type StravaActivityCategory,
  type StravaActivityRow,
} from '@/services/strava';

function getCategoryVisuals(category: StravaActivityCategory): {
  color: string;
  soft: string;
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
} {
  if (category === 'running') {
    return {
      color: FitnessColors.trainingBlue,
      soft: FitnessColors.trainingBlueSoft,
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
    color: FitnessColors.recoveryGreen,
    soft: FitnessColors.recoveryGreenSoft,
    icon: { ios: 'figure.mixed.cardio', android: 'sports', web: 'sports' },
  };
}

interface ActivityListItemProps {
  activity: StravaActivityRow;
}

export function ActivityListItem({ activity }: ActivityListItemProps) {
  const visual = getCategoryVisuals(activity.activity_category);
  const isRunning = activity.activity_category === 'running';
  const isStrength = activity.activity_category === 'strength';

  const sportLabel = getGermanSportLabel(activity.sport_type);
  const categoryLabel = getGermanCategoryLabel(activity.activity_category);
  const dateTimeText = formatActivityDateTime(activity.start_date);
  const durationText = formatActivityDuration(activity.moving_time_sec);

  const hasDistance = !isStrength && Number(activity.distance_m) > 0;
  const distanceText = hasDistance ? formatDistanceKm(activity.distance_m) : '–';

  const paceText = isRunning ? formatPaceMinPerKm(activity.average_pace_sec_per_km) : null;

  const hasElevation = !isStrength && Number(activity.total_elevation_gain_m) > 0;
  const elevationText = hasElevation
    ? `${Math.round(Number(activity.total_elevation_gain_m))} hm`
    : '–';

  const avgHrText =
    activity.has_heartrate && activity.average_heartrate !== null
      ? `${Math.round(Number(activity.average_heartrate))} bpm`
      : '–';
  const maxHrText =
    activity.has_heartrate && activity.max_heartrate !== null
      ? `${Math.round(Number(activity.max_heartrate))} bpm`
      : '–';

  // Bewusst nur sinnvolle Kennzahlen je Sportart – fuer Krafttraining keine kuenstliche Pace/Distanz!
  const metrics: { label: string; value: string; accent?: string }[] = [
    { label: 'DAUER', value: durationText },
  ];

  if (isRunning) {
    metrics.push({ label: 'DISTANZ', value: distanceText, accent: visual.color });
    metrics.push({ label: 'PACE', value: paceText ?? '–' });
    metrics.push({ label: 'HÖHENMETER', value: elevationText });
  } else if (!isStrength) {
    if (hasDistance) {
      metrics.push({ label: 'DISTANZ', value: distanceText, accent: visual.color });
    }
    if (hasElevation) {
      metrics.push({ label: 'HÖHENMETER', value: elevationText });
    }
  }

  metrics.push({
    label: 'Ø HERZFREQUENZ',
    value: avgHrText,
    accent: avgHrText !== '–' ? FitnessColors.heartCoral : undefined,
  });
  metrics.push({ label: 'MAX HF', value: maxHrText });

  return (
    <View style={styles.card}>
      {/* Kopfzeile mit Icon, Name, Sportart & Datum */}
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

        <View style={[styles.sportBadge, { backgroundColor: visual.soft }]}>
          <Text style={[styles.sportBadgeText, { color: visual.color }]} numberOfLines={1}>
            {sportLabel}
          </Text>
        </View>
      </View>

      {/* Kategorie-Zeile (wenn Sportart und Kategorie sich unterscheiden) */}
      {sportLabel.toLowerCase() !== categoryLabel.toLowerCase() && (
        <Text style={styles.categoryHint}>Kategorie: {categoryLabel}</Text>
      )}

      {/* Kennzahlen-Raster */}
      <View style={styles.metricsGrid}>
        {metrics.map((m) => (
          <View key={m.label} style={styles.metricCell}>
            <Text style={styles.metricLabel}>{m.label}</Text>
            <Text
              style={[
                styles.metricValue,
                m.value === '–' && styles.mutedValue,
                m.accent ? { color: m.accent } : null,
              ]}
              numberOfLines={1}>
              {m.value}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.lg,
    gap: FitnessSpacing.md,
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
    maxWidth: 110,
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
});
