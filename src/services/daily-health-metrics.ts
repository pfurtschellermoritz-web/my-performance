import { supabase } from '@/lib/supabase';

/**
 * Exakte Abbildung der Supabase-Tabelle public.daily_health_metrics.
 * Alle optionalen Messwerte können null sein, wenn für den Tag kein Sensorwert vorlag.
 */
export interface DailyHealthMetricRow {
  id: string;
  user_id: string;
  metric_date: string; // YYYY-MM-DD
  timezone: string;

  // Herzfrequenz
  resting_hr_bpm: number | null;
  hr_avg_bpm: number | null;
  hr_min_bpm: number | null;
  hr_max_bpm: number | null;
  hr_sample_count: number;

  // Schlaf
  sleep_total_minutes: number | null;
  sleep_score: number | null;
  sleep_deep_minutes: number | null;
  sleep_rem_minutes: number | null;
  sleep_light_minutes: number | null;
  sleep_wake_minutes: number | null;
  sleep_start_minute: number | null;
  sleep_end_minute: number | null;
  nap_total_minutes: number | null;

  // Stress
  stress_avg: number | null;
  stress_max: number | null;
  stress_latest: number | null;
  stress_sample_count: number;

  // SpO2
  spo2_avg_pct: number | null;
  spo2_min_pct: number | null;
  spo2_latest_pct: number | null;
  spo2_sample_count: number;

  // Aktivität
  steps: number | null;
  steps_target: number | null;
  calories_kcal: number | null;
  calories_target_kcal: number | null;

  // Trainingsstatus (Zepp OS Workout.getStatus)
  vo2_max: number | null;
  training_load: number | null;
  full_recovery_time_raw: string | null;

  // Zukunftssichere Felder (HRV / Strava)
  hrv_rmssd_ms: number | null;
  hrv_source: string | null;
  strava_workout_count: number | null;
  strava_duration_sec: number | null;
  strava_distance_m: number | null;
  strava_elevation_gain_m: number | null;

  // Metadaten
  data_sources: string[];
  first_snapshot_id?: string | null;
  last_snapshot_id?: string | null;
  first_recorded_at: string;
  last_recorded_at: string;
  snapshot_count: number;
  created_at: string;
  updated_at: string;
}

export interface DailyHealthMetricSnapshotRow {
  daily_metric_id: string;
  user_id: string;
  metric_date: string;
  snapshot_id: string;
  recorded_at: string;
  created_at: string;
}

export interface DailyHealthMetricsResult {
  rows: DailyHealthMetricRow[];
  latest: DailyHealthMetricRow | null;
  /** Neueste Zeile mit echten Amazfit-/Gesundheitsdaten (niemals eine reine Strava-only-Zeile). */
  latestAmazfit: DailyHealthMetricRow | null;
}

/**
 * Prueft, ob eine Zeile in daily_health_metrics mindestens einen echten
 * Gesundheits- oder Trainingsstatus-Wert (ausserhalb der reinen Strava-Aggregate) enthaelt.
 */
export function hasAnyHealthMetricValue(row: DailyHealthMetricRow): boolean {
  return (
    row.resting_hr_bpm !== null ||
    row.hr_avg_bpm !== null ||
    row.hr_min_bpm !== null ||
    row.hr_max_bpm !== null ||
    row.hr_sample_count > 0 ||
    row.sleep_total_minutes !== null ||
    row.sleep_score !== null ||
    row.sleep_deep_minutes !== null ||
    row.sleep_rem_minutes !== null ||
    row.sleep_light_minutes !== null ||
    row.sleep_wake_minutes !== null ||
    row.stress_avg !== null ||
    row.stress_max !== null ||
    row.stress_latest !== null ||
    row.stress_sample_count > 0 ||
    row.spo2_avg_pct !== null ||
    row.spo2_min_pct !== null ||
    row.spo2_latest_pct !== null ||
    row.spo2_sample_count > 0 ||
    row.steps !== null ||
    row.calories_kcal !== null ||
    row.vo2_max !== null ||
    row.training_load !== null ||
    row.full_recovery_time_raw !== null ||
    row.hrv_rmssd_ms !== null
  );
}

/**
 * Erkennt zuverlaessig, ob eine daily_health_metrics-Zeile echte Amazfit-/Zepp-OS-Daten enthaelt
 * und schliesst reine Strava-only-Zeilen (data_sources = ['strava'], snapshot_count = 0, alle
 * Gesundheitsfelder NULL) strikt aus.
 */
export function isAmazfitHealthRow(row: DailyHealthMetricRow | null | undefined): boolean {
  if (!row) return false;
  const sources = Array.isArray(row.data_sources) ? row.data_sources : [];
  if (sources.includes('zepp_os')) return true;
  if (typeof row.snapshot_count === 'number' && row.snapshot_count > 0) return true;
  if (typeof row.last_snapshot_id === 'string' && row.last_snapshot_id.trim().length > 0) {
    return true;
  }
  return hasAnyHealthMetricValue(row);
}

/**
 * Filtert absteigend sortierte Tageszeilen auf echte Amazfit-/Gesundheitszeilen.
 */
export function filterAmazfitHealthRows(
  rowsDescending: DailyHealthMetricRow[]
): DailyHealthMetricRow[] {
  return rowsDescending.filter((row) => isAmazfitHealthRow(row));
}

/**
 * Liefert die neueste echte Amazfit-Gesundheitszeile (niemals eine Strava-only-Zeile).
 */
export function findLatestAmazfitHealthRow(
  rowsDescending: DailyHealthMetricRow[]
): DailyHealthMetricRow | null {
  return rowsDescending.find((row) => isAmazfitHealthRow(row)) ?? null;
}

/**
 * Lädt bis zu `limit` (Standard: 30 für Heute, 7-Tage- und 30-Tage-Auswertung)
 * Tagesdatensätze des angemeldeten Benutzers aus public.daily_health_metrics.
 * Durch Supabase RLS werden automatisch nur eigene Daten (auth.uid() = user_id) gelesen.
 */
export async function fetchRecentDailyHealthMetrics(
  limit = 30
): Promise<DailyHealthMetricsResult> {
  const { data, error } = await supabase
    .from('daily_health_metrics')
    .select('*')
    .order('metric_date', { ascending: false })
    .limit(limit);

  if (error) {
    throw new Error(error.message);
  }

  const rows = (data ?? []) as DailyHealthMetricRow[];
  return {
    rows,
    latest: rows.length > 0 ? rows[0] : null,
    latestAmazfit: findLatestAmazfitHealthRow(rows),
  };
}

/**
 * Lädt die neuesten einzelnen Amazfit-Snapshot-Einträge aus public.daily_health_metric_snapshots
 * (per bestehender RLS-Policy `auth.uid() = user_id`, rein lesend, komplett unabhängig von Strava).
 */
export async function fetchRecentAmazfitSnapshots(
  limit = 10
): Promise<DailyHealthMetricSnapshotRow[]> {
  const { data, error } = await supabase
    .from('daily_health_metric_snapshots')
    .select('daily_metric_id, user_id, metric_date, snapshot_id, recorded_at, created_at')
    .order('recorded_at', { ascending: false })
    .limit(limit);

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []) as DailyHealthMetricSnapshotRow[];
}
