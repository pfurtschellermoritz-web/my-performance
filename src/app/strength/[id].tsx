import { router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ExercisePickerModal } from '@/components/strength/exercise-picker-modal';
import { StravaLinkModal } from '@/components/strength/strava-link-modal';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { useRecoveryData } from '@/context/recovery-data-context';
import {
  buildExercisePreviousPerformanceMap,
  buildWorkoutSourceBadge,
  formatDecimalDe,
  formatSetWeight,
  formatStrengthDate,
  formatStrengthDuration,
  formatStrengthStartTimeVienna,
  parseOptionalDecimalInput,
  parsePositiveIntInput,
  type ExercisePreviousPerformance,
} from '@/data/strength-viewmodel';
import { fetchStravaActivities, type StravaActivityRow } from '@/services/strava';
import {
  addExerciseToWorkout,
  deleteStrengthWorkout,
  EQUIPMENT_LABELS,
  fetchStrengthWorkouts,
  fetchStrengthWorkoutWithSets,
  linkManualWorkoutToStrava,
  MUSCLE_GROUP_LABELS,
  removeExerciseFromWorkout,
  reorderWorkoutExercises,
  saveSetsForExerciseInWorkout,
  SET_TYPE_LABELS,
  STRENGTH_SET_TYPES,
  unlinkWorkoutFromStrava,
  updateStrengthWorkout,
  type StrengthExerciseRow,
  type StrengthSetInput,
  type StrengthSetType,
  type StrengthWorkoutRow,
  type StrengthWorkoutWithSets,
} from '@/services/strength';
import { createThemedStyles } from '@/context/theme-context';

interface SetDraft {
  localKey: string;
  weightText: string;
  repsText: string;
  rpeText: string;
  setType: StrengthSetType;
  notes: string;
}

function nextSetType(current: StrengthSetType): StrengthSetType {
  const idx = STRENGTH_SET_TYPES.indexOf(current);
  return STRENGTH_SET_TYPES[(idx + 1) % STRENGTH_SET_TYPES.length];
}

function resolveBadgeColors(tone: 'green' | 'blue' | 'violet' | 'yellow' | 'neutral') {
  if (tone === 'green') {
    return {
      bg: FitnessColors.recoveryGreenSoft,
      border: FitnessColors.recoveryGreenBorder,
      text: FitnessColors.recoveryGreen,
    };
  }
  if (tone === 'blue') {
    return {
      bg: FitnessColors.trainingBlueSoft,
      border: 'rgba(56, 189, 248, 0.32)',
      text: FitnessColors.trainingBlue,
    };
  }
  if (tone === 'violet') {
    return {
      bg: FitnessColors.coachVioletSoft,
      border: 'rgba(167, 139, 250, 0.32)',
      text: FitnessColors.coachViolet,
    };
  }
  if (tone === 'yellow') {
    return {
      bg: FitnessColors.recoveryYellowSoft,
      border: 'rgba(245, 183, 49, 0.35)',
      text: FitnessColors.recoveryYellow,
    };
  }
  return {
    bg: FitnessColors.surfaceElevated,
    border: FitnessColors.border,
    text: FitnessColors.textSecondary,
  };
}

export default function StrengthWorkoutDetailAndEditorScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { id, mode } = useLocalSearchParams<{ id?: string; mode?: string }>();
  const workoutId = Array.isArray(id) ? id[0] : (id ?? '');
  const initialEditMode = (Array.isArray(mode) ? mode[0] : mode) === 'edit';

  const { stravaActivities: cachedStrava } = useRecoveryData();

  const [data, setData] = useState<StrengthWorkoutWithSets | null>(null);
  const [previousPerfMap, setPreviousPerfMap] = useState<
    Record<string, ExercisePreviousPerformance>
  >({});
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const [isEditing, setIsEditing] = useState(initialEditMode);

  // Workout-Metadaten Draft
  const [metaTitle, setMetaTitle] = useState('');
  const [metaDate, setMetaDate] = useState('');
  const [metaDurationText, setMetaDurationText] = useState('');
  const [metaNotes, setMetaNotes] = useState('');
  const [isSavingMeta, setIsSavingMeta] = useState(false);

  // Satz-Drafts je Uebung (exerciseId -> SetDraft[])
  const [draftsByExercise, setDraftsByExercise] = useState<Record<string, SetDraft[]>>({});
  const [savingExerciseId, setSavingExerciseId] = useState<string | null>(null);
  const [isReordering, setIsReordering] = useState(false);

  // Modals
  const [pickerVisible, setPickerVisible] = useState(false);
  const [linkModalVisible, setLinkModalVisible] = useState(false);
  const [stravaActivities, setStravaActivities] = useState<StravaActivityRow[]>([]);
  const [allWorkouts, setAllWorkouts] = useState<StrengthWorkoutRow[]>([]);
  const [isLinking, setIsLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const inFlightLoadRef = useRef(false);

  const syncDraftsFromData = useCallback(
    (
      loaded: StrengthWorkoutWithSets,
      options?: { preserveMetaAndOtherExercises?: boolean; syncedExerciseId?: string }
    ) => {
      const preserveOther = Boolean(options?.preserveMetaAndOtherExercises);
      if (!preserveOther) {
        setMetaTitle(loaded.workout.title);
        setMetaDate(loaded.workout.workout_date);
        setMetaDurationText(
          loaded.workout.duration_min !== null ? String(loaded.workout.duration_min) : ''
        );
        setMetaNotes(loaded.workout.notes ?? '');
      }

      const mapGroupToDrafts = (group: StrengthWorkoutWithSets['exercises'][number]): SetDraft[] =>
        group.sets.map((s) => ({
          localKey: s.id,
          weightText: s.weight_kg !== null ? formatDecimalDe(s.weight_kg) : '',
          repsText: String(s.reps),
          rpeText: s.rpe !== null ? formatDecimalDe(s.rpe) : '',
          setType: s.set_type,
          notes: s.notes ?? '',
        }));

      if (!preserveOther) {
        const nextDrafts: Record<string, SetDraft[]> = {};
        for (const group of loaded.exercises) {
          nextDrafts[group.exerciseId] = mapGroupToDrafts(group);
        }
        setDraftsByExercise(nextDrafts);
        return;
      }

      // Bei gezieltem Speichern/Aendern einer Uebung: ungespeicherte Entwuerfe anderer Uebungen bewahren!
      setDraftsByExercise((prev) => {
        const nextDrafts: Record<string, SetDraft[]> = {};
        for (const group of loaded.exercises) {
          const shouldSyncFromDb =
            options?.syncedExerciseId === group.exerciseId || !(group.exerciseId in prev);
          nextDrafts[group.exerciseId] = shouldSyncFromDb
            ? mapGroupToDrafts(group)
            : prev[group.exerciseId];
        }
        return nextDrafts;
      });
    },
    []
  );

  const loadWorkout = useCallback(
    async (options?: { preserveMetaAndOtherExercises?: boolean; syncedExerciseId?: string }) => {
      if (!workoutId || inFlightLoadRef.current) return;
      inFlightLoadRef.current = true;
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const loaded = await fetchStrengthWorkoutWithSets(workoutId);
        setData(loaded);
        if (loaded) {
          syncDraftsFromData(loaded, options);

        // Fruehere Workouts fuer echten Vorwert je Uebung laden (max. 12 juengste)
        const recent = await fetchStrengthWorkouts({ limit: 15 }).catch(() => []);
        setAllWorkouts(recent);

        const earlierIds = recent
          .filter(
            (w) =>
              w.id !== loaded.workout.id &&
              w.workout_date <= loaded.workout.workout_date
          )
          .slice(0, 10)
          .map((w) => w.id);

        if (earlierIds.length > 0) {
          const historicalLoaded = await Promise.all(
            earlierIds.map((hid) => fetchStrengthWorkoutWithSets(hid).catch(() => null))
          );
          const validHistory = historicalLoaded.filter(
            (item): item is StrengthWorkoutWithSets => item !== null
          );
          setPreviousPerfMap(
            buildExercisePreviousPerformanceMap(
              loaded.workout.id,
              loaded.workout.workout_date,
              validHistory
            )
          );
        } else {
          setPreviousPerfMap({});
        }
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Krafttraining konnte nicht geladen werden.'
      );
    } finally {
      inFlightLoadRef.current = false;
      setIsLoading(false);
    }
  }, [workoutId, syncDraftsFromData]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadWorkout();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadWorkout]);

  const handleSaveMeta = async () => {
    if (!data || isSavingMeta) return;
    setErrorMessage(null);
    setInfoMessage(null);

    let durationMin: number | null = null;
    if (metaDurationText.trim().length > 0) {
      const check = parsePositiveIntInput(metaDurationText, 'Dauer (Minuten)');
      if (!check.ok) {
        setErrorMessage(check.error);
        return;
      }
      durationMin = check.value;
    }

    setIsSavingMeta(true);
    try {
      const updated = await updateStrengthWorkout(data.workout.id, {
        title: metaTitle,
        workoutDate: metaDate,
        durationMin,
        notes: metaNotes,
      });
      setData((prev) => (prev ? { ...prev, workout: updated } : prev));
      setInfoMessage('Workout-Angaben wurden gespeichert.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Workout-Angaben konnten nicht gespeichert werden.'
      );
    } finally {
      setIsSavingMeta(false);
    }
  };

  const handleAddExercise = async (exercise: StrengthExerciseRow) => {
    if (!data) return;
    setPickerVisible(false);
    setErrorMessage(null);
    setInfoMessage(null);

    // Falls Uebung bereits im Workout, nur Hinweis zeigen statt Duplikat anzulegen
    if (data.exercises.some((g) => g.exerciseId === exercise.id)) {
      setInfoMessage(`„${exercise.name}“ ist bereits in diesem Workout enthalten.`);
      return;
    }

    setSavingExerciseId(exercise.id);
    try {
      // Erster Satz mit optionalem Gewicht = null (besonders wichtig fuer Koerpergewichtsuebungen!)
      await addExerciseToWorkout({
        workoutId: data.workout.id,
        exerciseId: exercise.id,
        sets: [
          {
            reps: exercise.is_bodyweight ? 12 : 10,
            weightKg: null,
            setType: 'normal',
            rpe: null,
          },
        ],
      });
      await loadWorkout({
        preserveMetaAndOtherExercises: true,
        syncedExerciseId: exercise.id,
      });
      setIsEditing(true);
      setInfoMessage(`„${exercise.name}“ wurde hinzugefügt.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Übung konnte nicht hinzugefügt werden.'
      );
    } finally {
      setSavingExerciseId(null);
    }
  };

  const updateSetDraft = (
    exerciseId: string,
    localKey: string,
    patch: Partial<SetDraft>
  ) => {
    setDraftsByExercise((prev) => ({
      ...prev,
      [exerciseId]: (prev[exerciseId] ?? []).map((row) =>
        row.localKey === localKey ? { ...row, ...patch } : row
      ),
    }));
  };

  const handleAddSetDraftRow = (exerciseId: string) => {
    setDraftsByExercise((prev) => {
      const existing = prev[exerciseId] ?? [];
      const last = existing[existing.length - 1];
      const nextDraft: SetDraft = {
        localKey: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        weightText: last ? last.weightText : '',
        repsText: last ? last.repsText : '10',
        rpeText: '',
        setType: 'normal',
        notes: '',
      };
      return {
        ...prev,
        [exerciseId]: [...existing, nextDraft],
      };
    });
  };

  const handleRemoveSetDraftRow = (exerciseId: string, localKey: string) => {
    setDraftsByExercise((prev) => ({
      ...prev,
      [exerciseId]: (prev[exerciseId] ?? []).filter((row) => row.localKey !== localKey),
    }));
  };

  const handleSaveExerciseSets = async (exerciseId: string, exerciseOrder: number) => {
    if (!data || savingExerciseId) return;
    setErrorMessage(null);
    setInfoMessage(null);

    const rows = draftsByExercise[exerciseId] ?? [];
    const parsedSets: StrengthSetInput[] = [];

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const repsCheck = parsePositiveIntInput(row.repsText, `Satz ${i + 1}: Wiederholungen`);
      if (!repsCheck.ok) {
        setErrorMessage(repsCheck.error);
        return;
      }

      const weightCheck = parseOptionalDecimalInput(row.weightText);
      if (!weightCheck.ok) {
        setErrorMessage(`Satz ${i + 1}: ${weightCheck.error}`);
        return;
      }
      if (weightCheck.value !== null && (weightCheck.value < 0 || weightCheck.value > 1000)) {
        setErrorMessage(`Satz ${i + 1}: Gewicht muss zwischen 0 und 1000 kg liegen.`);
        return;
      }

      const rpeCheck = parseOptionalDecimalInput(row.rpeText);
      if (!rpeCheck.ok) {
        setErrorMessage(`Satz ${i + 1}: RPE ungültig.`);
        return;
      }
      if (rpeCheck.value !== null && (rpeCheck.value < 1 || rpeCheck.value > 10)) {
        setErrorMessage(`Satz ${i + 1}: RPE muss zwischen 1 und 10 liegen.`);
        return;
      }

      parsedSets.push({
        reps: repsCheck.value,
        weightKg: weightCheck.value,
        setType: row.setType,
        rpe: rpeCheck.value,
        notes: row.notes.trim().length > 0 ? row.notes.trim() : null,
      });
    }

    setSavingExerciseId(exerciseId);
    try {
      await saveSetsForExerciseInWorkout({
        workoutId: data.workout.id,
        exerciseId,
        exerciseOrder,
        sets: parsedSets,
      });
      await loadWorkout({
        preserveMetaAndOtherExercises: true,
        syncedExerciseId: exerciseId,
      });
      setInfoMessage('Sätze wurden gespeichert.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Sätze konnten nicht gespeichert werden.'
      );
    } finally {
      setSavingExerciseId(null);
    }
  };

  const handleRemoveExercise = async (exerciseId: string, exerciseName: string) => {
    if (!data) return;
    const perform = async () => {
      setSavingExerciseId(exerciseId);
      setErrorMessage(null);
      try {
        await removeExerciseFromWorkout(data.workout.id, exerciseId);
        await loadWorkout({ preserveMetaAndOtherExercises: true });
        setInfoMessage(`„${exerciseName}“ wurde aus dem Workout entfernt.`);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Übung konnte nicht entfernt werden.'
        );
      } finally {
        setSavingExerciseId(null);
      }
    };

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(`„${exerciseName}“ aus dem Workout entfernen?`)) {
        void perform();
      }
      return;
    }

    Alert.alert('Übung entfernen?', `Alle Sätze für „${exerciseName}“ in diesem Workout werden entfernt.`, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Entfernen', style: 'destructive', onPress: () => void perform() },
    ]);
  };

  const handleMoveExercise = async (index: number, direction: -1 | 1) => {
    if (!data || isReordering) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= data.exercises.length) return;

    const orderedIds = data.exercises.map((g) => g.exerciseId);
    const [moved] = orderedIds.splice(index, 1);
    orderedIds.splice(targetIdx, 0, moved);

    setIsReordering(true);
    setErrorMessage(null);
    try {
      await reorderWorkoutExercises(data.workout.id, orderedIds);
      await loadWorkout({ preserveMetaAndOtherExercises: true });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Reihenfolge konnte nicht geändert werden.'
      );
    } finally {
      setIsReordering(false);
    }
  };

  const handleOpenStravaLinkModal = async () => {
    setLinkError(null);
    setLinkModalVisible(true);
    try {
      const [acts, workouts] = await Promise.all([
        fetchStravaActivities({ category: 'strength', limit: 200 }).catch(() =>
          cachedStrava.filter((a) => a.activity_category === 'strength')
        ),
        fetchStrengthWorkouts({ limit: 500 }).catch(() => allWorkouts),
      ]);
      setStravaActivities(acts);
      setAllWorkouts(workouts);
    } catch {
      setStravaActivities(cachedStrava.filter((a) => a.activity_category === 'strength'));
    }
  };

  const handleSelectStravaToLink = async (activity: StravaActivityRow) => {
    if (!data || isLinking) return;
    setLinkError(null);
    setIsLinking(true);
    try {
      const linked = await linkManualWorkoutToStrava(data.workout.id, activity.id);
      setData((prev) => (prev ? { ...prev, workout: linked } : prev));
      setLinkModalVisible(false);
      setInfoMessage(`Mit Strava-Aktivität „${activity.name}“ verknüpft. Alle Sätze blieben erhalten.`);
    } catch (err) {
      setLinkError(
        err instanceof Error ? err.message : 'Verknüpfung mit Strava fehlgeschlagen.'
      );
    } finally {
      setIsLinking(false);
    }
  };

  const handleUnlinkStrava = () => {
    if (!data) return;
    const isManual = data.workout.source === 'manual';
    const message = isManual
      ? 'Die Strava-Verknüpfung wird gelöst. Dein manuelles Workout sowie alle Übungen und Sätze bleiben vollständig erhalten.'
      : 'Die Strava-Verknüpfung wird gelöst. Dein Workout bleibt als getrenntes Training inkl. aller Übungen und Sätze vollständig erhalten.';

    const perform = async () => {
      setErrorMessage(null);
      try {
        const updated = await unlinkWorkoutFromStrava(data.workout.id);
        setData((prev) => (prev ? { ...prev, workout: updated } : prev));
        setInfoMessage('Strava-Verknüpfung wurde gelöst. Alle Übungen und Sätze blieben erhalten.');
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Verknüpfung konnte nicht gelöst werden.'
        );
      }
    };

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(message)) {
        void perform();
      }
      return;
    }

    Alert.alert('Strava-Verknüpfung lösen?', message, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Verknüpfung lösen', onPress: () => void perform() },
    ]);
  };

  const handleDeleteWorkout = () => {
    if (!data) return;
    const message =
      'Möchtest du dieses Krafttraining inkl. aller Sätze löschen? Eine eventuell verknüpfte Strava-Aktivität bleibt unverändert.';
    const perform = async () => {
      try {
        await deleteStrengthWorkout(data.workout.id);
        router.replace('/training');
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Workout konnte nicht gelöscht werden.'
        );
      }
    };

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(message)) {
        void perform();
      }
      return;
    }

    Alert.alert('Workout löschen?', message, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Löschen', style: 'destructive', onPress: () => void perform() },
    ]);
  };

  const handleBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/training');
  };

  const sourceBadge = useMemo(() => {
    if (!data) return null;
    const badge = buildWorkoutSourceBadge(
      data.workout.source,
      data.workout.strava_activity_id !== null
    );
    return { ...badge, colors: resolveBadgeColors(badge.tone) };
  }, [data]);

  const totalSetsCount = data?.sets.length ?? 0;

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

        <Text style={styles.topBarTitle} numberOfLines={1}>
          {isEditing ? 'Workout-Editor' : 'Krafttraining'}
        </Text>

        {data ? (
          <Pressable
            onPress={() => setIsEditing((prev) => !prev)}
            style={({ pressed }) => [styles.modeToggleBtn, pressed && styles.pressed]}>
            <Text style={styles.modeToggleText}>
              {isEditing ? 'Fertig' : 'Bearbeiten'}
            </Text>
          </Pressable>
        ) : (
          <View style={styles.topBarSpacer} />
        )}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 48 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        {isLoading ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="large" color={FitnessColors.recoveryGreen} />
            <Text style={styles.stateTitle}>Lade Krafttraining…</Text>
          </View>
        ) : !data ? (
          <View style={styles.stateCard}>
            <Text style={styles.stateTitle}>Workout nicht gefunden</Text>
            <Text style={styles.stateDesc}>
              {errorMessage || 'Dieses Krafttraining existiert nicht oder ist nicht verfügbar.'}
            </Text>
            <Pressable
              onPress={() => router.replace('/training')}
              style={styles.primaryPillBtn}>
              <Text style={styles.primaryPillBtnText}>Zur Trainingsübersicht</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {infoMessage && (
              <View style={styles.infoBox}>
                <Text style={styles.infoText}>{infoMessage}</Text>
              </View>
            )}
            {errorMessage && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            )}

            {/* Hero / Kopfzeile */}
            <View style={styles.heroCard}>
              {sourceBadge && (
                <View style={styles.badgeRow}>
                  <View
                    style={[
                      styles.sourcePill,
                      {
                        backgroundColor: sourceBadge.colors.bg,
                        borderColor: sourceBadge.colors.border,
                      },
                    ]}>
                    <Text style={[styles.sourcePillText, { color: sourceBadge.colors.text }]}>
                      {sourceBadge.label}
                    </Text>
                  </View>
                  <View style={styles.metaPill}>
                    <Text style={styles.metaPillText}>
                      {data.exercises.length}{' '}
                      {data.exercises.length === 1 ? 'Übung' : 'Übungen'} · {totalSetsCount}{' '}
                      {totalSetsCount === 1 ? 'Satz' : 'Sätze'}
                    </Text>
                  </View>
                </View>
              )}

              {isEditing ? (
                <View style={styles.metaEditWrap}>
                  <TextInput
                    value={metaTitle}
                    onChangeText={setMetaTitle}
                    placeholder="Workout-Titel"
                    placeholderTextColor={FitnessColors.textMuted}
                    style={styles.titleInput}
                  />
                  <View style={styles.twoColRow}>
                    <View style={styles.flex1}>
                      <Text style={styles.smallLabel}>DATUM</Text>
                      <TextInput
                        value={metaDate}
                        onChangeText={setMetaDate}
                        placeholder="JJJJ-MM-TT"
                        placeholderTextColor={FitnessColors.textMuted}
                        style={styles.smallInput}
                      />
                    </View>
                    <View style={styles.flex1}>
                      <Text style={styles.smallLabel}>DAUER (MIN.)</Text>
                      <TextInput
                        value={metaDurationText}
                        onChangeText={setMetaDurationText}
                        placeholder="optional"
                        placeholderTextColor={FitnessColors.textMuted}
                        keyboardType="number-pad"
                        style={styles.smallInput}
                      />
                    </View>
                  </View>
                  <View>
                    <Text style={styles.smallLabel}>NOTIZEN</Text>
                    <TextInput
                      value={metaNotes}
                      onChangeText={setMetaNotes}
                      placeholder="Optionale Workout-Notizen…"
                      placeholderTextColor={FitnessColors.textMuted}
                      multiline
                      style={[styles.smallInput, styles.notesInput]}
                    />
                  </View>
                  <Pressable
                    onPress={() => void handleSaveMeta()}
                    disabled={isSavingMeta}
                    style={({ pressed }) => [
                      styles.saveMetaBtn,
                      (pressed || isSavingMeta) && styles.pressed,
                    ]}>
                    {isSavingMeta ? (
                      <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
                    ) : (
                      <Text style={styles.saveMetaBtnText}>Kopfdaten speichern</Text>
                    )}
                  </Pressable>
                </View>
              ) : (
                <>
                  <Text style={styles.workoutTitle}>{data.workout.title}</Text>
                  <Text style={styles.workoutSub}>
                    {formatStrengthDate(data.workout.workout_date)}
                    {formatStrengthStartTimeVienna(data.workout.started_at)
                      ? ` · ${formatStrengthStartTimeVienna(data.workout.started_at)} Uhr`
                      : ''}
                    {' · Dauer: '}
                    {formatStrengthDuration(data.workout.duration_min)}
                  </Text>
                  {data.workout.notes && (
                    <Text style={styles.workoutNotes}>{data.workout.notes}</Text>
                  )}
                </>
              )}

              {/* Strava-Hybrid-Status & Aktionen */}
              <View style={styles.hybridFooter}>
                {data.workout.source === 'manual' && data.workout.strava_activity_id === null && (
                  <Pressable
                    onPress={() => void handleOpenStravaLinkModal()}
                    style={({ pressed }) => [styles.stravaLinkBtn, pressed && styles.pressed]}>
                    <SymbolView
                      name={{ ios: 'link', android: 'link', web: 'link' }}
                      size={13}
                      tintColor={FitnessColors.trainingBlue}
                    />
                    <Text style={styles.stravaLinkBtnText}>Mit Strava verknüpfen</Text>
                  </Pressable>
                )}

                {data.workout.strava_activity_id !== null && (
                  <View style={styles.linkedActionsRow}>
                    <Pressable
                      onPress={() =>
                        router.push({
                          pathname: '/activity/[id]',
                          params: { id: data.workout.strava_activity_id! },
                        })
                      }
                      style={({ pressed }) => [styles.stravaLinkBtn, pressed && styles.pressed]}>
                      <Text style={styles.stravaLinkBtnText}>Strava-Aktivität öffnen</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleUnlinkStrava}
                      style={({ pressed }) => [styles.unlinkBtn, pressed && styles.pressed]}>
                      <Text style={styles.unlinkBtnText}>Verknüpfung lösen</Text>
                    </Pressable>
                  </View>
                )}

                {data.workout.source === 'strava_detached' && (
                  <Text style={styles.detachedHint}>
                    Die ursprüngliche Strava-Aktivität wurde entfernt oder getrennt. Alle deine
                    Übungen, Sätze, Gewichte und Notizen sind vollständig erhalten.
                  </Text>
                )}
              </View>
            </View>

            {/* Uebung hinzufuegen CTA */}
            <Pressable
              onPress={() => setPickerVisible(true)}
              style={({ pressed }) => [styles.addExerciseBtn, pressed && styles.pressed]}>
              <Text style={styles.addExerciseBtnText}>+ Übung hinzufügen</Text>
            </Pressable>

            {/* Uebungsliste (Detailansicht oder Editor) */}
            {data.exercises.length === 0 ? (
              <View style={styles.stateCard}>
                <Text style={styles.stateTitle}>Noch keine Übungen erfasst</Text>
                <Text style={styles.stateDesc}>
                  Tippe oben auf „+ Übung hinzufügen“, um Übungen aus der Bibliothek mit einem
                  Klick zu übernehmen und Sätze einzutragen.
                </Text>
              </View>
            ) : (
              data.exercises.map((group, groupIdx) => {
                const exName = group.exercise?.name ?? 'Übung (nicht im Katalog)';
                const isBw = Boolean(group.exercise?.is_bodyweight);
                const prevPerf = previousPerfMap[group.exerciseId];
                const drafts = draftsByExercise[group.exerciseId] ?? [];
                const isSavingThis = savingExerciseId === group.exerciseId;

                return (
                  <View key={`${group.exerciseId}-${group.exerciseOrder}`} style={styles.exerciseCard}>
                    <View style={styles.exerciseHeader}>
                      <View style={styles.exerciseTitleWrap}>
                        <Text style={styles.exerciseTitle}>
                          {groupIdx + 1}. {exName}
                        </Text>
                        {group.exercise && (
                          <Text style={styles.exerciseMeta}>
                            {MUSCLE_GROUP_LABELS[group.exercise.muscle_group]} ·{' '}
                            {EQUIPMENT_LABELS[group.exercise.equipment]}
                            {isBw ? ' · Körpergewicht' : ''}
                          </Text>
                        )}
                        {prevPerf && (
                          <Text style={styles.prevPerfText}>
                            Letzter Wert ({formatStrengthDate(prevPerf.workoutDate)}):{' '}
                            {prevPerf.summaryText}
                          </Text>
                        )}
                      </View>

                      {isEditing && (
                        <View style={styles.orderControls}>
                          <Pressable
                            onPress={() => void handleMoveExercise(groupIdx, -1)}
                            disabled={groupIdx === 0 || isReordering}
                            style={[
                              styles.orderBtn,
                              (groupIdx === 0 || isReordering) && styles.disabledBtn,
                            ]}>
                            <Text style={styles.orderBtnText}>↑</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void handleMoveExercise(groupIdx, 1)}
                            disabled={groupIdx === data.exercises.length - 1 || isReordering}
                            style={[
                              styles.orderBtn,
                              (groupIdx === data.exercises.length - 1 || isReordering) &&
                                styles.disabledBtn,
                            ]}>
                            <Text style={styles.orderBtnText}>↓</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void handleRemoveExercise(group.exerciseId, exName)}
                            style={styles.removeBtn}>
                            <Text style={styles.removeBtnText}>✕</Text>
                          </Pressable>
                        </View>
                      )}
                    </View>

                    {/* Tabellenkopf */}
                    <View style={styles.tableHeader}>
                      <Text style={[styles.colHeader, styles.colSet]}>SATZ</Text>
                      <Text style={[styles.colHeader, styles.colWeight]}>GEWICHT</Text>
                      <Text style={[styles.colHeader, styles.colReps]}>WDH.</Text>
                      <Text style={[styles.colHeader, styles.colRpe]}>RPE</Text>
                      {isEditing && <Text style={[styles.colHeader, styles.colAct]}> </Text>}
                    </View>

                    {isEditing ? (
                      <>
                        {drafts.map((row, idx) => (
                          <View key={row.localKey} style={styles.editSetBlock}>
                            <View style={styles.tableRow}>
                              <Text style={[styles.setNumText, styles.colSet]}>{idx + 1}</Text>
                              <TextInput
                                value={row.weightText}
                                onChangeText={(v) =>
                                  updateSetDraft(group.exerciseId, row.localKey, { weightText: v })
                                }
                                placeholder={isBw ? 'KG' : 'kg'}
                                placeholderTextColor={FitnessColors.textMuted}
                                keyboardType="decimal-pad"
                                style={[styles.cellInput, styles.colWeight]}
                              />
                              <TextInput
                                value={row.repsText}
                                onChangeText={(v) =>
                                  updateSetDraft(group.exerciseId, row.localKey, { repsText: v })
                                }
                                placeholder="Wdh"
                                placeholderTextColor={FitnessColors.textMuted}
                                keyboardType="number-pad"
                                style={[styles.cellInput, styles.colReps]}
                              />
                              <TextInput
                                value={row.rpeText}
                                onChangeText={(v) =>
                                  updateSetDraft(group.exerciseId, row.localKey, { rpeText: v })
                                }
                                placeholder="1-10"
                                placeholderTextColor={FitnessColors.textMuted}
                                keyboardType="decimal-pad"
                                style={[styles.cellInput, styles.colRpe]}
                              />
                              <Pressable
                                onPress={() =>
                                  handleRemoveSetDraftRow(group.exerciseId, row.localKey)
                                }
                                style={[styles.rowDeleteBtn, styles.colAct]}>
                                <Text style={styles.removeBtnText}>✕</Text>
                              </Pressable>
                            </View>

                            <View style={styles.setExtrasRow}>
                              <Pressable
                                onPress={() =>
                                  updateSetDraft(group.exerciseId, row.localKey, {
                                    setType: nextSetType(row.setType),
                                  })
                                }
                                style={styles.setTypePill}>
                                <Text style={styles.setTypePillText}>
                                  Typ: {SET_TYPE_LABELS[row.setType]}
                                </Text>
                              </Pressable>
                              <TextInput
                                value={row.notes}
                                onChangeText={(v) =>
                                  updateSetDraft(group.exerciseId, row.localKey, { notes: v })
                                }
                                placeholder="Satznotiz (optional)"
                                placeholderTextColor={FitnessColors.textMuted}
                                style={styles.setNoteInput}
                              />
                            </View>
                          </View>
                        ))}

                        <View style={styles.exerciseEditFooter}>
                          <Pressable
                            onPress={() => handleAddSetDraftRow(group.exerciseId)}
                            style={({ pressed }) => [styles.addSetBtn, pressed && styles.pressed]}>
                            <Text style={styles.addSetBtnText}>+ Satz</Text>
                          </Pressable>
                          <Pressable
                            onPress={() =>
                              void handleSaveExerciseSets(group.exerciseId, group.exerciseOrder)
                            }
                            disabled={Boolean(savingExerciseId)}
                            style={({ pressed }) => [
                              styles.saveSetsBtn,
                              (pressed || Boolean(savingExerciseId)) && styles.pressed,
                            ]}>
                            {isSavingThis ? (
                              <ActivityIndicator size="small" color={FitnessColors.background} />
                            ) : (
                              <Text style={styles.saveSetsBtnText}>Sätze speichern</Text>
                            )}
                          </Pressable>
                        </View>
                      </>
                    ) : (
                      group.sets.map((s) => (
                        <View key={s.id} style={styles.readSetWrap}>
                          <View style={styles.tableRow}>
                            <Text style={[styles.setNumText, styles.colSet]}>{s.set_number}</Text>
                            <Text style={[styles.cellValue, styles.colWeight]}>
                              {formatSetWeight(s.weight_kg, isBw)}
                            </Text>
                            <Text style={[styles.cellValue, styles.colReps]}>{s.reps}</Text>
                            <Text style={[styles.cellValueMuted, styles.colRpe]}>
                              {s.rpe !== null ? formatDecimalDe(s.rpe) : '—'}
                            </Text>
                          </View>
                          {(s.set_type !== 'normal' || s.notes) && (
                            <Text style={styles.readSetExtra}>
                              {s.set_type !== 'normal' ? SET_TYPE_LABELS[s.set_type] : ''}
                              {s.set_type !== 'normal' && s.notes ? ' · ' : ''}
                              {s.notes ?? ''}
                            </Text>
                          )}
                        </View>
                      ))
                    )}
                  </View>
                );
              })
            )}

            {/* Workout loeschen */}
            <Pressable
              onPress={handleDeleteWorkout}
              style={({ pressed }) => [styles.deleteWorkoutBtn, pressed && styles.pressed]}>
              <Text style={styles.deleteWorkoutBtnText}>Krafttraining löschen</Text>
            </Pressable>
          </>
        )}
      </ScrollView>

      <ExercisePickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        onSelect={(ex) => void handleAddExercise(ex)}
        selectedExerciseIds={data?.exercises.map((g) => g.exerciseId) ?? []}
        title="Übung zum Workout hinzufügen"
      />

      {data && (
        <StravaLinkModal
          visible={linkModalVisible}
          workout={data.workout}
          stravaActivities={stravaActivities}
          existingWorkouts={allWorkouts}
          isLinking={isLinking}
          errorMessage={linkError}
          onSelectActivity={(act) => void handleSelectStravaToLink(act)}
          onClose={() => setLinkModalVisible(false)}
        />
      )}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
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
  modeToggleBtn: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  modeToggleText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 16,
    gap: FitnessSpacing.md,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  heroCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.xl,
    padding: FitnessSpacing.lg,
    gap: 10,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sourcePill: {
    borderWidth: 1,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  sourcePillText: {
    fontSize: 10,
    fontWeight: '800',
  },
  metaPill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  metaPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  workoutTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: FitnessColors.textPrimary,
  },
  workoutSub: {
    fontSize: 13,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  workoutNotes: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    padding: 10,
  },
  metaEditWrap: {
    gap: 10,
  },
  titleInput: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  flex1: {
    flex: 1,
  },
  smallLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
    marginBottom: 4,
  },
  smallInput: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: FitnessColors.textPrimary,
  },
  notesInput: {
    minHeight: 60,
    textAlignVertical: 'top',
  },
  saveMetaBtn: {
    alignSelf: 'flex-start',
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  saveMetaBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  hybridFooter: {
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: 8,
  },
  linkedActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  stravaLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  stravaLinkBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.trainingBlue,
  },
  unlinkBtn: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  unlinkBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  detachedHint: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.recoveryYellow,
  },
  addExerciseBtn: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.pill,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addExerciseBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  exerciseCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.xl,
    padding: FitnessSpacing.lg,
    gap: 10,
  },
  exerciseHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  exerciseTitleWrap: {
    flex: 1,
    gap: 3,
  },
  exerciseTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  exerciseMeta: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  prevPerfText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.recoveryGreen,
    marginTop: 2,
  },
  orderControls: {
    flexDirection: 'row',
    gap: 5,
  },
  orderBtn: {
    width: 28,
    height: 28,
    borderRadius: FitnessRadius.sm,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  removeBtn: {
    width: 28,
    height: 28,
    borderRadius: FitnessRadius.sm,
    backgroundColor: FitnessColors.recoveryRedSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
  },
  disabledBtn: {
    opacity: 0.35,
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: FitnessColors.border,
  },
  colHeader: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  colSet: {
    width: 34,
  },
  colWeight: {
    flex: 1.4,
  },
  colReps: {
    flex: 1,
  },
  colRpe: {
    flex: 0.9,
  },
  colAct: {
    width: 28,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  setNumText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  cellValue: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  cellValueMuted: {
    fontSize: 13,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  readSetWrap: {
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(30, 36, 48, 0.5)',
    gap: 2,
  },
  readSetExtra: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    marginLeft: 40,
  },
  editSetBlock: {
    gap: 6,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(30, 36, 48, 0.6)',
  },
  cellInput: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 8,
    paddingVertical: 7,
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  rowDeleteBtn: {
    height: 30,
    borderRadius: FitnessRadius.sm,
    backgroundColor: FitnessColors.recoveryRedSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  setExtrasRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 40,
  },
  setTypePill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  setTypePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  setNoteInput: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 8,
    paddingVertical: 5,
    fontSize: 11,
    color: FitnessColors.textPrimary,
  },
  exerciseEditFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 4,
  },
  addSetBtn: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  addSetBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  saveSetsBtn: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 16,
    paddingVertical: 8,
    minWidth: 120,
    alignItems: 'center',
  },
  saveSetsBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  deleteWorkoutBtn: {
    alignSelf: 'center',
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.3)',
  },
  deleteWorkoutBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
  },
  stateCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.xl,
    padding: 24,
    alignItems: 'center',
    gap: 10,
  },
  stateTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    textAlign: 'center',
  },
  stateDesc: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
    textAlign: 'center',
  },
  primaryPillBtn: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  primaryPillBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  infoBox: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  infoText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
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
