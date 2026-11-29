import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  authenticateRequestUser,
  createServiceRoleClient,
} from '../_shared/supabase-admin.ts';
import {
  ActionHttpError,
  executeSessionAction,
  parseSessionActionRequest,
} from './actions.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Nur POST-Anfragen sind erlaubt.' }, 405);
  }

  try {
    // 1. Benutzer strikt serverseitig ueber Supabase Access Token authentifizieren
    const user = await authenticateRequestUser(req);
    if (!user) {
      return jsonResponse({ error: 'Nicht angemeldet. Gueltige Sitzung erforderlich.' }, 401);
    }

    // 2. Request-Body streng validieren (userId im Body wird abgewiesen)
    const rawBody = await req.text();
    const actionRequest = parseSessionActionRequest(rawBody);

    const adminClient = createServiceRoleClient();

    // 3. Nutzeraktion mit strikter User-Isolation (user.id aus JWT) ausfuehren
    const result = await executeSessionAction({
      adminClient,
      userId: user.id,
      request: actionRequest,
    });

    return jsonResponse(result, 200);
  } catch (err) {
    if (err instanceof ActionHttpError) {
      return jsonResponse({ error: err.message, code: err.code }, err.statusCode);
    }

    const safeMessage =
      err instanceof Error
        ? err.message
        : 'Unerwarteter Fehler bei der Verarbeitung deiner Aktion.';
    console.error('[running-coach-session-action] Fehler:', safeMessage);
    return jsonResponse({ error: safeMessage }, 500);
  }
});
