import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import { createThemedStyles } from '@/context/theme-context';

interface PreviewHighlight {
  label: string;
  value: string;
}

interface SectionPlaceholderProps {
  kicker: string;
  title: string;
  description: string;
  accentColor: string;
  accentSoft: string;
  icon: {
    ios: SFSymbol;
    android: AndroidSymbol;
    web: AndroidSymbol;
  };
  highlights: PreviewHighlight[];
  plannedFeatures: string[];
}

export function SectionPlaceholder({
  kicker,
  title,
  description,
  accentColor,
  accentSoft,
  icon,
  highlights,
  plannedFeatures,
}: SectionPlaceholderProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  return (
    <ScrollView
      style={styles.scrollView}
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: insets.top + FitnessSpacing.lg,
          paddingBottom: insets.bottom + 100,
        },
      ]}
      showsVerticalScrollIndicator={false}>
      <Text style={styles.kicker}>{kicker}</Text>
      <Text style={styles.pageTitle}>{title}</Text>

      <View style={styles.heroCard}>
        <View style={[styles.iconCircle, { backgroundColor: accentSoft }]}>
          <SymbolView name={icon} size={28} tintColor={accentColor} />
        </View>
        <Text style={styles.heroDescription}>{description}</Text>

        <View style={styles.highlightsRow}>
          {highlights.map((item) => (
            <View key={item.label} style={styles.highlightBox}>
              <Text style={styles.highlightLabel}>{item.label}</Text>
              <Text style={[styles.highlightValue, { color: accentColor }]}>{item.value}</Text>
            </View>
          ))}
        </View>
      </View>

      <View style={styles.planCard}>
        <Text style={styles.planHeader}>NÄCHSTE AUSBAUSTUFEN</Text>
        <View style={styles.planList}>
          {plannedFeatures.map((feature) => (
            <View key={feature} style={styles.planItem}>
              <View style={[styles.planDot, { backgroundColor: accentColor }]} />
              <Text style={styles.planText}>{feature}</Text>
            </View>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  scrollView: {
    flex: 1,
    backgroundColor: FitnessColors.background,
  },
  content: {
    paddingHorizontal: 18,
    gap: FitnessSpacing.lg,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
    color: FitnessColors.textMuted,
    textTransform: 'uppercase',
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.6,
    marginTop: -8,
  },
  heroCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.xl,
    gap: FitnessSpacing.lg,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: FitnessRadius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroDescription: {
    fontSize: 14,
    lineHeight: 21,
    color: FitnessColors.textSecondary,
  },
  highlightsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  highlightBox: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
  },
  highlightLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: FitnessColors.textMuted,
  },
  highlightValue: {
    fontSize: 18,
    fontWeight: '800',
    marginTop: 4,
    fontVariant: ['tabular-nums'],
  },
  planCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.xl,
    gap: FitnessSpacing.md,
  },
  planHeader: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.3,
    color: FitnessColors.textMuted,
  },
  planList: {
    gap: 12,
  },
  planItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  planDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  planText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    color: FitnessColors.textPrimary,
  },
}));
