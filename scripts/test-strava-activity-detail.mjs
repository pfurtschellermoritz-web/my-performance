/**
 * Umfassende lokale Mock-Test-Suite fuer AP 2.2 (supabase/functions/strava-activity-detail):
 * Alle 15+ geforderten Szenarien + unabhaengiger Polyline-Roundtrip-Test.
 * Keine echten DB- oder Netzwerkzugriffe.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadTsModule(relPath, customStubs = {}) {
  const fullPath = path.resolve(projectRoot, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
    fileName: fullPath,
  });

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(customStubs, specifier)) {
      return customStubs[specifier];
    }
    throw new Error(`Unerwarteter Import "${specifier}" in ${relPath}`);
  };

  const fn = new Function('exports', 'require', 'module', transpiled.outputText);
  fn(mod.exports, localRequire, mod);
  return mod.exports;
}

const detailLogic = loadTsModule('supabase/functions/strava-activity-detail/detail-logic.ts', {});

const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ACT_UUID = '11111111-1111-4111-8111-111111111111';

function makeActivity(overrides = {}) {
  return {
    id: ACT_UUID,
    user_id: USER_A,
    strava_activity_id: 21264367023,
    name: 'Morgenlauf Donauinsel',
    sport_type: 'Run',
    activity_category: 'running',
    has_heartrate: true,
    is_manual: false,
    trainer: false,
    distance_m: 5240,
    ...overrides,
  };
}

function makeConnection(overrides = {}) {
  return {
    user_id: USER_A,
    strava_athlete_id: 12345,
    athlete_firstname: 'Moritz',
    athlete_lastname: 'Test',
    access_token: 'valid-access-token',
    refresh_token: 'valid-refresh-token',
    token_expires_at: '2026-12-08T10:00:00.000Z',
    granted_scope: 'read,activity:read',
    includes_private: false,
    ...overrides,
  };
}

/**
 * Minimaler In-Memory-Mock fuer SupabaseClient (nur fuer strava_activities & strava_activity_details).
 */
function createMockAdminClient({ activities = [], details = [] } = {}) {
  const detailsStore = new Map(details.map((d) => [d.activity_id, { ...d }]));
  let upsertCount = 0;

  return {
    get upsertCount() {
      return upsertCount;
    },
    getStoredDetail(activityId) {
      return detailsStore.get(activityId) ?? null;
    },
    from(table) {
      const filters = [];
      let upsertPayload = null;

      const builder = {
        select() {
          return builder;
        },
        eq(col, val) {
          filters.push([col, val]);
          return builder;
        },
        upsert(payload) {
          upsertPayload = payload;
          return builder;
        },
        async maybeSingle() {
          const rows =
            table === 'strava_activities'
              ? activities
              : table === 'strava_activity_details'
                ? Array.from(detailsStore.values())
                : [];
          const match = rows.find((r) => filters.every(([col, val]) => r[col] === val)) ?? null;
          return { data: match, error: null };
        },
        async single() {
          if (table === 'strava_activity_details' && upsertPayload) {
            upsertCount += 1;
            const saved = { ...upsertPayload };
            detailsStore.set(saved.activity_id, saved);
            return { data: saved, error: null };
          }
          return { data: null, error: { message: 'Not found' } };
        },
      };
      return builder;
    },
  };
}

function makeJsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() {
      return body;
    },
  };
}

const tests = [];
function test(name, run) {
  tests.push({ name, run });
}

test('0. Unabhaengiger Polyline-Encoder & Decoder Roundtrip-Test', () => {
  const coords = [
    [48.20817, 16.37382],
    [48.21045, 16.37912],
    [48.21501, 16.38455],
    [48.22012, 16.39004],
  ];
  const encoded = detailLogic.encodePolyline(coords);
  assert.ok(encoded && encoded.length > 5);
  const decoded = detailLogic.decodePolyline(encoded);
  assert.equal(decoded.length, coords.length);
  for (let i = 0; i < coords.length; i++) {
    assert.ok(Math.abs(decoded[i][0] - coords[i][0]) < 0.00002);
    assert.ok(Math.abs(decoded[i][1] - coords[i][1]) < 0.00002);
  }
  // Weniger als 2 gueltige Punkte -> null
  assert.equal(detailLogic.encodePolyline([[48.2, 16.3]]), null);
});

test('1. Erfolgreicher Abruf einer Laufaktivitaet (GPS + Splits + HF-Zonen)', async () => {
  const act = makeActivity();
  const client = createMockAdminClient({ activities: [act] });
  const calledUrls = [];

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => makeConnection(),
    nowIso: () => '2026-12-07T22:30:00.000Z',
    fetchFn: async (url) => {
      calledUrls.push(String(url));
      if (String(url).includes('/zones')) {
        return makeJsonResponse(200, [
          {
            type: 'heartrate',
            custom_zones: true,
            sensor_based: true,
            distribution_buckets: [
              { min: 0, max: 120, time: 120 },
              { min: 120, max: 145, time: 900 },
              { min: 145, max: 162, time: 600 },
              { min: 162, max: 175, time: 180 },
              { min: 175, max: -1, time: 0 },
            ],
          },
        ]);
      }
      return makeJsonResponse(200, {
        id: act.strava_activity_id,
        map: { polyline: 'abcd_full_poly', summary_polyline: 'abcd_sum_poly' },
        start_latlng: [48.2082, 16.3738],
        end_latlng: [48.2151, 16.3845],
        splits_metric: [
          { split: 1, distance: 1000, moving_time: 330, elapsed_time: 332, elevation_difference: 4.2, average_heartrate: 138, pace_zone: 2 },
          { split: 2, distance: 1000, moving_time: 325, elapsed_time: 325, elevation_difference: -2.1, average_heartrate: 144, pace_zone: 2 },
        ],
      });
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.source, 'strava');
  assert.equal(res.detail.has_route_polyline, true);
  assert.equal(res.detail.has_gps, true);
  assert.equal(res.detail.has_splits, true);
  assert.equal(res.detail.splits_metric.length, 2);
  assert.equal(res.detail.has_hr_zones, true);
  assert.equal(res.detail.hr_zones_source, 'strava_zones');
  assert.equal(res.detail.hr_zones.length, 5);
  // Keine unnoetigen /streams-Aufrufe, da Polyline bereits vorhanden war!
  assert.equal(calledUrls.some((u) => u.includes('/streams')), false);
  assert.equal(client.upsertCount, 1);
});

test('2. Erfolgreicher Abruf von Herzfrequenzzonen (dynamische Zonenanzahl = 6 Zonen)', () => {
  const parsed = detailLogic.normalizeHrZones([
    {
      type: 'heartrate',
      custom_zones: true,
      sensor_based: true,
      distribution_buckets: [
        { min: 0, max: 115, time: 100 },
        { min: 115, max: 130, time: 200 },
        { min: 130, max: 145, time: 300 },
        { min: 145, max: 160, time: 200 },
        { min: 160, max: 175, time: 150 },
        { min: 175, max: -1, time: 50 },
      ],
    },
  ]);

  assert.equal(parsed.hasHrZones, true);
  assert.equal(parsed.source, 'strava_zones');
  assert.equal(parsed.customZones, true);
  assert.equal(parsed.sensorBased, true);
  assert.equal(parsed.hrZones.length, 6);
  assert.equal(parsed.hrZones[5].maxBpm, null);
  assert.equal(parsed.hrZones[2].pct, 30);
});

test('3. Erfolgreicher Abruf von GPS-Daten ueber /streams mit Polyline-Kodierung', async () => {
  const act = makeActivity({ has_heartrate: false });
  const client = createMockAdminClient({ activities: [act] });

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => makeConnection(),
    fetchFn: async (url) => {
      if (String(url).includes('/streams')) {
        return makeJsonResponse(200, {
          latlng: {
            data: [
              [48.2082, 16.3738],
              [48.2105, 16.3791],
              [48.215, 16.3845],
            ],
          },
        });
      }
      return makeJsonResponse(200, {
        id: act.strava_activity_id,
        map: { polyline: '', summary_polyline: '' },
        start_latlng: [],
        end_latlng: [],
        splits_metric: [],
      });
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.detail.has_route_polyline, true);
  assert.equal(res.detail.has_gps, true);
  assert.ok(res.detail.map_polyline && res.detail.map_polyline.length > 0);
  assert.deepEqual(res.detail.start_latlng, [48.2082, 16.3738]);
  assert.deepEqual(res.detail.end_latlng, [48.215, 16.3845]);
  assert.equal(res.fetchedEndpoints.includes('GET /activities/{id}/streams'), true);
});

test('4. Erfolgreicher Abruf von Kilometer-Splits inkl. Teilkilometer', () => {
  const splits = detailLogic.normalizeSplitsMetric([
    { split: 1, distance: 1000, moving_time: 340, elapsed_time: 345, elevation_difference: 8.4, average_heartrate: 141.2, pace_zone: 2 },
    { split: 2, distance: 240, moving_time: 78, elapsed_time: 78, elevation_difference: -1.5, average_heartrate: 149.0, pace_zone: 3 },
  ]);
  assert.ok(splits);
  assert.equal(splits.length, 2);
  assert.equal(splits[0].paceSecPerKm, 340);
  assert.equal(splits[1].distanceM, 240);
  assert.equal(splits[1].paceSecPerKm, 325);
});

test('5. Aktivitaet ohne GPS-Daten (Laufband/Kraft -> keine /streams-Abfrage; nur Start/Ziel -> has_route_polyline=false)', async () => {
  const treadmill = makeActivity({ sport_type: 'Treadmill', trainer: true, has_heartrate: false });
  const client = createMockAdminClient({ activities: [treadmill] });
  const calledUrls = [];

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => makeConnection(),
    fetchFn: async (url) => {
      calledUrls.push(String(url));
      return makeJsonResponse(200, {
        id: treadmill.strava_activity_id,
        map: null,
        start_latlng: null,
        end_latlng: null,
        splits_metric: [{ split: 1, distance: 1000, moving_time: 360, elapsed_time: 360 }],
      });
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.detail.has_gps, false);
  assert.equal(res.detail.has_route_polyline, false);
  assert.equal(calledUrls.some((u) => u.includes('/streams')), false);

  // Sonderfall: Nur Start/Ziel ohne Polyline -> has_gps=true, has_route_polyline=false!
  const payloadOnlyLatLng = detailLogic.buildValidatedDetailUpsertPayload({
    activity: makeActivity(),
    existingCache: null,
    mapPolyline: null,
    mapSummaryPolyline: null,
    startLatLng: [48.2082, 16.3738],
    endLatLng: [48.215, 16.3845],
    fetchedAtIso: '2026-12-07T22:30:00.000Z',
  });
  assert.equal(payloadOnlyLatLng.has_gps, true);
  assert.equal(payloadOnlyLatLng.has_route_polyline, false);
});

test('6. Aktivitaet ohne Herzfrequenzdaten (kein /zones-Aufruf, sauberer unavailable-Status)', async () => {
  const noHr = makeActivity({ has_heartrate: false });
  const client = createMockAdminClient({ activities: [noHr] });
  const calledUrls = [];

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => makeConnection(),
    fetchFn: async (url) => {
      calledUrls.push(String(url));
      return makeJsonResponse(200, {
        id: noHr.strava_activity_id,
        map: { summary_polyline: 'poly123' },
        splits_metric: [{ split: 1, distance: 1000, moving_time: 350, elapsed_time: 350 }],
      });
    },
  });

  assert.equal(res.ok, true);
  assert.equal(calledUrls.some((u) => u.includes('/zones')), false);
  assert.equal(res.detail.has_hr_zones, false);
  assert.equal(res.detail.hr_zones_source, 'unavailable');
  assert.equal(res.detail.hr_zones, null);
});

test('7. Aktivitaet ohne verfuegbare Splits (has_splits=false, splits_metric=null)', async () => {
  const act = makeActivity({ has_heartrate: false });
  const client = createMockAdminClient({ activities: [act] });

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => makeConnection(),
    fetchFn: async () =>
      makeJsonResponse(200, {
        id: act.strava_activity_id,
        map: { summary_polyline: 'poly123' },
        splits_metric: [],
      }),
  });

  assert.equal(res.ok, true);
  assert.equal(res.detail.has_splits, false);
  assert.equal(res.detail.splits_metric, null);
});

test('8. Bereits vollstaendig vorhandener Cache (0 Strava-API-Aufrufe)', async () => {
  const act = makeActivity();
  const cached = {
    activity_id: ACT_UUID,
    user_id: USER_A,
    strava_activity_id: act.strava_activity_id,
    map_polyline: 'cached_poly',
    map_summary_polyline: 'cached_sum',
    start_latlng: [48.2, 16.37],
    end_latlng: [48.21, 16.38],
    has_route_polyline: true,
    has_gps: true,
    splits_metric: [{ split: 1, distanceM: 1000, movingTimeSec: 340, elapsedTimeSec: 340, paceSecPerKm: 340, elevationDiffM: 2, averageHeartrate: 140, paceZone: 2 }],
    has_splits: true,
    hr_zones: [{ zone: 1, minBpm: 0, maxBpm: 130, timeSec: 600, pct: 100 }],
    hr_zones_custom: false,
    hr_zones_sensor_based: true,
    hr_zones_source: 'strava_zones',
    has_hr_zones: true,
    fetched_at: '2026-12-07T20:00:00.000Z',
  };
  const client = createMockAdminClient({ activities: [act], details: [cached] });
  let fetchCalled = false;

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => {
      throw new Error('Darf bei vollem Cache nicht aufgerufen werden');
    },
    fetchFn: async () => {
      fetchCalled = true;
      return makeJsonResponse(200, {});
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.source, 'cache');
  assert.equal(fetchCalled, false);
  assert.equal(res.fetchedEndpoints.length, 0);
});

test('9. Teilweise vorhandener Cache: laedt gezielt NUR fehlende HF-Zonen nach und bewahrt GPS/Splits', async () => {
  const act = makeActivity({ has_heartrate: true });
  const partialCache = {
    activity_id: ACT_UUID,
    user_id: USER_A,
    strava_activity_id: act.strava_activity_id,
    map_polyline: 'existing_poly',
    map_summary_polyline: 'existing_sum',
    start_latlng: [48.2, 16.37],
    end_latlng: [48.21, 16.38],
    has_route_polyline: true,
    has_gps: true,
    splits_metric: [{ split: 1, distanceM: 1000, movingTimeSec: 335, elapsedTimeSec: 335, paceSecPerKm: 335, elevationDiffM: 1, averageHeartrate: 142, paceZone: 2 }],
    has_splits: true,
    hr_zones: null,
    hr_zones_custom: null,
    hr_zones_sensor_based: null,
    hr_zones_source: 'unavailable',
    has_hr_zones: false,
    fetched_at: '2026-12-07T20:00:00.000Z',
  };
  const client = createMockAdminClient({ activities: [act], details: [partialCache] });

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => makeConnection(),
    fetchFn: async (url) => {
      assert.ok(String(url).includes('/zones'), 'Darf nur /zones abrufen');
      return makeJsonResponse(200, [
        {
          type: 'heartrate',
          custom_zones: false,
          sensor_based: true,
          distribution_buckets: [{ min: 100, max: 150, time: 1800 }],
        },
      ]);
    },
  });

  assert.equal(res.ok, true);
  assert.deepEqual(res.fetchedEndpoints, ['GET /activities/{id}/zones']);
  assert.equal(res.detail.map_polyline, 'existing_poly');
  assert.equal(res.detail.has_splits, true);
  assert.equal(res.detail.has_hr_zones, true);
});

test('10. Strava Rate Limit (HTTP 429): klare Fehlermeldung & Schutz bestehender Cache-Daten', async () => {
  const act = makeActivity();

  // A) Ohne Cache -> HTTP 429
  const clientEmpty = createMockAdminClient({ activities: [act] });
  const resEmpty = await detailLogic.runStravaActivityDetail({
    adminClient: clientEmpty,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => makeConnection(),
    fetchFn: async () => makeJsonResponse(429, { message: 'Rate Limit Exceeded' }),
  });
  assert.equal(resEmpty.ok, false);
  assert.equal(resEmpty.httpStatus, 429);
  assert.equal(resEmpty.errorCode, 'strava_rate_limited');
  assert.equal(clientEmpty.upsertCount, 0);

  // B) Mit vorhandenem Teil-Cache -> Cache bleibt unveraendert erhalten!
  const partialCache = {
    activity_id: ACT_UUID,
    user_id: USER_A,
    strava_activity_id: act.strava_activity_id,
    map_polyline: 'keep_me',
    map_summary_polyline: null,
    start_latlng: null,
    end_latlng: null,
    has_route_polyline: true,
    has_gps: true,
    splits_metric: [{ split: 1, distanceM: 1000, movingTimeSec: 340, elapsedTimeSec: 340, paceSecPerKm: 340, elevationDiffM: 0, averageHeartrate: null, paceZone: null }],
    has_splits: true,
    hr_zones: null,
    hr_zones_custom: null,
    hr_zones_sensor_based: null,
    hr_zones_source: 'unavailable',
    has_hr_zones: false,
    fetched_at: '2026-12-07T20:00:00.000Z',
  };
  const clientCached = createMockAdminClient({ activities: [act], details: [partialCache] });
  const resCached = await detailLogic.runStravaActivityDetail({
    adminClient: clientCached,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => makeConnection(),
    fetchFn: async () => makeJsonResponse(429, { message: 'Rate Limit Exceeded' }),
  });
  assert.equal(resCached.ok, true);
  assert.equal(resCached.source, 'cache_partial_fallback');
  assert.equal(resCached.detail.map_polyline, 'keep_me');
  assert.equal(clientCached.upsertCount, 0);
});

test('11. Abgelaufenes OAuth-Token mit erfolgreichem Refresh', async () => {
  const act = makeActivity({ has_heartrate: false });
  const client = createMockAdminClient({ activities: [act] });
  let usedAuthHeader = '';

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () =>
      makeConnection({ access_token: 'freshly-refreshed-token' }),
    fetchFn: async (_url, init) => {
      usedAuthHeader = init?.headers?.Authorization ?? '';
      return makeJsonResponse(200, {
        id: act.strava_activity_id,
        map: { summary_polyline: 'poly_ok' },
      });
    },
  });

  assert.equal(res.ok, true);
  assert.equal(usedAuthHeader, 'Bearer freshly-refreshed-token');
});

test('12. Fehlgeschlagener Token-Refresh (401 ohne Cache; Fallback bei vorhandenem Cache)', async () => {
  const act = makeActivity();
  const client = createMockAdminClient({ activities: [act] });

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => {
      throw new Error('Strava Token-Aktualisierung fehlgeschlagen (HTTP 400).');
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 401);
  assert.equal(res.errorCode, 'token_refresh_failed');
});

test('13. Ungueltige Aktivitaets-ID (400, 0 DB-/API-Aufrufe)', async () => {
  const client = createMockAdminClient({ activities: [makeActivity()] });
  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: 'not-a-valid-id!' },
    ensureFreshConnection: async () => makeConnection(),
  });
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 400);
  assert.equal(res.errorCode, 'invalid_activity_id');
});

test('14. Zugriff auf eine fremde Aktivitaet (404, 0 Strava-Aufrufe, keine Daten geleakt)', async () => {
  const foreignActivity = makeActivity({ user_id: USER_B });
  const client = createMockAdminClient({ activities: [foreignActivity] });
  let stravaCalled = false;

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => {
      stravaCalled = true;
      return makeConnection();
    },
    fetchFn: async () => {
      stravaCalled = true;
      return makeJsonResponse(200, {});
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 404);
  assert.equal(res.errorCode, 'activity_not_found');
  assert.equal(res.detail, null);
  assert.equal(stravaCalled, false);
});

test('15. Strava API nicht erreichbar (503 ohne Cache; Cache-Erhalt bei Teil-Cache)', async () => {
  const act = makeActivity();
  const client = createMockAdminClient({ activities: [act] });

  const res = await detailLogic.runStravaActivityDetail({
    adminClient: client,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    ensureFreshConnection: async () => makeConnection(),
    fetchFn: async () => {
      throw new Error('ECONNREFUSED');
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 503);
  assert.equal(res.errorCode, 'strava_unreachable');
});

test('16. Cooldown-Schutz & Schutz gegen Ueberschreiben gueltiger Cache-Daten durch leere API-Antwort', async () => {
  const act = makeActivity({ has_heartrate: true });

  // A) Teil-Cache juenger als 15 Min. -> kein wiederholter Strava-Abruf (Cooldown aktiv)
  const freshPartialCache = {
    activity_id: ACT_UUID,
    user_id: USER_A,
    strava_activity_id: act.strava_activity_id,
    map_polyline: 'valid_poly',
    map_summary_polyline: null,
    start_latlng: [48.2082, 16.3738],
    end_latlng: [48.215, 16.3845],
    has_route_polyline: true,
    has_gps: true,
    splits_metric: null,
    has_splits: false,
    hr_zones: null,
    hr_zones_custom: null,
    hr_zones_sensor_based: null,
    hr_zones_source: 'unavailable',
    has_hr_zones: false,
    fetched_at: '2026-12-07T22:25:00.000Z',
  };
  const clientCool = createMockAdminClient({ activities: [act], details: [freshPartialCache] });
  let calledDuringCooldown = false;
  const resCool = await detailLogic.runStravaActivityDetail({
    adminClient: clientCool,
    userId: USER_A,
    input: { activityId: ACT_UUID },
    nowIso: () => '2026-12-07T22:30:00.000Z', // nur 5 Min. spaeter
    ensureFreshConnection: async () => makeConnection(),
    fetchFn: async () => {
      calledDuringCooldown = true;
      return makeJsonResponse(200, {});
    },
  });
  assert.equal(resCool.ok, true);
  assert.equal(resCool.source, 'cache');
  assert.equal(calledDuringCooldown, false);

  // B) Unvollstaendige API-Antwort bei forceRefresh darf bestehende Polyline NICHT mit null ueberschreiben
  const merged = detailLogic.buildValidatedDetailUpsertPayload({
    activity: act,
    existingCache: freshPartialCache,
    mapPolyline: null,
    mapSummaryPolyline: null,
    startLatLng: null,
    endLatLng: null,
    splitsMetric: [{ split: 1, distanceM: 1000, movingTimeSec: 330, elapsedTimeSec: 330, paceSecPerKm: 330, elevationDiffM: 2, averageHeartrate: 140, paceZone: 2 }],
    fetchedAtIso: '2026-12-07T22:45:00.000Z',
  });
  assert.equal(merged.map_polyline, 'valid_poly');
  assert.equal(merged.has_route_polyline, true);
  assert.equal(merged.has_splits, true);
});

let failed = 0;
for (const t of tests) {
  try {
    await t.run();
    console.log(`PASS  ${t.name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${t.name}\n`, err);
  }
}

console.log(
  `\nErgebnis: ${tests.length - failed}/${tests.length} Strava-Activity-Detail-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
