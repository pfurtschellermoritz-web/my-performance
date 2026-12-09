-- ============================================================================
-- My Performance 2.0 – Phase 3, AP 3.1: Hybrid Strength Training
-- Projekt: my-performance (Expo App + Supabase)
--
-- WICHTIG (streng additiv):
-- - Bestehende Tabellen (insbesondere public.strava_activities,
--   public.strava_activity_details, public.daily_health_metrics, Marathonplan-,
--   HRV- und Recovery-Tabellen) sowie bestehende Daten und Funktionen bleiben
--   vollstaendig unveraendert.
-- - Vier neue Tabellen:
--   1. public.strength_exercises  (Systemuebungen + eigene Uebungen)
--   2. public.strength_templates  (eigene Trainingsvorlagen)
--   3. public.strength_workouts   (Hybrid: manual, strava, strava_detached)
--   4. public.strength_sets       (Saetze mit Gewicht, Wdh., Typ & RPE)
-- - Striktes RLS auf allen vier Tabellen; anon & PUBLIC komplett gesperrt.
-- - ON DELETE SET NULL auf strava_activity_id + BEFORE UPDATE Trigger schalten
--   source='strava' beim Loeschen einer Strava-Aktivitaet automatisch auf
--   source='strava_detached' um -> kein CHECK-Konflikt, kein Datenverlust!
-- - Eigentuemer-Integritaetstrigger verhindern jede Cross-User-Kombination aus
--   workout_id, exercise_id, template_id, strava_activity_id und user_id.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabelle: public.strength_exercises (Uebungsbibliothek)
-- Kuratierte Systemuebungen (is_system = true, user_id IS NULL) sind fuer alle
-- authentifizierten Benutzer lesbar, aber unveraenderlich.
-- Eigene Uebungen (is_system = false, user_id = auth.uid()) sind voll CRUD-faehig.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.strength_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  is_system boolean NOT NULL DEFAULT false,

  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  muscle_group text NOT NULL CHECK (
    muscle_group IN ('chest', 'back', 'shoulders', 'arms', 'legs', 'glutes', 'core', 'full_body')
  ),
  equipment text NOT NULL CHECK (
    equipment IN ('barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'kettlebell', 'other')
  ),
  is_bodyweight boolean NOT NULL DEFAULT false,
  notes text CHECK (notes IS NULL OR length(notes) <= 500),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT chk_strength_exercises_ownership CHECK (
    (is_system = true AND user_id IS NULL)
    OR (is_system = false AND user_id IS NOT NULL)
  )
);

COMMENT ON TABLE public.strength_exercises IS
  'Uebungsbibliothek fuer Krafttraining: kuratierte Systemuebungen (nur lesbar) und benutzerdefinierte Uebungen.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_strength_exercises_system_name
  ON public.strength_exercises (lower(btrim(name)))
  WHERE is_system = true;

CREATE UNIQUE INDEX IF NOT EXISTS uq_strength_exercises_user_name
  ON public.strength_exercises (user_id, lower(btrim(name)))
  WHERE is_system = false AND user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_strength_exercises_muscle_group
  ON public.strength_exercises (muscle_group, is_system);

CREATE INDEX IF NOT EXISTS idx_strength_exercises_user_id
  ON public.strength_exercises (user_id)
  WHERE user_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. Tabelle: public.strength_templates (Eigene Trainingsvorlagen)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.strength_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  description text CHECK (description IS NULL OR length(description) <= 500),
  exercises_json jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(exercises_json) = 'array'),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.strength_templates IS
  'Benutzereigene Krafttrainings-Vorlagen mit geordneter Uebungsliste (exercises_json).';

CREATE INDEX IF NOT EXISTS idx_strength_templates_user_updated_desc
  ON public.strength_templates (user_id, updated_at DESC);

-- ----------------------------------------------------------------------------
-- 3. Tabelle: public.strength_workouts (Krafttrainingseinheiten – Hybrid)
-- Unterstuetzt drei konsistente Quellen:
-- - manual: manuell in My Performance erfasst (optional spaeter mit Strava verknuepft)
-- - strava: direkt aus einer Strava-Kraftaktivitaet angereichert (strava_activity_id NOT NULL)
-- - strava_detached: urspruenglich aus Strava, nach Loeschung der Strava-Aktivitaet erhalten
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.strength_workouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  source text NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'strava', 'strava_detached')),
  strava_activity_id uuid REFERENCES public.strava_activities(id) ON DELETE SET NULL,
  template_id uuid REFERENCES public.strength_templates(id) ON DELETE SET NULL,

  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  workout_date date NOT NULL,
  started_at timestamptz,
  duration_min integer CHECK (duration_min IS NULL OR (duration_min > 0 AND duration_min <= 600)),
  notes text CHECK (notes IS NULL OR length(notes) <= 1000),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- Konsistenz zwischen source und strava_activity_id
  -- (spielt sauber mit ON DELETE SET NULL + trg_strength_workouts_integrity zusammen)
  CONSTRAINT chk_strength_workouts_source_link CHECK (
    (source = 'strava' AND strava_activity_id IS NOT NULL)
    OR (source = 'strava_detached' AND strava_activity_id IS NULL)
    OR (source = 'manual')
  )
);

COMMENT ON TABLE public.strength_workouts IS
  'Hybrid-Krafttrainingseinheiten (manual, strava, strava_detached). Partieller Unique-Index verhindert doppelte Strava-Verknuepfungen; ON DELETE SET NULL bewahrt alle Saetze bei Strava-Loeschung.';

-- Verhindert doppelte Verknuepfung derselben Strava-Aktivitaet je Benutzer
CREATE UNIQUE INDEX IF NOT EXISTS uq_strength_workouts_user_strava_activity
  ON public.strength_workouts (user_id, strava_activity_id)
  WHERE strava_activity_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_strength_workouts_user_date_desc
  ON public.strength_workouts (user_id, workout_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_strength_workouts_strava_activity
  ON public.strength_workouts (strava_activity_id)
  WHERE strava_activity_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 4. Tabelle: public.strength_sets (Einzelne Saetze)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.strength_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_id uuid NOT NULL REFERENCES public.strength_workouts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  exercise_id uuid NOT NULL REFERENCES public.strength_exercises(id) ON DELETE RESTRICT,

  exercise_order integer NOT NULL CHECK (exercise_order > 0 AND exercise_order <= 200),
  set_number integer NOT NULL CHECK (set_number > 0 AND set_number <= 100),
  set_type text NOT NULL DEFAULT 'normal'
    CHECK (set_type IN ('normal', 'warmup', 'dropset', 'failure')),

  reps integer NOT NULL CHECK (reps > 0 AND reps <= 500),
  weight_kg numeric(6,2) CHECK (weight_kg IS NULL OR (weight_kg >= 0 AND weight_kg <= 1000)),
  rpe numeric(3,1) CHECK (rpe IS NULL OR (rpe >= 1.0 AND rpe <= 10.0)),
  notes text CHECK (notes IS NULL OR length(notes) <= 300),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_strength_sets_workout_exercise_set
    UNIQUE (workout_id, exercise_id, set_number)
);

COMMENT ON TABLE public.strength_sets IS
  'Einzelne Trainingssaetze mit Wiederholungen, optionalem Gewicht (NULL bei Koerpergewicht), Satztyp und optionaler RPE.';

CREATE INDEX IF NOT EXISTS idx_strength_sets_workout_order
  ON public.strength_sets (workout_id, exercise_order, set_number);

CREATE INDEX IF NOT EXISTS idx_strength_sets_user_exercise_created
  ON public.strength_sets (user_id, exercise_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 5. Eng begrenzte SECURITY DEFINER Hilfsfunktion fuer Strava-Eigentuemerpruefung
-- Warum noetig: authenticated hat auf public.strava_activities bewusst kein
-- UPDATE-Recht (fuer FOR KEY SHARE erforderlich). Diese Funktion prueft mit
-- festem search_path ausschliesslich die Eigentuemer-Uebereinstimmung und gibt
-- nur boolean zurueck.
-- WICHTIG: In SECURITY DEFINER ist current_user der Funktionseigentuemer, nicht
-- der Aufrufer -> daher erfolgt die Rollen-/Identitaetspruefung strikt ueber
-- auth.role() und auth.uid()!
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_strava_activity_owner(
  p_activity_id uuid,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role text := auth.role();
  v_caller_uid uuid := auth.uid();
BEGIN
  IF p_activity_id IS NULL OR p_user_id IS NULL THEN
    RETURN false;
  END IF;

  -- Authentifizierte Clients duerfen ausschliesslich ihre eigene auth.uid() pruefen
  -- (verhindert fremdes UUID-Probing auch bei direktem RPC-Aufruf).
  IF v_caller_role = 'authenticated'
     OR (v_caller_uid IS NOT NULL AND v_caller_role IS DISTINCT FROM 'service_role') THEN
    IF v_caller_uid IS NULL OR p_user_id IS DISTINCT FROM v_caller_uid THEN
      RETURN false;
    END IF;
  ELSIF v_caller_role IS NOT NULL AND v_caller_role <> 'service_role' THEN
    -- Anonyme oder unbekannte JWT-Rollen strikt ablehnen
    RETURN false;
  END IF;

  PERFORM 1
  FROM public.strava_activities AS sa
  WHERE sa.id = p_activity_id
    AND sa.user_id = p_user_id
  FOR KEY SHARE;

  RETURN FOUND;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Dedizierte updated_at- und Integritaets-Trigger
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_strength_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_strength_exercises_updated_at ON public.strength_exercises;
CREATE TRIGGER trg_strength_exercises_updated_at
  BEFORE UPDATE ON public.strength_exercises
  FOR EACH ROW
  EXECUTE FUNCTION public.set_strength_updated_at();

-- Schutz gegen Loeschen von Uebungen, die noch in einer Trainingsvorlage referenziert werden
-- (serialisiert gemeinsam mit FOR KEY SHARE in enforce_strength_template_integrity gegen Races).
CREATE OR REPLACE FUNCTION public.prevent_delete_strength_exercise_in_template()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF OLD.is_system = true THEN
    RAISE EXCEPTION 'Systemuebung (%) darf nicht geloescht werden.', OLD.id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.strength_templates AS st
    WHERE st.user_id = OLD.user_id
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(st.exercises_json) AS elem
        WHERE lower(btrim(COALESCE(elem->>'exerciseId', ''))) = OLD.id::text
      )
  ) THEN
    RAISE EXCEPTION
      'Uebung (%) kann nicht geloescht werden, solange sie in einer Trainingsvorlage verwendet wird.',
      OLD.id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_strength_exercises_prevent_delete_in_template ON public.strength_exercises;
CREATE TRIGGER trg_strength_exercises_prevent_delete_in_template
  BEFORE DELETE ON public.strength_exercises
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_delete_strength_exercise_in_template();

-- Integritaet fuer strength_templates: alle referenzierten exerciseId-Werte in exercises_json
-- muessen existieren und entweder Systemuebungen oder eigene Uebungen sein.
-- Bei benutzerdefinierten Uebungen sperrt FOR KEY SHARE die Uebungszeile gegen gleichzeitiges DELETE.
CREATE OR REPLACE FUNCTION public.enforce_strength_template_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
  v_ex_id_text text;
  v_ex_id uuid;
  v_ex_owner uuid;
  v_ex_is_system boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;

  FOR v_item IN SELECT jsonb_array_elements(NEW.exercises_json)
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'Ungueltiger Eintrag in exercises_json: Objekt erwartet.'
        USING ERRCODE = 'check_violation';
    END IF;

    v_ex_id_text := NULLIF(btrim(COALESCE(v_item->>'exerciseId', '')), '');
    IF v_ex_id_text IS NULL THEN
      RAISE EXCEPTION 'Jeder Eintrag in exercises_json benoetigt eine gueltige exerciseId.'
        USING ERRCODE = 'check_violation';
    END IF;

    BEGIN
      v_ex_id := v_ex_id_text::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Ungueltige UUID in exercises_json.exerciseId (%).', v_ex_id_text
        USING ERRCODE = 'check_violation';
    END;

    SELECT se.user_id, se.is_system
      INTO v_ex_owner, v_ex_is_system
    FROM public.strength_exercises AS se
    WHERE se.id = v_ex_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Referenzierte Uebung (%) in Vorlage existiert nicht.', v_ex_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NOT (v_ex_is_system = true AND v_ex_owner IS NULL) THEN
      IF v_ex_owner IS DISTINCT FROM NEW.user_id THEN
        RAISE EXCEPTION 'Fremde Uebung (%) darf in dieser Vorlage nicht verwendet werden.', v_ex_id
          USING ERRCODE = 'check_violation';
      END IF;

      -- Nebenlaeufigkeitsschutz gegen gleichzeitiges DELETE derselben eigenen Uebung
      PERFORM 1
      FROM public.strength_exercises AS se
      WHERE se.id = v_ex_id
        AND se.user_id = NEW.user_id
        AND se.is_system = false
      FOR KEY SHARE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenzierte Uebung (%) wurde zwischenzeitlich entfernt.', v_ex_id
          USING ERRCODE = 'foreign_key_violation';
      END IF;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_strength_templates_integrity ON public.strength_templates;
CREATE TRIGGER trg_strength_templates_integrity
  BEFORE INSERT OR UPDATE ON public.strength_templates
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_strength_template_integrity();

-- Integritaet fuer strength_workouts:
-- 1) Automatisches Umschalten source='strava' -> 'strava_detached' bei ON DELETE SET NULL
-- 2) Eigentuemerpruefung fuer strava_activity_id (via verify_strava_activity_owner + FOR KEY SHARE)
-- 3) Eigentuemerpruefung fuer template_id
CREATE OR REPLACE FUNCTION public.enforce_strength_workout_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_tpl_owner uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();

    -- Wenn die verknuepfte Strava-Aktivitaet geloescht wurde (ON DELETE SET NULL)
    -- oder explizit geloest wird, source='strava' sauber auf 'strava_detached' setzen,
    -- BEVOR der CHECK-Constraint geprueft wird -> kein Loesch-Konflikt, kein Datenverlust!
    IF OLD.strava_activity_id IS NOT NULL
       AND NEW.strava_activity_id IS NULL
       AND NEW.source = 'strava' THEN
      NEW.source := 'strava_detached';
    END IF;
  END IF;

  IF NEW.strava_activity_id IS NOT NULL THEN
    IF NOT public.verify_strava_activity_owner(NEW.strava_activity_id, NEW.user_id) THEN
      RAISE EXCEPTION
        'Strava-Aktivitaet (%) existiert nicht oder gehoert nicht zu Benutzer (%).',
        NEW.strava_activity_id, NEW.user_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.template_id IS NOT NULL THEN
    SELECT st.user_id
      INTO v_tpl_owner
    FROM public.strength_templates AS st
    WHERE st.id = NEW.template_id;

    IF NOT FOUND OR v_tpl_owner IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION
        'Trainingsvorlage (%) existiert nicht oder gehoert nicht zu Benutzer (%).',
        NEW.template_id, NEW.user_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_strength_workouts_integrity ON public.strength_workouts;
CREATE TRIGGER trg_strength_workouts_integrity
  BEFORE INSERT OR UPDATE ON public.strength_workouts
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_strength_workout_integrity();

-- Integritaet fuer strength_sets:
-- 1) workout_id muss exakt NEW.user_id gehoeren (FOR KEY SHARE auf strength_workouts)
-- 2) exercise_id muss entweder Systemuebung oder eigene Uebung von NEW.user_id sein
CREATE OR REPLACE FUNCTION public.enforce_strength_set_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_workout_owner uuid;
  v_ex_owner uuid;
  v_ex_is_system boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;

  SELECT sw.user_id
    INTO v_workout_owner
  FROM public.strength_workouts AS sw
  WHERE sw.id = NEW.workout_id
  FOR KEY SHARE;

  IF NOT FOUND OR v_workout_owner IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION
      'Workout (%) existiert nicht oder gehoert nicht zu Benutzer (%).',
      NEW.workout_id, NEW.user_id
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT se.user_id, se.is_system
    INTO v_ex_owner, v_ex_is_system
  FROM public.strength_exercises AS se
  WHERE se.id = NEW.exercise_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Uebung (%) existiert nicht.', NEW.exercise_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NOT (v_ex_is_system = true AND v_ex_owner IS NULL)
     AND v_ex_owner IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION
      'Fremde Uebung (%) darf in diesem Workout nicht verwendet werden.',
      NEW.exercise_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_strength_sets_integrity ON public.strength_sets;
CREATE TRIGGER trg_strength_sets_integrity
  BEFORE INSERT OR UPDATE ON public.strength_sets
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_strength_set_integrity();

-- ----------------------------------------------------------------------------
-- 7. Row Level Security (RLS) & Berechtigungen (Defense-in-Depth)
-- ----------------------------------------------------------------------------
ALTER TABLE public.strength_exercises ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.strength_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.strength_workouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.strength_sets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.strength_exercises FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.strength_templates FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.strength_workouts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.strength_sets FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role, authenticated;

-- Vollzugriff fuer service_role
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strength_exercises TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strength_templates TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strength_workouts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strength_sets TO service_role;

-- CRUD-Rechte fuer authenticated (durch RLS strikt auf eigene Zeilen begrenzt)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strength_exercises TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strength_templates TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strength_workouts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strength_sets TO authenticated;

-- Funktionsberechtigungen
REVOKE ALL ON FUNCTION public.verify_strava_activity_owner(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_strava_activity_owner(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.set_strength_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_strength_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.prevent_delete_strength_exercise_in_template() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_delete_strength_exercise_in_template() TO service_role;

REVOKE ALL ON FUNCTION public.enforce_strength_template_integrity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_strength_template_integrity() TO service_role;

REVOKE ALL ON FUNCTION public.enforce_strength_workout_integrity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_strength_workout_integrity() TO service_role;

REVOKE ALL ON FUNCTION public.enforce_strength_set_integrity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_strength_set_integrity() TO service_role;

-- RLS Policies: strength_exercises
DROP POLICY IF EXISTS "Users can read system and own strength exercises" ON public.strength_exercises;
CREATE POLICY "Users can read system and own strength exercises"
  ON public.strength_exercises
  FOR SELECT
  TO authenticated
  USING ((is_system = true AND user_id IS NULL) OR (auth.uid() = user_id));

DROP POLICY IF EXISTS "Users can insert own strength exercises" ON public.strength_exercises;
CREATE POLICY "Users can insert own strength exercises"
  ON public.strength_exercises
  FOR INSERT
  TO authenticated
  WITH CHECK (is_system = false AND auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own strength exercises" ON public.strength_exercises;
CREATE POLICY "Users can update own strength exercises"
  ON public.strength_exercises
  FOR UPDATE
  TO authenticated
  USING (is_system = false AND auth.uid() = user_id)
  WITH CHECK (is_system = false AND auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own strength exercises" ON public.strength_exercises;
CREATE POLICY "Users can delete own strength exercises"
  ON public.strength_exercises
  FOR DELETE
  TO authenticated
  USING (is_system = false AND auth.uid() = user_id);

-- RLS Policies: strength_templates
DROP POLICY IF EXISTS "Users can read own strength templates" ON public.strength_templates;
CREATE POLICY "Users can read own strength templates"
  ON public.strength_templates
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own strength templates" ON public.strength_templates;
CREATE POLICY "Users can insert own strength templates"
  ON public.strength_templates
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own strength templates" ON public.strength_templates;
CREATE POLICY "Users can update own strength templates"
  ON public.strength_templates
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own strength templates" ON public.strength_templates;
CREATE POLICY "Users can delete own strength templates"
  ON public.strength_templates
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- RLS Policies: strength_workouts
DROP POLICY IF EXISTS "Users can read own strength workouts" ON public.strength_workouts;
CREATE POLICY "Users can read own strength workouts"
  ON public.strength_workouts
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own strength workouts" ON public.strength_workouts;
CREATE POLICY "Users can insert own strength workouts"
  ON public.strength_workouts
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own strength workouts" ON public.strength_workouts;
CREATE POLICY "Users can update own strength workouts"
  ON public.strength_workouts
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own strength workouts" ON public.strength_workouts;
CREATE POLICY "Users can delete own strength workouts"
  ON public.strength_workouts
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- RLS Policies: strength_sets
DROP POLICY IF EXISTS "Users can read own strength sets" ON public.strength_sets;
CREATE POLICY "Users can read own strength sets"
  ON public.strength_sets
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own strength sets" ON public.strength_sets;
CREATE POLICY "Users can insert own strength sets"
  ON public.strength_sets
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own strength sets" ON public.strength_sets;
CREATE POLICY "Users can update own strength sets"
  ON public.strength_sets
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own strength sets" ON public.strength_sets;
CREATE POLICY "Users can delete own strength sets"
  ON public.strength_sets
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 8. Seed: 35 kuratierte Standarduebungen auf Deutsch (idempotent)
-- Abdeckung: Brust, Ruecken, Schultern, Arme, Beine, Gesaess, Core
-- Equipment: Langhantel, Kurzhantel, Maschine, Kabel, Koerpergewicht, Kettlebell
-- ----------------------------------------------------------------------------
INSERT INTO public.strength_exercises (user_id, is_system, name, muscle_group, equipment, is_bodyweight)
VALUES
  -- Brust (5)
  (NULL, true, 'Bankdrücken', 'chest', 'barbell', false),
  (NULL, true, 'Schrägbankdrücken (Kurzhantel)', 'chest', 'dumbbell', false),
  (NULL, true, 'Brustpresse', 'chest', 'machine', false),
  (NULL, true, 'Cable Flys', 'chest', 'cable', false),
  (NULL, true, 'Liegestütze', 'chest', 'bodyweight', true),

  -- Ruecken (5)
  (NULL, true, 'Klimmzüge', 'back', 'bodyweight', true),
  (NULL, true, 'Latzug', 'back', 'cable', false),
  (NULL, true, 'Langhantelrudern', 'back', 'barbell', false),
  (NULL, true, 'Einarmiges Kurzhantelrudern', 'back', 'dumbbell', false),
  (NULL, true, 'Kabelrudern sitzend', 'back', 'cable', false),

  -- Schultern (5)
  (NULL, true, 'Schulterdrücken (Langhantel)', 'shoulders', 'barbell', false),
  (NULL, true, 'Schulterdrücken (Kurzhantel)', 'shoulders', 'dumbbell', false),
  (NULL, true, 'Seitheben', 'shoulders', 'dumbbell', false),
  (NULL, true, 'Face Pulls', 'shoulders', 'cable', false),
  (NULL, true, 'Reverse Flys', 'shoulders', 'machine', false),

  -- Arme (5)
  (NULL, true, 'Bizeps-Curls (Kurzhantel)', 'arms', 'dumbbell', false),
  (NULL, true, 'Langhantel-Curls', 'arms', 'barbell', false),
  (NULL, true, 'Hammer-Curls', 'arms', 'dumbbell', false),
  (NULL, true, 'Trizepsdrücken am Kabel', 'arms', 'cable', false),
  (NULL, true, 'Dips', 'arms', 'bodyweight', true),

  -- Beine (6)
  (NULL, true, 'Kniebeugen', 'legs', 'barbell', false),
  (NULL, true, 'Bulgarische Kniebeugen', 'legs', 'dumbbell', false),
  (NULL, true, 'Beinpresse', 'legs', 'machine', false),
  (NULL, true, 'Ausfallschritte', 'legs', 'dumbbell', false),
  (NULL, true, 'Beinstrecker', 'legs', 'machine', false),
  (NULL, true, 'Wadenheben stehend', 'legs', 'machine', false),

  -- Gesaess (4)
  (NULL, true, 'Rumänisches Kreuzheben', 'glutes', 'barbell', false),
  (NULL, true, 'Hip Thrusts', 'glutes', 'barbell', false),
  (NULL, true, 'Kettlebell Swings', 'glutes', 'kettlebell', false),
  (NULL, true, 'Einbeiniges Kreuzheben', 'glutes', 'dumbbell', false),

  -- Core (5)
  (NULL, true, 'Plank', 'core', 'bodyweight', true),
  (NULL, true, 'Seitstütz', 'core', 'bodyweight', true),
  (NULL, true, 'Hängendes Beinheben', 'core', 'bodyweight', true),
  (NULL, true, 'Kabel-Crunches', 'core', 'cable', false),
  (NULL, true, 'Dead Bug', 'core', 'bodyweight', true)
ON CONFLICT DO NOTHING;

COMMIT;
