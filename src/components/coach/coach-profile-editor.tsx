import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  EXPERIENCE_OPTIONS,
  formatIsoDateDe,
  formatTargetTimeSec,
  GOAL_OPTIONS,
  parseOptionalGoalDateInput,
  parseOptionalTargetTimeInput,
  type CoachExperienceLevel,
  type CoachGoalType,
  type RunningCoachProfileInput,
  type RunningCoachProfileRow,
} from '@/services/running-coach';
import { createThemedStyles } from '@/context/theme-context';

interface CoachProfileEditorProps {
  initialProfile: RunningCoachProfileRow | null;
  isSaving: boolean;
  onSave: (input: RunningCoachProfileInput) => Promise<void>;
  onCancel?: () => void;
}

const RUNS_PER_WEEK_OPTIONS = [1, 2, 3, 4, 5, 6, 7];

export function CoachProfileEditor({
  initialProfile,
  isSaving,
  onSave,
  onCancel,
}: CoachProfileEditorProps) {
  const styles = useStyles();
  const [goalType, setGoalType] = useState<CoachGoalType>(
    initialProfile?.goal_type ?? 'general_fitness'
  );
  const [runsPerWeek, setRunsPerWeek] = useState<number>(initialProfile?.runs_per_week ?? 3);
  const [experienceLevel, setExperienceLevel] = useState<CoachExperienceLevel>(
    initialProfile?.experience_level ?? 'intermediate'
  );
  const [dateInput, setDateInput] = useState<string>(
    formatIsoDateDe(initialProfile?.goal_target_date ?? null) ?? ''
  );
  const [timeInput, setTimeInput] = useState<string>(
    formatTargetTimeSec(initialProfile?.goal_target_time_sec ?? null)
  );
  const [notes, setNotes] = useState<string>(initialProfile?.notes ?? '');
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setValidationError(null);

    const parsedDate = parseOptionalGoalDateInput(dateInput);
    if (parsedDate.error) {
      setValidationError(parsedDate.error);
      return;
    }

    const parsedTime = parseOptionalTargetTimeInput(timeInput, goalType);
    if (parsedTime.error) {
      setValidationError(parsedTime.error);
      return;
    }

    await onSave({
      goal_type: goalType,
      goal_target_date: parsedDate.value,
      goal_target_time_sec: parsedTime.value,
      runs_per_week: runsPerWeek,
      experience_level: experienceLevel,
      notes: notes.trim() ? notes.trim().slice(0, 500) : null,
    });
  };

  return (
    <DashboardCard
      title="Laufprofil bearbeiten"
      badgeText="PERSÖNLICH"
      badgeColor={FitnessColors.coachViolet}
      badgeBackground={FitnessColors.coachVioletSoft}>
      <View style={styles.form}>
        {/* Laufziel */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Laufziel</Text>
          <View style={styles.chipWrap}>
            {GOAL_OPTIONS.map((opt) => {
              const active = goalType === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => setGoalType(opt.id)}
                  disabled={isSaving}
                  style={({ pressed }) => [
                    styles.chip,
                    active && styles.chipActive,
                    pressed && styles.pressed,
                  ]}>
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Lauftage pro Woche */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Lauftage pro Woche</Text>
          <View style={styles.daysRow}>
            {RUNS_PER_WEEK_OPTIONS.map((num) => {
              const active = runsPerWeek === num;
              return (
                <Pressable
                  key={num}
                  onPress={() => setRunsPerWeek(num)}
                  disabled={isSaving}
                  style={({ pressed }) => [
                    styles.dayPill,
                    active && styles.chipActive,
                    pressed && styles.pressed,
                  ]}>
                  <Text style={[styles.dayPillText, active && styles.chipTextActive]}>
                    {num}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Erfahrungslevel */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Erfahrungslevel</Text>
          <View style={styles.expRow}>
            {EXPERIENCE_OPTIONS.map((opt) => {
              const active = experienceLevel === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => setExperienceLevel(opt.id)}
                  disabled={isSaving}
                  style={({ pressed }) => [
                    styles.expPill,
                    active && styles.chipActive,
                    pressed && styles.pressed,
                  ]}>
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Optionales Wettkampfdatum & Zielzeit */}
        <View style={styles.twoColRow}>
          <View style={[styles.fieldGroup, styles.halfField]}>
            <Text style={styles.label}>Wettkampfdatum (optional)</Text>
            <TextInput
              value={dateInput}
              onChangeText={setDateInput}
              placeholder="TT.MM.JJJJ"
              placeholderTextColor={FitnessColors.textMuted}
              keyboardType="numbers-and-punctuation"
              editable={!isSaving}
              style={styles.input}
            />
          </View>

          <View style={[styles.fieldGroup, styles.halfField]}>
            <Text style={styles.label}>Zielzeit (optional)</Text>
            <TextInput
              value={timeInput}
              onChangeText={setTimeInput}
              placeholder={goalType === 'marathon' ? 'z. B. 3:50 oder 3:50:00' : 'z. B. 48:00 oder 1:45:00'}
              placeholderTextColor={FitnessColors.textMuted}
              keyboardType="numbers-and-punctuation"
              editable={!isSaving}
              style={styles.input}
            />
          </View>
        </View>

        {goalType === 'marathon' && (
          <View style={styles.presetRow}>
            <Text style={styles.presetHint}>
              Schnellauswahl (optional – Zielzeit wird nur bei aktiver Eingabe genutzt):
            </Text>
            <View style={styles.chipWrap}>
              <Pressable
                onPress={() => setDateInput('18.04.2027')}
                disabled={isSaving}
                style={({ pressed }) => [
                  styles.presetChip,
                  dateInput.trim() === '18.04.2027' && styles.chipActive,
                  pressed && styles.pressed,
                ]}>
                <Text
                  style={[
                    styles.presetChipText,
                    dateInput.trim() === '18.04.2027' && styles.chipTextActive,
                  ]}>
                  Vienna City Marathon · 18.04.2027
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setTimeInput(timeInput.trim() === '3:50:00' ? '' : '3:50:00')}
                disabled={isSaving}
                style={({ pressed }) => [
                  styles.presetChip,
                  timeInput.trim() === '3:50:00' && styles.chipActive,
                  pressed && styles.pressed,
                ]}>
                <Text
                  style={[
                    styles.presetChipText,
                    timeInput.trim() === '3:50:00' && styles.chipTextActive,
                  ]}>
                  A-Ziel 3:50:00 (optional)
                </Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* Persönliche Hinweise & Einschränkungen */}
        <View style={styles.fieldGroup}>
          <View style={styles.notesHeader}>
            <Text style={styles.label}>Hinweise & Einschränkungen (optional)</Text>
            <Text style={styles.charCount}>{notes.length}/500</Text>
          </View>
          <TextInput
            value={notes}
            onChangeText={(text) => setNotes(text.slice(0, 500))}
            placeholder="z. B. 2× Krafttraining pro Woche, Knie schonen, lange Läufe am Sonntag…"
            placeholderTextColor={FitnessColors.textMuted}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
            editable={!isSaving}
            style={[styles.input, styles.textArea]}
          />
        </View>

        {validationError && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{validationError}</Text>
          </View>
        )}

        <View style={styles.actionsRow}>
          {onCancel && (
            <Pressable
              onPress={onCancel}
              disabled={isSaving}
              style={({ pressed }) => [
                styles.cancelButton,
                (pressed || isSaving) && styles.pressed,
              ]}>
              <Text style={styles.cancelButtonText}>Abbrechen</Text>
            </Pressable>
          )}
          <Pressable
            onPress={handleSubmit}
            disabled={isSaving}
            style={({ pressed }) => [
              styles.saveButton,
              (pressed || isSaving) && styles.pressed,
            ]}>
            {isSaving ? (
              <ActivityIndicator size="small" color={FitnessColors.background} />
            ) : (
              <Text style={styles.saveButtonText}>Laufprofil speichern</Text>
            )}
          </Pressable>
        </View>
      </View>
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  form: {
    gap: FitnessSpacing.lg,
  },
  fieldGroup: {
    gap: 8,
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  chipActive: {
    backgroundColor: FitnessColors.coachVioletSoft,
    borderColor: FitnessColors.coachViolet,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  chipTextActive: {
    color: FitnessColors.textPrimary,
  },
  daysRow: {
    flexDirection: 'row',
    gap: 6,
  },
  dayPill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingVertical: 10,
  },
  dayPillText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  expRow: {
    flexDirection: 'row',
    gap: 8,
  },
  expPill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingVertical: 10,
    paddingHorizontal: 6,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  halfField: {
    flex: 1,
  },
  presetRow: {
    gap: 6,
    marginTop: -6,
  },
  presetHint: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  presetChip: {
    alignSelf: 'flex-start',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  presetChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  notesHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  charCount: {
    fontSize: 10,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  input: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
    color: FitnessColors.textPrimary,
  },
  textArea: {
    minHeight: 78,
  },
  errorBox: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  errorText: {
    fontSize: 12,
    color: FitnessColors.recoveryRed,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  cancelButton: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  saveButton: {
    flex: 1.5,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  pressed: {
    opacity: 0.78,
  },
}));
