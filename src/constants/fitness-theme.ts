import { Platform } from 'react-native';

export const FitnessColors = {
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
