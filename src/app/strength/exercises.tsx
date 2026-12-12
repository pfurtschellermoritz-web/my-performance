import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Switch,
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
import {
  createCustomExercise,
  deleteCustomExercise,
  EQUIPMENT_LABELS,
  fetchAllExercises,
  filterExercises,
  MUSCLE_GROUP_LABELS,
  STRENGTH_EQUIPMENTS,
  STRENGTH_MUSCLE_GROUPS,
  updateCustomExercise,
  type StrengthEquipment,
  type StrengthExerciseRow,
  type StrengthMuscleGroup,
} from '@/services/strength';
import { createThemedStyles } from '@/context/theme-context';

export default function StrengthExercisesScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  const [exercises, setExercises] = useState<StrengthExerciseRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [scope, setScope] = useState<'all' | 'system' | 'custom'>('all');
  const [muscleGroup, setMuscleGroup] = useState<StrengthMuscleGroup | 'all'>('all');
  const [equipment, setEquipment] = useState<StrengthEquipment | 'all'>('all');

  // Modal fuer Erstellen / Bearbeiten eigener Uebungen
  const [formVisible, setFormVisible] = useState(false);
  const [editingExercise, setEditingExercise] = useState<StrengthExerciseRow | null>(null);
  const [formName, setFormName] = useState('');
  const [formMuscle, setFormMuscle] = useState<StrengthMuscleGroup>('chest');
  const [formEquipment, setFormEquipment] = useState<StrengthEquipment>('dumbbell');
  const [formBodyweight, setFormBodyweight] = useState(false);
  const [formNotes, setFormNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const loadLibrary = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const list = await fetchAllExercises();
      setExercises(list);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Übungsbibliothek konnte nicht geladen werden.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadLibrary();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadLibrary]);

  const counts = useMemo(() => {
    let system = 0;
    let custom = 0;
    for (const ex of exercises) {
      if (ex.is_system) system += 1;
      else custom += 1;
    }
    return { all: exercises.length, system, custom };
  }, [exercises]);

  const filtered = useMemo(
    () =>
      filterExercises(exercises, {
        scope,
        muscleGroup,
        equipment,
        searchQuery,
      }),
    [exercises, scope, muscleGroup, equipment, searchQuery]
  );

  const openCreateModal = () => {
    setEditingExercise(null);
    setFormName('');
    setFormMuscle('chest');
    setFormEquipment('dumbbell');
    setFormBodyweight(false);
    setFormNotes('');
    setFormError(null);
    setFormVisible(true);
  };

  const openEditModal = (exercise: StrengthExerciseRow) => {
    if (exercise.is_system) return;
    setEditingExercise(exercise);
    setFormName(exercise.name);
    setFormMuscle(exercise.muscle_group);
    setFormEquipment(exercise.equipment);
    setFormBodyweight(exercise.is_bodyweight);
    setFormNotes(exercise.notes ?? '');
    setFormError(null);
    setFormVisible(true);
  };

  const handleSave = async () => {
    setFormError(null);
    setIsSaving(true);
    try {
      if (editingExercise) {
        const updated = await updateCustomExercise(editingExercise.id, {
          name: formName,
          muscleGroup: formMuscle,
          equipment: formEquipment,
          isBodyweight: formEquipment === 'bodyweight' ? true : formBodyweight,
          notes: formNotes,
        });
        setExercises((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
        setInfoMessage(`Übung „${updated.name}“ wurde aktualisiert.`);
      } else {
        const created = await createCustomExercise({
          name: formName,
          muscleGroup: formMuscle,
          equipment: formEquipment,
          isBodyweight: formEquipment === 'bodyweight' ? true : formBodyweight,
          notes: formNotes,
        });
        setExercises((prev) => [created, ...prev]);
        setInfoMessage(`Eigene Übung „${created.name}“ wurde angelegt.`);
      }
      setFormVisible(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Übung konnte nicht gespeichert werden.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const performDelete = async (exercise: StrengthExerciseRow) => {
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      await deleteCustomExercise(exercise.id);
      setExercises((prev) => prev.filter((e) => e.id !== exercise.id));
      setInfoMessage(`Übung „${exercise.name}“ wurde gelöscht.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Übung konnte nicht gelöscht werden.'
      );
    }
  };

  const handleDeletePrompt = (exercise: StrengthExerciseRow) => {
    if (exercise.is_system) return;
    const message = `Möchtest du deine eigene Übung „${exercise.name}“ löschen? Übungen, die noch in Workouts oder Vorlagen verwendet werden, bleiben geschützt.`;

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(message)) {
        void performDelete(exercise);
      }
      return;
    }

    Alert.alert('Eigene Übung löschen?', message, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Löschen', style: 'destructive', onPress: () => void performDelete(exercise) },
    ]);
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
        <Text style={styles.topBarTitle}>Übungsbibliothek</Text>
        <Pressable
          onPress={openCreateModal}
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
        {/* Info- & Fehlerbanner */}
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

        {/* Suche */}
        <View style={styles.searchWrap}>
          <SymbolView
            name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
            size={15}
            tintColor={FitnessColors.textMuted}
          />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Übungsnamen durchsuchen…"
            placeholderTextColor={FitnessColors.textMuted}
            style={styles.searchInput}
            autoCorrect={false}
          />
          {searchQuery.length > 0 && (
            <Pressable onPress={() => setSearchQuery('')}>
              <Text style={styles.clearText}>✕</Text>
            </Pressable>
          )}
        </View>

        {/* Scope-Umschalter */}
        <View style={styles.scopeRow}>
          {(
            [
              { id: 'all', label: `Alle (${counts.all})` },
              { id: 'system', label: `System (${counts.system})` },
              { id: 'custom', label: `Eigene (${counts.custom})` },
            ] as const
          ).map((tab) => {
            const active = scope === tab.id;
            return (
              <Pressable
                key={tab.id}
                onPress={() => setScope(tab.id)}
                style={[styles.scopeTab, active && styles.scopeTabActive]}>
                <Text style={[styles.scopeTabText, active && styles.scopeTabTextActive]}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Muskelgruppen-Filter */}
        <View style={styles.filterGroup}>
          <Text style={styles.filterGroupLabel}>MUSKELGRUPPE</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterScrollContent}>
            <Pressable
              onPress={() => setMuscleGroup('all')}
              style={[styles.pill, muscleGroup === 'all' && styles.pillActive]}>
              <Text style={[styles.pillText, muscleGroup === 'all' && styles.pillTextActive]}>
                Alle
              </Text>
            </Pressable>
            {STRENGTH_MUSCLE_GROUPS.map((mg) => {
              const active = muscleGroup === mg;
              return (
                <Pressable
                  key={mg}
                  onPress={() => setMuscleGroup(mg)}
                  style={[styles.pill, active && styles.pillActive]}>
                  <Text style={[styles.pillText, active && styles.pillTextActive]}>
                    {MUSCLE_GROUP_LABELS[mg]}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Equipment-Filter */}
        <View style={styles.filterGroup}>
          <Text style={styles.filterGroupLabel}>EQUIPMENT</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterScrollContent}>
            <Pressable
              onPress={() => setEquipment('all')}
              style={[styles.pill, equipment === 'all' && styles.pillActive]}>
              <Text style={[styles.pillText, equipment === 'all' && styles.pillTextActive]}>
                Alle
              </Text>
            </Pressable>
            {STRENGTH_EQUIPMENTS.map((eq) => {
              const active = equipment === eq;
              return (
                <Pressable
                  key={eq}
                  onPress={() => setEquipment(eq)}
                  style={[styles.pill, active && styles.pillActive]}>
                  <Text style={[styles.pillText, active && styles.pillTextActive]}>
                    {EQUIPMENT_LABELS[eq]}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Ergebnisliste */}
        {isLoading ? (
          <View style={styles.stateCard}>
            <ActivityIndicator size="large" color={FitnessColors.recoveryGreen} />
            <Text style={styles.stateTitle}>Lade Übungsbibliothek…</Text>
          </View>
        ) : filtered.length === 0 ? (
          <View style={styles.stateCard}>
            <Text style={styles.stateTitle}>Keine Übungen gefunden</Text>
            <Text style={styles.stateDesc}>
              Für diese Filterkombination gibt es aktuell keinen Eintrag. Du kannst oben rechts eine
              eigene Übung anlegen.
            </Text>
          </View>
        ) : (
          <View style={styles.listWrap}>
            <Text style={styles.resultCount}>
              {filtered.length} {filtered.length === 1 ? 'Übung' : 'Übungen'}
            </Text>
            {filtered.map((exercise) => (
              <View key={exercise.id} style={styles.card}>
                <View style={styles.cardTopRow}>
                  <View style={styles.cardTitleWrap}>
                    <Text style={styles.cardTitle}>{exercise.name}</Text>
                    <View style={styles.badgesRow}>
                      <View
                        style={[
                          styles.badge,
                          exercise.is_system ? styles.badgeSystem : styles.badgeCustom,
                        ]}>
                        <Text
                          style={[
                            styles.badgeText,
                            exercise.is_system ? styles.badgeSystemText : styles.badgeCustomText,
                          ]}>
                          {exercise.is_system ? 'SYSTEM' : 'EIGENE'}
                        </Text>
                      </View>
                      <View style={styles.metaPill}>
                        <Text style={styles.metaPillText}>
                          {MUSCLE_GROUP_LABELS[exercise.muscle_group]}
                        </Text>
                      </View>
                      <View style={styles.metaPill}>
                        <Text style={styles.metaPillText}>
                          {EQUIPMENT_LABELS[exercise.equipment]}
                        </Text>
                      </View>
                      {exercise.is_bodyweight && (
                        <View style={styles.metaPill}>
                          <Text style={styles.metaPillText}>Körpergewicht</Text>
                        </View>
                      )}
                    </View>
                  </View>
                </View>

                {exercise.notes && <Text style={styles.cardNotes}>{exercise.notes}</Text>}

                {!exercise.is_system && (
                  <View style={styles.cardActions}>
                    <Pressable
                      onPress={() => openEditModal(exercise)}
                      style={({ pressed }) => [styles.secondaryAction, pressed && styles.pressed]}>
                      <Text style={styles.secondaryActionText}>Bearbeiten</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => handleDeletePrompt(exercise)}
                      style={({ pressed }) => [styles.deleteAction, pressed && styles.pressed]}>
                      <Text style={styles.deleteActionText}>Löschen</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Modal: Eigene Uebung erstellen / bearbeiten */}
      <Modal
        visible={formVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setFormVisible(false)}>
        <View style={[styles.modalRoot, { paddingTop: insets.top + 14 }]}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>
              {editingExercise ? 'Eigene Übung bearbeiten' : 'Neue eigene Übung'}
            </Text>
            <Pressable
              onPress={() => setFormVisible(false)}
              style={styles.backButton}>
              <Text style={styles.backText}>Abbrechen</Text>
            </Pressable>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.content,
              { paddingBottom: insets.bottom + 36 },
            ]}
            keyboardShouldPersistTaps="handled">
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Übungsname *</Text>
              <TextInput
                value={formName}
                onChangeText={setFormName}
                placeholder="z. B. Schrägbank-Fliegende"
                placeholderTextColor={FitnessColors.textMuted}
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Muskelgruppe</Text>
              <View style={styles.chipWrap}>
                {STRENGTH_MUSCLE_GROUPS.map((mg) => {
                  const active = formMuscle === mg;
                  return (
                    <Pressable
                      key={mg}
                      onPress={() => setFormMuscle(mg)}
                      style={[styles.pill, active && styles.pillActive]}>
                      <Text style={[styles.pillText, active && styles.pillTextActive]}>
                        {MUSCLE_GROUP_LABELS[mg]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Equipment</Text>
              <View style={styles.chipWrap}>
                {STRENGTH_EQUIPMENTS.map((eq) => {
                  const active = formEquipment === eq;
                  return (
                    <Pressable
                      key={eq}
                      onPress={() => {
                        setFormEquipment(eq);
                        if (eq === 'bodyweight') setFormBodyweight(true);
                      }}
                      style={[styles.pill, active && styles.pillActive]}>
                      <Text style={[styles.pillText, active && styles.pillTextActive]}>
                        {EQUIPMENT_LABELS[eq]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.switchCard}>
              <View style={styles.switchMeta}>
                <Text style={styles.fieldLabel}>Körpergewichtsübung</Text>
                <Text style={styles.switchHint}>
                  Gewicht bleibt optional und wird niemals künstlich mit 0 kg befüllt.
                </Text>
              </View>
              <Switch
                value={formEquipment === 'bodyweight' ? true : formBodyweight}
                onValueChange={setFormBodyweight}
                disabled={formEquipment === 'bodyweight'}
                trackColor={{
                  false: FitnessColors.surfaceSubtle,
                  true: FitnessColors.recoveryGreenBorder,
                }}
                thumbColor={
                  formEquipment === 'bodyweight' || formBodyweight
                    ? FitnessColors.recoveryGreen
                    : FitnessColors.textSecondary
                }
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Notizen (optional)</Text>
              <TextInput
                value={formNotes}
                onChangeText={setFormNotes}
                placeholder="Technik-Hinweise, Griffweite, Sitzposition…"
                placeholderTextColor={FitnessColors.textMuted}
                multiline
                style={[styles.input, styles.textArea]}
              />
            </View>

            {formError && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{formError}</Text>
              </View>
            )}

            <Pressable
              onPress={() => void handleSave()}
              disabled={isSaving}
              style={({ pressed }) => [
                styles.primaryButton,
                (pressed || isSaving) && styles.pressed,
              ]}>
              {isSaving ? (
                <ActivityIndicator size="small" color={FitnessColors.background} />
              ) : (
                <Text style={styles.primaryButtonText}>
                  {editingExercise ? 'Änderungen speichern' : 'Übung speichern'}
                </Text>
              )}
            </Pressable>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  root: {
    flex: 1,
    backgroundColor: FitnessColors.background,
  },
  modalRoot: {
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
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: FitnessColors.textPrimary,
    padding: 0,
  },
  clearText: {
    fontSize: 13,
    color: FitnessColors.textMuted,
    paddingHorizontal: 4,
  },
  scopeRow: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    padding: 4,
  },
  scopeTab: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: FitnessRadius.pill,
    alignItems: 'center',
  },
  scopeTabActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  scopeTabText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  scopeTabTextActive: {
    color: FitnessColors.recoveryGreen,
    fontWeight: '800',
  },
  filterGroup: {
    gap: 6,
  },
  filterGroupLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
  },
  filterScrollContent: {
    gap: 8,
  },
  pill: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  pillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  pillTextActive: {
    color: FitnessColors.recoveryGreen,
    fontWeight: '800',
  },
  listWrap: {
    gap: 10,
    marginTop: 4,
  },
  resultCount: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    letterSpacing: 0.6,
  },
  card: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 8,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardTitleWrap: {
    flex: 1,
    gap: 6,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  badge: {
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeSystem: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
  },
  badgeSystemText: {
    color: FitnessColors.textSecondary,
  },
  badgeCustom: {
    backgroundColor: FitnessColors.coachVioletSoft,
  },
  badgeCustomText: {
    color: FitnessColors.coachViolet,
  },
  badgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  metaPill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  metaPillText: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  cardNotes: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  cardActions: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
  },
  secondaryAction: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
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
    paddingVertical: 6,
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
  textArea: {
    minHeight: 84,
    textAlignVertical: 'top',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  switchCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  switchMeta: {
    flex: 1,
    gap: 2,
  },
  switchHint: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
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
    padding: 28,
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
  },
  stateTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  stateDesc: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
    textAlign: 'center',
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
