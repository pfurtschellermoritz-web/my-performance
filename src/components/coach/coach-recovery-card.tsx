import { SymbolView } from 'expo-symbols';
import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type {
  CoachRecoveryFactorTile,
  CoachRecoveryOverviewData,
} from '@/data/coach-recovery-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

interface CoachRecoveryCardProps {
  data: CoachRecoveryOverviewData;
  onOpenRecovery: () => void;
  onRetry?: () => void;
}

function FactorTile({ tile }: { tile: CoachRecoveryFactorTile }) {
  const styles = useStyles();
  return (
    <View style={styles.factorTile}>
      <View style={styles.factorHeader}>
        <Text style={styles.factorLabel} numberOfLines={1}>
          {tile.label}
        </Text>
        {tile.tag ? (
          <View style={styles.tagPill}>
            <Text style={styles.tagText}>{tile.tag}</Text>
          </View>
        ) : null}
      </View>
      <Text
        style={[styles.factorValue, !tile.isAvailable && styles.mutedValue]}
        numberOfLines={1}>
        {tile.valueDisplay}
      </Text>
      <Text style={styles.factorSub} numberOfLines={2}>
        {tile.subDisplay}
      </Text>
    </View>
  );
}

export function CoachRecoveryCard({
  data,
  onOpenRecovery,
  onRetry,
}: CoachRecoveryCardProps) {
  const styles = useStyles();
  const backendBadgeColor =
    data.backendSyncStatus === 'synced'
      ? FitnessColors.recoveryGreen
      : data.backendSyncStatus === 'outdated'
        ? FitnessColors.recoveryYellow
        : FitnessColors.textSecondary;

  const backendBadgeBg =
    data.backendSyncStatus === 'synced'
      ? FitnessColors.recoveryGreenSoft
      : data.backendSyncStatus === 'outdated'
        ? FitnessColors.recoveryYellowSoft
        : FitnessColors.surfaceElevated;

  return (
    <DashboardCard
      title="Recovery-Übersicht"
      accentColor={data.ringColor}
      badgeText={data.badgeText}
      badgeColor={data.badgeColor}
      badgeBackground={data.badgeBackground}
      rightSlot={
        <Pressable
          onPress={onOpenRecovery}
          accessibilityRole="button"
          accessibilityLabel="Recovery-Details öffnen"
          style={({ pressed }) => [styles.detailsBtn, pressed && styles.pressed]}>
          <Text style={styles.detailsBtnText}>Details</Text>
          <SymbolView
            name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
            size={11}
            tintColor={FitnessColors.textSecondary}
          />
        </Pressable>
      }>
      {data.state === 'loading' ? (
        <View style={styles.stateBox}>
          <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
          <Text style={styles.stateText}>Recovery-Daten werden geladen…</Text>
        </View>
      ) : data.state === 'error' ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>Recovery-Daten konnten nicht geladen werden</Text>
          <Text style={styles.errorText}>{data.errorMessage}</Text>
          {onRetry && (
            <Pressable
              onPress={onRetry}
              style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}>
              <Text style={styles.retryBtnText}>Erneut laden</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <View style={styles.body}>
          {/* 1. Kompakter Score-, Status- & Confidence-Kopf */}
          <Pressable
            onPress={onOpenRecovery}
            accessibilityRole="button"
            accessibilityLabel={`Recovery ${data.scoreDisplay}, ${data.statusLabel}. Tippen für Recovery-Details.`}
            style={({ pressed }) => [styles.heroRow, pressed && styles.pressed]}>
            <View
              style={[
                styles.scoreCircle,
                {
                  borderColor: data.score !== null ? data.ringColor : FitnessColors.border,
                  backgroundColor: data.ringSoftColor,
                },
              ]}>
              <Text
                style={[
                  styles.scoreNum,
                  { color: data.score !== null ? data.ringColor : FitnessColors.textMuted },
                ]}
                numberOfLines={1}>
                {data.scoreDisplay}
              </Text>
            </View>

            <View style={styles.heroInfo}>
              <Text style={styles.heroStatus} numberOfLines={1}>
                {data.statusLabel}
              </Text>
              <View style={styles.heroMetaRow}>
                <View style={[styles.confPill, { backgroundColor: data.confidenceBg }]}>
                  <Text style={[styles.confPillText, { color: data.confidenceColor }]}>
                    {data.confidenceLabel.toUpperCase()}
                  </Text>
                </View>
                {data.isProvisional && (
                  <View style={styles.provisionalPill}>
                    <Text style={styles.provisionalPillText}>VORLÄUFIG</Text>
                  </View>
                )}
              </View>
              <Text style={styles.coverageText} numberOfLines={1}>
                {data.coverageText}
              </Text>
            </View>
          </Pressable>

          {/* 2. Aktive Sicherheits- oder Einschränkungshinweise */}
          {data.safetyNotice && (
            <View
              style={[
                styles.safetyBox,
                data.safetyNotice.severity === 'rest'
                  ? styles.safetyBoxRed
                  : styles.safetyBoxYellow,
              ]}>
              <View style={styles.safetyHeader}>
                <SymbolView
                  name={{
                    ios: 'exclamationmark.shield.fill',
                    android: 'gpp_maybe',
                    web: 'gpp_maybe',
                  }}
                  size={14}
                  tintColor={
                    data.safetyNotice.severity === 'rest'
                      ? FitnessColors.recoveryRed
                      : FitnessColors.recoveryYellow
                  }
                />
                <Text
                  style={[
                    styles.safetyTitle,
                    {
                      color:
                        data.safetyNotice.severity === 'rest'
                          ? FitnessColors.recoveryRed
                          : FitnessColors.recoveryYellow,
                    },
                  ]}>
                  {data.safetyNotice.title}
                </Text>
              </View>
              <Text style={styles.safetyMessage}>{data.safetyNotice.message}</Text>
            </View>
          )}

          {/* 3. Kompaktes 2x2 Faktoren-Raster (HRV manuell, Schlaf, Ruhepuls, Load) */}
          <View style={styles.factorGrid}>
            <FactorTile tile={data.hrv} />
            <FactorTile tile={data.sleep} />
            <FactorTile tile={data.restingHr} />
            <FactorTile tile={data.trainingLoad} />
          </View>

          {/* 4. Strikte Transparenzzeile: Lokale App-Ansicht vs. Backend-KI-Coach */}
          <View style={styles.transparencyBox}>
            <View style={styles.transparencyHeader}>
              <View style={[styles.backendPill, { backgroundColor: backendBadgeBg }]}>
                <Text style={[styles.backendPillText, { color: backendBadgeColor }]}>
                  {data.backendBadgeText}
                </Text>
              </View>
              <Text style={styles.updatedText} numberOfLines={1}>
                {data.lastUpdatedLabel}
              </Text>
            </View>
            <Text style={styles.transparencyNote}>{data.backendNote}</Text>
          </View>
        </View>
      )}
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  body: {
    gap: FitnessSpacing.md,
  },
  detailsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surfaceElevated,
  },
  detailsBtnText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 12,
  },
  scoreCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreNum: {
    fontSize: 18,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  heroInfo: {
    flex: 1,
    gap: 4,
  },
  heroStatus: {
    fontSize: 14,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  heroMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  confPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: FitnessRadius.pill,
  },
  confPillText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  provisionalPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.recoveryYellowSoft,
  },
  provisionalPillText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.7,
    color: FitnessColors.recoveryYellow,
  },
  coverageText: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  safetyBox: {
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    padding: 10,
    gap: 4,
  },
  safetyBoxRed: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderColor: 'rgba(255, 77, 94, 0.4)',
  },
  safetyBoxYellow: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderColor: 'rgba(245, 183, 49, 0.38)',
  },
  safetyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  safetyTitle: {
    flex: 1,
    fontSize: 12,
    fontWeight: '800',
  },
  safetyMessage: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textPrimary,
  },
  factorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  factorTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 3,
  },
  factorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  factorLabel: {
    fontSize: 8.5,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  tagPill: {
    backgroundColor: FitnessColors.surfaceElevated,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: FitnessRadius.pill,
  },
  tagText: {
    fontSize: 7.5,
    fontWeight: '800',
    letterSpacing: 0.5,
    color: FitnessColors.textSecondary,
  },
  factorValue: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  mutedValue: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  factorSub: {
    fontSize: 10.5,
    lineHeight: 14,
    color: FitnessColors.textSecondary,
  },
  transparencyBox: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 5,
    borderWidth: 1,
    borderColor: FitnessColors.border,
  },
  transparencyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  backendPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: FitnessRadius.pill,
  },
  backendPillText: {
    fontSize: 8.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  updatedText: {
    fontSize: 10,
    color: FitnessColors.textMuted,
  },
  transparencyNote: {
    fontSize: 10.5,
    lineHeight: 15,
    color: FitnessColors.textSecondary,
  },
  stateBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  stateText: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  errorBox: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.md,
    padding: 12,
    gap: 5,
  },
  errorTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.recoveryRed,
  },
  errorText: {
    fontSize: 11,
    color: FitnessColors.textPrimary,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    marginTop: 4,
    backgroundColor: FitnessColors.recoveryRed,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: FitnessRadius.md,
  },
  retryBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  pressed: {
    opacity: 0.76,
  },
}));
