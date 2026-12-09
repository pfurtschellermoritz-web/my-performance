-- ============================================================================
-- My Performance 2.0 – Phase 2, AP 2.1: Strava Aktivitaets-Detail-Cache
-- Projekt: my-performance (Expo App + Supabase Edge Functions)
--
-- WICHTIG (streng additiv):
-- - Bestehende Tabellen (insbesondere public.strava_activities,
--   public.daily_health_metrics, Marathonplan-, HRV- und Recovery-Tabellen)
--   sowie bestehende Daten und Funktionen bleiben vollstaendig unveraendert.
-- - Row Level Security (RLS) ist strikt aktiviert.
-- - Authentifizierte Benutzer duerfen ausschliesslich ihre eigenen Zeilen lesen
--   (SELECT mit auth.uid() = user_id).
-- - Schreibrechte (INSERT, UPDATE, DELETE) liegen ausschliesslich bei
--   service_role (ueber die geplante Edge Function strava-activity-detail).
-- - Ein BEFORE INSERT OR UPDATE Trigger garantiert auf Datenbankebene, dass
--   activity_id, user_id und strava_activity_id immer zu exakt derselben Zeile
--   in public.strava_activities gehoeren – ohne public.strava_activities zu aendern.
-- - HF-Zonen werden dynamisch als JSONB-Array gespeichert (keine feste
--   Beschraenkung auf 5 Zonen).
-- - Fehlende GPS-, Split- oder HF-Daten werden sauber ueber NULL und explizite
--   Verfuegbarkeits-Flags abgebildet und bidirektional per CHECK-Constraints
--   abgesichert (niemals kuenstliche oder geschaetzte Werte).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabelle: public.strava_activity_details
-- Dauerhafter On-Demand-Cache fuer Strava-Premium-Detaildaten je Aktivitaet:
-- - GPS-Polylines sowie Start- und Zielkoordinaten
-- - Kilometer-Splits (splits_metric)
-- - Persoenliche Herzfrequenzzonen (dynamische Zonenanzahl)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.strava_activity_details (
  activity_id uuid PRIMARY KEY
    REFERENCES public.strava_activities(id) ON DELETE CASCADE,
  user_id uuid NOT NULL
    REFERENCES auth.users(id) ON DELETE CASCADE,
  strava_activity_id bigint NOT NULL
    CHECK (strava_activity_id > 0),

  -- GPS-Streckenverlauf (NULL bei Indoor-, Laufband-, Kraft- oder manuellen Einheiten)
  map_polyline text,
  map_summary_polyline text,
  start_latlng double precision[]
    CHECK (
      start_latlng IS NULL
      OR (
        array_ndims(start_latlng) = 1
        AND cardinality(start_latlng) = 2
        AND start_latlng[1] IS NOT NULL
        AND start_latlng[2] IS NOT NULL
        AND start_latlng[1] BETWEEN -90 AND 90
        AND start_latlng[2] BETWEEN -180 AND 180
      )
    ),
  end_latlng double precision[]
    CHECK (
      end_latlng IS NULL
      OR (
        array_ndims(end_latlng) = 1
        AND cardinality(end_latlng) = 2
        AND end_latlng[1] IS NOT NULL
        AND end_latlng[2] IS NOT NULL
        AND end_latlng[1] BETWEEN -90 AND 90
        AND end_latlng[2] BETWEEN -180 AND 180
      )
    ),
  has_route_polyline boolean NOT NULL DEFAULT false,
  has_gps boolean NOT NULL DEFAULT false,

  -- Kilometer-Splits (normalisiertes JSONB-Array aus Strava splits_metric; NULL falls nicht vorhanden)
  splits_metric jsonb
    CHECK (splits_metric IS NULL OR jsonb_typeof(splits_metric) = 'array'),
  has_splits boolean NOT NULL DEFAULT false,

  -- Persoenliche Herzfrequenzzonen (dynamisches JSONB-Array aus GET /activities/{id}/zones;
  -- bewusst ohne feste Zonenanzahl, NULL falls keine HF-/Zonendaten verfuegbar)
  hr_zones jsonb
    CHECK (hr_zones IS NULL OR jsonb_typeof(hr_zones) = 'array'),
  hr_zones_custom boolean,
  hr_zones_sensor_based boolean,
  hr_zones_source text NOT NULL DEFAULT 'unavailable'
    CHECK (hr_zones_source IN ('strava_zones', 'unavailable')),
  has_hr_zones boolean NOT NULL DEFAULT false,

  -- Abruf- und Audit-Zeitstempel
  fetched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- Eindeutigkeit je Benutzer & Strava-Aktivitaet
  CONSTRAINT uq_strava_activity_details_user_activity
    UNIQUE (user_id, strava_activity_id),

  -- Zusaetzliche FK-Absicherung inkl. ON DELETE CASCADE (die exakte 1:1-Uebereinstimmung
  -- von activity_id + user_id + strava_activity_id mit derselben Zeile in strava_activities
  -- wird darueber hinaus durch trg_strava_activity_details_integrity erzwungen).
  CONSTRAINT fk_strava_activity_details_owner_activity
    FOREIGN KEY (user_id, strava_activity_id)
    REFERENCES public.strava_activities(user_id, strava_activity_id)
    ON DELETE CASCADE,

  -- Konsistenzpruefung 1a (bidirektional): has_route_polyline ist genau dann true,
  -- wenn eine tatsaechlich zeichenbare Strecken-Polyline vorliegt
  CONSTRAINT chk_strava_activity_details_route_polyline_consistency CHECK (
    has_route_polyline = (
      length(btrim(coalesce(map_polyline, ''))) > 0
      OR length(btrim(coalesce(map_summary_polyline, ''))) > 0
    )
  ),

  -- Konsistenzpruefung 1b (bidirektional): has_gps ist genau dann true, wenn eine
  -- Strecken-Polyline oder gueltige Start-/Zielkoordinaten vorliegen
  CONSTRAINT chk_strava_activity_details_gps_consistency CHECK (
    has_gps = (
      has_route_polyline
      OR start_latlng IS NOT NULL
      OR end_latlng IS NOT NULL
    )
  ),

  -- Konsistenzpruefung 2 (bidirektional): has_splits ist genau dann true, wenn ein gueltiges,
  -- nicht leeres Split-Array vorliegt (CASE garantiert sichere Auswertungsreihenfolge in PostgreSQL)
  CONSTRAINT chk_strava_activity_details_splits_consistency CHECK (
    CASE
      WHEN has_splits THEN
        splits_metric IS NOT NULL
        AND jsonb_typeof(splits_metric) = 'array'
        AND jsonb_array_length(splits_metric) > 0
      ELSE
        splits_metric IS NULL
        OR (jsonb_typeof(splits_metric) = 'array' AND jsonb_array_length(splits_metric) = 0)
    END
  ),

  -- Konsistenzpruefung 3 & 4 (bidirektional): has_hr_zones, hr_zones_source und hr_zones
  -- muessen vollstaendig konsistent sein (dynamische Zonenanzahl >= 1 bei has_hr_zones = true;
  -- 'unavailable' + leer/NULL bei false)
  CONSTRAINT chk_strava_activity_details_hr_zones_consistency CHECK (
    CASE
      WHEN has_hr_zones THEN
        hr_zones_source = 'strava_zones'
        AND hr_zones IS NOT NULL
        AND jsonb_typeof(hr_zones) = 'array'
        AND jsonb_array_length(hr_zones) > 0
      ELSE
        hr_zones_source = 'unavailable'
        AND (
          hr_zones IS NULL
          OR (jsonb_typeof(hr_zones) = 'array' AND jsonb_array_length(hr_zones) = 0)
        )
    END
  )
);

COMMENT ON TABLE public.strava_activity_details IS
  'Dauerhafter On-Demand-Detail-Cache fuer Strava-Aktivitaeten (GPS-Polylines, Kilometer-Splits, dynamische persoenliche HF-Zonen). Client-Zugriff nur SELECT auf eigene Zeilen; Schreiben ausschliesslich ueber service_role.';

-- ----------------------------------------------------------------------------
-- 2. Indizes
-- (activity_id ist bereits ueber PRIMARY KEY indiziert;
--  (user_id, strava_activity_id) ist bereits ueber UNIQUE indiziert.)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_strava_activity_details_user_fetched_desc
  ON public.strava_activity_details (user_id, fetched_at DESC);

-- ----------------------------------------------------------------------------
-- 3. Integritaets-Trigger fuer exakte Zeilen-Zuordnung in public.strava_activities
-- Garantiert ohne Aenderung an public.strava_activities, dass activity_id,
-- user_id und strava_activity_id zu exakt derselben Zeile gehoeren.
-- FOR KEY SHARE sperrt dieselbe Zeile mit derselben leichtgewichtigen Sperre wie
-- PostgreSQL-Foreign-Keys (blockiert keine normalen SELECTs/Nicht-Schluessel-UPDATEs,
-- schliesst aber TOCTOU-Race-Conditions bei gleichzeitigen Schluessel-UPDATEs/DELETEs).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_strava_activity_details_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_owner_user_id uuid;
  v_strava_activity_id bigint;
BEGIN
  SELECT sa.user_id, sa.strava_activity_id
    INTO v_owner_user_id, v_strava_activity_id
  FROM public.strava_activities AS sa
  WHERE sa.id = NEW.activity_id
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'Ungueltige activity_id (%): Keine passende Zeile in public.strava_activities gefunden.',
      NEW.activity_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NEW.user_id IS DISTINCT FROM v_owner_user_id
     OR NEW.strava_activity_id IS DISTINCT FROM v_strava_activity_id THEN
    RAISE EXCEPTION
      'Inkonsistente Aktivitaetszuordnung: activity_id (%), user_id (%) und strava_activity_id (%) muessen zu exakt derselben Zeile in public.strava_activities gehoeren.',
      NEW.activity_id, NEW.user_id, NEW.strava_activity_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_strava_activity_details_integrity
  ON public.strava_activity_details;

CREATE TRIGGER trg_strava_activity_details_integrity
  BEFORE INSERT OR UPDATE ON public.strava_activity_details
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_strava_activity_details_integrity();

-- ----------------------------------------------------------------------------
-- 4. Dedizierter updated_at-Trigger (veraendert keine bestehenden Funktionen)
-- SECURITY INVOKER mit festem search_path = public; wird ausschliesslich bei
-- UPDATEs durch service_role (einzige Rolle mit UPDATE-Recht) ausgefuehrt.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_strava_activity_details_updated_at()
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

DROP TRIGGER IF EXISTS trg_strava_activity_details_updated_at
  ON public.strava_activity_details;

CREATE TRIGGER trg_strava_activity_details_updated_at
  BEFORE UPDATE ON public.strava_activity_details
  FOR EACH ROW
  EXECUTE FUNCTION public.set_strava_activity_details_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (RLS) & Berechtigungen (Defense-in-Depth)
-- ----------------------------------------------------------------------------
ALTER TABLE public.strava_activity_details ENABLE ROW LEVEL SECURITY;

-- Alle Standardrechte fuer PUBLIC, anon und authenticated explizit entziehen
REVOKE ALL ON TABLE public.strava_activity_details FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role, authenticated;

-- Vollzugriff ausschliesslich fuer serverseitige Edge Functions (service_role)
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.strava_activity_details
  TO service_role;

-- Authentifizierte Benutzer erhalten ausschliesslich Leserechte (per RLS auf eigene Daten begrenzt)
GRANT SELECT
  ON TABLE public.strava_activity_details
  TO authenticated;

-- Beide Trigger-Funktionen ausschliesslich fuer service_role ausfuehrbar
REVOKE ALL ON FUNCTION public.enforce_strava_activity_details_integrity()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_strava_activity_details_integrity()
  TO service_role;

REVOKE ALL ON FUNCTION public.set_strava_activity_details_updated_at()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_strava_activity_details_updated_at()
  TO service_role;

-- RLS-Policy: Nur eigene Detaildaten lesbar (kein fremder Zugriff moeglich)
DROP POLICY IF EXISTS "Users can read own strava activity details"
  ON public.strava_activity_details;

CREATE POLICY "Users can read own strava activity details"
  ON public.strava_activity_details
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

COMMIT;
