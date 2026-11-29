import {
  fetchRecentAmazfitSnapshots,
  fetchRecentDailyHealthMetrics,
  findLatestAmazfitHealthRow,
  type DailyHealthMetricRow,
  type DailyHealthMetricSnapshotRow,
} from '@/services/daily-health-metrics';
import { getTodayIsoVienna } from '@/services/strava';
import {
  AMAZFIT_DUE_THRESHOLD_HOURS,
  AMAZFIT_STALE_THRESHOLD_HOURS,
  getAmazfitDataAgeHours,
  isAmazfitDataStale24h,
  type AmazfitSnapshotMarker,
} from '@/services/sync-manager';

export type AmazfitMetricGroupKey =
  | 'sleep'
  | 'heartRate'
  | 'stress'
  | 'spo2'
  | 'steps'
  | 'calories'
  | 'workoutStatus';

export interface AmazfitMetricGroupStatus {
  key: AmazfitMetricGroupKey;
  label: string;
  transferred: boolean;
  valueSummary: string;
  missingNote?: string;
}

export interface AmazfitUnsupportedMetric {
  key: string;
  label: string;
  reason: string;
}

export interface AmazfitDataCoverage {
  metricDate: string | null;
  transferredCount: number;
  totalSupportedCount: number;
  groups: AmazfitMetricGroupStatus[];
  missingGroups: AmazfitMetricGroupStatus[];
  unsupportedMetrics: AmazfitUnsupportedMetric[];
}

export type AmazfitConnectionState = 'fresh' | 'due' | 'stale' | 'no_data';

export interface AmazfitSyncSnapshotState {
  latestRow: DailyHealthMetricRow | null;
  latestSnapshotId: string | null;
  lastUploadedAt: string | null;
  latestMetricDate: string | null;
  todayDateIso: string;
  todaySnapshotCount: number;
  todayUploadTimestamps: string[];
  marker: AmazfitSnapshotMarker | null;
  coverage: AmazfitDataCoverage;
  ageHours: number | null;
  isStale24h: boolean;
  connectionState: AmazfitConnectionState;
}

const UNSUPPORTED_ZEPP_OS_METRICS: AmazfitUnsupportedMetric[] = [
  {
    key: 'hrv_rmssd_ms',
    label: 'HRV (RMSSD)',
    reason: 'Technisch nicht unterstützt (keine offizielle Zepp-OS-API 4.0)',
  },
];

function formatMinutesCompact(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = Math.round(totalMinutes % 60);
  if (h === 0) return `${m} Min.`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function formatIntDe(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Wertet fuer eine echte Amazfit-Tageszeile transparent aus, welche der 7 von
 * Zepp OS API 4.0 unterstuetzten Sensorgruppen uebertragen wurden, welche Messwerte
 * im letzten Upload fehlten und welche Kennzahlen technisch nicht unterstuetzt werden.
 */
export function analyzeAmazfitDataCoverage(
  row: DailyHealthMetricRow | null
): AmazfitDataCoverage {
  if (!row) {
    const emptyGroups: AmazfitMetricGroupStatus[] = [
      { key: 'sleep', label: 'Schlaf', transferred: false, valueSummary: '–', missingNote: 'Noch keine Daten übertragen' },
      { key: 'heartRate', label: 'Herzfrequenz', transferred: false, valueSummary: '–', missingNote: 'Noch keine Daten übertragen' },
      { key: 'stress', label: 'Stress', transferred: false, valueSummary: '–', missingNote: 'Noch keine Daten übertragen' },
      { key: 'spo2', label: 'SpO₂', transferred: false, valueSummary: '–', missingNote: 'Noch keine Daten übertragen' },
      { key: 'steps', label: 'Schritte', transferred: false, valueSummary: '–', missingNote: 'Noch keine Daten übertragen' },
      { key: 'calories', label: 'Kalorien', transferred: false, valueSummary: '–', missingNote: 'Noch keine Daten übertragen' },
      { key: 'workoutStatus', label: 'Trainingsstatus', transferred: false, valueSummary: '–', missingNote: 'Noch keine Daten übertragen' },
    ];
    return {
      metricDate: null,
      transferredCount: 0,
      totalSupportedCount: emptyGroups.length,
      groups: emptyGroups,
      missingGroups: emptyGroups,
      unsupportedMetrics: UNSUPPORTED_ZEPP_OS_METRICS,
    };
  }

  // 1. Schlaf
  const hasSleep =
    (row.sleep_total_minutes !== null && row.sleep_total_minutes > 0) ||
    row.sleep_score !== null ||
    (row.sleep_deep_minutes !== null && row.sleep_deep_minutes > 0);
  const sleepParts: string[] = [];
  if (row.sleep_total_minutes !== null && row.sleep_total_minutes > 0) {
    sleepParts.push(formatMinutesCompact(row.sleep_total_minutes));
  }
  if (row.sleep_score !== null) {
    sleepParts.push(`Score ${row.sleep_score}%`);
  }
  const hasStages =
    row.sleep_deep_minutes !== null ||
    row.sleep_rem_minutes !== null ||
    row.sleep_light_minutes !== null;
  const sleepMissingNote = !hasSleep
    ? 'Noch kein Schlaf für diesen Tag übertragen'
    : !hasStages
      ? 'Schlafphasen nicht vollständig enthalten'
      : undefined;

  // 2. Herzfrequenz & Ruhepuls
  const hasHr =
    row.resting_hr_bpm !== null ||
    row.hr_avg_bpm !== null ||
    row.hr_min_bpm !== null ||
    row.hr_max_bpm !== null ||
    row.hr_sample_count > 0;
  const hrParts: string[] = [];
  if (row.resting_hr_bpm !== null) hrParts.push(`Ruhe ${row.resting_hr_bpm} bpm`);
  if (row.hr_avg_bpm !== null) hrParts.push(`Ø ${row.hr_avg_bpm} bpm`);
  if (row.hr_sample_count > 0) hrParts.push(`${formatIntDe(row.hr_sample_count)} Messp.`);
  const hrMissingNote = !hasHr
    ? 'Keine Herzfrequenzdaten im Upload'
    : row.resting_hr_bpm === null
      ? 'Ruhepuls fehlt noch'
      : undefined;

  // 3. Stress
  const hasStress =
    row.stress_avg !== null || row.stress_latest !== null || row.stress_max !== null;
  const stressVal = row.stress_avg ?? row.stress_latest;
  const stressSummary =
    stressVal !== null
      ? `Ø ${stressVal}${row.stress_sample_count > 0 ? ` (${row.stress_sample_count} Mess.)` : ''}`
      : '–';

  // 4. SpO2
  const hasSpo2 =
    row.spo2_avg_pct !== null || row.spo2_latest_pct !== null || row.spo2_min_pct !== null;
  const spo2Val = row.spo2_avg_pct ?? row.spo2_latest_pct;
  const spo2Summary =
    spo2Val !== null
      ? `${Number(spo2Val).toFixed(1).replace('.', ',')}%${
          row.spo2_sample_count > 0 ? ` (${row.spo2_sample_count} Mess.)` : ''
        }`
      : '–';

  // 5. Schritte
  const hasSteps = row.steps !== null;
  const stepsSummary = row.steps !== null ? `${formatIntDe(row.steps)}` : '–';

  // 6. Kalorien
  const hasCalories = row.calories_kcal !== null;
  const caloriesSummary =
    row.calories_kcal !== null ? `${formatIntDe(row.calories_kcal)} kcal` : '–';

  // 7. Trainingsstatus (VO2max, Training Load, Recovery Time Rohwert)
  const hasWorkoutStatus =
    row.vo2_max !== null ||
    row.training_load !== null ||
    row.full_recovery_time_raw !== null;
  const wsParts: string[] = [];
  if (row.vo2_max !== null) wsParts.push(`VO₂max ${row.vo2_max}`);
  if (row.training_load !== null) wsParts.push(`Load ${row.training_load}`);
  if (row.full_recovery_time_raw !== null && wsParts.length < 2) {
    wsParts.push(`Erholung ${row.full_recovery_time_raw}`);
  }

  const groups: AmazfitMetricGroupStatus[] = [
    {
      key: 'sleep',
      label: 'Schlaf',
      transferred: hasSleep,
      valueSummary: sleepParts.length > 0 ? sleepParts.join(' · ') : '–',
      missingNote: sleepMissingNote,
    },
    {
      key: 'heartRate',
      label: 'Herzfrequenz',
      transferred: hasHr,
      valueSummary: hrParts.length > 0 ? hrParts.join(' · ') : '–',
      missingNote: hrMissingNote,
    },
    {
      key: 'stress',
      label: 'Stress',
      transferred: hasStress,
      valueSummary: stressSummary,
      missingNote: hasStress ? undefined : 'Kein Stresswert im Upload enthalten',
    },
    {
      key: 'spo2',
      label: 'SpO₂',
      transferred: hasSpo2,
      valueSummary: spo2Summary,
      missingNote: hasSpo2 ? undefined : 'Keine SpO₂-Messung im Upload enthalten',
    },
    {
      key: 'steps',
      label: 'Schritte',
      transferred: hasSteps,
      valueSummary: stepsSummary,
      missingNote: hasSteps ? undefined : 'Keine Schrittzahl im Upload enthalten',
    },
    {
      key: 'calories',
      label: 'Kalorien',
      transferred: hasCalories,
      valueSummary: caloriesSummary,
      missingNote: hasCalories ? undefined : 'Keine Kaloriendaten im Upload enthalten',
    },
    {
      key: 'workoutStatus',
      label: 'Trainingsstatus',
      transferred: hasWorkoutStatus,
      valueSummary: wsParts.length > 0 ? wsParts.join(' · ') : '–',
      missingNote: hasWorkoutStatus
        ? undefined
        : 'VO₂max / Training Load von Uhr nicht geliefert',
    },
  ];

  // Wenn HRV irgendwann aus einer echten Quelle vorliegt, nicht als "nicht unterstuetzt" markieren
  const unsupportedMetrics =
    row.hrv_rmssd_ms !== null ? [] : UNSUPPORTED_ZEPP_OS_METRICS;

  const transferredCount = groups.filter((g) => g.transferred).length;
  const missingGroups = groups.filter((g) => !g.transferred);

  return {
    metricDate: row.metric_date,
    transferredCount,
    totalSupportedCount: groups.length,
    groups,
    missingGroups,
    unsupportedMetrics,
  };
}

/**
 * Berechnet den konsistenten Amazfit-Sync-Status aus echten daily_health_metrics
 * und (sofern verfuegbar) einzelnen daily_health_metric_snapshots – komplett unabhaengig von Strava.
 */
export function buildAmazfitSyncSnapshotState(params: {
  dailyRowsDescending: DailyHealthMetricRow[];
  snapshotsDescending: DailyHealthMetricSnapshotRow[];
  todayDateIso?: string;
  nowMs?: number;
}): AmazfitSyncSnapshotState {
  const todayDateIso = params.todayDateIso ?? getTodayIsoVienna();
  const nowMs = params.nowMs ?? Date.now();

  const latestRow = findLatestAmazfitHealthRow(params.dailyRowsDescending);
  const latestSnapshot = params.snapshotsDescending[0] ?? null;

  // Juengsten echten Amazfit-Zeitstempel bestimmen (niemals Strava-only-Zeile verwenden!)
  let lastUploadedAt: string | null = null;
  const snapMs = latestSnapshot?.recorded_at ? Date.parse(latestSnapshot.recorded_at) : NaN;
  const rowMs = latestRow?.last_recorded_at ? Date.parse(latestRow.last_recorded_at) : NaN;
  if (Number.isFinite(snapMs) && Number.isFinite(rowMs)) {
    lastUploadedAt = snapMs >= rowMs ? latestSnapshot!.recorded_at : latestRow!.last_recorded_at;
  } else if (Number.isFinite(snapMs)) {
    lastUploadedAt = latestSnapshot!.recorded_at;
  } else if (Number.isFinite(rowMs)) {
    lastUploadedAt = latestRow!.last_recorded_at;
  }

  const latestSnapshotId =
    latestSnapshot?.snapshot_id ?? latestRow?.last_snapshot_id ?? null;

  const latestMetricDate = latestRow?.metric_date ?? latestSnapshot?.metric_date ?? null;

  // Heutige echte Amazfit-Uploads zaehlen (fuer Morgen + Abend Sync am selben Kalendertag)
  const todaySnapshots = params.snapshotsDescending.filter(
    (s) => s.metric_date === todayDateIso
  );
  const todayRow =
    params.dailyRowsDescending.find(
      (r) => r.metric_date === todayDateIso && r.snapshot_count > 0
    ) ?? null;

  const todaySnapshotCount = Math.max(
    todaySnapshots.length,
    todayRow?.snapshot_count ?? 0
  );
  const todayUploadTimestamps = todaySnapshots
    .map((s) => s.recorded_at)
    .filter((ts): ts is string => Boolean(ts))
    .sort((a, b) => Date.parse(a) - Date.parse(b));

  const latestRowSnapshotCount = latestRow?.snapshot_count ?? (latestSnapshot ? 1 : 0);

  const marker: AmazfitSnapshotMarker | null =
    latestSnapshotId || lastUploadedAt || latestMetricDate
      ? {
          snapshotId: latestSnapshotId,
          recordedAt: lastUploadedAt,
          metricDate: latestMetricDate,
          snapshotCount: latestRowSnapshotCount,
        }
      : null;

  const ageHours = getAmazfitDataAgeHours(lastUploadedAt, nowMs);
  const isStale24h = isAmazfitDataStale24h(lastUploadedAt, nowMs);

  let connectionState: AmazfitConnectionState;
  if (!lastUploadedAt) {
    connectionState = 'no_data';
  } else if (ageHours !== null && ageHours > AMAZFIT_STALE_THRESHOLD_HOURS) {
    connectionState = 'stale';
  } else if (ageHours !== null && ageHours >= AMAZFIT_DUE_THRESHOLD_HOURS) {
    connectionState = 'due';
  } else {
    connectionState = 'fresh';
  }

  return {
    latestRow,
    latestSnapshotId,
    lastUploadedAt,
    latestMetricDate,
    todayDateIso,
    todaySnapshotCount,
    todayUploadTimestamps,
    marker,
    coverage: analyzeAmazfitDataCoverage(latestRow),
    ageHours,
    isStale24h,
    connectionState,
  };
}

/**
 * Uebersetzt technische Supabase-/Netzwerkfehler in verstaendliche deutsche Meldungen.
 */
export function translateAmazfitSyncError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unbekannter Fehler';
  const lower = raw.toLowerCase();

  if (
    lower.includes('network') ||
    lower.includes('failed to fetch') ||
    lower.includes('timeout') ||
    lower.includes('aborted')
  ) {
    return 'Keine Verbindung zu Supabase. Bitte prüfe deine Internetverbindung und versuche es erneut.';
  }
  if (
    lower.includes('jwt') ||
    lower.includes('unauthorized') ||
    lower.includes('401') ||
    lower.includes('not authenticated')
  ) {
    return 'Deine Anmeldung ist abgelaufen. Bitte melde dich kurz ab und erneut an.';
  }
  if (lower.includes('permission denied') || lower.includes('rls')) {
    return 'Zugriff auf Gesundheitsdaten verweigert. Bitte prüfe deine Anmeldung.';
  }

  return raw || 'Amazfit-Daten konnten nicht aus Supabase geladen werden.';
}

/**
 * Ruft den aktuellen Amazfit-Sync-Stand rein lesend aus Supabase ab
 * (daily_health_metrics + daily_health_metric_snapshots).
 * Loest niemals Strava-Syncs oder Schreibzugriffe aus.
 */
export async function fetchAmazfitSyncState(): Promise<AmazfitSyncSnapshotState> {
  const [metricsRes, snapshotsRes] = await Promise.allSettled([
    fetchRecentDailyHealthMetrics(14),
    fetchRecentAmazfitSnapshots(10),
  ]);

  if (metricsRes.status === 'rejected') {
    throw new Error(translateAmazfitSyncError(metricsRes.reason));
  }

  const dailyRowsDescending = metricsRes.value.rows;
  // Falls daily_health_metric_snapshots voruebergehend nicht lesbar ist, sicher auf daily_health_metrics zurueckfallen
  const snapshotsDescending =
    snapshotsRes.status === 'fulfilled' ? snapshotsRes.value : [];

  return buildAmazfitSyncSnapshotState({
    dailyRowsDescending,
    snapshotsDescending,
  });
}
