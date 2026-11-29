import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { supabase } from '@/lib/supabase';

export type StravaActivityCategory = 'running' | 'strength' | 'other';

export interface StravaConnectionStatus {
  user_id: string;
  is_connected: boolean;
  strava_athlete_id: number | null;
  athlete_display_name: string | null;
  granted_scope: string | null;
  includes_private: boolean;
  initial_backfill_done: boolean;
  last_sync_at: string | null;
  last_sync_status: 'idle' | 'syncing' | 'success' | 'error' | null;
  last_sync_error: string | null;
  synced_activity_count: number;
  connected_at: string | null;
  disconnected_at: string | null;
}

export interface StravaActivityRow {
  id: string;
  user_id: string;
  strava_activity_id: number;
  name: string;
  sport_type: string;
  legacy_type: string | null;
  activity_category: StravaActivityCategory;
  start_date: string;
  activity_date: string;
  timezone: string;
  moving_time_sec: number;
  elapsed_time_sec: number;
  distance_m: number;
  total_elevation_gain_m: number;
  average_speed_mps: number | null;
  max_speed_mps: number | null;
  average_pace_sec_per_km: number | null;
  has_heartrate: boolean;
  average_heartrate: number | null;
  max_heartrate: number | null;
  calories_kcal: number | null;
  is_private: boolean;
  is_manual: boolean;
  trainer: boolean;
  synced_at: string;
}

export interface StravaOAuthResult {
  status: 'success' | 'cancelled' | 'error';
  includesPrivate?: boolean;
  reason?: string;
}

export interface StravaSyncResult {
  mode: 'backfill' | 'incremental';
  windowStartIso?: string;
  pagesFetched?: number;
  fetchedCount: number;
  upsertedCount: number;
  totalActivityCount: number;
  updatedDatesCount: number;
  hasMorePages: boolean;
  syncedAt: string;
}

async function extractFunctionErrorMessage(error: unknown, fallback: string): Promise<string> {
  if (error && typeof error === 'object' && 'context' in error) {
    const context = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context;
    if (context && typeof context.json === 'function') {
      try {
        const parsed = await context.json();
        if (parsed && typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
          return parsed.error;
        }
      } catch {
        // Ignorieren, falls Antwort kein JSON war
      }
    }
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

/**
 * Liest den tokenfreien Strava-Verbindungsstatus des angemeldeten Nutzers (RLS: auth.uid() = user_id).
 */
export async function getStravaConnectionStatus(): Promise<StravaConnectionStatus | null> {
  const { data, error } = await supabase
    .from('strava_connection_status')
    .select(
      'user_id, is_connected, strava_athlete_id, athlete_display_name, granted_scope, includes_private, initial_backfill_done, last_sync_at, last_sync_status, last_sync_error, synced_activity_count, connected_at, disconnected_at'
    )
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data as StravaConnectionStatus | null) ?? null;
}

/**
 * Startet den offiziellen Strava-OAuth-2.0-Flow ueber die Supabase Edge Function
 * `strava-oauth-start` und oeffnet die sichere iOS/Android Auth-Session.
 * Es gelangen niemals Secrets oder Strava-Tokens in die Expo-App.
 */
export async function startStravaOAuth(options?: {
  includePrivate?: boolean;
}): Promise<StravaOAuthResult> {
  const returnUrl = Linking.createURL('strava-callback');

  const { data, error } = await supabase.functions.invoke<{
    authorizeUrl: string;
    requestedScope: string;
    expiresAt: string;
  }>('strava-oauth-start', {
    body: {
      includePrivate: Boolean(options?.includePrivate),
      returnUrl,
    },
  });

  if (error || !data?.authorizeUrl) {
    const message = await extractFunctionErrorMessage(
      error,
      'Strava-Anmeldung konnte nicht gestartet werden.'
    );
    throw new Error(message);
  }

  const authResult = await WebBrowser.openAuthSessionAsync(data.authorizeUrl, returnUrl);

  if (authResult.type !== 'success' || !authResult.url) {
    return { status: 'cancelled' };
  }

  const parsed = Linking.parse(authResult.url);
  const statusParam = String(parsed.queryParams?.status ?? '');
  const reasonParam = parsed.queryParams?.reason
    ? String(parsed.queryParams.reason)
    : undefined;

  if (statusParam === 'success') {
    return {
      status: 'success',
      includesPrivate: String(parsed.queryParams?.includes_private ?? '') === '1',
    };
  }

  if (statusParam === 'cancelled') {
    return { status: 'cancelled', reason: reasonParam };
  }

  return {
    status: 'error',
    reason: reasonParam ?? 'oauth_failed',
  };
}

/**
 * Startet eine serverseitige Strava-Synchronisierung (inkl. automatischem Token-Refresh,
 * 12-Monats-Erstimport und Aktualisierung von daily_health_metrics).
 */
export async function syncStravaActivities(options?: {
  mode?: 'auto' | 'backfill' | 'incremental';
  maxPages?: number;
}): Promise<StravaSyncResult> {
  const { data, error } = await supabase.functions.invoke<StravaSyncResult>(
    'strava-sync-activities',
    {
      body: {
        mode: options?.mode ?? 'auto',
        maxPages: options?.maxPages,
      },
    }
  );

  if (error || !data) {
    const message = await extractFunctionErrorMessage(
      error,
      'Strava-Aktivitaeten konnten nicht synchronisiert werden.'
    );
    throw new Error(message);
  }

  return data;
}

/**
 * Liest bereits importierte Strava-Aktivitaeten des angemeldeten Nutzers per RLS aus Supabase.
 */
export async function fetchStravaActivities(options?: {
  category?: StravaActivityCategory | 'all';
  limit?: number;
}): Promise<StravaActivityRow[]> {
  const limit = Math.max(1, Math.min(500, options?.limit ?? 200));

  let query = supabase
    .from('strava_activities')
    .select(
      'id, user_id, strava_activity_id, name, sport_type, legacy_type, activity_category, start_date, activity_date, timezone, moving_time_sec, elapsed_time_sec, distance_m, total_elevation_gain_m, average_speed_mps, max_speed_mps, average_pace_sec_per_km, has_heartrate, average_heartrate, max_heartrate, calories_kcal, is_private, is_manual, trainer, synced_at'
    )
    .order('start_date', { ascending: false })
    .limit(limit);

  if (options?.category && options.category !== 'all') {
    query = query.eq('activity_category', options.category);
  }

  const { data, error } = await query;

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []) as StravaActivityRow[];
}

/**
 * Trennt die Strava-Verbindung serverseitig und entfernt alle gespeicherten Tokens.
 */
export async function disconnectStrava(): Promise<void> {
  const { error } = await supabase.functions.invoke<{ disconnected: boolean }>(
    'strava-disconnect',
    { body: {} }
  );

  if (error) {
    const message = await extractFunctionErrorMessage(
      error,
      'Strava-Verbindung konnte nicht getrennt werden.'
    );
    throw new Error(message);
  }
}

// --- Formatierungs-Helfer fuer Training-Tab & Dashboard ---

export function getGermanCategoryLabel(category: StravaActivityCategory): string {
  if (category === 'running') return 'Laufen';
  if (category === 'strength') return 'Krafttraining / Gym';
  return 'Sonstige';
}

export function getGermanSportLabel(sportType: string): string {
  const key = sportType.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const labels: Record<string, string> = {
    run: 'Laufen',
    trailrun: 'Trailrun',
    virtualrun: 'Virtueller Lauf',
    treadmill: 'Laufband',
    trackrun: 'Bahnlauf',
    weighttraining: 'Krafttraining',
    workout: 'Workout',
    crossfit: 'CrossFit',
    highintensityintervaltraining: 'HIIT',
    hiit: 'HIIT',
    strengthtraining: 'Krafttraining',
    ride: 'Radfahren',
    gravelride: 'Gravel',
    mountainbikeride: 'Mountainbike',
    virtualride: 'Indoor-Rad',
    walk: 'Gehen',
    hike: 'Wandern',
    swim: 'Schwimmen',
    yoga: 'Yoga',
    rowing: 'Rudern',
    elliptical: 'Crosstrainer',
  };
  return labels[key] ?? sportType;
}

export function formatPaceMinPerKm(paceSecPerKm: number | null): string | null {
  if (paceSecPerKm === null || !Number.isFinite(paceSecPerKm) || paceSecPerKm <= 0) {
    return null;
  }
  const mins = Math.floor(paceSecPerKm / 60);
  const secs = Math.round(paceSecPerKm % 60);
  if (secs === 60) {
    return `${mins + 1}:00 min/km`;
  }
  return `${mins}:${String(secs).padStart(2, '0')} min/km`;
}

export function formatActivityDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')} Min.`;
}

export function formatTotalDurationSummary(totalSeconds: number): string {
  const totalMin = Math.round(Math.max(0, totalSeconds) / 60);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours === 0) return `${mins} Min.`;
  return `${hours} Std. ${String(mins).padStart(2, '0')} Min.`;
}

export function formatDistanceKm(distanceMeters: number): string {
  const km = Number(distanceMeters) / 1000;
  return `${km.toFixed(2).replace('.', ',')} km`;
}

export function formatDistanceKmShort(distanceMeters: number): string {
  const km = Number(distanceMeters) / 1000;
  return `${km.toFixed(1).replace('.', ',')} km`;
}

export function formatActivityDateTime(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '–';
  const weekdays = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const wd = weekdays[d.getDay()] ?? '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${wd}, ${dd}.${mm}.${yyyy} · ${hh}:${min} Uhr`;
}

export function formatShortDateTime(isoString: string | null): string {
  if (!isoString) return '–';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '–';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}. · ${hh}:${min} Uhr`;
}

export function translateStravaOAuthReason(reason?: string): string {
  switch (reason) {
    case 'missing_activity_scope':
      return 'Bitte erlaube bei Strava mindestens das Lesen deiner Aktivitäten, sonst können keine Trainings importiert werden.';
    case 'athlete_already_linked':
      return 'Dieses Strava-Konto ist bereits mit einem anderen Benutzer verknüpft.';
    case 'token_exchange_failed':
      return 'Der Strava-Token-Austausch ist fehlgeschlagen. Bitte versuche es erneut.';
    case 'access_denied':
      return 'Die Strava-Verbindung wurde abgebrochen.';
    default:
      return 'Die Strava-Verbindung konnte nicht abgeschlossen werden. Bitte versuche es erneut.';
  }
}

export function formatStravaSyncSuccessMessage(result: StravaSyncResult): string {
  if (result.mode === 'backfill') {
    const moreHint = result.hasMorePages
      ? ' Hinweis: Es liegen noch weitere Aktivitäten vor – starte den Abgleich bei Bedarf erneut.'
      : '';
    return `Vollständiger 12-Monats-Abgleich abgeschlossen: ${result.fetchedCount} Aktivitäten abgerufen, ${result.upsertedCount} gespeichert/aktualisiert (${result.totalActivityCount} gesamt, ${result.updatedDatesCount} Tage aktualisiert).${moreHint}`;
  }
  return `Synchronisierung abgeschlossen: ${result.upsertedCount} Aktivitäten verarbeitet (${result.totalActivityCount} gesamt gespeichert).`;
}

export function getTodayIsoVienna(): string {
  const now = new Date();
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Vienna',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
}
