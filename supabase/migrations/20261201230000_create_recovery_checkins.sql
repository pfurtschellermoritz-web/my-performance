-- ============================================================================
-- My Performance – Phase 3.2: Recovery Check-in Migration
-- Projekt: my-performance (Expo App + Supabase)
--
-- WICHTIG:
-- - Bestehende Tabellen (daily_health_metrics, health_snapshots, strava_*,
--   running_coach_*, adaptive_training_plans, hrv_*) bleiben unveraendert.
-- - Tabelle public.recovery_checkins speichert den taeglichen subjektiven
--   Check-in (Befinden, Muskelkater, Schmerzen, Krankheitsgefuehl, Notiz).
-- - Maximal 1 Check-in je Benutzer und Kalendertag (UNIQUE user_id, metric_date).
-- - Row Level Security (RLS) ist strikt aktiviert (auth.uid() = user_id).
-- - Hinweis: Diese Migration wird zunaechst lokal erstellt und erst nach
--   expliziter Freigabe in Supabase ausgefuehrt.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabelle: public.recovery_checkins
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recovery_checkins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  metric_date date NOT NULL,
  timezone text NOT NULL DEFAULT 'Europe/Vienna' CHECK (length(btrim(timezone)) BETWEEN 1 AND 64),
  feeling_level smallint NOT NULL CHECK (feeling_level BETWEEN 1 AND 5),
  soreness_level smallint NOT NULL DEFAULT 0 CHECK (soreness_level BETWEEN 0 AND 3),
  has_pain boolean NOT NULL DEFAULT false,
  pain_area text CHECK (pain_area IS NULL OR length(btrim(pain_area)) <= 120),
  feels_sick boolean NOT NULL DEFAULT false,
  notes text CHECK (notes IS NULL OR length(notes) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_recovery_checkins_user_date UNIQUE (user_id, metric_date),
  CONSTRAINT chk_recovery_checkins_pain_area_consistency CHECK (has_pain = true OR pain_area IS NULL)
);

COMMENT ON TABLE public.recovery_checkins IS
  'Taeglicher subjektiver Recovery Check-in (Befinden 1-5, Muskelkater 0-3, Schmerzen, Krankheitsgefuehl). Maximal 1 Eintrag je Benutzer und Tag.';

CREATE INDEX IF NOT EXISTS idx_recovery_checkins_user_date_desc
  ON public.recovery_checkins (user_id, metric_date DESC);

-- ----------------------------------------------------------------------------
-- 2. Trigger fuer automatische updated_at-Pflege
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_recovery_checkins_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_recovery_checkins_updated_at ON public.recovery_checkins;
CREATE TRIGGER trg_recovery_checkins_updated_at
  BEFORE UPDATE ON public.recovery_checkins
  FOR EACH ROW
  EXECUTE FUNCTION public.set_recovery_checkins_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Row Level Security (RLS) & Berechtigungen (Defense-in-Depth)
-- ----------------------------------------------------------------------------
ALTER TABLE public.recovery_checkins ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.recovery_checkins FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.recovery_checkins TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.set_recovery_checkins_updated_at() FROM PUBLIC, anon, authenticated;

-- Policies: public.recovery_checkins
DROP POLICY IF EXISTS "Users can read own recovery checkins" ON public.recovery_checkins;
CREATE POLICY "Users can read own recovery checkins"
  ON public.recovery_checkins
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own recovery checkins" ON public.recovery_checkins;
CREATE POLICY "Users can insert own recovery checkins"
  ON public.recovery_checkins
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own recovery checkins" ON public.recovery_checkins;
CREATE POLICY "Users can update own recovery checkins"
  ON public.recovery_checkins
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own recovery checkins" ON public.recovery_checkins;
CREATE POLICY "Users can delete own recovery checkins"
  ON public.recovery_checkins
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

COMMIT;
