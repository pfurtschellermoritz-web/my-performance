-- ============================================================================
-- Strava Integration Migration (Schritt A)
-- Projekt: my-performance (Expo App + Supabase Edge Functions)
--
-- WICHTIG:
-- - Bestehende Tabellen (insbesondere public.daily_health_metrics und
--   public.health_snapshots) sowie Amazfit-Funktionen bleiben unveraendert.
-- - Alle bestehenden Daten bleiben vollstaendig erhalten.
-- - Row Level Security (RLS) ist auf allen neuen Tabellen aktiviert.
-- - OAuth-Tokens (strava_connections) und Einmal-States (strava_oauth_states)
--   sind fuer anon und authenticated komplett gesperrt (nur service_role).
-- - Client-Leserechte (authenticated) gelten ausschliesslich fuer eigene Daten
--   in strava_connection_status (ohne Tokens) und strava_activities.
-- - Standard-Zeitzone fuer Tageszuordnungen: Europe/Vienna.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabelle: public.strava_oauth_states (rein serverseitig)
-- Kurzlebige Einmal-States fuer CSRF-Schutz und sichere User-Zuordnung im OAuth-Callback.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.strava_oauth_states (
  state text PRIMARY KEY CHECK (length(btrim(state)) BETWEEN 32 AND 256),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_scope text NOT NULL CHECK (
    requested_scope IN ('read,activity:read', 'read,activity:read_all')
  ),
  return_url text NOT NULL CHECK (length(btrim(return_url)) BETWEEN 1 AND 1000),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.strava_oauth_states IS
  'Serverseitige Einmal-States fuer Strava OAuth 2.0 (CSRF-Schutz & Zuordnung zu auth.users). Kein Client-Zugriff.';

CREATE INDEX IF NOT EXISTS idx_strava_oauth_states_user_id
  ON public.strava_oauth_states (user_id);

CREATE INDEX IF NOT EXISTS idx_strava_oauth_states_expires_at
  ON public.strava_oauth_states (expires_at);

-- ----------------------------------------------------------------------------
-- 2. Tabelle: public.strava_connections (rein serverseitig, Token-Speicher)
-- Enthaelt Access- und Refresh-Tokens. Fuer anon und authenticated vollstaendig gesperrt.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.strava_connections (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  strava_athlete_id bigint NOT NULL UNIQUE CHECK (strava_athlete_id > 0),
  athlete_firstname text,
  athlete_lastname text,
  access_token text NOT NULL CHECK (length(btrim(access_token)) > 0),
  refresh_token text NOT NULL CHECK (length(btrim(refresh_token)) > 0),
  token_expires_at timestamptz NOT NULL,
  granted_scope text NOT NULL CHECK (length(btrim(granted_scope)) > 0),
  includes_private boolean NOT NULL DEFAULT false,
  connected_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.strava_connections IS
  'Rein serverseitige Strava-OAuth-Tokens je Supabase-Benutzer. Niemals fuer anon oder authenticated lesbar.';

-- ----------------------------------------------------------------------------
-- 3. Tabelle: public.strava_connection_status (Client-lesbar, tokenfrei)
-- Sichere Status-Tabelle fuer die Expo-App ohne jegliche Token-Spalten.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.strava_connection_status (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  is_connected boolean NOT NULL DEFAULT false,
  strava_athlete_id bigint CHECK (strava_athlete_id IS NULL OR strava_athlete_id > 0),
  athlete_display_name text,
  granted_scope text,
  includes_private boolean NOT NULL DEFAULT false,
  initial_backfill_done boolean NOT NULL DEFAULT false,
  last_sync_at timestamptz,
  last_sync_status text CHECK (
    last_sync_status IS NULL
    OR last_sync_status IN ('idle', 'syncing', 'success', 'error')
  ),
  last_sync_error text,
  synced_activity_count integer NOT NULL DEFAULT 0 CHECK (synced_activity_count >= 0),
  connected_at timestamptz,
  disconnected_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.strava_connection_status IS
  'Tokenfreier Strava-Verbindungsstatus fuer die Expo-App (per RLS auf auth.uid() = user_id beschraenkt).';

-- ----------------------------------------------------------------------------
-- 4. Tabelle: public.strava_activities (Client-lesbar, duplikatfrei)
-- Normalisierte Strava-Aktivitaeten (Laufen, Krafttraining/Gym, Sonstige).
-- UNIQUE (user_id, strava_activity_id) verhindert doppelte Importe zuverlaessig.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.strava_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  strava_activity_id bigint NOT NULL CHECK (strava_activity_id > 0),

  -- Basisdaten & Kategorisierung
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  sport_type text NOT NULL CHECK (length(btrim(sport_type)) > 0),
  legacy_type text,
  activity_category text NOT NULL CHECK (
    activity_category IN ('running', 'strength', 'other')
  ),

  -- Zeitpunkte & lokale Tageszuordnung (Europe/Vienna als Standard)
  start_date timestamptz NOT NULL,
  activity_date date NOT NULL,
  timezone text NOT NULL DEFAULT 'Europe/Vienna',

  -- Dauer, Distanz, Hoehenmeter & Tempo
  moving_time_sec integer NOT NULL CHECK (moving_time_sec >= 0),
  elapsed_time_sec integer NOT NULL CHECK (elapsed_time_sec >= 0),
  distance_m numeric(10,2) NOT NULL DEFAULT 0 CHECK (distance_m >= 0),
  total_elevation_gain_m numeric(8,2) NOT NULL DEFAULT 0 CHECK (total_elevation_gain_m >= 0),
  average_speed_mps numeric(8,4) CHECK (
    average_speed_mps IS NULL OR average_speed_mps >= 0
  ),
  max_speed_mps numeric(8,4) CHECK (
    max_speed_mps IS NULL OR max_speed_mps >= 0
  ),
  average_pace_sec_per_km integer CHECK (
    average_pace_sec_per_km IS NULL OR average_pace_sec_per_km > 0
  ),

  -- Herzfrequenz & Kalorien (nur echte Werte, sonst NULL)
  has_heartrate boolean NOT NULL DEFAULT false,
  average_heartrate numeric(5,1) CHECK (
    average_heartrate IS NULL OR average_heartrate BETWEEN 20 AND 250
  ),
  max_heartrate numeric(5,1) CHECK (
    max_heartrate IS NULL OR max_heartrate BETWEEN 20 AND 250
  ),
  calories_kcal numeric(8,1) CHECK (
    calories_kcal IS NULL OR calories_kcal >= 0
  ),

  -- Sichtbarkeit & Zusatzinfos
  is_private boolean NOT NULL DEFAULT false,
  is_manual boolean NOT NULL DEFAULT false,
  trainer boolean NOT NULL DEFAULT false,
  raw_summary jsonb,

  -- Audit-Zeitstempel
  synced_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_strava_activities_user_activity UNIQUE (user_id, strava_activity_id)
);

COMMENT ON TABLE public.strava_activities IS
  'Importierte Strava-Aktivitaeten je Benutzer (duplikatfrei ueber UNIQUE(user_id, strava_activity_id)).';

CREATE INDEX IF NOT EXISTS idx_strava_activities_user_start_desc
  ON public.strava_activities (user_id, start_date DESC);

CREATE INDEX IF NOT EXISTS idx_strava_activities_user_date_desc
  ON public.strava_activities (user_id, activity_date DESC);

CREATE INDEX IF NOT EXISTS idx_strava_activities_user_category_start
  ON public.strava_activities (user_id, activity_category, start_date DESC);

-- ----------------------------------------------------------------------------
-- 5. Hilfs-Trigger fuer updated_at und activity_date (Europe/Vienna)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_strava_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_strava_connections_updated_at ON public.strava_connections;
CREATE TRIGGER trg_strava_connections_updated_at
  BEFORE UPDATE ON public.strava_connections
  FOR EACH ROW
  EXECUTE FUNCTION public.set_strava_updated_at();

DROP TRIGGER IF EXISTS trg_strava_connection_status_updated_at ON public.strava_connection_status;
CREATE TRIGGER trg_strava_connection_status_updated_at
  BEFORE UPDATE ON public.strava_connection_status
  FOR EACH ROW
  EXECUTE FUNCTION public.set_strava_updated_at();

CREATE OR REPLACE FUNCTION public.set_strava_activity_defaults()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.timezone IS NULL OR length(btrim(NEW.timezone)) = 0 THEN
    NEW.timezone := 'Europe/Vienna';
  END IF;

  -- Falls activity_date nicht explizit gesetzt wurde, lokal in Europe/Vienna berechnen
  IF NEW.activity_date IS NULL THEN
    NEW.activity_date := (NEW.start_date AT TIME ZONE 'Europe/Vienna')::date;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_strava_activities_defaults ON public.strava_activities;
CREATE TRIGGER trg_strava_activities_defaults
  BEFORE INSERT OR UPDATE ON public.strava_activities
  FOR EACH ROW
  EXECUTE FUNCTION public.set_strava_activity_defaults();

-- ----------------------------------------------------------------------------
-- 6. Tagesaggregation: public.refresh_daily_strava_aggregates
-- Schreibt Tageswerte aus public.strava_activities sauber in die bereits
-- vorhandenen Strava-Spalten von public.daily_health_metrics, ohne bestehende
-- Amazfit-Messwerte oder Snapshot-Zeitstempel zu ueberschreiben.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refresh_daily_strava_aggregates(
  p_user_id uuid,
  p_dates date[] DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_date date;
  v_workout_count integer;
  v_duration_sec bigint;
  v_distance_m numeric;
  v_elevation_m numeric;
  v_first_start timestamptz;
  v_last_start timestamptz;
  v_processed integer := 0;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id darf nicht NULL sein.';
  END IF;

  -- Wenn p_dates NULL ist, alle betroffenen Aktivitaetstage des Nutzers neu berechnen
  FOR v_date IN
    SELECT DISTINCT d
    FROM (
      SELECT unnest(p_dates) AS d
      WHERE p_dates IS NOT NULL
      UNION
      SELECT activity_date AS d
      FROM public.strava_activities
      WHERE p_dates IS NULL
        AND user_id = p_user_id
    ) dates
    WHERE d IS NOT NULL
    ORDER BY d ASC
  LOOP
    SELECT
      COUNT(*)::integer,
      COALESCE(SUM(moving_time_sec), 0)::bigint,
      COALESCE(SUM(distance_m), 0)::numeric,
      COALESCE(SUM(total_elevation_gain_m), 0)::numeric,
      MIN(start_date),
      MAX(start_date)
    INTO
      v_workout_count,
      v_duration_sec,
      v_distance_m,
      v_elevation_m,
      v_first_start,
      v_last_start
    FROM public.strava_activities
    WHERE user_id = p_user_id
      AND activity_date = v_date;

    IF v_workout_count > 0 THEN
      INSERT INTO public.daily_health_metrics AS d (
        user_id,
        metric_date,
        timezone,
        strava_workout_count,
        strava_duration_sec,
        strava_distance_m,
        strava_elevation_gain_m,
        data_sources,
        first_recorded_at,
        last_recorded_at,
        snapshot_count
      )
      VALUES (
        p_user_id,
        v_date,
        'Europe/Vienna',
        LEAST(v_workout_count, 32767)::smallint,
        LEAST(v_duration_sec, 2147483647)::integer,
        ROUND(LEAST(v_distance_m, 99999999.99), 2)::numeric(10,2),
        ROUND(LEAST(v_elevation_m, 999999.99), 2)::numeric(8,2),
        ARRAY['strava']::text[],
        COALESCE(v_first_start, (v_date::timestamp AT TIME ZONE 'Europe/Vienna')),
        COALESCE(v_last_start, (v_date::timestamp AT TIME ZONE 'Europe/Vienna')),
        0
      )
      ON CONFLICT (user_id, metric_date) DO UPDATE
      SET
        -- Bestehende Amazfit-Werte sowie first_recorded_at/last_recorded_at bleiben unberuehrt
        strava_workout_count = EXCLUDED.strava_workout_count,
        strava_duration_sec = EXCLUDED.strava_duration_sec,
        strava_distance_m = EXCLUDED.strava_distance_m,
        strava_elevation_gain_m = EXCLUDED.strava_elevation_gain_m,
        data_sources = (
          SELECT ARRAY(
            SELECT DISTINCT src
            FROM unnest(d.data_sources || ARRAY['strava']::text[]) AS src
            WHERE src IS NOT NULL AND length(btrim(src)) > 0
            ORDER BY src
          )
        ),
        updated_at = now();
    ELSE
      -- Falls fuer diesen Tag keine Strava-Aktivitaeten mehr existieren:
      -- nur Strava-Spalten leeren, bestehende Amazfit-Zeile niemals loeschen
      UPDATE public.daily_health_metrics
      SET
        strava_workout_count = NULL,
        strava_duration_sec = NULL,
        strava_distance_m = NULL,
        strava_elevation_gain_m = NULL,
        data_sources = array_remove(data_sources, 'strava'),
        updated_at = now()
      WHERE user_id = p_user_id
        AND metric_date = v_date;
    END IF;

    v_processed := v_processed + 1;
  END LOOP;

  RETURN v_processed;
END;
$$;

COMMENT ON FUNCTION public.refresh_daily_strava_aggregates(uuid, date[]) IS
  'Aggregiert Strava-Aktivitaeten je Tag (Europe/Vienna) in public.daily_health_metrics ohne Amazfit-Daten zu ueberschreiben.';

-- ----------------------------------------------------------------------------
-- 7. Aufraeum-Funktion fuer abgelaufene OAuth-States (rein serverseitig)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_expired_strava_oauth_states()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.strava_oauth_states
  WHERE expires_at < now()
     OR used_at IS NOT NULL;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Row Level Security (RLS) & Berechtigungen (Defense-in-Depth)
-- ----------------------------------------------------------------------------
ALTER TABLE public.strava_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.strava_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.strava_connection_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.strava_activities ENABLE ROW LEVEL SECURITY;

-- Alle Standardrechte fuer PUBLIC, anon und authenticated entziehen
REVOKE ALL ON TABLE public.strava_oauth_states FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.strava_connections FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.strava_connection_status FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.strava_activities FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role, authenticated;

-- Serverseitige Vollzugriffe ausschliesslich fuer service_role (Edge Functions)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strava_oauth_states TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strava_connections TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strava_connection_status TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.strava_activities TO service_role;

-- Client-Leserechte ausschliesslich auf tokenfreie Status-Tabelle und eigene Aktivitaeten
-- WICHTIG: strava_oauth_states und strava_connections erhalten KEINERLEI Rechte fuer anon/authenticated!
GRANT SELECT ON TABLE public.strava_connection_status TO authenticated;
GRANT SELECT ON TABLE public.strava_activities TO authenticated;

-- Funktionen ausschliesslich fuer service_role ausfuehrbar
REVOKE ALL ON FUNCTION public.set_strava_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_strava_activity_defaults() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refresh_daily_strava_aggregates(uuid, date[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_expired_strava_oauth_states() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.set_strava_updated_at() TO service_role;
GRANT EXECUTE ON FUNCTION public.set_strava_activity_defaults() TO service_role;
GRANT EXECUTE ON FUNCTION public.refresh_daily_strava_aggregates(uuid, date[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_strava_oauth_states() TO service_role;

-- RLS-Policies fuer authenticated (nur eigene Zeilen, ausschliesslich SELECT)
DROP POLICY IF EXISTS "Users can read own strava connection status" ON public.strava_connection_status;
CREATE POLICY "Users can read own strava connection status"
  ON public.strava_connection_status
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can read own strava activities" ON public.strava_activities;
CREATE POLICY "Users can read own strava activities"
  ON public.strava_activities
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

COMMIT;
