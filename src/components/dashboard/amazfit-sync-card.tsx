import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { AmazfitSyncDisplayStatus } from '@/context/sync-context';
import type { AmazfitSyncSnapshotState } from '@/services/amazfit-sync';
import {
  formatRelativeAgeDe,
  formatSyncStatusTime,
} from '@/services/sync-manager';

import { DashboardCard } from './dashboard-card';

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
  const [showDetails, setShowDetails] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  const connectionState = state?.connectionState ?? 'no_data';
  const isStale24h = Boolean(state?.isStale24h);
  const isNoData = !state || connectionState === 'no_data';
  const coverage = state?.coverage ?? null;

  const badge = (() => {
    if (syncStatus === 'waiting_watch') {
      return {
        text: `WARTE AUF UHR (${waitSecondsLeft}s)`,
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
        text: 'VERALTET > 24 STD.',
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
      text: 'NOCH KEIN UPLOAD',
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

  const connectionSubtitle = (() => {
    if (syncStatus === 'waiting_watch') {
      return 'Wartet auf Datenpaket deiner Amazfit Balance 2 (über Zepp-App → Supabase)';
    }
    if (isStale24h && state?.lastUploadedAt) {
      return `Letzter Upload ${formatRelativeAgeDe(state.lastUploadedAt)} – bitte Uhr synchronisieren`;
    }
    if (connectionState === 'due' && state?.lastUploadedAt) {
      return `Letzter Upload ${formatRelativeAgeDe(state.lastUploadedAt)} – Morgen-/Abend-Sync fällig`;
    }
    if (connectionState === 'fresh' && state?.lastUploadedAt) {
      return `Zepp-OS-Upload aktiv · zuletzt ${formatRelativeAgeDe(state.lastUploadedAt)}`;
    }
    return 'Noch kein Amazfit-Upload in Supabase erkannt';
  })();

  const progressRatio = Math.max(0, Math.min(1, stepIndex / 4));

  return (
    <DashboardCard
      title="Amazfit Balance 2"
      badgeText={badge.text}
      badgeColor={badge.color}
      badgeBackground={badge.bg}>
      {/* Warnhinweis, wenn letzte Gesundheitsdaten aelter als 24 Stunden sind */}
      {isStale24h && !isSyncing && (
        <View style={styles.staleBanner}>
          <SymbolView
            name={{
              ios: 'exclamationmark.triangle.fill',
              android: 'warning',
              web: 'warning',
            }}
            size={15}
            tintColor={FitnessColors.recoveryRed}
          />
          <View style={styles.staleTextWrap}>
            <Text style={styles.staleTitle}>Gesundheitsdaten älter als 24 Stunden</Text>
            <Text style={styles.staleDesc}>
              Letzter Amazfit-Upload war {formatRelativeAgeDe(state?.lastUploadedAt)}. Öffne
              kurz die offizielle Zepp-App am iPhone, synchronisiere auf deiner Balance 2 und
              tippe hier auf „Jetzt synchronisieren“.
            </Text>
          </View>
        </View>
      )}

      {/* Verbindungs- & Sync-Status-Uebersicht (unabhaengig von Strava) */}
      <View style={styles.statusHeaderRow}>
        <View
          style={[
            styles.watchIconBox,
            connectionState === 'fresh' && styles.watchIconBoxFresh,
            (isStale24h || syncStatus === 'error') && styles.watchIconBoxAlert,
          ]}>
          <SymbolView
            name={{ ios: 'applewatch', android: 'watch', web: 'watch' }}
            size={18}
            tintColor={
              isStale24h || syncStatus === 'error'
                ? FitnessColors.recoveryRed
                : connectionState === 'fresh'
                  ? FitnessColors.recoveryGreen
                  : FitnessColors.trainingBlue
            }
          />
        </View>
        <View style={styles.statusTextWrap}>
          <Text style={styles.statusTitle}>Verbindung über Zepp-App → Supabase</Text>
          <Text style={styles.statusSub}>{connectionSubtitle}</Text>
        </View>
      </View>

      {/* Zwei kompakte Zeit-/Upload-Kacheln (getrennt von Strava) */}
      <View style={styles.metaGrid}>
        <View style={styles.metaTile}>
          <Text style={styles.metaLabel}>LETZTER AMAZFIT-SYNC</Text>
          <Text style={styles.metaValue} numberOfLines={1}>
            {state?.lastUploadedAt
              ? formatSyncStatusTime(state.lastUploadedAt)
              : 'Noch kein Upload'}
          </Text>
          <Text style={styles.metaSub}>
            {state?.lastUploadedAt
              ? formatRelativeAgeDe(state.lastUploadedAt)
              : 'Unabhängig von Strava'}
          </Text>
        </View>

        <View style={styles.metaTile}>
          <Text style={styles.metaLabel}>HEUTE ÜBERTRAGEN</Text>
          <Text style={styles.metaValue} numberOfLines={1}>
            {todaySummaryText}
          </Text>
          <Text style={styles.metaSub}>
            {coverage
              ? `${coverage.transferredCount}/${coverage.totalSupportedCount} Sensorgruppen (${formatShortDateDe(coverage.metricDate)})`
              : 'Morgen- & Abend-Sync'}
          </Text>
        </View>
      </View>

      {/* Verstaendliche 4-Stufen-Fortschrittsanzeige waehrend des Syncs */}
      {isSyncing && (
        <View style={styles.progressBox}>
          <View style={styles.progressTopRow}>
            <View style={styles.progressLabelRow}>
              <ActivityIndicator size="small" color={FitnessColors.trainingBlue} />
              <Text style={styles.progressStepBadge}>
                SCHRITT {Math.max(1, stepIndex)} / 4
              </Text>
            </View>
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

      {/* Erfolgsmeldung nach neu erkanntem Upload */}
      {syncStatus === 'new_data' && !isSyncing && (
        <View style={styles.successBox}>
          <SymbolView
            name={{
              ios: 'checkmark.circle.fill',
              android: 'check_circle',
              web: 'check_circle',
            }}
            size={15}
            tintColor={FitnessColors.recoveryGreen}
          />
          <Text style={styles.successText}>
            Neue Amazfit-Daten übernommen ({coverage?.transferredCount ?? 0}/
            {coverage?.totalSupportedCount ?? 7} Sensorgruppen · Stand{' '}
            {formatShortDateDe(state?.latestMetricDate ?? null)}).
          </Text>
        </View>
      )}

      {/* Coach-Rueckmeldung (nur bei echtem neuem Snapshot) */}
      {coachNotice && !isSyncing && (
        <Pressable
          onPress={() => router.navigate('/coach')}
          style={({ pressed }) => [styles.coachNoticeBox, pressed && styles.pressed]}>
          <SymbolView
            name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
            size={14}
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

      {/* Hinweis bei manuellem Check ohne neuen Upload (kein Fehler!) */}
      {syncStatus === 'no_new_data' && !isSyncing && (
        <View style={styles.infoBox}>
          <Text style={styles.infoTitle}>Noch kein neuer Upload der Balance 2 gefunden</Text>
          <Text style={styles.infoDesc}>
            1. Öffne kurz die <Text style={styles.boldText}>offizielle Zepp-App</Text> am
            iPhone (weckt den Side-Service auf).{'\n'}
            2. Starte auf deiner <Text style={styles.boldText}>Amazfit Balance 2</Text> „My
            Performance Sync“ → <Text style={styles.boldText}>Synchronisieren</Text>.{'\n'}
            3. Tippe hier in <Text style={styles.boldText}>My Performance</Text> auf „Auf Uhr
            warten (30s)“ oder „Jetzt synchronisieren“.
          </Text>
        </View>
      )}

      {/* Fehlerbox mit sicherer Wiederholungsmoeglichkeit (bestehende Daten bleiben sichtbar) */}
      {syncStatus === 'error' && errorMessage && !isSyncing && (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>Amazfit-Abgleich fehlgeschlagen</Text>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Text style={styles.errorSub}>
            Bereits gespeicherte Gesundheitsdaten bleiben unverändert sichtbar.
          </Text>
        </View>
      )}

      {/* Aktions-Buttons: Primaer "Jetzt synchronisieren" + "Auf Uhr warten (30s)" / "Abbrechen" */}
      <View style={styles.actionsRow}>
        <Pressable
          onPress={onSyncNow}
          disabled={isSyncing}
          accessibilityRole="button"
          accessibilityLabel="Jetzt synchronisieren"
          style={({ pressed }) => [
            styles.primaryButton,
            (pressed || isSyncing) && styles.pressed,
          ]}>
          {isSyncing && syncStatus !== 'waiting_watch' ? (
            <ActivityIndicator size="small" color={FitnessColors.background} />
          ) : (
            <SymbolView
              name={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
              size={14}
              tintColor={FitnessColors.background}
            />
          )}
          <Text style={styles.primaryButtonText}>
            {syncStatus === 'error'
              ? 'Erneut versuchen'
              : isSyncing && syncStatus !== 'waiting_watch'
                ? 'Prüfe Daten…'
                : 'Jetzt synchronisieren'}
          </Text>
        </Pressable>

        {syncStatus === 'waiting_watch' ? (
          <Pressable
            onPress={onCancelWait}
            accessibilityRole="button"
            style={({ pressed }) => [styles.cancelButton, pressed && styles.pressed]}>
            <Text style={styles.cancelButtonText}>Abbrechen</Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={onWaitForWatch}
            disabled={isSyncing}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.secondaryButton,
              (pressed || isSyncing) && styles.pressed,
            ]}>
            <SymbolView
              name={{ ios: 'dot.radiowaves.left.and.right', android: 'sensors', web: 'sensors' }}
              size={14}
              tintColor={FitnessColors.trainingBlue}
            />
            <Text style={styles.secondaryButtonText}>Auf Uhr warten</Text>
          </Pressable>
        )}
      </View>

      {/* Aufklappbare Uebersicht: Uebertragene & fehlende Messwerte + Anleitung */}
      <View style={styles.footerToggleRow}>
        <Pressable
          onPress={() => setShowDetails((prev) => !prev)}
          style={({ pressed }) => [styles.togglePill, pressed && styles.pressed]}>
          <Text style={styles.togglePillText}>
            {coverage
              ? `Datenabdeckung: ${coverage.transferredCount}/${coverage.totalSupportedCount}`
              : 'Datenabdeckung ansehen'}
          </Text>
          {coverage && coverage.missingGroups.length > 0 && !isNoData && (
            <View style={styles.missingDot} />
          )}
          <SymbolView
            name={{
              ios: showDetails ? 'chevron.up' : 'chevron.down',
              android: showDetails ? 'expand_less' : 'expand_more',
              web: showDetails ? 'expand_less' : 'expand_more',
            }}
            size={11}
            tintColor={FitnessColors.textSecondary}
          />
        </Pressable>

        <Pressable
          onPress={() => setShowGuide((prev) => !prev)}
          style={({ pressed }) => [styles.togglePill, pressed && styles.pressed]}>
          <Text style={styles.togglePillText}>Sync-Ablauf</Text>
          <SymbolView
            name={{
              ios: showGuide ? 'chevron.up' : 'chevron.down',
              android: showGuide ? 'expand_less' : 'expand_more',
              web: showGuide ? 'expand_less' : 'expand_more',
            }}
            size={11}
            tintColor={FitnessColors.textSecondary}
          />
        </Pressable>
      </View>

      {/* Detailansicht: Uebertragene Werte, fehlende Messwerte & technisch nicht unterstuetzte Werte */}
      {showDetails && coverage && (
        <View style={styles.detailsContainer}>
          <Text style={styles.detailsSectionTitle}>
            ÜBERTRAGENE GESUNDHEITSDATEN ({formatShortDateDe(coverage.metricDate)})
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
                TECHNISCH NICHT UNTERSTÜTZT (KEIN SYNC-FEHLER)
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

      {/* Kurz-Anleitung: klare Unterscheidung zwischen offizieller Zepp-App und My Performance */}
      {showGuide && (
        <View style={styles.guideBox}>
          <Text style={styles.detailsSectionTitle}>
            STABILE MORGEN- & ABEND-ROUTINE (2× TÄGLICH)
          </Text>
          <Text style={styles.guideStep}>
            <Text style={styles.boldText}>1. Offizielle Zepp-App (iPhone):</Text> Kurz öffnen,
            damit iOS den Zepp-OS-Side-Service aufweckt.
          </Text>
          <Text style={styles.guideStep}>
            <Text style={styles.boldText}>2. Amazfit Balance 2:</Text> „My Performance Sync“
            öffnen und auf <Text style={styles.boldText}>Synchronisieren</Text> tippen (bis
            „Backend-Upload OK“ erscheint).
          </Text>
          <Text style={styles.guideStep}>
            <Text style={styles.boldText}>3. My Performance (diese App):</Text> Hier auf{' '}
            <Text style={styles.boldText}>Jetzt synchronisieren</Text> tippen – Dashboard und
            KI-Laufcoach aktualisieren sich automatisch, ohne deinen aktiven Trainingsplan zu
            verändern.
          </Text>
        </View>
      )}
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  staleBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.38)',
    padding: 12,
    marginBottom: FitnessSpacing.md,
  },
  staleTextWrap: {
    flex: 1,
    gap: 3,
  },
  staleTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
  },
  staleDesc: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textPrimary,
  },
  statusHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  watchIconBox: {
    width: 38,
    height: 38,
    borderRadius: FitnessRadius.md,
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
  statusTextWrap: {
    flex: 1,
    gap: 2,
  },
  statusTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  statusSub: {
    fontSize: 11,
    lineHeight: 15,
    color: FitnessColors.textSecondary,
  },
  metaGrid: {
    flexDirection: 'row',
    gap: 10,
    marginTop: FitnessSpacing.md,
  },
  metaTile: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 11,
    paddingVertical: 9,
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
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  metaSub: {
    fontSize: 10,
    color: FitnessColors.textSecondary,
  },
  progressBox: {
    marginTop: FitnessSpacing.md,
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(77, 166, 255, 0.35)',
    padding: 12,
    gap: 7,
  },
  progressTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  progressStepBadge: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: FitnessColors.trainingBlue,
  },
  countdownText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
    fontVariant: ['tabular-nums'],
  },
  progressLabel: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textPrimary,
  },
  progressTrack: {
    height: 6,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surface,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.trainingBlue,
  },
  successBox: {
    marginTop: FitnessSpacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  successText: {
    flex: 1,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
    color: FitnessColors.recoveryGreen,
  },
  coachNoticeBox: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: FitnessColors.coachVioletSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.35)',
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  coachNoticeText: {
    flex: 1,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600',
    color: FitnessColors.coachViolet,
  },
  infoBox: {
    marginTop: FitnessSpacing.md,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
    gap: 5,
  },
  infoTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.recoveryYellow,
  },
  infoDesc: {
    fontSize: 11,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  boldText: {
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  errorBox: {
    marginTop: FitnessSpacing.md,
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.38)',
    padding: 12,
    gap: 4,
  },
  errorTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
  },
  errorText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textPrimary,
  },
  errorSub: {
    fontSize: 10,
    color: FitnessColors.textSecondary,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: FitnessSpacing.md,
  },
  primaryButton: {
    flex: 1.35,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 11,
    paddingHorizontal: 12,
  },
  primaryButtonText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  secondaryButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(77, 166, 255, 0.32)',
    paddingVertical: 11,
    paddingHorizontal: 10,
  },
  secondaryButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  cancelButton: {
    flex: 0.9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 94, 0.35)',
    paddingVertical: 11,
    paddingHorizontal: 10,
  },
  cancelButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.recoveryRed,
  },
  pressed: {
    opacity: 0.78,
  },
  footerToggleRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: FitnessSpacing.md,
  },
  togglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.border,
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
    marginTop: FitnessSpacing.md,
    paddingTop: FitnessSpacing.md,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: 10,
  },
  detailsSectionTitle: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  groupList: {
    gap: 7,
  },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  groupLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  groupDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  groupTextWrap: {
    flex: 1,
    gap: 1,
  },
  groupLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  groupMissingNote: {
    fontSize: 10,
    color: FitnessColors.recoveryYellow,
  },
  groupValue: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
    maxWidth: '46%',
    textAlign: 'right',
  },
  groupValueMissing: {
    color: FitnessColors.recoveryYellow,
  },
  unsupportedSection: {
    gap: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
  },
  unsupportedRow: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  unsupportedLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  unsupportedReason: {
    fontSize: 10,
    color: FitnessColors.textMuted,
  },
  guideBox: {
    marginTop: FitnessSpacing.md,
    padding: 12,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    gap: 6,
  },
  guideStep: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
});
