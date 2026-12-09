import { supabase } from '@/lib/supabase';
import {
  shiftIsoDate,
  validateIsoDate,
  type ValidationResult,
} from '@/services/hrv-analytics';
import type { DailyRecoveryCheckIn } from '@/services/recovery-engine';
import { getTodayIsoVienna } from '@/services/strava';

export const RECOVERY_CHECKIN_TIMEZONE = 'Europe/Vienna';
export const RECOVERY_PAIN_AREA_MAX_LEN = 120;
export const RECOVERY_NOTES_MAX_LEN = 500;

export interface RecoveryCheckInRow {
  id: string;
  user_id: string;
  metric_date: string; // YYYY-MM-DD
  timezone: string;
  feeling_level: 1 | 2 | 3 | 4 | 5;
  soreness_level: 0 | 1 | 2 | 3;
  has_pain: boolean;
  pain_area: string | null;
  feels_sick: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface SaveRecoveryCheckInInput {
  metricDate: string; // YYYY-MM-DD
  feelingLevel: number; // 1 - 5
  sorenessLevel: number; // 0 - 3
  hasPain: boolean;
  painArea?: string | null;
  feelsSick: boolean;
  notes?: string | null;
}

export interface ValidatedRecoveryCheckInPayload {
  metric_date: string;
  timezone: string;
  feeling_level: 1 | 2 | 3 | 4 | 5;
  soreness_level: 0 | 1 | 2 | 3;
  has_pain: boolean;
  pain_area: string | null;
  feels_sick: boolean;
  notes: string | null;
}

export interface RecoveryCheckInFetchResult {
  rows: RecoveryCheckInRow[];
  migrationPending: boolean;
}

// --- Validierung ---

export function validateRecoveryCheckInInput(
  input: SaveRecoveryCheckInInput
): ValidationResult<ValidatedRecoveryCheckInPayload> {
  const dateCheck = validateIsoDate(input.metricDate);
  if (!dateCheck.ok || !dateCheck.value) {
    return { ok: false, error: dateCheck.error };
  }

  if (
    typeof input.feelingLevel !== 'number' ||
    !Number.isInteger(input.feelingLevel) ||
    input.feelingLevel < 1 ||
    input.feelingLevel > 5
  ) {
    return {
      ok: false,
      error: 'Das allgemeine Befinden muss zwischen 1 und 5 liegen.',
    };
  }

  if (
    typeof input.sorenessLevel !== 'number' ||
    !Number.isInteger(input.sorenessLevel) ||
    input.sorenessLevel < 0 ||
    input.sorenessLevel > 3
  ) {
    return {
      ok: false,
      error: 'Der Muskelkater-Wert muss zwischen 0 und 3 liegen.',
    };
  }

  if (typeof input.hasPain !== 'boolean' || typeof input.feelsSick !== 'boolean') {
    return {
      ok: false,
      error: 'Ungültige Angabe für Schmerzen oder Krankheitsgefühl.',
    };
  }

  const trimmedPainArea = input.painArea?.trim() ?? '';
  if (trimmedPainArea.length > RECOVERY_PAIN_AREA_MAX_LEN) {
    return {
      ok: false,
      error: `Die Körperregion darf maximal ${RECOVERY_PAIN_AREA_MAX_LEN} Zeichen lang sein.`,
    };
  }

  const trimmedNotes = input.notes?.trim() ?? '';
  if (trimmedNotes.length > RECOVERY_NOTES_MAX_LEN) {
    return {
      ok: false,
      error: `Die Notiz darf maximal ${RECOVERY_NOTES_MAX_LEN} Zeichen lang sein.`,
    };
  }

  return {
    ok: true,
    value: {
      metric_date: dateCheck.value,
      timezone: RECOVERY_CHECKIN_TIMEZONE,
      feeling_level: input.feelingLevel as 1 | 2 | 3 | 4 | 5,
      soreness_level: input.sorenessLevel as 0 | 1 | 2 | 3,
      has_pain: input.hasPain,
      // Körperregion nur speichern, wenn tatsächlich Schmerzen gemeldet wurden
      pain_area: input.hasPain && trimmedPainArea.length > 0 ? trimmedPainArea : null,
      feels_sick: input.feelsSick,
      notes: trimmedNotes.length > 0 ? trimmedNotes : null,
    },
  };
}

// --- Fehlerbehandlung & Auth ---

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('relation "public.recovery_checkins"') ||
    msg.includes('does not exist')
  );
}

function formatCheckInSupabaseError(
  error: { code?: string; message?: string } | null,
  fallback: string
): Error {
  if (!error) return new Error(fallback);
  if (isMissingTableError(error)) {
    return new Error(
      'Recovery-Check-in-Tabelle ist in Supabase noch nicht aktiviert (Migration 20261201230000_create_recovery_checkins.sql ausstehend).'
    );
  }
  if (error.code === '23505') {
    return new Error('Für diesen Tag existiert bereits ein Recovery Check-in.');
  }
  if (error.code === '42501') {
    return new Error('Kein Zugriff auf diesen Recovery Check-in (Benutzerberechtigung prüfen).');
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
    throw new Error('Bitte melde dich an, um Recovery Check-ins zu speichern oder abzurufen.');
  }
  return data.user.id;
}

// --- CRUD-Funktionen ---

/**
 * Laedt alle Recovery Check-ins des angemeldeten Benutzers fuer die letzten `days` Kalendertage.
 */
export async function fetchRecoveryCheckIns(days = 60): Promise<RecoveryCheckInFetchResult> {
  const userId = await requireAuthenticatedUserId();
  const todayIso = getTodayIsoVienna();
  const fromDate = shiftIsoDate(todayIso, -Math.max(7, days));

  const { data, error } = await supabase
    .from('recovery_checkins')
    .select('*')
    .eq('user_id', userId)
    .gte('metric_date', fromDate)
    .order('metric_date', { ascending: false });

  if (isMissingTableError(error)) {
    return { rows: [], migrationPending: true };
  }

  if (error) {
    throw formatCheckInSupabaseError(error, 'Recovery Check-ins konnten nicht geladen werden.');
  }

  return {
    rows: (data ?? []) as RecoveryCheckInRow[],
    migrationPending: false,
  };
}

/**
 * Laedt den Recovery Check-in des angemeldeten Benutzers fuer ein bestimmtes Datum.
 */
export async function fetchRecoveryCheckInForDate(
  metricDate: string
): Promise<RecoveryCheckInRow | null> {
  const userId = await requireAuthenticatedUserId();
  const dateCheck = validateIsoDate(metricDate);
  if (!dateCheck.ok || !dateCheck.value) {
    throw new Error(dateCheck.error);
  }

  const { data, error } = await supabase
    .from('recovery_checkins')
    .select('*')
    .eq('user_id', userId)
    .eq('metric_date', dateCheck.value)
    .maybeSingle();

  if (isMissingTableError(error)) {
    return null;
  }

  if (error) {
    throw formatCheckInSupabaseError(error, 'Recovery Check-in konnte nicht geladen werden.');
  }

  return (data as RecoveryCheckInRow | null) ?? null;
}

/**
 * Speichert oder aktualisiert den Recovery Check-in fuer einen Kalendertag (max. 1 je Tag).
 */
export async function saveRecoveryCheckIn(
  input: SaveRecoveryCheckInInput
): Promise<RecoveryCheckInRow> {
  const userId = await requireAuthenticatedUserId();
  const validation = validateRecoveryCheckInInput(input);
  if (!validation.ok || !validation.value) {
    throw new Error(validation.error);
  }

  const { data, error } = await supabase
    .from('recovery_checkins')
    .upsert(
      {
        user_id: userId,
        ...validation.value,
      },
      { onConflict: 'user_id,metric_date' }
    )
    .select('*')
    .single();

  if (error || !data) {
    throw formatCheckInSupabaseError(error, 'Recovery Check-in konnte nicht gespeichert werden.');
  }

  return data as RecoveryCheckInRow;
}

/**
 * Bearbeitet einen bestehenden Recovery Check-in explizit ueber seine ID (streng benutzergebunden).
 */
export async function updateRecoveryCheckIn(
  checkInId: string,
  input: SaveRecoveryCheckInInput
): Promise<RecoveryCheckInRow> {
  const userId = await requireAuthenticatedUserId();
  const validation = validateRecoveryCheckInInput(input);
  if (!validation.ok || !validation.value) {
    throw new Error(validation.error);
  }

  const { data, error } = await supabase
    .from('recovery_checkins')
    .update(validation.value)
    .eq('id', checkInId)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (error || !data) {
    throw formatCheckInSupabaseError(
      error,
      'Recovery Check-in konnte nicht aktualisiert werden.'
    );
  }

  return data as RecoveryCheckInRow;
}

/**
 * Loescht einen eigenen Recovery Check-in.
 */
export async function deleteRecoveryCheckIn(checkInId: string): Promise<void> {
  const userId = await requireAuthenticatedUserId();

  const { error } = await supabase
    .from('recovery_checkins')
    .delete()
    .eq('id', checkInId)
    .eq('user_id', userId);

  if (error) {
    throw formatCheckInSupabaseError(error, 'Recovery Check-in konnte nicht gelöscht werden.');
  }
}

// --- Uebergabe an recovery-engine.ts ---

export function mapCheckInRowToEngineInput(row: RecoveryCheckInRow): DailyRecoveryCheckIn {
  return {
    metricDate: row.metric_date,
    feelingLevel: row.feeling_level,
    sorenessLevel: row.soreness_level,
    hasPain: row.has_pain,
    painArea: row.pain_area,
    feelsSick: row.feels_sick,
    notes: row.notes,
  };
}

export function indexCheckInsByDate(
  rows: RecoveryCheckInRow[]
): Record<string, DailyRecoveryCheckIn> {
  const indexed: Record<string, DailyRecoveryCheckIn> = {};
  for (const row of rows) {
    indexed[row.metric_date] = mapCheckInRowToEngineInput(row);
  }
  return indexed;
}

// --- Deutsche Anzeige-Helfer & 7-Tage-Historie ---

export const FEELING_LEVEL_LABELS: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'Sehr schlecht',
  2: 'Schlecht',
  3: 'Mittelmäßig',
  4: 'Gut',
  5: 'Sehr gut',
};

export const SORENESS_LEVEL_LABELS: Record<0 | 1 | 2 | 3, string> = {
  0: 'Kein Muskelkater',
  1: 'Leicht',
  2: 'Mittel',
  3: 'Stark',
};

export interface CheckInHistoryDayItem {
  metricDate: string; // YYYY-MM-DD
  isToday: boolean;
  entry: RecoveryCheckInRow | null;
  statusLabel: string; // z. B. "Gut", "Schmerzen", "Krank", oder "Keine Angabe"
}

/**
 * Erzeugt eine kompakte 7-Tage-Liste (neuester Tag zuerst).
 * Fehlende Check-ins werden ausdruecklich als null / "Keine Angabe" markiert –
 * niemals als 0 oder positives Befinden.
 */
export function buildRecentCheckInHistory(
  rows: RecoveryCheckInRow[],
  todayIso: string = getTodayIsoVienna(),
  days = 7
): CheckInHistoryDayItem[] {
  const byDate = new Map<string, RecoveryCheckInRow>();
  for (const row of rows) {
    byDate.set(row.metric_date, row);
  }

  const list: CheckInHistoryDayItem[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const metricDate = shiftIsoDate(todayIso, -offset);
    const entry = byDate.get(metricDate) ?? null;

    let statusLabel = 'Keine Angabe';
    if (entry) {
      if (entry.feels_sick) {
        statusLabel = 'Krankheitsgefühl';
      } else if (entry.has_pain) {
        statusLabel = entry.pain_area ? `Schmerzen (${entry.pain_area})` : 'Schmerzen';
      } else {
        statusLabel = FEELING_LEVEL_LABELS[entry.feeling_level];
      }
    }

    list.push({
      metricDate,
      isToday: offset === 0,
      entry,
      statusLabel,
    });
  }

  return list;
}
