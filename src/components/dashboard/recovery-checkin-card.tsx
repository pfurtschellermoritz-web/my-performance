import { SymbolView } from 'expo-symbols';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  buildRecentCheckInHistory,
  FEELING_LEVEL_LABELS,
  SORENESS_LEVEL_LABELS,
  type RecoveryCheckInRow,
} from '@/services/recovery-checkins';
import type {
  RecoveryEvaluationResult,
  SafeTrainingIntensity,
} from '@/services/recovery-engine';
import { getTodayIsoVienna } from '@/services/strava';

import { DashboardCard } from './dashboard-card';
import { createThemedStyles } from '@/context/theme-context';

interface RecoveryCheckInCardProps {
  todayEntry: RecoveryCheckInRow | null;
  historyRows: RecoveryCheckInRow[];
  evaluation: RecoveryEvaluationResult | null;
  isLoading: boolean;
  errorMessage: string | null;
  isDemoMode: boolean;
  onRetry: () => void;
  onOpenCheckIn: (metricDate: string) => void;
}

function formatShortGermanDate(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}.${parts[1]}.`;
}

function getIntensityLabelDe(intensity: SafeTrainingIntensity): string {
  switch (intensity) {
    case 'rest':
      return 'Ruhetag (REST)';
    case 'low':
      return 'Niedrig (LOW)';
    case 'moderate':
      return 'Moderat';
    case 'high':
      return 'Intensiv möglich';
    case 'unknown':
      return 'Noch keine Einschätzung';
  }
}

export function RecoveryCheckInCard({
  todayEntry,
  historyRows,
  evaluation,
  isLoading,
  errorMessage,
  isDemoMode,
  onRetry,
  onOpenCheckIn,
}: RecoveryCheckInCardProps) {
  const styles = useStyles();
  const [showHistory, setShowHistory] = useState(false);
  const todayIso = getTodayIsoVienna();

  const recent7Days = useMemo(
    () => buildRecentCheckInHistory(historyRows, todayIso, 7),
    [historyRows, todayIso]
  );

  const overrideActive = Boolean(evaluation?.safetyOverride.active);
  const isRestOverride =
    overrideActive && evaluation?.safetyOverride.maxRecommendedIntensity === 'rest';

  const badge = (() => {
    if (isLoading) {
      return {
        text: 'LÄDT…',
        color: FitnessColors.textSecondary,
        bg: FitnessColors.surfaceElevated,
      };
    }
    if (errorMessage) {
      return {
        text: 'FEHLER',
        color: FitnessColors.recoveryRed,
        bg: FitnessColors.recoveryRedSoft,
      };
    }
    if (todayEntry) {
      if (todayEntry.feels_sick || todayEntry.has_pain) {
        return {
          text: 'SCHUTZ-HINWEIS',
          color: FitnessColors.recoveryRed,
          bg: FitnessColors.recoveryRedSoft,
        };
      }
      return {
        text: 'ERFASST',
        color: FitnessColors.recoveryGreen,
        bg: FitnessColors.recoveryGreenSoft,
      };
    }
    return {
      text: 'OFFEN',
      color: FitnessColors.recoveryYellow,
      bg: FitnessColors.recoveryYellowSoft,
    };
  })();

  return (
    <DashboardCard
      title="Täglicher Check-in"
      accentColor={badge.color}
      badgeText={badge.text}
      badgeColor={badge.color}
      badgeBackground={badge.bg}>
      {/* Zustand 3: Laden */}
      {isLoading ? (
        <View style={styles.stateBox}>
          <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
          <Text style={styles.stateText}>Check-in wird geladen…</Text>
        </View>
      ) : errorMessage ? (
        /* Zustand 4: Fehler */
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>Check-in konnte nicht geladen werden</Text>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Pressable
            onPress={onRetry}
            style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}>
            <Text style={styles.retryBtnText}>Erneut laden</Text>
          </Pressable>
        </View>
      ) : !todayEntry ? (
        /* Zustand 1: Noch kein Check-in für heute */
        <View style={styles.promptBox}>
          <View style={styles.promptTextWrap}>
            <Text style={styles.promptTitle}>Wie fühlst du dich heute?</Text>
            <Text style={styles.promptSub}>
              Erfasse kurz Befinden, Muskelkater, Schmerzen oder Krankheitsgefühl für sichere
              Trainingsempfehlungen.
            </Text>
          </View>
          <Pressable
            onPress={() => onOpenCheckIn(todayIso)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}>
            <Text style={styles.primaryBtnText}>Check-in starten</Text>
          </Pressable>
        </View>
      ) : (
        /* Zustand 2: Check-in bereits ausgefüllt */
        <View style={styles.summaryWrap}>
          <View style={styles.summaryTopRow}>
            <View style={styles.summaryMain}>
              <Text style={styles.microLabel}>BEFINDEN HEUTE</Text>
              <Text style={styles.summaryValue}>
                {FEELING_LEVEL_LABELS[todayEntry.feeling_level]} ({todayEntry.feeling_level}/5)
              </Text>
            </View>
            <Pressable
              onPress={() => onOpenCheckIn(todayIso)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.editBtn, pressed && styles.pressed]}>
              <Text style={styles.editBtnText}>Bearbeiten</Text>
            </Pressable>
          </View>

          <View style={styles.metaGrid}>
            <View style={styles.metaCol}>
              <Text style={styles.microLabel}>MUSKELKATER</Text>
              <Text style={styles.metaValue}>
                {SORENESS_LEVEL_LABELS[todayEntry.soreness_level]}
              </Text>
            </View>
            <View style={styles.metaSep} />
            <View style={styles.metaCol}>
              <Text style={styles.microLabel}>SCHMERZEN</Text>
              <Text
                style={[
                  styles.metaValue,
                  todayEntry.has_pain && { color: FitnessColors.recoveryRed },
                ]}
                numberOfLines={1}>
                {todayEntry.has_pain
                  ? todayEntry.pain_area || 'Ja'
                  : 'Keine'}
              </Text>
            </View>
            <View style={styles.metaSep} />
            <View style={styles.metaCol}>
              <Text style={styles.microLabel}>KRANKHEIT</Text>
              <Text
                style={[
                  styles.metaValue,
                  todayEntry.feels_sick && { color: FitnessColors.recoveryRed },
                ]}>
                {todayEntry.feels_sick ? 'Ja' : 'Nein'}
              </Text>
            </View>
          </View>

          {todayEntry.notes ? (
            <Text style={styles.noteText} numberOfLines={2}>
              Notiz: {todayEntry.notes}
            </Text>
          ) : null}
        </View>
      )}

      {/* Aktuelle Recovery-Engine-Auswirkung (Intensität & Sicherheitshinweis) */}
      {evaluation && !isLoading && !errorMessage && (
        <View
          style={[
            styles.engineBox,
            overrideActive && (isRestOverride ? styles.engineBoxRed : styles.engineBoxYellow),
          ]}>
          <View style={styles.engineTopRow}>
            <Text style={styles.microLabel}>BELASTUNGSEMPFEHLUNG</Text>
            <Text
              style={[
                styles.intensityText,
                evaluation.recommendedIntensity === 'rest' && {
                  color: FitnessColors.recoveryRed,
                },
                evaluation.recommendedIntensity === 'low' && {
                  color: FitnessColors.recoveryYellow,
                },
                evaluation.recommendedIntensity === 'high' && {
                  color: FitnessColors.recoveryGreen,
                },
              ]}>
              {getIntensityLabelDe(evaluation.recommendedIntensity)}
            </Text>
          </View>

          {overrideActive && evaluation.safetyOverride.warningMessage ? (
            <Text style={styles.overrideWarning}>{evaluation.safetyOverride.warningMessage}</Text>
          ) : (
            <Text style={styles.engineSub}>{evaluation.summary}</Text>
          )}
        </View>
      )}

      {/* Kompakte 7-Tage-Check-in-Historie (aufklappbar, fehlende Tage = "Keine Angabe") */}
      {!isDemoMode && !isLoading && !errorMessage && (
        <View style={styles.historyWrap}>
          <Pressable
            onPress={() => setShowHistory((prev) => !prev)}
            style={({ pressed }) => [styles.historyToggle, pressed && styles.pressed]}>
            <Text style={styles.historyToggleText}>Letzte 7 Tage (Check-ins)</Text>
            <SymbolView
              name={{
                ios: showHistory ? 'chevron.up' : 'chevron.down',
                android: showHistory ? 'expand_less' : 'expand_more',
                web: showHistory ? 'expand_less' : 'expand_more',
              }}
              size={12}
              tintColor={FitnessColors.textSecondary}
            />
          </Pressable>

          {showHistory && (
            <View style={styles.historyList}>
              {recent7Days.map((day) => (
                <Pressable
                  key={day.metricDate}
                  onPress={() => onOpenCheckIn(day.metricDate)}
                  style={({ pressed }) => [styles.historyRow, pressed && styles.pressed]}>
                  <Text style={[styles.historyDate, day.isToday && styles.historyDateToday]}>
                    {day.isToday ? 'Heute' : formatShortGermanDate(day.metricDate)}
                  </Text>
                  <Text
                    style={[
                      styles.historyStatus,
                      !day.entry && styles.historyMuted,
                      day.entry &&
                        (day.entry.has_pain || day.entry.feels_sick) && {
                          color: FitnessColors.recoveryRed,
                        },
                    ]}
                    numberOfLines={1}>
                    {day.statusLabel}
                  </Text>
                  <Text style={styles.historyEdit}>
                    {day.entry ? 'Bearbeiten' : 'Eintragen'}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      )}
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  stateBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 14,
  },
  stateText: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  errorBox: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 6,
  },
  errorTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.recoveryRed,
  },
  errorText: {
    fontSize: 12,
    color: FitnessColors.textPrimary,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    backgroundColor: FitnessColors.recoveryRed,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: FitnessRadius.md,
    marginTop: 4,
  },
  retryBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  promptBox: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 12,
  },
  promptTextWrap: {
    gap: 4,
  },
  promptTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  promptSub: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  primaryBtn: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  summaryWrap: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 12,
  },
  summaryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  summaryMain: {
    flex: 1,
    gap: 2,
  },
  microLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  summaryValue: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  editBtn: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  editBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  metaGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    paddingTop: 10,
  },
  metaCol: {
    flex: 1,
    gap: 2,
  },
  metaSep: {
    width: 1,
    height: 24,
    backgroundColor: FitnessColors.border,
    marginHorizontal: 8,
  },
  metaValue: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  noteText: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontStyle: 'italic',
  },
  engineBox: {
    marginTop: FitnessSpacing.md,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    padding: 12,
    gap: 5,
  },
  engineBoxRed: {
    backgroundColor: FitnessColors.recoveryRedSoft,
  },
  engineBoxYellow: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
  },
  engineTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  intensityText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  overrideWarning: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textPrimary,
    fontWeight: '600',
  },
  engineSub: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  historyWrap: {
    marginTop: FitnessSpacing.md,
    gap: 8,
  },
  historyToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  historyToggleText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  historyList: {
    gap: 6,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 10,
  },
  historyDate: {
    width: 52,
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  historyDateToday: {
    color: FitnessColors.recoveryGreen,
  },
  historyStatus: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textPrimary,
  },
  historyMuted: {
    color: FitnessColors.textMuted,
    fontStyle: 'italic',
  },
  historyEdit: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  pressed: {
    opacity: 0.78,
  },
}));
