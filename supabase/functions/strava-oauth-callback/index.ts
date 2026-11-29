import { htmlErrorResponse } from '../_shared/cors.ts';
import {
  buildSafeReturnRedirect,
  exchangeStravaAuthCode,
  hasAnyActivityReadScope,
  hasPrivateActivityScope,
  validateAllowedReturnUrl,
} from '../_shared/strava.ts';
import { createServiceRoleClient } from '../_shared/supabase-admin.ts';

interface ClaimedOAuthState {
  state: string;
  user_id: string;
  requested_scope: string;
  return_url: string;
}

function redirectToApp(url: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: url,
      'Cache-Control': 'no-store',
    },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'GET') {
    return htmlErrorResponse('Methode nicht erlaubt', 'Bitte nutze die App fuer den Strava-Login.', 405);
  }

  const url = new URL(req.url);
  const state = (url.searchParams.get('state') ?? '').trim();
  const code = (url.searchParams.get('code') ?? '').trim();
  const grantedScopeParam = (url.searchParams.get('scope') ?? '').trim();
  const stravaError = (url.searchParams.get('error') ?? '').trim();

  if (state.length < 32 || state.length > 256) {
    return htmlErrorResponse(
      'Ungueltige Strava-Anfrage',
      'Der Sicherheits-Code (state) fehlt oder ist ungueltig. Bitte starte die Verbindung in My Performance erneut.',
      400
    );
  }

  const adminClient = createServiceRoleClient();
  const nowIso = new Date().toISOString();

  // Atomare Einmal-Einloesung des States (verhindert Replay- und Race-Condition-Angriffe)
  const { data: claimedState, error: claimError } = await adminClient
    .from('strava_oauth_states')
    .update({ used_at: nowIso })
    .eq('state', state)
    .is('used_at', null)
    .gt('expires_at', nowIso)
    .select('state, user_id, requested_scope, return_url')
    .maybeSingle();

  if (claimError || !claimedState) {
    return htmlErrorResponse(
      'Anmeldelink abgelaufen',
      'Diese Strava-Anmeldung ist abgelaufen oder wurde bereits verwendet. Bitte starte die Verbindung in My Performance erneut.',
      400
    );
  }

  const stateRow = claimedState as ClaimedOAuthState;

  // Gespeicherte Ruecksprungadresse zusaetzlich gegen Allowlist pruefen
  const safeReturnUrl = validateAllowedReturnUrl(stateRow.return_url);
  if (!safeReturnUrl) {
    return htmlErrorResponse(
      'Ungueltige Ruecksprungadresse',
      'Die Ruecksprungadresse zur App konnte nicht verifiziert werden.',
      400
    );
  }

  if (stravaError) {
    const statusValue = stravaError === 'access_denied' ? 'cancelled' : 'error';
    return redirectToApp(
      buildSafeReturnRedirect(safeReturnUrl, {
        status: statusValue,
        reason: stravaError.slice(0, 64),
      })
    );
  }

  if (!code) {
    return redirectToApp(
      buildSafeReturnRedirect(safeReturnUrl, {
        status: 'error',
        reason: 'missing_code',
      })
    );
  }

  try {
    const tokenPayload = await exchangeStravaAuthCode(code);
    const athleteId = tokenPayload.athlete?.id;

    if (typeof athleteId !== 'number' || !Number.isInteger(athleteId) || athleteId <= 0) {
      return redirectToApp(
        buildSafeReturnRedirect(safeReturnUrl, {
          status: 'error',
          reason: 'missing_athlete',
        })
      );
    }

    const effectiveScope = grantedScopeParam || stateRow.requested_scope;
    if (!hasAnyActivityReadScope(effectiveScope)) {
      return redirectToApp(
        buildSafeReturnRedirect(safeReturnUrl, {
          status: 'error',
          reason: 'missing_activity_scope',
        })
      );
    }

    const includesPrivate = hasPrivateActivityScope(effectiveScope);

    // Pruefen, ob derselbe Strava-Athlet bereits mit einem anderen Benutzer verbunden ist
    const { data: existingAthleteConn } = await adminClient
      .from('strava_connections')
      .select('user_id')
      .eq('strava_athlete_id', athleteId)
      .maybeSingle();

    if (existingAthleteConn && existingAthleteConn.user_id !== stateRow.user_id) {
      return redirectToApp(
        buildSafeReturnRedirect(safeReturnUrl, {
          status: 'error',
          reason: 'athlete_already_linked',
        })
      );
    }

    const firstname = tokenPayload.athlete?.firstname?.trim() || null;
    const lastname = tokenPayload.athlete?.lastname?.trim() || null;
    const displayName = [firstname, lastname].filter(Boolean).join(' ').trim() || null;
    const expiresIso = new Date(tokenPayload.expires_at * 1000).toISOString();

    // Tokens ausschliesslich in der fuer Clients gesperrten Tabelle strava_connections speichern
    const { error: connUpsertError } = await adminClient.from('strava_connections').upsert(
      {
        user_id: stateRow.user_id,
        strava_athlete_id: athleteId,
        athlete_firstname: firstname,
        athlete_lastname: lastname,
        access_token: tokenPayload.access_token,
        refresh_token: tokenPayload.refresh_token,
        token_expires_at: expiresIso,
        granted_scope: effectiveScope,
        includes_private: includesPrivate,
        connected_at: nowIso,
      },
      { onConflict: 'user_id' }
    );

    if (connUpsertError) {
      console.error('[strava-oauth-callback] Speichern der Verbindung fehlgeschlagen:', connUpsertError.code);
      return redirectToApp(
        buildSafeReturnRedirect(safeReturnUrl, {
          status: 'error',
          reason: 'save_failed',
        })
      );
    }

    // Bestehenden Sync-Fortschritt aus strava_connection_status beibehalten (falls Reconnect)
    const { data: prevStatus } = await adminClient
      .from('strava_connection_status')
      .select('initial_backfill_done, synced_activity_count, last_sync_at')
      .eq('user_id', stateRow.user_id)
      .maybeSingle();

    // Tokenfreien Status fuer die App aktualisieren
    const { error: statusUpsertError } = await adminClient
      .from('strava_connection_status')
      .upsert(
        {
          user_id: stateRow.user_id,
          is_connected: true,
          strava_athlete_id: athleteId,
          athlete_display_name: displayName,
          granted_scope: effectiveScope,
          includes_private: includesPrivate,
          initial_backfill_done: Boolean(prevStatus?.initial_backfill_done),
          synced_activity_count: Number(prevStatus?.synced_activity_count ?? 0),
          last_sync_at: prevStatus?.last_sync_at ?? null,
          last_sync_status: 'idle',
          last_sync_error: null,
          connected_at: nowIso,
          disconnected_at: null,
        },
        { onConflict: 'user_id' }
      );

    if (statusUpsertError) {
      console.error('[strava-oauth-callback] Status-Update fehlgeschlagen:', statusUpsertError.code);
      return redirectToApp(
        buildSafeReturnRedirect(safeReturnUrl, {
          status: 'error',
          reason: 'status_failed',
        })
      );
    }

    return redirectToApp(
      buildSafeReturnRedirect(safeReturnUrl, {
        status: 'success',
        includes_private: includesPrivate ? '1' : '0',
      })
    );
  } catch (err) {
    console.error(
      '[strava-oauth-callback] Fehler beim Token-Austausch:',
      err instanceof Error ? err.message : 'Unbekannter Fehler'
    );
    return redirectToApp(
      buildSafeReturnRedirect(safeReturnUrl, {
        status: 'error',
        reason: 'token_exchange_failed',
      })
    );
  }
});
