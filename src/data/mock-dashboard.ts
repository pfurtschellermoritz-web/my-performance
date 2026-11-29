import { FitnessColors } from '@/constants/fitness-theme';

export interface RecoveryDayPoint {
  day: string;
  score: number;
  isToday?: boolean;
}

export interface SleepPhase {
  id: string;
  label: string;
  duration: string;
  minutes: number;
  percent: number;
  color: string;
}

export interface HeartRateZone {
  zone: string;
  label: string;
  percent: number;
  color: string;
}

export const DASHBOARD_DATA = {
  athleteName: 'Demo Athlet',
  appTitle: 'MY PERFORMANCE',
  statusBadge: 'BEREIT FÜR BELASTUNG',

  recovery: {
    score: 82,
    headline: 'Sehr gute Regeneration',
    summary:
      'HRV und Ruhepuls liegen im oberen Bereich. Dein Körper ist heute bereit für intensive Reize.',
    strainTarget: '14,0 – 16,5',
    weeklyTrend: [
      { day: 'Mo', score: 64 },
      { day: 'Di', score: 71 },
      { day: 'Mi', score: 56 },
      { day: 'Do', score: 76 },
      { day: 'Fr', score: 80 },
      { day: 'Sa', score: 74 },
      { day: 'Heute', score: 82, isToday: true },
    ] as RecoveryDayPoint[],
  },

  sleep: {
    durationShort: '8 Std. 12 Min.',
    durationFull: '8 Stunden 12 Minuten',
    qualityScore: 91,
    qualityLabel: 'Sehr gut',
    window: '22:48 – 07:00',
    efficiency: '95 %',
    phases: [
      {
        id: 'deep',
        label: 'Tiefschlaf',
        duration: '1 Std. 52 Min.',
        minutes: 112,
        percent: 23,
        color: FitnessColors.sleepDeep,
      },
      {
        id: 'rem',
        label: 'REM-Schlaf',
        duration: '2 Std. 06 Min.',
        minutes: 126,
        percent: 26,
        color: FitnessColors.sleepRem,
      },
      {
        id: 'light',
        label: 'Leichtschlaf',
        duration: '3 Std. 50 Min.',
        minutes: 230,
        percent: 46,
        color: FitnessColors.sleepLight,
      },
      {
        id: 'awake',
        label: 'Wach',
        duration: '24 Min.',
        minutes: 24,
        percent: 5,
        color: FitnessColors.sleepAwake,
      },
    ] as SleepPhase[],
  },

  vitals: {
    hrv: {
      value: 65,
      unit: 'ms',
      delta: '+6 %',
      baseline: '7-Tage-Ø 61 ms',
      trend: [57, 60, 55, 62, 63, 61, 65],
    },
    restingHeartRate: {
      value: 48,
      unit: 'bpm',
      delta: '-2 bpm',
      baseline: '7-Tage-Ø 50 bpm',
      trend: [51, 50, 52, 49, 49, 50, 48],
    },
    heartRate: {
      current: 56,
      average: 62,
      min: 46,
      max: 164,
      unit: 'bpm',
      status: 'Ruhiger Verlauf',
      timeline: [48, 47, 50, 61, 70, 66, 148, 128, 76, 63, 58, 56],
    },
  },

  lastRun: {
    title: 'Grundlagenlauf',
    dateLabel: 'Gestern · 18:15 Uhr',
    distance: '12,4',
    distanceUnit: 'km',
    pace: '5:35',
    paceUnit: 'min/km',
    duration: '1:09:14',
    durationSub: '69 Min.',
    avgHeartRate: 148,
    maxHeartRate: 164,
    calories: '842 kcal',
    zones: [
      { zone: 'Z1', label: 'Sehr leicht', percent: 8, color: '#64748B' },
      { zone: 'Z2', label: 'Grundlage', percent: 44, color: FitnessColors.trainingBlue },
      { zone: 'Z3', label: 'Aerob', percent: 34, color: FitnessColors.recoveryGreen },
      { zone: 'Z4', label: 'Schwelle', percent: 12, color: FitnessColors.recoveryYellow },
      { zone: 'Z5', label: 'Maximal', percent: 2, color: FitnessColors.heartCoral },
    ] as HeartRateZone[],
  },

  recommendation: {
    badge: 'KI-TAGESEMPFEHLUNG',
    workoutType: 'Tempodauerlauf · Qualitätsreiz',
    title: 'Perfekter Tag für gezielte Tempoarbeit',
    description:
      'Mit 82 % Recovery und 65 ms HRV bist du heute voll belastbar. Nach deinem 12,4 km Lauf gestern empfehlen sich 9 km gesamt mit 4 × 1.000 m im zügigen Schwellentempo (ca. 5:05 min/km) und 2 Min. Trabpause.',
    targets: [
      { label: 'Dauer', value: '50 Min.' },
      { label: 'Ziel-Puls', value: '148–162 bpm' },
      { label: 'Intensität', value: 'Hoch' },
    ],
  },
};

export function getFormattedGermanDate(): string {
  const now = new Date();
  const weekdays = [
    'SONNTAG',
    'MONTAG',
    'DIENSTAG',
    'MITTWOCH',
    'DONNERSTAG',
    'FREITAG',
    'SAMSTAG',
  ];
  const months = [
    'JAN',
    'FEB',
    'MÄR',
    'APR',
    'MAI',
    'JUN',
    'JUL',
    'AUG',
    'SEP',
    'OKT',
    'NOV',
    'DEZ',
  ];
  return `${weekdays[now.getDay()]}, ${now.getDate()}. ${months[now.getMonth()]}`;
}
