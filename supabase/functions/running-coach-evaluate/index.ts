import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getTodayViennaIso } from '../_shared/coach-rules.ts';
import {
  authenticateRequestUser,
  createServiceRoleClient,
} from '../_shared/supabase-admin.ts';
import { parseEvaluateRequestBody, runAdaptiveEvaluation } from './engine.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Nur POST-Anfragen sind erlaubt.' }, 405);
  }

  try {
    // 1. Benutzer strikt ueber Supabase Access Token authentifizieren
    const user = await authenticateRequestUser(req);
    if (!user) {
      return jsonResponse({ error: 'Nicht angemeldet. Gueltige Sitzung erforderlich.' }, 401);
    }

    // 2. Optionale Parameter validieren
    const now = new Date();
    const todayVienna = getTodayViennaIso(now);
    let options;
    try {
      const rawBody = await req.text();
      options = parseEvaluateRequestBody(rawBody, todayVienna);
    } catch (validationErr) {
      const msg =
        validationErr instanceof Error ? validationErr.message : 'Ungueltige Anfrageparameter.';
      return jsonResponse({ error: msg }, 400);
    }

    const adminClient = createServiceRoleClient();

    // 3. Adaptive Evaluierung ausfuehren (CAS-geschuetzt, deterministisch + ggf. KI-Vorschlag)
    const result = await runAdaptiveEvaluation({
      adminClient,
      userId: user.id,
      options,
      now,
    });

    return jsonResponse(result, 200);
  } catch (err) {
    const safeMessage =
      err instanceof Error
        ? err.message
        : 'Unerwarteter Fehler bei der Trainingsplan-Evaluierung.';
    console.error('[running-coach-evaluate] Fehler:', safeMessage);
    return jsonResponse({ error: safeMessage }, 500);
  }
});
