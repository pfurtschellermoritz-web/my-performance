import { SymbolView } from 'expo-symbols';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { HrvDataMutation } from '@/context/recovery-data-context';
import {
  deleteHrvDailyEntry,
  deleteHrvMeasurement,
  getCurrentTimeHHMMVienna,
  saveHrvDailyEntry,
  saveHrvMeasurements,
  updateHrvMeasurement,
} from '@/services/hrv';
import {
  formatHrvMs,
  HRV_DEFAULT_SOURCE,
  normalizeTimeHHMM,
  shiftIsoDate,
  validateIsoDate,
  validateTimeHHMM,
  type HrvDailyEntryRow,
  type HrvDataset,
  type HrvMeasurementRow,
} from '@/services/hrv-analytics';
import { getTodayIsoVienna } from '@/services/strava';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createThemedStyles } from '@/context/theme-context';

export type HrvModalMode = 'daily' | 'measurements';

interface HrvEntryModalProps {
  visible: boolean;
  initialMode?: HrvModalMode;
  initialDate?: string;
  dataset: HrvDataset;
  isDemoMode: boolean;
  migrationPending?: boolean;
  onClose: () => void;
  onChanged: (mutation?: HrvDataMutation) => Promise<void> | void;
}

interface DraftMeasurement {
  key: string;
  time: string;
  value: string;
}

const SOURCE_PRESETS = ['Zepp/Amazfit', 'Polar', 'Apple Watch', 'Manuell'];

function formatDateGerman(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function incrementTimeByOneMinute(rawTime: string): string {
  const check = validateTimeHHMM(rawTime);
  if (!check.ok || !check.value) return getCurrentTimeHHMMVienna();
  const [hh, mm] = check.value.split(':').map(Number);
  const total = ((hh * 60 + mm + 1) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function HrvEntryModal({
  visible,
  initialMode = 'daily',
  initialDate,
  dataset,
  isDemoMode,
  migrationPending = false,
  onClose,
  onChanged,
}: HrvEntryModalProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const todayIso = getTodayIsoVienna();
  const [mode, setMode] = useState<HrvModalMode>(initialMode);
  const [metricDate, setMetricDate] = useState<string>(initialDate ?? todayIso);
  const [source, setSource] = useState<string>(HRV_DEFAULT_SOURCE);

  // Modus A: Tageswert
  const [dailyValue, setDailyValue] = useState<string>('');

  // Modus B: Neue Einzelmessungen
  const [drafts, setDrafts] = useState<DraftMeasurement[]>([
    { key: 'draft-1', time: getCurrentTimeHHMMVienna(), value: '' },
  ]);

  // Inline-Bearbeitung bestehender Einzelmessung
  const [editingMeasId, setEditingMeasId] = useState<string | null>(null);
  const [editingMeasTime, setEditingMeasTime] = useState<string>('');
  const [editingMeasValue, setEditingMeasValue] = useState<string>('');
  const [editingMeasSource, setEditingMeasSource] = useState<string>(HRV_DEFAULT_SOURCE);

  // Bestaetigungs-State fuer Loeschen (funktioniert auf iOS, Android und Web)
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<{
    kind: 'daily' | 'measurement';
    id: string;
    label: string;
  } | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Vorhandener Tageswert & Einzelmessungen fuer das ausgewaehlte Datum
  const existingDailyEntry: HrvDailyEntryRow | null = useMemo(
    () => dataset.dailyEntries.find((e) => e.metric_date === metricDate) ?? null,
    [dataset.dailyEntries, metricDate]
  );

  const existingMeasurements: HrvMeasurementRow[] = useMemo(
    () =>
      dataset.measurements
        .filter((m) => m.metric_date === metricDate)
        .map((m) => ({ ...m, measured_time: normalizeTimeHHMM(m.measured_time) }))
        .sort((a, b) => a.measured_time.localeCompare(b.measured_time)),
    [dataset.measurements, metricDate]
  );

  // Reset beim Oeffnen
  useEffect(() => {
    if (!visible) return;
    setMode(initialMode);
    setMetricDate(initialDate ?? getTodayIsoVienna());
    setDrafts([{ key: `draft-${Date.now()}`, time: getCurrentTimeHHMMVienna(), value: '' }]);
    setEditingMeasId(null);
    setConfirmDeleteTarget(null);
    setErrorMsg(null);
    setSuccessMsg(null);
  }, [visible, initialMode, initialDate]);

  // Synchronisiere Tageswert-Eingabefeld bei Datumswechsel
  useEffect(() => {
    if (!visible) return;
    if (existingDailyEntry) {
      setDailyValue(String(existingDailyEntry.rmssd_ms).replace('.', ','));
      setSource(existingDailyEntry.source || HRV_DEFAULT_SOURCE);
    } else {
      setDailyValue('');
    }
    setEditingMeasId(null);
    setConfirmDeleteTarget(null);
    setErrorMsg(null);
  }, [metricDate, existingDailyEntry, visible]);

  const handleSaveDaily = async () => {
    Keyboard.dismiss();
    if (isDemoMode) {
      setErrorMsg('Im Demo-Modus können keine HRV-Daten gespeichert werden. Bitte anmelden.');
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsSaving(true);
    try {
      const savedEntry = await saveHrvDailyEntry({
        metricDate,
        rmssdMs: dailyValue,
        source,
      });
      const wasUpdate = Boolean(existingDailyEntry);
      await onChanged({ kind: 'upsert_daily', entry: savedEntry });
      setSuccessMsg(
        wasUpdate
          ? `Tageswert für ${formatDateGerman(metricDate)} aktualisiert.`
          : `Tageswert für ${formatDateGerman(metricDate)} gespeichert.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Speichern fehlgeschlagen.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveMeasurements = async () => {
    Keyboard.dismiss();
    if (isDemoMode) {
      setErrorMsg('Im Demo-Modus können keine HRV-Daten gespeichert werden. Bitte anmelden.');
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsSaving(true);
    try {
      const savedRows = await saveHrvMeasurements(
        drafts.map((d) => ({
          metricDate,
          measuredTime: d.time,
          rmssdMs: d.value,
          source,
        }))
      );
      await onChanged({ kind: 'upsert_measurements', entries: savedRows });
      setDrafts([{ key: `draft-${Date.now()}`, time: getCurrentTimeHHMMVienna(), value: '' }]);
      setSuccessMsg(
        `${drafts.length} ${drafts.length === 1 ? 'Einzelmessung' : 'Einzelmessungen'} für ${formatDateGerman(metricDate)} gespeichert.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Speichern fehlgeschlagen.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleStartEditMeasurement = (m: HrvMeasurementRow) => {
    setEditingMeasId(m.id);
    setEditingMeasTime(normalizeTimeHHMM(m.measured_time));
    setEditingMeasValue(String(m.rmssd_ms).replace('.', ','));
    setEditingMeasSource(m.source || HRV_DEFAULT_SOURCE);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleUpdateMeasurement = async () => {
    Keyboard.dismiss();
    if (!editingMeasId) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsSaving(true);
    try {
      const updatedRow = await updateHrvMeasurement(editingMeasId, {
        metricDate,
        measuredTime: editingMeasTime,
        rmssdMs: editingMeasValue,
        source: editingMeasSource,
      });
      await onChanged({ kind: 'upsert_measurements', entries: [updatedRow] });
      setEditingMeasId(null);
      setSuccessMsg('Einzelmessung aktualisiert.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Aktualisieren fehlgeschlagen.');
    } finally {
      setIsSaving(false);
    }
  };

  const executeDelete = async (target: {
    kind: 'daily' | 'measurement';
    id: string;
    label: string;
  }) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsSaving(true);
    try {
      let mutation: HrvDataMutation;
      if (target.kind === 'daily') {
        await deleteHrvDailyEntry(target.id);
        setDailyValue('');
        setSuccessMsg('HRV-Tageswert gelöscht.');
        mutation = { kind: 'delete_daily', id: target.id };
      } else {
        await deleteHrvMeasurement(target.id);
        if (editingMeasId === target.id) setEditingMeasId(null);
        setSuccessMsg('HRV-Einzelmessung gelöscht.');
        mutation = { kind: 'delete_measurement', id: target.id };
      }
      setConfirmDeleteTarget(null);
      await onChanged(mutation);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Löschen fehlgeschlagen.');
    } finally {
      setIsSaving(false);
    }
  };

  const requestDelete = (target: {
    kind: 'daily' | 'measurement';
    id: string;
    label: string;
  }) => {
    if (Platform.OS === 'web') {
      setConfirmDeleteTarget(target);
      return;
    }
    Alert.alert('HRV-Eintrag löschen?', `${target.label} unwiderruflich entfernen?`, [
      { text: 'Abbrechen', style: 'cancel' },
      {
        text: 'Löschen',
        style: 'destructive',
        onPress: () => {
          void executeDelete(target);
        },
      },
    ]);
  };

  const addDraftRow = () => {
    setDrafts((prev) => {
      const lastTime = prev[prev.length - 1]?.time ?? getCurrentTimeHHMMVienna();
      const nextTime = incrementTimeByOneMinute(lastTime);
      return [
        ...prev,
        { key: `draft-${Date.now()}-${prev.length}`, time: nextTime, value: '' },
      ];
    });
  };

  const stepMetricDate = (deltaDays: number) => {
    setMetricDate((prev) => {
      const base = validateIsoDate(prev).ok ? prev : todayIso;
      const next = shiftIsoDate(base, deltaDays);
      return next > todayIso ? todayIso : next;
    });
  };

  const updateDraftRow = (key: string, field: 'time' | 'value', next: string) => {
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, [field]: next } : d)));
  };

  const removeDraftRow = (key: string) => {
    setDrafts((prev) => (prev.length > 1 ? prev.filter((d) => d.key !== key) : prev));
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
        {/* Top Modal Header */}
        <View style={styles.modalHeader}>
          <View>
            <Text style={styles.modalEyebrow}>MANUELLE ERFASSUNG · RMSSD</Text>
            <Text style={styles.modalTitle}>HRV erfassen</Text>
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
          {migrationPending && (
            <View style={styles.noticeBox}>
              <Text style={styles.noticeTitle}>Supabase-Migration ausstehend</Text>
              <Text style={styles.noticeText}>
                Die lokale SQL-Migration (20261201220000_create_hrv_module.sql) wurde noch nicht
                in Supabase ausgeführt. Nach Aktivierung werden alle Einträge dauerhaft gespeichert.
              </Text>
            </View>
          )}

          {/* Modus-Umschalter: Modus A (Tageswert) vs. Modus B (Einzelmessungen) */}
          <View style={styles.modeSwitcher}>
            <Pressable
              onPress={() => {
                setMode('daily');
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              style={[styles.modeTab, mode === 'daily' && styles.modeTabActive]}>
              <Text style={[styles.modeTabText, mode === 'daily' && styles.modeTabTextActive]}>
                Tageswert eintragen
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setMode('measurements');
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              style={[styles.modeTab, mode === 'measurements' && styles.modeTabActive]}>
              <Text
                style={[
                  styles.modeTabText,
                  mode === 'measurements' && styles.modeTabTextActive,
                ]}>
                Einzelmessungen
              </Text>
            </Pressable>
          </View>

          {/* Gemeinsame Datumsauswahl */}
          <View style={styles.fieldBlock}>
            <View style={styles.fieldLabelRow}>
              <Text style={styles.fieldLabel}>DATUM</Text>
              <View style={styles.dateQuickRow}>
                <Pressable
                  onPress={() => stepMetricDate(-1)}
                  style={styles.dateQuickBtn}>
                  <Text style={styles.dateQuickText}>−1 Tag</Text>
                </Pressable>
                <Pressable
                  onPress={() => setMetricDate(todayIso)}
                  style={styles.dateQuickBtn}>
                  <Text style={styles.dateQuickText}>Heute</Text>
                </Pressable>
                {metricDate < todayIso && (
                  <Pressable
                    onPress={() => stepMetricDate(1)}
                    style={styles.dateQuickBtn}>
                    <Text style={styles.dateQuickText}>+1 Tag</Text>
                  </Pressable>
                )}
              </View>
            </View>
            <TextInput
              value={metricDate}
              onChangeText={setMetricDate}
              placeholder="JJJJ-MM-TT"
              placeholderTextColor={FitnessColors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'default'}
              maxLength={10}
              returnKeyType="done"
              style={styles.input}
            />
          </View>

          {/* Quelle */}
          <View style={styles.fieldBlock}>
            <Text style={styles.fieldLabel}>QUELLE</Text>
            <View style={styles.sourceChipsRow}>
              {SOURCE_PRESETS.map((preset) => {
                const active = source === preset;
                return (
                  <Pressable
                    key={preset}
                    onPress={() => setSource(preset)}
                    style={[styles.sourceChip, active && styles.sourceChipActive]}>
                    <Text
                      style={[
                        styles.sourceChipText,
                        active && styles.sourceChipTextActive,
                      ]}>
                      {preset}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <TextInput
              value={source}
              onChangeText={setSource}
              placeholder="z. B. Zepp/Amazfit"
              placeholderTextColor={FitnessColors.textMuted}
              style={styles.input}
            />
          </View>

          {/* Fehler / Erfolg / Loesch-Bestaetigung */}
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
          {confirmDeleteTarget && (
            <View style={styles.confirmBox}>
              <Text style={styles.confirmTitle}>
                Wirklich löschen: {confirmDeleteTarget.label}?
              </Text>
              <View style={styles.confirmActions}>
                <Pressable
                  onPress={() => setConfirmDeleteTarget(null)}
                  style={styles.confirmCancelBtn}>
                  <Text style={styles.confirmCancelText}>Abbrechen</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    void executeDelete(confirmDeleteTarget);
                  }}
                  style={styles.confirmDeleteBtn}>
                  <Text style={styles.confirmDeleteText}>Löschen</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* MODUS A: TAGESWERT */}
          {mode === 'daily' ? (
            <View style={styles.sectionBox}>
              <Text style={styles.sectionTitle}>HRV-Tageswert (RMSSD in ms)</Text>
              <Text style={styles.sectionHint}>
                Ein manuell eingetragener Tageswert ist immer der maßgebliche Tageswert.
                Bestehende Einzelmessungen bleiben separat erhalten.
              </Text>

              <View style={styles.valueInputRow}>
                <TextInput
                  value={dailyValue}
                  onChangeText={setDailyValue}
                  placeholder="z. B. 64"
                  placeholderTextColor={FitnessColors.textMuted}
                  keyboardType="decimal-pad"
                  style={[styles.input, styles.valueInput]}
                />
                <Text style={styles.unitLabel}>ms</Text>
              </View>

              <View style={styles.actionRow}>
                <Pressable
                  onPress={() => {
                    void handleSaveDaily();
                  }}
                  disabled={isSaving}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    (pressed || isSaving) && styles.pressed,
                  ]}>
                  {isSaving ? (
                    <ActivityIndicator size="small" color={FitnessColors.background} />
                  ) : (
                    <Text style={styles.primaryBtnText}>
                      {existingDailyEntry ? 'Tageswert aktualisieren' : 'Tageswert speichern'}
                    </Text>
                  )}
                </Pressable>

                {existingDailyEntry && (
                  <Pressable
                    onPress={() =>
                      requestDelete({
                        kind: 'daily',
                        id: existingDailyEntry.id,
                        label: `Tageswert ${formatHrvMs(existingDailyEntry.rmssd_ms)} ms (${formatDateGerman(metricDate)})`,
                      })
                    }
                    disabled={isSaving}
                    style={({ pressed }) => [
                      styles.deleteBtn,
                      (pressed || isSaving) && styles.pressed,
                    ]}>
                    <Text style={styles.deleteBtnText}>Löschen</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ) : (
            /* MODUS B: EINZELMESSUNGEN */
            <View style={styles.sectionBox}>
              <Text style={styles.sectionTitle}>Einzelmessungen eintragen</Text>
              <Text style={styles.sectionHint}>
                Erfasse mehrere HRV-Messungen am selben Tag mit Uhrzeit. Ohne Tageswert wird der
                Median als Tagesrepräsentativwert verwendet.
              </Text>

              <View style={styles.draftList}>
                {drafts.map((draft, index) => (
                  <View key={draft.key} style={styles.draftRow}>
                    <View style={styles.draftTimeCol}>
                      <Text style={styles.miniLabel}>UHRZEIT</Text>
                      <TextInput
                        value={draft.time}
                        onChangeText={(t) => updateDraftRow(draft.key, 'time', t)}
                        placeholder="07:15"
                        placeholderTextColor={FitnessColors.textMuted}
                        keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'default'}
                        maxLength={5}
                        returnKeyType="done"
                        style={styles.input}
                      />
                    </View>
                    <View style={styles.draftValCol}>
                      <Text style={styles.miniLabel}>HRV (MS)</Text>
                      <TextInput
                        value={draft.value}
                        onChangeText={(v) => updateDraftRow(draft.key, 'value', v)}
                        placeholder="z. B. 62"
                        placeholderTextColor={FitnessColors.textMuted}
                        keyboardType="decimal-pad"
                        style={styles.input}
                      />
                    </View>
                    {drafts.length > 1 && (
                      <Pressable
                        onPress={() => removeDraftRow(draft.key)}
                        accessibilityLabel={`Messung ${index + 1} entfernen`}
                        style={styles.removeRowBtn}>
                        <SymbolView
                          name={{ ios: 'minus.circle.fill', android: 'remove_circle', web: 'remove_circle' }}
                          size={18}
                          tintColor={FitnessColors.recoveryRed}
                        />
                      </Pressable>
                    )}
                  </View>
                ))}
              </View>

              <Pressable
                onPress={addDraftRow}
                style={({ pressed }) => [styles.addRowBtn, pressed && styles.pressed]}>
                <SymbolView
                  name={{ ios: 'plus.circle', android: 'add_circle', web: 'add_circle' }}
                  size={15}
                  tintColor={FitnessColors.recoveryGreen}
                />
                <Text style={styles.addRowText}>Weitere Messung hinzufügen</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  void handleSaveMeasurements();
                }}
                disabled={isSaving}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  (pressed || isSaving) && styles.pressed,
                ]}>
                {isSaving ? (
                  <ActivityIndicator size="small" color={FitnessColors.background} />
                ) : (
                  <Text style={styles.primaryBtnText}>Einzelmessungen speichern</Text>
                )}
              </Pressable>
            </View>
          )}

          {/* Gespeicherte Einzelmessungen fuer das ausgewaehlte Datum */}
          {existingMeasurements.length > 0 && (
            <View style={styles.savedSection}>
              <Text style={styles.savedTitle}>
                GESPEICHERTE EINZELMESSUNGEN AM {formatDateGerman(metricDate)} (
                {existingMeasurements.length})
              </Text>

              {existingMeasurements.map((m) => {
                const isEditing = editingMeasId === m.id;
                if (isEditing) {
                  return (
                    <View key={m.id} style={styles.editMeasBox}>
                      <View style={styles.draftRow}>
                        <View style={styles.draftTimeCol}>
                          <Text style={styles.miniLabel}>UHRZEIT</Text>
                          <TextInput
                            value={editingMeasTime}
                            onChangeText={setEditingMeasTime}
                            keyboardType={
                              Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'default'
                            }
                            maxLength={5}
                            returnKeyType="done"
                            style={styles.input}
                          />
                        </View>
                        <View style={styles.draftValCol}>
                          <Text style={styles.miniLabel}>HRV (MS)</Text>
                          <TextInput
                            value={editingMeasValue}
                            onChangeText={setEditingMeasValue}
                            keyboardType="decimal-pad"
                            style={styles.input}
                          />
                        </View>
                      </View>
                      <View style={styles.editMeasActions}>
                        <Pressable
                          onPress={() => setEditingMeasId(null)}
                          style={styles.confirmCancelBtn}>
                          <Text style={styles.confirmCancelText}>Abbrechen</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            void handleUpdateMeasurement();
                          }}
                          style={styles.saveSmallBtn}>
                          <Text style={styles.saveSmallText}>Speichern</Text>
                        </Pressable>
                      </View>
                    </View>
                  );
                }

                return (
                  <View key={m.id} style={styles.savedRow}>
                    <View style={styles.savedLeft}>
                      <Text style={styles.savedTime}>{m.measured_time}</Text>
                      <Text style={styles.savedValue}>{formatHrvMs(m.rmssd_ms)} ms</Text>
                      <Text style={styles.savedSource} numberOfLines={1}>
                        {m.source}
                      </Text>
                    </View>
                    <View style={styles.savedActions}>
                      <Pressable
                        onPress={() => handleStartEditMeasurement(m)}
                        style={styles.iconActionBtn}>
                        <Text style={styles.editLink}>Bearbeiten</Text>
                      </Pressable>
                      <Pressable
                        onPress={() =>
                          requestDelete({
                            kind: 'measurement',
                            id: m.id,
                            label: `Messung ${m.measured_time} (${formatHrvMs(m.rmssd_ms)} ms)`,
                          })
                        }
                        style={styles.iconActionBtn}>
                        <Text style={styles.deleteLink}>Löschen</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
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
  modalEyebrow: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.3,
    color: FitnessColors.recoveryGreen,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    marginTop: 2,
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
    paddingBottom: 44,
    gap: FitnessSpacing.lg,
  },
  noticeBox: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderRadius: FitnessRadius.md,
    padding: 12,
    gap: 4,
  },
  noticeTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryYellow,
  },
  noticeText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textPrimary,
  },
  modeSwitcher: {
    flexDirection: 'row',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 4,
    gap: 4,
  },
  modeTab: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: FitnessRadius.md,
    alignItems: 'center',
  },
  modeTabActive: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  modeTabText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  modeTabTextActive: {
    color: FitnessColors.textPrimary,
  },
  fieldBlock: {
    gap: 7,
  },
  fieldLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  fieldLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: FitnessColors.textMuted,
  },
  dateQuickRow: {
    flexDirection: 'row',
    gap: 6,
  },
  dateQuickBtn: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  dateQuickText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  sourceChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  sourceChip: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  sourceChipActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  sourceChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  sourceChipTextActive: {
    color: FitnessColors.recoveryGreen,
    fontWeight: '700',
  },
  input: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: FitnessColors.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  sectionBox: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 12,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  sectionHint: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  valueInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  valueInput: {
    flex: 1,
    fontSize: 22,
    fontWeight: '800',
  },
  unitLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  deleteBtn: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.recoveryRed,
  },
  draftList: {
    gap: 10,
  },
  draftRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
  },
  draftTimeCol: {
    flex: 1,
    gap: 4,
  },
  draftValCol: {
    flex: 1.2,
    gap: 4,
  },
  miniLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  removeRowBtn: {
    paddingBottom: 11,
  },
  addRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: FitnessRadius.md,
    backgroundColor: FitnessColors.surfaceElevated,
  },
  addRowText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
  },
  errorBox: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    padding: 11,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.recoveryRed,
  },
  successBox: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderRadius: FitnessRadius.md,
    padding: 11,
  },
  successText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.recoveryGreen,
  },
  confirmBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    padding: 12,
    gap: 10,
  },
  confirmTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  confirmCancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: FitnessRadius.sm,
    backgroundColor: FitnessColors.surface,
  },
  confirmCancelText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  confirmDeleteBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: FitnessRadius.sm,
    backgroundColor: FitnessColors.recoveryRed,
  },
  confirmDeleteText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  savedSection: {
    gap: 8,
  },
  savedTitle: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
  },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  savedLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  savedTime: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
    width: 42,
  },
  savedValue: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  savedSource: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    flexShrink: 1,
  },
  savedActions: {
    flexDirection: 'row',
    gap: 10,
  },
  iconActionBtn: {
    paddingVertical: 4,
  },
  editLink: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  deleteLink: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.recoveryRed,
  },
  editMeasBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    padding: 12,
    gap: 10,
  },
  editMeasActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  saveSmallBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: FitnessRadius.sm,
    backgroundColor: FitnessColors.recoveryGreen,
  },
  saveSmallText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  pressed: {
    opacity: 0.78,
  },
}));
