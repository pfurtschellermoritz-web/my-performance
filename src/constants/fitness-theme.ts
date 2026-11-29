import { Platform } from 'react-native';

export const FitnessColors = {
  background: '#07090C',
  surface: '#11151C',
  surfaceElevated: '#181E27',
  surfaceSubtle: '#1E2530',
  border: '#232B37',
  borderStrong: '#2E3847',

  textPrimary: '#F5F7FA',
  textSecondary: '#94A0B2',
  textMuted: '#636E7E',

  recoveryGreen: '#16E07B',
  recoveryGreenSoft: 'rgba(22, 224, 123, 0.14)',
  recoveryGreenBorder: 'rgba(22, 224, 123, 0.32)',

  recoveryYellow: '#F5B731',
  recoveryYellowSoft: 'rgba(245, 183, 49, 0.14)',

  recoveryRed: '#FF4D5E',
  recoveryRedSoft: 'rgba(255, 77, 94, 0.14)',

  sleepDeep: '#6C7BFF',
  sleepRem: '#4CC9F0',
  sleepLight: '#64748B',
  sleepAwake: '#FF8A5B',
  sleepSoft: 'rgba(108, 123, 255, 0.14)',

  heartCoral: '#FF5C77',
  heartCoralSoft: 'rgba(255, 92, 119, 0.14)',

  trainingBlue: '#38BDF8',
  trainingBlueSoft: 'rgba(56, 189, 248, 0.14)',

  coachViolet: '#A78BFA',
  coachVioletSoft: 'rgba(167, 139, 250, 0.14)',

  tabBarBackground: '#0B0E14',
  tabBarBorder: '#1C222C',
  tabInactive: '#6B7687',
  tabActive: '#16E07B',
} as const;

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
