/**
 * My Performance – Phase 4.2.1: Serverseitiges Recovery-Modul fuer Supabase Edge Functions
 *
 * Stellt die vollstaendige deterministische Recovery Engine (identisch zu
 * src/services/recovery-engine.ts) sowie den serverseitigen Datenloader
 * `loadServerRecoveryContext` und den strukturierten `CoachRecoveryContext` bereit.
 *
 * Grundsaetze:
 * - Strikte Benutzerisolation ueber die zuvor aus dem JWT verifizierte userId.
 * - Europe/Vienna als massgebliche Zeitzone fuer Tagesgrenzen.
 * - Keine zukuenftigen Messwerte in Baselines (.lte(..., todayIso)).
 * - Fehlende Werte bleiben null (niemals 0 oder erfundene Schaetzwerte).
 * - Check-in-Freitextnotizen werden NICHT in CoachRecoveryContext uebernommen.
 */

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  resolveDailyHrvRecords,
  shiftIsoDate,
  type HrvBaselineStatus,
  type HrvDailyEntryRow,
  type HrvDataset,
  type HrvMeasurementRow,
} from './hrv-analytics.ts';
import {
  calculateRecoveryBaselines,
  calculateRecoveryTrend,
  evaluateDailyRecovery,
  type DailyHealthMetricRow,
  type DailyRecoveryCheckIn,
  type RecoveryConfidenceLevel,
  type RecoveryEvaluationResult,
  type RecoverySafetyReason,
  type RecoveryStatus,
  type RecoveryTrendDirection,
  type RecoveryTrendSummary,
  type RecoveryZone,
  type SafeTrainingIntensity,
  type StravaActivityRow,
} from './recovery-engine.ts';

export {
  calculateRecoveryBaselines,
  calculateRecoveryTrend,
  evaluateDailyRecovery,
  resolveDailyHrvRecords,
  shiftIsoDate,
  type DailyHealthMetricRow,
  type DailyRecoveryCheckIn,
  type HrvDailyEntryRow,
  type HrvDataset,
  type HrvMeasurementRow,
  type RecoveryConfidenceLevel,
  type RecoveryEvaluationResult,
  type RecoverySafetyReason,
  type RecoveryStatus,
  type RecoveryTrendDirection,
  type RecoveryTrendSummary,
  type RecoveryZone,
  type SafeTrainingIntensity,
  type StravaActivityRow,
};

// --- Konstanten ---

export const SERVER_RECOVERY_TIMEZONE = 'Europe/Vienna';
export const SERVER_HEALTH_LOOKBACK_DAYS = 45;
export const SERVER_HRV_LOOKBACK_DAYS = 45;
export const SERVER_STRAVA_LOOKBACK_DAYS = 45; // >= 35 Tage (28T Baseline + 7T Trend + Puffer)
export const SERVER_CHECKIN_LOOKBACK_DAYS = 14;

const FEELING_LEVEL_LABELS: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'Sehr erschöpft',
  2: 'Müde / schwer',
  3: 'Normal',
  4: 'Gut',
  5: 'Sehr frisch',
};

const SORENESS_LEVEL_LABELS: Record<0 | 1 | 2 | 3, string> = {
  0: 'Kein Muskelkater',
  1: 'Leicht',
  2: 'Deutlich',
  3: 'Stark',
};

// --- Datenbank-Row-Interface fuer recovery_checkins ---

export interface ServerRecoveryCheckInRow {
  id: string;
  user_id: string;
  metric_date: string; // YYYY-MM-DD
  timezone: string;
  feeling_level: 1 | 2 | 3 | 4 | 5;
  soreness_level: 0 | 1 | 2 | 3;
  has_pain: boolean;
  pain_area: string | null;
  feels_sick: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

// --- Strukturierter CoachRecoveryContext (ohne Freitextnotizen!) ---

export interface CoachRecoveryContext {
  referenceDate: string;
  score: number | null;
  status: RecoveryStatus;
  statusLabel: string;
  zone: RecoveryZone;
  isProvisional: boolean;
  confidence: RecoveryConfidenceLevel;
  confidenceLabel: string;
  coveragePct: number;
  availableCoreFactors: number;
  recommendedMaxIntensity: SafeTrainingIntensity;
  trend7d: {
    direction: RecoveryTrendDirection;
    consecutiveDecliningDays: number;
    medianScore: number | null;
    validDays: number;
  };
  factors: {
    hrv: {
      available: boolean;
      latestDate: string | null;
      latestMs: number | null;
      baselineStatus: HrvBaselineStatus;
      baselineMs: number | null;
      daysCollected: number;
      daysRequired: number;
      deviationPct: number | null;
    };
    sleep: {
      available: boolean;
      latestMinutes: number | null;
      latestScore: number | null;
      baselineMinutes: number | null;
      deviationDisplay: string;
    };
    restingHr: {
      available: boolean;
      latestBpm: number | null;
      baselineStatus: 'building' | 'ready';
      baselineBpm: number | null;
      madBpm: number | null;
      deviationBpm: number | null;
    };
    trainingLoad: {
      available: boolean;
      source: 'amazfit' | 'strava_fallback' | 'none';
      latestLoad: number | null;
      baselineLoad: number | null;
      deviationDisplay: string;
    };
  };
  checkIn: {
    isSubjectiveUserInput: true;
    hasTodayCheckIn: boolean;
    metricDate: string | null;
    feelingLevel: 1 | 2 | 3 | 4 | 5 | null;
    feelingLabel: string | null;
    sorenessLevel: 0 | 1 | 2 | 3 | null;
    sorenessLabel: string | null;
    hasPain: boolean;
    painArea: string | null;
    feelsSick: boolean;
  };
  safetyOverride: {
    active: boolean;
    maxRecommendedIntensity: SafeTrainingIntensity;
    reasons: RecoverySafetyReason[];
    warningTitle: string | null;
    warningMessage: string | null;
    guidanceDe: string;
  };
  missingDataNotices: string[];
}

export interface ServerRecoveryContextResult {
  context: CoachRecoveryContext;
  evaluation: RecoveryEvaluationResult;
  trend7d: RecoveryTrendSummary;
  todayCheckIn: ServerRecoveryCheckInRow | null;
}

export interface BuildServerCoachRecoveryInput {
  referenceDate: string;
  healthRows: DailyHealthMetricRow[];
  hrvDataset: HrvDataset;
  stravaActivities: StravaActivityRow[];
  checkInRows: ServerRecoveryCheckInRow[];
}

// --- Hilfsfunktionen ---

export function getTodayViennaIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SERVER_RECOVERY_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function isValidIsoDate(raw: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

/**
 * Identisch zu src/services/daily-health-metrics.ts:
 * Trennt echte Amazfit-/Gesundheitszeilen strikt von reinen Strava-only-Zeilen.
 */
export function hasAnyHealthMetricValue(row: Partial<DailyHealthMetricRow>): boolean {
  return (
    row.resting_hr_bpm != null ||
    row.hr_avg_bpm != null ||
    row.hr_min_bpm != null ||
    row.hr_max_bpm != null ||
    (row.hr_sample_count ?? 0) > 0 ||
    row.sleep_total_minutes != null ||
    row.sleep_score != null ||
    row.sleep_deep_minutes != null ||
    row.sleep_rem_minutes != null ||
    row.sleep_light_minutes != null ||
    row.sleep_wake_minutes != null ||
    row.stress_avg != null ||
    row.stress_max != null ||
    row.stress_latest != null ||
    (row.stress_sample_count ?? 0) > 0 ||
    row.spo2_avg_pct != null ||
    row.spo2_min_pct != null ||
    row.spo2_latest_pct != null ||
    (row.spo2_sample_count ?? 0) > 0 ||
    row.steps != null ||
    row.calories_kcal != null ||
    row.vo2_max != null ||
    row.training_load != null ||
    row.full_recovery_time_raw != null ||
    row.hrv_rmssd_ms != null
  );
}

export function isAmazfitHealthRow(
  row: Partial<DailyHealthMetricRow> | null | undefined
): boolean {
  if (!row) return false;
  const sources = Array.isArray(row.data_sources) ? row.data_sources : [];
  if (sources.includes('zepp_os')) return true;
  if (typeof row.snapshot_count === 'number' && row.snapshot_count > 0) return true;
  if (typeof row.last_snapshot_id === 'string' && row.last_snapshot_id.trim().length > 0) {
    return true;
  }
  return hasAnyHealthMetricValue(row);
}

export function filterAmazfitHealthRows<T extends Partial<DailyHealthMetricRow>>(
  rowsDescending: T[]
): T[] {
  return rowsDescending.filter((row) => isAmazfitHealthRow(row));
}

export function mapCheckInRowToEngineInput(
  row: ServerRecoveryCheckInRow
): DailyRecoveryCheckIn {
  return {
    metricDate: row.metric_date,
    feelingLevel: row.feeling_level,
    sorenessLevel: row.soreness_level,
    hasPain: row.has_pain,
    painArea: row.has_pain ? row.pain_area : null,
    feelsSick: row.feels_sick,
    // Freitextnotizen werden fuer die Engine nicht benoetigt
    notes: null,
  };
}

function buildSafetyGuidanceDe(
  evaluation: RecoveryEvaluationResult,
  todayCheckIn: ServerRecoveryCheckInRow | null
): string {
  if (evaluation.safetyOverride.active) {
    if (evaluation.safetyOverride.maxRecommendedIntensity === 'rest') {
      return 'Subjektive Benutzereingabe meldet Schmerzen oder Krankheitsgefühl: Kein intensives oder reguläres Training empfehlen (Intensität REST), keine medizinische Diagnose stellen und den aktiven Marathonplan nicht automatisch überschreiben.';
    }
    return 'Subjektive Benutzereingabe meldet deutlichen Muskelkater oder gedrücktes Befinden: Maximal niedrige Trainingsintensität (LOW) empfehlen, keine medizinische Diagnose stellen.';
  }
  if (evaluation.confidence === 'limited') {
    return 'Eingeschränkte Datenabdeckung (< 50 %): Trainingsintensität vorsorglich auf maximal Moderat begrenzen, keine Intensitätssteigerung allein aufgrund des vorläufigen Scores erzwingen.';
  }
  if (evaluation.confidence === 'insufficient') {
    return 'Datenbasis für Recovery unzureichend: Keinen Recovery Score erfinden und fehlende Kennzahlen transparent benennen.';
  }
  if (!todayCheckIn) {
    return 'Kein subjektiver Tages-Check-in vorhanden; fehlender Check-in darf nicht als Beschwerdefreiheit interpretiert werden. Hoher Recovery Score erzwingt keine Belastung gegen den Plan.';
  }
  return 'Keine akuten Beschwerden im Tages-Check-in gemeldet; normale Einordnung im Rahmen des Trainingsplans (keine medizinische Diagnose).';
}

// --- Reiner Kontext-Builder (seiteneffektfrei & 100 % testbar) ---

export function buildServerCoachRecoveryContext(
  input: BuildServerCoachRecoveryInput
): ServerRecoveryContextResult {
  const referenceDate = input.referenceDate;

  // Strikte Zeitschnitt-Absicherung: niemals zukuenftige Daten nach referenceDate einbeziehen
  const boundedHealthRows = filterAmazfitHealthRows(input.healthRows).filter(
    (r) => r.metric_date <= referenceDate
  );
  const boundedHrvDataset: HrvDataset = {
    dailyEntries: input.hrvDataset.dailyEntries.filter((e) => e.metric_date <= referenceDate),
    measurements: input.hrvDataset.measurements.filter((m) => m.metric_date <= referenceDate),
  };
  const boundedStrava = input.stravaActivities.filter((a) => a.activity_date <= referenceDate);
  const boundedCheckIns = input.checkInRows.filter((c) => c.metric_date <= referenceDate);

  const checkInsByDate: Record<string, DailyRecoveryCheckIn> = {};
  let todayCheckIn: ServerRecoveryCheckInRow | null = null;
  for (const row of boundedCheckIns) {
    checkInsByDate[row.metric_date] = mapCheckInRowToEngineInput(row);
    if (row.metric_date === referenceDate) {
      todayCheckIn = row;
    }
  }

  // 1. Exakte Recovery-Auswertung ueber _shared/recovery-engine.ts
  const evaluation = evaluateDailyRecovery({
    referenceDate,
    healthRows: boundedHealthRows,
    hrvDataset: boundedHrvDataset,
    stravaActivities: boundedStrava,
    checkIn: todayCheckIn ? mapCheckInRowToEngineInput(todayCheckIn) : null,
  });

  // 2. 7-Tage-Recovery-Trend
  const trend7d = calculateRecoveryTrend({
    endDate: referenceDate,
    windowDays: 7,
    healthRows: boundedHealthRows,
    hrvDataset: boundedHrvDataset,
    stravaActivities: boundedStrava,
    checkInsByDate,
  });

  // 3. Faktoren kompakt aus Breakdown & Rohdaten ableiten
  const byKey = new Map(evaluation.breakdown.map((b) => [b.key, b]));
  const hrvF = byKey.get('hrv');
  const sleepF = byKey.get('sleep');
  const rhrF = byKey.get('restingHr');
  const loadF = byKey.get('trainingLoad');

  const resolvedHrv = resolveDailyHrvRecords(boundedHrvDataset);
  const latestHrv = resolvedHrv[0] ?? null;
  const todayHealth = boundedHealthRows.find((r) => r.metric_date === referenceDate) ?? null;

  const loadSource: 'amazfit' | 'strava_fallback' | 'none' = !loadF?.available
    ? 'none'
    : todayHealth && typeof todayHealth.training_load === 'number'
      ? 'amazfit'
      : 'strava_fallback';

  const missingDataNotices: string[] = [...evaluation.notices];
  if (!todayCheckIn) {
    missingDataNotices.push('Für heute liegt noch kein subjektiver Recovery Check-in vor.');
  }
  if (!todayHealth) {
    missingDataNotices.push('Für heute liegen noch keine Amazfit-Gesundheitsdaten vor.');
  }

  const context: CoachRecoveryContext = {
    referenceDate,
    score: evaluation.score,
    status: evaluation.status,
    statusLabel: evaluation.statusLabel,
    zone: evaluation.zone,
    isProvisional: evaluation.isProvisional,
    confidence: evaluation.confidence,
    confidenceLabel: evaluation.confidenceLabel,
    coveragePct: evaluation.coveragePct,
    availableCoreFactors: evaluation.availableCoreFactors,
    recommendedMaxIntensity: evaluation.recommendedIntensity,
    trend7d: {
      direction: trend7d.direction,
      consecutiveDecliningDays: trend7d.consecutiveDecliningDays,
      medianScore: trend7d.medianScore,
      validDays: trend7d.validDays,
    },
    factors: {
      hrv: {
        available: Boolean(hrvF?.available),
        latestDate: latestHrv?.metricDate ?? null,
        latestMs: latestHrv?.representativeMs ?? null,
        baselineStatus: evaluation.baselines.hrv.status,
        baselineMs: evaluation.baselines.hrv.baselineMs,
        daysCollected: evaluation.baselines.hrv.daysCollected,
        daysRequired: evaluation.baselines.hrv.daysRequired,
        deviationPct: evaluation.baselines.hrv.deltaPct,
      },
      sleep: {
        available: Boolean(sleepF?.available),
        latestMinutes: todayHealth?.sleep_total_minutes ?? null,
        latestScore: todayHealth?.sleep_score ?? null,
        baselineMinutes: evaluation.baselines.sleepDuration.baselineValue,
        deviationDisplay: sleepF?.deviationDisplay ?? '—',
      },
      restingHr: {
        available: Boolean(rhrF?.available),
        latestBpm: todayHealth?.resting_hr_bpm ?? null,
        baselineStatus: evaluation.baselines.restingHr.status,
        baselineBpm: evaluation.baselines.restingHr.baselineValue,
        madBpm: evaluation.baselines.restingHr.mad,
        deviationBpm: rhrF?.deviationValue ?? null,
      },
      trainingLoad: {
        available: Boolean(loadF?.available),
        source: loadSource,
        latestLoad: todayHealth?.training_load ?? null,
        baselineLoad: evaluation.baselines.trainingLoad.baselineValue,
        deviationDisplay: loadF?.deviationDisplay ?? '—',
      },
    },
    checkIn: {
      isSubjectiveUserInput: true,
      hasTodayCheckIn: Boolean(todayCheckIn),
      metricDate: todayCheckIn?.metric_date ?? null,
      feelingLevel: todayCheckIn?.feeling_level ?? null,
      feelingLabel: todayCheckIn ? FEELING_LEVEL_LABELS[todayCheckIn.feeling_level] : null,
      sorenessLevel: todayCheckIn?.soreness_level ?? null,
      sorenessLabel: todayCheckIn ? SORENESS_LEVEL_LABELS[todayCheckIn.soreness_level] : null,
      hasPain: Boolean(todayCheckIn?.has_pain),
      painArea: todayCheckIn?.has_pain ? todayCheckIn.pain_area : null,
      feelsSick: Boolean(todayCheckIn?.feels_sick),
    },
    safetyOverride: {
      active: evaluation.safetyOverride.active,
      maxRecommendedIntensity: evaluation.safetyOverride.maxRecommendedIntensity,
      reasons: evaluation.safetyOverride.reasons,
      warningTitle: evaluation.safetyOverride.warningTitle,
      warningMessage: evaluation.safetyOverride.warningMessage,
      guidanceDe: buildSafetyGuidanceDe(evaluation, todayCheckIn),
    },
    missingDataNotices,
  };

  return {
    context,
    evaluation,
    trend7d,
    todayCheckIn,
  };
}

// --- Serverseitiger Supabase-Datenloader ---

/**
 * Laedt alle fuer die Recovery Engine benoetigten Rohdaten streng benutzerisoliert
 * ueber die zuvor aus dem JWT verifizierte `userId` und berechnet den vollstaendigen
 * `CoachRecoveryContext` serverseitig.
 */
export async function loadServerRecoveryContext(
  adminClient: SupabaseClient,
  userId: string,
  todayIso: string = getTodayViennaIso()
): Promise<ServerRecoveryContextResult> {
  const cleanUserId = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanUserId) {
    throw new Error('Verifizierte Benutzer-ID (aus JWT) ist erforderlich.');
  }
  if (!isValidIsoDate(todayIso)) {
    throw new Error('Ungueltiges Referenzdatum (YYYY-MM-DD erwartet).');
  }

  const healthSince = shiftIsoDate(todayIso, -SERVER_HEALTH_LOOKBACK_DAYS);
  const hrvSince = shiftIsoDate(todayIso, -SERVER_HRV_LOOKBACK_DAYS);
  const stravaSince = shiftIsoDate(todayIso, -SERVER_STRAVA_LOOKBACK_DAYS);
  const checkInSince = shiftIsoDate(todayIso, -SERVER_CHECKIN_LOOKBACK_DAYS);

  const [healthRes, hrvDailyRes, hrvMeasRes, checkInRes, stravaRes] = await Promise.all([
    adminClient
      .from('daily_health_metrics')
      .select(
        'id, user_id, metric_date, resting_hr_bpm, hr_avg_bpm, hr_min_bpm, hr_max_bpm, hr_sample_count, sleep_total_minutes, sleep_score, sleep_deep_minutes, sleep_rem_minutes, sleep_light_minutes, sleep_wake_minutes, stress_avg, stress_max, stress_latest, stress_sample_count, spo2_avg_pct, spo2_min_pct, spo2_latest_pct, spo2_sample_count, steps, calories_kcal, vo2_max, training_load, full_recovery_time_raw, hrv_rmssd_ms, data_sources, last_snapshot_id, snapshot_count'
      )
      .eq('user_id', cleanUserId)
      .gte('metric_date', healthSince)
      .lte('metric_date', todayIso)
      .order('metric_date', { ascending: false })
      .limit(60),
    adminClient
      .from('hrv_daily_entries')
      .select('id, user_id, metric_date, rmssd_ms, source, entry_mode, created_at, updated_at')
      .eq('user_id', cleanUserId)
      .gte('metric_date', hrvSince)
      .lte('metric_date', todayIso)
      .order('metric_date', { ascending: false }),
    adminClient
      .from('hrv_measurements')
      .select(
        'id, user_id, metric_date, measured_time, rmssd_ms, source, entry_mode, created_at, updated_at'
      )
      .eq('user_id', cleanUserId)
      .gte('metric_date', hrvSince)
      .lte('metric_date', todayIso)
      .order('metric_date', { ascending: false })
      .order('measured_time', { ascending: true }),
    adminClient
      .from('recovery_checkins')
      .select(
        'id, user_id, metric_date, timezone, feeling_level, soreness_level, has_pain, pain_area, feels_sick, created_at, updated_at'
      )
      .eq('user_id', cleanUserId)
      .gte('metric_date', checkInSince)
      .lte('metric_date', todayIso)
      .order('metric_date', { ascending: false }),
    adminClient
      .from('strava_activities')
      .select(
        'id, user_id, activity_date, activity_category, moving_time_sec, distance_m, has_heartrate, average_heartrate'
      )
      .eq('user_id', cleanUserId)
      .gte('activity_date', stravaSince)
      .lte('activity_date', todayIso)
      .order('start_date', { ascending: false })
      .limit(150),
  ]);

  if (healthRes.error) {
    throw new Error(`Gesundheitsdaten konnten nicht geladen werden (${healthRes.error.code ?? 'db'}).`);
  }
  if (hrvDailyRes.error && !isMissingTableError(hrvDailyRes.error)) {
    throw new Error(`HRV-Tageswerte konnten nicht geladen werden (${hrvDailyRes.error.code ?? 'db'}).`);
  }
  if (hrvMeasRes.error && !isMissingTableError(hrvMeasRes.error)) {
    throw new Error(
      `HRV-Einzelmessungen konnten nicht geladen werden (${hrvMeasRes.error.code ?? 'db'}).`
    );
  }
  if (checkInRes.error && !isMissingTableError(checkInRes.error)) {
    throw new Error(
      `Recovery Check-ins konnten nicht geladen werden (${checkInRes.error.code ?? 'db'}).`
    );
  }
  if (stravaRes.error) {
    throw new Error(
      `Strava-Aktivitaeten konnten nicht geladen werden (${stravaRes.error.code ?? 'db'}).`
    );
  }

  const healthRows: DailyHealthMetricRow[] = ((healthRes.data ?? []) as Record<string, unknown>[]).map(
    (r) => ({
      id: r.id ? String(r.id) : undefined,
      user_id: r.user_id ? String(r.user_id) : undefined,
      metric_date: String(r.metric_date),
      resting_hr_bpm: toNullableNumber(r.resting_hr_bpm),
      hr_avg_bpm: toNullableNumber(r.hr_avg_bpm),
      hr_min_bpm: toNullableNumber(r.hr_min_bpm),
      hr_max_bpm: toNullableNumber(r.hr_max_bpm),
      hr_sample_count: toNullableNumber(r.hr_sample_count) ?? 0,
      sleep_total_minutes: toNullableNumber(r.sleep_total_minutes),
      sleep_score: toNullableNumber(r.sleep_score),
      sleep_deep_minutes: toNullableNumber(r.sleep_deep_minutes),
      sleep_rem_minutes: toNullableNumber(r.sleep_rem_minutes),
      sleep_light_minutes: toNullableNumber(r.sleep_light_minutes),
      sleep_wake_minutes: toNullableNumber(r.sleep_wake_minutes),
      stress_avg: toNullableNumber(r.stress_avg),
      stress_max: toNullableNumber(r.stress_max),
      stress_latest: toNullableNumber(r.stress_latest),
      stress_sample_count: toNullableNumber(r.stress_sample_count) ?? 0,
      spo2_avg_pct: toNullableNumber(r.spo2_avg_pct),
      spo2_min_pct: toNullableNumber(r.spo2_min_pct),
      spo2_latest_pct: toNullableNumber(r.spo2_latest_pct),
      spo2_sample_count: toNullableNumber(r.spo2_sample_count) ?? 0,
      steps: toNullableNumber(r.steps),
      calories_kcal: toNullableNumber(r.calories_kcal),
      vo2_max: toNullableNumber(r.vo2_max),
      training_load: toNullableNumber(r.training_load),
      full_recovery_time_raw:
        typeof r.full_recovery_time_raw === 'string' ? r.full_recovery_time_raw : null,
      hrv_rmssd_ms: toNullableNumber(r.hrv_rmssd_ms),
      data_sources: Array.isArray(r.data_sources) ? (r.data_sources as string[]) : [],
      last_snapshot_id: typeof r.last_snapshot_id === 'string' ? r.last_snapshot_id : null,
      snapshot_count: toNullableNumber(r.snapshot_count) ?? 0,
    })
  );

  const dailyEntries: HrvDailyEntryRow[] = isMissingTableError(hrvDailyRes.error)
    ? []
    : ((hrvDailyRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        user_id: String(r.user_id),
        metric_date: String(r.metric_date),
        rmssd_ms: Number(r.rmssd_ms),
        source: typeof r.source === 'string' ? r.source : 'Zepp/Amazfit',
        entry_mode: 'manual_daily' as const,
        created_at: String(r.created_at ?? ''),
        updated_at: String(r.updated_at ?? ''),
      }));

  const measurements: HrvMeasurementRow[] = isMissingTableError(hrvMeasRes.error)
    ? []
    : ((hrvMeasRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        user_id: String(r.user_id),
        metric_date: String(r.metric_date),
        measured_time: String(r.measured_time),
        rmssd_ms: Number(r.rmssd_ms),
        source: typeof r.source === 'string' ? r.source : 'Zepp/Amazfit',
        entry_mode: 'manual_measurement' as const,
        created_at: String(r.created_at ?? ''),
        updated_at: String(r.updated_at ?? ''),
      }));

  const checkInRows: ServerRecoveryCheckInRow[] = isMissingTableError(checkInRes.error)
    ? []
    : ((checkInRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        user_id: String(r.user_id),
        metric_date: String(r.metric_date),
        timezone: typeof r.timezone === 'string' ? r.timezone : SERVER_RECOVERY_TIMEZONE,
        feeling_level: Number(r.feeling_level) as 1 | 2 | 3 | 4 | 5,
        soreness_level: Number(r.soreness_level) as 0 | 1 | 2 | 3,
        has_pain: Boolean(r.has_pain),
        pain_area: Boolean(r.has_pain) && typeof r.pain_area === 'string' ? r.pain_area : null,
        feels_sick: Boolean(r.feels_sick),
        notes: null, // Bewusst nicht aus DB selektiert / nicht an Coach weitergegeben
        created_at: String(r.created_at ?? ''),
        updated_at: String(r.updated_at ?? ''),
      }));

  const stravaActivities: StravaActivityRow[] = (
    (stravaRes.data ?? []) as Record<string, unknown>[]
  ).map((r) => ({
    id: r.id ? String(r.id) : undefined,
    user_id: r.user_id ? String(r.user_id) : undefined,
    activity_date: String(r.activity_date),
    activity_category: String(r.activity_category ?? 'other'),
    moving_time_sec: Number(r.moving_time_sec ?? 0) || 0,
    distance_m: Number(r.distance_m ?? 0) || 0,
    has_heartrate: Boolean(r.has_heartrate),
    average_heartrate: toNullableNumber(r.average_heartrate),
  }));

  return buildServerCoachRecoveryContext({
    referenceDate: todayIso,
    healthRows,
    hrvDataset: { dailyEntries, measurements },
    stravaActivities,
    checkInRows,
  });
}

function pickLatestIsoTimestamp(candidates: (string | null | undefined)[]): string | null {
  let bestIso: string | null = null;
  let bestMs = -Infinity;
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > bestMs) {
      bestMs = ms;
      bestIso = raw;
    }
  }
  return bestIso;
}

/**
 * Ermittelt leichtgewichtig den juengsten Aenderungszeitpunkt aller Recovery-Eingangsdaten
 * (echter Amazfit-Snapshot, manueller HRV-Eintrag oder Recovery Check-in) bis `referenceDate`.
 * Ermoeglicht Same-Day-Aktualisierung im Run-Gate ohne neue Datenbankmigration.
 */
export async function loadLatestRecoveryInputUpdatedAt(
  adminClient: SupabaseClient,
  userId: string,
  referenceDate: string = getTodayViennaIso()
): Promise<string | null> {
  const cleanUserId = (userId ?? '').trim();
  if (!cleanUserId) return null;
  const todayIso = isValidIsoDate(referenceDate) ? referenceDate : getTodayViennaIso();

  const [healthRes, hrvDailyRes, hrvMeasRes, checkInRes] = await Promise.all([
    adminClient
      .from('daily_health_metrics')
      .select(
        'metric_date, resting_hr_bpm, hr_avg_bpm, sleep_total_minutes, sleep_score, stress_avg, spo2_avg_pct, steps, calories_kcal, vo2_max, training_load, data_sources, snapshot_count, last_snapshot_id, last_recorded_at, updated_at'
      )
      .eq('user_id', cleanUserId)
      .lte('metric_date', todayIso)
      .order('last_recorded_at', { ascending: false })
      .limit(5),
    adminClient
      .from('hrv_daily_entries')
      .select('updated_at')
      .eq('user_id', cleanUserId)
      .lte('metric_date', todayIso)
      .order('updated_at', { ascending: false })
      .limit(1),
    adminClient
      .from('hrv_measurements')
      .select('updated_at')
      .eq('user_id', cleanUserId)
      .lte('metric_date', todayIso)
      .order('updated_at', { ascending: false })
      .limit(1),
    adminClient
      .from('recovery_checkins')
      .select('updated_at')
      .eq('user_id', cleanUserId)
      .lte('metric_date', todayIso)
      .order('updated_at', { ascending: false })
      .limit(1),
  ]);

  const amazfitLatestRow = !healthRes.error
    ? ((healthRes.data ?? []) as Record<string, unknown>[]).find((r) =>
        isAmazfitHealthRow({
          metric_date: String(r.metric_date ?? ''),
          resting_hr_bpm: toNullableNumber(r.resting_hr_bpm),
          hr_avg_bpm: toNullableNumber(r.hr_avg_bpm),
          sleep_total_minutes: toNullableNumber(r.sleep_total_minutes),
          sleep_score: toNullableNumber(r.sleep_score),
          sleep_deep_minutes: null,
          sleep_rem_minutes: null,
          sleep_light_minutes: null,
          sleep_wake_minutes: null,
          stress_avg: toNullableNumber(r.stress_avg),
          stress_latest: null,
          spo2_avg_pct: toNullableNumber(r.spo2_avg_pct),
          spo2_min_pct: null,
          spo2_latest_pct: null,
          steps: toNullableNumber(r.steps),
          calories_kcal: toNullableNumber(r.calories_kcal),
          vo2_max: toNullableNumber(r.vo2_max),
          training_load: toNullableNumber(r.training_load),
          data_sources: Array.isArray(r.data_sources) ? (r.data_sources as string[]) : [],
          snapshot_count: toNullableNumber(r.snapshot_count) ?? 0,
          last_snapshot_id: typeof r.last_snapshot_id === 'string' ? r.last_snapshot_id : null,
        })
      )
    : undefined;

  const hrvDailyUpdated =
    !hrvDailyRes.error && Array.isArray(hrvDailyRes.data) && hrvDailyRes.data[0]
      ? String((hrvDailyRes.data[0] as Record<string, unknown>).updated_at ?? '')
      : null;

  const hrvMeasUpdated =
    !hrvMeasRes.error && Array.isArray(hrvMeasRes.data) && hrvMeasRes.data[0]
      ? String((hrvMeasRes.data[0] as Record<string, unknown>).updated_at ?? '')
      : null;

  const checkInUpdated =
    !checkInRes.error && Array.isArray(checkInRes.data) && checkInRes.data[0]
      ? String((checkInRes.data[0] as Record<string, unknown>).updated_at ?? '')
      : null;

  return pickLatestIsoTimestamp([
    amazfitLatestRow && typeof amazfitLatestRow.last_recorded_at === 'string'
      ? amazfitLatestRow.last_recorded_at
      : null,
    amazfitLatestRow && typeof amazfitLatestRow.updated_at === 'string'
      ? amazfitLatestRow.updated_at
      : null,
    hrvDailyUpdated,
    hrvMeasUpdated,
    checkInUpdated,
  ]);
}
