import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { formatStrengthDate, formatStrengthDuration } from '@/data/strength-viewmodel';
import { getGermanSportLabel, type StravaActivityRow } from '@/services/strava';
import { findStravaLinkCandidates, type StrengthWorkoutRow } from '@/services/strength';
import { createThemedStyles } from '@/context/theme-context';

interface StravaLinkModalProps {
  visible: boolean;
  workout: StrengthWorkoutRow;
  stravaActivities: readonly StravaActivityRow[];
  existingWorkouts: readonly StrengthWorkoutRow[];
  isLinking: boolean;
  errorMessage: string | null;
  onSelectActivity: (activity: StravaActivityRow) => void;
  onClose: () => void;
}

export function StravaLinkModal({
  visible,
  workout,
  stravaActivities,
  existingWorkouts,
  isLinking,
  errorMessage,
  onSelectActivity,
  onClose,
}: StravaLinkModalProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  const linkedStravaIds = useMemo(() => {
    const set = new Set<string>();
    for (const w of existingWorkouts) {
      if (w.strava_activity_id) set.add(w.strava_activity_id);
    }
    return set;
  }, [existingWorkouts]);

  const nearCandidates = useMemo(
    () =>
      findStravaLinkCandidates(workout, stravaActivities, existingWorkouts, {
        maxDayDifference: 3,
      }),
    [workout, stravaActivities, existingWorkouts]
  );

  const otherUnlinked = useMemo(() => {
    const nearIds = new Set(nearCandidates.map((c) => c.activity.id));
    return stravaActivities.filter(
      (a) =>
        a.activity_category === 'strength' &&
        !linkedStravaIds.has(a.id) &&
        !nearIds.has(a.id)
    );
  }, [stravaActivities, linkedStravaIds, nearCandidates]);

  const renderActivityRow = (activity: StravaActivityRow, tag?: string) => {
    const durationMin =
      activity.moving_time_sec > 0 ? Math.round(activity.moving_time_sec / 60) : null;

    return (
      <Pressable
        key={activity.id}
        disabled={isLinking}
        onPress={() => onSelectActivity(activity)}
        style={({ pressed }) => [
          styles.rowCard,
          (pressed || isLinking) && styles.pressed,
        ]}>
        <View style={styles.rowInfo}>
          <View style={styles.rowHeader}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {activity.name}
            </Text>
            {tag && (
              <View style={styles.tagPill}>
                <Text style={styles.tagText}>{tag}</Text>
              </View>
            )}
          </View>
          <Text style={styles.rowMeta}>
            {formatStrengthDate(activity.activity_date)} · {getGermanSportLabel(activity.sport_type)}
            {durationMin ? ` · ${formatStrengthDuration(durationMin)}` : ''}
            {activity.has_heartrate && activity.average_heartrate
              ? ` · Ø ${Math.round(activity.average_heartrate)} bpm`
              : ''}
          </Text>
        </View>
        <View style={styles.linkPill}>
          <Text style={styles.linkPillText}>Auswählen</Text>
        </View>
      </Pressable>
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: insets.top + 14 }]}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Mit Strava verknüpfen</Text>
          <Pressable
            onPress={onClose}
            disabled={isLinking}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}>
            <Text style={styles.closeBtnText}>Abbrechen</Text>
          </Pressable>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: insets.bottom + 36 },
          ]}>
          <View style={styles.hintCard}>
            <Text style={styles.hintText}>
              Wähle bewusst die passende Strava-Kraftaktivität aus. Dein manuelles Workout bleibt
              als manuelles Training erhalten, und alle gespeicherten Übungen und Sätze bleiben
              vollständig unverändert.
            </Text>
          </View>

          {errorMessage && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          )}

          {isLinking && (
            <View style={styles.linkingRow}>
              <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
              <Text style={styles.linkingText}>Verknüpfe Workout mit Strava…</Text>
            </View>
          )}

          {nearCandidates.length === 0 && otherUnlinked.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>Keine freien Strava-Kraftaktivitäten</Text>
              <Text style={styles.emptyText}>
                Es liegen aktuell keine unverknüpften Krafttrainings aus Strava vor. Synchronisiere
                Strava im Training-Tab, falls eine neue Einheit fehlt.
              </Text>
            </View>
          ) : (
            <>
              {nearCandidates.length > 0 && (
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>ZEITLICH PASSENDE STRAVA-AKTIVITÄTEN</Text>
                  {nearCandidates.map((c) =>
                    renderActivityRow(
                      c.activity,
                      c.sameDay ? 'GLEICHER TAG' : `±${c.dayDifference} T.`
                    )
                  )}
                </View>
              )}

              {otherUnlinked.length > 0 && (
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>WEITERE UNVERKNÜPFTE KRAFTTRAININGS</Text>
                  {otherUnlinked.slice(0, 30).map((act) => renderActivityRow(act))}
                </View>
              )}
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  root: {
    flex: 1,
    backgroundColor: FitnessColors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: FitnessColors.border,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  closeBtn: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  closeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 14,
    gap: FitnessSpacing.md,
  },
  hintCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  hintText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.lg,
    padding: 14,
  },
  rowInfo: {
    flex: 1,
    gap: 4,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  tagPill: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  tagText: {
    fontSize: 9,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  rowMeta: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  linkPill: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  linkPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  linkingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  linkingText: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
  },
  emptyCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.xl,
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
    textAlign: 'center',
  },
  errorBox: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.recoveryRed,
  },
  pressed: {
    opacity: 0.78,
  },
}));
