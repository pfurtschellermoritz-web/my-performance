import { SymbolView } from 'expo-symbols';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
} from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  formatIsoDateDe,
  formatTargetTimeSec,
  getExperienceLabel,
  getGoalLabel,
  resolveRecommendedMarathonWeeks,
  type CoachGenerateMode,
  type CoachPlanScope,
  type RunningCoachProfileRow,
} from '@/services/running-coach';
import { formatShortDateTime } from '@/services/strava';
import { createThemedStyles } from '@/context/theme-context';

interface PlanGeneratorCardProps {
  profile: RunningCoachProfileRow | null;
  hasExistingPlan: boolean;
  lastGeneratedAt: string | null;
  modelName: string | null;
  isGenerating: boolean;
  isEvaluating: boolean;
  disabled?: boolean;
  onGenerate: (options: {
    planScope: CoachPlanScope;
    totalWeeks?: number;
    mode?: CoachGenerateMode;
    skipInitialPartialWeek?: boolean;
    eventName?: string;
  }) => Promise<void>;
  onManualEvaluate?: () => Promise<void>;
}

const MARATHON_WEEK_OPTIONS = [12, 16, 20] as const;

export function PlanGeneratorCard({
  profile,
  hasExistingPlan,
  lastGeneratedAt,
  modelName,
  isGenerating,
  isEvaluating,
  disabled,
  onGenerate,
  onManualEvaluate,
}: PlanGeneratorCardProps) {
  const styles = useStyles();
  const [selectedScope, setSelectedScope] = useState<CoachPlanScope>('weekly');
  const [selectedWeeks, setSelectedWeeks] = useState<number>(() =>
    resolveRecommendedMarathonWeeks(profile?.goal_target_date)
  );
  const [skipInitialPartialWeek, setSkipInitialPartialWeek] = useState<boolean>(false);
  const [showMarathonConfirm, setShowMarathonConfirm] = useState(false);

  // Wenn das gespeicherte Wettkampfdatum (z. B. 18.04.2027) geladen oder geaendert wird,
  // die passende Blockdauer (z. B. 20 Wochen) automatisch aktualisieren.
  useEffect(() => {
    if (profile?.goal_target_date) {
      setSelectedWeeks(resolveRecommendedMarathonWeeks(profile.goal_target_date));
    }
  }, [profile?.goal_target_date]);

  const runsPerWeek = profile?.runs_per_week ?? 3;
  const experience = getExperienceLabel(profile?.experience_level ?? 'intermediate');
  const goalLabel = getGoalLabel(profile?.goal_type ?? 'general_fitness');
  const targetDateDe = formatIsoDateDe(profile?.goal_target_date ?? null);
  const targetTimeText = formatTargetTimeSec(profile?.goal_target_time_sec ?? null);
  const isVcm2027 = profile?.goal_target_date === '2027-04-18';

  const handlePrimaryPress = async () => {
    if (selectedScope === 'weekly') {
      await onGenerate({ planScope: 'weekly', mode: 'activate' });
      return;
    }

    if (!showMarathonConfirm) {
      setShowMarathonConfirm(true);
      return;
    }

    setShowMarathonConfirm(false);
    // Marathonplaene werden zum Schutz bestehender Plaene IMMER zuerst als gepruefte Vorschau (Entwurf)
    // erstellt und erst nach ausdruecklicher Bestaetigung aktiviert!
    await onGenerate({
      planScope: 'marathon_block',
      totalWeeks: selectedWeeks,
      mode: 'preview',
      skipInitialPartialWeek:
        Boolean(profile?.goal_target_date) && skipInitialPartialWeek ? true : undefined,
      eventName: isVcm2027 ? 'Vienna City Marathon 2027' : undefined,
    });
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.metaCol}>
          <Text style={styles.title}>KI-Trainingsplanung</Text>
          <Text style={styles.subtitle}>
            {lastGeneratedAt
              ? `Zuletzt generiert: ${formatShortDateTime(lastGeneratedAt)}`
              : 'Noch keinen Plan generiert'}
          </Text>
        </View>
        {modelName && (
          <View style={styles.modelPill}>
            <Text style={styles.modelPillText}>{modelName}</Text>
          </View>
        )}
      </View>

      {/* Modus-Auswahl: 7-Tage-Plan vs. Langfristiger Marathonplan */}
      <View style={styles.scopeRow}>
        <Pressable
          onPress={() => {
            setSelectedScope('weekly');
            setShowMarathonConfirm(false);
          }}
          disabled={isGenerating || disabled}
          style={[
            styles.scopePill,
            selectedScope === 'weekly' && styles.scopePillActive,
          ]}>
          <Text
            style={[
              styles.scopePillText,
              selectedScope === 'weekly' && styles.scopePillTextActive,
            ]}>
            7-Tage-Plan
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            setSelectedScope('marathon_block');
            setShowMarathonConfirm(false);
          }}
          disabled={isGenerating || disabled}
          style={[
            styles.scopePill,
            selectedScope === 'marathon_block' && styles.scopePillActive,
          ]}>
          <Text
            style={[
              styles.scopePillText,
              selectedScope === 'marathon_block' && styles.scopePillTextActive,
            ]}>
            Marathon-Plan (12–20 Wo.)
          </Text>
        </Pressable>
      </View>

      {/* Wochenauswahl bei Marathonblock (bei gesetztem Wettkampfdatum wird streng rueckwaerts geplant) */}
      {selectedScope === 'marathon_block' && (
        <View style={styles.marathonConfig}>
          <View style={styles.weeksSelectorRow}>
            <Text style={styles.smallLabel}>Blockdauer:</Text>
            <View style={styles.weeksChips}>
              {MARATHON_WEEK_OPTIONS.map((w) => {
                const active = selectedWeeks === w;
                return (
                  <Pressable
                    key={w}
                    onPress={() => {
                      setSelectedWeeks(w);
                      setShowMarathonConfirm(false);
                    }}
                    disabled={isGenerating || disabled}
                    style={[styles.weekChip, active && styles.weekChipActive]}>
                    <Text style={[styles.weekChipText, active && styles.weekChipTextActive]}>
                      {w} Wochen
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {targetDateDe ? (
            <>
              <Text style={styles.infoNote}>
                Festes Wettkampfdatum: {targetDateDe}
                {isVcm2027 ? ' (Vienna City Marathon · 42,195 km)' : ''}.{' '}
                {skipInitialPartialWeek
                  ? `Alte Woche 1 wird übersprungen: exakt ${selectedWeeks - 1} volle Trainingswochen bis zum Wettkampftag.`
                  : `Die ${selectedWeeks} Trainingswochen werden exakt rückwärts bis zum Wettkampftag geplant.`}
              </Text>
              <Pressable
                onPress={() => {
                  setSkipInitialPartialWeek((prev) => !prev);
                  setShowMarathonConfirm(false);
                }}
                disabled={isGenerating || disabled}
                style={[styles.weekChip, skipInitialPartialWeek && styles.weekChipActive]}>
                <Text
                  style={[
                    styles.weekChipText,
                    skipInitialPartialWeek && styles.weekChipTextActive,
                  ]}>
                  {skipInitialPartialWeek
                    ? `✓ Alte W1 überspringen (${selectedWeeks - 1} volle Wochen)`
                    : `Alte W1 überspringen → ${selectedWeeks - 1} volle Wochen (ab Montag)`}
                </Text>
              </Pressable>
            </>
          ) : (
            <Text style={styles.infoNote}>
              Tipp: Hinterlege oben unter „Profil bearbeiten“ dein Wettkampfdatum (z. B. 18.04.2027),
              damit der Block exakt auf deinen Wettkampftag rückwärts geplant wird.
            </Text>
          )}

          {/* Zusammenfassung vor der Vorschau-Erstellung */}
          {showMarathonConfirm && (
            <View style={styles.summaryBox}>
              <Text style={styles.summaryTitle}>Vorschau-Entwurf (ohne Überschreiben)</Text>
              <Text style={styles.summaryLine}>• Ziel: {goalLabel} ({experience})</Text>
              <Text style={styles.summaryLine}>• Lauftage pro Woche: {runsPerWeek}</Text>
              <Text style={styles.summaryLine}>
                • Zeitraum:{' '}
                {targetDateDe
                  ? `${selectedWeeks} Wochen rückwärts bis ${targetDateDe}`
                  : `${selectedWeeks} Wochen ab heute`}
              </Text>
              <Text style={styles.summaryLine}>
                • Zielzeit:{' '}
                {targetTimeText
                  ? targetTimeText
                  : 'Nicht festgelegt (keine pauschale Zeitvorgabe)'}
              </Text>
              <Text style={styles.summaryHint}>
                Der Plan wird zunächst nur als geprüfte Vorschau erstellt. Dein bestehender aktiver
                Trainingsplan bleibt unverändert, bis du den Entwurf ausdrücklich aktivierst.
              </Text>
            </View>
          )}
        </View>
      )}

      {/* Haupt-CTA */}
      <Pressable
        onPress={handlePrimaryPress}
        disabled={isGenerating || disabled}
        style={({ pressed }) => [
          styles.primaryButton,
          (pressed || isGenerating || disabled) && styles.pressed,
        ]}>
        {isGenerating ? (
          <>
            <ActivityIndicator size="small" color={FitnessColors.background} />
            <Text style={styles.primaryButtonText}>
              {selectedScope === 'marathon_block'
                ? 'Erstelle & prüfe Marathon-Vorschau…'
                : 'Analysiere Strava- & Amazfit-Daten…'}
            </Text>
          </>
        ) : (
          <>
            <SymbolView
              name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
              size={15}
              tintColor={FitnessColors.background}
            />
            <Text style={styles.primaryButtonText}>
              {selectedScope === 'weekly'
                ? hasExistingPlan
                  ? '7-Tage-Plan neu generieren'
                  : '7-Tage-Plan generieren'
                : showMarathonConfirm
                  ? `${skipInitialPartialWeek && targetDateDe ? selectedWeeks - 1 : selectedWeeks}-Wochen-Vorschau erstellen`
                  : 'Marathon-Vorschau vorbereiten'}
            </Text>
          </>
        )}
      </Pressable>

      {/* Optionaler manueller Abgleich-Button bei bestehendem Plan */}
      {hasExistingPlan && onManualEvaluate && (
        <Pressable
          onPress={onManualEvaluate}
          disabled={isEvaluating || isGenerating || disabled}
          style={({ pressed }) => [
            styles.evalButton,
            (pressed || isEvaluating || isGenerating) && styles.pressed,
          ]}>
          {isEvaluating ? (
            <ActivityIndicator size="small" color={FitnessColors.trainingBlue} />
          ) : (
            <SymbolView
              name={{ ios: 'arrow.triangle.2.circlepath', android: 'sync', web: 'sync' }}
              size={13}
              tintColor={FitnessColors.trainingBlue}
            />
          )}
          <Text style={styles.evalButtonText}>
            {isEvaluating
              ? 'Gleiche Strava- & Amazfit-Daten ab…'
              : 'Plan jetzt mit Strava & Amazfit abgleichen'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  card: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.32)',
    padding: FitnessSpacing.lg,
    gap: FitnessSpacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  metaCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  modelPill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  modelPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  scopeRow: {
    flexDirection: 'row',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 3,
    gap: 4,
  },
  scopePill: {
    flex: 1,
    borderRadius: FitnessRadius.sm,
    paddingVertical: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  scopePillActive: {
    backgroundColor: FitnessColors.coachVioletSoft,
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.45)',
  },
  scopePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  scopePillTextActive: {
    color: FitnessColors.coachViolet,
  },
  marathonConfig: {
    gap: 10,
  },
  weeksSelectorRow: {
    gap: 6,
  },
  smallLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  weeksChips: {
    flexDirection: 'row',
    gap: 8,
  },
  weekChip: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingVertical: 8,
    alignItems: 'center',
  },
  weekChipActive: {
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderColor: 'rgba(56, 189, 248, 0.5)',
  },
  weekChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  weekChipTextActive: {
    color: FitnessColors.trainingBlue,
  },
  infoNote: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  summaryBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
    padding: 12,
    gap: 4,
  },
  summaryTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.trainingBlue,
    marginBottom: 2,
  },
  summaryLine: {
    fontSize: 12,
    color: FitnessColors.textPrimary,
  },
  summaryHint: {
    marginTop: 4,
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
  },
  primaryButton: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  evalButton: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    paddingVertical: 11,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  evalButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  pressed: {
    opacity: 0.78,
  },
}));
