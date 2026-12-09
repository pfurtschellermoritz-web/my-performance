import {
  formatActivityDuration,
  formatDistanceKm,
  formatPaceMinPerKm,
} from '@/services/strava';
import type {
  NormalizedHrZoneBucket,
  NormalizedSplitMetric,
  StravaActivityDetailRow,
} from '@/services/strava-activity-detail';

export interface RouteMapViewModel {
  mode: 'route' | 'coords_only' | 'no_gps';
  badgeText: string;
  svgWidth: number;
  svgHeight: number;
  pathD: string | null;
  startPoint: { x: number; y: number } | null;
  endPoint: { x: number; y: number } | null;
  pointCount: number;
  startCoordText: string | null;
  endCoordText: string | null;
  emptyTitle: string | null;
  emptyMessage: string | null;
}

export interface SplitRowViewModel {
  split: number;
  label: string;
  isPartial: boolean;
  distanceText: string;
  movingTimeText: string;
  paceText: string;
  elevationText: string;
  avgHrText: string;
  barWidthPct: number;
  isFastest: boolean;
}

export interface SplitsSectionViewModel {
  hasSplits: boolean;
  rows: SplitRowViewModel[];
  fastestSplitNumber: number | null;
  fastestPaceText: string | null;
  emptyMessage: string | null;
}

export interface HrZoneBarViewModel {
  zone: number;
  zoneLabel: string;
  bpmRangeText: string;
  timeText: string;
  pct: number;
  pctText: string;
  barWidthPct: number;
  color: string;
}

export interface HrZonesSectionViewModel {
  hasZones: boolean;
  zoneCount: number;
  badgeText: string;
  subtitleText: string | null;
  totalTimeText: string | null;
  zones: HrZoneBarViewModel[];
  emptyMessage: string | null;
}

/**
 * Dekodiert eine Google/Strava Encoded Polyline (Praezision 1e5) in [lat, lng][]-Koordinaten.
 */
export function decodeStravaPolyline(encoded: string | null | undefined): [number, number][] {
  if (!encoded || encoded.trim().length === 0) return [];
  const str = encoded.trim();
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < str.length) {
    let shift = 0;
    let result = 0;
    let byte = 0;
    do {
      if (index >= str.length) return points;
      byte = str.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= str.length) return points;
      byte = str.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    const latDeg = lat / 1e5;
    const lngDeg = lng / 1e5;
    if (
      Number.isFinite(latDeg) &&
      Number.isFinite(lngDeg) &&
      latDeg >= -90 &&
      latDeg <= 90 &&
      lngDeg >= -180 &&
      lngDeg <= 180
    ) {
      points.push([latDeg, lngDeg]);
    }
  }

  return points;
}

function formatCoordPair(pair: [number, number] | null | undefined): string | null {
  if (!Array.isArray(pair) || pair.length !== 2) return null;
  const lat = Number(pair[0]);
  const lng = Number(pair[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`;
}

/**
 * Erstellt das GPS-Streckenkarten-ViewModel fuer OLED-SVG-Rendering.
 * Zeichnet strikt NUR dann eine Strecke, wenn `has_route_polyline === true` und >= 2 gueltige
 * Polyline-Punkte vorliegen. Taeuscht niemals eine Strecke aus blossen Start-/Zielkoordinaten vor!
 */
export function buildRouteMapViewModel(
  detail: StravaActivityDetailRow | null | undefined,
  svgWidth = 320,
  svgHeight = 180
): RouteMapViewModel {
  if (!detail) {
    return {
      mode: 'no_gps',
      badgeText: 'KEIN GPS',
      svgWidth,
      svgHeight,
      pathD: null,
      startPoint: null,
      endPoint: null,
      pointCount: 0,
      startCoordText: null,
      endCoordText: null,
      emptyTitle: 'Keine GPS-Strecke verfügbar',
      emptyMessage: 'Für diese Aktivität wurden noch keine GPS-Streckendaten geladen.',
    };
  }

  const startCoordText = formatCoordPair(detail.start_latlng);
  const endCoordText = formatCoordPair(detail.end_latlng);

  // Strenge Pruefung auf has_route_polyline: nur dann darf eine Streckenlinie gezeichnet werden!
  if (detail.has_route_polyline) {
    const rawPoly = detail.map_polyline || detail.map_summary_polyline;
    const coords = decodeStravaPolyline(rawPoly);
    if (coords.length >= 2) {
      // Aspekt-treue Projektion inkl. cos(avgLat)-Korrektur fuer reale Proportionen (z. B. Europa/Wien)
      const avgLat = coords.reduce((sum, p) => sum + p[0], 0) / coords.length;
      const cosLat = Math.max(0.1, Math.cos((avgLat * Math.PI) / 180));

      const projected = coords.map(([lat, lng]) => ({
        x: lng * cosLat,
        y: -lat, // Nord = oben
      }));

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of projected) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }

      const pad = 18;
      const drawW = Math.max(1, svgWidth - pad * 2);
      const drawH = Math.max(1, svgHeight - pad * 2);
      const spanX = Math.max(1e-7, maxX - minX);
      const spanY = Math.max(1e-7, maxY - minY);
      const scale = Math.min(drawW / spanX, drawH / spanY);

      const usedW = spanX * scale;
      const usedH = spanY * scale;
      const offsetX = pad + (drawW - usedW) / 2;
      const offsetY = pad + (drawH - usedH) / 2;

      // Bei sehr vielen Punkten gleichmaessig auf max. 450 SVG-Punkte ausduennen (fluessiges Rendering)
      const maxRenderPoints = 450;
      const step = projected.length > maxRenderPoints ? projected.length / maxRenderPoints : 1;
      const sampled: { x: number; y: number }[] = [];
      for (let i = 0; i < projected.length; i += step) {
        const pt = projected[Math.floor(i)];
        sampled.push({
          x: offsetX + (pt.x - minX) * scale,
          y: offsetY + (pt.y - minY) * scale,
        });
      }
      const lastRaw = projected[projected.length - 1];
      const lastPoint = {
        x: offsetX + (lastRaw.x - minX) * scale,
        y: offsetY + (lastRaw.y - minY) * scale,
      };
      if (sampled.length > 0) {
        sampled[sampled.length - 1] = lastPoint;
      }

      const pathD = sampled
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(' ');

      return {
        mode: 'route',
        badgeText: 'GPS-STRECKE',
        svgWidth,
        svgHeight,
        pathD,
        startPoint: sampled[0] ?? null,
        endPoint: lastPoint,
        pointCount: coords.length,
        startCoordText,
        endCoordText,
        emptyTitle: null,
        emptyMessage: null,
      };
    }
  }

  // Nur Start-/Zielkoordinaten vorhanden, aber KEINE Strecken-Polyline -> niemals Strecke vortaeuschen!
  if (detail.has_gps && (startCoordText || endCoordText)) {
    return {
      mode: 'coords_only',
      badgeText: 'NUR KOORDINATEN',
      svgWidth,
      svgHeight,
      pathD: null,
      startPoint: null,
      endPoint: null,
      pointCount: 0,
      startCoordText,
      endCoordText,
      emptyTitle: 'Keine vollständige Strecken-Polyline vorhanden',
      emptyMessage:
        'Für diese Aktivität liegen nur Start-/Zielkoordinaten vor (z. B. durch Strava-Privatsphärezone). Es wird keine künstliche Strecke gezeichnet.',
    };
  }

  return {
    mode: 'no_gps',
    badgeText: 'KEIN GPS',
    svgWidth,
    svgHeight,
    pathD: null,
    startPoint: null,
    endPoint: null,
    pointCount: 0,
    startCoordText: null,
    endCoordText: null,
    emptyTitle: 'Keine GPS-Daten aufgezeichnet',
    emptyMessage:
      'Diese Einheit wurde ohne GPS-Strecke aufgezeichnet (z. B. Indoor, Laufband, Krafttraining oder manueller Eintrag).',
  };
}

/**
 * Erstellt das Kilometer-Splits-ViewModel ohne Schaetzungen.
 */
export function buildSplitsViewModel(
  detail: StravaActivityDetailRow | null | undefined
): SplitsSectionViewModel {
  const rawSplits: NormalizedSplitMetric[] =
    detail?.has_splits && Array.isArray(detail.splits_metric) ? detail.splits_metric : [];

  if (rawSplits.length === 0) {
    return {
      hasSplits: false,
      rows: [],
      fastestSplitNumber: null,
      fastestPaceText: null,
      emptyMessage: 'Für diese Aktivität liegen keine Kilometer-Splits auf Strava vor.',
    };
  }

  const validPaces = rawSplits
    .map((s) => s.paceSecPerKm)
    .filter((p): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0);

  // Schnellster voller Kilometer (>= 950 m) fuer gruene Hervorhebung
  const fullSplitsWithPace = rawSplits.filter(
    (s) => s.distanceM >= 950 && typeof s.paceSecPerKm === 'number' && s.paceSecPerKm > 0
  );
  const fastestFull =
    fullSplitsWithPace.length > 0
      ? [...fullSplitsWithPace].sort(
          (a, b) => (a.paceSecPerKm ?? Infinity) - (b.paceSecPerKm ?? Infinity)
        )[0]
      : null;

  const minPace = validPaces.length > 0 ? Math.min(...validPaces) : 0;
  const maxPace = validPaces.length > 0 ? Math.max(...validPaces) : 0;
  const paceSpan = Math.max(1, maxPace - minPace);

  const rows: SplitRowViewModel[] = rawSplits.map((s) => {
    const isPartial = s.distanceM < 950;
    const distanceText = formatDistanceKm(s.distanceM);
    const movingTimeText =
      s.movingTimeSec > 0 ? formatActivityDuration(s.movingTimeSec) : '—';
    const paceText =
      s.paceSecPerKm !== null ? (formatPaceMinPerKm(s.paceSecPerKm) ?? '—') : '—';

    const elevationText =
      s.elevationDiffM !== null
        ? `${s.elevationDiffM > 0 ? '+' : ''}${Math.round(s.elevationDiffM)} m`
        : '—';

    const avgHrText =
      s.averageHeartrate !== null ? `${Math.round(s.averageHeartrate)} bpm` : '—';

    // Schnellerer Kilometer -> laengerer Balken (zwischen 32 % und 100 %)
    let barWidthPct = 0;
    if (s.paceSecPerKm !== null && validPaces.length > 0) {
      if (maxPace === minPace) {
        barWidthPct = 82;
      } else {
        const relativeSpeed = (maxPace - s.paceSecPerKm) / paceSpan;
        barWidthPct = Math.round(32 + relativeSpeed * 68);
      }
    }

    return {
      split: s.split,
      label: isPartial ? `${distanceText}` : `KM ${s.split}`,
      isPartial,
      distanceText,
      movingTimeText,
      paceText,
      elevationText,
      avgHrText,
      barWidthPct,
      isFastest: Boolean(fastestFull && fastestFull.split === s.split),
    };
  });

  return {
    hasSplits: true,
    rows,
    fastestSplitNumber: fastestFull?.split ?? null,
    fastestPaceText:
      fastestFull?.paceSecPerKm !== null && fastestFull?.paceSecPerKm !== undefined
        ? (formatPaceMinPerKm(fastestFull.paceSecPerKm) ?? null)
        : null,
    emptyMessage: null,
  };
}

const ZONE_COLOR_PALETTE = [
  '#5CA8FF', // Z1 – Locker / Regeneration (Blau)
  '#2CE08B', // Z2 – Grundlagenausdauer (Gruen)
  '#F5C451', // Z3 – Tempo / Aerob (Gelb)
  '#FF8A5B', // Z4 – Schwelle (Orange)
  '#FF4D5E', // Z5 – Maximal (Koralle/Rot)
  '#C77DFF', // Z6+ – Dynamische Zusatz-Zonen (Violett)
  '#FF66B3', // Z7+ – Dynamische Zusatz-Zonen (Magenta)
];

function getZoneColor(zoneIndex: number, totalZones: number): string {
  if (zoneIndex < ZONE_COLOR_PALETTE.length) {
    return ZONE_COLOR_PALETTE[zoneIndex];
  }
  const normalizedIdx = Math.min(
    ZONE_COLOR_PALETTE.length - 1,
    Math.floor((zoneIndex / Math.max(1, totalZones)) * ZONE_COLOR_PALETTE.length)
  );
  return ZONE_COLOR_PALETTE[normalizedIdx];
}

function formatBpmRange(bucket: NormalizedHrZoneBucket): string {
  if (bucket.minBpm <= 0 && bucket.maxBpm !== null) {
    return `< ${bucket.maxBpm} bpm`;
  }
  if (bucket.maxBpm === null) {
    return `> ${bucket.minBpm} bpm`;
  }
  return `${bucket.minBpm}–${bucket.maxBpm} bpm`;
}

/**
 * Erstellt das dynamische Herzfrequenzzonen-ViewModel (beliebige Zonenanzahl).
 * Erfindet niemals Zonen bei fehlenden Daten.
 */
export function buildHrZonesViewModel(
  detail: StravaActivityDetailRow | null | undefined
): HrZonesSectionViewModel {
  const rawZones =
    detail?.has_hr_zones &&
    detail.hr_zones_source === 'strava_zones' &&
    Array.isArray(detail.hr_zones)
      ? detail.hr_zones
      : [];

  if (rawZones.length === 0) {
    return {
      hasZones: false,
      zoneCount: 0,
      badgeText: 'NICHT VERFÜGBAR',
      subtitleText: null,
      totalTimeText: null,
      zones: [],
      emptyMessage:
        'Für diese Aktivität sind auf Strava keine persönlichen Herzfrequenzzonen verfügbar.',
    };
  }

  const totalTimeSec = rawZones.reduce((sum, z) => sum + Math.max(0, z.timeSec), 0);
  const maxPct = Math.max(1, ...rawZones.map((z) => z.pct));

  const zones: HrZoneBarViewModel[] = rawZones.map((z, idx) => ({
    zone: z.zone,
    zoneLabel: `Zone ${z.zone}`,
    bpmRangeText: formatBpmRange(z),
    timeText: z.timeSec > 0 ? formatActivityDuration(z.timeSec) : '0:00 Min.',
    pct: z.pct,
    pctText: `${z.pct.toFixed(1).replace('.', ',')} %`,
    barWidthPct: z.timeSec > 0 ? Math.max(4, Math.round((z.pct / maxPct) * 100)) : 0,
    color: getZoneColor(idx, rawZones.length),
  }));

  const badgeText = detail?.hr_zones_custom
    ? `PERSÖNLICH (${rawZones.length} ZONEN)`
    : `STRAVA (${rawZones.length} ZONEN)`;

  const subtitleParts: string[] = [];
  if (detail?.hr_zones_sensor_based === true) {
    subtitleParts.push('Sensorbasiert');
  }
  if (detail?.hr_zones_custom === true) {
    subtitleParts.push('Benutzerdefinierte Grenzen');
  } else if (detail?.hr_zones_custom === false) {
    subtitleParts.push('Strava-Standardzonen');
  }

  return {
    hasZones: true,
    zoneCount: rawZones.length,
    badgeText,
    subtitleText: subtitleParts.length > 0 ? subtitleParts.join(' · ') : null,
    totalTimeText: totalTimeSec > 0 ? formatActivityDuration(totalTimeSec) : null,
    zones,
    emptyMessage: null,
  };
}
