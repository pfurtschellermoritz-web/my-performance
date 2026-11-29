import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  ensureFreshStravaConnection,
  normalizeStravaActivity,
  type NormalizedStravaActivityRow,
  type StravaSummaryActivity,
} from '../_shared/strava.ts';
import {
  authenticateRequestUser,
  createServiceRoleClient,
} from '../_shared/supabase-admin.ts';

interface SyncRequestBody {
  mode?: 'auto' | 'backfill' | 'incremental';
  maxPages?: number;
}

const STRAVA_ACTIVITIES_URL = 'https://www.strava.com/api/v3/athlete/activities';
const PER_PAGE = 100;
const INCREMENTAL_OVERLAP_MS = 7 * 24 * 60 * 60 * 1000; // 7 Tage Puffer fuer spaete/bearbeitete Uploads

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Berechnet exakt 12 Kalendermonate vor dem angegebenen Zeitpunkt (UTC-stabil).
 */
function computeTwelveMonthsAgo(now: Date): Date {
  const cutoff = new Date(now.getTime());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 12);
  return cutoff;
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Nur POST-Anfragen sind erlaubt.' }, 405);
  }

  const user = await authenticateRequestUser(req);
  if (!user) {
    return jsonResponse({ error: 'Nicht angemeldet. Gueltige Sitzung erforderlich.' }, 401);
  }

  let body: SyncRequestBody = {};
  try {
    const text = await req.text();
    if (text.trim().length > 0) {
      body = JSON.parse(text) as SyncRequestBody;
    }
  } catch {
    return jsonResponse({ error: 'Ungueltiger JSON-Request-Body.' }, 400);
  }

  const adminClient = createServiceRoleClient();

  try {
    const { data: statusRow } = await adminClient
      .from('strava_connection_status')
      .select('is_connected, initial_backfill_done, last_sync_at')
      .eq('user_id', user.id)
      .maybeSingle();

    const connection = await ensureFreshStravaConnection(adminClient, user.id);

    await adminClient
      .from('strava_connection_status')
      .update({
        last_sync_status: 'syncing',
        last_sync_error: null,
      })
      .eq('user_id', user.id);

    const requestedMode = body.mode ?? 'auto';
    const needsBackfill =
      requestedMode === 'backfill' ||
      (requestedMode === 'auto' && (!statusRow?.initial_backfill_done || !statusRow?.last_sync_at));

    const effectiveMode = needsBackfill ? 'backfill' : 'incremental';

    // Beim 12-Monats-Erstimport bis zu 20 Seiten (max. 2.000 Aktivitaeten) innerhalb des
    // 12-Monats-Fensters abrufen; bei spaeteren inkrementellen Syncs reichen i. d. R. 1-5 Seiten.
    const defaultMaxPages = effectiveMode === 'backfill' ? 20 : 5;
    const rawMaxPages =
      typeof body.maxPages === 'number' && Number.isFinite(body.maxPages)
        ? Math.floor(body.maxPages)
        : defaultMaxPages;
    const maxPages = Math.max(1, Math.min(25, rawMaxPages));

    const now = new Date();
    const twelveMonthsAgo = computeTwelveMonthsAgo(now);
    const twelveMonthsAgoMs = twelveMonthsAgo.getTime();
    const twelveMonthsAgoEpochSec = Math.floor(twelveMonthsAgoMs / 1000);

    let afterEpochSec: number;
    let windowStartMs: number;

    if (effectiveMode === 'backfill') {
      // Zentrale Anforderung: Erstimport strikt auf die letzten 12 Kalendermonate begrenzen
      afterEpochSec = twelveMonthsAgoEpochSec;
      windowStartMs = twelveMonthsAgoMs;
    } else if (statusRow?.last_sync_at) {
      const lastSyncMs = new Date(statusRow.last_sync_at).getTime();
      const overlapStartMs = Number.isFinite(lastSyncMs)
        ? Math.max(twelveMonthsAgoMs, lastSyncMs - INCREMENTAL_OVERLAP_MS)
        : twelveMonthsAgoMs;
      afterEpochSec = Math.max(0, Math.floor(overlapStartMs / 1000));
      windowStartMs = overlapStartMs;
    } else {
      afterEpochSec = twelveMonthsAgoEpochSec;
      windowStartMs = twelveMonthsAgoMs;
    }

    const fetchedRaw: StravaSummaryActivity[] = [];
    let hasMorePages = false;
    let pagesFetched = 0;

    for (let page = 1; page <= maxPages; page++) {
      const query = new URLSearchParams({
        per_page: String(PER_PAGE),
        page: String(page),
        after: String(afterEpochSec),
      });

      const stravaRes = await fetch(`${STRAVA_ACTIVITIES_URL}?${query.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${connection.access_token}`,
        },
      });

      if (stravaRes.status === 429) {
        throw new Error(
          'Strava-Anfragelimit erreicht. Bitte warte etwa 15 Minuten und synchronisiere dann erneut.'
        );
      }

      if (stravaRes.status === 401) {
        throw new Error(
          'Strava-Zugriff wurde widerrufen oder ist abgelaufen. Bitte verbinde Strava neu.'
        );
      }

      if (!stravaRes.ok) {
        console.error('[strava-sync-activities] Strava API HTTP-Fehler:', stravaRes.status);
        throw new Error(`Strava-Abruf fehlgeschlagen (HTTP ${stravaRes.status}).`);
      }

      const batch = (await stravaRes.json()) as StravaSummaryActivity[];
      if (!Array.isArray(batch)) {
        throw new Error('Unerwartetes Datenformat von der Strava API.');
      }

      pagesFetched = page;
      fetchedRaw.push(...batch);

      if (batch.length < PER_PAGE) {
        hasMorePages = false;
        break;
      }

      if (page === maxPages) {
        hasMorePages = true;
      }
    }

    const syncedAtIso = new Date().toISOString();
    const normalizedRows: NormalizedStravaActivityRow[] = [];

    for (const item of fetchedRaw) {
      const row = normalizeStravaActivity(user.id, item, syncedAtIso);
      if (!row) continue;

      // Doppelte Absicherung: Beim Erstimport niemals Aktivitaeten aelter als 12 Monate importieren
      const rowStartMs = new Date(row.start_date).getTime();
      if (effectiveMode === 'backfill' && rowStartMs < windowStartMs) {
        continue;
      }

      // Zusaetzlicher Datenschutz-Filter: Private Aktivitaeten nur bei erteiltem activity:read_all
      if (row.is_private && !connection.includes_private) {
        continue;
      }

      normalizedRows.push(row);
    }

    // Duplikatfreies Upsert ueber UNIQUE (user_id, strava_activity_id)
    for (const chunk of chunkArray(normalizedRows, 100)) {
      const { error: upsertError } = await adminClient
        .from('strava_activities')
        .upsert(chunk, { onConflict: 'user_id,strava_activity_id' });

      if (upsertError) {
        console.error('[strava-sync-activities] Activity-Upsert fehlgeschlagen:', upsertError.code);
        throw new Error('Importierte Strava-Aktivitaeten konnten nicht gespeichert werden.');
      }
    }

    // Betroffene Tage in Europe/Vienna in public.daily_health_metrics aggregieren
    // (Amazfit-Daten und snapshot_count bleiben vollstaendig unberuehrt)
    const affectedDates = Array.from(new Set(normalizedRows.map((row) => row.activity_date)));
    let updatedDatesCount = 0;

    if (affectedDates.length > 0) {
      const { data: rpcCount, error: rpcError } = await adminClient.rpc(
        'refresh_daily_strava_aggregates',
        {
          p_user_id: user.id,
          p_dates: affectedDates,
        }
      );

      if (rpcError) {
        console.error('[strava-sync-activities] Tagesaggregation fehlgeschlagen:', rpcError.code);
        throw new Error('Tagesaggregation fuer daily_health_metrics fehlgeschlagen.');
      }

      updatedDatesCount = typeof rpcCount === 'number' ? rpcCount : affectedDates.length;
    }

    // Exakte Gesamtanzahl der gespeicherten Strava-Aktivitaeten fuer diesen Benutzer
    const { count: totalCount } = await adminClient
      .from('strava_activities')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id);

    const totalActivityCount = typeof totalCount === 'number' ? totalCount : normalizedRows.length;

    await adminClient
      .from('strava_connection_status')
      .update({
        is_connected: true,
        last_sync_at: syncedAtIso,
        last_sync_status: 'success',
        last_sync_error: null,
        initial_backfill_done:
          Boolean(statusRow?.initial_backfill_done) ||
          (effectiveMode === 'backfill' && !hasMorePages),
        synced_activity_count: totalActivityCount,
      })
      .eq('user_id', user.id);

    return jsonResponse({
      mode: effectiveMode,
      windowStartIso: new Date(windowStartMs).toISOString(),
      pagesFetched,
      fetchedCount: fetchedRaw.length,
      upsertedCount: normalizedRows.length,
      totalActivityCount,
      updatedDatesCount,
      hasMorePages,
      syncedAt: syncedAtIso,
    });
  } catch (err) {
    const safeMessage =
      err instanceof Error ? err.message : 'Unbekannter Fehler bei der Strava-Synchronisierung.';

    console.error('[strava-sync-activities] Sync-Fehler:', safeMessage);

    await adminClient
      .from('strava_connection_status')
      .update({
        last_sync_status: 'error',
        last_sync_error: safeMessage.slice(0, 300),
      })
      .eq('user_id', user.id);

    return jsonResponse({ error: safeMessage }, 500);
  }
});
