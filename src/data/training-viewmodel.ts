import {
  formatActivityDuration,
  formatDistanceKm,
  formatDistanceKmShort,
  formatPaceMinPerKm,
  formatTotalDurationSummary,
  getTodayIsoVienna,
  type StravaActivityCategory,
  type StravaActivityRow,
} from '@/services/strava';

export type TrainingActivityFilter = 'all' | StravaActivityCategory;
export type TrainingOverviewPeriod = '7d' | '30d' | 'all';

export type ActivityLookupKey =
  | { kind: 'uuid'; value: string }
  | { kind: 'strava_id'; value: number }
  | { kind: 'invalid'; value: null };

export interface ActivityDetailMetricItem {
  key: string;
  label: string;
  value: string;
  accent?: 'blue' | 'green' | 'coral' | 'violet';
  isMissing?: boolean;
}

export interface TrainingOverviewSummary {
  count: number;
  durationText: string;
  distanceText: string;
  elevationText: string;
  avgRunPaceText: string;
  avgHrText: string;
}

export interface ActivityMonthGroup {
  monthKey: string;
  label: string;
  count: number;
  distanceText: string | null;
  activities: StravaActivityRow[];
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS_ONLY_REGEX = /^\d+$/;

const MONTH_NAMES_DE = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

function toPositiveNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function formatGermanInteger(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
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

/**
 * Erzeugt die typsicheren Routen-Parameter fuer `src/app/activity/[id].tsx`.
 * Gibt `null` zurueck, wenn keine gueltige Aktivitaets-ID vorliegt.
 */
export function buildActivityDetailRoute(
  activity: Pick<StravaActivityRow, 'id' | 'strava_activity_id'> | null | undefined
): { pathname: '/activity/[id]'; params: { id: string } } | null {
  if (!activity) return null;
  const cleanId = typeof activity.id === 'string' ? activity.id.trim() : '';
  if (cleanId.length > 0) {
    return {
      pathname: '/activity/[id]',
      params: { id: cleanId },
    };
  }
  const stravaId = toPositiveNumber(activity.strava_activity_id);
  if (stravaId !== null) {
    return {
      pathname: '/activity/[id]',
      params: { id: String(Math.trunc(stravaId)) },
    };
  }
  return null;
}

/**
 * Klassifiziert den `id`-Routenparameter sicher als UUID (`strava_activities.id`),
 * numerische `strava_activity_id` oder ungueltig (verhindert fehlerhafte DB-Abfragen).
 */
export function parseActivityLookupKey(
  rawId: string | string[] | undefined | null
): ActivityLookupKey {
  const first = Array.isArray(rawId) ? rawId[0] : rawId;
  const clean = typeof first === 'string' ? first.trim() : '';
  if (!clean) {
    return { kind: 'invalid', value: null };
  }
  if (UUID_REGEX.test(clean)) {
    return { kind: 'uuid', value: clean };
  }
  if (DIGITS_ONLY_REGEX.test(clean)) {
    const parsed = Number(clean);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return { kind: 'strava_id', value: parsed };
    }
  }
  return { kind: 'invalid', value: null };
}

/**
 * Sucht eine Aktivitaet im lokalen Cache exakt nach `id` (UUID) oder numerischer `strava_activity_id`.
 * Gibt niemals eine falsche Aktivitaet bei ungueltiger ID zurueck.
 */
export function findCachedActivityByIdentifier(
  activities: StravaActivityRow[],
  rawId: string | string[] | undefined | null
): StravaActivityRow | null {
  const lookup = parseActivityLookupKey(rawId);
  if (lookup.kind === 'invalid') return null;

  if (lookup.kind === 'uuid') {
    const targetLower = lookup.value.toLowerCase();
    return (
      activities.find((a) => typeof a.id === 'string' && a.id.trim().toLowerCase() === targetLower) ??
      null
    );
  }

  return (
    activities.find(
      (a) => Number.isFinite(Number(a.strava_activity_id)) && Number(a.strava_activity_id) === lookup.value
    ) ?? null
  );
}

/**
 * Sortiert Aktivitaeten deterministisch absteigend nach Startzeitpunkt (neueste zuerst).
 */
export function sortActivitiesChronologicallyDesc(
  activities: StravaActivityRow[]
): StravaActivityRow[] {
  return [...activities].sort((a, b) => {
    const aMs = Date.parse(a.start_date);
    const bMs = Date.parse(b.start_date);
    const aValid = Number.isFinite(aMs);
    const bValid = Number.isFinite(bMs);
    if (aValid && bValid && bMs !== aMs) return bMs - aMs;
    if (bValid && !aValid) return 1;
    if (aValid && !bValid) return -1;
    return String(b.activity_date ?? '').localeCompare(String(a.activity_date ?? ''));
  });
}

/**
 * Filtert Aktivitaeten nach Zeitraum (`7d`, `30d`, `all`) auf Basis von `activity_date` (Europe/Vienna).
 */
export function filterActivitiesByPeriod(
  activities: StravaActivityRow[],
  period: TrainingOverviewPeriod,
  todayIso: string = getTodayIsoVienna()
): StravaActivityRow[] {
  if (period === 'all') return activities;
  const lookbackDays = period === '7d' ? 6 : 29;
  const minDateIso = shiftIsoDate(todayIso, -lookbackDays);
  return activities.filter((act) => {
    const dateIso =
      typeof act.activity_date === 'string' && act.activity_date.length >= 10
        ? act.activity_date.slice(0, 10)
        : '';
    return dateIso >= minDateIso && dateIso <= todayIso;
  });
}

/**
 * Berechnet echte, nicht-interpolierte Trainingskennzahlen fuer den gewaehlten Filter & Zeitraum.
 * Fehlende Werte werden konsequent als `'—'` statt `0` ausgegeben.
 */
export function computeTrainingOverviewSummary(
  activities: StravaActivityRow[]
): TrainingOverviewSummary {
  const count = activities.length;
  let totalDurationSec = 0;
  let durationCount = 0;

  let totalDistanceM = 0;
  let distanceCount = 0;

  let totalElevationM = 0;
  let elevationCount = 0;

  let runDistanceM = 0;
  let runMovingSec = 0;

  let hrSum = 0;
  let hrCount = 0;

  for (const act of activities) {
    const moving = toPositiveNumber(act.moving_time_sec);
    if (moving !== null) {
      totalDurationSec += moving;
      durationCount += 1;
    }

    if (act.activity_category !== 'strength') {
      const dist = toPositiveNumber(act.distance_m);
      if (dist !== null) {
        totalDistanceM += dist;
        distanceCount += 1;

        if (act.activity_category === 'running' && moving !== null) {
          runDistanceM += dist;
          runMovingSec += moving;
        }
      }

      const elev = toPositiveNumber(act.total_elevation_gain_m);
      if (elev !== null) {
        totalElevationM += elev;
        elevationCount += 1;
      }
    }

    const avgHr = act.has_heartrate ? toPositiveNumber(act.average_heartrate) : null;
    if (avgHr !== null) {
      hrSum += avgHr;
      hrCount += 1;
    }
  }

  const avgRunPaceSec =
    runDistanceM >= 100 && runMovingSec > 0 ? runMovingSec / (runDistanceM / 1000) : null;

  return {
    count,
    durationText: durationCount > 0 ? formatTotalDurationSummary(totalDurationSec) : '—',
    distanceText: distanceCount > 0 ? formatDistanceKmShort(totalDistanceM) : '—',
    elevationText: elevationCount > 0 ? `${formatGermanInteger(totalElevationM)} hm` : '—',
    avgRunPaceText:
      avgRunPaceSec !== null ? (formatPaceMinPerKm(avgRunPaceSec) ?? '—') : '—',
    avgHrText: hrCount > 0 ? `${Math.round(hrSum / hrCount)} bpm` : '—',
  };
}

/**
 * Gruppiert chronologisch sortierte Aktivitaeten uebersichtlich nach Monat (z. B. „Dezember 2026“).
 */
export function groupActivitiesByMonth(
  activities: StravaActivityRow[]
): ActivityMonthGroup[] {
  const groupsMap = new Map<string, { label: string; items: StravaActivityRow[]; distM: number }>();

  for (const act of activities) {
    const iso =
      typeof act.activity_date === 'string' && act.activity_date.length >= 7
        ? act.activity_date.slice(0, 7)
        : 'unknown';

    let entry = groupsMap.get(iso);
    if (!entry) {
      let label = 'Weitere Aktivitäten';
      if (iso !== 'unknown') {
        const [yStr, mStr] = iso.split('-');
        const monthIdx = Number(mStr) - 1;
        const monthName = MONTH_NAMES_DE[monthIdx];
        if (monthName && yStr) {
          label = `${monthName} ${yStr}`;
        }
      }
      entry = { label, items: [], distM: 0 };
      groupsMap.set(iso, entry);
    }

    entry.items.push(act);
    if (act.activity_category !== 'strength') {
      const dist = toPositiveNumber(act.distance_m);
      if (dist !== null) {
        entry.distM += dist;
      }
    }
  }

  return Array.from(groupsMap.entries()).map(([monthKey, data]) => ({
    monthKey,
    label: data.label,
    count: data.items.length,
    distanceText: data.distM > 0 ? formatDistanceKmShort(data.distM) : null,
    activities: data.items,
  }));
}

/**
 * Erstellt ehrliche Kennzahlen fuer eine Aktivitaetskarte in der Trainingsliste.
 * Zeigt fehlende Werte niemals als 0 und zeigt sportartfremde Werte (z. B. Distanz bei Kraft) nicht an.
 */
export function buildActivityCardMetrics(
  activity: StravaActivityRow
): ActivityDetailMetricItem[] {
  const isRunning = activity.activity_category === 'running';
  const isStrength = activity.activity_category === 'strength';

  const movingSec = toPositiveNumber(activity.moving_time_sec);
  const distanceM = !isStrength ? toPositiveNumber(activity.distance_m) : null;
  const paceText = isRunning ? formatPaceMinPerKm(activity.average_pace_sec_per_km) : null;
  const elevationM = !isStrength ? toPositiveNumber(activity.total_elevation_gain_m) : null;
  const avgHr = activity.has_heartrate ? toPositiveNumber(activity.average_heartrate) : null;

  const items: ActivityDetailMetricItem[] = [
    {
      key: 'duration',
      label: 'DAUER',
      value: movingSec !== null ? formatActivityDuration(movingSec) : '—',
      isMissing: movingSec === null,
    },
  ];

  if (isRunning) {
    items.push({
      key: 'distance',
      label: 'DISTANZ',
      value: distanceM !== null ? formatDistanceKm(distanceM) : '—',
      accent: distanceM !== null ? 'green' : undefined,
      isMissing: distanceM === null,
    });
    items.push({
      key: 'pace',
      label: 'Ø PACE',
      value: paceText ?? '—',
      isMissing: paceText === null,
    });
  } else if (distanceM !== null) {
    items.push({
      key: 'distance',
      label: 'DISTANZ',
      value: formatDistanceKm(distanceM),
      accent: 'blue',
    });
  }

  if (avgHr !== null) {
    items.push({
      key: 'avg_hr',
      label: 'Ø HF',
      value: `${Math.round(avgHr)} bpm`,
      accent: 'coral',
    });
  }

  if (elevationM !== null) {
    items.push({
      key: 'elevation',
      label: 'HÖHENMETER',
      value: `${formatGermanInteger(elevationM)} hm`,
    });
  }

  return items;
}

/**
 * Erstellt die vollstaendigen, ehrlichen Detail-Kennzahlen fuer `src/app/activity/[id].tsx`
 * ausschliesslich aus den real in `strava_activities` gespeicherten Feldern.
 */
export function buildActivityDetailMetrics(
  activity: StravaActivityRow
): {
  primaryMetrics: ActivityDetailMetricItem[];
  secondaryMetrics: ActivityDetailMetricItem[];
} {
  const isRunning = activity.activity_category === 'running';
  const isStrength = activity.activity_category === 'strength';

  const movingSec = toPositiveNumber(activity.moving_time_sec);
  const elapsedSec = toPositiveNumber(activity.elapsed_time_sec);
  const distanceM = !isStrength ? toPositiveNumber(activity.distance_m) : null;
  const paceText = isRunning ? formatPaceMinPerKm(activity.average_pace_sec_per_km) : null;
  const elevationM = !isStrength ? toPositiveNumber(activity.total_elevation_gain_m) : null;
  const avgHr = activity.has_heartrate ? toPositiveNumber(activity.average_heartrate) : null;
  const maxHr = activity.has_heartrate ? toPositiveNumber(activity.max_heartrate) : null;
  const calories = toPositiveNumber(activity.calories_kcal);
  const avgSpeedMps = !isStrength ? toPositiveNumber(activity.average_speed_mps) : null;
  const pauseSec =
    movingSec !== null && elapsedSec !== null && elapsedSec - movingSec >= 5
      ? elapsedSec - movingSec
      : null;

  const primaryMetrics: ActivityDetailMetricItem[] = [];

  if (!isStrength && distanceM !== null) {
    primaryMetrics.push({
      key: 'distance',
      label: 'DISTANZ',
      value: formatDistanceKm(distanceM),
      accent: isRunning ? 'green' : 'blue',
    });
  }

  primaryMetrics.push({
    key: 'moving_time',
    label: 'BEWEGUNGSZEIT',
    value: movingSec !== null ? formatActivityDuration(movingSec) : '—',
    isMissing: movingSec === null,
  });

  if (isRunning) {
    primaryMetrics.push({
      key: 'avg_pace',
      label: 'Ø PACE',
      value: paceText ?? '—',
      isMissing: paceText === null,
    });
  }

  primaryMetrics.push({
    key: 'avg_hr',
    label: 'Ø HERZFREQUENZ',
    value: avgHr !== null ? `${Math.round(avgHr)} bpm` : '—',
    accent: avgHr !== null ? 'coral' : undefined,
    isMissing: avgHr === null,
  });

  if (!isStrength) {
    primaryMetrics.push({
      key: 'elevation',
      label: 'HÖHENMETER',
      value: elevationM !== null ? `${formatGermanInteger(elevationM)} hm` : '—',
      isMissing: elevationM === null,
    });
  }

  primaryMetrics.push({
    key: 'max_hr',
    label: 'MAX HERZFREQUENZ',
    value: maxHr !== null ? `${Math.round(maxHr)} bpm` : '—',
    isMissing: maxHr === null,
  });

  const secondaryMetrics: ActivityDetailMetricItem[] = [
    {
      key: 'elapsed_time',
      label: 'GESAMTZEIT',
      value: elapsedSec !== null ? formatActivityDuration(elapsedSec) : '—',
      isMissing: elapsedSec === null,
    },
    {
      key: 'calories',
      label: 'KALORIEN',
      value: calories !== null ? `${formatGermanInteger(calories)} kcal` : '—',
      isMissing: calories === null,
    },
  ];

  if (pauseSec !== null) {
    secondaryMetrics.push({
      key: 'pause_time',
      label: 'PAUSENZEIT',
      value: formatActivityDuration(pauseSec),
    });
  }

  if (avgSpeedMps !== null) {
    secondaryMetrics.push({
      key: 'avg_speed',
      label: 'Ø GESCHWINDIGKEIT',
      value: `${(avgSpeedMps * 3.6).toFixed(1).replace('.', ',')} km/h`,
    });
  }

  return { primaryMetrics, secondaryMetrics };
}
