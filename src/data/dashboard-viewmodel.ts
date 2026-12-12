import type {
  ChartDataPoint,
  DashboardTimeRange,
} from '@/components/dashboard/metric-charts';
import { FitnessColors, getRecoveryColor } from '@/constants/fitness-theme';
import {
  DASHBOARD_DATA,
  type HeartRateZone,
  type SleepPhase,
} from '@/data/mock-dashboard';
import type { RecoveryHeroViewData } from '@/data/recovery-viewmodel';
import {
  filterAmazfitHealthRows,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import {
  formatShortDateDe as formatCoachShortDate,
  getIntensityLabel,
  type ActiveAdaptivePlanBundle,
  type TrainingPlanSessionRow,
  type TrainingPlanWeekRow,
} from '@/services/running-coach';
import {
  formatActivityDateTime,
  formatActivityDuration,
  formatDistanceKm,
  formatPaceMinPerKm,
  getGermanCategoryLabel,
  getGermanSportLabel,
  getTodayIsoVienna,
  type StravaActivityCategory,
  type StravaActivityRow,
  type StravaConnectionStatus,
} from '@/services/strava';

export type DataMode = 'live' | 'empty' | 'demo';

export interface PeriodSummaryViewData {
  range: DashboardTimeRange;
  title: string;
  badgeText: string;
  trackedDays: number;
  targetDays: number;
  dateSpanText: string;
  note: string;
  averages: { label: string; value: string; unit?: string }[];
}

export interface RecoveryMetricTile {
  label: string;
  value: string;
  unit?: string;
  accentColor?: string;
}

export interface RecoveryViewData {
  score: number | null;
  ringLabel: string;
  ringStatusText: string;
  badgeText: string;
  badgeColor: string;
  badgeBackground: string;
  headline: string;
  summary: string;
  pillLabel: string;
  pillValue: string;
  metrics: RecoveryMetricTile[];
  trendTitle: string;
  trendSubtitle: string;
  trendPoints: ChartDataPoint[];
  trendEmptyNote?: string;
}

export interface SleepViewData {
  hasData: boolean;
  badgeText: string;
  durationShort: string;
  durationSub: string;
  rightPillLabel: string;
  rightPillValue: string;
  windowStart: string | null;
  windowEnd: string | null;
  qualitySummary: string;
  phases: SleepPhase[];
  phasesEmptyNote?: string;
  napNote?: string;
  trendTitle?: string;
  trendSubtitle?: string;
  trendPoints: ChartDataPoint[];
}

export interface HeartRateViewData {
  hasData: boolean;
  badgeText: string;
  restingBpm: number | null;
  restingDeltaText: string;
  restingBaselineText: string;
  avgBpm: number | null;
  minBpm: number | null;
  maxBpm: number | null;
  sampleCount: number;
  hrv: {
    available: boolean;
    valueText: string;
    unit: string;
    badgeText: string;
    note: string;
  };
  restingTrendTitle: string;
  restingTrendSubtitle: string;
  restingTrendPoints: ChartDataPoint[];
  avgTrendTitle: string;
  avgTrendSubtitle: string;
  avgTrendPoints: ChartDataPoint[];
}

export interface StressViewData {
  hasData: boolean;
  badgeText: string;
  categoryLabel: string;
  avg: number | null;
  max: number | null;
  latest: number | null;
  sampleCount: number;
  trendTitle: string;
  trendSubtitle: string;
  trendPoints: ChartDataPoint[];
}

export interface Spo2ViewData {
  hasData: boolean;
  badgeText: string;
  avg: number | null;
  min: number | null;
  latest: number | null;
  sampleCount: number;
  trendTitle: string;
  trendSubtitle: string;
  trendPoints: ChartDataPoint[];
}

export interface ActivityViewData {
  hasData: boolean;
  badgeText: string;
  steps: number | null;
  stepsTarget: number | null;
  calories: number | null;
  caloriesTarget: number | null;
  weeklyStepsTotalText: string;
  weeklyStepsAvgText: string;
  stepsTrendTitle: string;
  stepsTrendSubtitle: string;
  stepsTrendPoints: ChartDataPoint[];
}

export interface LatestStravaWorkoutViewData {
  name: string;
  sportLabel: string;
  categoryLabel: string;
  category: StravaActivityCategory;
  dateTimeText: string;
  durationText: string;
  distanceText: string | null; // Nur bei Lauf-/Distanzaktivitäten, niemals bei Krafttraining
  paceText: string | null; // Nur bei Laufaktivitäten, sofern berechenbar
  avgHeartRateText: string;
  maxHeartRateText: string;
  elevationText: string | null;
  isPrivate: boolean;
}

export interface StravaSummaryViewData {
  isConnected: boolean;
  hasTodayData: boolean;
  todayDateLabel: string;
  todayWorkoutCount: number | null;
  todayDistanceKmText: string;
  todayDurationText: string;
  todayElevationText: string;
  latestActivity: LatestStravaWorkoutViewData | null;
}

export interface TrainingViewData {
  badgeText: string;
  title: string;
  subtitle: string;
  isDemoRun?: boolean;
  vo2Max: number | null;
  trainingLoad: number | null;
  fullRecoveryTimeRaw: string | null;
  loadTrendTitle: string;
  loadTrendSubtitle: string;
  loadTrendPoints: ChartDataPoint[];
  strava: StravaSummaryViewData;
  // Demo-Modus Felder (behalten ursprüngliche Demo-Laufkarte bei)
  demoTiles?: {
    label: string;
    value: string;
    unit?: string;
    hint?: string;
    valueColor?: string;
  }[];
  demoZones?: HeartRateZone[];
  demoZonesSummary?: string;
}

export interface RecommendationViewData {
  badge: string;
  workoutType: string;
  title: string;
  description: string;
  targets: { label: string; value: string }[];
}

export interface RecentDaySummary {
  dateIso: string;
  dateLabel: string;
  weekdayShort: string;
  sleepText: string;
  restingHrText: string;
  stressText: string;
  spo2Text: string;
  stepsText: string;
}

export interface TopRingsViewData {
  sleepScore: number | null;
  recoveryScore: number | null;
  trainingLoad: number | null;
}

export interface DailyOverviewViewData {
  sleepDuration: string;
  restingHr: string;
  steps: string;
  coachHint: string | null;
}

export interface HeaderOverviewItem {
  label: string;
  value: string;
  unit?: string;
  accentColor?: string;
}

export interface DashboardViewModel {
  mode: DataMode;
  timeRange: DashboardTimeRange;
  counts: { days7: number; days30: number };
  dataSourceLabel: string;
  syncSubtitle: string;
  topRings: TopRingsViewData;
  dailyOverview: DailyOverviewViewData;
  headerOverview: HeaderOverviewItem[];
  periodSummary: PeriodSummaryViewData;
  recovery: RecoveryViewData;
  sleep: SleepViewData;
  heartRate: HeartRateViewData;
  stress: StressViewData;
  spo2: Spo2ViewData;
  activity: ActivityViewData;
  training: TrainingViewData;
  recommendation: RecommendationViewData;
  recentDays: RecentDaySummary[];
}

// --- Formatierungs-Helfer ---

const WEEKDAYS_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function parseIsoDateLocal(dateIso: string): Date {
  const [year, month, day] = dateIso.split('-').map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}

function formatShortGermanDate(dateIso: string): string {
  const d = parseIsoDateLocal(dateIso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.`;
}

function formatWeekdayShort(dateIso: string): string {
  return WEEKDAYS_SHORT[parseIsoDateLocal(dateIso).getDay()] ?? '';
}

function formatDayLabel(dateIso: string, showDate: boolean): string {
  return showDate ? formatShortGermanDate(dateIso) : formatWeekdayShort(dateIso);
}

function formatMinutesShort(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  if (hours === 0) return `${mins} Min.`;
  return `${hours} Std. ${String(mins).padStart(2, '0')} Min.`;
}

function formatMinutesFull(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  if (hours === 0) return `${mins} Minuten`;
  const hourWord = hours === 1 ? 'Stunde' : 'Stunden';
  const minWord = mins === 1 ? 'Minute' : 'Minuten';
  return `${hours} ${hourWord} ${mins} ${minWord}`;
}

function formatMinutesCompactHours(totalMinutes: number): string {
  const hours = totalMinutes / 60;
  return `${hours.toFixed(1).replace('.', ',')}h`;
}

function formatMinuteOfDay(minute: number | null): string | null {
  if (minute === null || minute === undefined || Number.isNaN(minute)) return null;
  const normalized = ((Math.round(minute) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatSyncTimestamp(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}. · ${hh}:${min} Uhr`;
}

export function formatNumberDe(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function formatCompactSteps(steps: number): string {
  if (steps >= 1000) {
    return `${(steps / 1000).toFixed(1).replace('.', ',')}k`;
  }
  return String(steps);
}

function formatDurationSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')} Min.`;
}

function getSleepQualityLabel(score: number): string {
  if (score >= 85) return 'Sehr gut';
  if (score >= 70) return 'Gut';
  if (score >= 55) return 'Ausreichend';
  return 'Verbesserbar';
}

function getStressCategoryLabel(stress: number | null): string {
  if (stress === null) return 'Nicht verfügbar';
  if (stress <= 29) return 'Entspannt';
  if (stress <= 59) return 'Normal';
  if (stress <= 79) return 'Moderat';
  return 'Erhöht';
}

function averageOf(values: (number | null | undefined)[]): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
  if (valid.length === 0) return null;
  return valid.reduce((sum, v) => sum + v, 0) / valid.length;
}

function sumOf(values: (number | null | undefined)[]): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
  if (valid.length === 0) return null;
  return valid.reduce((sum, v) => sum + v, 0);
}

// --- Demo-Daten ViewModel (unveränderte Beispieldaten) ---

export function buildDemoDashboardViewModel(
  timeRange: DashboardTimeRange = 'today'
): DashboardViewModel {
  const demoDays = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'Heute'];
  const demoRecoveryPoints: ChartDataPoint[] = DASHBOARD_DATA.recovery.weeklyTrend.map(
    (item, idx) => ({
      key: `demo-rec-${idx}`,
      label: item.day,
      value: item.score,
      color: getRecoveryColor(item.score),
      isLatest: item.isToday,
    })
  );

  const demoRhrPoints: ChartDataPoint[] = DASHBOARD_DATA.vitals.restingHeartRate.trend.map(
    (val, idx) => ({
      key: `demo-rhr-${idx}`,
      label: demoDays[idx] ?? `T${idx + 1}`,
      value: val,
      isLatest: idx === DASHBOARD_DATA.vitals.restingHeartRate.trend.length - 1,
    })
  );

  return {
    mode: 'demo',
    timeRange,
    counts: { days7: 7, days30: 7 },
    dataSourceLabel: 'DEMO-DATEN',
    syncSubtitle: 'Beispieldaten – melde dich an, um deine Amazfit Balance 2 anzuzeigen',
    topRings: {
      sleepScore: DASHBOARD_DATA.sleep.qualityScore,
      recoveryScore: DASHBOARD_DATA.recovery.score,
      trainingLoad: 78,
    },
    dailyOverview: {
      sleepDuration: DASHBOARD_DATA.sleep.durationShort,
      restingHr: `${DASHBOARD_DATA.vitals.restingHeartRate.value} bpm`,
      steps: '11.420',
      coachHint: DASHBOARD_DATA.recommendation.title,
    },
    headerOverview: [
      { label: 'SCHLAF', value: DASHBOARD_DATA.sleep.durationShort, accentColor: FitnessColors.sleepRem },
      { label: 'RUHEPULS', value: String(DASHBOARD_DATA.vitals.restingHeartRate.value), unit: 'bpm', accentColor: FitnessColors.heartCoral },
      { label: 'LOAD', value: '78', accentColor: FitnessColors.trainingBlue },
      { label: 'SCHRITTE', value: '11,4k', accentColor: FitnessColors.recoveryGreen },
    ],
    periodSummary: {
      range: timeRange,
      title: timeRange === '30d' ? '30-Tage-Auswertung (Demo)' : '7-Tage-Überblick (Demo)',
      badgeText: 'DEMO',
      trackedDays: 7,
      targetDays: timeRange === '30d' ? 30 : 7,
      dateSpanText: 'Beispieldaten',
      note: 'Im Demo-Modus werden Beispielwerte angezeigt. Melde dich an, um deine echten Balance-2-Daten zu sehen.',
      averages: [
        { label: 'Ø Ruhepuls', value: '50', unit: 'bpm' },
        { label: 'Ø Schlaf', value: '7,9', unit: 'Std.' },
        { label: 'Ø Stress', value: '32', unit: '/100' },
      ],
    },
    recovery: {
      score: DASHBOARD_DATA.recovery.score,
      ringLabel: 'RECOVERY',
      ringStatusText: 'OPTIMAL',
      badgeText: 'DEMO · GRÜNE ZONE',
      badgeColor: FitnessColors.recoveryYellow,
      badgeBackground: FitnessColors.recoveryYellowSoft,
      headline: DASHBOARD_DATA.recovery.headline,
      summary: DASHBOARD_DATA.recovery.summary,
      pillLabel: 'EMPFOHLENE BELASTUNG',
      pillValue: DASHBOARD_DATA.recovery.strainTarget,
      metrics: [
        { label: 'SCHLAF-SCORE', value: `${DASHBOARD_DATA.sleep.qualityScore}`, unit: '%', accentColor: FitnessColors.sleepRem },
        { label: 'SCHLAFDAUER', value: DASHBOARD_DATA.sleep.durationShort, accentColor: FitnessColors.sleepDeep },
        { label: 'RUHEPULS', value: String(DASHBOARD_DATA.vitals.restingHeartRate.value), unit: 'bpm', accentColor: FitnessColors.heartCoral },
        { label: 'TRAINING LOAD', value: '78', accentColor: FitnessColors.trainingBlue },
      ],
      trendTitle: '7-TAGE-VERLAUF (DEMO)',
      trendSubtitle: 'Ø 72 %',
      trendPoints: demoRecoveryPoints,
    },
    sleep: {
      hasData: true,
      badgeText: `QUALITÄT ${DASHBOARD_DATA.sleep.qualityScore} %`,
      durationShort: DASHBOARD_DATA.sleep.durationShort,
      durationSub: `${DASHBOARD_DATA.sleep.durationFull} · ${DASHBOARD_DATA.sleep.window}`,
      rightPillLabel: 'EFFIZIENZ',
      rightPillValue: DASHBOARD_DATA.sleep.efficiency,
      windowStart: '22:48',
      windowEnd: '07:00',
      qualitySummary: `Schlafqualität: ${DASHBOARD_DATA.sleep.qualityLabel}`,
      phases: DASHBOARD_DATA.sleep.phases,
      trendPoints: [],
    },
    heartRate: {
      hasData: true,
      badgeText: 'DEMO-WERTE',
      restingBpm: DASHBOARD_DATA.vitals.restingHeartRate.value,
      restingDeltaText: DASHBOARD_DATA.vitals.restingHeartRate.delta,
      restingBaselineText: DASHBOARD_DATA.vitals.restingHeartRate.baseline,
      avgBpm: DASHBOARD_DATA.vitals.heartRate.average,
      minBpm: DASHBOARD_DATA.vitals.heartRate.min,
      maxBpm: DASHBOARD_DATA.vitals.heartRate.max,
      sampleCount: 1440,
      hrv: {
        available: true,
        valueText: String(DASHBOARD_DATA.vitals.hrv.value),
        unit: 'ms',
        badgeText: 'DEMO',
        note: DASHBOARD_DATA.vitals.hrv.baseline,
      },
      restingTrendTitle: '7-TAGE RUHEPULS (DEMO)',
      restingTrendSubtitle: 'Ø 50 bpm',
      restingTrendPoints: demoRhrPoints,
      avgTrendTitle: '7-TAGE Ø-HERZFREQUENZ (DEMO)',
      avgTrendSubtitle: 'Ø 62 bpm',
      avgTrendPoints: [
        { key: 'd1', label: 'Mo', value: 64 },
        { key: 'd2', label: 'Di', value: 61 },
        { key: 'd3', label: 'Mi', value: 66 },
        { key: 'd4', label: 'Do', value: 60 },
        { key: 'd5', label: 'Fr', value: 63 },
        { key: 'd6', label: 'Sa', value: 65 },
        { key: 'd7', label: 'Heute', value: 62, isLatest: true },
      ],
    },
    stress: {
      hasData: true,
      badgeText: 'DEMO · NORMAL',
      categoryLabel: 'Normal',
      avg: 32,
      max: 64,
      latest: 28,
      sampleCount: 24,
      trendTitle: '7-TAGE STRESS (DEMO)',
      trendSubtitle: 'Ø 34',
      trendPoints: [
        { key: 's1', label: 'Mo', value: 38 },
        { key: 's2', label: 'Di', value: 31 },
        { key: 's3', label: 'Mi', value: 42 },
        { key: 's4', label: 'Do', value: 29 },
        { key: 's5', label: 'Fr', value: 35 },
        { key: 's6', label: 'Sa', value: 30 },
        { key: 's7', label: 'Heute', value: 32, isLatest: true },
      ],
    },
    spo2: {
      hasData: true,
      badgeText: 'DEMO · NORMAL',
      avg: 97.8,
      min: 95,
      latest: 98,
      sampleCount: 16,
      trendTitle: '7-TAGE SPO2 (DEMO)',
      trendSubtitle: 'Ø 97,7 %',
      trendPoints: [
        { key: 'o1', label: 'Mo', value: 97.4, displayValue: '97,4' },
        { key: 'o2', label: 'Di', value: 97.9, displayValue: '97,9' },
        { key: 'o3', label: 'Mi', value: 97.5, displayValue: '97,5' },
        { key: 'o4', label: 'Do', value: 98.1, displayValue: '98,1' },
        { key: 'o5', label: 'Fr', value: 97.6, displayValue: '97,6' },
        { key: 'o6', label: 'Sa', value: 97.8, displayValue: '97,8' },
        { key: 'o7', label: 'Heute', value: 97.8, displayValue: '97,8', isLatest: true },
      ],
    },
    activity: {
      hasData: true,
      badgeText: 'DEMO',
      steps: 11420,
      stepsTarget: 10000,
      calories: 720,
      caloriesTarget: 650,
      weeklyStepsTotalText: '68.450',
      weeklyStepsAvgText: '9.779 / Tag',
      stepsTrendTitle: 'WOCHENÜBERSICHT SCHRITTE (DEMO)',
      stepsTrendSubtitle: 'Ø 9.779 / Tag',
      stepsTrendPoints: [
        { key: 'st1', label: 'Mo', value: 8400, displayValue: '8,4k' },
        { key: 'st2', label: 'Di', value: 10200, displayValue: '10,2k' },
        { key: 'st3', label: 'Mi', value: 7850, displayValue: '7,9k' },
        { key: 'st4', label: 'Do', value: 9900, displayValue: '9,9k' },
        { key: 'st5', label: 'Fr', value: 11100, displayValue: '11,1k' },
        { key: 'st6', label: 'Sa', value: 9580, displayValue: '9,6k' },
        { key: 'st7', label: 'Heute', value: 11420, displayValue: '11,4k', isLatest: true },
      ],
    },
    training: {
      badgeText: DASHBOARD_DATA.lastRun.dateLabel.toUpperCase(),
      title: DASHBOARD_DATA.lastRun.title,
      subtitle: `Laufen · ${DASHBOARD_DATA.lastRun.calories} · Max ${DASHBOARD_DATA.lastRun.maxHeartRate} bpm`,
      isDemoRun: true,
      vo2Max: 52,
      trainingLoad: 78,
      fullRecoveryTimeRaw: null,
      loadTrendTitle: '7-TAGE TRAINING LOAD (DEMO)',
      loadTrendSubtitle: 'Ø 72',
      loadTrendPoints: [],
      strava: {
        isConnected: false,
        hasTodayData: false,
        todayDateLabel: 'Heute',
        todayWorkoutCount: null,
        todayDistanceKmText: '–',
        todayDurationText: '–',
        todayElevationText: '–',
        latestActivity: null,
      },
      demoTiles: [
        {
          label: 'DISTANZ',
          value: DASHBOARD_DATA.lastRun.distance,
          unit: DASHBOARD_DATA.lastRun.distanceUnit,
        },
        {
          label: 'PACE',
          value: DASHBOARD_DATA.lastRun.pace,
          unit: DASHBOARD_DATA.lastRun.paceUnit,
        },
        {
          label: 'TRAININGSDAUER',
          value: DASHBOARD_DATA.lastRun.duration,
          hint: DASHBOARD_DATA.lastRun.durationSub,
        },
        {
          label: 'HERZFREQUENZ',
          value: String(DASHBOARD_DATA.lastRun.avgHeartRate),
          unit: 'bpm',
          hint: `Ø HF · Max ${DASHBOARD_DATA.lastRun.maxHeartRate}`,
          valueColor: FitnessColors.heartCoral,
        },
      ],
      demoZones: DASHBOARD_DATA.lastRun.zones,
      demoZonesSummary: '78 % aerob (Z2–Z3)',
    },
    recommendation: {
      badge: `${DASHBOARD_DATA.recommendation.badge} (DEMO)`,
      workoutType: DASHBOARD_DATA.recommendation.workoutType,
      title: DASHBOARD_DATA.recommendation.title,
      description: DASHBOARD_DATA.recommendation.description,
      targets: DASHBOARD_DATA.recommendation.targets,
    },
    recentDays: [],
  };
}

// --- Echte Supabase-Daten ViewModel (keine erfundenen Werte, keine künstlichen Tage!) ---

export interface LiveStravaContext {
  status: StravaConnectionStatus | null;
  latestActivity: StravaActivityRow | null;
}

function buildLatestStravaWorkoutView(
  activity: StravaActivityRow | null
): LatestStravaWorkoutViewData | null {
  if (!activity) return null;

  const isRunning = activity.activity_category === 'running';
  const isStrength = activity.activity_category === 'strength';
  const hasDistance = !isStrength && Number(activity.distance_m) > 0;
  const hasElevation = !isStrength && Number(activity.total_elevation_gain_m) > 0;

  return {
    name: activity.name,
    sportLabel: getGermanSportLabel(activity.sport_type),
    categoryLabel: getGermanCategoryLabel(activity.activity_category),
    category: activity.activity_category,
    dateTimeText: formatActivityDateTime(activity.start_date),
    durationText: formatActivityDuration(activity.moving_time_sec),
    distanceText: hasDistance ? formatDistanceKm(activity.distance_m) : null,
    paceText: isRunning ? formatPaceMinPerKm(activity.average_pace_sec_per_km) : null,
    avgHeartRateText:
      activity.has_heartrate && activity.average_heartrate !== null
        ? `${Math.round(Number(activity.average_heartrate))} bpm`
        : '–',
    maxHeartRateText:
      activity.has_heartrate && activity.max_heartrate !== null
        ? `${Math.round(Number(activity.max_heartrate))} bpm`
        : '–',
    elevationText: hasElevation
      ? `${Math.round(Number(activity.total_elevation_gain_m))} hm`
      : null,
    isPrivate: activity.is_private,
  };
}

function buildSessionDescription(
  session: TrainingPlanSessionRow,
  week: TrainingPlanWeekRow | null
): string {
  const parts: string[] = [];
  if (session.notes && session.notes.trim().length > 0) {
    parts.push(session.notes.trim());
  }
  const hasRealPace =
    session.workout_type !== 'rest' &&
    session.workout_type !== 'strength' &&
    session.target_pace_range &&
    session.target_pace_range !== 'Kein Tempo-Ziel';
  if (hasRealPace) {
    parts.push(`Tempo: ${session.target_pace_range}`);
  }
  if (session.target_hr_hint && session.target_hr_hint.trim().length > 0) {
    parts.push(`HF: ${session.target_hr_hint.trim()}`);
  }
  if (parts.length > 0) {
    return parts.join(' · ');
  }
  if (week?.focus_summary && week.focus_summary.trim().length > 0) {
    return week.focus_summary.trim();
  }
  if (session.workout_type === 'rest') {
    return 'Heute steht laut aktivem Laufplan ein geplanter Ruhetag zur Erholung an.';
  }
  return 'Geplante Einheit aus deinem aktiven KI-Laufplan.';
}

/**
 * Loest die Dashboard-Karte "KI-Laufcoach" strikt aus derselben Quelle der Wahrheit
 * wie der KI-Laufcoach-Tab (`ActiveAdaptivePlanBundle`) fuer exakt `todayIso` (Europe/Vienna) auf.
 *
 * Regeln:
 * - Nur eine Einheit mit `session_date === todayIso` wird angezeigt (niemals gestern/morgen).
 * - Expliziter Ruhetag (`workout_type === 'rest'`) wird als Ruhetag angezeigt.
 * - Bei aktivem Plan ohne heutigen Eintrag: neutraler Hinweis.
 * - Bei fehlendem aktivem Plan: neutraler Hinweis (niemals veraltete gespeicherte Eintraege).
 */
export function buildTodayCoachPlanPreview(params: {
  activePlan: ActiveAdaptivePlanBundle | null | undefined;
  todayIso: string;
}): { recommendation: RecommendationViewData; coachHint: string | null } {
  const { activePlan, todayIso } = params;
  const shortToday = formatCoachShortDate(todayIso);

  if (!activePlan || !activePlan.plan || activePlan.plan.status !== 'active') {
    return {
      recommendation: {
        badge: `KI-LAUFCOACH · ${shortToday}`,
        workoutType: 'Kein aktiver Plan',
        title: 'Kein aktiver Laufplan',
        description:
          'Erstelle oder aktiviere deinen Trainingsplan im KI-Laufcoach, um hier täglich deine geplante Einheit zu sehen.',
        targets: [
          { label: 'Einheit', value: '–' },
          { label: 'Intensität', value: '–' },
          { label: 'Fokus', value: 'Plan starten' },
        ],
      },
      coachHint: null,
    };
  }

  const sessions =
    activePlan.allSessions.length > 0
      ? activePlan.allSessions
      : activePlan.currentWeekSessions;

  const todaySession = sessions.find((s) => s.session_date === todayIso) ?? null;
  const todayWeek =
    (todaySession
      ? activePlan.weeks.find((w) => w.id === todaySession.week_id)
      : activePlan.weeks.find((w) => w.start_date <= todayIso && w.end_date >= todayIso)) ??
    null;

  const weekPrefix = todayWeek ? `Woche ${todayWeek.week_number} · ` : '';

  if (!todaySession) {
    return {
      recommendation: {
        badge: `KI-LAUFCOACH · HEUTE (${shortToday})`,
        workoutType: `${weekPrefix}Keine Einheit geplant`,
        title: 'Heute keine Einheit im Plan',
        description: `Für heute (${shortToday}) ist im aktiven Laufplan weder eine Trainingseinheit noch ein Ruhetag hinterlegt.`,
        targets: [
          { label: 'Einheit', value: 'Offen' },
          { label: 'Intensität', value: '–' },
          { label: 'Fokus', value: todayWeek ? `Woche ${todayWeek.week_number}` : 'Plan öffnen' },
        ],
      },
      coachHint: null,
    };
  }

  const isRest = todaySession.workout_type === 'rest';
  const hasDistance = !isRest && Number(todaySession.target_distance_km) > 0;
  const durationVal =
    Number(todaySession.target_duration_min) > 0
      ? `${Math.round(Number(todaySession.target_duration_min))} Min.`
      : '–';

  const targets = isRest
    ? [
        { label: 'Einheit', value: 'Ruhetag' },
        { label: 'Intensität', value: getIntensityLabel(todaySession.intensity) },
        { label: 'Fokus', value: 'Erholung' },
      ]
    : hasDistance
      ? [
          {
            label: 'Distanz',
            value: `${Number(todaySession.target_distance_km).toFixed(1).replace('.', ',')} km`,
          },
          { label: 'Dauer', value: durationVal },
          { label: 'Intensität', value: getIntensityLabel(todaySession.intensity) },
        ]
      : [
          { label: 'Einheit', value: todaySession.workout_type_label || 'Training' },
          { label: 'Dauer', value: durationVal },
          { label: 'Intensität', value: getIntensityLabel(todaySession.intensity) },
        ];

  return {
    recommendation: {
      badge: `KI-LAUFCOACH · HEUTE (${shortToday})`,
      workoutType: `${weekPrefix}${isRest ? 'Ruhetag' : todaySession.workout_type_label}`,
      title: todaySession.title || (isRest ? 'Geplanter Ruhetag' : todaySession.workout_type_label),
      description: buildSessionDescription(todaySession, todayWeek),
      targets,
    },
    coachHint: todaySession.title || (isRest ? 'Ruhetag' : todaySession.workout_type_label),
  };
}

export function buildLiveDashboardViewModel(
  allRowsDescending: DailyHealthMetricRow[],
  timeRange: DashboardTimeRange = 'today',
  stravaContext?: LiveStravaContext,
  activePlan?: ActiveAdaptivePlanBundle | null,
  recoveryHero?: RecoveryHeroViewData | null,
  todayIsoOverride?: string
): DashboardViewModel {
  // Echte Amazfit-/Gesundheitszeilen strikt von reinen Strava-only-Zeilen trennen,
  // damit ein Strava-Sync vor dem Uhr-Upload niemals Schlaf-, Puls- oder Stressdaten verdraengt.
  const amazfitRowsDescending = filterAmazfitHealthRows(allRowsDescending);
  const rows7 = amazfitRowsDescending.slice(0, 7);
  const rows30 = amazfitRowsDescending.slice(0, 30);
  const activeRows = timeRange === '30d' ? rows30 : rows7;
  const counts = { days7: rows7.length, days30: rows30.length };

  const todayIso = todayIsoOverride ?? getTodayIsoVienna();
  const todayRow = allRowsDescending.find((r) => r.metric_date === todayIso) ?? null;
  const stravaConnected = Boolean(stravaContext?.status?.is_connected);
  const latestStravaView = buildLatestStravaWorkoutView(stravaContext?.latestActivity ?? null);
  const coachTodayPreview = buildTodayCoachPlanPreview({ activePlan, todayIso });

  const hasTodayStrava = Boolean(
    todayRow &&
      ((todayRow.strava_workout_count !== null && todayRow.strava_workout_count > 0) ||
        (todayRow.strava_duration_sec !== null && todayRow.strava_duration_sec > 0) ||
        (todayRow.strava_distance_m !== null && Number(todayRow.strava_distance_m) > 0))
  );

  const stravaSummary: StravaSummaryViewData = {
    isConnected: stravaConnected,
    hasTodayData: hasTodayStrava,
    todayDateLabel: formatShortGermanDate(todayIso),
    todayWorkoutCount: todayRow?.strava_workout_count ?? null,
    todayDistanceKmText:
      todayRow?.strava_distance_m !== null &&
      todayRow?.strava_distance_m !== undefined &&
      Number(todayRow.strava_distance_m) > 0
        ? `${(Number(todayRow.strava_distance_m) / 1000).toFixed(1).replace('.', ',')} km`
        : '–',
    todayDurationText:
      todayRow?.strava_duration_sec !== null &&
      todayRow?.strava_duration_sec !== undefined &&
      todayRow.strava_duration_sec > 0
        ? formatDurationSeconds(todayRow.strava_duration_sec)
        : '–',
    todayElevationText:
      todayRow?.strava_elevation_gain_m !== null &&
      todayRow?.strava_elevation_gain_m !== undefined &&
      Number(todayRow.strava_elevation_gain_m) > 0
        ? `${Math.round(Number(todayRow.strava_elevation_gain_m))} hm`
        : '–',
    latestActivity: latestStravaView,
  };

  if (amazfitRowsDescending.length === 0) {
    return {
      mode: 'empty',
      timeRange,
      counts,
      dataSourceLabel: 'ECHTE DATEN · LEER',
      syncSubtitle: 'Noch keine Tageswerte in daily_health_metrics vorhanden',
      topRings: {
        sleepScore: null,
        recoveryScore: null,
        trainingLoad: null,
      },
      dailyOverview: {
        sleepDuration: '—',
        restingHr: '—',
        steps: '—',
        coachHint: coachTodayPreview.coachHint,
      },
      headerOverview: [
        { label: 'SCHLAF', value: '—' },
        { label: 'RUHEPULS', value: '—' },
        { label: 'LOAD', value: '—' },
        { label: 'SCHRITTE', value: '—' },
      ],
      periodSummary: {
        range: timeRange,
        title: timeRange === '30d' ? '30-Tage-Auswertung' : '7-Tage-Verlauf',
        badgeText: '0 TAGE',
        trackedDays: 0,
        targetDays: timeRange === '30d' ? 30 : 7,
        dateSpanText: 'Keine Datensätze vorhanden',
        note: 'Synchronisiere deine Amazfit Balance 2 und ziehe nach unten zum Aktualisieren.',
        averages: [],
      },
      recovery: {
        score: recoveryHero?.score ?? null,
        ringLabel: 'RECOVERY',
        ringStatusText: recoveryHero?.zoneLabel ?? 'DATENBASIS UNZUREICHEND',
        badgeText:
          recoveryHero?.score != null
            ? recoveryHero.isProvisional
              ? `VORLÄUFIG · ${recoveryHero.confidenceLabel.toUpperCase()}`
              : recoveryHero.zoneLabel
            : 'DATENBASIS UNZUREICHEND',
        badgeColor:
          recoveryHero?.score != null
            ? recoveryHero.ringColor
            : FitnessColors.textSecondary,
        badgeBackground:
          recoveryHero?.score != null
            ? recoveryHero.ringSoftColor
            : FitnessColors.surfaceElevated,
        headline: recoveryHero?.statusLabel ?? 'Datenbasis unzureichend',
        summary:
          recoveryHero?.summary ??
          'Kein erfundener Score. Synchronisiere deine Amazfit Balance 2, um deine realen Basiswerte zu erfassen.',
        pillLabel: recoveryHero?.safetyOverride.active ? 'SICHERHEIT' : 'STATUS',
        pillValue: recoveryHero?.recommendedIntensityLabel ?? 'Warte auf ersten Sync',
        metrics: [
          { label: 'SCHLAF-SCORE', value: '—' },
          { label: 'SCHLAFDAUER', value: '—' },
          { label: 'RUHEPULS', value: '—' },
          { label: 'TRAINING LOAD', value: '—' },
        ],
        trendTitle: '7-TAGE SCHLAF-SCORE',
        trendSubtitle: '0 Tage',
        trendPoints: [],
        trendEmptyNote: 'Noch keine Verlaufsdaten in Supabase vorhanden.',
      },
      sleep: {
        hasData: false,
        badgeText: 'NICHT VERFÜGBAR',
        durationShort: '—',
        durationSub: 'Noch keine Schlafdaten gespeichert',
        rightPillLabel: 'SCORE',
        rightPillValue: '—',
        windowStart: null,
        windowEnd: null,
        qualitySummary: 'Warte auf Daten deiner Uhr',
        phases: [],
        phasesEmptyNote: 'Noch keine Schlafphasen vorhanden.',
        trendPoints: [],
      },
      heartRate: {
        hasData: false,
        badgeText: 'KEINE DATEN',
        restingBpm: null,
        restingDeltaText: 'N/V',
        restingBaselineText: 'Noch kein Ruhepuls vorhanden',
        avgBpm: null,
        minBpm: null,
        maxBpm: null,
        sampleCount: 0,
        hrv: {
          available: false,
          valueText: '—',
          unit: 'ms',
          badgeText: 'NICHT VERFÜGBAR',
          note: 'Über Zepp OS derzeit nicht verfügbar',
        },
        restingTrendTitle: '7-TAGE RUHEPULS',
        restingTrendSubtitle: '0 Tage',
        restingTrendPoints: [],
        avgTrendTitle: '7-TAGE Ø-HERZFREQUENZ',
        avgTrendSubtitle: '0 Tage',
        avgTrendPoints: [],
      },
      stress: {
        hasData: false,
        badgeText: 'NICHT VERFÜGBAR',
        categoryLabel: 'Nicht verfügbar',
        avg: null,
        max: null,
        latest: null,
        sampleCount: 0,
        trendTitle: 'STRESS-VERLAUF',
        trendSubtitle: '0 Tage',
        trendPoints: [],
      },
      spo2: {
        hasData: false,
        badgeText: 'NICHT VERFÜGBAR',
        avg: null,
        min: null,
        latest: null,
        sampleCount: 0,
        trendTitle: 'SPO2-VERLAUF',
        trendSubtitle: '0 Tage',
        trendPoints: [],
      },
      activity: {
        hasData: false,
        badgeText: 'NICHT VERFÜGBAR',
        steps: null,
        stepsTarget: null,
        calories: null,
        caloriesTarget: null,
        weeklyStepsTotalText: '—',
        weeklyStepsAvgText: '—',
        stepsTrendTitle: 'WOCHENÜBERSICHT SCHRITTE',
        stepsTrendSubtitle: '0 Tage',
        stepsTrendPoints: [],
      },
      training: {
        badgeText: 'KEINE DATEN',
        title: 'Trainingsbelastung',
        subtitle: 'Noch keine Trainingsdaten in Supabase',
        vo2Max: null,
        trainingLoad: null,
        fullRecoveryTimeRaw: null,
        loadTrendTitle: 'TRAINING-LOAD-VERLAUF',
        loadTrendSubtitle: '0 Tage',
        loadTrendPoints: [],
        strava: stravaSummary,
      },
      recommendation: coachTodayPreview.recommendation,
      recentDays: [],
    };
  }

  const latest = amazfitRowsDescending[0];
  // Für Diagramme chronologisch sortieren (älteste -> neueste), maximal 7 Balken in 7d/today, bis zu 10 letzte Tage im 30d-Balkendiagramm
  const chartSourceRows = [...activeRows].reverse();
  const displayChartRows =
    timeRange === '30d' && chartSourceRows.length > 10
      ? chartSourceRows.slice(chartSourceRows.length - 10)
      : chartSourceRows;
  const showShortDateOnAxis = displayChartRows.length <= 2 || timeRange === '30d';
  const rangePrefix = timeRange === '30d' ? '30-TAGE' : '7-TAGE';

  // --- Perioden-Übersicht (für 7 Tage & 30 Tage Tabs) ---
  const oldestInRange = activeRows[activeRows.length - 1];
  const dateSpanText =
    activeRows.length === 1
      ? `Erfasster Tag: ${formatShortGermanDate(latest.metric_date)}`
      : `${formatShortGermanDate(oldestInRange.metric_date)} – ${formatShortGermanDate(
          latest.metric_date
        )}`;

  const periodAvgRhr = averageOf(activeRows.map((r) => r.resting_hr_bpm));
  const periodAvgHr = averageOf(activeRows.map((r) => r.hr_avg_bpm));
  const periodAvgSleep = averageOf(activeRows.map((r) => r.sleep_total_minutes));
  const periodAvgStress = averageOf(activeRows.map((r) => r.stress_avg ?? r.stress_latest));
  const periodAvgSpo2 = averageOf(activeRows.map((r) => r.spo2_avg_pct ?? r.spo2_latest_pct));
  const periodAvgSteps = averageOf(activeRows.map((r) => r.steps));

  const periodSummary: PeriodSummaryViewData = {
    range: timeRange,
    title:
      timeRange === '30d'
        ? '30-Tage-Auswertung (Vorbereitung)'
        : '7-Tage-Verlauf',
    badgeText:
      timeRange === '30d'
        ? `${rows30.length} / 30 TAGE`
        : `${rows7.length} / 7 TAGE`,
    trackedDays: activeRows.length,
    targetDays: timeRange === '30d' ? 30 : 7,
    dateSpanText,
    note:
      timeRange === '30d'
        ? rows30.length < 7
          ? `Aktuell sind ${rows30.length} ${
              rows30.length === 1 ? 'Tag' : 'Tage'
            } in daily_health_metrics gespeichert. Die 30-Tage-Auswertung wächst automatisch mit jedem weiteren synchronisierten Tag – ohne künstliche Schätzwerte.`
          : `Monatsauswertung auf Basis deiner ${rows30.length} real erfassten Tage in daily_health_metrics.`
        : rows7.length === 1
          ? 'Aktuell liegt 1 synchronisierter Tag vor. Sobald weitere Tage hinzukommen, füllen sich alle 7-Tage-Diagramme automatisch.'
          : `Auswertung über deine letzten ${rows7.length} synchronisierten Tage (nur echte Messwerte).`,
    averages: [
      {
        label: 'Ø Ruhepuls',
        value: periodAvgRhr !== null ? String(Math.round(periodAvgRhr)) : '—',
        unit: periodAvgRhr !== null ? 'bpm' : undefined,
      },
      {
        label: 'Ø Puls',
        value: periodAvgHr !== null ? String(Math.round(periodAvgHr)) : '—',
        unit: periodAvgHr !== null ? 'bpm' : undefined,
      },
      {
        label: 'Ø Schlaf',
        value: periodAvgSleep !== null ? formatMinutesCompactHours(periodAvgSleep) : '—',
      },
      {
        label: 'Ø Stress',
        value: periodAvgStress !== null ? String(Math.round(periodAvgStress)) : '—',
      },
      {
        label: 'Ø SpO2',
        value:
          periodAvgSpo2 !== null ? `${periodAvgSpo2.toFixed(1).replace('.', ',')}` : '—',
        unit: periodAvgSpo2 !== null ? '%' : undefined,
      },
      {
        label: 'Ø Schritte',
        value: periodAvgSteps !== null ? formatNumberDe(periodAvgSteps) : '—',
      },
    ],
  };

  // --- 1. Recovery (direkt aus recoveryHero / recovery-engine.ts – keine zweite Berechnung) ---
  const sleepScorePoints: ChartDataPoint[] = displayChartRows
    .filter((r) => typeof r.sleep_score === 'number')
    .map((r) => ({
      key: `ss-${r.id}`,
      label: formatDayLabel(r.metric_date, showShortDateOnAxis),
      value: r.sleep_score as number,
      color: getRecoveryColor(r.sleep_score as number),
      isLatest: r.id === latest.id,
    }));
  const avgSleepScore = averageOf(activeRows.map((r) => r.sleep_score));

  const liveRecoveryScore = recoveryHero?.score ?? null;
  const hasLiveRecoveryScore = liveRecoveryScore !== null;
  const liveOverrideActive = Boolean(recoveryHero?.safetyOverride.active);
  const liveIsRestOverride =
    liveOverrideActive && recoveryHero?.safetyOverride.maxRecommendedIntensity === 'rest';

  const recovery: RecoveryViewData = {
    score: liveRecoveryScore,
    ringLabel: 'RECOVERY',
    ringStatusText: recoveryHero?.zoneLabel ?? 'DATENBASIS UNZUREICHEND',
    badgeText: liveOverrideActive
      ? liveIsRestOverride
        ? 'RUHETAG EMPFOHLEN'
        : 'BELASTUNG REDUZIERT'
      : hasLiveRecoveryScore && recoveryHero
        ? recoveryHero.isProvisional
          ? `VORLÄUFIG · ${recoveryHero.confidenceLabel.toUpperCase()}`
          : `${recoveryHero.zoneLabel} · ${recoveryHero.confidenceLabel.toUpperCase()}`
        : 'DATENBASIS UNZUREICHEND',
    badgeColor: liveOverrideActive
      ? liveIsRestOverride
        ? FitnessColors.recoveryRed
        : FitnessColors.recoveryYellow
      : hasLiveRecoveryScore && recoveryHero
        ? recoveryHero.ringColor
        : FitnessColors.textSecondary,
    badgeBackground: liveOverrideActive
      ? liveIsRestOverride
        ? FitnessColors.recoveryRedSoft
        : FitnessColors.recoveryYellowSoft
      : hasLiveRecoveryScore && recoveryHero
        ? recoveryHero.ringSoftColor
        : FitnessColors.surfaceElevated,
    headline: recoveryHero?.statusLabel ?? 'Datenbasis unzureichend',
    summary:
      recoveryHero?.summary ??
      'Nicht genügend Daten für eine verlässliche Recovery-Einschätzung.',
    pillLabel:
      recoveryHero && (hasLiveRecoveryScore || liveOverrideActive)
        ? 'EMPFOHLENE INTENSITÄT'
        : latest.full_recovery_time_raw !== null
          ? 'ZEPP ERHOLUNGSZEIT (ROH)'
          : 'ERFASSTE TAGE',
    pillValue:
      recoveryHero && (hasLiveRecoveryScore || liveOverrideActive)
        ? recoveryHero.recommendedIntensityLabel
        : latest.full_recovery_time_raw !== null
          ? latest.full_recovery_time_raw
          : `${amazfitRowsDescending.length} ${amazfitRowsDescending.length === 1 ? 'Tag' : 'Tage'}`,
    metrics: [
      {
        label: 'SCHLAF-SCORE',
        value: latest.sleep_score !== null ? String(latest.sleep_score) : '—',
        unit: latest.sleep_score !== null ? '%' : undefined,
        accentColor: latest.sleep_score !== null ? FitnessColors.sleepRem : undefined,
      },
      {
        label: 'SCHLAFDAUER',
        value:
          latest.sleep_total_minutes !== null
            ? formatMinutesCompactHours(latest.sleep_total_minutes)
            : '—',
        accentColor: latest.sleep_total_minutes !== null ? FitnessColors.sleepDeep : undefined,
      },
      {
        label: 'RUHEPULS',
        value: latest.resting_hr_bpm !== null ? String(latest.resting_hr_bpm) : '—',
        unit: latest.resting_hr_bpm !== null ? 'bpm' : undefined,
        accentColor: latest.resting_hr_bpm !== null ? FitnessColors.heartCoral : undefined,
      },
      {
        label: 'TRAINING LOAD',
        value: latest.training_load !== null ? String(latest.training_load) : '—',
        accentColor: latest.training_load !== null ? FitnessColors.trainingBlue : undefined,
      },
    ],
    trendTitle: `${rangePrefix} SCHLAF-SCORE`,
    trendSubtitle:
      avgSleepScore !== null
        ? `Ø ${Math.round(avgSleepScore)} % (${sleepScorePoints.length} ${
            sleepScorePoints.length === 1 ? 'Tag' : 'Tage'
          })`
        : 'Nicht verfügbar',
    trendPoints: sleepScorePoints,
    trendEmptyNote: 'Für den gewählten Zeitraum liegen noch keine Schlaf-Scores vor.',
  };

  // --- 2. Schlaf ---
  const sleepTotal = latest.sleep_total_minutes;
  const startFormatted = formatMinuteOfDay(latest.sleep_start_minute);
  const endFormatted = formatMinuteOfDay(latest.sleep_end_minute);
  const windowString =
    startFormatted && endFormatted ? `${startFormatted} – ${endFormatted}` : null;

  const rawPhases: { id: string; label: string; minutes: number | null; color: string }[] = [
    { id: 'deep', label: 'Tiefschlaf', minutes: latest.sleep_deep_minutes, color: FitnessColors.sleepDeep },
    { id: 'rem', label: 'REM-Schlaf', minutes: latest.sleep_rem_minutes, color: FitnessColors.sleepRem },
    { id: 'light', label: 'Leichtschlaf', minutes: latest.sleep_light_minutes, color: FitnessColors.sleepLight },
    { id: 'awake', label: 'Wach', minutes: latest.sleep_wake_minutes, color: FitnessColors.sleepAwake },
  ];

  const validPhaseSum = rawPhases.reduce(
    (sum, phase) => sum + (phase.minutes !== null && phase.minutes > 0 ? phase.minutes : 0),
    0
  );

  const phases: SleepPhase[] =
    validPhaseSum > 0
      ? rawPhases
          .filter((p) => p.minutes !== null && p.minutes >= 0)
          .map((p) => {
            const mins = p.minutes as number;
            return {
              id: p.id,
              label: p.label,
              duration: formatMinutesShort(mins),
              minutes: mins,
              percent: Math.round((mins / validPhaseSum) * 100),
              color: p.color,
            };
          })
      : [];

  const sleepDurationPoints: ChartDataPoint[] = displayChartRows
    .filter((r) => typeof r.sleep_total_minutes === 'number' && r.sleep_total_minutes > 0)
    .map((r) => ({
      key: `sl-${r.id}`,
      label: formatDayLabel(r.metric_date, showShortDateOnAxis),
      value: r.sleep_total_minutes as number,
      displayValue: formatMinutesCompactHours(r.sleep_total_minutes as number),
      color: FitnessColors.sleepDeep,
      isLatest: r.id === latest.id,
    }));

  const sleep: SleepViewData = {
    hasData: sleepTotal !== null,
    badgeText:
      latest.sleep_score !== null ? `SCHLAF-SCORE ${latest.sleep_score} %` : 'KEIN SCORE',
    durationShort: sleepTotal !== null ? formatMinutesShort(sleepTotal) : 'Nicht verfügbar',
    durationSub:
      sleepTotal !== null
        ? [formatMinutesFull(sleepTotal), windowString].filter(Boolean).join(' · ')
        : `Keine Schlafdaten für ${formatShortGermanDate(latest.metric_date)}`,
    rightPillLabel: 'SCORE',
    rightPillValue: latest.sleep_score !== null ? `${latest.sleep_score} %` : '—',
    windowStart: startFormatted,
    windowEnd: endFormatted,
    qualitySummary:
      latest.sleep_score !== null
        ? `Schlafqualität: ${getSleepQualityLabel(latest.sleep_score)}`
        : 'Schlafphasen-Verteilung',
    phases,
    phasesEmptyNote:
      phases.length === 0 ? 'Für diesen Tag wurden keine Schlafphasen übermittelt.' : undefined,
    napNote:
      latest.nap_total_minutes !== null && latest.nap_total_minutes > 0
        ? `Zusätzliches Nickerchen: ${formatMinutesShort(latest.nap_total_minutes)}`
        : undefined,
    trendTitle: `${rangePrefix} SCHLAFDAUER`,
    trendSubtitle:
      periodAvgSleep !== null ? `Ø ${formatMinutesShort(periodAvgSleep)}` : 'Nicht verfügbar',
    trendPoints: sleepDurationPoints,
  };

  // --- 3. Herzfrequenz & HRV ---
  const restingTrendPoints: ChartDataPoint[] = displayChartRows
    .filter((r) => typeof r.resting_hr_bpm === 'number')
    .map((r) => ({
      key: `rhr-${r.id}`,
      label: formatDayLabel(r.metric_date, showShortDateOnAxis),
      value: r.resting_hr_bpm as number,
      color: FitnessColors.heartCoral,
      isLatest: r.id === latest.id,
    }));

  const avgHrTrendPoints: ChartDataPoint[] = displayChartRows
    .filter((r) => typeof r.hr_avg_bpm === 'number')
    .map((r) => ({
      key: `ahr-${r.id}`,
      label: formatDayLabel(r.metric_date, showShortDateOnAxis),
      value: r.hr_avg_bpm as number,
      color: FitnessColors.heartCoral,
      isLatest: r.id === latest.id,
    }));

  const rhrDiff =
    latest.resting_hr_bpm !== null && periodAvgRhr !== null && restingTrendPoints.length > 1
      ? Math.round(latest.resting_hr_bpm - periodAvgRhr)
      : null;

  const hasHrv = latest.hrv_rmssd_ms !== null;

  const heartRate: HeartRateViewData = {
    hasData:
      latest.resting_hr_bpm !== null ||
      latest.hr_avg_bpm !== null ||
      latest.hr_min_bpm !== null ||
      latest.hr_max_bpm !== null,
    badgeText:
      latest.hr_sample_count > 0
        ? `${formatNumberDe(latest.hr_sample_count)} MESSPUNKTE`
        : `STAND ${formatShortGermanDate(latest.metric_date)}`,
    restingBpm: latest.resting_hr_bpm,
    restingDeltaText:
      rhrDiff !== null
        ? `${rhrDiff > 0 ? '+' : ''}${rhrDiff} bpm`
        : latest.resting_hr_bpm !== null
          ? 'ECHTWERT'
          : 'N/V',
    restingBaselineText:
      restingTrendPoints.length > 1 && periodAvgRhr !== null
        ? `${restingTrendPoints.length}-Tage-Ø ${Math.round(periodAvgRhr)} bpm`
        : latest.resting_hr_bpm !== null
          ? `Erfasst am ${formatShortGermanDate(latest.metric_date)}`
          : 'Nicht verfügbar',
    avgBpm: latest.hr_avg_bpm,
    minBpm: latest.hr_min_bpm,
    maxBpm: latest.hr_max_bpm,
    sampleCount: latest.hr_sample_count,
    hrv: {
      available: hasHrv,
      valueText: hasHrv ? String(Math.round(Number(latest.hrv_rmssd_ms))) : '—',
      unit: 'ms',
      badgeText: hasHrv ? (latest.hrv_source ?? 'LIVE').toUpperCase() : 'NICHT VERFÜGBAR',
      note: hasHrv
        ? `Quelle: ${latest.hrv_source ?? 'Extern'}`
        : 'Über offizielle Zepp-OS-API derzeit nicht verfügbar',
    },
    restingTrendTitle: `${rangePrefix} RUHEPULS`,
    restingTrendSubtitle:
      periodAvgRhr !== null ? `Ø ${Math.round(periodAvgRhr)} bpm` : 'Nicht verfügbar',
    restingTrendPoints,
    avgTrendTitle: `${rangePrefix} Ø-HERZFREQUENZ`,
    avgTrendSubtitle:
      periodAvgHr !== null ? `Ø ${Math.round(periodAvgHr)} bpm` : 'Nicht verfügbar',
    avgTrendPoints: avgHrTrendPoints,
  };

  // --- 4. Stress ---
  const stressTrendPoints: ChartDataPoint[] = displayChartRows
    .filter((r) => typeof (r.stress_avg ?? r.stress_latest) === 'number')
    .map((r) => {
      const val = (r.stress_avg ?? r.stress_latest) as number;
      return {
        key: `str-${r.id}`,
        label: formatDayLabel(r.metric_date, showShortDateOnAxis),
        value: val,
        color: FitnessColors.recoveryYellow,
        isLatest: r.id === latest.id,
      };
    });

  const stressCategory = getStressCategoryLabel(latest.stress_avg ?? latest.stress_latest);
  const stress: StressViewData = {
    hasData:
      latest.stress_avg !== null || latest.stress_max !== null || latest.stress_latest !== null,
    badgeText:
      latest.stress_avg !== null || latest.stress_latest !== null
        ? stressCategory.toUpperCase()
        : 'NICHT VERFÜGBAR',
    categoryLabel: stressCategory,
    avg: latest.stress_avg,
    max: latest.stress_max,
    latest: latest.stress_latest,
    sampleCount: latest.stress_sample_count,
    trendTitle: `${rangePrefix} STRESS-VERLAUF`,
    trendSubtitle:
      periodAvgStress !== null ? `Ø ${Math.round(periodAvgStress)} / 100` : 'Nicht verfügbar',
    trendPoints: stressTrendPoints,
  };

  // --- 5. SpO2 ---
  const spo2TrendPoints: ChartDataPoint[] = displayChartRows
    .filter((r) => typeof (r.spo2_avg_pct ?? r.spo2_latest_pct) === 'number')
    .map((r) => {
      const val = Number(r.spo2_avg_pct ?? r.spo2_latest_pct);
      return {
        key: `spo2-${r.id}`,
        label: formatDayLabel(r.metric_date, showShortDateOnAxis),
        value: val,
        displayValue: val.toFixed(1).replace('.', ','),
        color: FitnessColors.trainingBlue,
        isLatest: r.id === latest.id,
      };
    });

  const spo2: Spo2ViewData = {
    hasData:
      latest.spo2_avg_pct !== null ||
      latest.spo2_min_pct !== null ||
      latest.spo2_latest_pct !== null,
    badgeText:
      latest.spo2_sample_count > 0
        ? `${latest.spo2_sample_count} MESSUNGEN`
        : latest.spo2_avg_pct !== null || latest.spo2_latest_pct !== null
          ? 'SAUERSTOFF'
          : 'NICHT VERFÜGBAR',
    avg: latest.spo2_avg_pct !== null ? Number(latest.spo2_avg_pct) : null,
    min: latest.spo2_min_pct,
    latest: latest.spo2_latest_pct,
    sampleCount: latest.spo2_sample_count,
    trendTitle: `${rangePrefix} SPO2-VERLAUF`,
    trendSubtitle:
      periodAvgSpo2 !== null
        ? `Ø ${periodAvgSpo2.toFixed(1).replace('.', ',')} %`
        : 'Nicht verfügbar',
    trendPoints: spo2TrendPoints,
  };

  // --- 6. Aktivität ---
  const stepsTrendPoints: ChartDataPoint[] = displayChartRows
    .filter((r) => typeof r.steps === 'number')
    .map((r) => ({
      key: `stp-${r.id}`,
      label: formatDayLabel(r.metric_date, showShortDateOnAxis),
      value: r.steps as number,
      displayValue: formatCompactSteps(r.steps as number),
      color: FitnessColors.recoveryGreen,
      isLatest: r.id === latest.id,
    }));

  const stepsTotalInPeriod = sumOf(activeRows.map((r) => r.steps));

  const activity: ActivityViewData = {
    hasData: latest.steps !== null || latest.calories_kcal !== null,
    badgeText: `STAND ${formatShortGermanDate(latest.metric_date)}`,
    steps: latest.steps,
    stepsTarget: latest.steps_target,
    calories: latest.calories_kcal,
    caloriesTarget: latest.calories_target_kcal,
    weeklyStepsTotalText:
      stepsTotalInPeriod !== null ? formatNumberDe(stepsTotalInPeriod) : '—',
    weeklyStepsAvgText:
      periodAvgSteps !== null ? `${formatNumberDe(periodAvgSteps)} / Tag` : '—',
    stepsTrendTitle:
      timeRange === '30d' ? '30-TAGE SCHRITTE' : 'WOCHENÜBERSICHT SCHRITTE',
    stepsTrendSubtitle:
      periodAvgSteps !== null ? `Ø ${formatNumberDe(periodAvgSteps)} / Tag` : 'Nicht verfügbar',
    stepsTrendPoints,
  };

  // --- 7. Trainingsbelastung & Strava-Vorbereitung ---
  const loadTrendPoints: ChartDataPoint[] = displayChartRows
    .filter((r) => typeof r.training_load === 'number')
    .map((r) => ({
      key: `tl-${r.id}`,
      label: formatDayLabel(r.metric_date, showShortDateOnAxis),
      value: r.training_load as number,
      color: FitnessColors.trainingBlue,
      isLatest: r.id === latest.id,
    }));
  const avgLoad = averageOf(activeRows.map((r) => r.training_load));

  const training: TrainingViewData = {
    badgeText: `STAND ${formatShortGermanDate(latest.metric_date)}`,
    title: 'Trainingsbelastung',
    subtitle: `Amazfit Balance 2 · ${latest.snapshot_count} ${
      latest.snapshot_count === 1 ? 'Sync' : 'Syncs'
    } am ${formatShortGermanDate(latest.metric_date)}`,
    vo2Max: latest.vo2_max,
    trainingLoad: latest.training_load,
    fullRecoveryTimeRaw: latest.full_recovery_time_raw,
    loadTrendTitle: `${rangePrefix} TRAINING LOAD`,
    loadTrendSubtitle: avgLoad !== null ? `Ø ${Math.round(avgLoad)}` : 'Nicht verfügbar',
    loadTrendPoints,
    strava: stravaSummary,
  };

  // --- 8. Heutige geplante Einheit aus dem aktiven KI-Laufplan ---
  const recommendation = coachTodayPreview.recommendation;

  // --- 9. Tagesliste (neuester Tag zuerst) ---
  const recentDays: RecentDaySummary[] = activeRows.map((row) => ({
    dateIso: row.metric_date,
    dateLabel: formatShortGermanDate(row.metric_date),
    weekdayShort: formatWeekdayShort(row.metric_date),
    sleepText:
      row.sleep_total_minutes !== null ? formatMinutesCompactHours(row.sleep_total_minutes) : '—',
    restingHrText: row.resting_hr_bpm !== null ? `${row.resting_hr_bpm}` : '—',
    stressText:
      (row.stress_avg ?? row.stress_latest) !== null
        ? String(row.stress_avg ?? row.stress_latest)
        : '—',
    spo2Text:
      (row.spo2_avg_pct ?? row.spo2_latest_pct) !== null
        ? `${Number(row.spo2_avg_pct ?? row.spo2_latest_pct).toFixed(0)}%`
        : '—',
    stepsText: row.steps !== null ? formatCompactSteps(row.steps) : '—',
  }));

  const syncTime = formatSyncTimestamp(latest.last_recorded_at);
  const syncWord = latest.snapshot_count === 1 ? 'Sync' : 'Syncs';

  const headerOverview: HeaderOverviewItem[] = [
    {
      label: 'SCHLAF',
      value:
        latest.sleep_total_minutes !== null
          ? formatMinutesCompactHours(latest.sleep_total_minutes)
          : '—',
      accentColor: latest.sleep_total_minutes !== null ? FitnessColors.sleepRem : undefined,
    },
    {
      label: 'RUHEPULS',
      value: latest.resting_hr_bpm !== null ? String(latest.resting_hr_bpm) : '—',
      unit: latest.resting_hr_bpm !== null ? 'bpm' : undefined,
      accentColor: latest.resting_hr_bpm !== null ? FitnessColors.heartCoral : undefined,
    },
    {
      label: 'LOAD',
      value: latest.training_load !== null ? String(latest.training_load) : '—',
      accentColor: latest.training_load !== null ? FitnessColors.trainingBlue : undefined,
    },
    {
      label: 'SCHRITTE',
      value: latest.steps !== null ? formatCompactSteps(latest.steps) : '—',
      accentColor: latest.steps !== null ? FitnessColors.recoveryGreen : undefined,
    },
  ];

  return {
    mode: 'live',
    timeRange,
    counts,
    dataSourceLabel: 'ECHTE DATEN',
    syncSubtitle: `Stand ${formatShortGermanDate(latest.metric_date)}${
      syncTime ? ` · ${syncTime}` : ''
    } · ${latest.snapshot_count} ${syncWord}`,
    topRings: {
      sleepScore: latest.sleep_score,
      recoveryScore: liveRecoveryScore,
      trainingLoad: latest.training_load,
    },
    dailyOverview: {
      sleepDuration:
        sleepTotal !== null ? formatMinutesShort(sleepTotal) : '—',
      restingHr:
        latest.resting_hr_bpm !== null ? `${latest.resting_hr_bpm} bpm` : '—',
      steps: latest.steps !== null ? formatNumberDe(latest.steps) : '—',
      coachHint: coachTodayPreview.coachHint,
    },
    headerOverview,
    periodSummary,
    recovery,
    sleep,
    heartRate,
    stress,
    spo2,
    activity,
    training,
    recommendation,
    recentDays,
  };
}
