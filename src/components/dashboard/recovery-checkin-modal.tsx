import { SymbolView } from 'expo-symbols';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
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
  FEELING_LEVEL_LABELS,
  RECOVERY_NOTES_MAX_LEN,
  RECOVERY_PAIN_AREA_MAX_LEN,
  saveRecoveryCheckIn,
  SORENESS_LEVEL_LABELS,
  validateRecoveryCheckInInput,
  type RecoveryCheckInRow,
} from '@/services/recovery-checkins';
import { getTodayIsoVienna } from '@/services/strava';
import { createThemedStyles } from '@/context/theme-context';

interface RecoveryCheckInModalProps {
  visible: boolean;
  metricDate: string; // YYYY-MM-DD (Europe/Vienna)
  existingEntry: RecoveryCheckInRow | null;
  isDemoMode: boolean;
  onClose: () => void;
  onSaved: (savedEntry?: RecoveryCheckInRow) => Promise<void> | void;
}

const FEELING_OPTIONS: (1 | 2 | 3 | 4 | 5)[] = [1, 2, 3, 4, 5];
const SORENESS_OPTIONS: (0 | 1 | 2 | 3)[] = [0, 1, 2, 3];

function formatGermanDate(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function RecoveryCheckInModal({
  visible,
  metricDate,
  existingEntry,
  isDemoMode,
  onClose,
  onSaved,
}: RecoveryCheckInModalProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const todayIso = getTodayIsoVienna();
  const isToday = metricDate === todayIso;

  const [feelingLevel, setFeelingLevel] = useState<1 | 2 | 3 | 4 | 5>(4);
  const [sorenessLevel, setSorenessLevel] = useState<0 | 1 | 2 | 3>(0);
  const [hasPain, setHasPain] = useState<boolean>(false);
  const [painArea, setPainArea] = useState<string>('');
  const [feelsSick, setFeelsSick] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>('');

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const savingLockRef = useRef(false);

  const prevOpenKeyRef = useRef<string | null>(null);

  // Formular nur beim Oeffnen oder Datumswechsel initialisieren (nicht beim Speichern,
  // damit Bestaetigungsmeldung und geaenderte Eingaben nicht sofort ueberschrieben werden)
  useEffect(() => {
    if (!visible) {
      prevOpenKeyRef.current = null;
      return;
    }
    const openKey = `${metricDate}:${existingEntry?.id ?? 'new'}`;
    if (prevOpenKeyRef.current === openKey) {
      return;
    }
    prevOpenKeyRef.current = openKey;

    if (existingEntry) {
      setFeelingLevel(existingEntry.feeling_level);
      setSorenessLevel(existingEntry.soreness_level);
      setHasPain(existingEntry.has_pain);
      setPainArea(existingEntry.has_pain ? (existingEntry.pain_area ?? '') : '');
      setFeelsSick(existingEntry.feels_sick);
      setNotes(existingEntry.notes ?? '');
    } else {
      setFeelingLevel(4);
      setSorenessLevel(0);
      setHasPain(false);
      setPainArea('');
      setFeelsSick(false);
      setNotes('');
    }
    setErrorMsg(null);
    setSuccessMsg(null);
  }, [visible, metricDate, existingEntry]);

  const handleSave = async () => {
    // Doppelte Speichervorgaenge verhindern
    if (savingLockRef.current || isSaving) return;
    Keyboard.dismiss();

    if (isDemoMode) {
      setErrorMsg('Im Demo-Modus kann kein Check-in gespeichert werden. Bitte melde dich an.');
      return;
    }

    const inputPayload = {
      metricDate,
      feelingLevel,
      sorenessLevel,
      hasPain,
      painArea: hasPain ? painArea : null,
      feelsSick,
      notes,
    };

    const validation = validateRecoveryCheckInInput(inputPayload);
    if (!validation.ok) {
      setErrorMsg(validation.error ?? 'Bitte überprüfe deine Eingaben.');
      return;
    }

    savingLockRef.current = true;
    setIsSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const wasUpdate = Boolean(existingEntry);
      const savedEntry = await saveRecoveryCheckIn(inputPayload);
      prevOpenKeyRef.current = `${metricDate}:${savedEntry.id}`;
      await onSaved(savedEntry);
      setSuccessMsg(
        wasUpdate
          ? `Änderungen für ${formatGermanDate(metricDate)} gespeichert.`
          : `Check-in für ${formatGermanDate(metricDate)} gespeichert.`
      );
    } catch (err) {
      // Bei Fehler bleiben alle bereits eingegebenen Werte im Formular erhalten
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Check-in konnte nicht gespeichert werden. Bitte erneut versuchen.'
      );
    } finally {
      savingLockRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalRoot}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 48 : 0}>
        {/* Header */}
        <View style={styles.modalHeader}>
          <View style={styles.headerTextWrap}>
            <Text style={styles.eyebrow}>
              RECOVERY CHECK-IN · {isToday ? 'HEUTE' : formatGermanDate(metricDate)}
            </Text>
            <Text style={styles.title}>
              {existingEntry ? 'Check-in bearbeiten' : 'Täglicher Check-in'}
            </Text>
          </View>
          <Pressable
            onPress={onClose}
            accessibilityLabel="Schließen"
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}>
            <SymbolView
              name={{ ios: 'xmark', android: 'close', web: 'close' }}
              size={15}
              tintColor={FitnessColors.textPrimary}
            />
          </Pressable>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(44, insets.bottom + 28) },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}>
          {!isToday && (
            <View style={styles.historicalBanner}>
              <Text style={styles.historicalText}>
                Historischer Eintrag für {formatGermanDate(metricDate)} – dein heutiger Check-in
                bleibt unverändert.
              </Text>
            </View>
          )}

          {/* A. Allgemeines Befinden (1-5) */}
          <View style={styles.section}>
            <Text style={styles.question}>Wie fühlst du dich heute?</Text>
            <View style={styles.optionsList}>
              {FEELING_OPTIONS.map((level) => {
                const active = feelingLevel === level;
                return (
                  <Pressable
                    key={level}
                    onPress={() => setFeelingLevel(level)}
                    style={[styles.optionRow, active && styles.optionRowActive]}>
                    <View style={[styles.levelBadge, active && styles.levelBadgeActive]}>
                      <Text
                        style={[
                          styles.levelBadgeText,
                          active && styles.levelBadgeTextActive,
                        ]}>
                        {level}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.optionLabel,
                        active && styles.optionLabelActive,
                      ]}>
                      {FEELING_LEVEL_LABELS[level]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* B. Muskelkater (0-3) */}
          <View style={styles.section}>
            <Text style={styles.question}>Wie stark ist dein Muskelkater?</Text>
            <View style={styles.sorenessGrid}>
              {SORENESS_OPTIONS.map((level) => {
                const active = sorenessLevel === level;
                return (
                  <Pressable
                    key={level}
                    onPress={() => setSorenessLevel(level)}
                    style={[styles.sorenessChip, active && styles.sorenessChipActive]}>
                    <Text
                      style={[
                        styles.sorenessNum,
                        active && styles.sorenessNumActive,
                      ]}>
                      {level}
                    </Text>
                    <Text
                      style={[
                        styles.sorenessText,
                        active && styles.sorenessTextActive,
                      ]}
                      numberOfLines={1}>
                      {SORENESS_LEVEL_LABELS[level]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* C. Schmerzen (Ja/Nein + optionaler Bereich) */}
          <View style={styles.section}>
            <Text style={styles.question}>Hast du aktuell Schmerzen?</Text>
            <View style={styles.yesNoRow}>
              <Pressable
                onPress={() => {
                  setHasPain(false);
                  setPainArea('');
                }}
                style={[styles.yesNoBtn, !hasPain && styles.yesNoBtnGood]}>
                <Text style={[styles.yesNoText, !hasPain && styles.yesNoTextActive]}>
                  Nein
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setHasPain(true)}
                style={[styles.yesNoBtn, hasPain && styles.yesNoBtnAlert]}>
                <Text style={[styles.yesNoText, hasPain && styles.yesNoTextAlert]}>
                  Ja
                </Text>
              </Pressable>
            </View>

            {hasPain && (
              <View style={styles.subField}>
                <View style={styles.subLabelRow}>
                  <Text style={styles.subLabel}>Wo hast du Schmerzen? (optional)</Text>
                  <Text style={styles.charCount}>
                    {painArea.length}/{RECOVERY_PAIN_AREA_MAX_LEN}
                  </Text>
                </View>
                <TextInput
                  value={painArea}
                  onChangeText={setPainArea}
                  placeholder="z. B. Achillessehne rechts, Knie"
                  placeholderTextColor={FitnessColors.textMuted}
                  maxLength={RECOVERY_PAIN_AREA_MAX_LEN}
                  returnKeyType="done"
                  style={styles.input}
                />
                <Text style={styles.safetyHint}>
                  Bei Schmerzen wird automatisch Ruhe (REST) empfohlen – keine medizinische
                  Diagnose.
                </Text>
              </View>
            )}
          </View>

          {/* D. Krankheitsgefuehl (Ja/Nein) */}
          <View style={styles.section}>
            <Text style={styles.question}>Fühlst du dich krank oder angeschlagen?</Text>
            <View style={styles.yesNoRow}>
              <Pressable
                onPress={() => setFeelsSick(false)}
                style={[styles.yesNoBtn, !feelsSick && styles.yesNoBtnGood]}>
                <Text style={[styles.yesNoText, !feelsSick && styles.yesNoTextActive]}>
                  Nein
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setFeelsSick(true)}
                style={[styles.yesNoBtn, feelsSick && styles.yesNoBtnAlert]}>
                <Text style={[styles.yesNoText, feelsSick && styles.yesNoTextAlert]}>
                  Ja
                </Text>
              </Pressable>
            </View>
            {feelsSick && (
              <Text style={styles.safetyHint}>
                Bei Krankheitsgefühl hat Erholung immer Vorrang (REST) – keine medizinische
                Diagnose.
              </Text>
            )}
          </View>

          {/* E. Optionale Notiz */}
          <View style={styles.section}>
            <View style={styles.subLabelRow}>
              <Text style={styles.question}>Möchtest du sonst noch etwas festhalten?</Text>
              <Text style={styles.charCount}>
                {notes.length}/{RECOVERY_NOTES_MAX_LEN}
              </Text>
            </View>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder="Optional (z. B. Schlafqualität, Stress, Beine schwer…)"
              placeholderTextColor={FitnessColors.textMuted}
              maxLength={RECOVERY_NOTES_MAX_LEN}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              style={[styles.input, styles.notesInput]}
            />
          </View>

          {/* Fehlermeldung / Bestaetigung */}
          {errorMsg && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          )}
          {successMsg && (
            <View style={styles.successBox}>
              <Text style={styles.successText}>{successMsg}</Text>
            </View>
          )}

          {/* Speichern-Button */}
          <Pressable
            onPress={() => {
              void handleSave();
            }}
            disabled={isSaving}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.saveBtn,
              (pressed || isSaving) && styles.pressed,
            ]}>
            {isSaving ? (
              <ActivityIndicator size="small" color={FitnessColors.background} />
            ) : (
              <Text style={styles.saveBtnText}>
                {existingEntry ? 'Änderungen speichern' : 'Check-in speichern'}
              </Text>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  modalRoot: {
    flex: 1,
    backgroundColor: FitnessColors.background,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: Platform.OS === 'ios' ? 20 : 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: FitnessColors.border,
  },
  headerTextWrap: {
    flex: 1,
    gap: 2,
  },
  eyebrow: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.3,
    color: FitnessColors.recoveryGreen,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: FitnessColors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 18,
    gap: FitnessSpacing.lg,
  },
  historicalBanner: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 10,
  },
  historicalText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  section: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 10,
  },
  question: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  optionsList: {
    gap: 7,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  optionRowActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  levelBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: FitnessColors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelBadgeActive: {
    backgroundColor: FitnessColors.recoveryGreen,
  },
  levelBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  levelBadgeTextActive: {
    color: FitnessColors.background,
  },
  optionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  optionLabelActive: {
    color: FitnessColors.textPrimary,
    fontWeight: '700',
  },
  sorenessGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sorenessChip: {
    width: '48%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  sorenessChipActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  sorenessNum: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  sorenessNumActive: {
    color: FitnessColors.recoveryGreen,
  },
  sorenessText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
    flexShrink: 1,
  },
  sorenessTextActive: {
    color: FitnessColors.textPrimary,
    fontWeight: '700',
  },
  yesNoRow: {
    flexDirection: 'row',
    gap: 10,
  },
  yesNoBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    backgroundColor: FitnessColors.surfaceElevated,
    alignItems: 'center',
  },
  yesNoBtnGood: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  yesNoBtnAlert: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderColor: 'rgba(255, 77, 94, 0.45)',
  },
  yesNoText: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  yesNoTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  yesNoTextAlert: {
    color: FitnessColors.recoveryRed,
  },
  subField: {
    gap: 6,
    marginTop: 2,
  },
  subLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  subLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  charCount: {
    fontSize: 10,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  input: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: FitnessColors.textPrimary,
    fontSize: 13,
    fontWeight: '500',
  },
  notesInput: {
    minHeight: 78,
  },
  safetyHint: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.recoveryYellow,
  },
  errorBox: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.recoveryRed,
  },
  successBox: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  successText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.recoveryGreen,
  },
  saveBtn: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  pressed: {
    opacity: 0.78,
  },
}));
