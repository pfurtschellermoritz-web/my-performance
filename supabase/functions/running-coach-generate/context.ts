import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  extractVerifiedRaceBenchmarks,
  parseStravaWorkoutTypeFromRawSummary,
  RACE_BENCHMARK_LOOKBACK_DAYS,
  type RaceBenchmarkInput,
} from '../_shared/coach-rules.ts';
import {
  isAmazfitHealthRow,
  loadServerRecoveryContext,
  type CoachRecoveryContext,
  type DailyHealthMetricRow,
} from '../_shared/recovery-context.ts';

export type GoalType = '5k' | '10k' | 'half_marathon' | 'marathon' | 'general_fitness';
export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced';

export interface CoachProfileData {
  hasCustomProfile: boolean;
  goalType: GoalType;
  goalTargetDate: string | null;
  goalTargetTimeSec: number | null;
  runsPerWeek: number;
  experienceLevel: ExperienceLevel;
  notes: string | null;
}

export interface RecentActivityCompact {
  date: string;
  name: string;
  sportType: string;
  category: 'running' | 'strength' | 'other';
  durationMin: number;
  distanceKm: number | null;
  elevationM: number | null;
  paceMinPerKm: string | null;
  avgHrBpm: number | null;
  maxHrBpm: number | null;
}

export interface WeeklyVolumeBucket {
  weekLabel: string; // e.g. "Aktuelle Woche (letzte 7 Tage)"
  runCount: number;
  runDistanceKm: number;
  runDurationMin: number;
  strengthCount: number;
}

export interface CoachInputContext {
  todayDateVienna: string; // YYYY-MM-DD
  upcoming7Days: { dayOffset: number; date: string; weekday: string }[];
  profile: CoachProfileData;
  runningStats: {
    runsLast7Days: number;
    runKmLast7Days: number;
    runsLast28Days: number;
    runKmLast28Days: number;
    avgWeeklyRunKm4Weeks: number;
    longestRunKmLast8Weeks: number | null;
    avgRunPaceSecPerKm: number | null;
    avgRunPaceFormatted: string | null;
    avgRunHrBpm: number | null;
    daysSinceLastRun: number | null;
    strengthSessionsLast7Days: number;
    strengthSessionsLast28Days: number;
    totalActivitiesAnalyzed: number;
    weeklyBreakdown: WeeklyVolumeBucket[];
  };
  /** Verifizierte 10-km- & Halbmarathon-Wettkampfergebnisse (nur Strava workout_type === 1, letzte 24 Wochen). */
  raceBenchmarks?: RaceBenchmarkInput;
  recentActivities: RecentActivityCompact[];
  healthStats: {
    trackedDaysLast14Days: number;
    latestDate: string | null;
    latestRestingHrBpm: number | null;
    avgRestingHrBpm7d: number | null;
    latestSleepMinutes: number | null;
    avgSleepMinutes7d: number | null;
    latestSleepScore: number | null;
    latestStressAvg: number | null;
    avgStress7d: number | null;
    latestSpo2AvgPct: number | null;
    latestSteps: number | null;
    latestVo2Max: number | null;
    latestTrainingLoad: number | null;
    latestFullRecoveryTimeRaw: string | null;
    hasHrvData: boolean;
    latestHrvRmssdMs: number | null;
  };
  /** Serverseitig berechneter Recovery-Kontext (Phase 4.2.2 – ohne Check-in-Freitextnotizen). */
  recovery?: CoachRecoveryContext;
  unavailableMetrics: string[];
}

export interface DataContextSummary {
  generatedForDate: string;
  stravaActivitiesAnalyzed: number;
  runsLast28Days: number;
  runKmLast28Days: number;
  avgWeeklyRunKm4Weeks: number;
  avgRunPaceFormatted: string | null;
  daysSinceLastRun: number | null;
  healthDaysAnalyzed: number;
  latestHealthDate: string | null;
  latestSleepMinutes: number | null;
  latestRestingHrBpm: number | null;
  latestTrainingLoad: number | null;
  latestVo2Max: number | null;
  recoverySummary?: {
    score: number | null;
    status: string;
    confidence: string;
    coveragePct: number;
    recommendedMaxIntensity: string;
    hrvBaselineStatus: string;
    hasTodayCheckIn: boolean;
    safetyOverrideActive: boolean;
  };
  unavailableMetrics: string[];
}

const VIENNA_TZ = 'Europe/Vienna';
const MAX_ACTIVITIES_FETCH = 60;
const MAX_RACE_ACTIVITIES_FETCH = 200;
const MAX_HEALTH_DAYS_FETCH = 14;
const LOOKBACK_DAYS = 56; // 8 Wochen fuer Trainingsumfang & Durchschnittspace

const WEEKDAY_NAMES_DE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

export function getTodayViennaIso(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: VIENNA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function addDaysToIsoDate(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function diffDaysBetweenIso(laterIso: string, earlierIso: string): number {
  const [y1, m1, d1] = laterIso.split('-').map(Number);
  const [y2, m2, d2] = earlierIso.split('-').map(Number);
  const ms1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const ms2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((ms1 - ms2) / (24 * 60 * 60 * 1000));
}

function getWeekdayShortDe(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return WEEKDAY_NAMES_DE[utc.getUTCDay()] ?? 'Mo';
}

export function formatPaceSecPerKm(secPerKm: number | null): string | null {
  if (secPerKm === null || !Number.isFinite(secPerKm) || secPerKm <= 0) return null;
  const mins = Math.floor(secPerKm / 60);
  const secs = Math.round(secPerKm % 60);
  if (secs === 60) return `${mins + 1}:00 min/km`;
  return `${mins}:${String(secs).padStart(2, '0')} min/km`;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function avgOf(values: (number | null | undefined)[]): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  return valid.reduce((sum, v) => sum + v, 0) / valid.length;
}

/**
 * Laedt ausschliesslich echte, begrenzte Daten des angemeldeten Benutzers
 * (running_coach_profiles, strava_activities der letzten 8 Wochen, daily_health_metrics der letzten 14 Tage).
 * Erfindet keinerlei Werte und listet fehlende Kennzahlen explizit auf.
 */
export async function loadCoachInputContext(
  adminClient: SupabaseClient,
  userId: string,
  now: Date = new Date()
): Promise<CoachInputContext> {
  const todayIso = getTodayViennaIso(now);
  const activitiesSinceIso = addDaysToIsoDate(todayIso, -LOOKBACK_DAYS);
  const raceActivitiesSinceIso = addDaysToIsoDate(todayIso, -RACE_BENCHMARK_LOOKBACK_DAYS);
  const healthSinceIso = addDaysToIsoDate(todayIso, -MAX_HEALTH_DAYS_FETCH);

  const upcoming7Days = Array.from({ length: 7 }, (_, idx) => {
    const date = addDaysToIsoDate(todayIso, idx);
    return {
      dayOffset: idx,
      date,
      weekday: getWeekdayShortDe(date),
    };
  });

  const [profileRes, activitiesRes, raceActivitiesRes, healthRes, recoveryResult] =
    await Promise.all([
      adminClient
        .from('running_coach_profiles')
        .select('goal_type, goal_target_date, goal_target_time_sec, runs_per_week, experience_level, notes')
        .eq('user_id', userId)
        .maybeSingle(),
      adminClient
        .from('strava_activities')
        .select(
          'name, sport_type, activity_category, activity_date, moving_time_sec, distance_m, total_elevation_gain_m, average_pace_sec_per_km, has_heartrate, average_heartrate, max_heartrate'
        )
        .eq('user_id', userId)
        .gte('activity_date', activitiesSinceIso)
        .order('start_date', { ascending: false })
        .limit(MAX_ACTIVITIES_FETCH),
      adminClient
        .from('strava_activities')
        .select(
          'activity_date, sport_type, activity_category, distance_m, elapsed_time_sec, is_manual, trainer, raw_summary'
        )
        .eq('user_id', userId)
        .eq('activity_category', 'running')
        .gte('activity_date', raceActivitiesSinceIso)
        .order('start_date', { ascending: false })
        .limit(MAX_RACE_ACTIVITIES_FETCH),
      adminClient
        .from('daily_health_metrics')
        .select(
          'metric_date, resting_hr_bpm, hr_avg_bpm, sleep_total_minutes, sleep_score, stress_avg, spo2_avg_pct, steps, vo2_max, training_load, full_recovery_time_raw, hrv_rmssd_ms, data_sources, snapshot_count, last_snapshot_id'
        )
        .eq('user_id', userId)
        .gte('metric_date', healthSinceIso)
        .lte('metric_date', todayIso)
        .order('metric_date', { ascending: false })
        .limit(MAX_HEALTH_DAYS_FETCH * 2),
      loadServerRecoveryContext(adminClient, userId, todayIso),
    ]);

  if (profileRes.error) {
    console.error('[running-coach] Profilabfrage fehlgeschlagen:', profileRes.error.code);
    throw new Error('Laufprofil konnte nicht geladen werden.');
  }
  if (activitiesRes.error) {
    console.error('[running-coach] Strava-Abfrage fehlgeschlagen:', activitiesRes.error.code);
    throw new Error('Strava-Aktivitaeten konnten nicht geladen werden.');
  }
  if (raceActivitiesRes.error) {
    console.error('[running-coach] Strava-Wettkampfabfrage fehlgeschlagen:', raceActivitiesRes.error.code);
    throw new Error('Strava-Wettkampfdaten konnten nicht geladen werden.');
  }
  if (healthRes.error) {
    console.error('[running-coach] Gesundheitsdaten-Abfrage fehlgeschlagen:', healthRes.error.code);
    throw new Error('Gesundheitsdaten konnten nicht geladen werden.');
  }

  const rawProfile = profileRes.data;
  const profile: CoachProfileData = rawProfile
    ? {
        hasCustomProfile: true,
        goalType: (rawProfile.goal_type as GoalType) ?? 'general_fitness',
        goalTargetDate: rawProfile.goal_target_date ?? null,
        goalTargetTimeSec:
          typeof rawProfile.goal_target_time_sec === 'number'
            ? rawProfile.goal_target_time_sec
            : null,
        runsPerWeek:
          typeof rawProfile.runs_per_week === 'number' ? rawProfile.runs_per_week : 3,
        experienceLevel: (rawProfile.experience_level as ExperienceLevel) ?? 'intermediate',
        notes: rawProfile.notes ?? null,
      }
    : {
        hasCustomProfile: false,
        goalType: 'general_fitness',
        goalTargetDate: null,
        goalTargetTimeSec: null,
        runsPerWeek: 3,
        experienceLevel: 'intermediate',
        notes: null,
      };

  const activities = activitiesRes.data ?? [];
  const raceActivitiesRaw = raceActivitiesRes.data ?? [];
  // Strava-only-Zeilen strikt herausfiltern (identisch zu recovery-context.ts & running-coach-evaluate)
  const healthRows = (healthRes.data ?? [])
    .filter((row) =>
      isAmazfitHealthRow({
        metric_date: String(row.metric_date ?? ''),
        resting_hr_bpm: row.resting_hr_bpm ?? null,
        hr_avg_bpm: row.hr_avg_bpm ?? null,
        sleep_total_minutes: row.sleep_total_minutes ?? null,
        sleep_score: row.sleep_score ?? null,
        sleep_deep_minutes: null,
        sleep_rem_minutes: null,
        sleep_light_minutes: null,
        sleep_wake_minutes: null,
        stress_avg: row.stress_avg ?? null,
        stress_latest: null,
        spo2_avg_pct: row.spo2_avg_pct ?? null,
        spo2_min_pct: null,
        spo2_latest_pct: null,
        steps: row.steps ?? null,
        vo2_max: row.vo2_max ?? null,
        training_load: row.training_load ?? null,
        full_recovery_time_raw: row.full_recovery_time_raw ?? null,
        hrv_rmssd_ms: row.hrv_rmssd_ms ?? null,
        data_sources: Array.isArray(row.data_sources) ? (row.data_sources as string[]) : [],
        snapshot_count: typeof row.snapshot_count === 'number' ? row.snapshot_count : 0,
        last_snapshot_id: typeof row.last_snapshot_id === 'string' ? row.last_snapshot_id : null,
      } as DailyHealthMetricRow)
    )
    .slice(0, MAX_HEALTH_DAYS_FETCH);

  // Verifizierte 10-km- & Halbmarathon-Wettkampfergebnisse (streng nur workout_type === 1, elapsed_time_sec, <= 24 Wochen)
  const raceBenchmarks = extractVerifiedRaceBenchmarks(
    raceActivitiesRaw.map((row) => ({
      activityDate: String(row.activity_date),
      sportType: String(row.sport_type ?? ''),
      activityCategory: String(row.activity_category) as 'running' | 'strength' | 'other',
      distanceM: Number(row.distance_m ?? 0) || 0,
      elapsedTimeSec: Number(row.elapsed_time_sec ?? 0) || 0,
      isManual: Boolean(row.is_manual),
      trainer: Boolean(row.trainer),
      workoutType: parseStravaWorkoutTypeFromRawSummary(row.raw_summary),
    })),
    todayIso
  );

  // --- Echte Lauf- & Trainingsstatistiken berechnen ---
  let runsLast7Days = 0;
  let runMetersLast7Days = 0;
  let runsLast28Days = 0;
  let runMetersLast28Days = 0;
  let longestRunMeters = 0;
  let strengthLast7Days = 0;
  let strengthLast28Days = 0;
  let daysSinceLastRun: number | null = null;

  const runPaces: number[] = [];
  const runAvgHrs: number[] = [];

  // 4 Wochen-Buckets (Woche 0 = letzte 7 Tage, Woche 1 = Tage 7..13, usw.)
  const buckets: { runCount: number; runMeters: number; runSec: number; strengthCount: number }[] = [
    { runCount: 0, runMeters: 0, runSec: 0, strengthCount: 0 },
    { runCount: 0, runMeters: 0, runSec: 0, strengthCount: 0 },
    { runCount: 0, runMeters: 0, runSec: 0, strengthCount: 0 },
    { runCount: 0, runMeters: 0, runSec: 0, strengthCount: 0 },
  ];

  for (const act of activities) {
    const actDate = String(act.activity_date);
    const daysAgo = Math.max(0, diffDaysBetweenIso(todayIso, actDate));
    const category = act.activity_category as 'running' | 'strength' | 'other';
    const distM = Number(act.distance_m ?? 0) || 0;
    const movingSec = Number(act.moving_time_sec ?? 0) || 0;

    if (category === 'running') {
      if (daysSinceLastRun === null || daysAgo < daysSinceLastRun) {
        daysSinceLastRun = daysAgo;
      }
      if (distM > longestRunMeters) {
        longestRunMeters = distM;
      }
      if (daysAgo < 7) {
        runsLast7Days++;
        runMetersLast7Days += distM;
      }
      if (daysAgo < 28) {
        runsLast28Days++;
        runMetersLast28Days += distM;
      }
      if (typeof act.average_pace_sec_per_km === 'number' && act.average_pace_sec_per_km > 0) {
        runPaces.push(act.average_pace_sec_per_km);
      }
      if (act.has_heartrate && typeof act.average_heartrate === 'number') {
        runAvgHrs.push(Number(act.average_heartrate));
      }
      const weekIdx = Math.floor(daysAgo / 7);
      if (weekIdx >= 0 && weekIdx < 4) {
        buckets[weekIdx].runCount++;
        buckets[weekIdx].runMeters += distM;
        buckets[weekIdx].runSec += movingSec;
      }
    } else if (category === 'strength') {
      if (daysAgo < 7) strengthLast7Days++;
      if (daysAgo < 28) strengthLast28Days++;
      const weekIdx = Math.floor(daysAgo / 7);
      if (weekIdx >= 0 && weekIdx < 4) {
        buckets[weekIdx].strengthCount++;
      }
    }
  }

  const avgRunPaceRaw = avgOf(runPaces);
  const avgRunPaceSec = avgRunPaceRaw !== null ? Math.round(avgRunPaceRaw) : null;
  const avgRunHrRaw = avgOf(runAvgHrs);

  const weeklyLabels = [
    'Letzte 7 Tage',
    'Vor 1 Woche (Tag 8-14)',
    'Vor 2 Wochen (Tag 15-21)',
    'Vor 3 Wochen (Tag 22-28)',
  ];
  const weeklyBreakdown: WeeklyVolumeBucket[] = buckets.map((b, idx) => ({
    weekLabel: weeklyLabels[idx],
    runCount: b.runCount,
    runDistanceKm: round1(b.runMeters / 1000),
    runDurationMin: Math.round(b.runSec / 60),
    strengthCount: b.strengthCount,
  }));

  // Maximal die 10 neuesten Aktivitaeten kompakt fuer den KI-Prompt aufbereiten (Eingabegrenze!)
  const recentActivities: RecentActivityCompact[] = activities.slice(0, 10).map((act) => {
    const category = act.activity_category as 'running' | 'strength' | 'other';
    const isStrength = category === 'strength';
    const distM = Number(act.distance_m ?? 0) || 0;
    const elevM = Number(act.total_elevation_gain_m ?? 0) || 0;
    return {
      date: String(act.activity_date),
      name: String(act.name ?? '').slice(0, 60),
      sportType: String(act.sport_type ?? ''),
      category,
      durationMin: Math.round((Number(act.moving_time_sec ?? 0) || 0) / 60),
      distanceKm: !isStrength && distM > 0 ? round1(distM / 1000) : null,
      elevationM: !isStrength && elevM > 0 ? Math.round(elevM) : null,
      paceMinPerKm:
        category === 'running'
          ? formatPaceSecPerKm(
              typeof act.average_pace_sec_per_km === 'number' ? act.average_pace_sec_per_km : null
            )
          : null,
      avgHrBpm:
        act.has_heartrate && act.average_heartrate !== null
          ? Math.round(Number(act.average_heartrate))
          : null,
      maxHrBpm:
        act.has_heartrate && act.max_heartrate !== null
          ? Math.round(Number(act.max_heartrate))
          : null,
    };
  });

  // --- Echte Amazfit-Tagesdaten zusammenfassen ---
  const latestHealth = healthRows[0] ?? null;
  const health7d = healthRows.slice(0, 7);

  const avgRhr7d = avgOf(health7d.map((r) => r.resting_hr_bpm));
  const avgSleep7d = avgOf(health7d.map((r) => r.sleep_total_minutes));
  const avgStress7d = avgOf(health7d.map((r) => r.stress_avg));

  const recoveryContext = recoveryResult.context;

  const latestHrv =
    recoveryContext.factors.hrv.latestMs ??
    (healthRows.find((r) => r.hrv_rmssd_ms !== null)?.hrv_rmssd_ms ?? null);
  const hasHrvData = latestHrv !== null;

  // Fehlende Kennzahlen transparent auflisten (niemals erfinden!)
  const unavailableMetrics: string[] = [];
  if (recoveryContext.score === null) {
    unavailableMetrics.push('recovery_score');
  }
  if (!hasHrvData) {
    unavailableMetrics.push('hrv_rmssd_ms');
  } else if (recoveryContext.factors.hrv.baselineStatus === 'building') {
    unavailableMetrics.push('hrv_baseline_building');
  }
  if (!recoveryContext.checkIn.hasTodayCheckIn) {
    unavailableMetrics.push('today_recovery_checkin');
  }
  if (activities.length === 0) unavailableMetrics.push('strava_activities');
  else if (runsLast28Days === 0 && longestRunMeters === 0) {
    unavailableMetrics.push('running_history_last_8_weeks');
  }
  if (runAvgHrs.length === 0) unavailableMetrics.push('running_heart_rate');
  if (healthRows.length === 0) unavailableMetrics.push('amazfit_daily_health_metrics');
  else {
    if (latestHealth?.sleep_total_minutes === null) unavailableMetrics.push('latest_sleep');
    if (latestHealth?.resting_hr_bpm === null) unavailableMetrics.push('latest_resting_hr');
  }

  return {
    todayDateVienna: todayIso,
    upcoming7Days,
    profile,
    runningStats: {
      runsLast7Days,
      runKmLast7Days: round1(runMetersLast7Days / 1000),
      runsLast28Days,
      runKmLast28Days: round1(runMetersLast28Days / 1000),
      avgWeeklyRunKm4Weeks: round1(runMetersLast28Days / 1000 / 4),
      longestRunKmLast8Weeks: longestRunMeters > 0 ? round1(longestRunMeters / 1000) : null,
      avgRunPaceSecPerKm: avgRunPaceSec,
      avgRunPaceFormatted: formatPaceSecPerKm(avgRunPaceSec),
      avgRunHrBpm: avgRunHrRaw !== null ? Math.round(avgRunHrRaw) : null,
      daysSinceLastRun,
      strengthSessionsLast7Days: strengthLast7Days,
      strengthSessionsLast28Days: strengthLast28Days,
      totalActivitiesAnalyzed: activities.length,
      weeklyBreakdown,
    },
    raceBenchmarks,
    recentActivities,
    healthStats: {
      trackedDaysLast14Days: healthRows.length,
      latestDate: latestHealth ? String(latestHealth.metric_date) : null,
      latestRestingHrBpm: latestHealth?.resting_hr_bpm ?? null,
      avgRestingHrBpm7d: avgRhr7d !== null ? Math.round(avgRhr7d) : null,
      latestSleepMinutes: latestHealth?.sleep_total_minutes ?? null,
      avgSleepMinutes7d: avgSleep7d !== null ? Math.round(avgSleep7d) : null,
      latestSleepScore: latestHealth?.sleep_score ?? null,
      latestStressAvg: latestHealth?.stress_avg ?? null,
      avgStress7d: avgStress7d !== null ? Math.round(avgStress7d) : null,
      latestSpo2AvgPct:
        latestHealth?.spo2_avg_pct !== null && latestHealth?.spo2_avg_pct !== undefined
          ? Number(latestHealth.spo2_avg_pct)
          : null,
      latestSteps: latestHealth?.steps ?? null,
      latestVo2Max: latestHealth?.vo2_max ?? null,
      latestTrainingLoad: latestHealth?.training_load ?? null,
      latestFullRecoveryTimeRaw: latestHealth?.full_recovery_time_raw ?? null,
      hasHrvData,
      latestHrvRmssdMs: latestHrv !== null ? Number(latestHrv) : null,
    },
    recovery: recoveryContext,
    unavailableMetrics,
  };
}

export function buildDataContextSummary(ctx: CoachInputContext): DataContextSummary {
  return {
    generatedForDate: ctx.todayDateVienna,
    stravaActivitiesAnalyzed: ctx.runningStats.totalActivitiesAnalyzed,
    runsLast28Days: ctx.runningStats.runsLast28Days,
    runKmLast28Days: ctx.runningStats.runKmLast28Days,
    avgWeeklyRunKm4Weeks: ctx.runningStats.avgWeeklyRunKm4Weeks,
    avgRunPaceFormatted: ctx.runningStats.avgRunPaceFormatted,
    daysSinceLastRun: ctx.runningStats.daysSinceLastRun,
    healthDaysAnalyzed: ctx.healthStats.trackedDaysLast14Days,
    latestHealthDate: ctx.healthStats.latestDate,
    latestSleepMinutes: ctx.healthStats.latestSleepMinutes,
    latestRestingHrBpm: ctx.healthStats.latestRestingHrBpm,
    latestTrainingLoad: ctx.healthStats.latestTrainingLoad,
    latestVo2Max: ctx.healthStats.latestVo2Max,
    ...(ctx.recovery
      ? {
          recoverySummary: {
            score: ctx.recovery.score,
            status: ctx.recovery.status,
            confidence: ctx.recovery.confidence,
            coveragePct: ctx.recovery.coveragePct,
            recommendedMaxIntensity: ctx.recovery.recommendedMaxIntensity,
            hrvBaselineStatus: ctx.recovery.factors.hrv.baselineStatus,
            hasTodayCheckIn: ctx.recovery.checkIn.hasTodayCheckIn,
            safetyOverrideActive: ctx.recovery.safetyOverride.active,
          },
        }
      : {}),
    unavailableMetrics: ctx.unavailableMetrics,
  };
}
