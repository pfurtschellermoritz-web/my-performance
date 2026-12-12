import { SymbolView } from 'expo-symbols';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
} from 'react-native';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  formatIsoDateDe,
  formatRaceWeekBreakdownDe,
  formatSessionDistanceDe,
  formatShortDateDe,
  formatTargetTimeSec,
  formatWorkoutDurationDe,
  getIntensityLabel,
  getPhaseLabelDe,
  getPreviewSessionsForWeek,
  getWeekTypeLabelDe,
  getWorkoutCategoryDe,
  isMarathonRaceSession,
  isProvisionalRacePaceDe,
  sanitizeTrainingEffortHint,
  type CoachIntensity,
  type CoachWeekType,
  type GenerateCoachResponse,
  type TrainingPlanSessionRow,
} from '@/services/running-coach';
import { createThemedStyles } from '@/context/theme-context';

function getPreviewWeekTypeStyle(weekType: CoachWeekType): { color: string; bg: string } {
  switch (weekType) {
    case 'recovery':
      return { color: FitnessColors.recoveryGreen, bg: FitnessColors.recoveryGreenSoft };
    case 'peak':
      return { color: FitnessColors.heartCoral, bg: FitnessColors.heartCoralSoft };
    case 'taper':
      return { color: FitnessColors.coachViolet, bg: FitnessColors.coachVioletSoft };
    case 'race':
      return { color: FitnessColors.recoveryYellow, bg: FitnessColors.recoveryYellowSoft };
    case 'build':
    default:
      return { color: FitnessColors.trainingBlue, bg: FitnessColors.trainingBlueSoft };
  }
}

function getPreviewIntensityStyle(intensity: CoachIntensity): { color: string; bg: string } {
  switch (intensity) {
    case 'high':
      return { color: FitnessColors.heartCoral, bg: FitnessColors.heartCoralSoft };
    case 'moderate':
      return { color: FitnessColors.recoveryYellow, bg: FitnessColors.recoveryYellowSoft };
    case 'low':
      return { color: FitnessColors.recoveryGreen, bg: FitnessColors.recoveryGreenSoft };
    case 'rest':
    default:
      return { color: FitnessColors.textMuted, bg: FitnessColors.surface };
  }
}

function PreviewDaySessionCard({
  session,
  highlightRace = false,
}: {
  session: TrainingPlanSessionRow;
  highlightRace?: boolean;
}) {
  const styles = useStyles();
  const cat = getWorkoutCategoryDe(session.workout_type);
  const isRaceSession = isMarathonRaceSession(session);
  const isRest = cat.kind === 'rest';
  const isStrength = cat.kind === 'strength';
  const intensityStyle = getPreviewIntensityStyle(session.intensity);
  const hasNumericPace = /\d{1,2}:[0-5]\d/.test(session.target_pace_range || '');
  const isProvisionalRacePace =
    isRaceSession && isProvisionalRacePaceDe(session.target_pace_range);
  const displayPaceText = isProvisionalRacePace
    ? (session.target_pace_range || '').replace(/\s*\(vorläufige A-Ziel-Orientierung\)\s*/i, '')
    : session.target_pace_range;

  if (isRest) {
    return (
      <View style={styles.dayCardRest}>
        <View style={styles.dayTopRow}>
          <Text style={styles.dayDateMuted}>
            {session.weekday} {formatShortDateDe(session.session_date)}
          </Text>
          <View style={styles.restPill}>
            <Text style={styles.restPillText}>Ruhetag</Text>
          </View>
        </View>
        <Text style={styles.dayRestText}>
          {session.notes || 'Vollständiger Ruhetag · Regeneration'}
        </Text>
      </View>
    );
  }

  if (isStrength) {
    return (
      <View style={styles.dayCard}>
        <View style={styles.dayTopRow}>
          <Text style={styles.dayDate}>
            {session.weekday} {formatShortDateDe(session.session_date)}
          </Text>
          <View style={styles.dayPillRow}>
            <View style={styles.strengthPill}>
              <Text style={styles.strengthPillText}>
                {session.workout_type_label || 'Krafttraining'}
              </Text>
            </View>
            <View style={[styles.intensityPill, { backgroundColor: intensityStyle.bg }]}>
              <Text style={[styles.intensityPillText, { color: intensityStyle.color }]}>
                {getIntensityLabel(session.intensity)}
              </Text>
            </View>
          </View>
        </View>
        <Text style={styles.sessionTitle}>{session.title}</Text>
        <Text style={styles.sessionStats}>
          {session.target_duration_min} Min. · Krafttraining
        </Text>
        {session.notes ? <Text style={styles.dayNoteText}>{session.notes}</Text> : null}
      </View>
    );
  }

  return (
    <View style={[styles.dayCard, (highlightRace || isRaceSession) && styles.dayCardRace]}>
      <View style={styles.dayTopRow}>
        <Text style={[styles.dayDate, (highlightRace || isRaceSession) && styles.dayDateRace]}>
          {session.weekday} {formatShortDateDe(session.session_date)}
        </Text>
        <View style={styles.dayPillRow}>
          <View style={[styles.runPill, (highlightRace || isRaceSession) && styles.racePill]}>
            <Text
              style={[
                styles.runPillText,
                (highlightRace || isRaceSession) && styles.racePillText,
              ]}>
              {isRaceSession ? 'Wettkampf' : session.workout_type_label || cat.label}
            </Text>
          </View>
          <View style={[styles.intensityPill, { backgroundColor: intensityStyle.bg }]}>
            <Text style={[styles.intensityPillText, { color: intensityStyle.color }]}>
              {getIntensityLabel(session.intensity)}
            </Text>
          </View>
        </View>
      </View>

      <Text style={styles.sessionTitle}>{session.title}</Text>

      <View style={styles.runMetricsRow}>
        <Text style={styles.runDistanceAccent}>
          {formatSessionDistanceDe(Number(session.target_distance_km), isRaceSession)}
        </Text>
        <Text style={styles.sessionStats}>
          {formatWorkoutDurationDe({
            distanceKm: Number(session.target_distance_km),
            durationMin: Number(session.target_duration_min),
            paceRange: session.target_pace_range,
            isMarathonRace: isRaceSession,
          })}
        </Text>
      </View>

      {session.target_pace_range && session.target_pace_range !== 'Kein Tempo-Ziel' ? (
        <Text style={styles.dayPaceText}>
          {isProvisionalRacePace
            ? 'Vorläufige Orientierung (A-Ziel): '
            : hasNumericPace
              ? 'Pace-Bereich: '
              : 'Intensität: '}
          {displayPaceText}
        </Text>
      ) : null}

      {(() => {
        const displayEffortHint = sanitizeTrainingEffortHint(session.target_hr_hint);
        return displayEffortHint ? (
          <Text style={styles.dayEffortText}>{displayEffortHint}</Text>
        ) : null;
      })()}

      {session.notes ? <Text style={styles.dayNoteText}>{session.notes}</Text> : null}
    </View>
  );
}

interface PlanPreviewCardProps {
  preview: GenerateCoachResponse;
  isActivating: boolean;
  onActivate: () => Promise<void>;
  onDiscard: () => void;
}

export function PlanPreviewCard({
  preview,
  isActivating,
  onActivate,
  onDiscard,
}: PlanPreviewCardProps) {
  const styles = useStyles();
  const [showWeeks, setShowWeeks] = useState(true);
  const [expandedWeekIds, setExpandedWeekIds] = useState<Record<string, boolean>>({});

  const plan = preview.trainingPlan;
  const weeks = preview.weeks ?? [];
  const validation = preview.qualityValidation;
  const transition = preview.transitionPeriod;
  const goalAssessment = preview.goalAssessment ?? null;

  if (!plan) return null;

  const toggleWeekExpanded = (weekId: string) => {
    setExpandedWeekIds((prev) => ({
      ...prev,
      [weekId]: !prev[weekId],
    }));
  };

  const expandedCount = weeks.filter((w) => Boolean(expandedWeekIds[w.id])).length;
  const allExpanded = weeks.length > 0 && expandedCount === weeks.length;

  const toggleAllWeeksExpanded = () => {
    if (allExpanded) {
      setExpandedWeekIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const w of weeks) {
      next[w.id] = true;
    }
    setExpandedWeekIds(next);
  };

  const maxTrainingLongRunKm = weeks
    .filter((w) => w.week_type !== 'race')
    .reduce((max, w) => Math.max(max, Number(w.target_long_run_km || 0)), 0);
  const recoveryCount = weeks.filter((w) => w.week_type === 'recovery').length;
  const taperCount = weeks.filter((w) => w.week_type === 'taper').length;
  const checkEntries = validation ? Object.values(validation.checks) : [];
  const passedChecks = checkEntries.filter(Boolean).length;
  const totalChecks = checkEntries.length;

  return (
    <DashboardCard
      title="Plan-Vorschau (Entwurf)"
      badgeText="NICHT AKTIV"
      badgeColor={FitnessColors.recoveryYellow}
      badgeBackground={FitnessColors.recoveryYellowSoft}
      style={styles.previewBorder}>
      {/* Schutzhinweis */}
      <View style={styles.protectionBanner}>
        <Text style={styles.protectionText}>
          Dein bestehender aktiver Trainingsplan bleibt vollständig unverändert, bis du diesen
          Entwurf ausdrücklich aktivierst.
        </Text>
      </View>

      <Text style={styles.planTitle}>{plan.title}</Text>
      <Text style={styles.planSummary}>{plan.summary}</Text>

      {/* Qualitätsprüfungs-Status */}
      {validation && (
        <View
          style={[
            styles.validationPill,
            validation.isValid ? styles.validationOk : styles.validationFail,
          ]}>
          <Text
            style={[
              styles.validationText,
              {
                color: validation.isValid
                  ? FitnessColors.recoveryGreen
                  : FitnessColors.recoveryRed,
              },
            ]}>
            {validation.isValid
              ? `Qualitätsprüfung bestanden (${passedChecks}/${totalChecks} Kriterien)`
              : 'Qualitätsprüfung nicht bestanden'}
          </Text>
        </View>
      )}

      {/* Übergangszeit (z. B. 27.11.–29.11.2026 vor Trainingsstart Mo 30.11.2026) */}
      {transition && (
        <View style={styles.transitionBox}>
          <Text style={styles.transitionLabel}>ÜBERGANGS- / VORBEREITUNGSZEIT</Text>
          <Text style={styles.transitionText}>{transition.summaryDe}</Text>
        </View>
      )}

      {/* Kernkennzahlen */}
      <View style={styles.metaGrid}>
        <View style={styles.metaTile}>
          <Text style={styles.tileLabel}>TRAININGSBEGINN</Text>
          <Text style={styles.tileValueSmall}>
            {formatIsoDateDe(plan.start_date) ?? plan.start_date}
          </Text>
        </View>

        <View style={styles.metaTile}>
          <Text style={styles.tileLabel}>WETTKAMPFTAG</Text>
          <Text style={[styles.tileValueSmall, { color: FitnessColors.recoveryYellow }]}>
            {formatIsoDateDe(plan.goal_target_date ?? plan.end_date) ?? plan.end_date}
          </Text>
        </View>

        <View style={styles.metaTile}>
          <Text style={styles.tileLabel}>DAUER / DISTANZ</Text>
          <Text style={styles.tileValueSmall}>
            {plan.total_weeks} Wochen{plan.goal_type === 'marathon' ? ' · 42,195 km' : ''}
          </Text>
        </View>

        <View style={styles.metaTile}>
          <Text style={styles.tileLabel}>SPITZEN-WOCHE</Text>
          <Text style={styles.tileValue}>
            {plan.peak_weekly_km !== null
              ? `${Number(plan.peak_weekly_km).toFixed(1).replace('.', ',')} km`
              : '–'}
          </Text>
        </View>

        <View style={styles.metaTile}>
          <Text style={styles.tileLabel}>MAX. LANGER LAUF</Text>
          <Text style={styles.tileValue}>
            {maxTrainingLongRunKm > 0
              ? `${maxTrainingLongRunKm.toFixed(1).replace('.', ',')} km`
              : '–'}
          </Text>
        </View>

        <View style={styles.metaTile}>
          <Text style={styles.tileLabel}>ZIELZEIT</Text>
          <Text style={styles.tileValueSmall}>
            {plan.goal_target_time_sec
              ? formatTargetTimeSec(plan.goal_target_time_sec)
              : 'Nicht festgelegt'}
          </Text>
        </View>
      </View>

      <Text style={styles.periodizationLine}>
        Periodisierung: {recoveryCount} Regenerationswochen · {taperCount} Tapering-Wochen · 1
        Wettkampfwoche
      </Text>

      {/* A-/B-/C-Ziel-Einordnung (nur echte Leistungsbasis, keine pauschalen Zeitversprechen) */}
      {goalAssessment && (
        <View style={styles.goalAssessmentBox}>
          <Text style={styles.goalAssessmentHeader}>A- / B- / C-ZIEL-EINORDNUNG</Text>
          {goalAssessment.aGoal && (
            <View style={styles.goalTierRow}>
              <Text style={styles.goalTierTitle}>
                A-Ziel: {goalAssessment.aGoal.targetTimeFormatted} ({goalAssessment.aGoal.targetPaceFormatted}) ·{' '}
                {goalAssessment.aGoal.status === 'on_track'
                  ? 'Im Plan'
                  : goalAssessment.aGoal.status === 'ambitious_watch'
                    ? 'Ambitioniert (unter Beobachtung)'
                    : 'Aktuell nicht realistisch'}
              </Text>
              <Text style={styles.goalTierText}>{goalAssessment.aGoal.reasoningDe}</Text>
            </View>
          )}
          <View style={styles.goalTierRow}>
            <Text style={styles.goalTierTitle}>
              B-Ziel: {goalAssessment.bGoal.estimatedTimeRangeDe ?? goalAssessment.bGoal.labelDe}
              {goalAssessment.bGoal.estimatedPaceRangeDe
                ? ` (${goalAssessment.bGoal.estimatedPaceRangeDe})`
                : ''}
            </Text>
            <Text style={styles.goalTierText}>{goalAssessment.bGoal.basisDe}</Text>
          </View>
          <View style={styles.goalTierRow}>
            <Text style={styles.goalTierTitle}>C-Ziel: {goalAssessment.cGoal.labelDe}</Text>
          </View>
          <Text style={styles.goalReviewNote}>{goalAssessment.trainingGuidanceDe}</Text>
        </View>
      )}

      {/* Aufklappbare Wochenübersicht */}
      <Pressable
        onPress={() => setShowWeeks((prev) => !prev)}
        style={({ pressed }) => [styles.toggleBtn, pressed && styles.pressed]}>
        <Text style={styles.toggleBtnText}>
          {showWeeks
            ? `Alle ${weeks.length} Trainingswochen ausblenden`
            : `Alle ${weeks.length} Trainingswochen anzeigen`}
        </Text>
        <SymbolView
          name={{
            ios: showWeeks ? 'chevron.up' : 'chevron.down',
            android: showWeeks ? 'expand_less' : 'expand_more',
            web: showWeeks ? 'expand_less' : 'expand_more',
          }}
          size={13}
          tintColor={FitnessColors.trainingBlue}
        />
      </Pressable>

      {showWeeks && (
        <View style={styles.weeksList}>
          <View style={styles.weeksControlsRow}>
            <Text style={styles.weeksHintText}>
              Tippe auf eine Woche für alle Tageseinheiten
            </Text>
            <Pressable
              onPress={toggleAllWeeksExpanded}
              hitSlop={8}
              style={({ pressed }) => [styles.expandAllBtn, pressed && styles.pressed]}>
              <Text style={styles.expandAllBtnText}>
                {allExpanded ? 'Alle schließen' : 'Alle öffnen'}
              </Text>
            </Pressable>
          </View>

          {weeks.map((w) => {
            const raceInfo = formatRaceWeekBreakdownDe(w, plan.goal_type);
            const isRace = w.week_type === 'race';
            const isSpecialWeek =
              w.week_type === 'recovery' ||
              w.week_type === 'peak' ||
              w.week_type === 'taper' ||
              w.week_type === 'race';
            const isExpanded = Boolean(expandedWeekIds[w.id]);
            const showExplanation = isSpecialWeek || isExpanded;
            const badgeStyle = getPreviewWeekTypeStyle(w.week_type);
            const { sessions: weekSessions, source: sessionSource } = getPreviewSessionsForWeek(
              preview,
              w
            );
            const raceDaySessions = isRace
              ? weekSessions.filter((s) => isMarathonRaceSession(s))
              : [];
            const preRaceSessions = isRace
              ? weekSessions.filter((s) => !isMarathonRaceSession(s))
              : weekSessions;

            return (
              <View
                key={w.id}
                style={[
                  styles.weekRow,
                  isRace && styles.weekRowRace,
                  isExpanded && styles.weekRowExpanded,
                ]}>
                <Pressable
                  onPress={() => toggleWeekExpanded(w.id)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isExpanded }}
                  style={({ pressed }) => [styles.weekHeaderPressable, pressed && styles.pressed]}>
                  <View style={styles.weekTopRow}>
                    <View style={styles.weekLeft}>
                      <Text style={styles.weekNum}>
                        Woche {w.week_number} · {formatShortDateDe(w.start_date)}–
                        {formatShortDateDe(w.end_date)}
                      </Text>
                      <View style={styles.weekBadgeRow}>
                        <View style={[styles.weekTypeBadge, { backgroundColor: badgeStyle.bg }]}>
                          <Text style={[styles.weekTypeBadgeText, { color: badgeStyle.color }]}>
                            {getWeekTypeLabelDe(w.week_type)}
                          </Text>
                        </View>
                        <Text style={styles.weekMeta}>{getPhaseLabelDe(w.phase)}</Text>
                        <Text style={styles.weekSourceTag}>
                          {sessionSource === 'concrete_week1'
                            ? '· Konkret'
                            : sessionSource === 'calculated_preview'
                              ? '· Richtplan'
                              : '· Rahmenwoche'}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.weekRightWrap}>
                      <View style={styles.weekRight}>
                        <Text style={styles.weekKm}>{raceInfo.headlineKm}</Text>
                        <Text style={styles.weekSub}>
                          {raceInfo.runDaysLabel ?? `${w.target_run_days} Läufe`}
                          {!isRace && w.target_long_run_km
                            ? ` · LR ${Number(w.target_long_run_km).toFixed(1).replace('.', ',')} km`
                            : ''}
                        </Text>
                        {raceInfo.subLabel ? (
                          <Text style={styles.raceSubText}>{raceInfo.subLabel}</Text>
                        ) : null}
                      </View>
                      <SymbolView
                        name={{
                          ios: isExpanded ? 'chevron.up' : 'chevron.down',
                          android: isExpanded ? 'expand_less' : 'expand_more',
                          web: isExpanded ? 'expand_less' : 'expand_more',
                        }}
                        size={13}
                        tintColor={isExpanded ? FitnessColors.trainingBlue : FitnessColors.textMuted}
                      />
                    </View>
                  </View>
                </Pressable>

                {isRace && raceInfo.isRaceWeekWithDistance && (
                  <View style={styles.raceBreakdownBox}>
                    <Text style={styles.raceBreakdownLine}>
                      • Trainingsumfang: {raceInfo.trainingKmDe ?? '–'} (Vorbereitungs-/Shakeout-Läufe)
                    </Text>
                    <Text style={styles.raceBreakdownLine}>
                      • Eigenständiger Wettkampf: {raceInfo.raceKmDe ?? '42,195 km'}
                    </Text>
                    <Text style={styles.raceBreakdownLine}>
                      • Gesamtumfang Woche {w.week_number}: {raceInfo.totalKmDe}
                    </Text>
                  </View>
                )}

                {showExplanation && w.focus_summary ? (
                  <Text style={styles.weekFocusSummary}>{w.focus_summary}</Text>
                ) : null}

                {isExpanded && (
                  <View style={styles.expandedWeekContent}>
                    {sessionSource === 'calculated_preview' && (
                      <Text style={styles.adaptivePreviewNote}>
                        Adaptiver Vorschau-Richtplan (aus den Coach-Regeln berechnet) – wird zu
                        Wochenbeginn automatisch an deine echten Strava- & Amazfit-Daten angepasst.
                      </Text>
                    )}

                    {weekSessions.length > 0 ? (
                      isRace && raceDaySessions.length > 0 ? (
                        <View style={styles.daysStack}>
                          <Text style={styles.raceSectionHeader}>
                            VORBEREITUNGS- & RUHETAGE ({raceInfo.trainingKmDe ?? '–'})
                          </Text>
                          {preRaceSessions.map((s) => (
                            <PreviewDaySessionCard key={s.id} session={s} />
                          ))}
                          <Text style={styles.raceSectionHeaderHighlight}>
                            WETTKAMPFTAG · MARATHON ({raceInfo.raceKmDe ?? '42,195 km'})
                          </Text>
                          {raceDaySessions.map((s) => (
                            <PreviewDaySessionCard key={s.id} session={s} highlightRace />
                          ))}
                        </View>
                      ) : (
                        <View style={styles.daysStack}>
                          {weekSessions.map((s) => (
                            <PreviewDaySessionCard key={s.id} session={s} />
                          ))}
                        </View>
                      )
                    ) : (
                      <View style={styles.noSessionsBox}>
                        <Text style={styles.noSessionsText}>
                          Für Woche {w.week_number} liegen im aktuellen Vorschau-Ergebnis noch
                          keine berechneten Tageseinheiten vor. Sie bleibt eine adaptive
                          Rahmenwoche und wird zu Wochenbeginn anhand deiner aktuellen Strava- &
                          Amazfit-Daten generiert.
                        </Text>
                      </View>
                    )}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      {/* Warnhinweise, falls vorhanden */}
      {preview.periodizationWarnings && preview.periodizationWarnings.length > 0 && (
        <View style={styles.warningsBox}>
          {preview.periodizationWarnings.map((w, idx) => (
            <Text key={idx} style={styles.warningText}>
              • {w}
            </Text>
          ))}
        </View>
      )}

      {/* Aktionen: Verwerfen oder ausdrücklich aktivieren */}
      <View style={styles.actionsRow}>
        <Pressable
          onPress={onDiscard}
          disabled={isActivating}
          style={({ pressed }) => [
            styles.discardBtn,
            (pressed || isActivating) && styles.pressed,
          ]}>
          <Text style={styles.discardBtnText}>Vorschau verwerfen</Text>
        </Pressable>

        <Pressable
          onPress={onActivate}
          disabled={isActivating || (validation ? !validation.isValid : false)}
          style={({ pressed }) => [
            styles.activateBtn,
            (pressed || isActivating || (validation && !validation.isValid)) && styles.pressed,
          ]}>
          {isActivating ? (
            <ActivityIndicator size="small" color={FitnessColors.background} />
          ) : (
            <Text style={styles.activateBtnText}>Plan jetzt aktivieren</Text>
          )}
        </Pressable>
      </View>
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors, isDark) => ({
  previewBorder: {
    borderColor: 'rgba(245, 197, 66, 0.45)',
  },
  protectionBanner: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(245, 197, 66, 0.35)',
    paddingHorizontal: 11,
    paddingVertical: 8,
    marginBottom: 8,
  },
  protectionText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
    color: FitnessColors.recoveryYellow,
  },
  planTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    marginBottom: 4,
  },
  planSummary: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
  },
  validationPill: {
    alignSelf: 'flex-start',
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginTop: 10,
  },
  validationOk: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
  },
  validationFail: {
    backgroundColor: FitnessColors.recoveryRedSoft,
  },
  validationText: {
    fontSize: 11,
    fontWeight: '800',
  },
  transitionBox: {
    marginTop: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 11,
    paddingVertical: 8,
    gap: 2,
  },
  transitionLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.trainingBlue,
  },
  transitionText: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  metaGrid: {
    marginTop: FitnessSpacing.md,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metaTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 2,
  },
  tileLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  tileValue: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  tileValueSmall: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  periodizationLine: {
    marginTop: 10,
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  goalAssessmentBox: {
    marginTop: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 6,
  },
  goalAssessmentHeader: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.coachViolet,
  },
  goalTierRow: {
    gap: 2,
  },
  goalTierTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  goalTierText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  goalReviewNote: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
    marginTop: 2,
  },
  toggleBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderRadius: FitnessRadius.md,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  toggleBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  weeksList: {
    marginTop: 8,
    gap: 6,
  },
  weeksControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
    marginBottom: 2,
  },
  weeksHintText: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    flex: 1,
  },
  expandAllBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
  },
  expandAllBtnText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  weekRow: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 6,
  },
  weekRowExpanded: {
    borderColor: 'rgba(82, 169, 255, 0.45)',
  },
  weekHeaderPressable: {
    minHeight: 38,
    justifyContent: 'center',
  },
  weekTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  weekRowRace: {
    borderColor: 'rgba(245, 197, 66, 0.55)',
    backgroundColor: 'rgba(245, 197, 66, 0.08)',
  },
  weekLeft: {
    flex: 1,
    gap: 3,
  },
  weekBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  weekSourceTag: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  weekRightWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  expandedWeekContent: {
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: 8,
  },
  adaptivePreviewNote: {
    fontSize: 10,
    lineHeight: 15,
    color: FitnessColors.textMuted,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  daysStack: {
    gap: 6,
  },
  raceSectionHeader: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
    marginTop: 2,
  },
  raceSectionHeaderHighlight: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: FitnessColors.recoveryYellow,
    marginTop: 6,
  },
  dayCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 3,
  },
  dayCardRace: {
    borderColor: 'rgba(245, 197, 66, 0.6)',
    backgroundColor: 'rgba(245, 197, 66, 0.1)',
  },
  dayCardRest: {
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 2,
  },
  dayTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  dayDate: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
    fontVariant: ['tabular-nums'],
  },
  dayDateRace: {
    color: FitnessColors.recoveryYellow,
  },
  dayDateMuted: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  dayPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  runPill: {
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  runPillText: {
    fontSize: 9,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  racePill: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
  },
  racePillText: {
    color: FitnessColors.recoveryYellow,
  },
  strengthPill: {
    backgroundColor: FitnessColors.coachVioletSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  strengthPillText: {
    fontSize: 9,
    fontWeight: '700',
    color: FitnessColors.coachViolet,
  },
  restPill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  restPillText: {
    fontSize: 9,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  intensityPill: {
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  intensityPillText: {
    fontSize: 9,
    fontWeight: '700',
  },
  runMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 1,
  },
  runDistanceAccent: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  dayPaceText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  dayEffortText: {
    fontSize: 10,
    lineHeight: 15,
    color: FitnessColors.recoveryGreen,
  },
  dayNoteText: {
    fontSize: 10,
    lineHeight: 15,
    color: FitnessColors.textMuted,
  },
  dayRestText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
  },
  noSessionsBox: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 9,
    paddingVertical: 8,
  },
  noSessionsText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
  },
  weekTypeBadge: {
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  weekTypeBadgeText: {
    fontSize: 9,
    fontWeight: '700',
  },
  weekFocusSummary: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
    paddingTop: 5,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
  },
  raceBreakdownBox: {
    backgroundColor: 'rgba(245, 197, 66, 0.1)',
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 2,
  },
  raceBreakdownLine: {
    fontSize: 10,
    lineHeight: 15,
    fontWeight: '600',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  weekNum: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  weekMeta: {
    fontSize: 10,
    color: FitnessColors.textMuted,
  },
  weekRight: {
    alignItems: 'flex-end',
    gap: 1,
  },
  weekKm: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  weekSub: {
    fontSize: 10,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  raceSubText: {
    fontSize: 9,
    fontWeight: '700',
    color: FitnessColors.recoveryYellow,
    textAlign: 'right',
    maxWidth: 165,
  },
  sessionRow: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  sessionDate: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  sessionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  sessionStats: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  warningsBox: {
    marginTop: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 4,
  },
  warningText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.recoveryYellow,
  },
  actionsRow: {
    marginTop: FitnessSpacing.md,
    flexDirection: 'row',
    gap: 10,
  },
  discardBtn: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  discardBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  activateBtn: {
    flex: 1.3,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activateBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  pressed: {
    opacity: 0.78,
  },
}));
