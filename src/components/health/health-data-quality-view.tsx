import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type {
  HealthDataQualityViewData,
  HealthSyncFreshnessStatus,
} from '@/data/health-center-analytics';
import type { HealthTimeWindow } from '@/data/health-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

const WINDOWS: readonly HealthTimeWindow[] = [7, 30, 90] as const;

interface HealthDataQualityViewProps {
  data: HealthDataQualityViewData;
  onChangeWindow: (next: HealthTimeWindow) => void;
}

function getFreshnessColors(status: HealthSyncFreshnessStatus) {
  if (status === 'aktuell') {
    return {
      bg: FitnessColors.recoveryGreenSoft,
      border: FitnessColors.recoveryGreenBorder,
      text: FitnessColors.recoveryGreen,
    };
  }
  if (status === 'verzoegert') {
    return {
      bg: FitnessColors.recoveryYellowSoft,
      border: 'rgba(245, 183, 49, 0.35)',
      text: FitnessColors.recoveryYellow,
    };
  }
  if (status === 'veraltet') {
    return {
      bg: FitnessColors.recoveryRedSoft,
      border: 'rgba(255, 77, 94, 0.35)',
      text: FitnessColors.recoveryRed,
    };
  }
  return {
    bg: FitnessColors.surfaceElevated,
    border: FitnessColors.border,
    text: FitnessColors.textSecondary,
  };
}

function getCoverageBarColor(pct: number): string {
  if (pct >= 80) return FitnessColors.recoveryGreen;
  if (pct >= 40) return FitnessColors.recoveryYellow;
  return FitnessColors.textMuted;
}

export function HealthDataQualityView({
  data,
  onChangeWindow,
}: HealthDataQualityViewProps) {
  const styles = useStyles();
  const freshnessColors = getFreshnessColors(data.syncStatus.status);

  return (
    <View style={styles.container}>
      {/* Kopfzeile mit Zeitraum-Umschalter */}
      <View style={styles.toolbarRow}>
        <View style={styles.sourceNote}>
          <SymbolView
            name={{ ios: 'checkmark.shield.fill', android: 'verified_user', web: 'verified_user' }}
            size={13}
            tintColor={FitnessColors.recoveryGreen}
          />
          <Text style={styles.sourceNoteText} numberOfLines={1}>
            Datenqualität &amp; Quellen
          </Text>
        </View>

        <View style={styles.windowRow}>
          {WINDOWS.map((w) => {
            const active = data.windowDays === w;
            return (
              <Pressable
                key={w}
                onPress={() => onChangeWindow(w)}
                style={({ pressed }) => [
                  styles.windowPill,
                  active && styles.windowPillActive,
                  pressed && styles.pressed,
                ]}>
                <Text
                  style={[
                    styles.windowPillText,
                    active && styles.windowPillTextActive,
                  ]}>
                  {w}T
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* 1. Synchronisationsstatus & Aktualitaet */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.titleRow}>
            <View style={[styles.accentBar, { backgroundColor: freshnessColors.text }]} />
            <Text style={styles.cardTitle}>SYNCHRONISATIONSSTATUS</Text>
          </View>
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: freshnessColors.bg,
                borderColor: freshnessColors.border,
              },
            ]}>
            <Text style={[styles.statusPillText, { color: freshnessColors.text }]}>
              {data.syncStatus.statusLabel.toUpperCase()}
            </Text>
          </View>
        </View>

        <View style={styles.syncGrid}>
          <View style={styles.syncTile}>
            <Text style={styles.microLabel}>LETZTER AMAZFIT-SYNC</Text>
            <Text
              style={[
                styles.syncValue,
                !data.syncStatus.hasValidTimestamp && styles.mutedText,
              ]}>
              {data.syncStatus.lastAmazfitRecordedLabel}
            </Text>
          </View>

          <View style={styles.syncMetaRow}>
            <View style={styles.syncMiniTile}>
              <Text style={styles.microLabel}>ALTER</Text>
              <Text
                style={[
                  styles.syncMiniValue,
                  data.syncStatus.ageMinutes === null && styles.mutedText,
                ]}>
                {data.syncStatus.ageLabel}
              </Text>
            </View>
            <View style={styles.syncMiniTile}>
              <Text style={styles.microLabel}>SNAPSHOTS</Text>
              <Text style={styles.syncMiniValue}>{data.syncStatus.totalSnapshots}</Text>
            </View>
            <View style={styles.syncMiniTile}>
              <Text style={styles.microLabel}>AMAZFIT-TAGE</Text>
              <Text style={styles.syncMiniValue}>{data.sources.amazfit.totalDays}</Text>
            </View>
          </View>
        </View>
      </View>

      {/* 2. Datenquellen (strikt getrennt) */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.titleRow}>
            <View style={[styles.accentBar, { backgroundColor: FitnessColors.recoveryGreen }]} />
            <Text style={styles.cardTitle}>DATENQUELLEN</Text>
          </View>
          <Text style={styles.mutedSmall}>Strikt getrennt</Text>
        </View>

        <View style={styles.sourceList}>
          <View style={styles.sourceRow}>
            <View style={styles.sourceLeft}>
              <Text style={styles.sourceName}>{data.sources.amazfit.name}</Text>
              <Text style={styles.sourceSub}>
                {data.sources.amazfit.active
                  ? `${data.sources.amazfit.totalDays} erfasste Gesundheitstage`
                  : 'Noch keine Amazfit-Gesundheitsdaten'}
              </Text>
            </View>
            <View
              style={[
                styles.dotBadge,
                data.sources.amazfit.active ? styles.dotBadgeActive : styles.dotBadgeInactive,
              ]}>
              <Text
                style={[
                  styles.dotBadgeText,
                  data.sources.amazfit.active && { color: FitnessColors.recoveryGreen },
                ]}>
                {data.sources.amazfit.active ? 'AKTIV' : 'LEER'}
              </Text>
            </View>
          </View>

          <View style={styles.sourceRow}>
            <View style={styles.sourceLeft}>
              <Text style={styles.sourceName}>{data.sources.manualHrv.name}</Text>
              <Text style={styles.sourceSub}>
                {data.sources.manualHrv.active
                  ? `${data.sources.manualHrv.totalDays} manuell dokumentierte HRV-Tage`
                  : 'Keine manuellen HRV-Einträge vorhanden'}
              </Text>
            </View>
            <View
              style={[
                styles.dotBadge,
                data.sources.manualHrv.active ? styles.dotBadgeManual : styles.dotBadgeInactive,
              ]}>
              <Text
                style={[
                  styles.dotBadgeText,
                  data.sources.manualHrv.active && { color: FitnessColors.recoveryYellow },
                ]}>
                {data.sources.manualHrv.active ? 'MANUELL' : 'LEER'}
              </Text>
            </View>
          </View>

          <View style={styles.sourceRow}>
            <View style={styles.sourceLeft}>
              <Text style={styles.sourceName}>{data.sources.strava.name}</Text>
              <Text style={styles.sourceSub}>
                {data.sources.strava.stravaOnlyRowsExcluded > 0
                  ? `${data.sources.strava.stravaOnlyRowsExcluded} Strava-only-Tage bewusst aus Amazfit-Metriken ausgeschlossen`
                  : data.sources.strava.activitiesCount > 0
                    ? `${data.sources.strava.activitiesCount} importierte Trainings (getrennt von Vitalwerten)`
                    : 'Keine Strava-only-Zeilen in Gesundheitsdaten'}
              </Text>
            </View>
            <View style={[styles.dotBadge, styles.dotBadgeBlue]}>
              <Text style={[styles.dotBadgeText, { color: FitnessColors.trainingBlue }]}>
                GETRENNT
              </Text>
            </View>
          </View>
        </View>
      </View>

      {/* 3. Datenabdeckung (7T / 30T / 90T) */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.titleRow}>
            <View style={[styles.accentBar, { backgroundColor: FitnessColors.trainingBlue }]} />
            <Text style={styles.cardTitle}>DATENABDECKUNG ({data.windowDays} TAGE)</Text>
          </View>
          <Text style={styles.mutedSmall}>Ohne Null-Ersatz</Text>
        </View>

        <View style={styles.coverageList}>
          {data.coverage.metrics.map((metric) => {
            const barColor = getCoverageBarColor(metric.coveragePct);
            return (
              <View key={metric.key} style={styles.coverageRow}>
                <View style={styles.coverageTop}>
                  <View style={styles.coverageLabelWrap}>
                    <Text style={styles.coverageLabel}>{metric.label}</Text>
                    <Text style={styles.coverageSource}>{metric.sourceLabel}</Text>
                  </View>
                  <Text style={styles.coverageCount}>
                    {metric.validDays}/{metric.expectedDays} T. ({metric.coveragePct} %)
                  </Text>
                </View>

                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${metric.coveragePct > 0 ? Math.max(4, metric.coveragePct) : 0}%`,
                        backgroundColor: barColor,
                      },
                    ]}
                  />
                </View>
              </View>
            );
          })}
        </View>
      </View>

      {/* 4. Fehlende Messfelder & Hinweise */}
      {data.diagnostics.missingFieldsSummary.length > 0 && (
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.titleRow}>
              <View
                style={[styles.accentBar, { backgroundColor: FitnessColors.recoveryYellow }]}
              />
              <Text style={styles.cardTitle}>FEHLENDE MESSFELDER ({data.windowDays}T)</Text>
            </View>
          </View>

          <Text style={styles.noteDesc}>
            Auf den erfassten Amazfit-Tagen waren folgende Einzelfelder nicht oder nur teilweise
            vorhanden und werden daher bewusst nicht geschätzt:
          </Text>

          <View style={styles.missingList}>
            {data.diagnostics.missingFieldsSummary.map((field) => (
              <View key={field.fieldKey} style={styles.missingRow}>
                <Text style={styles.missingLabel}>{field.label}</Text>
                <Text style={styles.missingValue}>
                  {field.presentDays}/{field.totalAmazfitDays} T. vorhanden ({field.missingDays}{' '}
                  fehlend)
                </Text>
              </View>
            ))}
          </View>
        </View>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  container: {
    gap: FitnessSpacing.md + 2,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sourceNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  sourceNoteText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  windowRow: {
    flexDirection: 'row',
    gap: 4,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    padding: 3,
  },
  windowPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: FitnessRadius.pill,
  },
  windowPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  windowPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  windowPillTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  card: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.lg,
    gap: FitnessSpacing.md,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  accentBar: {
    width: 3,
    height: 13,
    borderRadius: 2,
  },
  cardTitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.3,
    color: FitnessColors.textPrimary,
  },
  mutedSmall: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  statusPill: {
    borderWidth: 1,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  statusPillText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  syncGrid: {
    gap: 10,
  },
  syncTile: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 12,
    gap: 3,
  },
  syncValue: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  syncMetaRow: {
    flexDirection: 'row',
    gap: 8,
  },
  syncMiniTile: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  syncMiniValue: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  microLabel: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  mutedText: {
    color: FitnessColors.textMuted,
  },
  sourceList: {
    gap: 8,
  },
  sourceRow: {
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
  sourceLeft: {
    flex: 1,
    gap: 2,
  },
  sourceName: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  sourceSub: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  dotBadge: {
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  dotBadgeActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  dotBadgeManual: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderColor: 'rgba(245, 183, 49, 0.35)',
  },
  dotBadgeBlue: {
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderColor: 'rgba(56, 189, 248, 0.32)',
  },
  dotBadgeInactive: {
    backgroundColor: FitnessColors.surface,
    borderColor: FitnessColors.border,
  },
  dotBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: FitnessColors.textMuted,
  },
  coverageList: {
    gap: 11,
  },
  coverageRow: {
    gap: 5,
  },
  coverageTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  coverageLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  coverageLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  coverageSource: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  coverageCount: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    height: 7,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surfaceElevated,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: FitnessRadius.pill,
  },
  noteDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  missingList: {
    gap: 6,
  },
  missingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  missingLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  missingValue: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.76,
  },
}));
