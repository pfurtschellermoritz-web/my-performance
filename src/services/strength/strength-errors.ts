import { supabase } from '@/lib/supabase';
import {
  STRENGTH_EQUIPMENTS,
  STRENGTH_MUSCLE_GROUPS,
  STRENGTH_SET_TYPES,
  type StrengthEquipment,
  type StrengthErrorCode,
  type StrengthMuscleGroup,
  type StrengthSetType,
  type StrengthTemplateExerciseItem,
} from '@/types/strength';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export class StrengthServiceError extends Error {
  readonly code: StrengthErrorCode;
  readonly retryable: boolean;
  readonly cause?: unknown;

  constructor(
    code: StrengthErrorCode,
    message: string,
    options?: { retryable?: boolean; cause?: unknown }
  ) {
    super(message);
    this.name = 'StrengthServiceError';
    this.code = code;
    this.retryable = Boolean(options?.retryable);
    this.cause = options?.cause;
  }
}

export function isStrengthServiceError(error: unknown): error is StrengthServiceError {
  return error instanceof StrengthServiceError;
}

interface SupabaseLikeError {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
  status?: number;
}

function isNetworkFailureMessage(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('network request failed') ||
    lower.includes('failed to fetch') ||
    lower.includes('fetch failed') ||
    lower.includes('networkerror') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('timeout') ||
    lower.includes('aborted') ||
    lower.includes('offline')
  );
}

/**
 * Einheitliche Fehleruebersetzung fuer alle Krafttrainings-Services.
 * Wandelt Postgres-SQLSTATE-Codes, RLS-Ablehnungen und Netzwerkfehler in
 * verstaendliche deutsche Meldungen fuer die UI um.
 */
export function mapSupabaseStrengthError(
  error: unknown,
  fallbackMessage: string
): StrengthServiceError {
  if (isStrengthServiceError(error)) {
    return error;
  }

  const errObj = (error && typeof error === 'object' ? error : {}) as SupabaseLikeError;
  const code = typeof errObj.code === 'string' ? errObj.code : '';
  const rawMessage =
    typeof errObj.message === 'string'
      ? errObj.message
      : error instanceof Error
        ? error.message
        : '';
  const details = typeof errObj.details === 'string' ? errObj.details : '';
  const combined = `${rawMessage} ${details}`.toLowerCase();

  if (isNetworkFailureMessage(combined) || errObj.status === 0 || errObj.status === 503 || errObj.status === 504) {
    return new StrengthServiceError(
      'NETWORK_ERROR',
      'Netzwerkfehler: Verbindung zum Server fehlgeschlagen. Bitte prüfe deine Internetverbindung und versuche es erneut.',
      { retryable: true, cause: error }
    );
  }

  if (code === '23505') {
    if (
      combined.includes('uq_strength_workouts_user_strava_activity') ||
      combined.includes('strava_activity_id')
    ) {
      return new StrengthServiceError(
        'DUPLICATE_STRAVA_LINK',
        'Diese Strava-Aktivität ist bereits mit einem anderen Krafttraining verknüpft.',
        { cause: error }
      );
    }
    if (
      combined.includes('uq_strength_exercises_user_name') ||
      combined.includes('uq_strength_exercises_system_name')
    ) {
      return new StrengthServiceError(
        'DUPLICATE_NAME',
        'Eine Übung mit diesem Namen existiert in diesem Bereich bereits.',
        { cause: error }
      );
    }
    if (combined.includes('uq_strength_sets_workout_exercise_set')) {
      return new StrengthServiceError(
        'VALIDATION_ERROR',
        'Diese Satznummer existiert für diese Übung im Workout bereits.',
        { cause: error }
      );
    }
    return new StrengthServiceError(
      'VALIDATION_ERROR',
      'Ein identischer Eintrag existiert bereits.',
      { cause: error }
    );
  }

  if (code === '23503') {
    if (
      combined.includes('strength_sets') ||
      combined.includes('trainingsvorlage') ||
      combined.includes('strength_templates')
    ) {
      return new StrengthServiceError(
        'EXERCISE_IN_USE',
        'Diese Übung wird noch in mindestens einem Workout oder einer Trainingsvorlage verwendet und kann nicht gelöscht werden.',
        { cause: error }
      );
    }
    return new StrengthServiceError(
      'NOT_FOUND',
      'Ein verknüpfter Datensatz existiert nicht mehr.',
      { cause: error }
    );
  }

  if (code === '42501') {
    if (combined.includes('systemuebung') || combined.includes('systemübung')) {
      return new StrengthServiceError(
        'SYSTEM_EXERCISE_IMMUTABLE',
        'Systemübungen sind geschützt und können nicht verändert oder gelöscht werden.',
        { cause: error }
      );
    }
    return new StrengthServiceError(
      'FORBIDDEN',
      'Keine Berechtigung für diese Aktion.',
      { cause: error }
    );
  }

  if (code === '23514' || code === '22P02') {
    return new StrengthServiceError(
      'VALIDATION_ERROR',
      rawMessage.trim() || 'Ungültige Eingabedaten. Bitte prüfe deine Werte.',
      { cause: error }
    );
  }

  if (code === 'PGRST116') {
    return new StrengthServiceError(
      'NOT_FOUND',
      'Der angeforderte Eintrag wurde nicht gefunden.',
      { cause: error }
    );
  }

  return new StrengthServiceError(
    'UNKNOWN_ERROR',
    rawMessage.trim() || fallbackMessage,
    { cause: error }
  );
}

/**
 * Liefert die User-ID der aktiven Supabase-Sitzung (keine eigene Auth-Logik).
 */
export async function requireAuthenticatedUserId(): Promise<string> {
  try {
    if (typeof supabase.auth.getSession === 'function') {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        throw mapSupabaseStrengthError(
          sessionError,
          'Anmeldestatus konnte nicht geprüft werden.'
        );
      }
      const sessionUserId = sessionData?.session?.user?.id;
      if (sessionUserId) {
        return sessionUserId;
      }
    }

    const { data, error } = await supabase.auth.getUser();
    if (error) {
      throw mapSupabaseStrengthError(
        error,
        'Anmeldestatus konnte nicht geprüft werden.'
      );
    }
    if (!data?.user?.id) {
      throw new StrengthServiceError(
        'UNAUTHENTICATED',
        'Bitte melde dich an, um Krafttrainingsdaten zu speichern oder abzurufen.'
      );
    }
    return data.user.id;
  } catch (err) {
    if (isStrengthServiceError(err)) {
      throw err;
    }
    throw mapSupabaseStrengthError(
      err,
      'Anmeldestatus konnte nicht geprüft werden.'
    );
  }
}

// --- Reine Validierungs-Helfer ---

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function assertValidUuid(value: unknown, fieldLabel: string): string {
  if (!isValidUuid(value)) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      `${fieldLabel} ist ungültig.`
    );
  }
  return value.trim();
}

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  const match = ISO_DATE_REGEX.exec(trimmed);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

export function assertValidIsoDate(value: unknown, fieldLabel = 'Datum'): string {
  if (!isValidIsoDate(value)) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      `${fieldLabel} muss ein gültiges Datum im Format JJJJ-MM-TT sein.`
    );
  }
  return value.trim();
}

export function validateOptionalIsoTimestamp(
  value: string | null | undefined,
  fieldLabel = 'Startzeit'
): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    throw new StrengthServiceError('VALIDATION_ERROR', `${fieldLabel} ist ungültig.`);
  }
  const trimmed = value.trim();
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      `${fieldLabel} ist kein gültiger Zeitstempel.`
    );
  }
  return trimmed;
}

export function validateExerciseName(name: unknown): string {
  if (typeof name !== 'string') {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Bitte gib einen gültigen Übungsnamen ein.'
    );
  }
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 120) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Der Übungsname muss zwischen 2 und 120 Zeichen lang sein.'
    );
  }
  return trimmed;
}

export function validateMuscleGroup(value: unknown): StrengthMuscleGroup {
  if (
    typeof value !== 'string' ||
    !(STRENGTH_MUSCLE_GROUPS as readonly string[]).includes(value)
  ) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Ungültige Muskelgruppe ausgewählt.'
    );
  }
  return value as StrengthMuscleGroup;
}

export function validateEquipment(value: unknown): StrengthEquipment {
  if (
    typeof value !== 'string' ||
    !(STRENGTH_EQUIPMENTS as readonly string[]).includes(value)
  ) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Ungültiges Equipment ausgewählt.'
    );
  }
  return value as StrengthEquipment;
}

export function validateWorkoutTitle(title: unknown): string {
  if (typeof title !== 'string') {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Bitte gib einen Titel für das Krafttraining ein.'
    );
  }
  const trimmed = title.trim();
  if (trimmed.length < 1 || trimmed.length > 160) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Der Workout-Titel muss zwischen 1 und 160 Zeichen lang sein.'
    );
  }
  return trimmed;
}

export function validateDurationMin(value: number | null | undefined): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value <= 0 ||
    value > 600
  ) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Die Trainingsdauer muss eine ganze Zahl zwischen 1 und 600 Minuten sein.'
    );
  }
  return value;
}

export function validateSetType(value: unknown): StrengthSetType {
  if (value === undefined || value === null) {
    return 'normal';
  }
  if (
    typeof value !== 'string' ||
    !(STRENGTH_SET_TYPES as readonly string[]).includes(value)
  ) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Ungültiger Satztyp. Erlaubt sind: normal, warmup, dropset, failure.'
    );
  }
  return value as StrengthSetType;
}

export function validateReps(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value <= 0 ||
    value > 500
  ) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Wiederholungen müssen eine ganze Zahl zwischen 1 und 500 sein.'
    );
  }
  return value;
}

/**
 * Gewicht ist strikt optional: null/undefined bleiben null (kein kuenstliches 0 kg).
 */
export function validateWeightKg(value: number | null | undefined): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1000) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Das Gewicht muss zwischen 0 und 1000 kg liegen oder leer bleiben.'
    );
  }
  return Math.round(value * 100) / 100;
}

export function validateRpe(value: number | null | undefined): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > 10) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'RPE muss zwischen 1,0 und 10,0 liegen oder leer bleiben.'
    );
  }
  return Math.round(value * 10) / 10;
}

export function validatePositiveOrder(
  value: unknown,
  fieldLabel: string,
  maxValue: number
): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value <= 0 ||
    value > maxValue
  ) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      `${fieldLabel} muss eine ganze Zahl zwischen 1 und ${maxValue} sein.`
    );
  }
  return value;
}

export function validateOptionalNotes(
  value: string | null | undefined,
  maxLength: number,
  fieldLabel = 'Notizen'
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new StrengthServiceError('VALIDATION_ERROR', `${fieldLabel} sind ungültig.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > maxLength) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      `${fieldLabel} dürfen maximal ${maxLength} Zeichen lang sein.`
    );
  }
  return trimmed;
}

export function validateTemplateName(name: unknown): string {
  if (typeof name !== 'string') {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Bitte gib einen gültigen Vorlagennamen ein.'
    );
  }
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 120) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Der Vorlagenname muss zwischen 2 und 120 Zeichen lang sein.'
    );
  }
  return trimmed;
}

/**
 * Validiert und normalisiert `exercises_json` fuer `strength_templates`.
 * Garantiert gueltige UUIDs, positive Ziel-Saetze/-Wiederholungen und fortlaufende Reihenfolge.
 */
export function validateTemplateExercisesJson(
  rawItems: unknown
): StrengthTemplateExerciseItem[] {
  if (!Array.isArray(rawItems)) {
    throw new StrengthServiceError(
      'VALIDATION_ERROR',
      'Die Übungsliste der Vorlage muss ein Array sein.'
    );
  }

  const normalized: StrengthTemplateExerciseItem[] = [];
  const seenExerciseIds = new Set<string>();

  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    if (!item || typeof item !== 'object') {
      throw new StrengthServiceError(
        'VALIDATION_ERROR',
        `Ungültiger Eintrag an Position ${i + 1} in der Trainingsvorlage.`
      );
    }

    const record = item as Record<string, unknown>;
    const exerciseId = assertValidUuid(
      record.exerciseId,
      `Übungs-ID an Position ${i + 1}`
    );

    if (seenExerciseIds.has(exerciseId)) {
      throw new StrengthServiceError(
        'VALIDATION_ERROR',
        'Dieselbe Übung darf in einer Trainingsvorlage nicht doppelt vorkommen.'
      );
    }
    seenExerciseIds.add(exerciseId);

    const order =
      record.order === undefined
        ? i + 1
        : validatePositiveOrder(record.order, `Reihenfolge an Position ${i + 1}`, 200);

    const targetSets = validatePositiveOrder(
      record.targetSets,
      `Ziel-Sätze an Position ${i + 1}`,
      100
    );

    const targetReps = validatePositiveOrder(
      record.targetReps,
      `Ziel-Wiederholungen an Position ${i + 1}`,
      500
    );

    const notes = validateOptionalNotes(
      record.notes as string | null | undefined,
      300,
      `Übungsnotiz an Position ${i + 1}`
    );

    normalized.push({
      exerciseId,
      order,
      targetSets,
      targetReps,
      ...(notes !== null ? { notes } : {}),
    });
  }

  return normalized
    .sort((a, b) => a.order - b.order)
    .map((entry, idx) => ({
      ...entry,
      order: idx + 1,
    }));
}

/**
 * Toleranter Parser fuer bereits gespeicherte `exercises_json`-Werte beim Lesen.
 * Wirft bei beschaedigten Einzeleintraegen keinen Absturz, sondern filtert nur
 * strukturell unlesbare Zeilen sauber heraus.
 */
export function parseStoredTemplateExercisesJson(
  rawItems: unknown
): StrengthTemplateExerciseItem[] {
  if (!Array.isArray(rawItems)) {
    return [];
  }

  const result: StrengthTemplateExerciseItem[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (!isValidUuid(rec.exerciseId)) continue;

    const order =
      typeof rec.order === 'number' && Number.isInteger(rec.order) && rec.order > 0
        ? rec.order
        : i + 1;
    const targetSets =
      typeof rec.targetSets === 'number' && Number.isInteger(rec.targetSets) && rec.targetSets > 0
        ? Math.min(100, rec.targetSets)
        : 3;
    const targetReps =
      typeof rec.targetReps === 'number' && Number.isInteger(rec.targetReps) && rec.targetReps > 0
        ? Math.min(500, rec.targetReps)
        : 10;
    const notes =
      typeof rec.notes === 'string' && rec.notes.trim().length > 0
        ? rec.notes.trim().slice(0, 300)
        : undefined;

    result.push({
      exerciseId: rec.exerciseId.trim(),
      order,
      targetSets,
      targetReps,
      ...(notes ? { notes } : {}),
    });
  }

  return result.sort((a, b) => a.order - b.order);
}

/**
 * Hilfsfunktion fuer sichere numerische Konvertierung (Postgres numeric kommt teils als string).
 */
export function normalizeNumericField(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}
