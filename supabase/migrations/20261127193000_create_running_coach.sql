-- ============================================================================
-- KI-Laufcoach Migration (Schritt 1)
-- Projekt: my-performance (Expo App + Supabase Edge Functions + Gemini API)
--
-- WICHTIG:
-- - Bestehende Tabellen (daily_health_metrics, health_snapshots, strava_*)
--   bleiben vollstaendig unveraendert.
-- - Row Level Security (RLS) ist auf beiden neuen Tabellen aktiviert.
-- - running_coach_profiles: angemeldete Benutzer duerfen nur ihr eigenes Profil
--   lesen, anlegen und aktualisieren (auth.uid() = user_id).
-- - running_coach_recommendations: angemeldete Benutzer duerfen nur eigene
--   Empfehlungen lesen; Schreibrechte liegen ausschliesslich bei service_role.
-- - Standard-Zeitzone fuer Empfehlungsdaten: Europe/Vienna.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabelle: public.running_coach_profiles
-- Speichert das persoenliche Laufziel und Trainingspraeferenzen je Benutzer.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.running_coach_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  goal_type text NOT NULL DEFAULT 'general_fitness' CHECK (
    goal_type IN ('5k', '10k', 'half_marathon', 'marathon', 'general_fitness')
  ),
  goal_target_date date,
  goal_target_time_sec integer CHECK (
    goal_target_time_sec IS NULL OR goal_target_time_sec BETWEEN 600 AND 43200
  ),
  runs_per_week smallint NOT NULL DEFAULT 3 CHECK (runs_per_week BETWEEN 1 AND 7),
  experience_level text NOT NULL DEFAULT 'intermediate' CHECK (
    experience_level IN ('beginner', 'intermediate', 'advanced')
  ),
  notes text CHECK (notes IS NULL OR length(notes) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.running_coach_profiles IS
  'Persoenliches Laufziel-Profil fuer den KI-Laufcoach (1 Zeile pro Benutzer, per RLS geschuetzt).';

-- ----------------------------------------------------------------------------
-- 2. Tabelle: public.running_coach_recommendations
-- Speichert serverseitig generierte Tagesempfehlungen und 7-Tage-Laufplaene.
-- UNIQUE (user_id, recommendation_date, kind) verhindert Duplikate am selben Tag.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.running_coach_recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recommendation_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('daily', 'weekly_plan')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 1 AND 2000),
  workout_json jsonb NOT NULL,
  data_context_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  model_name text NOT NULL CHECK (length(btrim(model_name)) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_running_coach_rec_user_date_kind UNIQUE (user_id, recommendation_date, kind)
);

COMMENT ON TABLE public.running_coach_recommendations IS
  'Serverseitig generierte KI-Laufcoach-Empfehlungen und 7-Tage-Plaene (Schreiben nur ueber service_role).';

CREATE INDEX IF NOT EXISTS idx_running_coach_rec_user_kind_date_desc
  ON public.running_coach_recommendations (user_id, kind, recommendation_date DESC);

-- ----------------------------------------------------------------------------
-- 3. Trigger fuer automatische updated_at-Pflege
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_running_coach_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_running_coach_profiles_updated_at ON public.running_coach_profiles;
CREATE TRIGGER trg_running_coach_profiles_updated_at
  BEFORE UPDATE ON public.running_coach_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_running_coach_updated_at();

DROP TRIGGER IF EXISTS trg_running_coach_recommendations_updated_at ON public.running_coach_recommendations;
CREATE TRIGGER trg_running_coach_recommendations_updated_at
  BEFORE UPDATE ON public.running_coach_recommendations
  FOR EACH ROW
  EXECUTE FUNCTION public.set_running_coach_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security (RLS) & Berechtigungen (Defense-in-Depth)
-- ----------------------------------------------------------------------------
ALTER TABLE public.running_coach_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.running_coach_recommendations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.running_coach_profiles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.running_coach_recommendations FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role, authenticated;

-- Serverseitige Vollzugriffe fuer Edge Functions
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.running_coach_profiles TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.running_coach_recommendations TO service_role;

-- Client-Rechte (durch RLS streng auf auth.uid() = user_id begrenzt)
GRANT SELECT, INSERT, UPDATE ON TABLE public.running_coach_profiles TO authenticated;
GRANT SELECT ON TABLE public.running_coach_recommendations TO authenticated;

-- Trigger-Funktion fuer service_role und authenticated (wegen Profil-Updates aus der App)
REVOKE ALL ON FUNCTION public.set_running_coach_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_running_coach_updated_at() TO service_role, authenticated;

-- Policies fuer running_coach_profiles (eigenes Profil lesen, anlegen, aendern)
DROP POLICY IF EXISTS "Users can read own running coach profile" ON public.running_coach_profiles;
CREATE POLICY "Users can read own running coach profile"
  ON public.running_coach_profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own running coach profile" ON public.running_coach_profiles;
CREATE POLICY "Users can insert own running coach profile"
  ON public.running_coach_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own running coach profile" ON public.running_coach_profiles;
CREATE POLICY "Users can update own running coach profile"
  ON public.running_coach_profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Policy fuer running_coach_recommendations (ausschliesslich eigene Empfehlungen lesen)
DROP POLICY IF EXISTS "Users can read own running coach recommendations" ON public.running_coach_recommendations;
CREATE POLICY "Users can read own running coach recommendations"
  ON public.running_coach_recommendations
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

COMMIT;
