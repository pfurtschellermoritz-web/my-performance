-- ============================================================================
-- My Performance – Phase 2: HRV-Modul Migration
-- Projekt: my-performance (Expo App + Supabase)
--
-- WICHTIG:
-- - Bestehende Tabellen (daily_health_metrics, health_snapshots, strava_*,
--   running_coach_*, adaptive_training_plans) bleiben vollstaendig unveraendert.
-- - Zwei dedizierte Tabellen fuer manuell erfasste HRV-Daten (RMSSD in ms):
--   1. public.hrv_daily_entries  (Modus A: 1 Tageswert je Benutzer & Tag)
--   2. public.hrv_measurements   (Modus B: mehrere Einzelmessungen mit Uhrzeit)
-- - Row Level Security (RLS) ist auf beiden Tabellen strikt aktiviert:
--   Jeder Benutzer darf ausschliesslich seine eigenen HRV-Daten lesen, anlegen,
--   bearbeiten und loeschen (auth.uid() = user_id).
-- - Hinweis: Diese Migration wird zunaechst lokal erstellt und erst nach
--   expliziter Freigabe in Supabase ausgefuehrt.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabelle: public.hrv_daily_entries (Modus A – Tageswert)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hrv_daily_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  metric_date date NOT NULL,
  timezone text NOT NULL DEFAULT 'Europe/Vienna' CHECK (length(btrim(timezone)) BETWEEN 1 AND 64),
  rmssd_ms numeric(6,1) NOT NULL CHECK (rmssd_ms >= 1 AND rmssd_ms <= 300),
  source text NOT NULL DEFAULT 'Zepp/Amazfit' CHECK (length(btrim(source)) BETWEEN 1 AND 80),
  entry_mode text NOT NULL DEFAULT 'manual_daily' CHECK (entry_mode IN ('manual_daily')),
  notes text CHECK (notes IS NULL OR length(notes) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_hrv_daily_entries_user_date UNIQUE (user_id, metric_date)
);

COMMENT ON TABLE public.hrv_daily_entries IS
  'Manuell erfasste HRV-Tageswerte (RMSSD in ms). Maximal 1 Tageswert pro Benutzer und Kalendertag; hat Vorrang vor Einzelmessungen.';

CREATE INDEX IF NOT EXISTS idx_hrv_daily_entries_user_date_desc
  ON public.hrv_daily_entries (user_id, metric_date DESC);

-- ----------------------------------------------------------------------------
-- 2. Tabelle: public.hrv_measurements (Modus B – Einzelmessungen mit Uhrzeit)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hrv_measurements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  metric_date date NOT NULL,
  measured_time time NOT NULL,
  timezone text NOT NULL DEFAULT 'Europe/Vienna' CHECK (length(btrim(timezone)) BETWEEN 1 AND 64),
  rmssd_ms numeric(6,1) NOT NULL CHECK (rmssd_ms >= 1 AND rmssd_ms <= 300),
  source text NOT NULL DEFAULT 'Zepp/Amazfit' CHECK (length(btrim(source)) BETWEEN 1 AND 80),
  entry_mode text NOT NULL DEFAULT 'manual_measurement' CHECK (entry_mode IN ('manual_measurement')),
  notes text CHECK (notes IS NULL OR length(notes) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_hrv_measurements_user_date_time UNIQUE (user_id, metric_date, measured_time)
);

COMMENT ON TABLE public.hrv_measurements IS
  'Manuell erfasste HRV-Einzelmessungen (RMSSD in ms) mit Datum und Uhrzeit. Bleiben als Originalmessungen erhalten.';

CREATE INDEX IF NOT EXISTS idx_hrv_measurements_user_date_time
  ON public.hrv_measurements (user_id, metric_date DESC, measured_time ASC);

-- ----------------------------------------------------------------------------
-- 3. Trigger fuer automatische updated_at-Pflege
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_hrv_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_hrv_daily_entries_updated_at ON public.hrv_daily_entries;
CREATE TRIGGER trg_hrv_daily_entries_updated_at
  BEFORE UPDATE ON public.hrv_daily_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.set_hrv_updated_at();

DROP TRIGGER IF EXISTS trg_hrv_measurements_updated_at ON public.hrv_measurements;
CREATE TRIGGER trg_hrv_measurements_updated_at
  BEFORE UPDATE ON public.hrv_measurements
  FOR EACH ROW
  EXECUTE FUNCTION public.set_hrv_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security (RLS) & Berechtigungen (Defense-in-Depth)
-- ----------------------------------------------------------------------------
ALTER TABLE public.hrv_daily_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hrv_measurements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.hrv_daily_entries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hrv_measurements FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.hrv_daily_entries TO service_role, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.hrv_measurements TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.set_hrv_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_hrv_updated_at() TO service_role, authenticated;

-- Policies: public.hrv_daily_entries
DROP POLICY IF EXISTS "Users can read own hrv daily entries" ON public.hrv_daily_entries;
CREATE POLICY "Users can read own hrv daily entries"
  ON public.hrv_daily_entries
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own hrv daily entries" ON public.hrv_daily_entries;
CREATE POLICY "Users can insert own hrv daily entries"
  ON public.hrv_daily_entries
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own hrv daily entries" ON public.hrv_daily_entries;
CREATE POLICY "Users can update own hrv daily entries"
  ON public.hrv_daily_entries
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own hrv daily entries" ON public.hrv_daily_entries;
CREATE POLICY "Users can delete own hrv daily entries"
  ON public.hrv_daily_entries
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- Policies: public.hrv_measurements
DROP POLICY IF EXISTS "Users can read own hrv measurements" ON public.hrv_measurements;
CREATE POLICY "Users can read own hrv measurements"
  ON public.hrv_measurements
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own hrv measurements" ON public.hrv_measurements;
CREATE POLICY "Users can insert own hrv measurements"
  ON public.hrv_measurements
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own hrv measurements" ON public.hrv_measurements;
CREATE POLICY "Users can update own hrv measurements"
  ON public.hrv_measurements
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own hrv measurements" ON public.hrv_measurements;
CREATE POLICY "Users can delete own hrv measurements"
  ON public.hrv_measurements
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

COMMIT;
