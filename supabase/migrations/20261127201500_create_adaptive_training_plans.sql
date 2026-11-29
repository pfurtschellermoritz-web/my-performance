-- ============================================================================
-- Phase 9.1 – Adaptive Trainingssteuerung (Additive SQL-Migration)
-- Projekt: my-performance (Expo App + Supabase Edge Functions + Gemini API)
--
-- WICHTIG:
-- - Rein additiv: Bestehende Tabellen (daily_health_metrics, health_snapshots,
--   strava_*, running_coach_profiles, running_coach_recommendations) sowie
--   bestehende Funktionen bleiben vollstaendig unveraendert.
-- - Row Level Security (RLS) ist auf allen vier neuen Tabellen aktiviert.
-- - Client-Rolle (authenticated) erhaelt ausschliesslich SELECT auf eigene
--   Zeilen (auth.uid() = user_id). Schreibzugriffe laufen ausschliesslich
--   validiert ueber Edge Functions (service_role).
-- - Keine automatische Annahme einer Zielzeit (goal_target_time_sec ist NULL,
--   sofern im Laufprofil keine Zielzeit hinterlegt ist).
-- - Strikte Unveraenderlichkeit & Referenzintegritaet:
--   * Kein nachtraegliches Einfuegen von Einheiten fuer vergangene Tage.
--   * Bereits gesperrte Einheiten (plan_locked = true) koennen nicht wieder
--     entsperrt werden; Soll-Felder vergangener/gesperrter Tage sind gesperrt.
--   * Status- und Ist-Korrekturen (z. B. verspaeteter Strava-Sync) bleiben
--     jederzeit moeglich.
--   * Zusammengesetzte Fremdschluessel erzwingen konsistente Zuordnung von
--     plan_id, week_id und user_id ueber alle Tabellen hinweg.
--   * session_date muss stets im Zeitraum der zugeordneten Woche liegen.
-- - Amazfit-Ermuedungssignale werden ausschliesslich als bestaetigungspflichtige
--   Vorschlaege (status = 'pending') in training_plan_adaptations abgelegt.
-- - Standard-Zeitzone fuer Tagesgrenzen: Europe/Vienna.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabelle: public.training_plans
-- Gesamtplan / Makrozyklus (1-Wochen-Plan oder mehrwoechiger Marathonblock).
-- Maximal ein aktiver Plan (status = 'active') je Benutzer.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.training_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'completed', 'archived')
  ),
  plan_scope text NOT NULL DEFAULT 'weekly' CHECK (
    plan_scope IN ('weekly', 'marathon_block')
  ),

  -- Zeitraum & Umfang des Gesamtplans
  start_date date NOT NULL,
  end_date date NOT NULL,
  total_weeks smallint NOT NULL DEFAULT 1 CHECK (total_weeks BETWEEN 1 AND 30),

  -- Planbeschreibung
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 1 AND 2000),

  -- Ziel-Snapshot aus running_coach_profiles (keine erfundene Zielzeit!)
  goal_type text NOT NULL CHECK (
    goal_type IN ('5k', '10k', 'half_marathon', 'marathon', 'general_fitness')
  ),
  goal_target_date date,
  goal_target_time_sec integer CHECK (
    goal_target_time_sec IS NULL OR goal_target_time_sec BETWEEN 600 AND 43200
  ),
  runs_per_week smallint NOT NULL CHECK (runs_per_week BETWEEN 1 AND 7),
  peak_weekly_km numeric(6,1) CHECK (peak_weekly_km IS NULL OR peak_weekly_km >= 0),

  -- Bruecke zur bestehenden Empfehlungstabelle & Evaluierungs-Zeitstempel
  source_recommendation_id uuid REFERENCES public.running_coach_recommendations(id) ON DELETE SET NULL,
  last_evaluated_at timestamptz,
  last_evaluated_strava_sync_at timestamptz,
  last_evaluated_health_date date,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_training_plans_id_user UNIQUE (id, user_id),
  CONSTRAINT chk_training_plans_dates CHECK (end_date >= start_date)
);

COMMENT ON TABLE public.training_plans IS
  'Aktive und archivierte Trainingsplaene (Wochenplan oder mehrwoechiger Marathonblock). Schreiben nur ueber service_role.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_training_plans_one_active_per_user
  ON public.training_plans (user_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_training_plans_user_created_desc
  ON public.training_plans (user_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Tabelle: public.training_plan_weeks
-- Wochenstruktur & Periodisierung (Belastungs-, Regenerations- & Tapering-Wochen).
-- Zusammengesetzter Fremdschluessel (plan_id, user_id) erzwingt Konsistenz mit
-- public.training_plans.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.training_plan_weeks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  week_number smallint NOT NULL CHECK (week_number BETWEEN 1 AND 30),

  start_date date NOT NULL,
  end_date date NOT NULL,

  phase text NOT NULL CHECK (
    phase IN ('base', 'build', 'peak', 'taper', 'race', 'recovery')
  ),
  week_type text NOT NULL CHECK (
    week_type IN ('build', 'recovery', 'peak', 'taper', 'race')
  ),

  target_weekly_km numeric(6,1) NOT NULL DEFAULT 0 CHECK (target_weekly_km >= 0),
  target_run_days smallint NOT NULL DEFAULT 0 CHECK (target_run_days BETWEEN 0 AND 7),
  target_long_run_km numeric(5,1) CHECK (
    target_long_run_km IS NULL OR target_long_run_km >= 0
  ),
  focus_summary text NOT NULL CHECK (length(btrim(focus_summary)) BETWEEN 1 AND 500),
  is_detailed_generated boolean NOT NULL DEFAULT false,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT fk_training_plan_weeks_plan_user
    FOREIGN KEY (plan_id, user_id)
    REFERENCES public.training_plans (id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_training_plan_weeks_id_plan_user UNIQUE (id, plan_id, user_id),
  CONSTRAINT uq_training_plan_weeks_plan_week UNIQUE (plan_id, week_number),
  CONSTRAINT chk_training_plan_weeks_dates CHECK (end_date >= start_date)
);

COMMENT ON TABLE public.training_plan_weeks IS
  'Wochenweise Periodisierung eines Trainingsplans inkl. Belastungs-, Regenerations- und Tapering-Wochen.';

CREATE INDEX IF NOT EXISTS idx_training_plan_weeks_plan_dates
  ON public.training_plan_weeks (plan_id, start_date ASC, end_date ASC);

CREATE INDEX IF NOT EXISTS idx_training_plan_weeks_user_dates
  ON public.training_plan_weeks (user_id, start_date DESC);

-- ----------------------------------------------------------------------------
-- 3. Tabelle: public.training_plan_sessions
-- Einzelne Tageseinheiten (Soll-Planung getrennt von korrigierbarem Ist-Status).
-- Zusammengesetzter Fremdschluessel (week_id, plan_id, user_id) erzwingt
-- konsistente Zuordnung zu Woche, Plan und Benutzer.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.training_plan_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  week_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  session_date date NOT NULL,
  weekday text NOT NULL CHECK (weekday IN ('Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So')),

  -- Geplante Soll-Daten (fuer vergangene/gesperrte Tage unveraenderlich!)
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 180),
  workout_type text NOT NULL CHECK (
    workout_type IN (
      'easy_run',
      'tempo',
      'intervals',
      'long_run',
      'recovery_run',
      'strength',
      'cross_training',
      'rest'
    )
  ),
  workout_type_label text NOT NULL CHECK (length(btrim(workout_type_label)) BETWEEN 1 AND 80),
  intensity text NOT NULL CHECK (intensity IN ('rest', 'low', 'moderate', 'high')),
  target_duration_min integer NOT NULL DEFAULT 0 CHECK (target_duration_min BETWEEN 0 AND 600),
  target_distance_km numeric(5,1) NOT NULL DEFAULT 0 CHECK (target_distance_km BETWEEN 0 AND 100),
  target_pace_range text NOT NULL CHECK (length(btrim(target_pace_range)) BETWEEN 1 AND 80),
  target_hr_hint text CHECK (target_hr_hint IS NULL OR length(target_hr_hint) <= 140),
  notes text CHECK (notes IS NULL OR length(notes) <= 400),
  plan_locked boolean NOT NULL DEFAULT false,

  -- Korrigierbarer Trainingsstatus & manuelle Bestaetigung
  status text NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'completed', 'missed', 'rest')
  ),
  completion_source text CHECK (
    completion_source IS NULL OR completion_source IN ('strava', 'manual')
  ),
  sync_uncertain boolean NOT NULL DEFAULT false,
  status_reason text CHECK (status_reason IS NULL OR length(status_reason) <= 300),
  manual_completed_at timestamptz,
  manual_note text CHECK (manual_note IS NULL OR length(manual_note) <= 300),

  -- Ist-Daten aus Strava oder optional manueller Eingabe (niemals erfundene Werte)
  matched_strava_activity_id uuid REFERENCES public.strava_activities(id) ON DELETE SET NULL,
  actual_distance_km numeric(6,2) CHECK (actual_distance_km IS NULL OR actual_distance_km >= 0),
  actual_duration_min integer CHECK (actual_duration_min IS NULL OR actual_duration_min >= 0),
  actual_avg_pace_sec_per_km integer CHECK (
    actual_avg_pace_sec_per_km IS NULL OR actual_avg_pace_sec_per_km > 0
  ),
  actual_avg_hr numeric(5,1) CHECK (
    actual_avg_hr IS NULL OR actual_avg_hr BETWEEN 20 AND 250
  ),
  compliance_rating text CHECK (
    compliance_rating IS NULL
    OR compliance_rating IN (
      'on_target',
      'shorter',
      'longer',
      'harder',
      'easier',
      'unplanned_run',
      'manual_ok',
      'other_sport'
    )
  ),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT fk_training_plan_sessions_week_plan_user
    FOREIGN KEY (week_id, plan_id, user_id)
    REFERENCES public.training_plan_weeks (id, plan_id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_training_plan_sessions_plan_date UNIQUE (plan_id, session_date),

  -- Dreiwertige SQL-Logik sicher behandelt:
  -- status = 'completed' erfordert zwingend completion_source IS NOT NULL ('strava' | 'manual').
  CONSTRAINT chk_training_plan_sessions_completion_source CHECK (
    (
      status = 'completed'
      AND completion_source IS NOT NULL
      AND completion_source IN ('strava', 'manual')
    )
    OR (
      status <> 'completed'
      AND completion_source IS NULL
    )
  )
);

COMMENT ON TABLE public.training_plan_sessions IS
  'Einzelne geplante Trainingstage inkl. Soll/Ist-Abgleich, manueller Bestaetigung und Schutz vor rueckwirkenden Soll-Aenderungen.';

CREATE INDEX IF NOT EXISTS idx_training_plan_sessions_week_date
  ON public.training_plan_sessions (week_id, session_date ASC);

CREATE INDEX IF NOT EXISTS idx_training_plan_sessions_user_date_desc
  ON public.training_plan_sessions (user_id, session_date DESC);

CREATE INDEX IF NOT EXISTS idx_training_plan_sessions_strava_activity
  ON public.training_plan_sessions (matched_strava_activity_id)
  WHERE matched_strava_activity_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 4. Tabelle: public.training_plan_adaptations
-- Bestaetigungspflichtige Anpassungsvorschlaege fuer verbleibende offene Tage.
-- Zusammengesetzte Fremdschluessel garantieren konsistente Zuordnung zu Plan,
-- optionaler Woche und Benutzer.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.training_plan_adaptations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  week_id uuid,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'accepted', 'rejected', 'expired')
  ),
  trigger_type text NOT NULL CHECK (
    trigger_type IN (
      'missed_session',
      'higher_load',
      'lower_load',
      'unplanned_activity',
      'recovery_signal',
      'late_sync_reconcile',
      'manual_review'
    )
  ),

  trigger_summary text NOT NULL CHECK (length(btrim(trigger_summary)) BETWEEN 1 AND 300),
  overall_reasoning text NOT NULL CHECK (length(btrim(overall_reasoning)) BETWEEN 1 AND 2000),
  health_signals jsonb NOT NULL DEFAULT '{}'::jsonb,
  proposed_changes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(proposed_changes) = 'array'
  ),
  safety_checks jsonb NOT NULL DEFAULT '{}'::jsonb,

  model_name text NOT NULL CHECK (length(btrim(model_name)) BETWEEN 1 AND 100),
  data_context_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  resolved_at timestamptz,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT fk_training_plan_adaptations_plan_user
    FOREIGN KEY (plan_id, user_id)
    REFERENCES public.training_plans (id, user_id)
    ON DELETE CASCADE,
  -- MATCH SIMPLE (Standard): Wenn week_id NULL ist, greift nur der Plan-FK;
  -- sobald week_id gesetzt ist, muessen week_id, plan_id und user_id exakt passen.
  CONSTRAINT fk_training_plan_adaptations_week_plan_user
    FOREIGN KEY (week_id, plan_id, user_id)
    REFERENCES public.training_plan_weeks (id, plan_id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT chk_training_plan_adaptations_resolved CHECK (
    (status = 'pending' AND resolved_at IS NULL)
    OR (status IN ('accepted', 'rejected', 'expired') AND resolved_at IS NOT NULL)
  )
);

COMMENT ON TABLE public.training_plan_adaptations IS
  'Bestaetigungspflichtige Trainingsplan-Anpassungsvorschlaege inkl. Begruendung, Amazfit-Ermuedungssignalen und Guardrail-Pruefprotokoll.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_training_plan_adaptations_one_pending_per_plan
  ON public.training_plan_adaptations (plan_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_training_plan_adaptations_user_created_desc
  ON public.training_plan_adaptations (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_training_plan_adaptations_plan_status
  ON public.training_plan_adaptations (plan_id, status);

-- ----------------------------------------------------------------------------
-- 5. Neue Trigger-Funktionen (ueberschreiben KEINE bestehenden Funktionen!)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_adaptive_training_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Stellt bei Aenderungen an einer Woche sicher, dass bestehende Sessions
-- weiterhin im Zeitraum [start_date, end_date] dieser Woche liegen.
CREATE OR REPLACE FUNCTION public.enforce_training_plan_week_bounds()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.start_date IS DISTINCT FROM OLD.start_date
     OR NEW.end_date IS DISTINCT FROM OLD.end_date THEN
    IF EXISTS (
      SELECT 1
      FROM public.training_plan_sessions s
      WHERE s.week_id = NEW.id
        AND (s.session_date < NEW.start_date OR s.session_date > NEW.end_date)
    ) THEN
      RAISE EXCEPTION
        'Wochenzeitraum (% bis %) widerspricht bestehenden Trainingseinheiten dieser Woche.',
        NEW.start_date, NEW.end_date;
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Zentrale Schutzfunktion fuer public.training_plan_sessions (INSERT & UPDATE):
-- 1. Verhindert das nachtraegliche Einfuegen von Einheiten fuer vergangene Tage.
-- 2. Verhindert, dass eine bereits gesperrte Einheit (plan_locked = true)
--    wieder entsperrt wird.
-- 3. Blockiert jede rueckwirkende Aenderung an Soll-Feldern vergangener oder
--    gesperrter Einheiten, waehrend Status- und Ist-Korrekturen (z. B. durch
--    verspaeteten Strava-Sync oder manuelle Bestaetigung) erlaubt bleiben.
-- 4. Erzwingt, dass session_date innerhalb des zugeordneten Wochenzeitraums liegt.
-- 5. Prueft, dass eine verknuepfte Strava-Aktivitaet demselben Benutzer gehoert.
CREATE OR REPLACE FUNCTION public.enforce_training_plan_session_guardrails()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_today_vienna date := (now() AT TIME ZONE 'Europe/Vienna')::date;
  v_week_start date;
  v_week_end date;
  v_is_past_day boolean;
  v_planned_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.session_date < v_today_vienna THEN
      RAISE EXCEPTION
        'Trainingseinheiten duerfen nicht nachtraeglich fuer vergangene Tage eingefuegt werden (session_date: %).',
        NEW.session_date;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    v_is_past_day := OLD.session_date < v_today_vienna;

    -- Bereits gesperrte Einheiten duerfen niemals wieder entsperrt werden
    IF OLD.plan_locked AND NOT NEW.plan_locked THEN
      RAISE EXCEPTION
        'Eine bereits gesperrte Trainingseinheit darf nicht wieder entsperrt werden (session_date: %).',
        OLD.session_date;
    END IF;

    v_planned_changed :=
      NEW.plan_id IS DISTINCT FROM OLD.plan_id OR
      NEW.week_id IS DISTINCT FROM OLD.week_id OR
      NEW.user_id IS DISTINCT FROM OLD.user_id OR
      NEW.session_date IS DISTINCT FROM OLD.session_date OR
      NEW.weekday IS DISTINCT FROM OLD.weekday OR
      NEW.title IS DISTINCT FROM OLD.title OR
      NEW.workout_type IS DISTINCT FROM OLD.workout_type OR
      NEW.workout_type_label IS DISTINCT FROM OLD.workout_type_label OR
      NEW.intensity IS DISTINCT FROM OLD.intensity OR
      NEW.target_duration_min IS DISTINCT FROM OLD.target_duration_min OR
      NEW.target_distance_km IS DISTINCT FROM OLD.target_distance_km OR
      NEW.target_pace_range IS DISTINCT FROM OLD.target_pace_range OR
      NEW.target_hr_hint IS DISTINCT FROM OLD.target_hr_hint OR
      NEW.notes IS DISTINCT FROM OLD.notes;

    IF (OLD.plan_locked OR v_is_past_day) AND v_planned_changed THEN
      RAISE EXCEPTION
        'Vergangene oder gesperrte Soll-Trainingseinheiten duerfen nicht rueckwirkend veraendert werden (session_date: %).',
        OLD.session_date;
    END IF;

    -- Auch offene Einheiten duerfen nicht per UPDATE in die Vergangenheit verschoben werden
    IF NEW.session_date IS DISTINCT FROM OLD.session_date
       AND NEW.session_date < v_today_vienna THEN
      RAISE EXCEPTION
        'session_date darf nicht rueckwirkend in die Vergangenheit verschoben werden (session_date: %).',
        NEW.session_date;
    END IF;

    IF v_is_past_day THEN
      NEW.plan_locked := true;
    END IF;

    NEW.updated_at := now();
  END IF;

  -- Pruefen, ob session_date innerhalb des zugeordneten Wochenzeitraums liegt
  -- (bei INSERT immer; bei UPDATE nur, falls Woche oder Datum geaendert wurde)
  IF TG_OP = 'INSERT'
     OR NEW.week_id IS DISTINCT FROM OLD.week_id
     OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.session_date IS DISTINCT FROM OLD.session_date THEN
    SELECT w.start_date, w.end_date
      INTO v_week_start, v_week_end
      FROM public.training_plan_weeks w
     WHERE w.id = NEW.week_id
       AND w.plan_id = NEW.plan_id
       AND w.user_id = NEW.user_id;

    IF v_week_start IS NULL OR v_week_end IS NULL THEN
      RAISE EXCEPTION
        'Zugeordnete Trainingswoche (%) existiert nicht oder passt nicht zu Plan/Benutzer.',
        NEW.week_id;
    END IF;

    IF NEW.session_date < v_week_start OR NEW.session_date > v_week_end THEN
      RAISE EXCEPTION
        'session_date (%) liegt ausserhalb des zugeordneten Wochenzeitraums (% bis %).',
        NEW.session_date, v_week_start, v_week_end;
    END IF;
  END IF;

  -- Zusaetzliche Benutzertrennung fuer verknuepfte Strava-Aktivitaeten
  -- (ohne die bestehende Tabelle strava_activities zu veraendern)
  IF NEW.matched_strava_activity_id IS NOT NULL
     AND (
       TG_OP = 'INSERT'
       OR NEW.matched_strava_activity_id IS DISTINCT FROM OLD.matched_strava_activity_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
     ) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.strava_activities sa
      WHERE sa.id = NEW.matched_strava_activity_id
        AND sa.user_id = NEW.user_id
    ) THEN
      RAISE EXCEPTION
        'Verknuepfte Strava-Aktivitaet (%) gehoert nicht zum selben Benutzer.',
        NEW.matched_strava_activity_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_training_plans_updated_at ON public.training_plans;
CREATE TRIGGER trg_training_plans_updated_at
  BEFORE UPDATE ON public.training_plans
  FOR EACH ROW
  EXECUTE FUNCTION public.set_adaptive_training_updated_at();

DROP TRIGGER IF EXISTS trg_training_plan_weeks_bounds ON public.training_plan_weeks;
CREATE TRIGGER trg_training_plan_weeks_bounds
  BEFORE UPDATE ON public.training_plan_weeks
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_training_plan_week_bounds();

DROP TRIGGER IF EXISTS trg_training_plan_sessions_guardrails ON public.training_plan_sessions;
CREATE TRIGGER trg_training_plan_sessions_guardrails
  BEFORE INSERT OR UPDATE ON public.training_plan_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_training_plan_session_guardrails();

DROP TRIGGER IF EXISTS trg_training_plan_adaptations_updated_at ON public.training_plan_adaptations;
CREATE TRIGGER trg_training_plan_adaptations_updated_at
  BEFORE UPDATE ON public.training_plan_adaptations
  FOR EACH ROW
  EXECUTE FUNCTION public.set_adaptive_training_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Row Level Security (RLS) & Berechtigungen (Defense-in-Depth)
-- ----------------------------------------------------------------------------
ALTER TABLE public.training_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_plan_weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_plan_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_plan_adaptations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.training_plans FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.training_plan_weeks FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.training_plan_sessions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.training_plan_adaptations FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role, authenticated;

-- Serverseitige Vollzugriffe ausschliesslich fuer service_role (Edge Functions)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.training_plans TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.training_plan_weeks TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.training_plan_sessions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.training_plan_adaptations TO service_role;

-- Client-Leserechte (per RLS streng auf eigene Zeilen beschraenkt; keine direkten Client-Writes)
GRANT SELECT ON TABLE public.training_plans TO authenticated;
GRANT SELECT ON TABLE public.training_plan_weeks TO authenticated;
GRANT SELECT ON TABLE public.training_plan_sessions TO authenticated;
GRANT SELECT ON TABLE public.training_plan_adaptations TO authenticated;

-- Trigger-Funktionen ausschliesslich fuer service_role ausfuehrbar
REVOKE ALL ON FUNCTION public.set_adaptive_training_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_training_plan_week_bounds() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_training_plan_session_guardrails() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_adaptive_training_updated_at() TO service_role;
GRANT EXECUTE ON FUNCTION public.enforce_training_plan_week_bounds() TO service_role;
GRANT EXECUTE ON FUNCTION public.enforce_training_plan_session_guardrails() TO service_role;

-- RLS-Policies (ausschliesslich eigene Zeilen lesbar)
DROP POLICY IF EXISTS "Users can read own training plans" ON public.training_plans;
CREATE POLICY "Users can read own training plans"
  ON public.training_plans
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can read own training plan weeks" ON public.training_plan_weeks;
CREATE POLICY "Users can read own training plan weeks"
  ON public.training_plan_weeks
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can read own training plan sessions" ON public.training_plan_sessions;
CREATE POLICY "Users can read own training plan sessions"
  ON public.training_plan_sessions
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can read own training plan adaptations" ON public.training_plan_adaptations;
CREATE POLICY "Users can read own training plan adaptations"
  ON public.training_plan_adaptations
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

COMMIT;
