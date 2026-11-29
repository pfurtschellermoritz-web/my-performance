import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  generateSecureOAuthState,
  getStravaCallbackUrl,
  getStravaCredentials,
  resolveRequestedScope,
  validateAllowedReturnUrl,
} from '../_shared/strava.ts';
import {
  authenticateRequestUser,
  createServiceRoleClient,
} from '../_shared/supabase-admin.ts';

interface OAuthStartBody {
  includePrivate?: boolean;
  returnUrl?: string;
}

const STATE_TTL_MS = 10 * 60 * 1000; // 10 Minuten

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

    let body: OAuthStartBody = {};
    try {
      const text = await req.text();
      if (text.trim().length > 0) {
        body = JSON.parse(text) as OAuthStartBody;
      }
    } catch {
      return jsonResponse({ error: 'Ungueltiger JSON-Request-Body.' }, 400);
    }

    const validatedReturnUrl = validateAllowedReturnUrl(body.returnUrl);
    if (!validatedReturnUrl) {
      return jsonResponse(
        { error: 'Die angegebene App-Ruecksprungadresse ist nicht erlaubt.' },
        400
      );
    }

    const requestedScope = resolveRequestedScope(Boolean(body.includePrivate));
    const { clientId } = getStravaCredentials();
    const callbackUrl = getStravaCallbackUrl();
    const state = generateSecureOAuthState();
    const expiresAtIso = new Date(Date.now() + STATE_TTL_MS).toISOString();

    const adminClient = createServiceRoleClient();

    // Abgelaufene States best-effort bereinigen
    await adminClient.rpc('cleanup_expired_strava_oauth_states');

    const { error: insertError } = await adminClient.from('strava_oauth_states').insert({
      state,
      user_id: user.id,
      requested_scope: requestedScope,
      return_url: validatedReturnUrl,
      expires_at: expiresAtIso,
    });

    if (insertError) {
      console.error('[strava-oauth-start] State konnte nicht gespeichert werden:', insertError.code);
      return jsonResponse({ error: 'OAuth-Start konnte nicht vorbereitet werden.' }, 500);
    }

    const authorizeParams = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackUrl,
      response_type: 'code',
      approval_prompt: 'force',
      scope: requestedScope,
      state,
    });

    const authorizeUrl = `https://www.strava.com/oauth/authorize?${authorizeParams.toString()}`;

    return jsonResponse({
      authorizeUrl,
      requestedScope,
      expiresAt: expiresAtIso,
    });
  } catch (err) {
    console.error(
      '[strava-oauth-start] Unerwarteter Fehler:',
      err instanceof Error ? err.message : 'Unbekannter Fehler'
    );
    return jsonResponse({ error: 'Interner Fehler beim Starten der Strava-Verbindung.' }, 500);
  }
});
