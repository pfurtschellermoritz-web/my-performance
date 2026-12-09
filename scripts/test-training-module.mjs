/**
 * Regressionstests fuer My Performance 2.0 – AP 1.4 (Training & Aktivitaetsdetails):
 * 1. Sichere Aktivitaetsnavigation & ID-Aufloesung (UUID, Strava-ID, ungueltige IDs)
 * 2. Chronologische Sortierung & Monatsgruppierung
 * 3. Zeitraum-Filter (7T / 30T / Gesamt) & ehrliche KPI-Uebersicht (keine erfundenen 0-Werte)
 * 4. Ehrliche Karten- & Detail-Kennzahlen je Sportart (Laufen, Krafttraining, fehlende Werte)
 * 5. UI-Verdrahtung zwischen training.tsx, activity-list-item.tsx und activity/[id].tsx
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

// Reale Formatierungsfunktionen aus src/services/strava.ts laden (mit harmlosen Stubs fuer Expo/Supabase)
const stravaService = loadTsModule('src/services/strava.ts', {
  'expo-linking': {},
  'expo-web-browser': {},
  '@/lib/supabase': { supabase: {} },
});

const trainingVm = loadTsModule('src/data/training-viewmodel.ts', {
  '@/services/strava': stravaService,
});

function makeActivity(overrides = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: 'user-1',
    strava_activity_id: 987654321,
    name: 'Lockerer Grundlagenlauf',
    sport_type: 'Run',
    legacy_type: 'Run',
    activity_category: 'running',
    start_date: '2026-12-07T07:30:00.000Z',
    activity_date: '2026-12-07',
    timezone: '(GMT+01:00) Europe/Vienna',
    moving_time_sec: 2100, // 35:00
    elapsed_time_sec: 2160, // 36:00 (1 Min Pause)
    distance_m: 6000, // 6,00 km -> 5:50 min/km
    total_elevation_gain_m: 78,
    average_speed_mps: 2.857,
    max_speed_mps: 3.4,
    average_pace_sec_per_km: 350,
    has_heartrate: true,
    average_heartrate: 142.4,
    max_heartrate: 158.9,
    calories_kcal: 410,
    is_private: false,
    is_manual: false,
    trainer: false,
    synced_at: '2026-12-07T08:45:00.000Z',
    ...overrides,
  };
}

const tests = [];
function test(name, run) {
  tests.push({ name, run });
}

test('1. Sichere Aktivitaetsnavigation & ID-Aufloesung (UUID, Strava-ID, ungueltige IDs)', () => {
  const act = makeActivity();
  const route = trainingVm.buildActivityDetailRoute(act);
  assert.deepEqual(route, {
    pathname: '/activity/[id]',
    params: { id: '11111111-1111-4111-8111-111111111111' },
  });

  // Fallback auf numerische Strava-ID, falls UUID leer
  const fallbackRoute = trainingVm.buildActivityDetailRoute({
    id: '   ',
    strava_activity_id: 123456789,
  });
  assert.deepEqual(fallbackRoute, {
    pathname: '/activity/[id]',
    params: { id: '123456789' },
  });

  // Ungueltige/leere Aktivitaet erzeugt niemals eine fehlerhafte Route
  assert.equal(trainingVm.buildActivityDetailRoute({ id: '', strava_activity_id: 0 }), null);
  assert.equal(trainingVm.buildActivityDetailRoute(null), null);

  // Lookup-Key-Klassifizierung
  assert.deepEqual(
    trainingVm.parseActivityLookupKey('11111111-1111-4111-8111-111111111111'),
    { kind: 'uuid', value: '11111111-1111-4111-8111-111111111111' }
  );
  assert.deepEqual(trainingVm.parseActivityLookupKey('987654321'), {
    kind: 'strava_id',
    value: 987654321,
  });
  assert.deepEqual(trainingVm.parseActivityLookupKey('not-a-valid-id'), {
    kind: 'invalid',
    value: null,
  });
  assert.deepEqual(trainingVm.parseActivityLookupKey(''), {
    kind: 'invalid',
    value: null,
  });
  assert.deepEqual(trainingVm.parseActivityLookupKey('0'), {
    kind: 'invalid',
    value: null,
  });

  // Cache-Lookup oeffnet exakt die passende Aktivitaet und niemals eine falsche
  const act2 = makeActivity({
    id: '22222222-2222-4222-8222-222222222222',
    strava_activity_id: 555555555,
    name: 'Zweiter Lauf',
  });
  assert.equal(
    trainingVm.findCachedActivityByIdentifier([act, act2], '22222222-2222-4222-8222-222222222222')?.name,
    'Zweiter Lauf'
  );
  assert.equal(
    trainingVm.findCachedActivityByIdentifier([act, act2], '987654321')?.name,
    'Lockerer Grundlagenlauf'
  );
  assert.equal(
    trainingVm.findCachedActivityByIdentifier([act, act2], '33333333-3333-4333-8333-333333333333'),
    null
  );
  assert.equal(trainingVm.findCachedActivityByIdentifier([act, act2], 'invalid'), null);
});

test('2. Chronologische Sortierung & Monatsgruppierung', () => {
  const older = makeActivity({
    id: 'a-old',
    start_date: '2026-11-28T09:00:00.000Z',
    activity_date: '2026-11-28',
    distance_m: 10000,
  });
  const newest = makeActivity({
    id: 'a-new',
    start_date: '2026-12-07T07:30:00.000Z',
    activity_date: '2026-12-07',
    distance_m: 6000,
  });
  const mid = makeActivity({
    id: 'a-mid',
    start_date: '2026-12-03T17:15:00.000Z',
    activity_date: '2026-12-03',
    activity_category: 'strength',
    sport_type: 'WeightTraining',
    distance_m: 0,
  });

  const sorted = trainingVm.sortActivitiesChronologicallyDesc([older, mid, newest]);
  assert.deepEqual(
    sorted.map((a) => a.id),
    ['a-new', 'a-mid', 'a-old']
  );

  const groups = trainingVm.groupActivitiesByMonth(sorted);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].label, 'Dezember 2026');
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].distanceText, '6,0 km');
  assert.equal(groups[1].label, 'November 2026');
  assert.equal(groups[1].count, 1);
  assert.equal(groups[1].distanceText, '10,0 km');
});

test('3. Zeitraum-Filter (7T / 30T / Gesamt) & ehrliche KPI-Uebersicht ohne 0-Werte', () => {
  const acts = [
    makeActivity({ id: '1', activity_date: '2026-12-06', distance_m: 10000, moving_time_sec: 3300, total_elevation_gain_m: 120 }),
    makeActivity({ id: '2', activity_date: '2026-11-20', distance_m: 8000, moving_time_sec: 2800, total_elevation_gain_m: 50 }),
    makeActivity({ id: '3', activity_date: '2026-09-15', distance_m: 15000, moving_time_sec: 5400, total_elevation_gain_m: 200 }),
  ];

  assert.equal(trainingVm.filterActivitiesByPeriod(acts, '7d', '2026-12-07').length, 1);
  assert.equal(trainingVm.filterActivitiesByPeriod(acts, '30d', '2026-12-07').length, 2);
  assert.equal(trainingVm.filterActivitiesByPeriod(acts, 'all', '2026-12-07').length, 3);

  // Leere Liste -> niemals 0 Min. / 0,0 km / 0 hm / 0 bpm
  const emptySummary = trainingVm.computeTrainingOverviewSummary([]);
  assert.equal(emptySummary.count, 0);
  assert.equal(emptySummary.durationText, '—');
  assert.equal(emptySummary.distanceText, '—');
  assert.equal(emptySummary.elevationText, '—');
  assert.equal(emptySummary.avgRunPaceText, '—');
  assert.equal(emptySummary.avgHrText, '—');

  // Reale Summen fuer 7d
  const sevenDaySummary = trainingVm.computeTrainingOverviewSummary([acts[0]]);
  assert.equal(sevenDaySummary.count, 1);
  assert.equal(sevenDaySummary.distanceText, '10,0 km');
  assert.equal(sevenDaySummary.elevationText, '120 hm');
  assert.equal(sevenDaySummary.avgRunPaceText, '5:30 min/km');
  assert.equal(sevenDaySummary.avgHrText, '142 bpm');
});

test('4. Ehrliche Karten- & Detail-Kennzahlen: fehlende Werte niemals als 0 darstellen', () => {
  // Lauf ohne HF, ohne Hoehenmeter, ohne Kalorien, ohne Bewegungszeit
  const sparseRun = makeActivity({
    moving_time_sec: 0,
    elapsed_time_sec: 0,
    distance_m: 5200,
    total_elevation_gain_m: 0,
    average_pace_sec_per_km: null,
    average_speed_mps: null,
    has_heartrate: false,
    average_heartrate: null,
    max_heartrate: null,
    calories_kcal: null,
  });

  const cardMetrics = trainingVm.buildActivityCardMetrics(sparseRun);
  const durationTile = cardMetrics.find((m) => m.key === 'duration');
  const paceTile = cardMetrics.find((m) => m.key === 'pace');
  assert.equal(durationTile?.value, '—');
  assert.equal(paceTile?.value, '—');
  assert.equal(cardMetrics.find((m) => m.key === 'avg_hr'), undefined);
  assert.equal(cardMetrics.find((m) => m.key === 'elevation'), undefined);

  const detail = trainingVm.buildActivityDetailMetrics(sparseRun);
  assert.equal(detail.primaryMetrics.find((m) => m.key === 'moving_time')?.value, '—');
  assert.equal(detail.primaryMetrics.find((m) => m.key === 'avg_hr')?.value, '—');
  assert.equal(detail.primaryMetrics.find((m) => m.key === 'max_hr')?.value, '—');
  assert.equal(detail.primaryMetrics.find((m) => m.key === 'elevation')?.value, '—');
  assert.equal(detail.secondaryMetrics.find((m) => m.key === 'elapsed_time')?.value, '—');
  assert.equal(detail.secondaryMetrics.find((m) => m.key === 'calories')?.value, '—');

  // Krafttraining: niemals Distanz, Pace oder Hoehenmeter
  const strength = makeActivity({
    activity_category: 'strength',
    sport_type: 'WeightTraining',
    distance_m: 0,
    total_elevation_gain_m: 0,
    average_pace_sec_per_km: null,
    moving_time_sec: 2700,
    has_heartrate: true,
    average_heartrate: 118,
    max_heartrate: 149,
  });
  const strengthCard = trainingVm.buildActivityCardMetrics(strength);
  assert.equal(strengthCard.find((m) => m.key === 'distance'), undefined);
  assert.equal(strengthCard.find((m) => m.key === 'pace'), undefined);
  assert.equal(strengthCard.find((m) => m.key === 'elevation'), undefined);
  assert.equal(strengthCard.find((m) => m.key === 'avg_hr')?.value, '118 bpm');
});

test('5. UI-Verdrahtung: training.tsx -> ActivityListItem -> activity/[id].tsx', () => {
  const trainingSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'app', '(tabs)', 'training.tsx'),
    'utf8'
  );
  const itemSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'components', 'training', 'activity-list-item.tsx'),
    'utf8'
  );
  const detailSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'app', 'activity', '[id].tsx'),
    'utf8'
  );

  assert.match(trainingSrc, /buildActivityDetailRoute/);
  assert.match(trainingSrc, /onPress=\{handleOpenActivity\}/);
  assert.match(itemSrc, /<Pressable/);
  assert.match(itemSrc, /buildActivityCardMetrics/);
  assert.match(detailSrc, /parseActivityLookupKey/);
  assert.match(detailSrc, /findCachedActivityByIdentifier/);
  assert.match(detailSrc, /buildActivityDetailMetrics/);
});

let failed = 0;
for (const t of tests) {
  try {
    t.run();
    console.log(`PASS  ${t.name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${t.name}\n`, err);
  }
}

console.log(
  `\nErgebnis: ${tests.length - failed}/${tests.length} Training-Modul-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
