import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ExercisePickerModal } from '@/components/strength/exercise-picker-modal';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { parsePositiveIntInput } from '@/data/strength-viewmodel';
import { getTodayIsoVienna } from '@/services/strava';
import {
  buildTemplateWorkoutPlan,
  createStrengthTemplate,
  createWorkoutFromTemplate,
  deleteStrengthTemplate,
  fetchAllExercises,
  fetchStrengthTemplates,
  updateStrengthTemplate,
  type StrengthExerciseRow,
  type StrengthTemplateExerciseItem,
  type StrengthTemplateRow,
} from '@/services/strength';
import { createThemedStyles } from '@/context/theme-context';

// Unverbindliche Namensideen fuer die Bedienung (werden niemals automatisch gespeichert)
const TEMPLATE_NAME_SUGGESTIONS = [
  'Push Day',
  'Pull Day',
  'Leg Day',
  'Ganzkörper',
  'Oberkörper',
  'Unterkörper',
] as const;

interface DraftTemplateExercise {
  exerciseId: string;
  exerciseName: string;
  targetSetsText: string;
  targetRepsText: string;
  notes: string;
}

export default function StrengthTemplatesScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  const [templates, setTemplates] = useState<StrengthTemplateRow[]>([]);
  const [exercises, setExercises] = useState<StrengthExerciseRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [startingTemplateId, setStartingTemplateId] = useState<string | null>(null);

  // Vorlagen-Editor Modal
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<StrengthTemplateRow | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [draftItems, setDraftItems] = useState<DraftTemplateExercise[]>([]);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);

  const exerciseMap = useMemo(
    () => new Map(exercises.map((ex) => [ex.id, ex])),
    [exercises]
  );

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const [loadedTemplates, loadedExercises] = await Promise.all([
        fetchStrengthTemplates(),
        fetchAllExercises(),
      ]);
      setTemplates(loadedTemplates);
      setExercises(loadedExercises);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Trainingsvorlagen konnten nicht geladen werden.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  const openCreateModal = (initialName = '') => {
    setEditingTemplate(null);
    setTplName(initialName);
    setTplDesc('');
    setDraftItems([]);
    setEditorError(null);
    setEditorVisible(true);
  };

  const openEditModal = (template: StrengthTemplateRow) => {
    setEditingTemplate(template);
    setTplName(template.name);
    setTplDesc(template.description ?? '');
    setDraftItems(
      template.exercises_json.map((item) => ({
        exerciseId: item.exerciseId,
        exerciseName: exerciseMap.get(item.exerciseId)?.name ?? 'Übung (nicht im Katalog)',
        targetSetsText: String(item.targetSets),
        targetRepsText: String(item.targetReps),
        notes: item.notes ?? '',
      }))
    );
    setEditorError(null);
    setEditorVisible(true);
  };

  const handleAddExerciseToDraft = (exercise: StrengthExerciseRow) => {
    setExercises((prev) =>
      prev.some((item) => item.id === exercise.id) ? prev : [exercise, ...prev]
    );
    setDraftItems((prev) => {
      if (prev.some((item) => item.exerciseId === exercise.id)) {
        return prev;
      }
      return [
        ...prev,
        {
          exerciseId: exercise.id,
          exerciseName: exercise.name,
          targetSetsText: '3',
          targetRepsText: exercise.is_bodyweight ? '12' : '10',
          notes: '',
        },
      ];
    });
    setPickerVisible(false);
  };

  const handleOpenExercisePicker = () => {
    Keyboard.dismiss();
    setPickerVisible(true);
  };

  const handleCloseEditor = () => {
    Keyboard.dismiss();
    setPickerVisible(false);
    setEditorVisible(false);
  };

  const moveDraftItem = (index: number, direction: -1 | 1) => {
    setDraftItems((prev) => {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(targetIndex, 0, moved);
      return copy;
    });
  };

  const removeDraftItem = (index: number) => {
    setDraftItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const updateDraftItemField = (
    index: number,
    field: 'targetSetsText' | 'targetRepsText' | 'notes',
    value: string
  ) => {
    setDraftItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
  };

  const handleSaveTemplate = async () => {
    setEditorError(null);

    if (draftItems.length === 0) {
      setEditorError('Bitte füge mindestens eine Übung zur Vorlage hinzu.');
      return;
    }

    const parsedExercises: StrengthTemplateExerciseItem[] = [];
    for (let i = 0; i < draftItems.length; i += 1) {
      const item = draftItems[i];
      const setsCheck = parsePositiveIntInput(item.targetSetsText, `Ziel-Sätze (${item.exerciseName})`);
      if (!setsCheck.ok) {
        setEditorError(setsCheck.error);
        return;
      }
      const repsCheck = parsePositiveIntInput(
        item.targetRepsText,
        `Ziel-Wiederholungen (${item.exerciseName})`
      );
      if (!repsCheck.ok) {
        setEditorError(repsCheck.error);
        return;
      }
      parsedExercises.push({
        exerciseId: item.exerciseId,
        order: i + 1,
        targetSets: setsCheck.value,
        targetReps: repsCheck.value,
        ...(item.notes.trim().length > 0 ? { notes: item.notes.trim() } : {}),
      });
    }

    setIsSaving(true);
    try {
      if (editingTemplate) {
        const updated = await updateStrengthTemplate(editingTemplate.id, {
          name: tplName,
          description: tplDesc,
          exercises: parsedExercises,
        });
        setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        setInfoMessage(`Vorlage „${updated.name}“ wurde aktualisiert.`);
      } else {
        const created = await createStrengthTemplate({
          name: tplName,
          description: tplDesc,
          exercises: parsedExercises,
        });
        setTemplates((prev) => [created, ...prev]);
        setInfoMessage(`Vorlage „${created.name}“ wurde gespeichert.`);
      }
      setEditorVisible(false);
    } catch (err) {
      setEditorError(
        err instanceof Error ? err.message : 'Vorlage konnte nicht gespeichert werden.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const performDelete = async (template: StrengthTemplateRow) => {
    setErrorMessage(null);
    try {
      await deleteStrengthTemplate(template.id);
      setTemplates((prev) => prev.filter((t) => t.id !== template.id));
      setInfoMessage(`Vorlage „${template.name}“ wurde gelöscht.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Vorlage konnte nicht gelöscht werden.'
      );
    }
  };

  const handleDeletePrompt = (template: StrengthTemplateRow) => {
    const message = `Möchtest du die Vorlage „${template.name}“ löschen? Bereits absolvierte Workouts bleiben vollständig erhalten.`;
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(message)) {
        void performDelete(template);
      }
      return;
    }
    Alert.alert('Vorlage löschen?', message, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Löschen', style: 'destructive', onPress: () => void performDelete(template) },
    ]);
  };

  const handleStartFromTemplate = async (template: StrengthTemplateRow) => {
    if (startingTemplateId) return;
    setStartingTemplateId(template.id);
    setErrorMessage(null);
    try {
      const { workout } = await createWorkoutFromTemplate(template.id, {
        workoutDate: getTodayIsoVienna(),
        prefillSets: true,
      });
      router.push({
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
      setStartingTemplateId(null);
    }
  };

  const handleBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/training');
  };

  return (
    <View style={styles.root}>
      {editorVisible ? (
        <>
          {/* Inline Vorlagen-Editor (kein verschachteltes Modal -> zuverlaessig auf iOS) */}
          <View
            style={[
              styles.topBar,
              { paddingTop: insets.top + (Platform.OS === 'web' ? 16 : 8) },
            ]}>
            <Pressable
              onPress={handleCloseEditor}
              style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}>
              <Text style={styles.backText}>Abbrechen</Text>
            </Pressable>
            <Text style={styles.topBarTitle} numberOfLines={1}>
              {editingTemplate ? 'Vorlage bearbeiten' : 'Neue Trainingsvorlage'}
            </Text>
            <View style={styles.topBarSpacer} />
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.content,
              { paddingBottom: insets.bottom + 36 },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Vorlagenname *</Text>
              <TextInput
                value={tplName}
                onChangeText={setTplName}
                placeholder="z. B. Push Day, Ganzkörper, Oberkörper"
                placeholderTextColor={FitnessColors.textMuted}
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Beschreibung (optional)</Text>
              <TextInput
                value={tplDesc}
                onChangeText={setTplDesc}
                placeholder="Fokus, Pausenzeit oder Ziel…"
                placeholderTextColor={FitnessColors.textMuted}
                style={styles.input}
              />
            </View>

            <View style={styles.exercisesHeader}>
              <Text style={styles.fieldLabel}>Übungen ({draftItems.length})</Text>
              <Pressable
                onPress={handleOpenExercisePicker}
                accessibilityRole="button"
                accessibilityLabel="Übung zur Vorlage hinzufügen"
                style={({ pressed }) => [styles.addTopButton, pressed && styles.pressed]}>
                <Text style={styles.addTopButtonText}>+ Übung hinzufügen</Text>
              </Pressable>
            </View>

            {draftItems.length === 0 ? (
              <View style={styles.emptyDraftBox}>
                <Text style={styles.stateDesc}>
                  Füge Übungen aus der Bibliothek hinzu und lege Ziel-Sätze sowie
                  Ziel-Wiederholungen fest.
                </Text>
              </View>
            ) : (
              draftItems.map((item, idx) => (
                <View key={item.exerciseId} style={styles.draftItemCard}>
                  <View style={styles.draftItemHeader}>
                    <Text style={styles.draftItemTitle}>
                      {idx + 1}. {item.exerciseName}
                    </Text>
                    <View style={styles.orderButtons}>
                      <Pressable
                        onPress={() => moveDraftItem(idx, -1)}
                        disabled={idx === 0}
                        style={[styles.orderBtn, idx === 0 && styles.disabledBtn]}>
                        <Text style={styles.orderBtnText}>↑</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => moveDraftItem(idx, 1)}
                        disabled={idx === draftItems.length - 1}
                        style={[
                          styles.orderBtn,
                          idx === draftItems.length - 1 && styles.disabledBtn,
                        ]}>
                        <Text style={styles.orderBtnText}>↓</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => removeDraftItem(idx)}
                        style={styles.removeBtn}>
                        <Text style={styles.removeBtnText}>✕</Text>
                      </Pressable>
                    </View>
                  </View>

                  <View style={styles.targetInputsRow}>
                    <View style={styles.targetInputCol}>
                      <Text style={styles.smallLabel}>ZIEL-SÄTZE</Text>
                      <TextInput
                        value={item.targetSetsText}
                        onChangeText={(v) => updateDraftItemField(idx, 'targetSetsText', v)}
                        keyboardType="number-pad"
                        style={styles.smallInput}
                      />
                    </View>
                    <View style={styles.targetInputCol}>
                      <Text style={styles.smallLabel}>ZIEL-WDH.</Text>
                      <TextInput
                        value={item.targetRepsText}
                        onChangeText={(v) => updateDraftItemField(idx, 'targetRepsText', v)}
                        keyboardType="number-pad"
                        style={styles.smallInput}
                      />
                    </View>
                  </View>
                </View>
              ))
            )}

            {editorError && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{editorError}</Text>
              </View>
            )}

            <Pressable
              onPress={() => void handleSaveTemplate()}
              disabled={isSaving}
              style={({ pressed }) => [
                styles.primaryButton,
                (pressed || isSaving) && styles.pressed,
              ]}>
              {isSaving ? (
                <ActivityIndicator size="small" color={FitnessColors.background} />
              ) : (
                <Text style={styles.primaryButtonText}>Vorlage speichern</Text>
              )}
            </Pressable>
          </ScrollView>
        </>
      ) : (
        <>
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
            <Text style={styles.topBarTitle}>Trainingsvorlagen</Text>
            <Pressable
              onPress={() => openCreateModal()}
              style={({ pressed }) => [styles.addTopButton, pressed && styles.pressed]}>
              <Text style={styles.addTopButtonText}>+ Neu</Text>
            </Pressable>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.content,
              { paddingBottom: insets.bottom + 40 },
            ]}
            showsVerticalScrollIndicator={false}>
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

            {isLoading ? (
              <View style={styles.stateCard}>
                <ActivityIndicator size="large" color={FitnessColors.recoveryGreen} />
                <Text style={styles.stateTitle}>Lade Trainingsvorlagen…</Text>
              </View>
            ) : templates.length === 0 ? (
              <View style={styles.stateCard}>
                <Text style={styles.stateTitle}>Noch keine eigenen Vorlagen</Text>
                <Text style={styles.stateDesc}>
                  Lege wiederkehrende Kraftpläne an, um Workouts mit Ziel-Sätzen und
                  Ziel-Wiederholungen mit einem Tipp zu starten.
                </Text>

                <Text style={styles.suggestionKicker}>IDEEN FÜR DEINE ERSTE VORLAGE</Text>
                <View style={styles.suggestionWrap}>
                  {TEMPLATE_NAME_SUGGESTIONS.map((label) => (
                    <Pressable
                      key={label}
                      onPress={() => openCreateModal(label)}
                      style={({ pressed }) => [styles.suggestionPill, pressed && styles.pressed]}>
                      <Text style={styles.suggestionPillText}>+ {label}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : (
              templates.map((template) => {
                const plan = buildTemplateWorkoutPlan(template, exerciseMap);
                const isStarting = startingTemplateId === template.id;

                return (
                  <View key={template.id} style={styles.templateCard}>
                    <View style={styles.templateHeader}>
                      <View style={styles.templateTitleWrap}>
                        <Text style={styles.templateTitle}>{template.name}</Text>
                        <Text style={styles.templateMeta}>
                          {plan.items.length} {plan.items.length === 1 ? 'Übung' : 'Übungen'}
                        </Text>
                      </View>
                    </View>

                    {template.description && (
                      <Text style={styles.templateDesc}>{template.description}</Text>
                    )}

                    <View style={styles.exercisePreviewList}>
                      {plan.items.map((item) => (
                        <View key={`${template.id}-${item.exerciseId}`} style={styles.previewRow}>
                          <Text style={styles.previewOrder}>{item.order}.</Text>
                          <Text style={styles.previewName} numberOfLines={1}>
                            {item.exercise?.name ?? 'Übung nicht verfügbar'}
                          </Text>
                          <Text style={styles.previewTarget}>
                            {item.targetSets} × {item.targetReps}
                          </Text>
                        </View>
                      ))}
                    </View>

                    <View style={styles.cardActions}>
                      <Pressable
                        onPress={() => void handleStartFromTemplate(template)}
                        disabled={Boolean(startingTemplateId)}
                        style={({ pressed }) => [
                          styles.startTemplateButton,
                          (pressed || Boolean(startingTemplateId)) && styles.pressed,
                        ]}>
                        {isStarting ? (
                          <ActivityIndicator size="small" color={FitnessColors.background} />
                        ) : (
                          <Text style={styles.startTemplateText}>Workout starten</Text>
                        )}
                      </Pressable>

                      <Pressable
                        onPress={() => openEditModal(template)}
                        style={({ pressed }) => [styles.secondaryAction, pressed && styles.pressed]}>
                        <Text style={styles.secondaryActionText}>Bearbeiten</Text>
                      </Pressable>

                      <Pressable
                        onPress={() => handleDeletePrompt(template)}
                        style={({ pressed }) => [styles.deleteAction, pressed && styles.pressed]}>
                        <Text style={styles.deleteActionText}>Löschen</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>
        </>
      )}

      <ExercisePickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        onSelect={handleAddExerciseToDraft}
        selectedExerciseIds={draftItems.map((i) => i.exerciseId)}
        title="Übung zur Vorlage hinzufügen"
      />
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
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: FitnessColors.border,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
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
  addTopButton: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  addTopButtonText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 14,
    gap: FitnessSpacing.md,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  templateCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.xl,
    padding: FitnessSpacing.lg,
    gap: 10,
  },
  templateHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  templateTitleWrap: {
    gap: 2,
  },
  templateTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  templateMeta: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  templateDesc: {
    fontSize: 13,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  exercisePreviewList: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  previewOrder: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    width: 18,
  },
  previewName: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: FitnessColors.textPrimary,
  },
  previewTarget: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
    fontVariant: ['tabular-nums'],
  },
  cardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 4,
  },
  startTemplateButton: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 16,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startTemplateText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  secondaryAction: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  secondaryActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  deleteAction: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.3)',
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  deleteActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.recoveryRed,
  },
  field: {
    gap: 8,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  input: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: FitnessColors.textPrimary,
  },
  exercisesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  emptyDraftBox: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 16,
  },
  draftItemCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.lg,
    padding: 12,
    gap: 10,
  },
  draftItemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  draftItemTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  orderButtons: {
    flexDirection: 'row',
    gap: 6,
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
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
  },
  disabledBtn: {
    opacity: 0.35,
  },
  targetInputsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  targetInputCol: {
    flex: 1,
    gap: 4,
  },
  smallLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  smallInput: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  primaryButton: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.pill,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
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
  suggestionKicker: {
    marginTop: 8,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  suggestionWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  suggestionPill: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  suggestionPillText: {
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
