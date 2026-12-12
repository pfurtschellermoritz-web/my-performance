import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FitnessRadius, FitnessSpacing } from '@/constants/fitness-theme';
import {
  createThemedStyles,
  useAppTheme,
  type ThemePreference,
} from '@/context/theme-context';

const THEME_OPTIONS: {
  id: ThemePreference;
  label: string;
  description: string;
  icon: React.ComponentProps<typeof SymbolView>['name'];
}[] = [
  {
    id: 'system',
    label: 'System',
    description: 'Folgt automatisch der iPhone-Darstellung (Hell oder Dunkel).',
    icon: { ios: 'circle.lefthalf.filled', android: 'contrast', web: 'contrast' },
  },
  {
    id: 'light',
    label: 'Hell',
    description: 'Helle, kontrastreiche Oberfläche für gute Lesbarkeit bei Tageslicht.',
    icon: { ios: 'sun.max', android: 'light_mode', web: 'light_mode' },
  },
  {
    id: 'dark',
    label: 'Dunkel',
    description: 'Bisherige dunkle OLED-Oberfläche für ruhige Ablesbarkeit.',
    icon: { ios: 'moon.stars', android: 'dark_mode', web: 'dark_mode' },
  },
];

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const { preference, resolvedScheme, colors, setPreference } = useAppTheme();
  const styles = useStyles();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  return (
    <View style={styles.root}>
      {/* Top Bar */}
      <View
        style={[
          styles.topBar,
          { paddingTop: insets.top + (Platform.OS === 'web' ? 16 : 8) },
        ]}>
        <Pressable
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel="Zurück"
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}>
          <SymbolView
            name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
            size={16}
            tintColor={colors.textPrimary}
          />
          <Text style={styles.backText}>Zurück</Text>
        </Pressable>
        <Text style={styles.topBarTitle}>Einstellungen</Text>
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 40 },
        ]}
        showsVerticalScrollIndicator={false}>
        {/* Bereich: Darstellung */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.titleRow}>
              <View style={styles.accentBar} />
              <Text style={styles.cardTitle}>DARSTELLUNG</Text>
            </View>
            <View style={styles.activeBadge}>
              <Text style={styles.activeBadgeText}>
                {resolvedScheme === 'light' ? 'HELL AKTIV' : 'DUNKEL AKTIV'}
              </Text>
            </View>
          </View>

          <Text style={styles.subtitle}>
            Wähle das Farbschema für alle Bereiche, Diagramme und Modale der App.
          </Text>

          <View style={styles.optionsList}>
            {THEME_OPTIONS.map((option) => {
              const selected = preference === option.id;
              return (
                <Pressable
                  key={option.id}
                  onPress={() => void setPreference(option.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  style={({ pressed }) => [
                    styles.optionRow,
                    selected && styles.optionRowSelected,
                    pressed && styles.pressed,
                  ]}>
                  <View
                    style={[
                      styles.iconWrap,
                      selected && styles.iconWrapSelected,
                    ]}>
                    <SymbolView
                      name={option.icon}
                      size={18}
                      tintColor={selected ? colors.recoveryGreen : colors.textSecondary}
                    />
                  </View>

                  <View style={styles.optionTextCol}>
                    <Text
                      style={[
                        styles.optionLabel,
                        selected && styles.optionLabelSelected,
                      ]}>
                      {option.label}
                    </Text>
                    <Text style={styles.optionDescription}>{option.description}</Text>
                  </View>

                  <View style={[styles.radioOuter, selected && styles.radioOuterSelected]}>
                    {selected && <View style={styles.radioInner} />}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  root: {
    flex: 1,
    backgroundColor: FitnessColors.background,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: FitnessSpacing.lg,
    paddingBottom: FitnessSpacing.md,
    borderBottomWidth: 1,
    borderBottomColor: FitnessColors.border,
    backgroundColor: FitnessColors.background,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 4,
    minWidth: 74,
  },
  backText: {
    fontSize: 15,
    fontWeight: '600',
    color: FitnessColors.textPrimary,
  },
  topBarTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  topBarSpacer: {
    minWidth: 74,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: FitnessSpacing.lg,
    paddingTop: FitnessSpacing.lg,
    gap: FitnessSpacing.lg,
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
  },
  accentBar: {
    width: 3,
    height: 13,
    borderRadius: 2,
    backgroundColor: FitnessColors.recoveryGreen,
  },
  cardTitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: FitnessColors.textPrimary,
  },
  activeBadge: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  activeBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: FitnessColors.recoveryGreen,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 19,
    color: FitnessColors.textSecondary,
  },
  optionsList: {
    gap: 10,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 13,
  },
  optionRowSelected: {
    borderColor: FitnessColors.recoveryGreenBorder,
    backgroundColor: FitnessColors.recoveryGreenSoft,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: FitnessRadius.sm,
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapSelected: {
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  optionTextCol: {
    flex: 1,
    gap: 2,
  },
  optionLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  optionLabelSelected: {
    color: FitnessColors.recoveryGreen,
  },
  optionDescription: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: FitnessColors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterSelected: {
    borderColor: FitnessColors.recoveryGreen,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: FitnessColors.recoveryGreen,
  },
  pressed: {
    opacity: 0.78,
  },
}));
