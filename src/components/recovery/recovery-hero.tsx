import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Text, View } from 'react-native';

import { CircularProgressRing } from '@/components/dashboard/circular-progress-ring';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type { RecoveryHeroViewData } from '@/data/recovery-viewmodel';
import { createThemedStyles } from '@/context/theme-context';

interface RecoveryHeroProps {
  data: RecoveryHeroViewData;
}

export function RecoveryHero({ data }: RecoveryHeroProps) {
  const styles = useStyles();
  const overrideActive = data.safetyOverride.active;
  const isRestOverride =
    overrideActive && data.safetyOverride.maxRecommendedIntensity === 'rest';

  const confidenceColor =
    data.confidence === 'high'
      ? FitnessColors.recoveryGreen
      : data.confidence === 'medium'
        ? FitnessColors.trainingBlue
        : data.confidence === 'limited'
          ? FitnessColors.recoveryYellow
          : FitnessColors.textMuted;

  const confidenceBg =
    data.confidence === 'high'
      ? FitnessColors.recoveryGreenSoft
      : data.confidence === 'medium'
        ? FitnessColors.trainingBlueSoft
        : data.confidence === 'limited'
          ? FitnessColors.recoveryYellowSoft
          : FitnessColors.surfaceElevated;

  return (
    <View style={styles.container}>
      {/* Zentraler WHOOP-inspirierter Recovery-Ring */}
      <View style={styles.ringWrap}>
        <CircularProgressRing
          value={data.score}
          size={188}
          strokeWidth={15}
          label="RECOVERY"
          statusText={data.zoneLabel}
        />
      </View>

      {/* Status-, Konfidenz- & Abdeckungs-Pills */}
      <View style={styles.metaBadgesRow}>
        <View style={[styles.badge, { backgroundColor: data.ringSoftColor }]}>
          <Text style={[styles.badgeText, { color: data.ringColor }]}>
            {data.statusLabel.toUpperCase()}
          </Text>
        </View>
        <View style={[styles.badge, { backgroundColor: confidenceBg }]}>
          <Text style={[styles.badgeText, { color: confidenceColor }]}>
            AUSSAGEKRAFT: {data.confidenceLabel.toUpperCase()}
          </Text>
        </View>
      </View>

      {/* Abdeckung & Aktualisierungszeit */}
      <View style={styles.subMetaRow}>
        <Text style={styles.subMetaText}>
          Datenabdeckung {data.coveragePct} % ({data.availableCoreFactors}/4 Kernfaktoren)
        </Text>
        <Text style={styles.subMetaSep}>·</Text>
        <Text style={styles.subMetaText}>{data.lastUpdatedLabel}</Text>
      </View>

      {/* Prominenter Sicherheitshinweis bei REST oder LOW */}
      {overrideActive && data.safetyOverride.warningTitle && (
        <View
          style={[
            styles.safetyBox,
            isRestOverride ? styles.safetyBoxRed : styles.safetyBoxYellow,
          ]}>
          <View style={styles.safetyHeader}>
            <SymbolView
              name={{
                ios: 'exclamationmark.shield.fill',
                android: 'gpp_maybe',
                web: 'gpp_maybe',
              }}
              size={16}
              tintColor={
                isRestOverride ? FitnessColors.recoveryRed : FitnessColors.recoveryYellow
              }
            />
            <Text
              style={[
                styles.safetyTitle,
                {
                  color: isRestOverride
                    ? FitnessColors.recoveryRed
                    : FitnessColors.recoveryYellow,
                },
              ]}>
              {data.safetyOverride.warningTitle}
            </Text>
          </View>
          {data.safetyOverride.warningMessage && (
            <Text style={styles.safetyMessage}>{data.safetyOverride.warningMessage}</Text>
          )}
        </View>
      )}

      {/* Kompakte Belastungsempfehlung + datenbasierte Kurzbeschreibung */}
      <View style={styles.summaryCard}>
        <View style={styles.intensityRow}>
          <Text style={styles.intensityLabel}>
            {data.isProvisional && !overrideActive
              ? 'BELASTUNGSEMPFEHLUNG (VORLÄUFIG)'
              : 'BELASTUNGSEMPFEHLUNG'}
          </Text>
          <Text
            style={[
              styles.intensityValue,
              data.recommendedIntensity === 'rest' && { color: FitnessColors.recoveryRed },
              data.recommendedIntensity === 'low' && { color: FitnessColors.recoveryYellow },
              data.recommendedIntensity === 'high' && {
                color:
                  data.isProvisional && !overrideActive
                    ? data.confidence === 'limited'
                      ? FitnessColors.recoveryYellow
                      : FitnessColors.trainingBlue
                    : FitnessColors.recoveryGreen,
              },
            ]}>
            {data.isProvisional && !overrideActive && data.recommendedIntensity !== 'unknown'
              ? `Vorläufig: ${data.recommendedIntensityLabel}`
              : data.recommendedIntensityLabel}
          </Text>
        </View>
        <Text style={styles.summaryText}>{data.summary}</Text>
        {data.confidence === 'limited' && !overrideActive && (
          <Text style={styles.provisionalHint}>
            Eingeschränkte Aussagekraft ({data.coveragePct} % Datenabdeckung) – Intensität
            vorsorglich auf maximal Moderat begrenzt, bis weitere Baselines (z. B. HRV,
            Ruhepuls) aufgebaut sind.
          </Text>
        )}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  container: {
    alignItems: 'center',
    gap: FitnessSpacing.md,
    paddingTop: 6,
  },
  ringWrap: {
    paddingVertical: 6,
  },
  metaBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: FitnessRadius.pill,
  },
  badgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
  },
  subMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  subMetaText: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  subMetaSep: {
    fontSize: 11,
    color: FitnessColors.textMuted,
  },
  safetyBox: {
    width: '100%',
    borderRadius: FitnessRadius.lg,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  safetyBoxRed: {
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderColor: 'rgba(255, 77, 94, 0.42)',
  },
  safetyBoxYellow: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderColor: 'rgba(245, 183, 49, 0.4)',
  },
  safetyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  safetyTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '800',
  },
  safetyMessage: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textPrimary,
  },
  summaryCard: {
    width: '100%',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 6,
  },
  intensityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  intensityLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: FitnessColors.textMuted,
  },
  intensityValue: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  summaryText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  provisionalHint: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.recoveryYellow,
    marginTop: 2,
  },
}));
