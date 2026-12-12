import { SymbolView } from 'expo-symbols';
import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import { StrengthWorkoutCard } from '@/components/strength/strength-workout-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { StrengthOverviewSummary } from '@/data/strength-viewmodel';
import type { MergedStrengthEntry } from '@/types/strength';
import { createThemedStyles } from '@/context/theme-context';

interface StrengthOverviewSectionProps {
  entries: readonly MergedStrengthEntry[];
  summary: StrengthOverviewSummary;
  periodBadge: string;
  isLoading: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  onStartWorkout: () => void;
  onOpenLibrary: () => void;
  onOpenTemplates: () => void;
  onPressEntry: (entry: MergedStrengthEntry) => void;
}

export function StrengthOverviewSection({
  entries,
  summary,
  periodBadge,
  isLoading,
  errorMessage,
  onRetry,
  onStartWorkout,
  onOpenLibrary,
  onOpenTemplates,
  onPressEntry,
}: StrengthOverviewSectionProps) {
  const styles = useStyles();
  return (
    <View style={styles.root}>
      {/* KPI-Karte fuer Krafttraining */}
      <DashboardCard
        title="Krafttraining-Übersicht"
        accentColor={FitnessColors.recoveryGreen}
        badgeText={periodBadge}
        badgeColor={FitnessColors.recoveryGreen}
        badgeBackground={FitnessColors.recoveryGreenSoft}>
        <View style={styles.kpiGrid}>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>EINHEITEN</Text>
            <Text style={styles.kpiValue}>{summary.count}</Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>TRAININGSDAUER</Text>
            <Text
              style={[
                styles.kpiValue,
                summary.durationText === '—' && styles.mutedValue,
              ]}>
              {summary.durationText}
            </Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>STRAVA / MANUELL</Text>
            <Text style={styles.kpiValue}>
              {summary.stravaCount} / {summary.manualCount}
            </Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiLabel}>MIT ÜBUNGSDETAILS</Text>
            <Text
              style={[
                styles.kpiValue,
                summary.enrichedCount + summary.manualCount + summary.detachedCount > 0 && {
                  color: FitnessColors.recoveryGreen,
                },
              ]}>
              {summary.enrichedCount + summary.manualCount + summary.detachedCount}
            </Text>
          </View>
        </View>

        {/* Primaere Aktion: Krafttraining starten */}
        <Pressable
          onPress={onStartWorkout}
          style={({ pressed }) => [styles.startButton, pressed && styles.pressed]}>
          <SymbolView
            name={{ ios: 'plus.circle.fill', android: 'add_circle', web: 'add_circle' }}
            size={16}
            tintColor={FitnessColors.background}
          />
          <Text style={styles.startButtonText}>Krafttraining starten</Text>
        </Pressable>

        {/* Schnellzugriff: Uebungsbibliothek & Trainingsvorlagen */}
        <View style={styles.quickLinksRow}>
          <Pressable
            onPress={onOpenLibrary}
            style={({ pressed }) => [styles.quickLinkCard, pressed && styles.pressed]}>
            <Text style={styles.quickLinkTitle}>Übungsbibliothek</Text>
            <Text style={styles.quickLinkSub}>35 System- & eigene Übungen</Text>
          </Pressable>
          <Pressable
            onPress={onOpenTemplates}
            style={({ pressed }) => [styles.quickLinkCard, pressed && styles.pressed]}>
            <Text style={styles.quickLinkTitle}>Trainingsvorlagen</Text>
            <Text style={styles.quickLinkSub}>Eigene Pläne & Ziel-Sätze</Text>
          </Pressable>
        </View>
      </DashboardCard>

      {/* Liste der gemergten Krafttrainings */}
      <View style={styles.listHeader}>
        <Text style={styles.sectionTitle}>KRAFTTRAININGS</Text>
        <Text style={styles.sectionCount}>
          {entries.length} {entries.length === 1 ? 'Einheit' : 'Einheiten'}
        </Text>
      </View>

      {isLoading ? (
        <View style={styles.stateCard}>
          <ActivityIndicator color={FitnessColors.recoveryGreen} />
          <Text style={styles.stateText}>Lade Krafttrainings…</Text>
        </View>
      ) : errorMessage ? (
        <View style={styles.errorCard}>
          <Text style={styles.errorTitle}>Krafttrainings konnten nicht geladen werden</Text>
          <Text style={styles.stateText}>{errorMessage}</Text>
          <Pressable
            onPress={onRetry}
            style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}>
            <Text style={styles.retryBtnText}>Erneut versuchen</Text>
          </Pressable>
        </View>
      ) : entries.length === 0 ? (
        <View style={styles.stateCard}>
          <Text style={styles.stateTitle}>Noch keine Krafttrainings vorhanden</Text>
          <Text style={styles.stateText}>
            Starte oben ein manuelles Krafttraining, nutze eine Vorlage oder ergänze deine
            importierten Strava-Einheiten mit Übungen und Sätzen.
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {entries.map((entry) => (
            <StrengthWorkoutCard
              key={entry.id}
              entry={entry}
              onPress={onPressEntry}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  root: {
    gap: FitnessSpacing.md,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  kpiLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  kpiValue: {
    fontSize: 16,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  mutedValue: {
    color: FitnessColors.textMuted,
  },
  startButton: {
    marginTop: 12,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.pill,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  startButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  quickLinksRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  quickLinkCard: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 12,
    gap: 3,
  },
  quickLinkTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  quickLinkSub: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: FitnessColors.textMuted,
  },
  sectionCount: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  list: {
    gap: 10,
  },
  stateCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.xl,
    padding: 22,
    alignItems: 'center',
    gap: 8,
  },
  errorCard: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    borderRadius: FitnessRadius.xl,
    padding: 22,
    alignItems: 'center',
    gap: 8,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
    textAlign: 'center',
  },
  stateTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    textAlign: 'center',
  },
  stateText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 4,
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 14,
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
