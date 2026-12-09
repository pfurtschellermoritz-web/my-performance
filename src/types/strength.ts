import type { StravaActivityRow } from '@/services/strava';

// --- Datenbank-Enums (1:1 zu Migration 20261208151000_create_hybrid_strength_training.sql) ---

export type StrengthMuscleGroup =
  | 'chest'
  | 'back'
  | 'shoulders'
  | 'arms'
  | 'legs'
  | 'glutes'
  | 'core'
  | 'full_body';

export type StrengthEquipment =
  | 'barbell'
  | 'dumbbell'
  | 'machine'
  | 'cable'
  | 'bodyweight'
  | 'kettlebell'
  | 'other';

export type StrengthWorkoutSource = 'manual' | 'strava' | 'strava_detached';

export type StrengthSetType = 'normal' | 'warmup' | 'dropset' | 'failure';

export const STRENGTH_MUSCLE_GROUPS: readonly StrengthMuscleGroup[] = [
  'chest',
  'back',
  'shoulders',
  'arms',
  'legs',
  'glutes',
  'core',
  'full_body',
] as const;

export const STRENGTH_EQUIPMENTS: readonly StrengthEquipment[] = [
  'barbell',
  'dumbbell',
  'machine',
  'cable',
  'bodyweight',
  'kettlebell',
  'other',
] as const;

export const STRENGTH_WORKOUT_SOURCES: readonly StrengthWorkoutSource[] = [
  'manual',
  'strava',
  'strava_detached',
] as const;

export const STRENGTH_SET_TYPES: readonly StrengthSetType[] = [
  'normal',
  'warmup',
  'dropset',
  'failure',
] as const;

// --- Fehlercodes ---

export type StrengthErrorCode =
  | 'UNAUTHENTICATED'
  | 'VALIDATION_ERROR'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'DUPLICATE_NAME'
  | 'DUPLICATE_STRAVA_LINK'
  | 'EXERCISE_IN_USE'
  | 'SYSTEM_EXERCISE_IMMUTABLE'
  | 'NETWORK_ERROR'
  | 'UNKNOWN_ERROR';

// --- Tabellenzeilen ---

export interface StrengthExerciseRow {
  id: string;
  user_id: string | null;
  is_system: boolean;
  name: string;
  muscle_group: StrengthMuscleGroup;
  equipment: StrengthEquipment;
  is_bodyweight: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface StrengthTemplateExerciseItem {
  exerciseId: string;
  order: number;
  targetSets: number;
  targetReps: number;
  notes?: string | null;
}

export interface StrengthTemplateRow {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  exercises_json: StrengthTemplateExerciseItem[];
  created_at: string;
  updated_at: string;
}

export interface StrengthWorkoutRow {
  id: string;
  user_id: string;
  source: StrengthWorkoutSource;
  strava_activity_id: string | null;
  template_id: string | null;
  title: string;
  workout_date: string; // YYYY-MM-DD
  started_at: string | null;
  duration_min: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface StrengthSetRow {
  id: string;
  workout_id: string;
  user_id: string;
  exercise_id: string;
  exercise_order: number;
  set_number: number;
  set_type: StrengthSetType;
  reps: number;
  weight_kg: number | null;
  rpe: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

// --- Eingabe-DTOs ---

export interface ExerciseFilterOptions {
  muscleGroup?: StrengthMuscleGroup | 'all';
  equipment?: StrengthEquipment | 'all';
  scope?: 'all' | 'system' | 'custom';
  searchQuery?: string;
}

export interface CreateCustomExerciseInput {
  name: string;
  muscleGroup: StrengthMuscleGroup;
  equipment: StrengthEquipment;
  isBodyweight?: boolean;
  notes?: string | null;
}

export interface UpdateCustomExerciseInput {
  name?: string;
  muscleGroup?: StrengthMuscleGroup;
  equipment?: StrengthEquipment;
  isBodyweight?: boolean;
  notes?: string | null;
}

export interface CreateManualWorkoutInput {
  title: string;
  workoutDate: string; // YYYY-MM-DD
  startedAt?: string | null;
  durationMin?: number | null;
  notes?: string | null;
  templateId?: string | null;
}

export interface CreateStravaWorkoutOverrides {
  title?: string;
  workoutDate?: string;
  startedAt?: string | null;
  durationMin?: number | null;
  notes?: string | null;
  templateId?: string | null;
}

export interface UpdateStrengthWorkoutInput {
  title?: string;
  workoutDate?: string;
  startedAt?: string | null;
  durationMin?: number | null;
  notes?: string | null;
}

export interface WorkoutFilterOptions {
  fromDate?: string; // YYYY-MM-DD (inklusive)
  toDate?: string; // YYYY-MM-DD (inklusive)
  source?: StrengthWorkoutSource | 'all';
  limit?: number;
}

export interface StrengthSetInput {
  reps: number;
  /** NULL bedeutet: kein Gewicht eingetragen (z. B. bei Koerpergewichtsuebungen). */
  weightKg?: number | null;
  setType?: StrengthSetType;
  /** Optionale RPE zwischen 1.0 und 10.0. */
  rpe?: number | null;
  notes?: string | null;
}

export interface AddSetToWorkoutInput extends StrengthSetInput {
  workoutId: string;
  exerciseId: string;
  exerciseOrder?: number;
  setNumber?: number;
}

export interface UpdateStrengthSetInput {
  reps?: number;
  weightKg?: number | null;
  setType?: StrengthSetType;
  rpe?: number | null;
  notes?: string | null;
  exerciseOrder?: number;
}

export interface CreateStrengthTemplateInput {
  name: string;
  description?: string | null;
  exercises: StrengthTemplateExerciseItem[];
}

export interface UpdateStrengthTemplateInput {
  name?: string;
  description?: string | null;
  exercises?: StrengthTemplateExerciseItem[];
}

// --- Angereicherte Domain-Modelle ---

export interface StrengthWorkoutExerciseGroup {
  exerciseId: string;
  exerciseOrder: number;
  exercise: StrengthExerciseRow | null;
  /** true, wenn die referenzierte Uebung nicht im Katalog gefunden wurde (kein stiller Datenverlust). */
  isMissingExercise: boolean;
  sets: StrengthSetRow[];
}

export interface StrengthWorkoutWithSets {
  workout: StrengthWorkoutRow;
  sets: StrengthSetRow[];
  exercises: StrengthWorkoutExerciseGroup[];
}

export interface ResolvedTemplateExerciseItem extends StrengthTemplateExerciseItem {
  exercise: StrengthExerciseRow | null;
  isMissingExercise: boolean;
}

export interface ResolvedStrengthTemplatePlan {
  template: StrengthTemplateRow;
  items: ResolvedTemplateExerciseItem[];
  missingExerciseIds: string[];
}

// --- Strava-Hybrid-Merge-Modelle ---

export type MergedStrengthOrigin =
  | 'strava_only'
  | 'strava_enriched'
  | 'manual_linked_strava'
  | 'manual_only'
  | 'strava_detached';

export interface MergedStrengthEntry {
  /** Eindeutige Listen-ID: Workout-UUID oder `strava:<activity.id>`. */
  id: string;
  origin: MergedStrengthOrigin;
  displayTitle: string;
  date: string; // YYYY-MM-DD
  startedAt: string | null;
  sortTimestampMs: number;
  durationMin: number | null;
  hasStravaActivity: boolean;
  hasStrengthWorkout: boolean;
  /** Fall A: Strava-Aktivitaet ohne eigene Uebungsdetails -> Details ergaenzbar. */
  canAddStrengthDetails: boolean;
  /** Fall B: Manuelles Workout ohne Strava -> spaeter manuell verknuepfbar. */
  canLinkToStrava: boolean;
  stravaActivity: StravaActivityRow | null;
  strengthWorkout: StrengthWorkoutRow | null;
}

export interface StravaLinkCandidate {
  activity: StravaActivityRow;
  dayDifference: number;
  sameDay: boolean;
}

export interface MergeStrengthOptions {
  /** Standardmaessig false: nur Strava-Aktivitaeten mit activity_category === 'strength'. */
  includeAllStravaCategories?: boolean;
}

// --- Deutsche Anzeige-Labels ---

export const MUSCLE_GROUP_LABELS: Record<StrengthMuscleGroup, string> = {
  chest: 'Brust',
  back: 'Rücken',
  shoulders: 'Schultern',
  arms: 'Arme',
  legs: 'Beine',
  glutes: 'Gesäß',
  core: 'Core',
  full_body: 'Ganzkörper',
};

export const EQUIPMENT_LABELS: Record<StrengthEquipment, string> = {
  barbell: 'Langhantel',
  dumbbell: 'Kurzhantel',
  machine: 'Maschine',
  cable: 'Kabelzug',
  bodyweight: 'Körpergewicht',
  kettlebell: 'Kettlebell',
  other: 'Sonstiges',
};

export const SET_TYPE_LABELS: Record<StrengthSetType, string> = {
  normal: 'Arbeitssatz',
  warmup: 'Aufwärmsatz',
  dropset: 'Dropset',
  failure: 'Bis Muskelversagen',
};

export const WORKOUT_SOURCE_LABELS: Record<StrengthWorkoutSource, string> = {
  manual: 'Manuell',
  strava: 'Strava',
  strava_detached: 'Strava (getrennt)',
};

export const MERGED_ORIGIN_LABELS: Record<MergedStrengthOrigin, string> = {
  strava_only: 'Strava',
  strava_enriched: 'Strava + Übungen',
  manual_linked_strava: 'Manuell + Strava',
  manual_only: 'Manuell',
  strava_detached: 'Erhalten (Strava entfernt)',
};
