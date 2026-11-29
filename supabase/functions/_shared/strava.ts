import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { getSupabaseUrl } from './supabase-admin.ts';

export type AllowedStravaScope = 'read,activity:read' | 'read,activity:read_all';
export type ActivityCategory = 'running' | 'strength' | 'other';

export interface StravaTokenPayload {
  token_type: string;
  access_token: string;
  refresh_token: string;
  expires_at: number; // Unix-Sekunden
  expires_in?: number;
  athlete?: {
    id: number;
    firstname?: string | null;
    lastname?: string | null;
  };
}

export interface StravaConnectionRow {
  user_id: string;
  strava_athlete_id: number;
  athlete_firstname: string | null;
  athlete_lastname: string | null;
  access_token: string;
  refresh_token: string;
  token_expires_at: string;
  granted_scope: string;
  includes_private: boolean;
}

export interface StravaSummaryActivity {
  id: number;
  name?: string | null;
  sport_type?: string | null;
  type?: string | null;
  start_date?: string | null;
  start_date_local?: string | null;
  timezone?: string | null;
  moving_time?: number | null;
  elapsed_time?: number | null;
  distance?: number | null;
  total_elevation_gain?: number | null;
  average_speed?: number | null;
  max_speed?: number | null;
  has_heartrate?: boolean | null;
  average_heartrate?: number | null;
  max_heartrate?: number | null;
  calories?: number | null;
  kilojoules?: number | null;
  workout_type?: number | null;
  private?: boolean | null;
  manual?: boolean | null;
  trainer?: boolean | null;
}

export interface NormalizedStravaActivityRow {
  user_id: string;
  strava_activity_id: number;
  name: string;
  sport_type: string;
  legacy_type: string | null;
  activity_category: ActivityCategory;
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
  raw_summary: Record<string, unknown>;
  synced_at: string;
}

const STRAVA_TOKEN_URL = 'https://www.strava.com/oauth/token';
const STRAVA_DEAUTHORIZE_URL = 'https://www.strava.com/oauth/deauthorize';
const DEFAULT_APP_RETURN_URL = 'myperformance://strava-callback';
const DEFAULT_TIMEZONE = 'Europe/Vienna';

const RUNNING_TYPES = new Set([
  'run',
  'trailrun',
  'virtualrun',
  'treadmill',
  'trackrun',
]);

const STRENGTH_TYPES = new Set([
  'weighttraining',
  'workout',
  'crossfit',
  'highintensityintervaltraining',
  'hiit',
  'strengthtraining',
  'functionaltraining',
  'gym',
]);

const PACE_ELIGIBLE_TYPES = new Set([
  'run',
  'trailrun',
  'virtualrun',
  'treadmill',
  'trackrun',
]);

const VIENNA_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: DEFAULT_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getStravaCredentials(): { clientId: string; clientSecret: string } {
  const clientId = Deno.env.get('STRAVA_CLIENT_ID')?.trim() ?? '';
  const clientSecret = Deno.env.get('STRAVA_CLIENT_SECRET')?.trim() ?? '';

  if (!clientId || !clientSecret) {
    throw new Error('STRAVA_CLIENT_ID oder STRAVA_CLIENT_SECRET ist auf dem Server nicht gesetzt.');
  }

  return { clientId, clientSecret };
}

export function getStravaCallbackUrl(): string {
  return `${getSupabaseUrl()}/functions/v1/strava-oauth-callback`;
}

/**
 * Laesst ausschliesslich Lese-Scopes zu. activity:write ist technisch ausgeschlossen.
 */
export function resolveRequestedScope(includePrivate: boolean): AllowedStravaScope {
  return includePrivate ? 'read,activity:read_all' : 'read,activity:read';
}

export function parseScopeList(scopeString: string | null | undefined): string[] {
  if (!scopeString) return [];
  return scopeString
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

export function hasAnyActivityReadScope(scopeString: string | null | undefined): boolean {
  const scopes = parseScopeList(scopeString);
  return scopes.includes('activity:read') || scopes.includes('activity:read_all');
}

export function hasPrivateActivityScope(scopeString: string | null | undefined): boolean {
  return parseScopeList(scopeString).includes('activity:read_all');
}

function isPrivateLanIpv4(hostname: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => n < 0 || n > 255)) return false;

  const [a, b] = octets;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 127) return true;
  return false;
}

/**
 * Strenge Allowlist fuer die App-Ruecksprungadresse (verhindert Open Redirects).
 * Erlaubt ausschliesslich:
 * 1) myperformance://strava-callback (Standalone / Dev Build)
 * 2) exp://<lokale LAN-IP | localhost | *.exp.direct>[:port]/--/strava-callback (Expo Go)
 * Keine http(s)-Websites, keine fremden Pfade, keine Query-Parameter im Basis-URL.
 */
export function validateAllowedReturnUrl(rawUrl?: string | null): string | null {
  const candidate = (rawUrl ?? '').trim() || DEFAULT_APP_RETURN_URL;
  if (candidate.length === 0 || candidate.length > 500 || /\s/.test(candidate)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  // Keine Query- oder Hash-Injektion in der Basis-Return-URL erlauben
  if (parsed.search || parsed.hash || parsed.username || parsed.password) {
    return null;
  }

  // 1) Festes App-URL-Scheme: myperformance://strava-callback
  if (parsed.protocol === 'myperformance:') {
    const cleanPath = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (
      (parsed.hostname === 'strava-callback' && cleanPath === '') ||
      (parsed.hostname === '' && cleanPath === 'strava-callback')
    ) {
      return DEFAULT_APP_RETURN_URL;
    }
    return null;
  }

  // 2) Expo Go Ruecksprungadresse: exp://<lan-ip|localhost|*.exp.direct>[:port]/--/strava-callback
  if (parsed.protocol === 'exp:') {
    const host = parsed.hostname.toLowerCase();
    const isAllowedHost =
      host === 'localhost' ||
      isPrivateLanIpv4(host) ||
      (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.exp\.direct$/.test(host) && !host.includes('..'));

    if (!isAllowedHost) {
      return null;
    }

    if (parsed.pathname !== '/--/strava-callback') {
      return null;
    }

    const portPart = parsed.port ? `:${parsed.port}` : '';
    return `exp://${host}${portPart}/--/strava-callback`;
  }

  return null;
}

export function buildSafeReturnRedirect(
  validatedBaseUrl: string,
  params: Record<string, string>
): string {
  const query = new URLSearchParams(params).toString();
  return `${validatedBaseUrl}?${query}`;
}

export function generateSecureOAuthState(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function exchangeStravaAuthCode(code: string): Promise<StravaTokenPayload> {
  const { clientId, clientSecret } = getStravaCredentials();

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    grant_type: 'authorization_code',
  });

  const response = await fetch(STRAVA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!response.ok) {
    console.error('[strava] Token-Austausch fehlgeschlagen, HTTP-Status:', response.status);
    throw new Error(`Strava Token-Austausch fehlgeschlagen (HTTP ${response.status}).`);
  }

  const payload = (await response.json()) as Partial<StravaTokenPayload>;
  if (
    typeof payload.access_token !== 'string' ||
    typeof payload.refresh_token !== 'string' ||
    typeof payload.expires_at !== 'number'
  ) {
    throw new Error('Unerwartete Antwort beim Strava Token-Austausch.');
  }

  return payload as StravaTokenPayload;
}

export async function refreshStravaTokens(refreshToken: string): Promise<StravaTokenPayload> {
  const { clientId, clientSecret } = getStravaCredentials();

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const response = await fetch(STRAVA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!response.ok) {
    console.error('[strava] Token-Refresh fehlgeschlagen, HTTP-Status:', response.status);
    throw new Error(`Strava Token-Aktualisierung fehlgeschlagen (HTTP ${response.status}).`);
  }

  const payload = (await response.json()) as Partial<StravaTokenPayload>;
  if (
    typeof payload.access_token !== 'string' ||
    typeof payload.refresh_token !== 'string' ||
    typeof payload.expires_at !== 'number'
  ) {
    throw new Error('Unerwartete Antwort bei der Strava Token-Aktualisierung.');
  }

  return payload as StravaTokenPayload;
}

export async function deauthorizeStravaToken(accessToken: string): Promise<void> {
  try {
    const response = await fetch(STRAVA_DEAUTHORIZE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!response.ok) {
      console.warn('[strava] Deauthorize lieferte HTTP-Status:', response.status);
    }
  } catch (err) {
    console.warn(
      '[strava] Deauthorize-Anfrage konnte nicht zugestellt werden:',
      err instanceof Error ? err.message : 'Unbekannter Fehler'
    );
  }
}

/**
 * Stellt sicher, dass fuer den Benutzer ein gueltiger Strava Access Token vorliegt.
 * Erneuert abgelaufene Tokens automatisch serverseitig und speichert den neuen
 * Access- und Refresh-Token atomar in public.strava_connections.
 */
export async function ensureFreshStravaConnection(
  adminClient: SupabaseClient,
  userId: string
): Promise<StravaConnectionRow> {
  const { data, error } = await adminClient
    .from('strava_connections')
    .select(
      'user_id, strava_athlete_id, athlete_firstname, athlete_lastname, access_token, refresh_token, token_expires_at, granted_scope, includes_private'
    )
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new Error('Strava-Verbindung konnte nicht gelesen werden.');
  }
  if (!data) {
    throw new Error('Kein verbundenes Strava-Konto gefunden.');
  }

  const connection = data as StravaConnectionRow;
  const expiresAtMs = new Date(connection.token_expires_at).getTime();
  const refreshBufferMs = 5 * 60 * 1000; // 5 Minuten vor Ablauf erneuern

  if (Number.isFinite(expiresAtMs) && expiresAtMs > Date.now() + refreshBufferMs) {
    return connection;
  }

  // Access Token ist abgelaufen oder laeuft bald ab -> serverseitig erneuern
  const refreshed = await refreshStravaTokens(connection.refresh_token);
  const nextExpiresIso = new Date(refreshed.expires_at * 1000).toISOString();

  const { error: updateError } = await adminClient
    .from('strava_connections')
    .update({
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token,
      token_expires_at: nextExpiresIso,
    })
    .eq('user_id', userId);

  if (updateError) {
    throw new Error('Erneuerte Strava-Tokens konnten nicht gespeichert werden.');
  }

  return {
    ...connection,
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token,
    token_expires_at: nextExpiresIso,
  };
}

export function categorizeSportType(sportType: string): ActivityCategory {
  const normalized = sportType.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  if (RUNNING_TYPES.has(normalized)) return 'running';
  if (STRENGTH_TYPES.has(normalized)) return 'strength';
  return 'other';
}

function cleanStravaTimezone(rawTimezone?: string | null): string {
  if (!rawTimezone) return DEFAULT_TIMEZONE;
  // Strava liefert z. B. "(GMT+01:00) Europe/Vienna" -> IANA-Teil extrahieren
  const cleaned = rawTimezone.replace(/^\(GMT[^)]*\)\s*/i, '').trim();
  if (/^[A-Za-z_]+\/[A-Za-z0-9_/-]+$/.test(cleaned)) {
    return cleaned;
  }
  return DEFAULT_TIMEZONE;
}

function computeViennaDateIso(startDateUtc: Date): string {
  // Intl en-CA liefert exakt YYYY-MM-DD in Europe/Vienna
  return VIENNA_DATE_FORMATTER.format(startDateUtc);
}

function clampOptionalNumber(
  value: unknown,
  min: number,
  max: number,
  decimals = 1
): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < min || value > max) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function normalizeStravaActivity(
  userId: string,
  raw: StravaSummaryActivity,
  syncedAtIso: string
): NormalizedStravaActivityRow | null {
  if (typeof raw.id !== 'number' || !Number.isInteger(raw.id) || raw.id <= 0) {
    return null;
  }

  if (!raw.start_date) {
    return null;
  }

  const parsedStart = new Date(raw.start_date);
  if (Number.isNaN(parsedStart.getTime())) {
    return null;
  }

  const sportType = (raw.sport_type || raw.type || 'Workout').trim() || 'Workout';
  const legacyType = raw.type ? raw.type.trim() : null;
  const category = categorizeSportType(sportType);
  const name = (raw.name ?? '').trim() || sportType;

  const movingTimeSec = Math.max(0, Math.round(Number(raw.moving_time ?? 0) || 0));
  const elapsedTimeSec = Math.max(
    movingTimeSec,
    Math.round(Number(raw.elapsed_time ?? movingTimeSec) || 0)
  );
  const distanceM = Math.max(
    0,
    Math.min(99_999_999.99, Math.round((Number(raw.distance ?? 0) || 0) * 100) / 100)
  );
  const elevationM = Math.max(
    0,
    Math.min(999_999.99, Math.round((Number(raw.total_elevation_gain ?? 0) || 0) * 100) / 100)
  );

  const avgSpeedMps = clampOptionalNumber(raw.average_speed, 0, 999, 4);
  const maxSpeedMps = clampOptionalNumber(raw.max_speed, 0, 999, 4);

  const normalizedSportKey = sportType.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  let avgPaceSecPerKm: number | null = null;
  if (PACE_ELIGIBLE_TYPES.has(normalizedSportKey) && distanceM >= 100 && movingTimeSec > 0) {
    const computedPace = Math.round((movingTimeSec / distanceM) * 1000);
    if (computedPace > 0 && computedPace < 36_000) {
      avgPaceSecPerKm = computedPace;
    }
  }

  const hasHr = Boolean(raw.has_heartrate);
  const avgHr = hasHr ? clampOptionalNumber(raw.average_heartrate, 20, 250, 1) : null;
  const maxHr = hasHr ? clampOptionalNumber(raw.max_heartrate, 20, 250, 1) : null;
  const caloriesKcal = clampOptionalNumber(raw.calories, 0, 100_000, 1);
  const workoutType =
    typeof raw.workout_type === 'number' &&
    Number.isInteger(raw.workout_type) &&
    raw.workout_type >= 0 &&
    raw.workout_type <= 99
      ? raw.workout_type
      : null;

  return {
    user_id: userId,
    strava_activity_id: raw.id,
    name: name.slice(0, 200),
    sport_type: sportType.slice(0, 64),
    legacy_type: legacyType ? legacyType.slice(0, 64) : null,
    activity_category: category,
    start_date: parsedStart.toISOString(),
    activity_date: computeViennaDateIso(parsedStart),
    timezone: cleanStravaTimezone(raw.timezone),
    moving_time_sec: movingTimeSec,
    elapsed_time_sec: elapsedTimeSec,
    distance_m: distanceM,
    total_elevation_gain_m: elevationM,
    average_speed_mps: avgSpeedMps,
    max_speed_mps: maxSpeedMps,
    average_pace_sec_per_km: avgPaceSecPerKm,
    has_heartrate: hasHr && (avgHr !== null || maxHr !== null),
    average_heartrate: avgHr,
    max_heartrate: maxHr,
    calories_kcal: caloriesKcal,
    is_private: Boolean(raw.private),
    is_manual: Boolean(raw.manual),
    trainer: Boolean(raw.trainer),
    raw_summary: {
      id: raw.id,
      sport_type: sportType,
      type: legacyType,
      workout_type: workoutType,
      start_date: parsedStart.toISOString(),
      start_date_local: raw.start_date_local ?? null,
      moving_time: movingTimeSec,
      elapsed_time: elapsedTimeSec,
      distance: distanceM,
      total_elevation_gain: elevationM,
      has_heartrate: hasHr,
      average_heartrate: avgHr,
      max_heartrate: maxHr,
      private: Boolean(raw.private),
    },
    synced_at: syncedAtIso,
  };
}
