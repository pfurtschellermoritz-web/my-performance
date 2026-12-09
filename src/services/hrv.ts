import { supabase } from '@/lib/supabase';
import {
  HRV_DEFAULT_SOURCE,
  shiftIsoDate,
  validateHrvSource,
  validateHrvValue,
  validateIsoDate,
  validateTimeHHMM,
  type HrvDailyEntryRow,
  type HrvDataset,
  type HrvMeasurementRow,
} from '@/services/hrv-analytics';
import { getTodayIsoVienna } from '@/services/strava';

export interface SaveHrvDailyEntryInput {
  metricDate: string; // YYYY-MM-DD
  rmssdMs: string | number;
  source?: string;
  notes?: string | null;
}

export interface SaveHrvMeasurementInput {
  metricDate: string; // YYYY-MM-DD
  measuredTime: string; // HH:MM
  rmssdMs: string | number;
  source?: string;
  notes?: string | null;
}

export interface HrvFetchResult extends HrvDataset {
  migrationPending?: boolean;
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('relation "public.hrv_') ||
    msg.includes('does not exist')
  );
}

function formatHrvSupabaseError(
  error: { code?: string; message?: string } | null,
  fallback: string
): Error {
  if (!error) return new Error(fallback);
  if (isMissingTableError(error)) {
    return new Error(
      'HRV-Datenbanktabellen sind in Supabase noch nicht aktiviert (Migration 20261201220000_create_hrv_module.sql ausstehend).'
    );
  }
  if (error.code === '23505') {
    return new Error(
      'Für diesen Zeitpunkt bzw. Tag existiert bereits ein HRV-Eintrag. Bitte bearbeite den bestehenden Wert oder wähle eine andere Uhrzeit.'
    );
  }
  if (error.code === '42501') {
    return new Error('Kein Zugriff auf diese HRV-Daten (Benutzerberechtigung prüfen).');
  }
  return new Error(error.message || fallback);
}

async function requireAuthenticatedUserId(): Promise<string> {
  // Zuerst lokale Session pruefen (vermeidet redundante /auth/v1/user-Netzwerkaufrufe bei parallelen Refreshes)
  if (typeof supabase.auth.getSession === 'function') {
    const { data: sessionData } = await supabase.auth.getSession();
    const sessionUserId = sessionData?.session?.user?.id;
    if (sessionUserId) {
      return sessionUserId;
    }
  }
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user?.id) {
    throw new Error('Bitte melde dich an, um HRV-Daten zu speichern oder abzurufen.');
  }
  return data.user.id;
}

/**
 * Laedt alle HRV-Tageswerte und Einzelmessungen des angemeldeten Benutzers
 * fuer die letzten `days` Kalendertage (Standard: 120 Tage fuer 90T-Verlauf + 30T-Baseline).
 */
export async function fetchHrvDataset(days = 120): Promise<HrvFetchResult> {
  const userId = await requireAuthenticatedUserId();
  const todayIso = getTodayIsoVienna();
  const fromDate = shiftIsoDate(todayIso, -Math.max(30, days));

  const [dailyRes, measRes] = await Promise.all([
    supabase
      .from('hrv_daily_entries')
      .select('*')
      .eq('user_id', userId)
      .gte('metric_date', fromDate)
      .order('metric_date', { ascending: false }),
    supabase
      .from('hrv_measurements')
      .select('*')
      .eq('user_id', userId)
      .gte('metric_date', fromDate)
      .order('metric_date', { ascending: false })
      .order('measured_time', { ascending: true }),
  ]);

  if (isMissingTableError(dailyRes.error) || isMissingTableError(measRes.error)) {
    return {
      dailyEntries: [],
      measurements: [],
      migrationPending: true,
    };
  }

  if (dailyRes.error) {
    throw formatHrvSupabaseError(dailyRes.error, 'HRV-Tageswerte konnten nicht geladen werden.');
  }
  if (measRes.error) {
    throw formatHrvSupabaseError(
      measRes.error,
      'HRV-Einzelmessungen konnten nicht geladen werden.'
    );
  }

  return {
    dailyEntries: (dailyRes.data ?? []).map((row) => ({
      ...(row as HrvDailyEntryRow),
      rmssd_ms: Number((row as HrvDailyEntryRow).rmssd_ms),
    })),
    measurements: (measRes.data ?? []).map((row) => ({
      ...(row as HrvMeasurementRow),
      rmssd_ms: Number((row as HrvMeasurementRow).rmssd_ms),
    })),
    migrationPending: false,
  };
}

/**
 * Modus A: Speichert oder aktualisiert einen HRV-Tageswert fuer ein Datum.
 * Bestehende Einzelmessungen dieses Tages bleiben vollstaendig unberuehrt.
 */
export async function saveHrvDailyEntry(
  input: SaveHrvDailyEntryInput
): Promise<HrvDailyEntryRow> {
  const userId = await requireAuthenticatedUserId();

  const dateCheck = validateIsoDate(input.metricDate);
  if (!dateCheck.ok || !dateCheck.value) {
    throw new Error(dateCheck.error);
  }
  const valueCheck = validateHrvValue(input.rmssdMs);
  if (!valueCheck.ok || valueCheck.value === undefined) {
    throw new Error(valueCheck.error);
  }
  const sourceCheck = validateHrvSource(input.source);
  if (!sourceCheck.ok || !sourceCheck.value) {
    throw new Error(sourceCheck.error);
  }

  const { data, error } = await supabase
    .from('hrv_daily_entries')
    .upsert(
      {
        user_id: userId,
        metric_date: dateCheck.value,
        rmssd_ms: valueCheck.value,
        source: sourceCheck.value || HRV_DEFAULT_SOURCE,
        entry_mode: 'manual_daily',
        notes: input.notes?.trim() ? input.notes.trim().slice(0, 300) : null,
      },
      { onConflict: 'user_id,metric_date' }
    )
    .select('*')
    .single();

  if (error || !data) {
    throw formatHrvSupabaseError(error, 'HRV-Tageswert konnte nicht gespeichert werden.');
  }

  return {
    ...(data as HrvDailyEntryRow),
    rmssd_ms: Number((data as HrvDailyEntryRow).rmssd_ms),
  };
}

export async function deleteHrvDailyEntry(entryId: string): Promise<void> {
  const userId = await requireAuthenticatedUserId();

  const { error } = await supabase
    .from('hrv_daily_entries')
    .delete()
    .eq('id', entryId)
    .eq('user_id', userId);

  if (error) {
    throw formatHrvSupabaseError(error, 'HRV-Tageswert konnte nicht gelöscht werden.');
  }
}

/**
 * Modus B: Speichert eine oder mehrere HRV-Einzelmessungen mit Datum und Uhrzeit.
 * Ueberschreibt niemals einen manuell eingetragenen Tageswert.
 */
export async function saveHrvMeasurements(
  inputs: SaveHrvMeasurementInput[]
): Promise<HrvMeasurementRow[]> {
  const userId = await requireAuthenticatedUserId();

  if (inputs.length === 0) {
    throw new Error('Bitte mindestens eine HRV-Einzelmessung eintragen.');
  }

  const seenKeys = new Set<string>();
  const payload = inputs.map((item, idx) => {
    const dateCheck = validateIsoDate(item.metricDate);
    if (!dateCheck.ok || !dateCheck.value) {
      throw new Error(`Messung ${idx + 1}: ${dateCheck.error}`);
    }
    const timeCheck = validateTimeHHMM(item.measuredTime);
    if (!timeCheck.ok || !timeCheck.value) {
      throw new Error(`Messung ${idx + 1}: ${timeCheck.error}`);
    }
    const valueCheck = validateHrvValue(item.rmssdMs);
    if (!valueCheck.ok || valueCheck.value === undefined) {
      throw new Error(`Messung ${idx + 1}: ${valueCheck.error}`);
    }
    const sourceCheck = validateHrvSource(item.source);
    if (!sourceCheck.ok || !sourceCheck.value) {
      throw new Error(`Messung ${idx + 1}: ${sourceCheck.error}`);
    }

    const dedupeKey = `${dateCheck.value}_${timeCheck.value}`;
    if (seenKeys.has(dedupeKey)) {
      throw new Error(
        `Doppelte Uhrzeit ${timeCheck.value} am ${dateCheck.value}. Bitte unterschiedliche Uhrzeiten angeben.`
      );
    }
    seenKeys.add(dedupeKey);

    return {
      user_id: userId,
      metric_date: dateCheck.value,
      measured_time: `${timeCheck.value}:00`,
      rmssd_ms: valueCheck.value,
      source: sourceCheck.value || HRV_DEFAULT_SOURCE,
      entry_mode: 'manual_measurement' as const,
      notes: item.notes?.trim() ? item.notes.trim().slice(0, 300) : null,
    };
  });

  const { data, error } = await supabase
    .from('hrv_measurements')
    .insert(payload)
    .select('*');

  if (error || !data) {
    throw formatHrvSupabaseError(
      error,
      'HRV-Einzelmessungen konnten nicht gespeichert werden.'
    );
  }

  return (data as HrvMeasurementRow[]).map((row) => ({
    ...row,
    rmssd_ms: Number(row.rmssd_ms),
  }));
}

export async function updateHrvMeasurement(
  measurementId: string,
  input: SaveHrvMeasurementInput
): Promise<HrvMeasurementRow> {
  const userId = await requireAuthenticatedUserId();

  const dateCheck = validateIsoDate(input.metricDate);
  if (!dateCheck.ok || !dateCheck.value) {
    throw new Error(dateCheck.error);
  }
  const timeCheck = validateTimeHHMM(input.measuredTime);
  if (!timeCheck.ok || !timeCheck.value) {
    throw new Error(timeCheck.error);
  }
  const valueCheck = validateHrvValue(input.rmssdMs);
  if (!valueCheck.ok || valueCheck.value === undefined) {
    throw new Error(valueCheck.error);
  }
  const sourceCheck = validateHrvSource(input.source);
  if (!sourceCheck.ok || !sourceCheck.value) {
    throw new Error(sourceCheck.error);
  }

  const { data, error } = await supabase
    .from('hrv_measurements')
    .update({
      metric_date: dateCheck.value,
      measured_time: `${timeCheck.value}:00`,
      rmssd_ms: valueCheck.value,
      source: sourceCheck.value || HRV_DEFAULT_SOURCE,
      notes: input.notes?.trim() ? input.notes.trim().slice(0, 300) : null,
    })
    .eq('id', measurementId)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (error || !data) {
    throw formatHrvSupabaseError(
      error,
      'HRV-Einzelmessung konnte nicht aktualisiert werden.'
    );
  }

  return {
    ...(data as HrvMeasurementRow),
    rmssd_ms: Number((data as HrvMeasurementRow).rmssd_ms),
  };
}

export async function deleteHrvMeasurement(measurementId: string): Promise<void> {
  const userId = await requireAuthenticatedUserId();

  const { error } = await supabase
    .from('hrv_measurements')
    .delete()
    .eq('id', measurementId)
    .eq('user_id', userId);

  if (error) {
    throw formatHrvSupabaseError(error, 'HRV-Einzelmessung konnte nicht gelöscht werden.');
  }
}

export function getCurrentTimeHHMMVienna(): string {
  const now = new Date();
  try {
    const parts = new Intl.DateTimeFormat('de-AT', {
      timeZone: 'Europe/Vienna',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '07';
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
    return `${hh}:${mm}`;
  } catch {
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }
}
