import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import type { StravaConnectionRow } from '../_shared/strava.ts';

export interface StravaActivityOwnershipRow {
  id: string;
  user_id: string;
  strava_activity_id: number;
  name: string;
  sport_type: string;
  activity_category: 'running' | 'strength' | 'other';
  has_heartrate: boolean;
  is_manual: boolean;
  trainer: boolean;
  distance_m: number;
}

export interface NormalizedSplitMetric {
  split: number;
  distanceM: number;
  movingTimeSec: number;
  elapsedTimeSec: number;
  paceSecPerKm: number | null;
  elevationDiffM: number | null;
  averageHeartrate: number | null;
  paceZone: number | null;
}

export interface NormalizedHrZoneBucket {
  zone: number;
  minBpm: number;
  maxBpm: number | null;
  timeSec: number;
  pct: number;
}

/**
 * Exakte Abbildung der 19 Spalten von public.strava_activity_details (AP 2.1).
 * Keine erfundenen Spalten.
 */
export interface StravaActivityDetailRow {
  activity_id: string;
  user_id: string;
  strava_activity_id: number;
  map_polyline: string | null;
  map_summary_polyline: string | null;
  start_latlng: [number, number] | null;
  end_latlng: [number, number] | null;
  has_route_polyline: boolean;
  has_gps: boolean;
  splits_metric: NormalizedSplitMetric[] | null;
  has_splits: boolean;
  hr_zones: NormalizedHrZoneBucket[] | null;
  hr_zones_custom: boolean | null;
  hr_zones_sensor_based: boolean | null;
  hr_zones_source: 'strava_zones' | 'unavailable';
  has_hr_zones: boolean;
  fetched_at: string;
  created_at?: string;
  updated_at?: string;
}

export interface ActivityDetailRequestInput {
  activityId?: string | null;
  stravaActivityId?: number | string | null;
  forceRefresh?: boolean;
}

export type ActivityDetailErrorCode =
  | 'invalid_activity_id'
  | 'activity_not_found'
  | 'strava_not_connected'
  | 'token_refresh_failed'
  | 'strava_rate_limited'
  | 'strava_unauthorized'
  | 'strava_unreachable'
  | 'strava_api_error'
  | 'db_error';

export interface ActivityDetailResult {
  ok: boolean;
  httpStatus: number;
  source: 'cache' | 'strava' | 'cache_partial_fallback' | 'none';
  detail: StravaActivityDetailRow | null;
  fetchedEndpoints: string[];
  warnings: string[];
  errorCode?: ActivityDetailErrorCode;
  error?: string;
}

export interface StravaDetailedActivityApiResponse {
  id?: number;
  map?: {
    polyline?: string | null;
    summary_polyline?: string | null;
  } | null;
  start_latlng?: unknown;
  end_latlng?: unknown;
  splits_metric?: unknown;
  has_heartrate?: boolean;
  manual?: boolean;
  trainer?: boolean;
}

export interface StravaZonesApiEntry {
  type?: string;
  sensor_based?: boolean;
  custom_zones?: boolean;
  distribution_buckets?: {
    min?: number;
    max?: number;
    time?: number;
  }[];
}

export interface StravaStreamsApiResponse {
  latlng?: { data?: unknown };
  distance?: { data?: unknown };
  time?: { data?: unknown };
  altitude?: { data?: unknown };
  heartrate?: { data?: unknown };
  velocity_smooth?: { data?: unknown };
  cadence?: { data?: unknown };
}

export interface RunStravaActivityDetailDeps {
  adminClient: SupabaseClient;
  userId: string;
  input: ActivityDetailRequestInput;
  ensureFreshConnection: (
    adminClient: SupabaseClient,
    userId: string
  ) => Promise<StravaConnectionRow>;
  fetchFn?: typeof fetch;
  nowIso?: () => string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS_ONLY_REGEX = /^\d+$/;
const STRAVA_API_BASE = 'https://www.strava.com/api/v3';
const STREAM_KEYS = 'latlng,distance,time,altitude,heartrate,velocity_smooth,cadence';
const STRAVA_FETCH_TIMEOUT_MS = 15_000;
export const PARTIAL_CACHE_RETRY_COOLDOWN_MS = 15 * 60 * 1000; // 15 Min. (Strava Rate-Limit-Fenster)

export function parseActivityIdentifier(input: ActivityDetailRequestInput):
  | { kind: 'uuid'; value: string }
  | { kind: 'strava_id'; value: number }
  | { kind: 'invalid' } {
  const rawUuid = typeof input.activityId === 'string' ? input.activityId.trim() : '';
  if (rawUuid.length > 0) {
    if (UUID_REGEX.test(rawUuid)) {
      return { kind: 'uuid', value: rawUuid };
    }
    if (DIGITS_ONLY_REGEX.test(rawUuid)) {
      const parsed = Number(rawUuid);
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        return { kind: 'strava_id', value: parsed };
      }
    }
    return { kind: 'invalid' };
  }

  if (input.stravaActivityId !== null && input.stravaActivityId !== undefined) {
    const rawStr = String(input.stravaActivityId).trim();
    if (DIGITS_ONLY_REGEX.test(rawStr)) {
      const parsed = Number(rawStr);
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        return { kind: 'strava_id', value: parsed };
      }
    }
    return { kind: 'invalid' };
  }

  return { kind: 'invalid' };
}

/**
 * Validiert ein [lat, lng]-Koordinatenpaar exakt gemaess DB-CHECK-Constraint:
 * eindimensionales Paar aus zwei endlichen Zahlen in WGS84-Grenzen.
 */
export function validateLatLngPair(raw: unknown): [number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const lat = Number(raw[0]);
  const lng = Number(raw[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return [lat, lng];
}

function cleanPolyline(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function encodeSignedNumber(num: number): string {
  let sgnNum = num << 1;
  if (num < 0) {
    sgnNum = ~sgnNum;
  }
  let encoded = '';
  while (sgnNum >= 0x20) {
    encoded += String.fromCharCode((0x20 | (sgnNum & 0x1f)) + 63);
    sgnNum >>= 5;
  }
  encoded += String.fromCharCode(sgnNum + 63);
  return encoded;
}

/**
 * Kodiert echte GPS-Koordinaten ([lat, lng][]) in eine gueltige Google/Strava Encoded Polyline
 * (Praezision 1e5). Gibt null zurueck, wenn weniger als 2 gueltige Koordinaten vorliegen.
 */
export function encodePolyline(points: [number, number][]): string | null {
  const validPoints: [number, number][] = [];
  for (const pt of points) {
    const valid = validateLatLngPair(pt);
    if (valid) validPoints.push(valid);
  }
  if (validPoints.length < 2) return null;

  let prevLat = 0;
  let prevLng = 0;
  let result = '';

  for (const [lat, lng] of validPoints) {
    const latE5 = Math.round(lat * 1e5);
    const lngE5 = Math.round(lng * 1e5);
    result += encodeSignedNumber(latE5 - prevLat);
    result += encodeSignedNumber(lngE5 - prevLng);
    prevLat = latE5;
    prevLng = lngE5;
  }

  return result.length > 0 ? result : null;
}

/**
 * Dekodiert eine Google/Strava Encoded Polyline in [lat, lng][]-Koordinaten
 * (fuer Verifikation & Tests).
 */
export function decodePolyline(encoded: string): [number, number][] {
  if (!encoded || encoded.trim().length === 0) return [];
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte = 0;
    do {
      if (index >= encoded.length) return points;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= encoded.length) return points;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push([lat / 1e5, lng / 1e5]);
  }

  return points;
}

/**
 * Normalisiert Strava `splits_metric` sauber ohne erfundene Werte.
 */
export function normalizeSplitsMetric(raw: unknown): NormalizedSplitMetric[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const normalized: NormalizedSplitMetric[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;

    const distanceM = Number(item.distance);
    const movingTimeSec = Number(item.moving_time);
    const elapsedTimeSec = Number(item.elapsed_time ?? item.moving_time);

    if (!Number.isFinite(distanceM) || distanceM <= 0) continue;
    if (!Number.isFinite(movingTimeSec) || movingTimeSec < 0) continue;

    const splitNum =
      typeof item.split === 'number' && Number.isInteger(item.split) && item.split > 0
        ? item.split
        : i + 1;

    const paceSecPerKm =
      distanceM >= 10 && movingTimeSec > 0
        ? Math.round((movingTimeSec / distanceM) * 1000)
        : null;

    const rawElev = item.elevation_difference;
    const elevationDiffM =
      typeof rawElev === 'number' && Number.isFinite(rawElev)
        ? Math.round(rawElev * 10) / 10
        : null;

    const rawHr = item.average_heartrate;
    const averageHeartrate =
      typeof rawHr === 'number' && Number.isFinite(rawHr) && rawHr >= 20 && rawHr <= 250
        ? Math.round(rawHr * 10) / 10
        : null;

    const rawZone = item.pace_zone;
    const paceZone =
      typeof rawZone === 'number' && Number.isInteger(rawZone) && rawZone >= 0
        ? rawZone
        : null;

    normalized.push({
      split: splitNum,
      distanceM: Math.round(distanceM * 10) / 10,
      movingTimeSec: Math.round(movingTimeSec),
      elapsedTimeSec: Number.isFinite(elapsedTimeSec)
        ? Math.max(Math.round(movingTimeSec), Math.round(elapsedTimeSec))
        : Math.round(movingTimeSec),
      paceSecPerKm,
      elevationDiffM,
      averageHeartrate,
      paceZone,
    });
  }

  return normalized.length > 0 ? normalized : null;
}

/**
 * Normalisiert Strava `GET /activities/{id}/zones` dynamisch (beliebige Zonenanzahl).
 * Erfindet niemals Zonen, wenn keine gueltigen HF-Zonen geliefert werden.
 */
export function normalizeHrZones(raw: unknown): {
  hrZones: NormalizedHrZoneBucket[] | null;
  customZones: boolean | null;
  sensorBased: boolean | null;
  source: 'strava_zones' | 'unavailable';
  hasHrZones: boolean;
} {
  if (!Array.isArray(raw)) {
    return {
      hrZones: null,
      customZones: null,
      sensorBased: null,
      source: 'unavailable',
      hasHrZones: false,
    };
  }

  const hrEntry = (raw as StravaZonesApiEntry[]).find(
    (entry) => entry && typeof entry === 'object' && entry.type === 'heartrate'
  );

  if (!hrEntry || !Array.isArray(hrEntry.distribution_buckets) || hrEntry.distribution_buckets.length === 0) {
    return {
      hrZones: null,
      customZones: null,
      sensorBased: null,
      source: 'unavailable',
      hasHrZones: false,
    };
  }

  const cleanedBuckets: { minBpm: number; maxBpm: number | null; timeSec: number }[] = [];
  let totalTimeSec = 0;

  for (const bucket of hrEntry.distribution_buckets) {
    if (!bucket || typeof bucket !== 'object') continue;
    const min = Number(bucket.min);
    const maxRaw = Number(bucket.max);
    const timeSec = Number(bucket.time);

    if (!Number.isFinite(min) || min < 0) continue;
    if (!Number.isFinite(timeSec) || timeSec < 0) continue;

    // Strava kodiert die offene obere Grenze der hoechsten Zone oft als -1
    const maxBpm = Number.isFinite(maxRaw) && maxRaw > 0 ? Math.round(maxRaw) : null;
    const roundedTime = Math.round(timeSec);
    totalTimeSec += roundedTime;
    cleanedBuckets.push({
      minBpm: Math.round(min),
      maxBpm,
      timeSec: roundedTime,
    });
  }

  if (cleanedBuckets.length === 0 || totalTimeSec <= 0) {
    return {
      hrZones: null,
      customZones: null,
      sensorBased: null,
      source: 'unavailable',
      hasHrZones: false,
    };
  }

  const hrZones: NormalizedHrZoneBucket[] = cleanedBuckets.map((b, idx) => ({
    zone: idx + 1,
    minBpm: b.minBpm,
    maxBpm: b.maxBpm,
    timeSec: b.timeSec,
    pct: Math.round((b.timeSec / totalTimeSec) * 1000) / 10,
  }));

  return {
    hrZones,
    customZones: typeof hrEntry.custom_zones === 'boolean' ? hrEntry.custom_zones : null,
    sensorBased: typeof hrEntry.sensor_based === 'boolean' ? hrEntry.sensor_based : null,
    source: 'strava_zones',
    hasHrZones: true,
  };
}

/**
 * Prueft, ob eine Aktivitaet ueberhaupt GPS-Daten erwarten laesst
 * (verhindert unnoetige Strava-API-Anfragen fuer Indoor-, Laufband-, Kraft- und manuelle Einheiten).
 */
export function isGpsEligibleActivity(activity: StravaActivityOwnershipRow): boolean {
  if (activity.is_manual || activity.trainer) return false;
  if (activity.activity_category === 'strength') return false;
  const sportKey = String(activity.sport_type ?? '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
  if (sportKey === 'treadmill' || sportKey === 'virtualrun' || sportKey === 'virtualride') {
    return false;
  }
  return true;
}

export function isSplitsEligibleActivity(activity: StravaActivityOwnershipRow): boolean {
  if (activity.is_manual) return false;
  if (activity.activity_category === 'strength') return false;
  return Number(activity.distance_m) > 0;
}

export interface FetchPlan {
  needsDetailEndpoint: boolean;
  needsZonesEndpoint: boolean;
  needsStreamsFallbackCheck: boolean;
  isCompleteCacheHit: boolean;
}

/**
 * Bestimmt minimal-invasiv, welche Strava-Endpunkte fuer eine Aktivitaet noch fehlen.
 */
export function planStravaDetailFetches(
  activity: StravaActivityOwnershipRow,
  existingCache: StravaActivityDetailRow | null,
  forceRefresh = false,
  nowMs: number = Date.now()
): FetchPlan {
  const gpsEligible = isGpsEligibleActivity(activity);
  const splitsEligible = isSplitsEligibleActivity(activity);
  const hrEligible = Boolean(activity.has_heartrate);

  if (!existingCache || forceRefresh) {
    return {
      needsDetailEndpoint: gpsEligible || splitsEligible,
      needsZonesEndpoint: hrEligible,
      needsStreamsFallbackCheck: gpsEligible,
      isCompleteCacheHit: false,
    };
  }

  const missingGps = gpsEligible && !existingCache.has_route_polyline;
  const missingSplits = splitsEligible && !existingCache.has_splits;
  const missingZones = hrEligible && !existingCache.has_hr_zones;

  const hasAnyMissing = missingGps || missingSplits || missingZones;

  // Cooldown-Schutz: Wenn gerade erst (< 15 Min.) abgerufen wurde und Strava fuer diese
  // Aktivitaet legitim keine Splits/Zonen/GPS hatte, nicht bei jedem Oeffnen erneut abfragen!
  const fetchedMs = Date.parse(existingCache.fetched_at);
  const withinCooldown =
    Number.isFinite(fetchedMs) && nowMs - fetchedMs < PARTIAL_CACHE_RETRY_COOLDOWN_MS;

  if (!hasAnyMissing || withinCooldown) {
    return {
      needsDetailEndpoint: false,
      needsZonesEndpoint: false,
      needsStreamsFallbackCheck: false,
      isCompleteCacheHit: true,
    };
  }

  const needsDetailEndpoint = missingGps || missingSplits;
  const needsZonesEndpoint = missingZones;
  const needsStreamsFallbackCheck = missingGps;

  return {
    needsDetailEndpoint,
    needsZonesEndpoint,
    needsStreamsFallbackCheck,
    isCompleteCacheHit: false,
  };
}

/**
 * Erzeugt ein garantiert CHECK-Constraint-konformes Upsert-Payload fuer public.strava_activity_details.
 */
export function buildValidatedDetailUpsertPayload(params: {
  activity: StravaActivityOwnershipRow;
  existingCache: StravaActivityDetailRow | null;
  mapPolyline?: string | null;
  mapSummaryPolyline?: string | null;
  startLatLng?: [number, number] | null;
  endLatLng?: [number, number] | null;
  splitsMetric?: NormalizedSplitMetric[] | null;
  hrZones?: NormalizedHrZoneBucket[] | null;
  hrZonesCustom?: boolean | null;
  hrZonesSensorBased?: boolean | null;
  hrZonesSource?: 'strava_zones' | 'unavailable';
  fetchedAtIso: string;
}): StravaActivityDetailRow {
  const { activity, existingCache } = params;

  // Schutz gegen Datenverlust: Unvollstaendige neue API-Antworten ueberschreiben niemals
  // bereits erfolgreich gecachte gueltige Werte mit NULL.
  const mapPolyline =
    cleanPolyline(params.mapPolyline) ?? cleanPolyline(existingCache?.map_polyline);
  const mapSummaryPolyline =
    cleanPolyline(params.mapSummaryPolyline) ?? cleanPolyline(existingCache?.map_summary_polyline);
  const startLatLng =
    validateLatLngPair(params.startLatLng) ?? validateLatLngPair(existingCache?.start_latlng);
  const endLatLng =
    validateLatLngPair(params.endLatLng) ?? validateLatLngPair(existingCache?.end_latlng);

  const hasRoutePolyline = Boolean(mapPolyline || mapSummaryPolyline);
  const hasGps = Boolean(hasRoutePolyline || startLatLng || endLatLng);

  const nextSplits =
    params.splitsMetric && params.splitsMetric.length > 0 ? params.splitsMetric : null;
  const cachedSplits =
    existingCache?.splits_metric && existingCache.splits_metric.length > 0
      ? existingCache.splits_metric
      : null;
  const splitsMetric = nextSplits ?? cachedSplits;
  const hasSplits = Boolean(splitsMetric && splitsMetric.length > 0);

  const nextZones =
    params.hrZones && params.hrZones.length > 0 ? params.hrZones : null;
  const cachedZones =
    existingCache?.hr_zones && existingCache.hr_zones.length > 0
      ? existingCache.hr_zones
      : null;
  const hrZones = nextZones ?? cachedZones;
  const hasHrZones = Boolean(hrZones && hrZones.length > 0);
  const hrZonesSource: 'strava_zones' | 'unavailable' = hasHrZones
    ? 'strava_zones'
    : 'unavailable';
  const hrZonesCustom = hasHrZones
    ? (params.hrZonesCustom ?? existingCache?.hr_zones_custom ?? null)
    : null;
  const hrZonesSensorBased = hasHrZones
    ? (params.hrZonesSensorBased ?? existingCache?.hr_zones_sensor_based ?? null)
    : null;

  return {
    activity_id: activity.id,
    user_id: activity.user_id,
    strava_activity_id: activity.strava_activity_id,
    map_polyline: mapPolyline,
    map_summary_polyline: mapSummaryPolyline,
    start_latlng: startLatLng,
    end_latlng: endLatLng,
    has_route_polyline: hasRoutePolyline,
    has_gps: hasGps,
    splits_metric: splitsMetric,
    has_splits: hasSplits,
    hr_zones: hrZones,
    hr_zones_custom: hrZonesCustom,
    hr_zones_sensor_based: hrZonesSensorBased,
    hr_zones_source: hrZonesSource,
    has_hr_zones: hasHrZones,
    fetched_at: params.fetchedAtIso,
  };
}

async function fetchStravaJson(
  fetchFn: typeof fetch,
  url: string,
  accessToken: string
): Promise<{ status: number; ok: boolean; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STRAVA_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      signal: controller.signal,
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, ok: res.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Kern-Orchestrierung fuer supabase/functions/strava-activity-detail.
 * Vollstaendig testbar ueber injizierbare Dependencies (ohne echte DB/Netzwerkzugriffe im Test).
 */
export async function runStravaActivityDetail(
  deps: RunStravaActivityDetailDeps
): Promise<ActivityDetailResult> {
  const { adminClient, userId, input, ensureFreshConnection } = deps;
  const fetchFn = deps.fetchFn ?? fetch;
  const nowIso = deps.nowIso ?? (() => new Date().toISOString());

  // 1. Aktivitaets-ID validieren
  const identifier = parseActivityIdentifier(input);
  if (identifier.kind === 'invalid') {
    return {
      ok: false,
      httpStatus: 400,
      source: 'none',
      detail: null,
      fetchedEndpoints: [],
      warnings: [],
      errorCode: 'invalid_activity_id',
      error: 'Ungültige Aktivitäts-ID. Erwartet wird eine gültige UUID oder Strava-Aktivitäts-ID.',
    };
  }

  // 2. Aktivitaet in public.strava_activities strikt fuer den angemeldeten Benutzer laden
  const baseActivityQuery = adminClient
    .from('strava_activities')
    .select(
      'id, user_id, strava_activity_id, name, sport_type, activity_category, has_heartrate, is_manual, trainer, distance_m'
    )
    .eq('user_id', userId);

  const activityRes =
    identifier.kind === 'uuid'
      ? await baseActivityQuery.eq('id', identifier.value).maybeSingle()
      : await baseActivityQuery.eq('strava_activity_id', identifier.value).maybeSingle();

  if (activityRes.error) {
    return {
      ok: false,
      httpStatus: 500,
      source: 'none',
      detail: null,
      fetchedEndpoints: [],
      warnings: [],
      errorCode: 'db_error',
      error: 'Aktivität konnte nicht aus der Datenbank gelesen werden.',
    };
  }

  const activity = activityRes.data as StravaActivityOwnershipRow | null;
  if (!activity || activity.user_id !== userId) {
    return {
      ok: false,
      httpStatus: 404,
      source: 'none',
      detail: null,
      fetchedEndpoints: [],
      warnings: [],
      errorCode: 'activity_not_found',
      error: 'Aktivität wurde nicht gefunden oder gehört nicht zu diesem Konto.',
    };
  }

  // 3. Vorhandenen Cache in public.strava_activity_details pruefen
  const cacheRes = await adminClient
    .from('strava_activity_details')
    .select(
      'activity_id, user_id, strava_activity_id, map_polyline, map_summary_polyline, start_latlng, end_latlng, has_route_polyline, has_gps, splits_metric, has_splits, hr_zones, hr_zones_custom, hr_zones_sensor_based, hr_zones_source, has_hr_zones, fetched_at, created_at, updated_at'
    )
    .eq('activity_id', activity.id)
    .eq('user_id', userId)
    .maybeSingle();

  if (cacheRes.error) {
    return {
      ok: false,
      httpStatus: 500,
      source: 'none',
      detail: null,
      fetchedEndpoints: [],
      warnings: [],
      errorCode: 'db_error',
      error: 'Detail-Cache konnte nicht gelesen werden.',
    };
  }

  const existingCache = cacheRes.data as StravaActivityDetailRow | null;
  const currentIsoNow = nowIso();
  const currentMs = Date.parse(currentIsoNow);
  const plan = planStravaDetailFetches(
    activity,
    existingCache,
    Boolean(input.forceRefresh),
    Number.isFinite(currentMs) ? currentMs : Date.now()
  );

  // Vollstaendiger Cache-Hit -> 0 Strava-API-Aufrufe!
  if (plan.isCompleteCacheHit && existingCache) {
    return {
      ok: true,
      httpStatus: 200,
      source: 'cache',
      detail: existingCache,
      fetchedEndpoints: [],
      warnings: [],
    };
  }

  // Falls fuer diese Aktivitaet (z. B. manuelle Krafteinheit ohne HF) ueberhaupt kein Strava-Endpunkt
  // sinnvoll ist, direkt sauberen Leer-Cache ohne API-Aufruf persistieren und zurueckgeben
  if (!plan.needsDetailEndpoint && !plan.needsZonesEndpoint) {
    const emptyPayload = buildValidatedDetailUpsertPayload({
      activity,
      existingCache,
      fetchedAtIso: nowIso(),
    });
    const upsertRes = await adminClient
      .from('strava_activity_details')
      .upsert(emptyPayload, { onConflict: 'activity_id' })
      .select()
      .single();

    if (upsertRes.error) {
      return {
        ok: false,
        httpStatus: 500,
        source: 'none',
        detail: existingCache,
        fetchedEndpoints: [],
        warnings: [],
        errorCode: 'db_error',
        error: 'Detail-Cache konnte nicht gespeichert werden.',
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      source: 'cache',
      detail: upsertRes.data as StravaActivityDetailRow,
      fetchedEndpoints: [],
      warnings: [],
    };
  }

  // 4. Gueltigen Strava Access Token sicherstellen (nutzt bestehende Token-Refresh-Logik!)
  let connection: StravaConnectionRow;
  try {
    connection = await ensureFreshConnection(adminClient, userId);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Strava Token-Aktualisierung fehlgeschlagen.';
    const isNotConnected = message.toLowerCase().includes('kein verbundenes strava-konto');
    if (existingCache) {
      return {
        ok: true,
        httpStatus: 200,
        source: 'cache_partial_fallback',
        detail: existingCache,
        fetchedEndpoints: [],
        warnings: [message],
        errorCode: isNotConnected ? 'strava_not_connected' : 'token_refresh_failed',
      };
    }
    return {
      ok: false,
      httpStatus: isNotConnected ? 404 : 401,
      source: 'none',
      detail: null,
      fetchedEndpoints: [],
      warnings: [],
      errorCode: isNotConnected ? 'strava_not_connected' : 'token_refresh_failed',
      error: message,
    };
  }

  // 5. Gezielter On-Demand-Abruf fehlender Strava-Daten
  const fetchedEndpoints: string[] = [];
  const warnings: string[] = [];

  let nextMapPolyline: string | null | undefined = undefined;
  let nextMapSummaryPolyline: string | null | undefined = undefined;
  let nextStartLatLng: [number, number] | null | undefined = undefined;
  let nextEndLatLng: [number, number] | null | undefined = undefined;
  let nextSplitsMetric: NormalizedSplitMetric[] | null | undefined = undefined;
  let nextHrZones: NormalizedHrZoneBucket[] | null | undefined = undefined;
  let nextHrZonesCustom: boolean | null | undefined = undefined;
  let nextHrZonesSensorBased: boolean | null | undefined = undefined;
  let nextHrZonesSource: 'strava_zones' | 'unavailable' | undefined = undefined;

  let anyEndpointSucceeded = false;
  let fatalError: { status: number; code: ActivityDetailErrorCode; message: string } | null = null;

  // A) GET /activities/{id} (Polyline, Start/Ziel, splits_metric)
  if (plan.needsDetailEndpoint) {
    try {
      const url = `${STRAVA_API_BASE}/activities/${activity.strava_activity_id}?include_all_efforts=false`;
      fetchedEndpoints.push('GET /activities/{id}');
      const res = await fetchStravaJson(fetchFn, url, connection.access_token);

      if (res.status === 429) {
        fatalError = {
          status: 429,
          code: 'strava_rate_limited',
          message: 'Strava-Anfragelimit erreicht. Bitte versuche es in ca. 15 Minuten erneut.',
        };
      } else if (res.status === 401) {
        fatalError = {
          status: 401,
          code: 'strava_unauthorized',
          message: 'Strava-Zugriff abgelaufen oder widerrufen. Bitte verbinde Strava neu.',
        };
      } else if (!res.ok) {
        fatalError = {
          status: 502,
          code: 'strava_api_error',
          message: `Strava-Aktivitätsdetails konnten nicht geladen werden (HTTP ${res.status}).`,
        };
      } else {
        anyEndpointSucceeded = true;
        const body = (res.data ?? {}) as StravaDetailedActivityApiResponse;
        nextMapPolyline = cleanPolyline(body.map?.polyline);
        nextMapSummaryPolyline = cleanPolyline(body.map?.summary_polyline);
        nextStartLatLng = validateLatLngPair(body.start_latlng);
        nextEndLatLng = validateLatLngPair(body.end_latlng);
        nextSplitsMetric = normalizeSplitsMetric(body.splits_metric);
      }
    } catch {
      fatalError = {
        status: 503,
        code: 'strava_unreachable',
        message: 'Strava API ist derzeit nicht erreichbar.',
      };
    }
  }

  // B) GET /activities/{id}/streams (nur wenn GPS-geeignet UND noch keine Polyline vorhanden!)
  const hasPolylineAfterDetail = Boolean(
    nextMapPolyline ??
      nextMapSummaryPolyline ??
      existingCache?.map_polyline ??
      existingCache?.map_summary_polyline
  );

  if (!fatalError && plan.needsStreamsFallbackCheck && !hasPolylineAfterDetail) {
    try {
      const url = `${STRAVA_API_BASE}/activities/${activity.strava_activity_id}/streams?keys=${encodeURIComponent(
        STREAM_KEYS
      )}&key_by_type=true`;
      fetchedEndpoints.push('GET /activities/{id}/streams');
      const res = await fetchStravaJson(fetchFn, url, connection.access_token);

      if (res.status === 429) {
        warnings.push('Strava-Anfragelimit beim Stream-Abruf erreicht.');
        if (!anyEndpointSucceeded) {
          fatalError = {
            status: 429,
            code: 'strava_rate_limited',
            message: 'Strava-Anfragelimit erreicht. Bitte versuche es in ca. 15 Minuten erneut.',
          };
        }
      } else if (res.status === 404) {
        // Normales Strava-Verhalten fuer Aktivitaeten ohne GPS-Streams
        warnings.push('Keine GPS-Streams für diese Aktivität auf Strava vorhanden.');
      } else if (res.ok && res.data && typeof res.data === 'object') {
        anyEndpointSucceeded = true;
        let rawLatLng: unknown = null;
        if (Array.isArray(res.data)) {
          const latlngEntry = (res.data as { type?: string; data?: unknown }[]).find(
            (item) => item && item.type === 'latlng'
          );
          rawLatLng = latlngEntry?.data ?? null;
        } else {
          const streams = res.data as StravaStreamsApiResponse;
          rawLatLng = streams.latlng?.data ?? null;
        }
        if (Array.isArray(rawLatLng)) {
          const validCoords: [number, number][] = [];
          for (const item of rawLatLng) {
            const pair = validateLatLngPair(item);
            if (pair) validCoords.push(pair);
          }
          if (validCoords.length >= 2) {
            const encoded = encodePolyline(validCoords);
            if (encoded) {
              nextMapPolyline = encoded;
              if (!nextStartLatLng && !existingCache?.start_latlng) {
                nextStartLatLng = validCoords[0];
              }
              if (!nextEndLatLng && !existingCache?.end_latlng) {
                nextEndLatLng = validCoords[validCoords.length - 1];
              }
            }
          }
        }
      }
    } catch {
      warnings.push('GPS-Streams konnten temporär nicht von Strava abgerufen werden.');
    }
  }

  // C) GET /activities/{id}/zones (nur wenn has_heartrate = true und kein fataler Abbruch)
  if (!fatalError && plan.needsZonesEndpoint) {
    try {
      const url = `${STRAVA_API_BASE}/activities/${activity.strava_activity_id}/zones`;
      fetchedEndpoints.push('GET /activities/{id}/zones');
      const res = await fetchStravaJson(fetchFn, url, connection.access_token);

      if (res.status === 429) {
        if (!anyEndpointSucceeded) {
          fatalError = {
            status: 429,
            code: 'strava_rate_limited',
            message: 'Strava-Anfragelimit erreicht. Bitte versuche es in ca. 15 Minuten erneut.',
          };
        } else {
          warnings.push('Herzfrequenzzonen wegen Strava-Anfragelimit noch nicht geladen.');
        }
      } else if (res.status === 401) {
        if (!anyEndpointSucceeded) {
          fatalError = {
            status: 401,
            code: 'strava_unauthorized',
            message: 'Strava-Zugriff abgelaufen oder widerrufen. Bitte verbinde Strava neu.',
          };
        } else {
          warnings.push('Herzfrequenzzonen konnten mangels Autorisierung nicht geladen werden.');
        }
      } else if (res.status === 402 || res.status === 403 || res.status === 404) {
        // Graceful Degradation: fehlende Zonen oder fehlende Premium-Freigabe beschaedigen Restdaten nicht
        anyEndpointSucceeded = true;
        nextHrZones = null;
        nextHrZonesCustom = null;
        nextHrZonesSensorBased = null;
        nextHrZonesSource = 'unavailable';
        warnings.push('Für diese Aktivität sind auf Strava keine Herzfrequenzzonen verfügbar.');
      } else if (!res.ok) {
        if (!anyEndpointSucceeded) {
          fatalError = {
            status: 502,
            code: 'strava_api_error',
            message: `Herzfrequenzzonen konnten nicht geladen werden (HTTP ${res.status}).`,
          };
        } else {
          warnings.push(`Herzfrequenzzonen temporär nicht verfügbar (HTTP ${res.status}).`);
        }
      } else {
        anyEndpointSucceeded = true;
        const parsedZones = normalizeHrZones(res.data);
        nextHrZones = parsedZones.hrZones;
        nextHrZonesCustom = parsedZones.customZones;
        nextHrZonesSensorBased = parsedZones.sensorBased;
        nextHrZonesSource = parsedZones.source;
      }
    } catch {
      if (!anyEndpointSucceeded) {
        fatalError = {
          status: 503,
          code: 'strava_unreachable',
          message: 'Strava API ist derzeit nicht erreichbar.',
        };
      } else {
        warnings.push('Herzfrequenzzonen konnten temporär nicht von Strava abgerufen werden.');
      }
    }
  }

  // Bei komplett fehlgeschlagenem Abruf: vorhandenen Cache NIEMALS ueberschreiben!
  if (fatalError && !anyEndpointSucceeded) {
    if (existingCache) {
      return {
        ok: true,
        httpStatus: 200,
        source: 'cache_partial_fallback',
        detail: existingCache,
        fetchedEndpoints,
        warnings: [...warnings, fatalError.message],
        errorCode: fatalError.code,
      };
    }
    return {
      ok: false,
      httpStatus: fatalError.status,
      source: 'none',
      detail: null,
      fetchedEndpoints,
      warnings,
      errorCode: fatalError.code,
      error: fatalError.message,
    };
  }

  // 6. Validiertes, CHECK-Constraint-konformes Upsert in public.strava_activity_details
  const payload = buildValidatedDetailUpsertPayload({
    activity,
    existingCache,
    mapPolyline: nextMapPolyline,
    mapSummaryPolyline: nextMapSummaryPolyline,
    startLatLng: nextStartLatLng,
    endLatLng: nextEndLatLng,
    splitsMetric: nextSplitsMetric,
    hrZones: nextHrZones,
    hrZonesCustom: nextHrZonesCustom,
    hrZonesSensorBased: nextHrZonesSensorBased,
    hrZonesSource: nextHrZonesSource,
    fetchedAtIso: nowIso(),
  });

  const upsertRes = await adminClient
    .from('strava_activity_details')
    .upsert(payload, { onConflict: 'activity_id' })
    .select()
    .single();

  if (upsertRes.error) {
    // Vorhandenen Cache bei Speicherfehler als Fallback erhalten
    if (existingCache) {
      return {
        ok: true,
        httpStatus: 200,
        source: 'cache_partial_fallback',
        detail: existingCache,
        fetchedEndpoints,
        warnings: [...warnings, 'Neue Detaildaten konnten nicht im Cache gespeichert werden.'],
        errorCode: 'db_error',
      };
    }
    return {
      ok: false,
      httpStatus: 500,
      source: 'none',
      detail: null,
      fetchedEndpoints,
      warnings,
      errorCode: 'db_error',
      error: 'Aktivitätsdetails konnten nicht im Cache gespeichert werden.',
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    source: 'strava',
    detail: upsertRes.data as StravaActivityDetailRow,
    fetchedEndpoints,
    warnings,
  };
}
