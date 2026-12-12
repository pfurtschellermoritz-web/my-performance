import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
} from '@/constants/fitness-theme';
import {
  isDistanceEligibleWorkout,
  parseOptionalManualDistance,
  parseOptionalManualDuration,
  type TrainingPlanSessionRow,
} from '@/services/running-coach';
import { createThemedStyles } from '@/context/theme-context';

interface ManualCompletionPanelProps {
  session: TrainingPlanSessionRow;
  isSubmitting: boolean;
  onSubmit: (params: {
    sessionId: string;
    actualDurationMin: number | null;
    actualDistanceKm: number | null;
    manualNote: string | null;
  }) => Promise<void>;
  onCancel: () => void;
}

export function ManualCompletionPanel({
  session,
  isSubmitting,
  onSubmit,
  onCancel,
}: ManualCompletionPanelProps) {
  const styles = useStyles();
  const allowDistance = isDistanceEligibleWorkout(session.workout_type);

  const [durationInput, setDurationInput] = useState(
    session.target_duration_min > 0 ? String(session.target_duration_min) : ''
  );
  const [distanceInput, setDistanceInput] = useState(
    allowDistance && session.target_distance_km > 0
      ? String(session.target_distance_km).replace('.', ',')
      : ''
  );
  const [noteInput, setNoteInput] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setValidationError(null);

    const parsedDuration = parseOptionalManualDuration(durationInput);
    if (parsedDuration.error) {
      setValidationError(parsedDuration.error);
      return;
    }

    let finalDistance: number | null = null;
    if (allowDistance) {
      const parsedDistance = parseOptionalManualDistance(distanceInput);
      if (parsedDistance.error) {
        setValidationError(parsedDistance.error);
        return;
      }
      finalDistance = parsedDistance.value;
    }

    await onSubmit({
      sessionId: session.id,
      actualDurationMin: parsedDuration.value,
      actualDistanceKm: finalDistance,
      manualNote: noteInput.trim() ? noteInput.trim().slice(0, 300) : null,
    });
  };

  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>Manuell als erledigt markieren</Text>
      <Text style={styles.panelHint}>
        {allowDistance
          ? 'Optional Dauer, Distanz und Notiz ergänzen. Pace und Herzfrequenz werden ohne Strava nicht erfunden.'
          : 'Krafttraining wird ohne Laufdistanz erfasst. Optional Dauer und Notiz ergänzen.'}
      </Text>

      <View style={styles.inputsRow}>
        <View style={styles.fieldCol}>
          <Text style={styles.label}>Dauer (Min., optional)</Text>
          <TextInput
            value={durationInput}
            onChangeText={setDurationInput}
            placeholder="z. B. 45"
            placeholderTextColor={FitnessColors.textMuted}
            keyboardType="numeric"
            editable={!isSubmitting}
            style={styles.input}
          />
        </View>

        {allowDistance && (
          <View style={styles.fieldCol}>
            <Text style={styles.label}>Distanz (km, optional)</Text>
            <TextInput
              value={distanceInput}
              onChangeText={setDistanceInput}
              placeholder="z. B. 8,5"
              placeholderTextColor={FitnessColors.textMuted}
              keyboardType="decimal-pad"
              editable={!isSubmitting}
              style={styles.input}
            />
          </View>
        )}
      </View>

      <View style={styles.fieldGroup}>
        <Text style={styles.label}>Notiz (optional)</Text>
        <TextInput
          value={noteInput}
          onChangeText={(t) => setNoteInput(t.slice(0, 300))}
          placeholder={
            allowDistance ? 'z. B. Laufband ohne Uhr' : 'z. B. Gym Beine & Core, 45 Min.'
          }
          placeholderTextColor={FitnessColors.textMuted}
          editable={!isSubmitting}
          style={styles.input}
        />
      </View>

      {validationError && <Text style={styles.errorText}>{validationError}</Text>}

      <View style={styles.actionsRow}>
        <Pressable
          onPress={onCancel}
          disabled={isSubmitting}
          style={({ pressed }) => [styles.cancelBtn, (pressed || isSubmitting) && styles.pressed]}>
          <Text style={styles.cancelText}>Abbrechen</Text>
        </Pressable>

        <Pressable
          onPress={handleConfirm}
          disabled={isSubmitting}
          style={({ pressed }) => [styles.confirmBtn, (pressed || isSubmitting) && styles.pressed]}>
          {isSubmitting ? (
            <ActivityIndicator size="small" color={FitnessColors.background} />
          ) : (
            <Text style={styles.confirmText}>Erledigt speichern</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  panel: {
    marginTop: 8,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    padding: 12,
    gap: 10,
  },
  panelTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  panelHint: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  inputsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  fieldCol: {
    flex: 1,
    gap: 4,
  },
  fieldGroup: {
    gap: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  input: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: FitnessColors.textPrimary,
  },
  errorText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.recoveryRed,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  cancelBtn: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    borderRadius: FitnessRadius.sm,
    paddingVertical: 10,
    alignItems: 'center',
  },
  cancelText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  confirmBtn: {
    flex: 1.3,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.sm,
    paddingVertical: 10,
    alignItems: 'center',
  },
  confirmText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  pressed: {
    opacity: 0.78,
  },
}));
