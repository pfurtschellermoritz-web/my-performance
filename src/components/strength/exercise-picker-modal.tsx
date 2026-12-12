import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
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
  EQUIPMENT_LABELS,
  fetchAllExercises,
  filterExercises,
  MUSCLE_GROUP_LABELS,
  STRENGTH_EQUIPMENTS,
  STRENGTH_MUSCLE_GROUPS,
  type StrengthEquipment,
  type StrengthExerciseRow,
  type StrengthMuscleGroup,
} from '@/services/strength';
import { createThemedStyles } from '@/context/theme-context';

interface ExercisePickerModalProps {
  visible: boolean;
  onClose: () => void;
  onSelect: (exercise: StrengthExerciseRow) => void;
  selectedExerciseIds?: readonly string[];
  title?: string;
}

export function ExercisePickerModal({
  visible,
  onClose,
  onSelect,
  selectedExerciseIds = [],
  title = 'Übung auswählen',
}: ExercisePickerModalProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  const [exercises, setExercises] = useState<StrengthExerciseRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [muscleGroup, setMuscleGroup] = useState<StrengthMuscleGroup | 'all'>('all');
  const [equipment, setEquipment] = useState<StrengthEquipment | 'all'>('all');

  // Quick-Create eigener Uebungen direkt im Picker
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newMuscle, setNewMuscle] = useState<StrengthMuscleGroup>('chest');
  const [newEquipment, setNewEquipment] = useState<StrengthEquipment>('dumbbell');
  const [newBodyweight, setNewBodyweight] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadExercises = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const list = await fetchAllExercises();
      setExercises(list);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Übungen konnten nicht geladen werden.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      void loadExercises();
    }, 0);
    return () => clearTimeout(timer);
  }, [visible, loadExercises]);

  const filtered = useMemo(
    () =>
      filterExercises(exercises, {
        muscleGroup,
        equipment,
        searchQuery,
      }),
    [exercises, muscleGroup, equipment, searchQuery]
  );

  const selectedSet = useMemo(() => new Set(selectedExerciseIds), [selectedExerciseIds]);

  const handleQuickCreate = async () => {
    setCreateError(null);
    setIsCreating(true);
    try {
      const created = await createCustomExercise({
        name: newName,
        muscleGroup: newMuscle,
        equipment: newEquipment,
        isBodyweight: newEquipment === 'bodyweight' ? true : newBodyweight,
      });
      setExercises((prev) => [created, ...prev]);
      setNewName('');
      setShowCreateForm(false);
      onSelect(created);
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Übung konnte nicht angelegt werden.'
      );
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: insets.top + 12 }]}>
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.headerTitle}>{title}</Text>
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => {
                setShowCreateForm((prev) => !prev);
                setCreateError(null);
              }}
              style={({ pressed }) => [styles.createToggleBtn, pressed && styles.pressed]}>
              <Text style={styles.createToggleText}>
                {showCreateForm ? 'Zur Liste' : '+ Eigene'}
              </Text>
            </Pressable>
            <Pressable
              onPress={onClose}
              accessibilityLabel="Schließen"
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}>
              <Text style={styles.closeBtnText}>Fertig</Text>
            </Pressable>
          </View>
        </View>

        {showCreateForm ? (
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.createContent,
              { paddingBottom: insets.bottom + 32 },
            ]}
            keyboardShouldPersistTaps="handled">
            <Text style={styles.sectionKicker}>EIGENE ÜBUNG ANLEGEN</Text>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Übungsname</Text>
              <TextInput
                value={newName}
                onChangeText={setNewName}
                placeholder="z. B. Kurzhantel-Ausfallschritte"
                placeholderTextColor={FitnessColors.textMuted}
                style={styles.input}
                autoFocus
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Muskelgruppe</Text>
              <View style={styles.chipWrap}>
                {STRENGTH_MUSCLE_GROUPS.map((mg) => {
                  const active = newMuscle === mg;
                  return (
                    <Pressable
                      key={mg}
                      onPress={() => setNewMuscle(mg)}
                      style={[styles.chip, active && styles.chipActive]}>
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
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
                  const active = newEquipment === eq;
                  return (
                    <Pressable
                      key={eq}
                      onPress={() => {
                        setNewEquipment(eq);
                        if (eq === 'bodyweight') setNewBodyweight(true);
                      }}
                      style={[styles.chip, active && styles.chipActive]}>
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {EQUIPMENT_LABELS[eq]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchMeta}>
                <Text style={styles.fieldLabel}>Körpergewichtsübung</Text>
                <Text style={styles.switchHint}>
                  Kein Zusatzgewicht erforderlich (Gewicht bleibt optional).
                </Text>
              </View>
              <Switch
                value={newEquipment === 'bodyweight' ? true : newBodyweight}
                onValueChange={setNewBodyweight}
                disabled={newEquipment === 'bodyweight'}
                trackColor={{
                  false: FitnessColors.surfaceSubtle,
                  true: FitnessColors.recoveryGreenBorder,
                }}
                thumbColor={
                  newEquipment === 'bodyweight' || newBodyweight
                    ? FitnessColors.recoveryGreen
                    : FitnessColors.textSecondary
                }
              />
            </View>

            {createError && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{createError}</Text>
              </View>
            )}

            <Pressable
              onPress={() => void handleQuickCreate()}
              disabled={isCreating}
              style={({ pressed }) => [
                styles.primaryButton,
                (pressed || isCreating) && styles.pressed,
              ]}>
              {isCreating ? (
                <ActivityIndicator size="small" color={FitnessColors.background} />
              ) : (
                <Text style={styles.primaryButtonText}>Speichern & übernehmen</Text>
              )}
            </Pressable>
          </ScrollView>
        ) : (
          <>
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
                placeholder="Übung suchen (z. B. Bankdrücken, Plank)…"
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

            {/* Muskelgruppen-Filter */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.filterBar}
              contentContainerStyle={styles.filterBarContent}>
              <Pressable
                onPress={() => setMuscleGroup('all')}
                style={[styles.filterPill, muscleGroup === 'all' && styles.filterPillActive]}>
                <Text
                  style={[
                    styles.filterPillText,
                    muscleGroup === 'all' && styles.filterPillTextActive,
                  ]}>
                  Alle Muskeln
                </Text>
              </Pressable>
              {STRENGTH_MUSCLE_GROUPS.map((mg) => {
                const active = muscleGroup === mg;
                return (
                  <Pressable
                    key={mg}
                    onPress={() => setMuscleGroup(mg)}
                    style={[styles.filterPill, active && styles.filterPillActive]}>
                    <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                      {MUSCLE_GROUP_LABELS[mg]}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Equipment-Filter */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.filterBar}
              contentContainerStyle={styles.filterBarContent}>
              <Pressable
                onPress={() => setEquipment('all')}
                style={[styles.filterPill, equipment === 'all' && styles.filterPillActive]}>
                <Text
                  style={[
                    styles.filterPillText,
                    equipment === 'all' && styles.filterPillTextActive,
                  ]}>
                  Alle Geräte
                </Text>
              </Pressable>
              {STRENGTH_EQUIPMENTS.map((eq) => {
                const active = equipment === eq;
                return (
                  <Pressable
                    key={eq}
                    onPress={() => setEquipment(eq)}
                    style={[styles.filterPill, active && styles.filterPillActive]}>
                    <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                      {EQUIPMENT_LABELS[eq]}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Liste */}
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={[
                styles.listContent,
                { paddingBottom: insets.bottom + 32 },
              ]}
              keyboardShouldPersistTaps="handled">
              {isLoading ? (
                <View style={styles.stateBox}>
                  <ActivityIndicator color={FitnessColors.recoveryGreen} />
                  <Text style={styles.stateText}>Lade Übungsbibliothek…</Text>
                </View>
              ) : errorMessage ? (
                <View style={styles.stateBox}>
                  <Text style={styles.errorText}>{errorMessage}</Text>
                  <Pressable
                    onPress={() => void loadExercises()}
                    style={styles.retryBtn}>
                    <Text style={styles.retryBtnText}>Erneut versuchen</Text>
                  </Pressable>
                </View>
              ) : filtered.length === 0 ? (
                <View style={styles.stateBox}>
                  <Text style={styles.stateTitle}>Keine passende Übung gefunden</Text>
                  <Text style={styles.stateText}>
                    Passe Filter oder Suchbegriff an oder lege oben über „+ Eigene“ eine neue
                    Übung an.
                  </Text>
                </View>
              ) : (
                filtered.map((exercise) => {
                  const alreadyAdded = selectedSet.has(exercise.id);
                  return (
                    <Pressable
                      key={exercise.id}
                      onPress={() => onSelect(exercise)}
                      style={({ pressed }) => [
                        styles.exerciseRow,
                        alreadyAdded && styles.exerciseRowSelected,
                        pressed && styles.pressed,
                      ]}>
                      <View style={styles.exerciseInfo}>
                        <View style={styles.exerciseTitleRow}>
                          <Text style={styles.exerciseName}>{exercise.name}</Text>
                          {!exercise.is_system && (
                            <View style={styles.customBadge}>
                              <Text style={styles.customBadgeText}>EIGENE</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.exerciseMeta}>
                          {MUSCLE_GROUP_LABELS[exercise.muscle_group]} ·{' '}
                          {EQUIPMENT_LABELS[exercise.equipment]}
                          {exercise.is_bodyweight ? ' · Körpergewicht' : ''}
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.addPill,
                          alreadyAdded && styles.addPillSelected,
                        ]}>
                        <Text
                          style={[
                            styles.addPillText,
                            alreadyAdded && styles.addPillTextSelected,
                          ]}>
                          {alreadyAdded ? 'Hinzugefügt' : '+ Übernehmen'}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          </>
        )}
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
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  createToggleBtn: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  createToggleText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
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
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 18,
    marginTop: 12,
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
  filterBar: {
    flexGrow: 0,
    marginTop: 10,
  },
  filterBarContent: {
    paddingHorizontal: 18,
    gap: 8,
  },
  filterPill: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  filterPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  filterPillTextActive: {
    color: FitnessColors.recoveryGreen,
    fontWeight: '800',
  },
  scroll: {
    flex: 1,
    marginTop: 10,
  },
  listContent: {
    paddingHorizontal: 18,
    gap: 8,
  },
  exerciseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.lg,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  exerciseRowSelected: {
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  exerciseInfo: {
    flex: 1,
    gap: 3,
  },
  exerciseTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  exerciseName: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  customBadge: {
    backgroundColor: FitnessColors.coachVioletSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  customBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: FitnessColors.coachViolet,
  },
  exerciseMeta: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  addPill: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  addPillSelected: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderColor: FitnessColors.border,
  },
  addPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  addPillTextSelected: {
    color: FitnessColors.textSecondary,
  },
  createContent: {
    paddingHorizontal: 18,
    paddingTop: 14,
    gap: FitnessSpacing.lg,
  },
  sectionKicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: FitnessColors.textMuted,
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
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  chipTextActive: {
    color: FitnessColors.recoveryGreen,
    fontWeight: '800',
  },
  switchRow: {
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
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  stateBox: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.xl,
    padding: 24,
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
  },
  stateTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  stateText: {
    fontSize: 13,
    color: FitnessColors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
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
    color: FitnessColors.recoveryRed,
    fontWeight: '600',
  },
  retryBtn: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  pressed: {
    opacity: 0.78,
  },
}));
