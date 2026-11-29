import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  ensureFreshStravaConnection,
  normalizeStravaActivity,
  type NormalizedStravaActivityRow,
  type StravaSummaryActivity,
} from '../_shared/strava.ts';

const STRAVA_ACTIVITIES_URL = 'https://www.strava.com/api/v3/athlete/activities';
const PER_PAGE = 100;
const MAX_EXTENDED_PAGES = 2;

export interface ExtendedStravaLookbackResult {
  attempted: boolean;
  afterDateIso: string | null;
  fetchedCount: number;
  upsertedCount: number;
  error: string | null;
}

/**
 * Gezielter, von `strava-sync-activities` vollstaendig getrennter Nachpruefungs-Abruf
 * fuer verspaetet hochgeladene Strava-Aktivitaeten (> 7 Tage Ueberlappungspuffer).
 *
 * WICHTIG:
 * - Veraendert NICHT `strava_connection_status.last_sync_at` oder `last_sync_status`,
 *   damit die bestehende 30-Minuten-Auto-Sync-Logik der App unberuehrt bleibt.
 * - Fehler werden kontrolliert abgefangen, sodass die Evaluierung auch bei einem
 *   Strava-Rate-Limit sicher mit bereits gespeicherten Daten weiterarbeiten kann.
 */
export async function runExtendedStravaLookback(params: {
  adminClient: SupabaseClient;
  userId: string;
  afterDateIso: string;
  fetchFn?: typeof fetch;
}): Promise<ExtendedStravaLookbackResult> {
  const { adminClient, userId, afterDateIso } = params;
  const fetchImpl = params.fetchFn ?? fetch;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(afterDateIso)) {
    return {
      attempted: false,
      afterDateIso: null,
      fetchedCount: 0,
      upsertedCount: 0,
      error: 'Ungueltiges afterDate-Format fuer erweiterten Strava-Abruf.',
    };
  }

  try {
    const connection = await ensureFreshStravaConnection(adminClient, userId);

    const [y, m, d] = afterDateIso.split('-').map(Number);
    // Start um 00:00 UTC des afterDateIso (inkl. 1 Tag Sicherheitsvorlauf gegen Zeitzonengrenzen)
    const afterMs = Date.UTC(y, (m || 1) - 1, d || 1, 0, 0, 0);
    const afterEpochSec = Math.max(0, Math.floor(afterMs / 1000));

    const fetchedRaw: StravaSummaryActivity[] = [];
    for (let page = 1; page <= MAX_EXTENDED_PAGES; page++) {
      const query = new URLSearchParams({
        per_page: String(PER_PAGE),
        page: String(page),
        after: String(afterEpochSec),
      });

      const res = await fetchImpl(`${STRAVA_ACTIVITIES_URL}?${query.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${connection.access_token}`,
        },
      });

      if (res.status === 429) {
        return {
          attempted: true,
          afterDateIso,
          fetchedCount: fetchedRaw.length,
          upsertedCount: 0,
          error: 'Strava-Anfragelimit beim erweiterten Lookback erreicht (HTTP 429).',
        };
      }

      if (!res.ok) {
        console.error('[running-coach-evaluate] Erweiterter Strava-Abruf HTTP-Fehler:', res.status);
        return {
          attempted: true,
          afterDateIso,
          fetchedCount: fetchedRaw.length,
          upsertedCount: 0,
          error: `Erweiterter Strava-Abruf fehlgeschlagen (HTTP ${res.status}).`,
        };
      }

      const batch = (await res.json()) as StravaSummaryActivity[];
      if (!Array.isArray(batch)) {
        break;
      }
      fetchedRaw.push(...batch);
      if (batch.length < PER_PAGE) {
        break;
      }
    }

    const syncedAtIso = new Date().toISOString();
    const normalizedRows: NormalizedStravaActivityRow[] = [];
    for (const item of fetchedRaw) {
      const row = normalizeStravaActivity(userId, item, syncedAtIso);
      if (!row) continue;
      if (row.is_private && !connection.includes_private) continue;
      normalizedRows.push(row);
    }

    if (normalizedRows.length > 0) {
      const { error: upsertError } = await adminClient
        .from('strava_activities')
        .upsert(normalizedRows, { onConflict: 'user_id,strava_activity_id' });

      if (upsertError) {
        console.error('[running-coach-evaluate] Late-Sync Activity-Upsert Fehler:', upsertError.code);
        return {
          attempted: true,
          afterDateIso,
          fetchedCount: fetchedRaw.length,
          upsertedCount: 0,
          error: 'Nachgeladene Strava-Aktivitaeten konnten nicht gespeichert werden.',
        };
      }

      const affectedDates = Array.from(new Set(normalizedRows.map((r) => r.activity_date)));
      if (affectedDates.length > 0) {
        const { error: rpcError } = await adminClient.rpc('refresh_daily_strava_aggregates', {
          p_user_id: userId,
          p_dates: affectedDates,
        });
        if (rpcError) {
          console.warn(
            '[running-coach-evaluate] Tagesaggregation beim Late-Lookback fehlgeschlagen:',
            rpcError.code
          );
        }
      }
    }

    return {
      attempted: true,
      afterDateIso,
      fetchedCount: fetchedRaw.length,
      upsertedCount: normalizedRows.length,
      error: null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unbekannter Fehler beim erweiterten Strava-Abruf.';
    console.warn('[running-coach-evaluate] Erweiterter Strava-Lookback nicht moeglich:', msg);
    return {
      attempted: true,
      afterDateIso,
      fetchedCount: 0,
      upsertedCount: 0,
      error: msg,
    };
  }
}
