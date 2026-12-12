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
import type {
  AmazfitSyncDisplayStatus,
  SyncDisplayStatus,
} from '@/context/sync-context';
import type { AmazfitSyncSnapshotState } from '@/services/amazfit-sync';
import { formatSyncStatusTime } from '@/services/sync-manager';

import { AmazfitSyncCard } from './amazfit-sync-card';
import { createThemedStyles } from '@/context/theme-context';

interface CompactSyncStripProps {
  // Strava
  syncStatus: SyncDisplayStatus;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  // Amazfit
  amazfitStatus: AmazfitSyncDisplayStatus;
  amazfitStepIndex: number;
  amazfitStepLabel: string | null;
  amazfitWaitSecondsLeft: number;
  amazfitState: AmazfitSyncSnapshotState | null;
  amazfitLastError: string | null;
  amazfitCoachNotice: string | null;
  isAmazfitSyncing: boolean;
  onSyncAmazfitNow: () => void;
  onWaitForWatch: () => void;
  onCancelWait: () => void;
}

export function CompactSyncStrip({
  syncStatus,
  lastSyncedAt,
  lastSyncError,
  amazfitStatus,
  amazfitStepIndex,
  amazfitStepLabel,
  amazfitWaitSecondsLeft,
  amazfitState,
  amazfitLastError,
  amazfitCoachNotice,
  isAmazfitSyncing,
  onSyncAmazfitNow,
  onWaitForWatch,
  onCancelWait,
}: CompactSyncStripProps) {
  const styles = useStyles();
  const [expanded, setExpanded] = useState(false);

  const amazfitDotColor =
    amazfitStatus === 'error'
      ? FitnessColors.recoveryRed
      : isAmazfitSyncing
        ? FitnessColors.trainingBlue
        : amazfitState?.connectionState === 'fresh'
          ? FitnessColors.recoveryGreen
          : amazfitState?.connectionState === 'due'
            ? FitnessColors.recoveryYellow
            : FitnessColors.textMuted;

  const stravaDotColor =
    syncStatus === 'error'
      ? FitnessColors.recoveryRed
      : syncStatus === 'syncing'
        ? FitnessColors.trainingBlue
        : FitnessColors.recoveryGreen;

  const amazfitTimeText = amazfitState?.lastUploadedAt
    ? formatSyncStatusTime(amazfitState.lastUploadedAt)
    : 'Keine Daten';

  const hasInlineError = Boolean(
    (syncStatus === 'error' && lastSyncError) ||
      (amazfitStatus === 'error' && amazfitLastError)
  );

  return (
    <View style={styles.wrapper}>
      <Pressable
        onPress={() => setExpanded((prev) => !prev)}
        accessibilityRole="button"
        accessibilityLabel="Synchronisierungsstatus anzeigen"
        style={({ pressed }) => [styles.strip, pressed && styles.pressed]}>
        <View style={styles.leftGroup}>
          <View style={styles.sourceChip}>
            {isAmazfitSyncing ? (
              <ActivityIndicator size="small" color={FitnessColors.trainingBlue} />
            ) : (
              <View style={[styles.dot, { backgroundColor: amazfitDotColor }]} />
            )}
            <Text style={styles.sourceLabel}>Balance 2</Text>
            <Text style={styles.sourceTime} numberOfLines={1}>
              {amazfitStatus === 'waiting_watch'
                ? `Warte ${amazfitWaitSecondsLeft}s`
                : amazfitTimeText}
            </Text>
          </View>

          <View style={styles.sep} />

          <View style={styles.sourceChip}>
            {syncStatus === 'syncing' ? (
              <ActivityIndicator size="small" color={FitnessColors.trainingBlue} />
            ) : (
              <View style={[styles.dot, { backgroundColor: stravaDotColor }]} />
            )}
            <Text style={styles.sourceLabel}>Strava</Text>
            <Text style={styles.sourceTime} numberOfLines={1}>
              {formatSyncStatusTime(lastSyncedAt)}
            </Text>
          </View>
        </View>

        <SymbolView
          name={{
            ios: expanded ? 'chevron.up' : 'chevron.down',
            android: expanded ? 'expand_less' : 'expand_more',
            web: expanded ? 'expand_less' : 'expand_more',
          }}
          size={13}
          tintColor={FitnessColors.textMuted}
        />
      </Pressable>

      {hasInlineError && !expanded && (
        <Text style={styles.errorInline} numberOfLines={2}>
          {amazfitLastError ?? lastSyncError}
        </Text>
      )}

      {expanded && (
        <AmazfitSyncCard
          syncStatus={amazfitStatus}
          stepIndex={amazfitStepIndex}
          stepLabel={amazfitStepLabel}
          waitSecondsLeft={amazfitWaitSecondsLeft}
          state={amazfitState}
          errorMessage={amazfitLastError}
          coachNotice={amazfitCoachNotice}
          isSyncing={isAmazfitSyncing}
          onSyncNow={onSyncAmazfitNow}
          onWaitForWatch={onWaitForWatch}
          onCancelWait={onCancelWait}
        />
      )}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  wrapper: {
    gap: 8,
  },
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  leftGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  sourceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  sourceLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  sourceTime: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  sep: {
    width: 1,
    height: 12,
    backgroundColor: FitnessColors.borderStrong,
  },
  errorInline: {
    fontSize: 11,
    color: FitnessColors.recoveryRed,
    paddingHorizontal: 4,
  },
  pressed: {
    opacity: 0.78,
  },
}));
