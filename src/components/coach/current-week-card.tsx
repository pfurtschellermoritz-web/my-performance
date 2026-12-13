import { SymbolView } from 'expo-symbols';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
} from 'react-native';

import { ManualCompletionPanel } from '@/components/coach/manual-completion-panel';
import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  canMarkSessionManually,
  canUndoManualSession,
  countConcreteRunSessions,
  formatSessionDistanceDe,
  formatShortDateDe,
  formatWorkoutDurationDe,
  getIntensityLabel,
  getPhaseLabelDe,
  getSessionDisplayStatus,
  getWeekTypeLabelDe,
  getWorkoutCategoryDe,
  isDistanceEligibleWorkout,
  isMarathonRaceSession,
  sanitizeTrainingEffortHint,
  type CoachIntensity,
  type SessionDisplayBadgeKind,
  type TrainingPlanSessionRow,
  type TrainingPlanWeekRow,
  type WeeklyPlanWorkout,
} from '@/services/running-coach';
import { formatPaceMinPerKm } from '@/services/strava';
import { createThemedStyles } from '@/context/theme-context';

interface CurrentWeekCardProps {
  todayIso: string;
  currentWeek: TrainingPlanWeekRow | null;
  sessions: TrainingPlanSessionRow[];
  legacyWeeklyPlan: WeeklyPlanWorkout | null;
  profileRunsPerWeek?: number | null;
  busySessionId: string | null;
  onMarkManualCompleted: (params: {
    sessionId: string;
    actualDurationMin: number | null;
    actualDistanceKm: number | null;
    manualNote: string | null;
  }) => Promise<void>;
  onUndoManualCompletion: (sessionId: string) => Promise<void>;
}

function getCategoryPillColors(kind: 'run' | 'strength' | 'cross' | 'rest'): {
  color: string;
  bg: string;
} {
  switch (kind) {
    case 'run':
      return { color: FitnessColors.trainingBlue, bg: FitnessColors.trainingBlueSoft };
    case 'strength':
      return { color: FitnessColors.coachViolet, bg: FitnessColors.coachVioletSoft };
    case 'cross':
      return { color: FitnessColors.recoveryYellow, bg: FitnessColors.recoveryYellowSoft };
    case 'rest':
    default:
      return { color: FitnessColors.textMuted, bg: FitnessColors.surfaceSubtle };
  }
}

function formatKmDe(km: number): string {
  return `${km.toFixed(1).replace('.', ',')} km`;
}

function getIntensityColors(intensity: CoachIntensity): { color: string; bg: string } {
  if (intensity === 'high') {
    return { color: FitnessColors.heartCoral, bg: FitnessColors.heartCoralSoft };
  }
  if (intensity === 'moderate') {
    return { color: FitnessColors.trainingBlue, bg: FitnessColors.trainingBlueSoft };
  }
  if (intensity === 'low') {
    return { color: FitnessColors.recoveryGreen, bg: FitnessColors.recoveryGreenSoft };
  }
  return { color: FitnessColors.textSecondary, bg: FitnessColors.surfaceSubtle };
}

function getStatusBadgeColors(kind: SessionDisplayBadgeKind): { color: string; bg: string } {
  switch (kind) {
    case 'completed_strava':
    case 'completed_manual':
      return { color: FitnessColors.recoveryGreen, bg: FitnessColors.recoveryGreenSoft };
    case 'missed':
      return { color: FitnessColors.recoveryRed, bg: FitnessColors.recoveryRedSoft };
    case 'sync_pending':
      return { color: FitnessColors.recoveryYellow, bg: FitnessColors.recoveryYellowSoft };
    case 'open':
      return { color: FitnessColors.trainingBlue, bg: FitnessColors.trainingBlueSoft };
    case 'planned':
      return { color: FitnessColors.coachViolet, bg: FitnessColors.coachVioletSoft };
    case 'rest':
    default:
      return { color: FitnessColors.textSecondary, bg: FitnessColors.surfaceSubtle };
  }
}

export function CurrentWeekCard({
  todayIso,
  currentWeek,
  sessions,
  legacyWeeklyPlan,
  profileRunsPerWeek,
  busySessionId,
  onMarkManualCompleted,
  onUndoManualCompletion,
}: CurrentWeekCardProps) {
  const styles = useStyles();
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);

  // Adaptive Sessions aus training_plan_sessions anzeigen, sobald ein aktiver Plan existiert
  if (sessions.length > 0) {
    const computedSessionKm =
      Math.round(sessions.reduce((s, item) => s + Number(item.target_distance_km || 0), 0) * 10) /
      10;
    const totalKm = computedSessionKm > 0 ? computedSessionKm : Number(currentWeek?.target_weekly_km ?? 0);
    const totalRunDays = countConcreteRunSessions(sessions, currentWeek?.week_type);
    const hasReducedRunDays =
      typeof profileRunsPerWeek === 'number' &&
      profileRunsPerWeek > 0 &&
      totalRunDays < profileRunsPerWeek;

    const cardTitle = currentWeek
      ? `Aktuelle Woche (Woche ${currentWeek.week_number})`
      : 'Aktuelle Trainingswoche';

    return (
      <DashboardCard
        title={cardTitle}
        badgeText={`${formatKmDe(totalKm)} · ${totalRunDays} ${totalRunDays === 1 ? 'LAUF' : 'LÄUFE'}`}
        badgeColor={FitnessColors.trainingBlue}
        badgeBackground={FitnessColors.trainingBlueSoft}>
        {currentWeek && (
          <View style={styles.weekHeaderMeta}>
            <Text style={styles.weekPhaseTitle}>
              {getPhaseLabelDe(currentWeek.phase)} · {getWeekTypeLabelDe(currentWeek.week_type)} ·{' '}
              {formatShortDateDe(currentWeek.start_date)} – {formatShortDateDe(currentWeek.end_date)}
            </Text>
            <Text style={styles.weekFocus}>{currentWeek.focus_summary}</Text>
            {hasReducedRunDays && (
              <Text style={styles.reducedRunHint}>
                Hinweis: Diese Woche umfasst {totalRunDays} statt {profileRunsPerWeek} Läufe (
                {sessions.length < 7
                  ? `verkürzte Startwoche mit ${sessions.length} Tagen`
                  : getWeekTypeLabelDe(currentWeek.week_type)}
                ).
              </Text>
            )}
          </View>
        )}

        <View style={styles.daysList}>
          {sessions.map((session) => {
            const isToday = session.session_date === todayIso;
            const isPast = session.session_date < todayIso;
            const isRest = session.workout_type === 'rest';
            const allowDistance = isDistanceEligibleWorkout(session.workout_type);

            const statusBadge = getSessionDisplayStatus(session, todayIso);
            const statusStyle = getStatusBadgeColors(statusBadge.kind);
            const intensityStyle = getIntensityColors(session.intensity);

            const canMark = canMarkSessionManually(session, todayIso);
            const canUndo = canUndoManualSession(session);
            const isEditing = editingSessionId === session.id;
            const isBusy = busySessionId === session.id;

            const hasRealActuals =
              (allowDistance &&
                session.actual_distance_km !== null &&
                Number(session.actual_distance_km) > 0) ||
              (session.actual_duration_min !== null && Number(session.actual_duration_min) > 0) ||
              session.actual_avg_pace_sec_per_km !== null ||
              session.actual_avg_hr !== null;

            const actualParts: string[] = [];
            if (
              allowDistance &&
              session.actual_distance_km !== null &&
              Number(session.actual_distance_km) > 0
            ) {
              actualParts.push(formatKmDe(Number(session.actual_distance_km)));
            }
            if (session.actual_duration_min !== null && Number(session.actual_duration_min) > 0) {
              actualParts.push(`${Math.round(Number(session.actual_duration_min))} Min.`);
            }
            if (allowDistance && session.actual_avg_pace_sec_per_km) {
              const paceStr = formatPaceMinPerKm(session.actual_avg_pace_sec_per_km);
              if (paceStr) actualParts.push(`Ø ${paceStr}`);
            }
            if (session.actual_avg_hr !== null) {
              actualParts.push(`Ø ${Math.round(Number(session.actual_avg_hr))} bpm`);
            }

            return (
              <View
                key={session.id}
                style={[
                  styles.dayCard,
                  isToday && styles.dayCardToday,
                  isPast && styles.dayCardPast,
                  isRest && styles.dayCardRest,
                ]}>
                {/* Kopfzeile: Wochentag, Datum, Heute/Vergangen + Status-Badge */}
                <View style={styles.dayTopRow}>
                  <View style={styles.dayDateCol}>
                    <View style={styles.dayBadgeRow}>
                      <Text
                        style={[
                          styles.dayWeekday,
                          isToday && { color: FitnessColors.recoveryGreen },
                        ]}>
                        {session.weekday} {formatShortDateDe(session.session_date)}
                      </Text>
                      {isToday && (
                        <View style={styles.todayChip}>
                          <Text style={styles.todayChipText}>HEUTE</Text>
                        </View>
                      )}
                      {isPast && (
                        <View style={styles.pastChip}>
                          <Text style={styles.pastChipText}>VERGANGEN</Text>
                        </View>
                      )}
                    </View>
                    <Text style={[styles.dayTitle, isPast && styles.dayTitlePast]}>
                      {session.title}
                    </Text>
                  </View>

                  <View style={styles.rightBadges}>
                    <View style={[styles.statusBadge, { backgroundColor: statusStyle.bg }]}>
                      <Text style={[styles.statusBadgeText, { color: statusStyle.color }]}>
                        {statusBadge.subLabel
                          ? `${statusBadge.label} · ${statusBadge.subLabel}`
                          : statusBadge.label}
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Geplante Soll-Werte (klare Trennung Laufen / Krafttraining / Ruhetag) */}
                {(() => {
                  const category = getWorkoutCategoryDe(session.workout_type);
                  const categoryStyle = getCategoryPillColors(category.kind);
                  const isRace = isMarathonRaceSession(session);
                  return (
                    <View style={styles.dayStatsRow}>
                      <View style={[styles.categoryChip, { backgroundColor: categoryStyle.bg }]}>
                        <Text style={[styles.categoryChipText, { color: categoryStyle.color }]}>
                          {isRace ? 'Wettkampf' : category.label}
                        </Text>
                      </View>
                      {category.kind === 'run' && session.workout_type_label !== category.label && (
                        <Text style={styles.dayStatText}>{session.workout_type_label}</Text>
                      )}
                      {category.kind === 'run' && Number(session.target_distance_km) > 0 && (
                        <Text style={styles.dayStatAccent}>
                          {formatSessionDistanceDe(Number(session.target_distance_km), isRace)}
                        </Text>
                      )}
                      {!isRest && Number(session.target_duration_min) > 0 && (
                        <Text style={styles.dayStatText}>
                          {category.kind === 'run'
                            ? formatWorkoutDurationDe({
                                distanceKm: Number(session.target_distance_km),
                                durationMin: Number(session.target_duration_min),
                                paceRange: session.target_pace_range,
                                isMarathonRace: isRace,
                              })
                            : `${session.target_duration_min} Min.`}
                        </Text>
                      )}
                      {category.kind === 'run' &&
                        session.target_pace_range &&
                        session.target_pace_range !== 'Kein Tempo-Ziel' && (
                          <Text style={styles.dayStatMuted}>
                            {/\d{1,2}:[0-5]\d/.test(session.target_pace_range) ? 'Zielpace' : 'Intensität'}{' '}
                            {session.target_pace_range}
                          </Text>
                        )}
                      {!isRest && (
                        <View style={[styles.intensityChip, { backgroundColor: intensityStyle.bg }]}>
                          <Text style={[styles.intensityChipText, { color: intensityStyle.color }]}>
                            {getIntensityLabel(session.intensity)}
                          </Text>
                        </View>
                      )}
                    </View>
                  );
                })()}

                {(() => {
                  const displayEffortHint = sanitizeTrainingEffortHint(session.target_hr_hint);
                  return displayEffortHint ? (
                    <Text style={styles.dayStatMuted}>{displayEffortHint}</Text>
                  ) : null;
                })()}

                {session.notes ? <Text style={styles.dayNotes}>{session.notes}</Text> : null}

                {/* Tatsaechliche Ist-Werte (nur echte Werte, niemals erfunden!) */}
                {hasRealActuals && (
                  <View style={styles.actualBox}>
                    <Text style={styles.actualLabel}>
                      {session.status === 'rest'
                        ? 'ZUSÄTZLICHE AKTIVITÄT'
                        : session.completion_source === 'manual'
                          ? 'IST (MANUELL)'
                          : 'IST (STRAVA)'}
                    </Text>
                    <Text style={styles.actualValue}>{actualParts.join(' · ')}</Text>
                  </View>
                )}

                {session.manual_note ? (
                  <Text style={styles.manualNoteText}>Notiz: {session.manual_note}</Text>
                ) : null}

                {statusBadge.kind === 'sync_pending' && (
                  <Text style={styles.syncPendingHint}>
                    Kein aktueller Strava-Sync nach diesem Tag vorhanden – Einheit wird nicht als
                    verpasst gewertet.
                  </Text>
                )}

                {/* Manuelle Bestaetigung / Undo */}
                {(canMark || canUndo) && !isEditing && (
                  <View style={styles.sessionActionsRow}>
                    {canMark && (
                      <Pressable
                        onPress={() => setEditingSessionId(session.id)}
                        disabled={isBusy}
                        style={({ pressed }) => [
                          styles.manualActionBtn,
                          (pressed || isBusy) && styles.pressed,
                        ]}>
                        <SymbolView
                          name={{ ios: 'checkmark.circle', android: 'check_circle', web: 'check_circle' }}
                          size={13}
                          tintColor={FitnessColors.recoveryGreen}
                        />
                        <Text style={styles.manualActionText}>Als erledigt markieren</Text>
                      </Pressable>
                    )}

                    {canUndo && (
                      <Pressable
                        onPress={() => onUndoManualCompletion(session.id)}
                        disabled={isBusy}
                        style={({ pressed }) => [
                          styles.undoActionBtn,
                          (pressed || isBusy) && styles.pressed,
                        ]}>
                        {isBusy ? (
                          <ActivityIndicator size="small" color={FitnessColors.textSecondary} />
                        ) : (
                          <Text style={styles.undoActionText}>
                            Manuelle Bestätigung rückgängig
                          </Text>
                        )}
                      </Pressable>
                    )}
                  </View>
                )}

                {isEditing && (
                  <ManualCompletionPanel
                    session={session}
                    isSubmitting={isBusy}
                    onCancel={() => setEditingSessionId(null)}
                    onSubmit={async (params) => {
                      await onMarkManualCompleted(params);
                      setEditingSessionId(null);
                    }}
                  />
                )}
              </View>
            );
          })}
        </View>
      </DashboardCard>
    );
  }

  // Fallback fuer bestehende 7-Tage-Empfehlungen (Rueckwaertskompatibilitaet vor erster Phase-9-Generierung)
  if (!legacyWeeklyPlan) return null;

  return (
    <DashboardCard
      title="Individueller 7-Tage-Laufplan"
      badgeText={`${formatKmDe(legacyWeeklyPlan.plannedWeeklyKm)} · ${
        legacyWeeklyPlan.plannedRunDays
      } LAUFTAGE`}
      badgeColor={FitnessColors.trainingBlue}
      badgeBackground={FitnessColors.trainingBlueSoft}>
      <Text style={styles.weekPhaseTitle}>{legacyWeeklyPlan.title}</Text>
      <Text style={styles.weekFocus}>{legacyWeeklyPlan.summary}</Text>

      <View style={styles.daysList}>
        {legacyWeeklyPlan.days.map((day) => {
          const isToday = day.date === todayIso;
          const isPast = day.date < todayIso;
          const isRest = day.workoutType === 'rest';
          const isStrength = day.workoutType === 'strength';
          const intensityStyle = getIntensityColors(day.intensity);

          return (
            <View
              key={`${day.date}-${day.dayOffset}`}
              style={[
                styles.dayCard,
                isToday && styles.dayCardToday,
                isPast && styles.dayCardPast,
                isRest && styles.dayCardRest,
              ]}>
              <View style={styles.dayTopRow}>
                <View style={styles.dayDateCol}>
                  <View style={styles.dayBadgeRow}>
                    <Text
                      style={[
                        styles.dayWeekday,
                        isToday && { color: FitnessColors.recoveryGreen },
                      ]}>
                      {day.weekday} {formatShortDateDe(day.date)}
                    </Text>
                    {isToday && (
                      <View style={styles.todayChip}>
                        <Text style={styles.todayChipText}>HEUTE</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.dayTitle}>{day.title}</Text>
                </View>

                <View style={[styles.intensityChip, { backgroundColor: intensityStyle.bg }]}>
                  <Text style={[styles.intensityChipText, { color: intensityStyle.color }]}>
                    {getIntensityLabel(day.intensity)}
                  </Text>
                </View>
              </View>

              <View style={styles.dayStatsRow}>
                <Text style={styles.dayStatText}>{day.workoutTypeLabel}</Text>
                {!isRest && !isStrength && day.targetDistanceKm > 0 && (
                  <Text style={styles.dayStatAccent}>{formatKmDe(day.targetDistanceKm)}</Text>
                )}
                {!isRest && day.targetDurationMin > 0 && (
                  <Text style={styles.dayStatText}>{day.targetDurationMin} Min.</Text>
                )}
                {!isRest &&
                  !isStrength &&
                  day.targetPaceRange &&
                  day.targetPaceRange !== 'Kein Tempo-Ziel' && (
                    <Text style={styles.dayStatMuted}>{day.targetPaceRange}</Text>
                  )}
              </View>

              {day.notes ? <Text style={styles.dayNotes}>{day.notes}</Text> : null}
            </View>
          );
        })}
      </View>
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors, isDark) => ({
  weekHeaderMeta: {
    gap: 4,
  },
  weekPhaseTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  weekFocus: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
  },
  reducedRunHint: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.recoveryYellow,
    marginTop: 2,
  },
  categoryChip: {
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  categoryChipText: {
    fontSize: 10,
    fontWeight: '800',
  },
  daysList: {
    marginTop: FitnessSpacing.md,
    gap: 10,
  },
  dayCard: {
    backgroundColor: isDark ? FitnessColors.surfaceElevated : FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
    gap: 6,
  },
  dayCardToday: {
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  dayCardPast: {
    backgroundColor: isDark ? '#0E1218' : FitnessColors.surfaceElevated,
    borderColor: isDark ? '#1B222D' : FitnessColors.border,
  },
  dayCardRest: {
    opacity: 0.88,
  },
  dayTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  dayDateCol: {
    flex: 1,
    gap: 3,
  },
  dayBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  dayWeekday: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  todayChip: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  todayChipText: {
    fontSize: 9,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
    letterSpacing: 0.7,
  },
  pastChip: {
    backgroundColor: FitnessColors.surfaceSubtle,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  pastChipText: {
    fontSize: 9,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    letterSpacing: 0.5,
  },
  dayTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  dayTitlePast: {
    color: FitnessColors.textSecondary,
  },
  rightBadges: {
    alignItems: 'flex-end',
  },
  statusBadge: {
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
    maxWidth: 165,
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  dayStatsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  dayStatText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  dayStatAccent: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.trainingBlue,
    fontVariant: ['tabular-nums'],
  },
  dayStatMuted: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  intensityChip: {
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  intensityChipText: {
    fontSize: 10,
    fontWeight: '700',
  },
  dayNotes: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textMuted,
  },
  actualBox: {
    marginTop: 2,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 2,
  },
  actualLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: FitnessColors.recoveryGreen,
  },
  actualValue: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  manualNoteText: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontStyle: 'italic',
  },
  syncPendingHint: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.recoveryYellow,
  },
  sessionActionsRow: {
    marginTop: 4,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  manualActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  manualActionText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  undoActionBtn: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  undoActionText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  pressed: {
    opacity: 0.78,
  },
}));
