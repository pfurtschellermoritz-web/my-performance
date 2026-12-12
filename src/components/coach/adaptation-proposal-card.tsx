import { SymbolView } from 'expo-symbols';
import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
} from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  formatShortDateDe,
  getIntensityLabel,
  getTriggerLabelDe,
  type AdaptationSessionTarget,
  type TrainingPlanAdaptationRow,
} from '@/services/running-coach';
import { createThemedStyles } from '@/context/theme-context';

interface AdaptationProposalCardProps {
  adaptation: TrainingPlanAdaptationRow;
  isResolving: boolean;
  onAccept: (adaptationId: string) => Promise<void>;
  onReject: (adaptationId: string) => Promise<void>;
}

function formatTargetBrief(target: AdaptationSessionTarget): string {
  if (target.workoutType === 'rest') return 'Ruhetag';
  const parts: string[] = [target.workoutTypeLabel];
  if (target.targetDistanceKm > 0) {
    parts.push(`${target.targetDistanceKm.toFixed(1).replace('.', ',')} km`);
  }
  if (target.targetDurationMin > 0) {
    parts.push(`${target.targetDurationMin} Min.`);
  }
  parts.push(getIntensityLabel(target.intensity));
  return parts.join(' · ');
}

export function AdaptationProposalCard({
  adaptation,
  isResolving,
  onAccept,
  onReject,
}: AdaptationProposalCardProps) {
  const styles = useStyles();
  const healthSignals = adaptation.health_signals?.signals ?? [];
  const safety = adaptation.safety_checks ?? {};
  const changes = Array.isArray(adaptation.proposed_changes) ? adaptation.proposed_changes : [];

  const safetyItems: { label: string; ok: boolean }[] = [
    { label: 'Keine vergangenen/gesperrten Tage geändert', ok: Boolean(safety.noPastOrLockedSessionsModified) },
    { label: 'Kein Aufholen ausgefallener Kilometer', ok: Boolean(safety.noMissedKmCatchupOverflow) },
    { label: 'Keine zwei harten Tage direkt hintereinander', ok: Boolean(safety.noBackToBackHighIntensity) },
    { label: 'Langer Lauf im sicheren Limit', ok: Boolean(safety.longRunWithinSafeLimit) },
    { label: 'Ruhetage erhalten', ok: Boolean(safety.restDaysPreserved) },
  ];

  return (
    <View style={styles.card}>
      {/* Header */}
      <View style={styles.headerRow}>
        <View style={styles.badge}>
          <SymbolView
            name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
            size={12}
            tintColor={FitnessColors.recoveryYellow}
          />
          <Text style={styles.badgeText}>ANPASSUNGSVORSCHLAG</Text>
        </View>
        <Text style={styles.triggerPill}>{getTriggerLabelDe(adaptation.trigger_type)}</Text>
      </View>

      <Text style={styles.title}>{adaptation.trigger_summary}</Text>
      <Text style={styles.reasoning}>{adaptation.overall_reasoning}</Text>

      {/* Beruecksichtigte Gesundheits- & Trainingssignale */}
      {healthSignals.length > 0 && (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionLabel}>BERÜCKSICHTIGTE AMAZFIT-SIGNALE</Text>
          {healthSignals.map((sig, idx) => (
            <View key={`${sig.metric}-${idx}`} style={styles.signalRow}>
              <View
                style={[
                  styles.signalDot,
                  sig.severity === 'strong'
                    ? { backgroundColor: FitnessColors.heartCoral }
                    : { backgroundColor: FitnessColors.recoveryYellow },
                ]}
              />
              <Text style={styles.signalText}>{sig.summaryDe}</Text>
            </View>
          ))}
        </View>
      )}

      {/* Vorher / Nachher je betroffener Einheit */}
      {changes.length > 0 && (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionLabel}>
            VORGESCHLAGENE ÄNDERUNGEN ({changes.length})
          </Text>
          {changes.map((change) => (
            <View key={`${change.sessionId}-${change.sessionDate}`} style={styles.changeBox}>
              <View style={styles.changeHeader}>
                <Text style={styles.changeDate}>{formatShortDateDe(change.sessionDate)}</Text>
                <Text style={styles.changeSummary} numberOfLines={2}>
                  {change.changeSummary}
                </Text>
              </View>

              <View style={styles.diffRow}>
                <View style={styles.diffCol}>
                  <Text style={styles.diffLabel}>VORHER</Text>
                  <Text style={styles.diffTitleBefore}>{change.before.title}</Text>
                  <Text style={styles.diffMeta}>{formatTargetBrief(change.before)}</Text>
                </View>

                <View style={styles.diffArrowWrap}>
                  <SymbolView
                    name={{ ios: 'arrow.right', android: 'arrow_forward', web: 'arrow_forward' }}
                    size={13}
                    tintColor={FitnessColors.recoveryGreen}
                  />
                </View>

                <View style={styles.diffCol}>
                  <Text style={[styles.diffLabel, { color: FitnessColors.recoveryGreen }]}>
                    NACHHER
                  </Text>
                  <Text style={styles.diffTitleAfter}>{change.after.title}</Text>
                  <Text style={styles.diffMetaAfter}>{formatTargetBrief(change.after)}</Text>
                </View>
              </View>

              <Text style={styles.changeReason}>{change.reason}</Text>
            </View>
          ))}
        </View>
      )}

      {/* Sicherheitspruefungen */}
      <View style={styles.sectionBlock}>
        <Text style={styles.sectionLabel}>SICHERHEITSPRÜFUNGEN</Text>
        <View style={styles.safetyWrap}>
          {safetyItems.map((item) => (
            <View key={item.label} style={styles.safetyChip}>
              <SymbolView
                name={{
                  ios: item.ok ? 'checkmark.circle.fill' : 'exclamationmark.triangle.fill',
                  android: item.ok ? 'check_circle' : 'warning',
                  web: item.ok ? 'check_circle' : 'warning',
                }}
                size={12}
                tintColor={item.ok ? FitnessColors.recoveryGreen : FitnessColors.recoveryYellow}
              />
              <Text style={styles.safetyChipText}>{item.label}</Text>
            </View>
          ))}
        </View>
      </View>

      <Text style={styles.confirmHint}>
        Hinweis: Dein Plan wird erst nach deiner ausdrücklichen Bestätigung geändert.
      </Text>

      {/* Aktionen */}
      <View style={styles.actionsRow}>
        <Pressable
          onPress={() => onReject(adaptation.id)}
          disabled={isResolving}
          style={({ pressed }) => [
            styles.rejectButton,
            (pressed || isResolving) && styles.pressed,
          ]}>
          <Text style={styles.rejectButtonText}>Aktuellen Plan behalten</Text>
        </Pressable>

        <Pressable
          onPress={() => onAccept(adaptation.id)}
          disabled={isResolving}
          style={({ pressed }) => [
            styles.acceptButton,
            (pressed || isResolving) && styles.pressed,
          ]}>
          {isResolving ? (
            <ActivityIndicator size="small" color={FitnessColors.background} />
          ) : (
            <Text style={styles.acceptButtonText}>Anpassung übernehmen</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  card: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: 'rgba(245, 183, 49, 0.45)',
    padding: FitnessSpacing.lg,
    gap: FitnessSpacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.recoveryYellow,
  },
  triggerPill: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    lineHeight: 23,
  },
  reasoning: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
  },
  sectionBlock: {
    paddingTop: FitnessSpacing.sm,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: 8,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
  },
  signalRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  signalDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginTop: 6,
  },
  signalText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textPrimary,
  },
  changeBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
    gap: 8,
  },
  changeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  changeDate: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryYellow,
    backgroundColor: FitnessColors.recoveryYellowSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: FitnessRadius.pill,
    fontVariant: ['tabular-nums'],
  },
  changeSummary: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  diffRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  diffCol: {
    flex: 1,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 9,
    gap: 2,
  },
  diffArrowWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  diffLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  diffTitleBefore: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  diffTitleAfter: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  diffMeta: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  diffMetaAfter: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.recoveryGreen,
  },
  changeReason: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  safetyWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  safetyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.pill,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  safetyChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  confirmHint: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  rejectButton: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.borderStrong,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rejectButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    textAlign: 'center',
  },
  acceptButton: {
    flex: 1.15,
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.md,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptButtonText: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.background,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.78,
  },
}));
