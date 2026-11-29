import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { deauthorizeStravaToken } from '../_shared/strava.ts';
import {
  authenticateRequestUser,
  createServiceRoleClient,
} from '../_shared/supabase-admin.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Nur POST-Anfragen sind erlaubt.' }, 405);
  }

  try {
    const user = await authenticateRequestUser(req);
    if (!user) {
      return jsonResponse({ error: 'Nicht angemeldet. Gueltige Sitzung erforderlich.' }, 401);
    }

    const adminClient = createServiceRoleClient();
    const nowIso = new Date().toISOString();

    // Bestehenden Token nur serverseitig laden, bei Strava widerrufen und sofort loeschen
    const { data: connection } = await adminClient
      .from('strava_connections')
      .select('access_token')
      .eq('user_id', user.id)
      .maybeSingle();

    if (connection?.access_token) {
      await deauthorizeStravaToken(connection.access_token);
    }

    const { error: deleteConnError } = await adminClient
      .from('strava_connections')
      .delete()
      .eq('user_id', user.id);

    if (deleteConnError) {
      console.error('[strava-disconnect] Verbindung konnte nicht geloescht werden:', deleteConnError.code);
      return jsonResponse({ error: 'Strava-Tokens konnten nicht entfernt werden.' }, 500);
    }

    // Eventuelle offene OAuth-States fuer diesen Benutzer ebenfalls entfernen
    await adminClient.from('strava_oauth_states').delete().eq('user_id', user.id);

    // Status-Tabelle auf getrennt setzen (bereits importierte Aktivitaeten bleiben erhalten)
    const { error: statusError } = await adminClient.from('strava_connection_status').upsert(
      {
        user_id: user.id,
        is_connected: false,
        granted_scope: null,
        includes_private: false,
        last_sync_status: 'idle',
        last_sync_error: null,
        disconnected_at: nowIso,
      },
      { onConflict: 'user_id' }
    );

    if (statusError) {
      console.error('[strava-disconnect] Status-Update fehlgeschlagen:', statusError.code);
      return jsonResponse({ error: 'Status konnte nicht aktualisiert werden.' }, 500);
    }

    return jsonResponse({ disconnected: true });
  } catch (err) {
    console.error(
      '[strava-disconnect] Unerwarteter Fehler:',
      err instanceof Error ? err.message : 'Unbekannter Fehler'
    );
    return jsonResponse({ error: 'Interner Fehler beim Trennen der Strava-Verbindung.' }, 500);
  }
});
