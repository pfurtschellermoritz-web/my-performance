import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable } from 'react-native';

import { FitnessRadius } from '@/constants/fitness-theme';
import { createThemedStyles, useAppTheme } from '@/context/theme-context';

export function SettingsButton() {
  const { colors } = useAppTheme();
  const styles = useStyles();

  return (
    <Pressable
      onPress={() => router.push('/settings')}
      accessibilityRole="button"
      accessibilityLabel="Einstellungen öffnen"
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
      <SymbolView
        name={{ ios: 'gearshape', android: 'settings', web: 'settings' }}
        size={16}
        tintColor={colors.textSecondary}
      />
    </Pressable>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  button: {
    width: 34,
    height: 34,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.72,
  },
}));
