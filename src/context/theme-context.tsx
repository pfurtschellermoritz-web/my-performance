import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  Appearance,
  Platform,
  StyleSheet,
  useColorScheme as useSystemColorScheme,
  type ImageStyle,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import {
  applyActiveFitnessTheme,
  FitnessDarkColors,
  getFitnessColors,
  type FitnessColorPalette,
  type ResolvedThemeScheme,
} from '@/constants/fitness-theme';

export type ThemePreference = 'system' | 'light' | 'dark';

export const THEME_PREFERENCE_STORAGE_KEY = 'my_performance:theme_preference:v1';
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'dark';

export function isValidThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function resolveThemeScheme(
  preference: ThemePreference,
  systemScheme: 'light' | 'dark' | null | undefined
): ResolvedThemeScheme {
  if (preference === 'light') return 'light';
  if (preference === 'dark') return 'dark';
  return systemScheme === 'light' ? 'light' : 'dark';
}

interface AppThemeContextValue {
  preference: ThemePreference;
  resolvedScheme: ResolvedThemeScheme;
  isDark: boolean;
  isLoaded: boolean;
  colors: Readonly<FitnessColorPalette>;
  setPreference: (next: ThemePreference) => Promise<void>;
}

const AppThemeContext = createContext<AppThemeContextValue>({
  preference: DEFAULT_THEME_PREFERENCE,
  resolvedScheme: 'dark',
  isDark: true,
  isLoaded: false,
  colors: FitnessDarkColors,
  setPreference: async () => {},
});

export function AppThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useSystemColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>(DEFAULT_THEME_PREFERENCE);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(THEME_PREFERENCE_STORAGE_KEY)
      .then((stored) => {
        if (!active) return;
        if (isValidThemePreference(stored)) {
          setPreferenceState(stored);
        }
      })
      .catch(() => {
        // Fallback bleibt sicher auf DEFAULT_THEME_PREFERENCE ('dark')
      })
      .finally(() => {
        if (active) setIsLoaded(true);
      });

    return () => {
      active = false;
    };
  }, []);

  const resolvedScheme = resolveThemeScheme(preference, systemScheme);

  // Globale Palette synchron aktualisieren, bevor Kinder rendern
  applyActiveFitnessTheme(resolvedScheme);

  // Native iOS/Android Appearance-Override synchron halten ('unspecified' = System folgen)
  useEffect(() => {
    if (Platform.OS !== 'web' && typeof Appearance.setColorScheme === 'function') {
      try {
        Appearance.setColorScheme(preference === 'system' ? 'unspecified' : preference);
      } catch {
        // Ignorieren, falls Plattform keinen Override unterstuetzt
      }
    }
  }, [preference]);

  const setPreference = useCallback(async (next: ThemePreference) => {
    if (!isValidThemePreference(next)) return;
    setPreferenceState(next);
    try {
      await AsyncStorage.setItem(THEME_PREFERENCE_STORAGE_KEY, next);
    } catch {
      // Speicherfehler darf UI-Wechsel nicht blockieren
    }
  }, []);

  const colors = useMemo(() => getFitnessColors(resolvedScheme), [resolvedScheme]);

  const value = useMemo<AppThemeContextValue>(
    () => ({
      preference,
      resolvedScheme,
      isDark: resolvedScheme === 'dark',
      isLoaded,
      colors,
      setPreference,
    }),
    [preference, resolvedScheme, isLoaded, colors, setPreference]
  );

  return <AppThemeContext.Provider value={value}>{children}</AppThemeContext.Provider>;
}

export function useAppTheme(): AppThemeContextValue {
  return useContext(AppThemeContext);
}

type NamedStyles<T> = { [P in keyof T]: ViewStyle | TextStyle | ImageStyle };

/**
 * Erzeugt einen zentral gecachten Style-Hook fuer Komponenten.
 * `StyleSheet.create` wird pro Farbschema (`dark` / `light`) maximal einmal ausgefuehrt.
 */
export function createThemedStyles<T extends NamedStyles<T>>(
  factory: (colors: Readonly<FitnessColorPalette>, isDark: boolean) => T
): () => T {
  let cachedScheme: ResolvedThemeScheme | null = null;
  let cachedStyles: T | null = null;

  return function useThemedStyles(): T {
    const { colors, resolvedScheme, isDark } = useAppTheme();
    if (cachedScheme !== resolvedScheme || !cachedStyles) {
      cachedStyles = StyleSheet.create(factory(colors, isDark));
      cachedScheme = resolvedScheme;
    }
    return cachedStyles;
  };
}
