import type { SvgBarPoint, SvgSparklinePoint } from '@/components/charts/svg-charts';
import {
  filterAmazfitHealthRows,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import {
  resolveDailyHrvRecords,
  type HrvDataset,
} from '@/services/hrv-analytics';
import {
  formatActivityDuration,
  formatDistanceKm,
  formatDistanceKmShort,
  formatPaceMinPerKm,
  formatTotalDurationSummary,
  getTodayIsoVienna,
  type StravaActivityRow,
} from '@/services/strava';

export type StatsTimePeriod = '7d' | '30d' | '90d' | '6m' | '12m' | 'all';

export interface StatsPeriodOption {
  id: StatsTimePeriod;
  shortLabel: string;
  label: string;
  days: number | null;
}

export const STATS_PERIOD_OPTIONS: StatsPeriodOption[] = [
  { id: '7d', shortLabel: '7T', label: '7 Tage', days: 7 },
  { id: '30d', shortLabel: '30T', label: '30 Tage', days: 30 },
  { id: '90d', shortLabel: '90T', label: '90 Tage', days: 90 },
  { id: '6m', shortLabel: '6M', label: '6 Monate', days: 180 },
  { id: '12m', shortLabel: '12M', label: '12 Monate', days: 365 },
  { id: 'all', shortLabel: 'Alle', label: 'Gesamt', days: null },
];

export interface StatsPeriodBounds {
  period: StatsTimePeriod;
  currentStart: string | null;
  currentEnd: string;
  previousStart: string | null;
  previousEnd: string | null;
  dayCount: number | null;
}

export interface RunningStatsSummary {
  runCount: number;
  totalDistanceKm: number | null;
  totalDistanceText: string;
  totalDurationSec: number | null;
  totalDurationText: string;
  avgPaceSecPerKm: number | null;
  avgPaceText: string;
  avgDistancePerRunKm: number | null;
  avgDistancePerRunText: string;
  totalElevationM: number | null;
  totalElevationText: string;
}

export interface PeriodComparisonSummary {
  available: boolean;
  label: string;
  hasPreviousData: boolean;
  runKmDelta: number | null;
  runKmDeltaPct: number | null;
  runKmDeltaText: string;
  sessionsDelta: number | null;
  sessionsDeltaText: string;
  durationDeltaMin: number | null;
  durationDeltaText: string;
  note: string;
}

export interface WeeklyVolumeBucket {
  weekStartIso: string;
  label: string;
  runKm: number;
  sessionCount: number;
  runCount: number;
  durationMinutes: number;
}

export interface MonthlyVolumeBucket {
  monthKey: string;
  label: string;
  runKm: number;
  sessionCount: number;
  runCount: number;
  durationMinutes: number;
}

export interface TrainingProgressionData {
  weeklyBuckets: WeeklyVolumeBucket[];
  monthlyBuckets: MonthlyVolumeBucket[];
  weeklyKmBars: SvgBarPoint[];
  monthlyKmBars: SvgBarPoint[];
  weeklySessionBars: SvgBarPoint[];
  durationSparkline: SvgSparklinePoint[];
  avgSessionsPerWeekText: string;
  totalSessionsInPeriod: number;
  totalTrainingDurationText: string;
}

export type PersonalRecordDistanceKey = '5k' | '10k' | 'half_marathon' | 'marathon';

export interface PersonalRecordEntry {
  key: PersonalRecordDistanceKey;
  label: string;
  targetKmLabel: string;
  available: boolean;
  timeText: string;
  paceText: string | null;
  distanceText: string | null;
  activityDate: string | null;
  activityDateText: string | null;
  activityId: string | null;
  activityName: string | null;
  note: string;
}

export interface PersonalRecordsSummary {
  records: PersonalRecordEntry[];
  eligibleGpsRunCount: number;
  excludedRunCount: number;
}

export interface Vo2MaxMilestone {
  date: string;
  dateText: string;
  value: number;
  deltaFromPrev: number | null;
}

export interface Vo2MaxTrendData {
  hasData: boolean;
  latestValue: number | null;
  latestValueText: string;
  latestDateText: string | null;
  changeCount: number;
  observedDaysCount: number;
  deltaText: string | null;
  milestones: Vo2MaxMilestone[];
  sparkline: SvgSparklinePoint[];
  emptyHint: string | null;
}

export interface HealthMetricTrendData {
  key: 'resting_hr' | 'hrv' | 'sleep' | 'training_load';
  title: string;
  unit: string;
  isManual: boolean;
  hasData: boolean;
  latestText: string;
  latestDateText: string | null;
  avgText: string;
  rangeText: string | null;
  deltaText: string | null;
  dataPointsCount: number;
  sparkline: SvgSparklinePoint[];
  emptyHint: string | null;
}

export interface StatsDashboardViewModel {
  period: StatsTimePeriod;
  periodLabel: string;
  bounds: StatsPeriodBounds;
  running: RunningStatsSummary;
  comparison: PeriodComparisonSummary;
  progression: TrainingProgressionData;
  personalRecords: PersonalRecordsSummary;
  vo2Max: Vo2MaxTrendData;
  healthTrends: {
    restingHr: HealthMetricTrendData;
    hrv: HealthMetricTrendData;
    sleep: HealthMetricTrendData;
    trainingLoad: HealthMetricTrendData;
  };
  dataCoverage: {
    amazfitDaysInPeriod: number;
    activitiesInPeriod: number;
    totalLoadedActivities: number;
  };
}

const MONTH_SHORT_DE = [
  'Jan',
  'Feb',
  'Mär',
  'Apr',
  'Mai',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Okt',
  'Nov',
  'Dez',
];

const PR_SPECS: {
  key: PersonalRecordDistanceKey;
  label: string;
  targetKmLabel: string;
  minMeters: number;
  maxMeters: number;
}[] = [
  { key: '5k', label: '5 km', targetKmLabel: '5,0 km', minMeters: 4900, maxMeters: 5500 },
  { key: '10k', label: '10 km', targetKmLabel: '10,0 km', minMeters: 9850, maxMeters: 10600 },
  {
    key: 'half_marathon',
    label: 'Halbmarathon',
    targetKmLabel: '21,1 km',
    minMeters: 20900,
    maxMeters: 22000,
  },
  {
    key: 'marathon',
    label: 'Marathon',
    targetKmLabel: '42,2 km',
    minMeters: 41800,
    maxMeters: 43500,
  },
];

function toPositiveNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getIsoMonday(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=So..6=Sa
  const offset = dow === 0 ? -6 : 1 - dow;
  return shiftIsoDate(isoDate, offset);
}

function formatShortDateDe(isoDate: string | null): string | null {
  if (!isoDate || isoDate.length < 10) return null;
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  if (!y || !m || !d) return null;
  return `${d}.${m}.${y.slice(2)}`;
}

function formatDayMonthDe(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length < 3) return isoDate;
  return `${parts[2]}.${parts[1]}.`;
}

function formatGermanInt(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function formatSleepMinutesDe(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h} Std. ${String(m).padStart(2, '0')} Min.`;
}

function normalizeDateKey(isoOrDate: string | null | undefined): string {
  return typeof isoOrDate === 'string' && isoOrDate.length >= 10 ? isoOrDate.slice(0, 10) : '';
}

function isInDateRange(dateIso: string, startIso: string | null, endIso: string): boolean {
  if (!dateIso) return false;
  if (dateIso > endIso) return false;
  if (startIso !== null && dateIso < startIso) return false;
  return true;
}

/**
 * Berechnet die exakten Datumsgrenzen des gewaehlten Zeitraums sowie des direkt
 * vorgelagerten Vergleichszeitraums gleicher Laenge.
 */
export function resolveStatsPeriodBounds(
  period: StatsTimePeriod,
  todayIso: string = getTodayIsoVienna()
): StatsPeriodBounds {
  const opt = STATS_PERIOD_OPTIONS.find((o) => o.id === period);
  const dayCount = opt?.days ?? null;

  if (dayCount === null) {
    return {
      period,
      currentStart: null,
      currentEnd: todayIso,
      previousStart: null,
      previousEnd: null,
      dayCount: null,
    };
  }

  const currentStart = shiftIsoDate(todayIso, -(dayCount - 1));
  const previousEnd = shiftIsoDate(currentStart, -1);
  const previousStart = shiftIsoDate(previousEnd, -(dayCount - 1));

  return {
    period,
    currentStart,
    currentEnd: todayIso,
    previousStart,
    previousEnd,
    dayCount,
  };
}

/**
 * Berechnet reine Laufstatistiken fuer eine bereits nach Zeitraum gefilterte Aktivitaetsliste.
 */
export function computeRunningStats(activities: StravaActivityRow[]): RunningStatsSummary {
  const runs = activities.filter((a) => a.activity_category === 'running');
  const runCount = runs.length;

  let totalDistanceM = 0;
  let distanceCount = 0;
  let totalDurationSec = 0;
  let durationCount = 0;
  let paceDistM = 0;
  let paceTimeSec = 0;
  let totalElevationM = 0;
  let elevationCount = 0;

  for (const run of runs) {
    const dist = toPositiveNumber(run.distance_m);
    const moving = toPositiveNumber(run.moving_time_sec);
    const elev = toPositiveNumber(run.total_elevation_gain_m);

    if (dist !== null) {
      totalDistanceM += dist;
      distanceCount += 1;
    }
    if (moving !== null) {
      totalDurationSec += moving;
      durationCount += 1;
    }
    if (dist !== null && moving !== null) {
      paceDistM += dist;
      paceTimeSec += moving;
    }
    if (elev !== null) {
      totalElevationM += elev;
      elevationCount += 1;
    }
  }

  const totalDistanceKm = distanceCount > 0 ? totalDistanceM / 1000 : null;
  const avgDistancePerRunKm =
    distanceCount > 0 ? totalDistanceM / distanceCount / 1000 : null;
  const avgPaceSecPerKm =
    paceDistM >= 100 && paceTimeSec > 0 ? paceTimeSec / (paceDistM / 1000) : null;

  return {
    runCount,
    totalDistanceKm,
    totalDistanceText:
      totalDistanceKm !== null ? formatDistanceKmShort(totalDistanceM) : '—',
    totalDurationSec: durationCount > 0 ? totalDurationSec : null,
    totalDurationText:
      durationCount > 0 ? formatTotalDurationSummary(totalDurationSec) : '—',
    avgPaceSecPerKm,
    avgPaceText:
      avgPaceSecPerKm !== null ? (formatPaceMinPerKm(avgPaceSecPerKm) ?? '—') : '—',
    avgDistancePerRunKm,
    avgDistancePerRunText:
      avgDistancePerRunKm !== null
        ? `${avgDistancePerRunKm.toFixed(1).replace('.', ',')} km`
        : '—',
    totalElevationM: elevationCount > 0 ? totalElevationM : null,
    totalElevationText:
      elevationCount > 0 ? `${formatGermanInt(totalElevationM)} hm` : '—',
  };
}

/**
 * Vergleicht den aktuellen Zeitraum mit dem direkt vorherigen Zeitraum gleicher Laenge.
 */
export function computePeriodComparison(
  currentActivities: StravaActivityRow[],
  previousActivities: StravaActivityRow[],
  bounds: StatsPeriodBounds
): PeriodComparisonSummary {
  if (!bounds.previousStart || !bounds.previousEnd) {
    return {
      available: false,
      label: 'Gesamtzeitraum',
      hasPreviousData: false,
      runKmDelta: null,
      runKmDeltaPct: null,
      runKmDeltaText: '—',
      sessionsDelta: null,
      sessionsDeltaText: '—',
      durationDeltaMin: null,
      durationDeltaText: '—',
      note: 'Für den Gesamtzeitraum existiert kein vorheriger Vergleichszeitraum.',
    };
  }

  const label = `vs. ${formatDayMonthDe(bounds.previousStart)}–${formatDayMonthDe(bounds.previousEnd)}`;
  const hasPreviousData = previousActivities.length > 0;

  if (!hasPreviousData) {
    return {
      available: false,
      label,
      hasPreviousData: false,
      runKmDelta: null,
      runKmDeltaPct: null,
      runKmDeltaText: '—',
      sessionsDelta: null,
      sessionsDeltaText: '—',
      durationDeltaMin: null,
      durationDeltaText: '—',
      note: 'Im direkt vorherigen Zeitraum liegen noch keine importierten Aktivitäten zum Vergleich vor.',
    };
  }

  const currRunning = computeRunningStats(currentActivities);
  const prevRunning = computeRunningStats(previousActivities);

  const currKm = currRunning.totalDistanceKm ?? 0;
  const prevKm = prevRunning.totalDistanceKm ?? 0;
  const runKmDelta = currRunning.totalDistanceKm !== null || prevRunning.totalDistanceKm !== null
    ? currKm - prevKm
    : null;
  const runKmDeltaPct =
    prevKm > 0 && runKmDelta !== null ? Math.round((runKmDelta / prevKm) * 100) : null;

  const currDurMin = Math.round(
    currentActivities.reduce((sum, a) => sum + (toPositiveNumber(a.moving_time_sec) ?? 0), 0) / 60
  );
  const prevDurMin = Math.round(
    previousActivities.reduce((sum, a) => sum + (toPositiveNumber(a.moving_time_sec) ?? 0), 0) / 60
  );
  const durationDeltaMin = currDurMin - prevDurMin;

  const sessionsDelta = currentActivities.length - previousActivities.length;

  const formatSignedKm = (delta: number | null, pct: number | null): string => {
    if (delta === null) return '—';
    const sign = delta > 0 ? '+' : '';
    const kmStr = `${sign}${delta.toFixed(1).replace('.', ',')} km`;
    if (pct !== null) {
      return `${kmStr} (${pct > 0 ? '+' : ''}${pct} %)`;
    }
    return kmStr;
  };

  const formatSignedInt = (delta: number, suffix: string): string => {
    const sign = delta > 0 ? '+' : '';
    return `${sign}${delta} ${suffix}`;
  };

  return {
    available: true,
    label,
    hasPreviousData: true,
    runKmDelta,
    runKmDeltaPct,
    runKmDeltaText: formatSignedKm(runKmDelta, runKmDeltaPct),
    sessionsDelta,
    sessionsDeltaText: formatSignedInt(sessionsDelta, Math.abs(sessionsDelta) === 1 ? 'Einheit' : 'Einheiten'),
    durationDeltaMin,
    durationDeltaText: formatSignedInt(durationDeltaMin, 'Min.'),
    note: `Vergleich mit dem vorherigen ${bounds.dayCount}-Tage-Zeitraum (${previousActivities.length} Einheiten).`,
  };
}

/**
 * Aggregiert Trainingsentwicklung in Wochen- und Monatsbalken sowie Dauer-Verlauf.
 */
export function buildTrainingProgression(
  activities: StravaActivityRow[],
  bounds: StatsPeriodBounds
): TrainingProgressionData {
  // 1. Wochen-Buckets (Montag-Sonntag)
  const maxWeeksToShow =
    bounds.period === '7d'
      ? 4
      : bounds.period === '30d'
        ? 5
        : bounds.period === '90d'
          ? 12
          : 12;

  const latestMonday = getIsoMonday(bounds.currentEnd);
  const weekStarts: string[] = [];
  for (let i = maxWeeksToShow - 1; i >= 0; i--) {
    const ws = shiftIsoDate(latestMonday, -i * 7);
    if (bounds.currentStart === null || shiftIsoDate(ws, 6) >= bounds.currentStart) {
      weekStarts.push(ws);
    }
  }
  if (weekStarts.length === 0) {
    weekStarts.push(latestMonday);
  }

  const weekMap = new Map<string, WeeklyVolumeBucket>();
  for (const ws of weekStarts) {
    weekMap.set(ws, {
      weekStartIso: ws,
      label: formatDayMonthDe(ws),
      runKm: 0,
      sessionCount: 0,
      runCount: 0,
      durationMinutes: 0,
    });
  }

  // 2. Monats-Buckets (YYYY-MM)
  const monthCount =
    bounds.period === '7d' || bounds.period === '30d'
      ? 3
      : bounds.period === '90d'
        ? 4
        : bounds.period === '6m'
          ? 6
          : 12;

  const [endY, endM] = bounds.currentEnd.split('-').map(Number);
  const monthKeys: string[] = [];
  for (let i = monthCount - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(endY, endM - 1 - i, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    monthKeys.push(`${y}-${String(m).padStart(2, '0')}`);
  }

  const monthMap = new Map<string, MonthlyVolumeBucket>();
  for (const mk of monthKeys) {
    const mIdx = Number(mk.slice(5, 7)) - 1;
    monthMap.set(mk, {
      monthKey: mk,
      label: MONTH_SHORT_DE[mIdx] ?? mk,
      runKm: 0,
      sessionCount: 0,
      runCount: 0,
      durationMinutes: 0,
    });
  }

  let totalDurationSec = 0;

  for (const act of activities) {
    const dateIso = normalizeDateKey(act.activity_date);
    if (!dateIso) continue;
    const movingSec = toPositiveNumber(act.moving_time_sec) ?? 0;
    const isRun = act.activity_category === 'running';
    const runKm = isRun ? (toPositiveNumber(act.distance_m) ?? 0) / 1000 : 0;

    totalDurationSec += movingSec;

    const ws = getIsoMonday(dateIso);
    const wBucket = weekMap.get(ws);
    if (wBucket) {
      wBucket.sessionCount += 1;
      wBucket.durationMinutes += Math.round(movingSec / 60);
      if (isRun) {
        wBucket.runCount += 1;
        wBucket.runKm = Math.round((wBucket.runKm + runKm) * 10) / 10;
      }
    }

    const mk = dateIso.slice(0, 7);
    const mBucket = monthMap.get(mk);
    if (mBucket) {
      mBucket.sessionCount += 1;
      mBucket.durationMinutes += Math.round(movingSec / 60);
      if (isRun) {
        mBucket.runCount += 1;
        mBucket.runKm = Math.round((mBucket.runKm + runKm) * 10) / 10;
      }
    }
  }

  const weeklyBuckets = Array.from(weekMap.values());
  const monthlyBuckets = Array.from(monthMap.values());

  const weeklyKmBars: SvgBarPoint[] = weeklyBuckets.map((w, idx) => ({
    key: w.weekStartIso,
    label: w.label,
    value: w.runKm > 0 ? w.runKm : null,
    isHighlight: idx === weeklyBuckets.length - 1,
  }));

  const monthlyKmBars: SvgBarPoint[] = monthlyBuckets.map((m, idx) => ({
    key: m.monthKey,
    label: m.label,
    value: m.runKm > 0 ? m.runKm : null,
    isHighlight: idx === monthlyBuckets.length - 1,
  }));

  const weeklySessionBars: SvgBarPoint[] = weeklyBuckets.map((w, idx) => ({
    key: `sess-${w.weekStartIso}`,
    label: w.label,
    value: w.sessionCount > 0 ? w.sessionCount : null,
    isHighlight: idx === weeklyBuckets.length - 1,
  }));

  const durationSparkline: SvgSparklinePoint[] = weeklyBuckets.map((w) => ({
    key: `dur-${w.weekStartIso}`,
    label: w.label,
    value: w.durationMinutes > 0 ? w.durationMinutes : null,
  }));

  const weeksSpan =
    bounds.dayCount !== null
      ? Math.max(1, bounds.dayCount / 7)
      : Math.max(1, weeklyBuckets.length);
  const avgSessionsPerWeek =
    activities.length > 0 ? activities.length / weeksSpan : null;

  return {
    weeklyBuckets,
    monthlyBuckets,
    weeklyKmBars,
    monthlyKmBars,
    weeklySessionBars,
    durationSparkline,
    avgSessionsPerWeekText:
      avgSessionsPerWeek !== null
        ? `${avgSessionsPerWeek.toFixed(1).replace('.', ',')} / Wo.`
        : '—',
    totalSessionsInPeriod: activities.length,
    totalTrainingDurationText:
      totalDurationSec > 0 ? formatTotalDurationSummary(totalDurationSec) : '—',
  };
}

/**
 * Prueft, ob eine Laufaktivitaet fuer echte persoenliche Bestleistungen geeignet ist
 * (echter GPS-Lauf im Freien; keine manuellen Eintraege, kein Laufband/VirtualRun).
 */
export function isEligibleOutdoorRunForPR(activity: StravaActivityRow): boolean {
  if (activity.activity_category !== 'running') return false;
  if (activity.is_manual || activity.trainer) return false;
  const sportKey = String(activity.sport_type ?? '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
  if (sportKey === 'virtualrun' || sportKey === 'treadmill') return false;
  const dist = toPositiveNumber(activity.distance_m);
  const moving = toPositiveNumber(activity.moving_time_sec);
  return dist !== null && moving !== null;
}

/**
 * Ermittelt echte, nachvollziehbare persoenliche Bestleistungen (5 km, 10 km, HM, Marathon)
 * ausschliesslich aus vollstaendig absolvierten, geeigneten GPS-Laeufen (keine Schaetzungen!).
 */
export function computePersonalRecords(
  allActivities: StravaActivityRow[]
): PersonalRecordsSummary {
  const allRuns = allActivities.filter((a) => a.activity_category === 'running');
  const eligibleRuns = allRuns.filter(isEligibleOutdoorRunForPR);
  const excludedRunCount = Math.max(0, allRuns.length - eligibleRuns.length);

  const records: PersonalRecordEntry[] = PR_SPECS.map((spec) => {
    const candidates = eligibleRuns.filter((run) => {
      const dist = Number(run.distance_m);
      return dist >= spec.minMeters && dist <= spec.maxMeters;
    });

    if (candidates.length === 0) {
      return {
        key: spec.key,
        label: spec.label,
        targetKmLabel: spec.targetKmLabel,
        available: false,
        timeText: '—',
        paceText: null,
        distanceText: null,
        activityDate: null,
        activityDateText: null,
        activityId: null,
        activityName: null,
        note: `Noch kein geeigneter ${spec.label}-GPS-Lauf importiert.`,
      };
    }

    // Schnellster geeigneter Lauf (niedrigste Bewegungszeit)
    const best = [...candidates].sort((a, b) => a.moving_time_sec - b.moving_time_sec)[0];
    const paceSec = best.moving_time_sec / (best.distance_m / 1000);

    return {
      key: spec.key,
      label: spec.label,
      targetKmLabel: spec.targetKmLabel,
      available: true,
      timeText: formatActivityDuration(best.moving_time_sec),
      paceText: formatPaceMinPerKm(paceSec),
      distanceText: formatDistanceKm(best.distance_m),
      activityDate: best.activity_date,
      activityDateText: formatShortDateDe(best.activity_date),
      activityId: best.id,
      activityName: best.name,
      note: `${best.name} (${formatDistanceKm(best.distance_m)})`,
    };
  });

  return {
    records,
    eligibleGpsRunCount: eligibleRuns.length,
    excludedRunCount,
  };
}

/**
 * Erstellt die VO2max-Entwicklung strikt aus echten Amazfit-Messwerten.
 * Wiederholte identische Werte werden dedupliziert und NICHT als neue Messungen gezaehlt.
 */
export function buildVo2MaxTrend(
  amazfitRows: DailyHealthMetricRow[],
  bounds: StatsPeriodBounds
): Vo2MaxTrendData {
  const inPeriodAsc = amazfitRows
    .filter((row) => isInDateRange(normalizeDateKey(row.metric_date), bounds.currentStart, bounds.currentEnd))
    .filter((row) => toPositiveNumber(row.vo2_max) !== null)
    .sort((a, b) => a.metric_date.localeCompare(b.metric_date));

  if (inPeriodAsc.length === 0) {
    return {
      hasData: false,
      latestValue: null,
      latestValueText: '—',
      latestDateText: null,
      changeCount: 0,
      observedDaysCount: 0,
      deltaText: null,
      milestones: [],
      sparkline: [],
      emptyHint: 'In diesem Zeitraum liegen keine Amazfit-VO₂max-Messwerte vor.',
    };
  }

  // Deduplizierung: Nur echte Wertwechsel (plus erster Ausgangswert) als Meilensteine fuehren
  const milestones: Vo2MaxMilestone[] = [];
  let prevVal: number | null = null;
  for (const row of inPeriodAsc) {
    const val = Math.round(Number(row.vo2_max) * 10) / 10;
    if (prevVal === null || val !== prevVal) {
      milestones.push({
        date: row.metric_date,
        dateText: formatShortDateDe(row.metric_date) ?? row.metric_date,
        value: val,
        deltaFromPrev: prevVal !== null ? Math.round((val - prevVal) * 10) / 10 : null,
      });
      prevVal = val;
    }
  }

  const latestRow = inPeriodAsc[inPeriodAsc.length - 1];
  const firstMilestone = milestones[0];
  const latestMilestone = milestones[milestones.length - 1];
  const totalDelta =
    milestones.length >= 2
      ? Math.round((latestMilestone.value - firstMilestone.value) * 10) / 10
      : null;

  const deltaText =
    totalDelta !== null
      ? `${totalDelta > 0 ? '+' : ''}${String(totalDelta).replace('.', ',')} im Zeitraum`
      : 'Konstant im Zeitraum (keine Wertänderung)';

  // Sparkline ueber die Meilensteine (bei nur 1 Meilenstein 1 ehrlicher Punkt, keine kuenstliche Kurve)
  const sparkline: SvgSparklinePoint[] = milestones.map((m) => ({
    key: m.date,
    label: m.dateText,
    value: m.value,
  }));

  return {
    hasData: true,
    latestValue: latestMilestone.value,
    latestValueText: `${String(latestMilestone.value).replace('.', ',')} ml/kg/min`,
    latestDateText: formatShortDateDe(latestRow.metric_date),
    changeCount: Math.max(0, milestones.length - 1),
    observedDaysCount: inPeriodAsc.length,
    deltaText,
    milestones: [...milestones].reverse().slice(0, 6),
    sparkline,
    emptyHint: null,
  };
}

function buildGenericHealthTrend(params: {
  key: HealthMetricTrendData['key'];
  title: string;
  unit: string;
  isManual: boolean;
  seriesAsc: { date: string; value: number }[];
  previousAvg: number | null;
  bounds: StatsPeriodBounds;
  formatValue: (val: number) => string;
  formatDelta: (delta: number) => string;
  emptyHint: string;
}): HealthMetricTrendData {
  const {
    key,
    title,
    unit,
    isManual,
    seriesAsc,
    previousAvg,
    bounds,
    formatValue,
    formatDelta,
    emptyHint,
  } = params;

  if (seriesAsc.length === 0) {
    return {
      key,
      title,
      unit,
      isManual,
      hasData: false,
      latestText: '—',
      latestDateText: null,
      avgText: '—',
      rangeText: null,
      deltaText: null,
      dataPointsCount: 0,
      sparkline: [],
      emptyHint,
    };
  }

  const latest = seriesAsc[seriesAsc.length - 1];
  const values = seriesAsc.map((p) => p.value);
  const avg = values.reduce((sum, v) => sum + v, 0) / values.length;
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const delta = previousAvg !== null ? avg - previousAvg : null;

  // Bei kurzen Zeitraeumen (<= 30 Tage) echte Tagesluecken als null-Punkte im Sparkline abbilden
  let sparkline: SvgSparklinePoint[];
  if (bounds.dayCount !== null && bounds.dayCount <= 30 && bounds.currentStart) {
    const byDate = new Map(seriesAsc.map((p) => [p.date, p.value]));
    sparkline = [];
    for (let i = 0; i < bounds.dayCount; i++) {
      const dateIso = shiftIsoDate(bounds.currentStart, i);
      sparkline.push({
        key: dateIso,
        label: formatDayMonthDe(dateIso),
        value: byDate.get(dateIso) ?? null,
      });
    }
  } else {
    // Bei laengeren Zeitraeumen (>= 90T) auf bis zu 36 chronologische Punkte buendeln, ohne Werte zu erfinden
    const maxPoints = 36;
    if (seriesAsc.length <= maxPoints) {
      sparkline = seriesAsc.map((p) => ({
        key: p.date,
        label: formatDayMonthDe(p.date),
        value: p.value,
      }));
    } else {
      const step = seriesAsc.length / maxPoints;
      sparkline = [];
      for (let i = 0; i < maxPoints; i++) {
        const startIdx = Math.floor(i * step);
        const endIdx = Math.max(startIdx + 1, Math.floor((i + 1) * step));
        const slice = seriesAsc.slice(startIdx, endIdx);
        const bucketAvg = slice.reduce((s, p) => s + p.value, 0) / slice.length;
        sparkline.push({
          key: slice[slice.length - 1].date,
          label: formatDayMonthDe(slice[slice.length - 1].date),
          value: Math.round(bucketAvg * 10) / 10,
        });
      }
    }
  }

  return {
    key,
    title,
    unit,
    isManual,
    hasData: true,
    latestText: formatValue(latest.value),
    latestDateText: formatShortDateDe(latest.date),
    avgText: formatValue(avg),
    rangeText: `${formatValue(minVal)} – ${formatValue(maxVal)}`,
    deltaText: delta !== null ? `${formatDelta(delta)} vs. Vorzeitraum` : null,
    dataPointsCount: seriesAsc.length,
    sparkline,
    emptyHint: null,
  };
}

/**
 * Erstellt das vollstaendige ViewModel fuer den Statistiken-Tab (AP 1.5).
 * Alle Berechnungen sind rein, deterministisch und verwenden ausschliesslich echte Messwerte.
 */
export function buildStatsDashboardViewModel(params: {
  period: StatsTimePeriod;
  activities: StravaActivityRow[];
  healthRows: DailyHealthMetricRow[];
  hrvDataset: HrvDataset;
  todayIso?: string;
}): StatsDashboardViewModel {
  const todayIso = params.todayIso ?? getTodayIsoVienna();
  const bounds = resolveStatsPeriodBounds(params.period, todayIso);
  const periodLabel =
    STATS_PERIOD_OPTIONS.find((o) => o.id === params.period)?.label ?? 'Gesamt';

  const prevStart = bounds.previousStart;
  const prevEnd = bounds.previousEnd;

  // 1. Strava-Aktivitaeten fuer aktuellen & vorherigen Zeitraum
  const currentActivities = params.activities.filter((a) =>
    isInDateRange(normalizeDateKey(a.activity_date), bounds.currentStart, bounds.currentEnd)
  );
  const previousActivities =
    prevStart && prevEnd
      ? params.activities.filter((a) =>
          isInDateRange(normalizeDateKey(a.activity_date), prevStart, prevEnd)
        )
      : [];

  const running = computeRunningStats(currentActivities);
  const comparison = computePeriodComparison(currentActivities, previousActivities, bounds);
  const progression = buildTrainingProgression(currentActivities, bounds);
  const personalRecords = computePersonalRecords(params.activities);

  // 2. Strikte Trennung: Ausschliesslich echte Amazfit-Gesundheitszeilen (niemals Strava-only!)
  const amazfitRows = filterAmazfitHealthRows(params.healthRows);
  const amazfitCurrent = amazfitRows
    .filter((r) => isInDateRange(normalizeDateKey(r.metric_date), bounds.currentStart, bounds.currentEnd))
    .sort((a, b) => a.metric_date.localeCompare(b.metric_date));
  const amazfitPrevious =
    prevStart && prevEnd
      ? amazfitRows.filter((r) =>
          isInDateRange(normalizeDateKey(r.metric_date), prevStart, prevEnd)
        )
      : [];

  const vo2Max = buildVo2MaxTrend(amazfitRows, bounds);

  const avgOf = (nums: number[]): number | null =>
    nums.length > 0 ? nums.reduce((s, v) => s + v, 0) / nums.length : null;

  // Ruhepuls
  const rhrCurrent = amazfitCurrent
    .map((r) => ({ date: r.metric_date, value: toPositiveNumber(r.resting_hr_bpm) }))
    .filter((x): x is { date: string; value: number } => x.value !== null);
  const rhrPrevAvg = avgOf(
    amazfitPrevious
      .map((r) => toPositiveNumber(r.resting_hr_bpm))
      .filter((v): v is number => v !== null)
  );
  const restingHr = buildGenericHealthTrend({
    key: 'resting_hr',
    title: 'Ruhepuls',
    unit: 'bpm',
    isManual: false,
    seriesAsc: rhrCurrent,
    previousAvg: rhrPrevAvg,
    bounds,
    formatValue: (v) => `${Math.round(v)} bpm`,
    formatDelta: (d) => `${d > 0 ? '+' : ''}${d.toFixed(1).replace('.', ',')} bpm`,
    emptyHint: 'Keine Amazfit-Ruhepulsdaten in diesem Zeitraum vorhanden.',
  });

  // HRV ausschliesslich aus manuellen HRV-Tabellen (hrv_daily_entries / hrv_measurements)
  const hrvDailyReps = resolveDailyHrvRecords(params.hrvDataset);
  const hrvCurrent = hrvDailyReps
    .filter((d) => isInDateRange(d.metricDate, bounds.currentStart, bounds.currentEnd))
    .filter((d) => toPositiveNumber(d.representativeMs) !== null)
    .sort((a, b) => a.metricDate.localeCompare(b.metricDate))
    .map((d) => ({ date: d.metricDate, value: d.representativeMs }));
  const hrvPrevAvg =
    prevStart && prevEnd
      ? avgOf(
          hrvDailyReps
            .filter((d) => isInDateRange(d.metricDate, prevStart, prevEnd))
            .map((d) => toPositiveNumber(d.representativeMs))
            .filter((v): v is number => v !== null)
        )
      : null;
  const hrv = buildGenericHealthTrend({
    key: 'hrv',
    title: 'HRV (RMSSD)',
    unit: 'ms',
    isManual: true,
    seriesAsc: hrvCurrent,
    previousAvg: hrvPrevAvg,
    bounds,
    formatValue: (v) => `${Math.round(v)} ms`,
    formatDelta: (d) => `${d > 0 ? '+' : ''}${Math.round(d)} ms`,
    emptyHint: 'Noch keine manuellen HRV-Einträge in diesem Zeitraum erfasst.',
  });

  // Schlafdauer
  const sleepCurrent = amazfitCurrent
    .map((r) => ({ date: r.metric_date, value: toPositiveNumber(r.sleep_total_minutes) }))
    .filter((x): x is { date: string; value: number } => x.value !== null);
  const sleepPrevAvg = avgOf(
    amazfitPrevious
      .map((r) => toPositiveNumber(r.sleep_total_minutes))
      .filter((v): v is number => v !== null)
  );
  const sleep = buildGenericHealthTrend({
    key: 'sleep',
    title: 'Schlafdauer',
    unit: 'Std.',
    isManual: false,
    seriesAsc: sleepCurrent,
    previousAvg: sleepPrevAvg,
    bounds,
    formatValue: formatSleepMinutesDe,
    formatDelta: (d) => `${d > 0 ? '+' : ''}${Math.round(d)} Min.`,
    emptyHint: 'Keine Amazfit-Schlafdaten in diesem Zeitraum vorhanden.',
  });

  // Trainingsbelastung (Amazfit training_load)
  const loadCurrent = amazfitCurrent
    .map((r) => ({ date: r.metric_date, value: toPositiveNumber(r.training_load) }))
    .filter((x): x is { date: string; value: number } => x.value !== null);
  const loadPrevAvg = avgOf(
    amazfitPrevious
      .map((r) => toPositiveNumber(r.training_load))
      .filter((v): v is number => v !== null)
  );
  const trainingLoad = buildGenericHealthTrend({
    key: 'training_load',
    title: 'Trainingsbelastung',
    unit: '',
    isManual: false,
    seriesAsc: loadCurrent,
    previousAvg: loadPrevAvg,
    bounds,
    formatValue: (v) => `${Math.round(v)}`,
    formatDelta: (d) => `${d > 0 ? '+' : ''}${Math.round(d)}`,
    emptyHint: 'Keine Amazfit-Trainingsbelastungsdaten in diesem Zeitraum vorhanden.',
  });

  return {
    period: params.period,
    periodLabel,
    bounds,
    running,
    comparison,
    progression,
    personalRecords,
    vo2Max,
    healthTrends: {
      restingHr,
      hrv,
      sleep,
      trainingLoad,
    },
    dataCoverage: {
      amazfitDaysInPeriod: amazfitCurrent.length,
      activitiesInPeriod: currentActivities.length,
      totalLoadedActivities: params.activities.length,
    },
  };
}
