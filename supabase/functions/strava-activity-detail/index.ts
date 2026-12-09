import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { ensureFreshStravaConnection } from '../_shared/strava.ts';
import {
  authenticateRequestUser,
  createServiceRoleClient,
} from '../_shared/supabase-admin.ts';
import {
  runStravaActivityDetail,
  type ActivityDetailRequestInput,
} from './detail-logic.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Nur POST-Anfragen sind erlaubt.' }, 405);
  }

  const user = await authenticateRequestUser(req);
  if (!user) {
    return jsonResponse(
      { error: 'Nicht angemeldet. Gültige Sitzung erforderlich.' },
      401
    );
  }

  let body: ActivityDetailRequestInput = {};
  try {
    const rawText = await req.text();
    if (rawText.trim().length > 0) {
      body = JSON.parse(rawText) as ActivityDetailRequestInput;
    }
  } catch {
    return jsonResponse({ error: 'Ungültiger JSON-Request-Body.' }, 400);
  }

  const adminClient = createServiceRoleClient();

  try {
    const result = await runStravaActivityDetail({
      adminClient,
      userId: user.id,
      input: body,
      ensureFreshConnection: ensureFreshStravaConnection,
    });

    if (!result.ok) {
      return jsonResponse(
        {
          error: result.error ?? 'Aktivitätsdetails konnten nicht geladen werden.',
          errorCode: result.errorCode ?? 'strava_api_error',
          warnings: result.warnings,
        },
        result.httpStatus
      );
    }

    return jsonResponse(
      {
        source: result.source,
        detail: result.detail,
        warnings: result.warnings,
        ...(result.errorCode ? { errorCode: result.errorCode } : {}),
      },
      200
    );
  } catch (err) {
    console.error(
      '[strava-activity-detail] Unerwarteter Fehler:',
      err instanceof Error ? err.message : 'Unbekannter Fehler'
    );
    return jsonResponse(
      {
        error: 'Aktivitätsdetails konnten aufgrund eines internen Fehlers nicht geladen werden.',
        errorCode: 'strava_api_error',
      },
      500
    );
  }
});
