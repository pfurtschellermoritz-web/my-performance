import AsyncStorage from '@react-native-async-storage/async-storage';

export type FitnessReferenceGroup = 'male' | 'female' | 'neutral';

export interface LocalFitnessProfile {
  birthDate: string | null; // YYYY-MM-DD (ausschliesslich lokal gespeichert, niemals an Supabase)
  referenceGroup: FitnessReferenceGroup;
  updatedAt: string;
}

const STORAGE_PREFIX = 'my_performance.fitness_profile.v1.';
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export const REFERENCE_GROUP_LABELS: Record<FitnessReferenceGroup, string> = {
  male: 'Männlich (HUNT3)',
  female: 'Weiblich (HUNT3)',
  neutral: 'Neutral (gemittelt)',
};

function buildStorageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId.trim()}`;
}

export function isValidReferenceGroup(value: unknown): value is FitnessReferenceGroup {
  return value === 'male' || value === 'female' || value === 'neutral';
}

/**
 * Validiert ein Geburtsdatum (JJJJ-MM-TT): kalendarisch gueltig, nicht in der Zukunft,
 * plausibles Alter zwischen 10 und 120 Jahren.
 */
export function validateBirthDate(
  rawDate: string,
  referenceDateIso: string
): { ok: true; value: string; ageYears: number } | { ok: false; error: string } {
  const trimmed = rawDate.trim();
  const match = ISO_DATE_REGEX.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: 'Bitte gib dein Geburtsdatum im Format JJJJ-MM-TT ein (z. B. 1991-05-14).',
    };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return { ok: false, error: 'Ungültiges Kalenderdatum.' };
  }

  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return { ok: false, error: 'Dieses Kalenderdatum existiert nicht.' };
  }

  if (trimmed > referenceDateIso) {
    return { ok: false, error: 'Das Geburtsdatum darf nicht in der Zukunft liegen.' };
  }

  const ageYears = calculateChronologicalAgeYears(trimmed, referenceDateIso);
  if (ageYears === null || ageYears < 10 || ageYears > 120) {
    return {
      ok: false,
      error: 'Bitte gib ein plausibles Geburtsdatum ein (Alter zwischen 10 und 120 Jahren).',
    };
  }

  return { ok: true, value: trimmed, ageYears };
}

/**
 * Berechnet das exakte chronologische Alter (ganze Jahre) zum Referenzdatum.
 */
export function calculateChronologicalAgeYears(
  birthDateIso: string | null | undefined,
  referenceDateIso: string
): number | null {
  if (!birthDateIso) return null;
  const bMatch = ISO_DATE_REGEX.exec(birthDateIso.trim());
  const rMatch = ISO_DATE_REGEX.exec(referenceDateIso.trim());
  if (!bMatch || !rMatch) return null;

  const by = Number(bMatch[1]);
  const bm = Number(bMatch[2]);
  const bd = Number(bMatch[3]);
  const ry = Number(rMatch[1]);
  const rm = Number(rMatch[2]);
  const rd = Number(rMatch[3]);

  let age = ry - by;
  if (rm < bm || (rm === bm && rd < bd)) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

/**
 * Laedt das lokale Fitness-Profil ausschliesslich aus AsyncStorage (getrennt pro Benutzer).
 * Es werden niemals personenbezogene Geburtsdaten an Supabase uebertragen.
 */
export async function loadLocalFitnessProfile(
  userId: string
): Promise<LocalFitnessProfile | null> {
  const cleanId = userId.trim();
  if (!cleanId) return null;

  try {
    const raw = await AsyncStorage.getItem(buildStorageKey(cleanId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalFitnessProfile>;
    const birthDate =
      typeof parsed.birthDate === 'string' && ISO_DATE_REGEX.test(parsed.birthDate)
        ? parsed.birthDate
        : null;
    const referenceGroup: FitnessReferenceGroup = isValidReferenceGroup(parsed.referenceGroup)
      ? parsed.referenceGroup
      : 'neutral';
    const updatedAt =
      typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString();

    return { birthDate, referenceGroup, updatedAt };
  } catch {
    return null;
  }
}

/**
 * Speichert das lokale Fitness-Profil ausschliesslich in AsyncStorage fuer den angemeldeten Benutzer.
 */
export async function saveLocalFitnessProfile(
  userId: string,
  input: {
    birthDate: string | null;
    referenceGroup: FitnessReferenceGroup;
  },
  referenceDateIso: string
): Promise<LocalFitnessProfile> {
  const cleanId = userId.trim();
  if (!cleanId) {
    throw new Error('Keine gültige Benutzer-ID für das lokale Profil vorhanden.');
  }

  let validatedBirthDate: string | null = null;
  if (input.birthDate !== null && input.birthDate.trim().length > 0) {
    const check = validateBirthDate(input.birthDate, referenceDateIso);
    if (!check.ok) {
      throw new Error(check.error);
    }
    validatedBirthDate = check.value;
  }

  const profile: LocalFitnessProfile = {
    birthDate: validatedBirthDate,
    referenceGroup: isValidReferenceGroup(input.referenceGroup)
      ? input.referenceGroup
      : 'neutral',
    updatedAt: new Date().toISOString(),
  };

  await AsyncStorage.setItem(buildStorageKey(cleanId), JSON.stringify(profile));
  return profile;
}

/**
 * Entfernt das lokale Fitness-Profil des Benutzers aus AsyncStorage.
 */
export async function clearLocalFitnessProfile(userId: string): Promise<void> {
  const cleanId = userId.trim();
  if (!cleanId) return;
  await AsyncStorage.removeItem(buildStorageKey(cleanId));
}
