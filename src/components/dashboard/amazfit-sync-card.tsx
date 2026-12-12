import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
} from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
} from '@/constants/fitness-theme';
import type { AmazfitSyncDisplayStatus } from '@/context/sync-context';
import type { AmazfitSyncSnapshotState } from '@/services/amazfit-sync';
import {
  formatRelativeAgeDe,
  formatSyncStatusTime,
} from '@/services/sync-manager';
import { createThemedStyles } from '@/context/theme-context';

interface AmazfitSyncCardProps {
  syncStatus: AmazfitSyncDisplayStatus;
  stepIndex: number;
  stepLabel: string | null;
  waitSecondsLeft: number;
  state: AmazfitSyncSnapshotState | null;
  errorMessage: string | null;
  coachNotice: string | null;
  isSyncing: boolean;
  onSyncNow: () => void;
  onWaitForWatch: () => void;
  onCancelWait: () => void;
}

function formatClockTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatShortDateDe(dateIso: string | null): string {
  if (!dateIso) return '–';
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}.${parts[1]}.`;
}

export function AmazfitSyncCard({
  syncStatus,
  stepIndex,
  stepLabel,
  waitSecondsLeft,
  state,
  errorMessage,
  coachNotice,
  isSyncing,
  onSyncNow,
  onWaitForWatch,
  onCancelWait,
}: AmazfitSyncCardProps) {
  const styles = useStyles();
  const [expanded, setExpanded] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  const connectionState = state?.connectionState ?? 'no_data';
  const isStale24h = Boolean(state?.isStale24h);
  const isNoData = !state || connectionState === 'no_data';
  const coverage = state?.coverage ?? null;

  const badge = (() => {
    if (syncStatus === 'waiting_watch') {
      return {
        text: `WARTE (${waitSecondsLeft}s)`,
        color: FitnessColors.trainingBlue,
        bg: FitnessColors.trainingBlueSoft,
      };
    }
    if (isSyncing) {
      return {
        text: 'SYNCHRONISIERT…',
        color: FitnessColors.trainingBlue,
        bg: FitnessColors.trainingBlueSoft,
      };
    }
    if (syncStatus === 'error') {
      return {
        text: 'SYNC-FEHLER',
        color: FitnessColors.recoveryRed,
        bg: FitnessColors.recoveryRedSoft,
      };
    }
    if (syncStatus === 'new_data') {
      return {
        text: 'NEUE DATEN',
        color: FitnessColors.recoveryGreen,
        bg: FitnessColors.recoveryGreenSoft,
      };
    }
    if (isStale24h) {
      return {
        text: '> 24 STD. ALT',
        color: FitnessColors.recoveryRed,
        bg: FitnessColors.recoveryRedSoft,
      };
    }
    if (connectionState === 'due') {
      return {
        text: 'SYNC EMPFOHLEN',
        color: FitnessColors.recoveryYellow,
        bg: FitnessColors.recoveryYellowSoft,
      };
    }
    if (connectionState === 'fresh') {
      return {
        text: 'AKTUELL',
        color: FitnessColors.recoveryGreen,
        bg: FitnessColors.recoveryGreenSoft,
      };
    }
    return {
      text: 'KEIN UPLOAD',
      color: FitnessColors.textSecondary,
      bg: FitnessColors.surfaceElevated,
    };
  })();

  const todayTimesFormatted =
    state && state.todayUploadTimestamps.length > 0
      ? state.todayUploadTimestamps
          .map(formatClockTime)
          .filter(Boolean)
          .join(' · ')
      : null;

  const todaySummaryText = (() => {
    if (!state || state.todaySnapshotCount === 0) {
      return 'Heute noch kein Upload';
    }
    const word = state.todaySnapshotCount === 1 ? 'Upload' : 'Uploads';
    return todayTimesFormatted
      ? `${state.todaySnapshotCount} ${word} (${todayTimesFormatted})`
      : `${state.todaySnapshotCount} ${word} heute`;
  })();

  const compactStatusLine = (() => {
    if (syncStatus === 'waiting_watch') {
      return `Warte auf Uhr (${waitSecondsLeft}s)…`;
    }
    if (isSyncing) {
      return stepLabel ?? 'Synchronisierung läuft…';
    }
    if (state?.lastUploadedAt) {
      return `Letzter Sync: ${formatRelativeAgeDe(state.lastUploadedAt)}`;
    }
    return 'Noch kein Amazfit-Upload erkannt';
  })();

  const progressRatio = Math.max(0, Math.min(1, stepIndex / 4));

  return (
    <View style={styles.container}>
      {/* Kompakte Hauptzeile: Status + direkter Sync-Button + Aufklappen */}
      <View style={styles.compactRow}>
        <Pressable
          onPress={() => setExpanded((prev) => !prev)}
          style={({ pressed }) => [styles.compactLeft, pressed && styles.pressed]}>
          <View
            style={[
              styles.watchIconBox,
              connectionState === 'fresh' && styles.watchIconBoxFresh,
              (isStale24h || syncStatus === 'error') && styles.watchIconBoxAlert,
            ]}>
            <SymbolView
              name={{ ios: 'applewatch', android: 'watch', web: 'watch' }}
              size={15}
              tintColor={
                isStale24h || syncStatus === 'error'
                  ? FitnessColors.recoveryRed
                  : connectionState === 'fresh'
                    ? FitnessColors.recoveryGreen
                    : FitnessColors.trainingBlue
              }
            />
          </View>

          <View style={styles.compactMeta}>
            <View style={styles.compactTitleRow}>
              <Text style={styles.compactTitle} numberOfLines={1}>
                Amazfit Balance 2
              </Text>
              <View style={[styles.statusPill, { backgroundColor: badge.bg }]}>
                <Text style={[styles.statusPillText, { color: badge.color }]}>
                  {badge.text}
                </Text>
              </View>
            </View>
            <Text style={styles.compactSub} numberOfLines={1}>
              {compactStatusLine}
            </Text>
          </View>
        </Pressable>

        <View style={styles.compactActions}>
          {syncStatus === 'waiting_watch' ? (
            <Pressable
              onPress={onCancelWait}
              accessibilityRole="button"
              style={({ pressed }) => [styles.cancelChip, pressed && styles.pressed]}>
              <Text style={styles.cancelChipText}>Stopp</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={onSyncNow}
              disabled={isSyncing}
              accessibilityRole="button"
              accessibilityLabel="Jetzt synchronisieren"
              style={({ pressed }) => [
                styles.syncChip,
                (pressed || isSyncing) && styles.pressed,
              ]}>
              {isSyncing ? (
                <ActivityIndicator size="small" color={FitnessColors.background} />
              ) : (
                <SymbolView
                  name={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
                  size={12}
                  tintColor={FitnessColors.background}
                />
              )}
              <Text style={styles.syncChipText}>
                {isSyncing ? 'Prüfe' : 'Sync'}
              </Text>
            </Pressable>
          )}

          <Pressable
            onPress={() => setExpanded((prev) => !prev)}
            accessibilityLabel="Amazfit-Details umschalten"
            style={({ pressed }) => [styles.expandBtn, pressed && styles.pressed]}>
            <SymbolView
              name={{
                ios: expanded ? 'chevron.up' : 'chevron.down',
                android: expanded ? 'expand_less' : 'expand_more',
                web: expanded ? 'expand_less' : 'expand_more',
              }}
              size={13}
              tintColor={FitnessColors.textSecondary}
            />
          </Pressable>
        </View>
      </View>

      {/* Aktiver 4-Stufen-Fortschritt */}
      {isSyncing && (
        <View style={styles.progressBox}>
          <View style={styles.progressTopRow}>
            <Text style={styles.progressStepBadge}>
              SCHRITT {Math.max(1, stepIndex)} / 4
            </Text>
            {syncStatus === 'waiting_watch' && waitSecondsLeft > 0 && (
              <Text style={styles.countdownText}>noch {waitSecondsLeft} Sek.</Text>
            )}
          </View>
          <Text style={styles.progressLabel}>
            {stepLabel ?? 'Synchronisierung läuft…'}
          </Text>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${Math.max(12, Math.round(progressRatio * 100))}%` },
              ]}
            />
          </View>
        </View>
      )}

      {/* Warnhinweis, wenn Daten > 24 Stunden alt sind */}
      {isStale24h && !isSyncing && (
        <View style={styles.staleBanner}>
          <SymbolView
            name={{
              ios: 'exclamationmark.triangle.fill',
              android: 'warning',
              web: 'warning',
            }}
            size={14}
            tintColor={FitnessColors.recoveryRed}
          />
          <Text style={styles.staleDesc}>
            Letzter Amazfit-Upload {formatRelativeAgeDe(state?.lastUploadedAt)}. Kurz Zepp-App
            öffnen, auf der Uhr synchronisieren und oben auf „Sync“ tippen.
          </Text>
        </View>
      )}

      {/* Erfolgsmeldung nach neu erkanntem Upload */}
      {syncStatus === 'new_data' && !isSyncing && (
        <View style={styles.successBox}>
          <SymbolView
            name={{
              ios: 'checkmark.circle.fill',
              android: 'check_circle',
              web: 'check_circle',
            }}
            size={14}
            tintColor={FitnessColors.recoveryGreen}
          />
          <Text style={styles.successText}>
            Neue Amazfit-Daten übernommen ({coverage?.transferredCount ?? 0}/
            {coverage?.totalSupportedCount ?? 7} Sensorgruppen · Stand{' '}
            {formatShortDateDe(state?.latestMetricDate ?? null)}).
          </Text>
        </View>
      )}

      {/* Coach-Rueckmeldung */}
      {coachNotice && !isSyncing && (
        <Pressable
          onPress={() => router.navigate('/coach')}
          style={({ pressed }) => [styles.coachNoticeBox, pressed && styles.pressed]}>
          <SymbolView
            name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
            size={13}
            tintColor={FitnessColors.coachViolet}
          />
          <Text style={styles.coachNoticeText}>{coachNotice}</Text>
          <SymbolView
            name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
            size={12}
            tintColor={FitnessColors.coachViolet}
          />
        </Pressable>
      )}

      {/* Hinweis bei manuellem Check ohne neuen Upload */}
      {syncStatus === 'no_new_data' && !isSyncing && (
        <View style={styles.infoBox}>
          <Text style={styles.infoTitle}>Noch kein neuer Upload der Balance 2 gefunden</Text>
          <Text style={styles.infoDesc}>
            1. Offizielle Zepp-App am iPhone kurz öffnen.{'\n'}
            2. Auf der Balance 2 „My Performance Sync“ → Synchronisieren starten.{'\n'}
            3. Hier auf „Auf Uhr warten“ oder „Sync“ tippen.
          </Text>
        </View>
      )}

      {/* Fehlerbox */}
      {syncStatus === 'error' && errorMessage && !isSyncing && (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>Amazfit-Abgleich fehlgeschlagen</Text>
          <Text style={styles.errorText}>{errorMessage}</Text>
        </View>
      )}

      {/* Einklappbare erweiterte Sync-Steuerung & Details */}
      {expanded && (
        <View style={styles.expandedArea}>
          <View style={styles.metaRow}>
            <View style={styles.metaCol}>
              <Text style={styles.metaLabel}>LETZTER UPLOAD</Text>
              <Text style={styles.metaValue} numberOfLines={1}>
                {state?.lastUploadedAt
                  ? formatSyncStatusTime(state.lastUploadedAt)
                  : 'Noch kein Upload'}
              </Text>
            </View>
            <View style={styles.metaCol}>
              <Text style={styles.metaLabel}>HEUTE</Text>
              <Text style={styles.metaValue} numberOfLines={1}>
                {todaySummaryText}
              </Text>
            </View>
          </View>

          <View style={styles.expandedActions}>
            <Pressable
              onPress={onWaitForWatch}
              disabled={isSyncing}
              style={({ pressed }) => [
                styles.secondaryButton,
                (pressed || isSyncing) && styles.pressed,
              ]}>
              <SymbolView
                name={{
                  ios: 'dot.radiowaves.left.and.right',
                  android: 'sensors',
                  web: 'sensors',
                }}
                size={13}
                tintColor={FitnessColors.trainingBlue}
              />
              <Text style={styles.secondaryButtonText}>Auf Uhr warten (30s)</Text>
            </Pressable>

            <Pressable
              onPress={() => setShowDetails((prev) => !prev)}
              style={({ pressed }) => [styles.togglePill, pressed && styles.pressed]}>
              <Text style={styles.togglePillText}>
                {coverage
                  ? `Abdeckung ${coverage.transferredCount}/${coverage.totalSupportedCount}`
                  : 'Abdeckung'}
              </Text>
              {coverage && coverage.missingGroups.length > 0 && !isNoData && (
                <View style={styles.missingDot} />
              )}
            </Pressable>

            <Pressable
              onPress={() => setShowGuide((prev) => !prev)}
              style={({ pressed }) => [styles.togglePill, pressed && styles.pressed]}>
              <Text style={styles.togglePillText}>Ablauf</Text>
            </Pressable>
          </View>

          {showDetails && coverage && (
            <View style={styles.detailsContainer}>
              <Text style={styles.detailsSectionTitle}>
                ÜBERTRAGENE DATEN ({formatShortDateDe(coverage.metricDate)})
              </Text>
              <View style={styles.groupList}>
                {coverage.groups.map((group) => (
                  <View key={group.key} style={styles.groupRow}>
                    <View style={styles.groupLeft}>
                      <View
                        style={[
                          styles.groupDot,
                          {
                            backgroundColor: group.transferred
                              ? FitnessColors.recoveryGreen
                              : FitnessColors.recoveryYellow,
                          },
                        ]}
                      />
                      <View style={styles.groupTextWrap}>
                        <Text style={styles.groupLabel}>{group.label}</Text>
                        {group.missingNote && (
                          <Text style={styles.groupMissingNote}>{group.missingNote}</Text>
                        )}
                      </View>
                    </View>
                    <Text
                      style={[
                        styles.groupValue,
                        !group.transferred && styles.groupValueMissing,
                      ]}
                      numberOfLines={1}>
                      {group.transferred ? group.valueSummary : 'Fehlt'}
                    </Text>
                  </View>
                ))}
              </View>

              {coverage.unsupportedMetrics.length > 0 && (
                <View style={styles.unsupportedSection}>
                  <Text style={styles.detailsSectionTitle}>
                    TECHNISCH NICHT UNTERSTÜTZT
                  </Text>
                  {coverage.unsupportedMetrics.map((item) => (
                    <View key={item.key} style={styles.unsupportedRow}>
                      <Text style={styles.unsupportedLabel}>{item.label}</Text>
                      <Text style={styles.unsupportedReason}>{item.reason}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}

          {showGuide && (
            <View style={styles.guideBox}>
              <Text style={styles.detailsSectionTitle}>
                MORGEN- &amp; ABEND-ROUTINE (2× TÄGLICH)
              </Text>
              <Text style={styles.guideStep}>
                1. Offizielle Zepp-App (iPhone) kurz öffnen.
              </Text>
              <Text style={styles.guideStep}>
                2. Auf der Amazfit Balance 2 „My Performance Sync“ → Synchronisieren starten.
              </Text>
              <Text style={styles.guideStep}>
                3. Hier in My Performance auf „Sync“ tippen.
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  container: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  compactLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  watchIconBox: {
    width: 32,
    height: 32,
    borderRadius: FitnessRadius.sm,
    backgroundColor: FitnessColors.trainingBlueSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  watchIconBoxFresh: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
  },
  watchIconBoxAlert: {
    backgroundColor: FitnessColors.recoveryRedSoft,
  },
  compactMeta: {
    flex: 1,
    gap: 2,
  },
  compactTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  compactTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  statusPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: FitnessRadius.pill,
  },
  statusPillText: {
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  compactSub: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  compactActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  syncChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: FitnessColors.recoveryGreen,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: FitnessRadius.pill,
  },
  syncChipText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  cancelChip: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: FitnessRadius.pill,
  },
  cancelChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.recoveryRed,
  },
  expandBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: FitnessColors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.75,
  },
  progressBox: {
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 5,
  },
  progressTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  progressStepBadge: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: FitnessColors.trainingBlue,
  },
  countdownText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
    fontVariant: ['tabular-nums'],
  },
  progressLabel: {
    fontSize: 11,
    color: FitnessColors.textPrimary,
  },
  progressTrack: {
    height: 4,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surface,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.trainingBlue,
  },
  staleBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    padding: 10,
  },
  staleDesc: {
    flex: 1,
    fontSize: 11,
    lineHeight: 15,
    color: FitnessColors.textPrimary,
  },
  successBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  successText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.recoveryGreen,
  },
  coachNoticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: FitnessColors.coachVioletSoft,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  coachNoticeText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.coachViolet,
  },
  infoBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 4,
  },
  infoTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.recoveryYellow,
  },
  infoDesc: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  errorBox: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 3,
  },
  errorTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
  },
  errorText: {
    fontSize: 11,
    color: FitnessColors.textPrimary,
  },
  expandedArea: {
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    paddingTop: 10,
    gap: 10,
  },
  metaRow: {
    flexDirection: 'row',
    gap: 12,
  },
  metaCol: {
    flex: 1,
    gap: 2,
  },
  metaLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  metaValue: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  expandedActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  secondaryButtonText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  togglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  togglePillText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  missingDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: FitnessColors.recoveryYellow,
  },
  detailsContainer: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 8,
  },
  detailsSectionTitle: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  groupList: {
    gap: 6,
  },
  groupRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  groupLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
  },
  groupDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  groupTextWrap: {
    flex: 1,
  },
  groupLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textPrimary,
  },
  groupMissingNote: {
    fontSize: 10,
    color: FitnessColors.textMuted,
  },
  groupValue: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  groupValueMissing: {
    color: FitnessColors.recoveryYellow,
  },
  unsupportedSection: {
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    paddingTop: 8,
    gap: 4,
  },
  unsupportedRow: {
    gap: 1,
  },
  unsupportedLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  unsupportedReason: {
    fontSize: 10,
    color: FitnessColors.textMuted,
  },
  guideBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 4,
  },
  guideStep: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
}));
