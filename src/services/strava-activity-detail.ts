import { supabase } from '@/lib/supabase';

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

export interface LoadActivityDetailResult {
  source: 'cache' | 'strava' | 'cache_partial_fallback';
  detail: StravaActivityDetailRow | null;
  warnings: string[];
  errorCode?: string;
}

const DETAIL_SELECT_COLUMNS =
  'activity_id, user_id, strava_activity_id, map_polyline, map_summary_polyline, start_latlng, end_latlng, has_route_polyline, has_gps, splits_metric, has_splits, hr_zones, hr_zones_custom, hr_zones_sensor_based, hr_zones_source, has_hr_zones, fetched_at, created_at, updated_at';

// Verhindert doppelte parallele Edge-Function-Aufrufe fuer dieselbe Aktivitaet
const inFlightDetailRequests = new Map<string, Promise<LoadActivityDetailResult>>();

async function extractInvokeError(
  error: unknown,
  fallback: string
): Promise<{ message: string; errorCode?: string }> {
  if (error && typeof error === 'object' && 'context' in error) {
    const context = (
      error as {
        context?: { json?: () => Promise<{ error?: string; errorCode?: string }> };
      }
    ).context;
    if (context && typeof context.json === 'function') {
      try {
        const parsed = await context.json();
        if (parsed && typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
          return {
            message: parsed.error,
            errorCode: typeof parsed.errorCode === 'string' ? parsed.errorCode : undefined,
          };
        }
      } catch {
        // Ignorieren, falls Antwort kein JSON war
      }
    }
  }
  if (error instanceof Error && error.message) {
    return { message: error.message };
  }
  return { message: fallback };
}

/**
 * Liest eventuell bereits gecachte Detaildaten direkt per RLS (nur eigene Zeilen).
 */
export async function fetchCachedStravaActivityDetail(
  activityId: string
): Promise<StravaActivityDetailRow | null> {
  const cleanId = activityId.trim();
  if (!cleanId) return null;

  const { data, error } = await supabase
    .from('strava_activity_details')
    .select(DETAIL_SELECT_COLUMNS)
    .eq('activity_id', cleanId)
    .maybeSingle();

  if (error) {
    return null;
  }

  return (data as StravaActivityDetailRow | null) ?? null;
}

/**
 * Ruft die produktive Edge Function `strava-activity-detail` ueber die bestehende
 * authentifizierte Supabase-Sitzung auf (kein manuelles JWT-Handling).
 * Nutzt serverseitiges Cache-First und faellt bei temporaeren Fehlern auf vorhandenen
 * lokalen RLS-Cache zurueck.
 */
export async function loadStravaActivityDetail(
  activityId: string,
  options?: { forceRefresh?: boolean }
): Promise<LoadActivityDetailResult> {
  const cleanId = activityId.trim();
  if (!cleanId) {
    throw new Error('Ungültige Aktivitäts-ID.');
  }

  const requestKey = `${cleanId}:${options?.forceRefresh ? 'force' : 'normal'}`;
  const existingPromise = inFlightDetailRequests.get(requestKey);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = (async (): Promise<LoadActivityDetailResult> => {
    const { data, error } = await supabase.functions.invoke<{
      source?: 'cache' | 'strava' | 'cache_partial_fallback';
      detail?: StravaActivityDetailRow | null;
      warnings?: string[];
      errorCode?: string;
      error?: string;
    }>('strava-activity-detail', {
      body: {
        activityId: cleanId,
        forceRefresh: Boolean(options?.forceRefresh),
      },
    });

    if (error || !data) {
      const extracted = await extractInvokeError(
        error,
        'Aktivitätsdetails konnten derzeit nicht von Strava geladen werden.'
      );
      // Fallback: Falls bereits ein lokaler Cache existiert, diesen erhalten statt Fehlerseite
      const fallbackCache = await fetchCachedStravaActivityDetail(cleanId);
      if (fallbackCache) {
        return {
          source: 'cache_partial_fallback',
          detail: fallbackCache,
          warnings: [extracted.message],
          errorCode: extracted.errorCode,
        };
      }
      throw new Error(extracted.message);
    }

    return {
      source: data.source ?? 'cache',
      detail: data.detail ?? null,
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
      errorCode: data.errorCode,
    };
  })().finally(() => {
    inFlightDetailRequests.delete(requestKey);
  });

  inFlightDetailRequests.set(requestKey, promise);
  return promise;
}
