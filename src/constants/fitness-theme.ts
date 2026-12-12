import { Platform } from 'react-native';

export type ResolvedThemeScheme = 'light' | 'dark';

export interface FitnessColorPalette {
  background: string;
  surface: string;
  surfaceElevated: string;
  surfaceSubtle: string;
  border: string;
  borderStrong: string;

  textPrimary: string;
  textSecondary: string;
  textMuted: string;

  recoveryGreen: string;
  recoveryGreenSoft: string;
  recoveryGreenBorder: string;

  recoveryYellow: string;
  recoveryYellowSoft: string;

  recoveryRed: string;
  recoveryRedSoft: string;

  sleepDeep: string;
  sleepRem: string;
  sleepLight: string;
  sleepAwake: string;
  sleepSoft: string;

  heartCoral: string;
  heartCoralSoft: string;

  trainingBlue: string;
  trainingBlueSoft: string;

  coachViolet: string;
  coachVioletSoft: string;

  tabBarBackground: string;
  tabBarBorder: string;
  tabInactive: string;
  tabActive: string;
}

export const FitnessDarkColors: Readonly<FitnessColorPalette> = {
  background: '#000000',
  surface: '#0C0F14',
  surfaceElevated: '#13171F',
  surfaceSubtle: '#1A202B',
  border: '#1E2430',
  borderStrong: '#2C3546',

  textPrimary: '#F7F9FC',
  textSecondary: '#8D99AE',
  textMuted: '#5C6678',

  recoveryGreen: '#16E07B',
  recoveryGreenSoft: 'rgba(22, 224, 123, 0.12)',
  recoveryGreenBorder: 'rgba(22, 224, 123, 0.28)',

  recoveryYellow: '#F5B731',
  recoveryYellowSoft: 'rgba(245, 183, 49, 0.12)',

  recoveryRed: '#FF4D5E',
  recoveryRedSoft: 'rgba(255, 77, 94, 0.12)',

  sleepDeep: '#6C7BFF',
  sleepRem: '#4CC9F0',
  sleepLight: '#64748B',
  sleepAwake: '#FF8A5B',
  sleepSoft: 'rgba(108, 123, 255, 0.12)',

  heartCoral: '#FF5C77',
  heartCoralSoft: 'rgba(255, 92, 119, 0.12)',

  trainingBlue: '#38BDF8',
  trainingBlueSoft: 'rgba(56, 189, 248, 0.12)',

  coachViolet: '#A78BFA',
  coachVioletSoft: 'rgba(167, 139, 250, 0.12)',

  tabBarBackground: '#05070A',
  tabBarBorder: '#161B24',
  tabInactive: '#636E7E',
  tabActive: '#16E07B',
};

export const FitnessLightColors: Readonly<FitnessColorPalette> = {
  background: '#F4F6FA',
  surface: '#FFFFFF',
  surfaceElevated: '#EEF2F7',
  surfaceSubtle: '#E3E9F2',
  border: '#DCE3EE',
  borderStrong: '#C5D0E0',

  textPrimary: '#0F172A',
  textSecondary: '#475569',
  textMuted: '#64748B',

  recoveryGreen: '#0AA85B',
  recoveryGreenSoft: 'rgba(10, 168, 91, 0.12)',
  recoveryGreenBorder: 'rgba(10, 168, 91, 0.30)',

  recoveryYellow: '#C88708',
  recoveryYellowSoft: 'rgba(200, 135, 8, 0.12)',

  recoveryRed: '#DC2626',
  recoveryRedSoft: 'rgba(220, 38, 38, 0.12)',

  sleepDeep: '#4F46E5',
  sleepRem: '#0284C7',
  sleepLight: '#64748B',
  sleepAwake: '#EA580C',
  sleepSoft: 'rgba(79, 70, 229, 0.12)',

  heartCoral: '#E11D48',
  heartCoralSoft: 'rgba(225, 29, 72, 0.12)',

  trainingBlue: '#0284C7',
  trainingBlueSoft: 'rgba(2, 132, 199, 0.12)',

  coachViolet: '#7C3AED',
  coachVioletSoft: 'rgba(124, 58, 237, 0.12)',

  tabBarBackground: '#FFFFFF',
  tabBarBorder: '#DCE3EE',
  tabInactive: '#64748B',
  tabActive: '#0AA85B',
};

/**
 * Aktive globale Farbpalette (Standard: Dunkel).
 * Wird zentral ueber `applyActiveFitnessTheme` (ThemeProvider) aktualisiert.
 */
export const FitnessColors: FitnessColorPalette = { ...FitnessDarkColors };

export function getFitnessColors(scheme: ResolvedThemeScheme): Readonly<FitnessColorPalette> {
  return scheme === 'light' ? FitnessLightColors : FitnessDarkColors;
}

export function applyActiveFitnessTheme(scheme: ResolvedThemeScheme): void {
  Object.assign(FitnessColors, getFitnessColors(scheme));
}

export const FitnessSpacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const FitnessRadius = {
  sm: 10,
  md: 14,
  lg: 20,
  xl: 24,
  pill: 999,
} as const;

export const FitnessFonts = {
  sans: Platform.select({
    ios: 'system-ui',
    default: 'normal',
    web: 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
  }),
  rounded: Platform.select({
    ios: 'ui-rounded',
    default: 'normal',
    web: 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
  }),
  mono: Platform.select({
    ios: 'ui-monospace',
    default: 'monospace',
    web: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  }),
};

export function getRecoveryColor(score: number): string {
  if (score >= 67) return FitnessColors.recoveryGreen;
  if (score >= 34) return FitnessColors.recoveryYellow;
  return FitnessColors.recoveryRed;
}

export function getRecoverySoftColor(score: number): string {
  if (score >= 67) return FitnessColors.recoveryGreenSoft;
  if (score >= 34) return FitnessColors.recoveryYellowSoft;
  return FitnessColors.recoveryRedSoft;
}

export function getRecoveryLabel(score: number): string {
  if (score >= 67) return 'OPTIMAL';
  if (score >= 34) return 'MODERAT';
  return 'NIEDRIG';
}
