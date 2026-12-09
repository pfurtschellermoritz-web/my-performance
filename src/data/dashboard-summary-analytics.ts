import type { SvgBarPoint, SvgSparklinePoint } from '@/components/charts/svg-charts';
import {
  filterAmazfitHealthRows,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import { shiftIsoDate } from '@/services/hrv-analytics';
import type { StravaActivityRow } from '@/services/strava';

const WEEKDAYS_MON_FIRST = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

function parseIsoUtc(dateIso: string): Date {
  const [y, m, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function formatShortDe(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}.${parts[1]}.`;
}

/**
 * Liefert den Montag (YYYY-MM-DD) der Kalenderwoche fuer ein gegebenes ISO-Datum.
 */
export function getMondayOfWeekIso(referenceDate: string): string {
  const d = parseIsoUtc(referenceDate);
  const dayOfWeek = d.getUTCDay(); // 0=So, 1=Mo, ..., 6=Sa
  const offsetFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  return shiftIsoDate(referenceDate, -offsetFromMonday);
}

export interface CurrentWeekTrainingSummary {
  weekStartIso: string;
  weekEndIso: string;
  weekRangeLabel: string;
  activityCount: number;
  runCount: number;
  strengthCount: number;
  totalDistanceKm: number;
  totalDurationSec: number;
  totalElevationM: number;
  dailyBars: SvgBarPoint[];
}

/**
 * Berechnet die Trainingsuebersicht der aktuellen Kalenderwoche (Mo-So)
 * ausschliesslich aus realen Strava-Aktivitaeten.
 */
export function buildCurrentWeekTrainingSummary(
  activities: StravaActivityRow[],
  referenceDate: string
): CurrentWeekTrainingSummary {
  const weekStartIso = getMondayOfWeekIso(referenceDate);
  const weekEndIso = shiftIsoDate(weekStartIso, 6);

  const weekActivities = activities.filter(
    (a) => a.activity_date >= weekStartIso && a.activity_date <= weekEndIso
  );

  let runCount = 0;
  let strengthCount = 0;
  let totalDistanceM = 0;
  let totalDurationSec = 0;
  let totalElevationM = 0;

  const minutesByDate = new Map<string, number>();

  for (const act of weekActivities) {
    if (act.activity_category === 'running') runCount += 1;
    else if (act.activity_category === 'strength') strengthCount += 1;

    const dur = Math.max(0, Number(act.moving_time_sec) || 0);
    totalDurationSec += dur;

    if (act.activity_category !== 'strength') {
      totalDistanceM += Math.max(0, Number(act.distance_m) || 0);
      totalElevationM += Math.max(0, Number(act.total_elevation_gain_m) || 0);
    }

    const prevMin = minutesByDate.get(act.activity_date) ?? 0;
    minutesByDate.set(act.activity_date, prevMin + dur / 60);
  }

  const dailyBars: SvgBarPoint[] = WEEKDAYS_MON_FIRST.map((label, idx) => {
    const dateIso = shiftIsoDate(weekStartIso, idx);
    const mins = minutesByDate.get(dateIso) ?? null;
    return {
      key: dateIso,
      label,
      value: mins !== null && mins > 0 ? Math.round(mins) : null,
      isHighlight: dateIso === referenceDate,
    };
  });

  return {
    weekStartIso,
    weekEndIso,
    weekRangeLabel: `${formatShortDe(weekStartIso)} – ${formatShortDe(weekEndIso)}`,
    activityCount: weekActivities.length,
    runCount,
    strengthCount,
    totalDistanceKm: Math.round((totalDistanceM / 1000) * 10) / 10,
    totalDurationSec,
    totalElevationM: Math.round(totalElevationM),
    dailyBars,
  };
}

export type ComparisonSentiment = 'positive' | 'negative' | 'neutral';

export interface WeekComparisonMetric {
  key: 'training_km' | 'sleep' | 'resting_hr' | 'steps';
  label: string;
  currentDisplay: string;
  previousDisplay: string;
  deltaDisplay: string;
  sentiment: ComparisonSentiment;
}

export interface WeekOverWeekComparison {
  hasEnoughData: boolean;
  currentWindowLabel: string;
  previousWindowLabel: string;
  metrics: WeekComparisonMetric[];
  missingHint: string;
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return nums.reduce((s, n) => s + n, 0) / nums.length;
}

function formatHoursCompact(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function formatIntDe(val: number): string {
  return Math.round(val)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Vergleicht die letzten 7 Tage mit den 7 Tagen davor (nur bei echten Daten in beiden Fenstern).
 * Filtert Strava-only-Zeilen aus daily_health_metrics strikt aus.
 */
export function buildWeekOverWeekComparison(
  healthRows: DailyHealthMetricRow[],
  activities: StravaActivityRow[],
  referenceDate: string
): WeekOverWeekComparison {
  const curStart = shiftIsoDate(referenceDate, -6);
  const prevEnd = shiftIsoDate(referenceDate, -7);
  const prevStart = shiftIsoDate(referenceDate, -13);

  const amazfitRows = filterAmazfitHealthRows(healthRows);
  const curHealth = amazfitRows.filter(
    (r) => r.metric_date >= curStart && r.metric_date <= referenceDate
  );
  const prevHealth = amazfitRows.filter(
    (r) => r.metric_date >= prevStart && r.metric_date <= prevEnd
  );

  const curActs = activities.filter(
    (a) => a.activity_date >= curStart && a.activity_date <= referenceDate
  );
  const prevActs = activities.filter(
    (a) => a.activity_date >= prevStart && a.activity_date <= prevEnd
  );

  const metrics: WeekComparisonMetric[] = [];

  // 1. Trainingsdistanz (nur wenn in mindestens einer der beiden Wochen Distanz-Trainings stattfanden)
  const curKm =
    curActs
      .filter((a) => a.activity_category !== 'strength')
      .reduce((s, a) => s + Math.max(0, Number(a.distance_m) || 0), 0) / 1000;
  const prevKm =
    prevActs
      .filter((a) => a.activity_category !== 'strength')
      .reduce((s, a) => s + Math.max(0, Number(a.distance_m) || 0), 0) / 1000;

  if (curKm > 0 && prevKm > 0) {
    const diffKm = curKm - prevKm;
    const pct = Math.round((diffKm / prevKm) * 100);
    metrics.push({
      key: 'training_km',
      label: 'Laufdistanz (7T)',
      currentDisplay: `${curKm.toFixed(1).replace('.', ',')} km`,
      previousDisplay: `Vorwoche ${prevKm.toFixed(1).replace('.', ',')} km`,
      deltaDisplay: `${pct > 0 ? '+' : ''}${pct} %`,
      sentiment: pct >= 0 ? 'positive' : 'neutral',
    });
  }

  // 2. Ø Schlafdauer (mindestens 2 erfasste Naechte in beiden 7T-Fenstern)
  const curSleep = curHealth
    .map((r) => r.sleep_total_minutes)
    .filter((v): v is number => v !== null && v > 0);
  const prevSleep = prevHealth
    .map((r) => r.sleep_total_minutes)
    .filter((v): v is number => v !== null && v > 0);

  if (curSleep.length >= 2 && prevSleep.length >= 2) {
    const curAvg = avg(curSleep)!;
    const prevAvg = avg(prevSleep)!;
    const diffMin = Math.round(curAvg - prevAvg);
    metrics.push({
      key: 'sleep',
      label: 'Ø Schlafdauer',
      currentDisplay: formatHoursCompact(curAvg),
      previousDisplay: `Vorwoche ${formatHoursCompact(prevAvg)}`,
      deltaDisplay: `${diffMin > 0 ? '+' : ''}${diffMin} Min.`,
      sentiment: diffMin >= 10 ? 'positive' : diffMin <= -15 ? 'negative' : 'neutral',
    });
  }

  // 3. Ø Ruhepuls (niedriger = tendenziell bessere Erholung)
  const curRhr = curHealth
    .map((r) => r.resting_hr_bpm)
    .filter((v): v is number => v !== null && v >= 25 && v <= 150);
  const prevRhr = prevHealth
    .map((r) => r.resting_hr_bpm)
    .filter((v): v is number => v !== null && v >= 25 && v <= 150);

  if (curRhr.length >= 2 && prevRhr.length >= 2) {
    const curAvg = avg(curRhr)!;
    const prevAvg = avg(prevRhr)!;
    const diffBpm = Math.round((curAvg - prevAvg) * 10) / 10;
    metrics.push({
      key: 'resting_hr',
      label: 'Ø Ruhepuls',
      currentDisplay: `${Math.round(curAvg)} bpm`,
      previousDisplay: `Vorwoche ${Math.round(prevAvg)} bpm`,
      deltaDisplay: `${diffBpm > 0 ? '+' : ''}${diffBpm.toFixed(1).replace('.', ',')} bpm`,
      sentiment: diffBpm <= -1 ? 'positive' : diffBpm >= 2 ? 'negative' : 'neutral',
    });
  }

  // 4. Ø Schritte
  const curSteps = curHealth
    .map((r) => r.steps)
    .filter((v): v is number => v !== null && v > 0);
  const prevSteps = prevHealth
    .map((r) => r.steps)
    .filter((v): v is number => v !== null && v > 0);

  if (curSteps.length >= 2 && prevSteps.length >= 2) {
    const curAvg = avg(curSteps)!;
    const prevAvg = avg(prevSteps)!;
    const pct = Math.round(((curAvg - prevAvg) / prevAvg) * 100);
    metrics.push({
      key: 'steps',
      label: 'Ø Schritte',
      currentDisplay: formatIntDe(curAvg),
      previousDisplay: `Vorwoche ${formatIntDe(prevAvg)}`,
      deltaDisplay: `${pct > 0 ? '+' : ''}${pct} %`,
      sentiment: pct >= 5 ? 'positive' : pct <= -10 ? 'negative' : 'neutral',
    });
  }

  return {
    hasEnoughData: metrics.length > 0,
    currentWindowLabel: `${formatShortDe(curStart)} – ${formatShortDe(referenceDate)}`,
    previousWindowLabel: `${formatShortDe(prevStart)} – ${formatShortDe(prevEnd)}`,
    metrics,
    missingHint:
      'Für den Wochenvergleich werden echte Daten aus den letzten 14 Tagen benötigt.',
  };
}

export interface DashboardSparklines {
  sleep7d: SvgSparklinePoint[];
  restingHr7d: SvgSparklinePoint[];
  steps7d: SvgBarPoint[];
  vo2Max30d: SvgSparklinePoint[];
  latestVo2Max: number | null;
  latestVo2MaxDateLabel: string | null;
  vo2MaxDelta30d: number | null;
}

const SHORT_WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

/**
 * Erzeugt chronologische SVG-Datenreihen mit expliziten null-Luecken (niemals 0 fuer fehlende Tage).
 */
export function buildDashboardSparklines(
  healthRows: DailyHealthMetricRow[],
  referenceDate: string
): DashboardSparklines {
  const amazfitRows = filterAmazfitHealthRows(healthRows);
  const byDate = new Map<string, DailyHealthMetricRow>();
  for (const row of amazfitRows) {
    byDate.set(row.metric_date, row);
  }

  const sleep7d: SvgSparklinePoint[] = [];
  const restingHr7d: SvgSparklinePoint[] = [];
  const steps7d: SvgBarPoint[] = [];

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dateIso = shiftIsoDate(referenceDate, -offset);
    const row = byDate.get(dateIso) ?? null;
    const wd = SHORT_WD[parseIsoUtc(dateIso).getUTCDay()] ?? '';

    sleep7d.push({
      key: `sl-${dateIso}`,
      label: wd,
      value:
        row?.sleep_total_minutes != null && row.sleep_total_minutes > 0
          ? Math.round((row.sleep_total_minutes / 60) * 10) / 10
          : null,
    });

    restingHr7d.push({
      key: `rhr-${dateIso}`,
      label: wd,
      value:
        row?.resting_hr_bpm != null && row.resting_hr_bpm >= 25 && row.resting_hr_bpm <= 150
          ? row.resting_hr_bpm
          : null,
    });

    steps7d.push({
      key: `st-${dateIso}`,
      label: offset === 0 ? 'Heute' : wd,
      value: row?.steps != null && row.steps > 0 ? row.steps : null,
      isHighlight: offset === 0,
    });
  }

  const vo2Max30d: SvgSparklinePoint[] = [];
  const validVo2Values: { dateIso: string; value: number }[] = [];

  for (let offset = 29; offset >= 0; offset -= 1) {
    const dateIso = shiftIsoDate(referenceDate, -offset);
    const row = byDate.get(dateIso) ?? null;
    const val = row?.vo2_max != null && row.vo2_max > 0 ? row.vo2_max : null;
    vo2Max30d.push({
      key: `vo2-${dateIso}`,
      value: val,
    });
    if (val !== null) {
      validVo2Values.push({ dateIso, value: val });
    }
  }

  // Fallback fuer letzten bekannten VO2max auch ausserhalb der 30 Tage
  const latestVo2Row =
    amazfitRows.find((r) => r.vo2_max !== null && r.vo2_max > 0) ?? null;

  const vo2MaxDelta30d =
    validVo2Values.length >= 2
      ? validVo2Values[validVo2Values.length - 1].value - validVo2Values[0].value
      : null;

  return {
    sleep7d,
    restingHr7d,
    steps7d,
    vo2Max30d,
    latestVo2Max: latestVo2Row?.vo2_max ?? null,
    latestVo2MaxDateLabel: latestVo2Row ? formatShortDe(latestVo2Row.metric_date) : null,
    vo2MaxDelta30d,
  };
}
