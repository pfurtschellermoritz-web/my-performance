import React from 'react';
import { Text, View } from 'react-native';

import { FitnessColors, getRecoveryColor, getRecoveryLabel } from '@/constants/fitness-theme';
import { createThemedStyles, useAppTheme } from '@/context/theme-context';

interface CircularProgressRingProps {
  value: number | null; // 0 - 100 oder null, wenn kein Wert vorliegt
  size?: number;
  strokeWidth?: number;
  label?: string;
  statusText?: string;
}

/**
 * Pure React Native circular progress ring (zero external SVG dependencies).
 * Unterstützt sowohl numerische Werte (0-100) als auch null (kein erfundener Wert).
 */
export function CircularProgressRing({
  value,
  size = 168,
  strokeWidth = 14,
  label = 'RECOVERY',
  statusText,
}: CircularProgressRingProps) {
  const { isDark } = useAppTheme();
  const styles = useStyles();
  const hasValue = typeof value === 'number' && !Number.isNaN(value);
  const clamped = hasValue ? Math.max(0, Math.min(100, value)) : 0;
  const progress = clamped / 100;
  const activeColor = hasValue ? getRecoveryColor(clamped) : FitnessColors.textMuted;
  const resolvedStatus = statusText ?? (hasValue ? getRecoveryLabel(clamped) : 'IN ARBEIT');

  const half = size / 2;
  const centerRadius = (size - strokeWidth) / 2;

  // Right half covers 0% -> 50% (rotation -135deg to +45deg)
  const rightProgress = Math.min(progress, 0.5);
  const rightRotation = -135 + (rightProgress / 0.5) * 180;

  // Left half covers 50% -> 100% (rotation -135deg to +45deg)
  const leftProgress = Math.max(0, progress - 0.5);
  const leftRotation = -135 + (leftProgress / 0.5) * 180;

  // Rounded end-cap coordinates
  const endAngleRad = progress * 2 * Math.PI;
  const endCapX = half + centerRadius * Math.sin(endAngleRad) - strokeWidth / 2;
  const endCapY = half - centerRadius * Math.cos(endAngleRad) - strokeWidth / 2;
  const startCapX = half - strokeWidth / 2;
  const startCapY = 0;

  return (
    <View style={[styles.container, { width: size, height: size }]}>
      {/* Background Track */}
      <View
        style={[
          styles.fullCircle,
          {
            width: size,
            height: size,
            borderRadius: half,
            borderWidth: strokeWidth,
            borderColor: FitnessColors.surfaceSubtle,
          },
        ]}
      />

      {/* Right Half Arc (0% - 50%) */}
      {hasValue && progress > 0 && (
        <View style={[styles.halfClip, { width: half, height: size, right: 0 }]}>
          <View
            style={[
              styles.fullCircle,
              {
                width: size,
                height: size,
                left: -half,
                borderRadius: half,
                borderWidth: strokeWidth,
                borderColor: 'transparent',
                borderTopColor: activeColor,
                borderRightColor: activeColor,
                transform: [{ rotate: `${rightRotation}deg` }],
              },
            ]}
          />
        </View>
      )}

      {/* Left Half Arc (50% - 100%) */}
      {hasValue && progress > 0.5 && (
        <View style={[styles.halfClip, { width: half, height: size, left: 0 }]}>
          <View
            style={[
              styles.fullCircle,
              {
                width: size,
                height: size,
                left: 0,
                borderRadius: half,
                borderWidth: strokeWidth,
                borderColor: 'transparent',
                borderBottomColor: activeColor,
                borderLeftColor: activeColor,
                transform: [{ rotate: `${leftRotation}deg` }],
              },
            ]}
          />
        </View>
      )}

      {/* Rounded Start Cap at 12 o'clock */}
      {hasValue && progress > 0 && (
        <View
          style={[
            styles.cap,
            {
              width: strokeWidth,
              height: strokeWidth,
              borderRadius: strokeWidth / 2,
              backgroundColor: activeColor,
              left: startCapX,
              top: startCapY,
            },
          ]}
        />
      )}

      {/* Rounded End Cap */}
      {hasValue && progress > 0 && (
        <View
          style={[
            styles.cap,
            {
              width: strokeWidth,
              height: strokeWidth,
              borderRadius: strokeWidth / 2,
              backgroundColor: activeColor,
              left: endCapX,
              top: endCapY,
            },
          ]}
        />
      )}

      {/* Subtle Outer Halo when active */}
      {hasValue && (
        <View
          style={[
            styles.outerHalo,
            {
              width: size + 10,
              height: size + 10,
              borderRadius: (size + 10) / 2,
              borderColor: activeColor,
            },
          ]}
        />
      )}

      {/* Subtle Inner Hairline Ring */}
      <View
        style={[
          styles.innerBorder,
          {
            width: size - strokeWidth * 2 - 12,
            height: size - strokeWidth * 2 - 12,
            borderRadius: (size - strokeWidth * 2 - 12) / 2,
            borderStyle: hasValue ? 'solid' : 'dashed',
            borderColor: hasValue
              ? isDark
                ? 'rgba(255, 255, 255, 0.06)'
                : 'rgba(15, 23, 42, 0.08)'
              : isDark
                ? 'rgba(255, 255, 255, 0.12)'
                : 'rgba(15, 23, 42, 0.16)',
          },
        ]}
      />

      {/* Center Readout */}
      <View style={styles.centerContent}>
        <Text style={styles.microLabel}>{label}</Text>
        <View style={styles.valueRow}>
          <Text style={[styles.scoreValue, !hasValue && styles.scorePlaceholder]}>
            {hasValue ? Math.round(clamped) : '—'}
          </Text>
          {hasValue && <Text style={[styles.percentSign, { color: activeColor }]}>%</Text>}
        </View>
        <Text
          style={[
            styles.statusText,
            { color: hasValue ? activeColor : FitnessColors.textSecondary },
          ]}>
          {resolvedStatus}
        </Text>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  outerHalo: {
    position: 'absolute',
    borderWidth: 1,
    opacity: 0.18,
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
  innerBorder: {
    position: 'absolute',
    borderWidth: 1,
  },
  centerContent: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  microLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.8,
    color: FitnessColors.textMuted,
    marginBottom: 2,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  scoreValue: {
    fontSize: 46,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -1.8,
    fontVariant: ['tabular-nums'],
    lineHeight: 50,
  },
  scorePlaceholder: {
    color: FitnessColors.textMuted,
    fontSize: 36,
    lineHeight: 42,
  },
  percentSign: {
    fontSize: 18,
    fontWeight: '700',
    marginTop: 6,
    marginLeft: 2,
  },
  statusText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.3,
    marginTop: 4,
    textAlign: 'center',
  },
}));
