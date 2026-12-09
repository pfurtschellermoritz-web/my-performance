import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useRecoveryData } from '@/context/recovery-data-context';
import {
  formatStrengthDate,
  formatStrengthDuration,
  parsePositiveIntInput,
} from '@/data/strength-viewmodel';
import {
  fetchStravaActivities,
  getGermanSportLabel,
  getTodayIsoVienna,
  type StravaActivityRow,
} from '@/services/strava';
import {
  createManualWorkout,
  createWorkoutFromTemplate,
  ensureWorkoutForStravaActivity,
  fetchStrengthTemplates,
  fetchStrengthWorkouts,
  type StrengthTemplateRow,
  type StrengthWorkoutRow,
} from '@/services/strength';

type StartMode = 'manual' | 'strava' | 'template';

function buildOptionalStartedAtIso(dateIso: string, timeHHMM: string): string | null {
  const trimmed = timeHHMM.trim();
  if (!trimmed) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if (!match) return 'INVALID';
  return `${dateIso}T${match[1]}:${match[2]}:00`;
}

export default function NewStrengthWorkoutScreen() {
  const insets = useSafeAreaInsets();
  const { stravaActivities: cachedStrava } = useRecoveryData();

  const [mode, setMode] = useState<StartMode>('manual');

  // Manuelles Workout Formular
  const [title, setTitle] = useState('');
  const [workoutDate, setWorkoutDate] = useState(getTodayIsoVienna());
  const [startTimeText, setStartTimeText] = useState('');
  const [durationText, setDurationText] = useState('');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Daten fuer Strava-Ergaenzung & Vorlagen
  const [stravaStrengthList, setStravaStrengthList] = useState<StravaActivityRow[]>([]);
  const [existingWorkouts, setExistingWorkouts] = useState<StrengthWorkoutRow[]>([]);
  const [templates, setTemplates] = useState<StrengthTemplateRow[]>([]);
  const [isLoadingOptions, setIsLoadingOptions] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  const loadSupportingData = useCallback(async () => {
    setIsLoadingOptions(true);
    try {
      const [stravaActs, workouts, tpls] = await Promise.all([
        fetchStravaActivities({ category: 'strength', limit: 100 }).catch(() =>
          cachedStrava.filter((a) => a.activity_category === 'strength')
        ),
        fetchStrengthWorkouts({ limit: 300 }).catch(() => []),
        fetchStrengthTemplates().catch(() => []),
      ]);
      setStravaStrengthList(stravaActs);
      setExistingWorkouts(workouts);
      setTemplates(tpls);
    } finally {
      setIsLoadingOptions(false);
    }
  }, [cachedStrava]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadSupportingData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadSupportingData]);

  const linkedWorkoutByStravaId = useMemo(() => {
    const map = new Map<string, StrengthWorkoutRow>();
    for (const w of existingWorkouts) {
      if (w.strava_activity_id) {
        map.set(w.strava_activity_id, w);
      }
    }
    return map;
  }, [existingWorkouts]);

  const handleCreateManual = async () => {
    if (isSubmitting) return;
    setErrorMessage(null);

    let durationMin: number | null = null;
    if (durationText.trim().length > 0) {
      const parsedDur = parsePositiveIntInput(durationText, 'Dauer (Minuten)');
      if (!parsedDur.ok) {
        setErrorMessage(parsedDur.error);
        return;
      }
      durationMin = parsedDur.value;
    }

    const startedAtCandidate = buildOptionalStartedAtIso(workoutDate.trim(), startTimeText);
    if (startedAtCandidate === 'INVALID') {
      setErrorMessage('Startzeit bitte im Format HH:MM eingeben (z. B. 17:30) oder leer lassen.');
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await createManualWorkout({
        title: title.trim() || 'Krafttraining',
        workoutDate: workoutDate.trim(),
        startedAt: startedAtCandidate,
        durationMin,
        notes,
      });
      router.replace({
        pathname: '/strength/[id]',
        params: { id: created.id, mode: 'edit' },
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Workout konnte nicht erstellt werden.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSelectStravaActivity = async (activity: StravaActivityRow) => {
    if (busyItemId) return;
    setErrorMessage(null);
    setBusyItemId(activity.id);
    try {
      const { workout } = await ensureWorkoutForStravaActivity(activity);
      router.replace({
        pathname: '/strength/[id]',
        params: { id: workout.id, mode: 'edit' },
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Strava-Krafttraining konnte nicht geöffnet werden.'
      );
    } finally {
      setBusyItemId(null);
    }
  };

  const handleStartFromTemplate = async (template: StrengthTemplateRow) => {
    if (busyItemId) return;
    setErrorMessage(null);
    setBusyItemId(template.id);
    try {
      const { workout } = await createWorkoutFromTemplate(template.id, {
        workoutDate: getTodayIsoVienna(),
        prefillSets: true,
      });
      router.replace({
        pathname: '/strength/[id]',
        params: { id: workout.id, mode: 'edit' },
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Workout konnte nicht aus der Vorlage gestartet werden.'
      );
    } finally {
      setBusyItemId(null);
    }
  };

  const handleBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/training');
  };

  return (
    <View style={styles.root}>
      {/* Top Bar */}
      <View
        style={[
          styles.topBar,
          { paddingTop: insets.top + (Platform.OS === 'web' ? 16 : 8) },
        ]}>
        <Pressable
          onPress={handleBack}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}>
          <SymbolView
            name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
            size={16}
            tintColor={FitnessColors.textPrimary}
          />
          <Text style={styles.backText}>Zurück</Text>
        </Pressable>
        <Text style={styles.topBarTitle}>Krafttraining starten</Text>
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 40 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        {/* 3 Start-Optionen */}
        <View style={styles.modeCards}>
          {(
            [
              {
                id: 'manual',
                title: 'Neues manuelles Workout',
                sub: 'Unabhängig von Strava erfassen & später optional verknüpfen',
              },
              {
                id: 'strava',
                title: 'Strava-Krafttraining ergänzen',
                sub: 'Übungen & Sätze zu einer importierten Strava-Einheit hinzufügen',
              },
              {
                id: 'template',
                title: 'Workout aus Vorlage starten',
                sub: 'Mit deinen gespeicherten Übungen, Ziel-Sätzen & Wiederholungen',
              },
            ] as const
          ).map((item) => {
            const active = mode === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => {
                  setMode(item.id);
                  setErrorMessage(null);
                }}
                style={({ pressed }) => [
                  styles.modeCard,
                  active && styles.modeCardActive,
                  pressed && styles.pressed,
                ]}>
                <View style={styles.modeCardHeader}>
                  <Text style={[styles.modeCardTitle, active && styles.modeCardTitleActive]}>
                    {item.title}
                  </Text>
                  <View style={[styles.radioDot, active && styles.radioDotActive]} />
                </View>
                <Text style={styles.modeCardSub}>{item.sub}</Text>
              </Pressable>
            );
          })}
        </View>

        {errorMessage && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        )}

        {/* Modus 1: Manuelles Workout */}
        {mode === 'manual' && (
          <View style={styles.panelCard}>
            <Text style={styles.panelKicker}>MANUELLES KRAFTTRAINING</Text>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Workout-Titel</Text>
              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder="z. B. Oberkörper Kraft, Ganzkörper, Core"
                placeholderTextColor={FitnessColors.textMuted}
                style={styles.input}
              />
            </View>

            <View style={styles.twoColRow}>
              <View style={[styles.field, styles.flex1]}>
                <Text style={styles.fieldLabel}>Datum (JJJJ-MM-TT)</Text>
                <TextInput
                  value={workoutDate}
                  onChangeText={setWorkoutDate}
                  placeholder="2026-12-08"
                  placeholderTextColor={FitnessColors.textMuted}
                  style={styles.input}
                />
              </View>
              <View style={[styles.field, styles.flex1]}>
                <Text style={styles.fieldLabel}>Startzeit (optional)</Text>
                <TextInput
                  value={startTimeText}
                  onChangeText={setStartTimeText}
                  placeholder="z. B. 17:30"
                  placeholderTextColor={FitnessColors.textMuted}
                  style={styles.input}
                />
              </View>
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Dauer in Minuten (optional)</Text>
              <TextInput
                value={durationText}
                onChangeText={setDurationText}
                placeholder="z. B. 50"
                placeholderTextColor={FitnessColors.textMuted}
                keyboardType="number-pad"
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Notizen (optional)</Text>
              <TextInput
                value={notes}
                onChangeText={setNotes}
                placeholder="Tagesform, Fokus, Geräte…"
                placeholderTextColor={FitnessColors.textMuted}
                multiline
                style={[styles.input, styles.textArea]}
              />
            </View>

            <Pressable
              onPress={() => void handleCreateManual()}
              disabled={isSubmitting}
              style={({ pressed }) => [
                styles.primaryButton,
                (pressed || isSubmitting) && styles.pressed,
              ]}>
              {isSubmitting ? (
                <ActivityIndicator size="small" color={FitnessColors.background} />
              ) : (
                <Text style={styles.primaryButtonText}>Workout anlegen & Übungen erfassen</Text>
              )}
            </Pressable>
          </View>
        )}

        {/* Modus 2: Strava-Krafttraining ergaenzen */}
        {mode === 'strava' && (
          <View style={styles.panelCard}>
            <Text style={styles.panelKicker}>STRAVA-KRAFTTRAINING ERGÄNZEN</Text>
            {isLoadingOptions ? (
              <View style={styles.inlineLoading}>
                <ActivityIndicator color={FitnessColors.recoveryGreen} />
                <Text style={styles.inlineLoadingText}>Lade Strava-Kraftaktivitäten…</Text>
              </View>
            ) : stravaStrengthList.length === 0 ? (
              <Text style={styles.emptyDesc}>
                Aktuell sind keine Strava-Krafttrainings importiert. Synchronisiere Strava im
                Training-Tab oder starte oben ein manuelles Workout.
              </Text>
            ) : (
              stravaStrengthList.slice(0, 25).map((activity) => {
                const linked = linkedWorkoutByStravaId.get(activity.id);
                const durationMin =
                  activity.moving_time_sec > 0
                    ? Math.round(activity.moving_time_sec / 60)
                    : null;
                const isBusy = busyItemId === activity.id;

                return (
                  <Pressable
                    key={activity.id}
                    disabled={Boolean(busyItemId)}
                    onPress={() => void handleSelectStravaActivity(activity)}
                    style={({ pressed }) => [
                      styles.choiceRow,
                      (pressed || Boolean(busyItemId)) && styles.pressed,
                    ]}>
                    <View style={styles.choiceMeta}>
                      <Text style={styles.choiceTitle} numberOfLines={1}>
                        {activity.name}
                      </Text>
                      <Text style={styles.choiceSub}>
                        {formatStrengthDate(activity.activity_date)} ·{' '}
                        {getGermanSportLabel(activity.sport_type)}
                        {durationMin ? ` · ${formatStrengthDuration(durationMin)}` : ''}
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.choicePill,
                        linked && styles.choicePillSecondary,
                      ]}>
                      {isBusy ? (
                        <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
                      ) : (
                        <Text
                          style={[
                            styles.choicePillText,
                            linked && styles.choicePillTextSecondary,
                          ]}>
                          {linked ? 'Bearbeiten' : 'Ergänzen'}
                        </Text>
                      )}
                    </View>
                  </Pressable>
                );
              })
            )}
          </View>
        )}

        {/* Modus 3: Aus Vorlage starten */}
        {mode === 'template' && (
          <View style={styles.panelCard}>
            <Text style={styles.panelKicker}>WORKOUT AUS VORLAGE STARTEN</Text>
            {isLoadingOptions ? (
              <View style={styles.inlineLoading}>
                <ActivityIndicator color={FitnessColors.recoveryGreen} />
                <Text style={styles.inlineLoadingText}>Lade Trainingsvorlagen…</Text>
              </View>
            ) : templates.length === 0 ? (
              <View style={styles.emptyTemplateWrap}>
                <Text style={styles.emptyDesc}>
                  Du hast noch keine eigenen Trainingsvorlagen erstellt.
                </Text>
                <Pressable
                  onPress={() => router.push('/strength/templates')}
                  style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
                  <Text style={styles.secondaryButtonText}>Trainingsvorlagen verwalten</Text>
                </Pressable>
              </View>
            ) : (
              templates.map((tpl) => {
                const isBusy = busyItemId === tpl.id;
                return (
                  <Pressable
                    key={tpl.id}
                    disabled={Boolean(busyItemId)}
                    onPress={() => void handleStartFromTemplate(tpl)}
                    style={({ pressed }) => [
                      styles.choiceRow,
                      (pressed || Boolean(busyItemId)) && styles.pressed,
                    ]}>
                    <View style={styles.choiceMeta}>
                      <Text style={styles.choiceTitle}>{tpl.name}</Text>
                      <Text style={styles.choiceSub}>
                        {tpl.exercises_json.length}{' '}
                        {tpl.exercises_json.length === 1 ? 'Übung' : 'Übungen'}
                        {tpl.description ? ` · ${tpl.description}` : ''}
                      </Text>
                    </View>
                    <View style={styles.choicePill}>
                      {isBusy ? (
                        <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
                      ) : (
                        <Text style={styles.choicePillText}>Starten</Text>
                      )}
                    </View>
                  </Pressable>
                );
              })
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: FitnessColors.background,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: FitnessColors.border,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
  },
  backText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  topBarTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  topBarSpacer: {
    width: 72,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 16,
    gap: FitnessSpacing.lg,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  modeCards: {
    gap: 10,
  },
  modeCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 4,
  },
  modeCardActive: {
    borderColor: FitnessColors.recoveryGreenBorder,
    backgroundColor: 'rgba(22, 224, 123, 0.06)',
  },
  modeCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modeCardTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  modeCardTitleActive: {
    color: FitnessColors.recoveryGreen,
  },
  modeCardSub: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  radioDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: FitnessColors.borderStrong,
  },
  radioDotActive: {
    borderColor: FitnessColors.recoveryGreen,
    backgroundColor: FitnessColors.recoveryGreen,
  },
  panelCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.xl,
    padding: FitnessSpacing.lg,
    gap: 12,
  },
  panelKicker: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
  },
  field: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  flex1: {
    flex: 1,
  },
  input: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
    color: FitnessColors.textPrimary,
  },
  textArea: {
    minHeight: 78,
    textAlignVertical: 'top',
  },
  primaryButton: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.pill,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  secondaryButton: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignSelf: 'center',
  },
  secondaryButtonText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  inlineLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  inlineLoadingText: {
    fontSize: 13,
    color: FitnessColors.textSecondary,
  },
  emptyTemplateWrap: {
    gap: 12,
    paddingVertical: 6,
  },
  emptyDesc: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
  },
  choiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  choiceMeta: {
    flex: 1,
    gap: 3,
  },
  choiceTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  choiceSub: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  choicePill: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  choicePillSecondary: {
    backgroundColor: FitnessColors.surface,
    borderColor: FitnessColors.borderStrong,
  },
  choicePillText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  choicePillTextSecondary: {
    color: FitnessColors.textPrimary,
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
});
