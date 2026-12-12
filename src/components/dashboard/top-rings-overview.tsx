import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React from 'react';
import {
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { SvgProgressRing } from '@/components/charts/svg-charts';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type {
  DailyOverviewViewData,
  TopRingsViewData,
} from '@/data/dashboard-viewmodel';
import type { DashboardRecoveryRingData } from '@/data/recovery-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

interface TopRingsOverviewProps {
  rings: TopRingsViewData;
  overview: DailyOverviewViewData;
  recoveryRing: DashboardRecoveryRingData;
  onPressRecovery?: () => void;
}

interface MiniRingProps {
  size: number;
  strokeWidth: number;
  progress: number | null; // 0..1 for arc, null for neutral/unfilled, 1 for full frame
  ringColor: string;
  valueText: string;
  unitText?: string;
  subText?: string;
  subTextColor?: string;
  label: string;
  statusLine?: string;
  statusLineColor?: string;
  metaLine?: string | null;
  metaLineColor?: string;
  isMuted?: boolean;
  isPlaceholder?: boolean;
  showArcCaps?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
}

function MiniScoreRing({
  size,
  strokeWidth,
  progress,
  ringColor,
  valueText,
  unitText,
  subText,
  subTextColor,
  label,
  statusLine,
  statusLineColor,
  metaLine,
  metaLineColor,
  isMuted = false,
  isPlaceholder = false,
  showArcCaps = false,
  onPress,
  accessibilityLabel,
}: MiniRingProps) {
  const styles = useStyles();
  const ringContent = (
    <>
      <SvgProgressRing
        size={size}
        strokeWidth={strokeWidth}
        progress={progress}
        color={ringColor}
        isPlaceholder={isPlaceholder}
        fullFrame={progress === 1 && !showArcCaps}>
        <View style={styles.ringCenter}>
          <View style={styles.ringValueRow}>
            <Text
              style={[
                styles.ringValue,
                size < 96 && styles.ringValueCompact,
                isMuted && styles.ringValueMuted,
              ]}
              numberOfLines={1}>
              {valueText}
            </Text>
            {unitText ? (
              <Text style={[styles.ringUnit, { color: ringColor }]}>{unitText}</Text>
            ) : null}
          </View>
          {subText ? (
            <Text
              style={[
                styles.ringSubText,
                subTextColor ? { color: subTextColor } : null,
              ]}
              numberOfLines={1}>
              {subText}
            </Text>
          ) : null}
        </View>
      </SvgProgressRing>

      <Text style={styles.ringLabel} numberOfLines={1}>
        {label}
      </Text>

      {statusLine ? (
        <View style={styles.ringMetaStack}>
          <Text
            style={[
              styles.ringStatusLine,
              statusLineColor ? { color: statusLineColor } : null,
            ]}
            numberOfLines={1}>
            {statusLine}
          </Text>
          {metaLine ? (
            <Text
              style={[
                styles.ringMetaLine,
                metaLineColor ? { color: metaLineColor } : null,
              ]}
              numberOfLines={1}>
              {metaLine}
            </Text>
          ) : null}
        </View>
      ) : null}
    </>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        style={({ pressed }) => [styles.ringColumn, pressed && styles.pressed]}>
        {ringContent}
      </Pressable>
    );
  }

  return <View style={styles.ringColumn}>{ringContent}</View>;
}

export function TopRingsOverview({
  rings,
  overview,
  recoveryRing,
  onPressRecovery,
}: TopRingsOverviewProps) {
  const styles = useStyles();
  const { width } = useWindowDimensions();
  const effectiveWidth = Math.min(width, 680);
  // Einheitliche Ringgröße für kleine (375px) bis große iPhone-Screens
  const ringSize = Math.max(88, Math.min(108, Math.floor((effectiveWidth - 64) / 3)));
  const strokeWidth = 8;

  const sleepHasValue = rings.sleepScore !== null;
  const loadHasValue = rings.trainingLoad !== null;
  const handlePressRecovery = onPressRecovery ?? (() => router.navigate('/recovery'));

  return (
    <View style={styles.container}>
      {/* 3 Score-Kreise: SCHLAF · RECOVERY · BELASTUNG */}
      <View style={styles.ringsRow}>
        <MiniScoreRing
          size={ringSize}
          strokeWidth={strokeWidth}
          progress={sleepHasValue ? (rings.sleepScore as number) / 100 : null}
          ringColor={sleepHasValue ? FitnessColors.sleepRem : FitnessColors.surfaceSubtle}
          valueText={sleepHasValue ? String(Math.round(rings.sleepScore as number)) : '—'}
          unitText={sleepHasValue ? '%' : undefined}
          label="SCHLAF"
          isMuted={!sleepHasValue}
          showArcCaps={sleepHasValue}
        />

        <MiniScoreRing
          size={ringSize}
          strokeWidth={strokeWidth}
          progress={recoveryRing.progress}
          ringColor={recoveryRing.ringColor}
          valueText={recoveryRing.valueText}
          unitText={recoveryRing.unitText}
          subText={recoveryRing.innerSubText}
          subTextColor={recoveryRing.innerSubColor}
          label="RECOVERY"
          statusLine={recoveryRing.statusText}
          statusLineColor={recoveryRing.statusColor}
          metaLine={recoveryRing.confidenceText}
          metaLineColor={recoveryRing.confidenceColor}
          isMuted={recoveryRing.isMuted}
          isPlaceholder={recoveryRing.isPlaceholder}
          showArcCaps={recoveryRing.progress !== null && recoveryRing.progress > 0}
          onPress={handlePressRecovery}
          accessibilityLabel={recoveryRing.accessibilityLabel}
        />

        <MiniScoreRing
          size={ringSize}
          strokeWidth={strokeWidth}
          // Rohwert visuell einrahmen ohne Prozent-Umrechnung oder Strain-Normalisierung
          progress={loadHasValue ? 1 : null}
          ringColor={
            loadHasValue ? 'rgba(56, 189, 248, 0.55)' : FitnessColors.surfaceSubtle
          }
          valueText={loadHasValue ? String(Math.round(rings.trainingLoad as number)) : '—'}
          subText={loadHasValue ? 'ROHWERT' : undefined}
          label="BELASTUNG"
          isMuted={!loadHasValue}
        />
      </View>

      {/* Kompakte Tagesübersicht direkt unter den Kreisen */}
      <View style={styles.overviewDivider} />

      <View style={styles.overviewRow}>
        <View style={styles.overviewItem}>
          <Text style={styles.overviewLabel}>SCHLAFDAUER</Text>
          <Text
            style={[
              styles.overviewValue,
              overview.sleepDuration === '—' && styles.overviewMuted,
            ]}
            numberOfLines={1}>
            {overview.sleepDuration}
          </Text>
        </View>

        <View style={styles.overviewSep} />

        <View style={styles.overviewItem}>
          <Text style={styles.overviewLabel}>RUHEPULS</Text>
          <Text
            style={[
              styles.overviewValue,
              overview.restingHr === '—' && styles.overviewMuted,
            ]}
            numberOfLines={1}>
            {overview.restingHr}
          </Text>
        </View>

        <View style={styles.overviewSep} />

        <View style={styles.overviewItem}>
          <Text style={styles.overviewLabel}>SCHRITTE</Text>
          <Text
            style={[
              styles.overviewValue,
              overview.steps === '—' && styles.overviewMuted,
            ]}
            numberOfLines={1}>
            {overview.steps}
          </Text>
        </View>
      </View>

      {/* Optionaler kompakter KI-Laufcoach Hinweis */}
      {overview.coachHint && (
        <Pressable
          onPress={() => router.navigate('/coach')}
          style={({ pressed }) => [styles.coachRow, pressed && styles.pressed]}>
          <SymbolView
            name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
            size={13}
            tintColor={FitnessColors.coachViolet}
          />
          <Text style={styles.coachText} numberOfLines={1}>
            Coach heute: {overview.coachHint}
          </Text>
          <SymbolView
            name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
            size={12}
            tintColor={FitnessColors.textMuted}
          />
        </Pressable>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  container: {
    paddingTop: 4,
    paddingBottom: 2,
    gap: FitnessSpacing.md + 2,
  },
  ringsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  ringColumn: {
    flex: 1,
    alignItems: 'center',
    gap: 8,
  },
  ringContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  fullCircle: {
    position: 'absolute',
    top: 0,
  },
  halfClip: {
    position: 'absolute',
    top: 0,
    overflow: 'hidden',
  },
  cap: {
    position: 'absolute',
  },
  innerRing: {
    position: 'absolute',
    borderWidth: 1,
  },
  ringCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  ringValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  ringValue: {
    fontSize: 24,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
  },
  ringValueCompact: {
    fontSize: 21,
  },
  ringValueMuted: {
    color: FitnessColors.textMuted,
  },
  ringUnit: {
    fontSize: 12,
    fontWeight: '700',
    marginLeft: 1,
  },
  ringSubText: {
    fontSize: 6.5,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: FitnessColors.textMuted,
    textAlign: 'center',
    marginTop: 1,
  },
  ringLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
    color: FitnessColors.textSecondary,
    textAlign: 'center',
  },
  ringMetaStack: {
    alignItems: 'center',
    gap: 1,
    marginTop: -4,
    paddingHorizontal: 2,
  },
  ringStatusLine: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    textAlign: 'center',
  },
  ringMetaLine: {
    fontSize: 9,
    fontWeight: '600',
    color: FitnessColors.textMuted,
    textAlign: 'center',
  },
  overviewDivider: {
    height: 1,
    backgroundColor: FitnessColors.border,
  },
  overviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  overviewItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  overviewSep: {
    width: 1,
    height: 24,
    backgroundColor: FitnessColors.border,
  },
  overviewLabel: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
  },
  overviewValue: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  overviewMuted: {
    color: FitnessColors.textMuted,
  },
  coachRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  coachText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  pressed: {
    opacity: 0.75,
  },
}));
