import { SymbolView } from 'expo-symbols';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  formatIsoDateDe,
  formatRaceWeekBreakdownDe,
  formatShortDateDe,
  formatTargetTimeSec,
  getPhaseLabelDe,
  getWeekTypeLabelDe,
  type CoachWeekType,
  type TrainingPlanRow,
  type TrainingPlanWeekRow,
} from '@/services/running-coach';
import { createThemedStyles } from '@/context/theme-context';

interface MarathonBlockOverviewProps {
  plan: TrainingPlanRow;
  weeks: TrainingPlanWeekRow[];
  currentWeek: TrainingPlanWeekRow | null;
}

function getWeekTypeStyle(weekType: CoachWeekType): { color: string; bg: string } {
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

export function MarathonBlockOverview({
  plan,
  weeks,
  currentWeek,
}: MarathonBlockOverviewProps) {
  const styles = useStyles();
  const [isListExpanded, setIsListExpanded] = useState(false);
  const [expandedWeekId, setExpandedWeekId] = useState<string | null>(currentWeek?.id ?? null);

  const currentWeekNum = currentWeek?.week_number ?? 1;
  const progressPct = Math.max(
    4,
    Math.min(100, Math.round((currentWeekNum / Math.max(1, plan.total_weeks)) * 100))
  );

  const recoveryCount = weeks.filter((w) => w.week_type === 'recovery').length;
  const taperCount = weeks.filter((w) => w.week_type === 'taper').length;
  const maxTrainingLongRunKm = weeks
    .filter((w) => w.week_type !== 'race')
    .reduce((max, w) => Math.max(max, Number(w.target_long_run_km || 0)), 0);

  return (
    <DashboardCard
      title="Marathonblock-Übersicht"
      badgeText={`WOCHE ${currentWeekNum} / ${plan.total_weeks}`}
      badgeColor={FitnessColors.trainingBlue}
      badgeBackground={FitnessColors.trainingBlueSoft}>
      <Text style={styles.planTitle}>{plan.title}</Text>
      <Text style={styles.planSummary}>{plan.summary}</Text>

      {/* Fortschrittsbalken */}
      <View style={styles.progressWrap}>
        <View style={styles.progressLabels}>
          <Text style={styles.progressLabel}>
            {currentWeek
              ? `${getPhaseLabelDe(currentWeek.phase)} · ${getWeekTypeLabelDe(currentWeek.week_type)}`
              : 'Laufender Plan'}
          </Text>
          <Text style={styles.progressPct}>{progressPct}%</Text>
        </View>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
        </View>
      </View>

      {/* Kernkennzahlen */}
      <View style={styles.metaGrid}>
        <View style={styles.metaTile}>
          <Text style={styles.tileLabel}>ZEITRAUM</Text>
          <Text style={styles.tileValueSmall}>
            {formatShortDateDe(plan.start_date)} – {formatIsoDateDe(plan.end_date) ?? plan.end_date}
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
          <Text style={styles.tileLabel}>PERIODISIERUNG</Text>
          <Text style={styles.tileValueSmall}>
            {recoveryCount} Entlastung · {taperCount} Tapering
          </Text>
        </View>

        {plan.goal_target_time_sec ? (
          <View style={styles.metaTile}>
            <Text style={styles.tileLabel}>ZIELZEIT</Text>
            <Text style={styles.tileValueSmall}>
              {formatTargetTimeSec(plan.goal_target_time_sec)}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Aufklappbare Wochenliste */}
      <Pressable
        onPress={() => setIsListExpanded((prev) => !prev)}
        style={({ pressed }) => [styles.toggleButton, pressed && styles.pressed]}>
        <Text style={styles.toggleButtonText}>
          {isListExpanded
            ? `Alle ${weeks.length} Trainingswochen ausblenden`
            : `Alle ${weeks.length} Trainingswochen anzeigen`}
        </Text>
        <SymbolView
          name={{
            ios: isListExpanded ? 'chevron.up' : 'chevron.down',
            android: isListExpanded ? 'expand_less' : 'expand_more',
            web: isListExpanded ? 'expand_less' : 'expand_more',
          }}
          size={13}
          tintColor={FitnessColors.trainingBlue}
        />
      </Pressable>

      {isListExpanded && (
        <View style={styles.weeksList}>
          {weeks.map((w) => {
            const isCurrent = currentWeek?.id === w.id;
            const isOpen = expandedWeekId === w.id;
            const typeStyle = getWeekTypeStyle(w.week_type);
            const raceBreakdown = formatRaceWeekBreakdownDe(w, plan.goal_type);
            const hasLongRun =
              w.target_long_run_km !== null && Number(w.target_long_run_km) > 0;

            return (
              <Pressable
                key={w.id}
                onPress={() => setExpandedWeekId((prev) => (prev === w.id ? null : w.id))}
                style={[styles.weekRow, isCurrent && styles.weekRowCurrent]}>
                <View style={styles.weekTopRow}>
                  <View style={styles.weekTitleCol}>
                    <View style={styles.weekLabelRow}>
                      <Text
                        style={[
                          styles.weekNumber,
                          isCurrent && { color: FitnessColors.recoveryGreen },
                        ]}>
                        Woche {w.week_number}
                      </Text>
                      <Text style={styles.weekDates}>
                        {formatShortDateDe(w.start_date)} – {formatShortDateDe(w.end_date)}
                      </Text>
                      {isCurrent && (
                        <View style={styles.currentChip}>
                          <Text style={styles.currentChipText}>AKTUELL</Text>
                        </View>
                      )}
                    </View>
                    <View style={styles.weekTagsRow}>
                      <View style={[styles.typeBadge, { backgroundColor: typeStyle.bg }]}>
                        <Text style={[styles.typeBadgeText, { color: typeStyle.color }]}>
                          {getWeekTypeLabelDe(w.week_type)}
                        </Text>
                      </View>
                      <Text style={styles.detailStateText}>
                        {getPhaseLabelDe(w.phase)}
                      </Text>
                      <Text style={styles.detailStateText}>
                        · {w.is_detailed_generated ? 'Detailliert' : 'Rahmen'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.weekKmCol}>
                    <Text style={styles.weekKmValue}>{raceBreakdown.headlineKm}</Text>
                    <Text style={styles.weekRunDays}>
                      {raceBreakdown.runDaysLabel ?? `${w.target_run_days} Läufe`}
                      {hasLongRun && w.week_type !== 'race'
                        ? ` · LR ${Number(w.target_long_run_km).toFixed(1).replace('.', ',')} km`
                        : ''}
                    </Text>
                    {raceBreakdown.subLabel ? (
                      <Text style={styles.weekRaceSub}>{raceBreakdown.subLabel}</Text>
                    ) : null}
                  </View>
                </View>

                {isOpen && (
                  <View style={styles.weekExpandedBody}>
                    <Text style={styles.weekPhaseLine}>
                      Phase: {getPhaseLabelDe(w.phase)}
                      {hasLongRun
                        ? w.week_type === 'race' && plan.goal_type === 'marathon'
                          ? ` · Training ${raceBreakdown.trainingKmDe ?? '–'} + Wettkampf 42,195 km (Gesamt ${raceBreakdown.totalKmDe})`
                          : ` · Langer Lauf: ca. ${Number(w.target_long_run_km)
                              .toFixed(1)
                              .replace('.', ',')} km`
                        : ''}
                    </Text>
                    <Text style={styles.weekFocusText}>{w.focus_summary}</Text>
                    {!w.is_detailed_generated && (
                      <Text style={styles.frameworkHint}>
                        Rahmenplanung: Die konkreten Tageseinheiten werden automatisch zum Start
                        dieser Woche auf Basis deiner realen Vorwochenleistung erstellt.
                      </Text>
                    )}
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      )}
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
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
  progressWrap: {
    marginTop: FitnessSpacing.md,
    gap: 6,
  },
  progressLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  progressLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  progressPct: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.trainingBlue,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 7,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: FitnessColors.trainingBlue,
    borderRadius: FitnessRadius.pill,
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
  toggleButton: {
    marginTop: FitnessSpacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderRadius: FitnessRadius.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  toggleButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  weeksList: {
    marginTop: FitnessSpacing.md,
    gap: 8,
  },
  weekRow: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 11,
    gap: 8,
  },
  weekRowCurrent: {
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  weekTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  weekTitleCol: {
    flex: 1,
    gap: 5,
  },
  weekLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  weekNumber: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  weekDates: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  currentChip: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  currentChipText: {
    fontSize: 9,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  weekTagsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  typeBadge: {
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  typeBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  detailStateText: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  weekKmCol: {
    alignItems: 'flex-end',
    gap: 2,
  },
  weekKmValue: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  weekRunDays: {
    fontSize: 10,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  weekRaceSub: {
    fontSize: 9,
    fontWeight: '700',
    color: FitnessColors.recoveryYellow,
    textAlign: 'right',
    maxWidth: 165,
  },
  weekExpandedBody: {
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: 4,
  },
  weekPhaseLine: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  weekFocusText: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  frameworkHint: {
    marginTop: 2,
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
    fontStyle: 'italic',
  },
  pressed: {
    opacity: 0.78,
  },
}));
