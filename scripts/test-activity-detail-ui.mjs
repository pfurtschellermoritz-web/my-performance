/**
 * Regressionstests fuer My Performance 2.0 – AP 2.3 bis AP 2.6 (GPS-Karte, Splits, HF-Zonen & Integration):
 * 1. Polyline-Dekodierung & aspekt-treue SVG-Streckenprojektion
 * 2. Strikte Trennung: Nur Start-/Zielkoordinaten ohne Polyline -> niemals Strecke vortaeuschen
 * 3. Aktivitaet ohne GPS-Daten -> ehrlicher Leerzustand
 * 4. Kilometer-Splits inkl. Teilkilometer, schnellster km & fehlende HF/Hoehenmeter
 * 5. Dynamische HF-Zonen (6 Zonen, offene Obergrenze, Leerzustand)
 * 6. UI-Verdrahtung in src/app/activity/[id].tsx (ohne manuelles JWT-Handling)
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

const stravaService = loadTsModule('src/services/strava.ts', {
  'expo-linking': {},
  'expo-web-browser': {},
  '@/lib/supabase': { supabase: {} },
});

const detailVm = loadTsModule('src/data/activity-detail-viewmodel.ts', {
  '@/services/strava': stravaService,
});

const backendDetailLogic = loadTsModule(
  'supabase/functions/strava-activity-detail/detail-logic.ts',
  {}
);

function makeDetailRow(overrides = {}) {
  return {
    activity_id: '677dcf44-e8ed-4bd4-814e-cf3d13d49bb2',
    user_id: 'user-1',
    strava_activity_id: 21167400458,
    map_polyline: null,
    map_summary_polyline: null,
    start_latlng: null,
    end_latlng: null,
    has_route_polyline: false,
    has_gps: false,
    splits_metric: null,
    has_splits: false,
    hr_zones: null,
    hr_zones_custom: null,
    hr_zones_sensor_based: null,
    hr_zones_source: 'unavailable',
    has_hr_zones: false,
    fetched_at: '2026-12-07T22:50:00.000Z',
    ...overrides,
  };
}

const tests = [];
function test(name, run) {
  tests.push({ name, run });
}

test('1. GPS-Laufkarte: dekodiert Polyline sauber in gueltigen SVG-Pfad mit Start- & Zielpunkt', () => {
  const poly = backendDetailLogic.encodePolyline([
    [48.2082, 16.3738],
    [48.2115, 16.3785],
    [48.215, 16.3845],
  ]);
  const vm = detailVm.buildRouteMapViewModel(
    makeDetailRow({
      map_polyline: poly,
      start_latlng: [48.2082, 16.3738],
      end_latlng: [48.215, 16.3845],
      has_route_polyline: true,
      has_gps: true,
    })
  );

  assert.equal(vm.mode, 'route');
  assert.equal(vm.badgeText, 'GPS-STRECKE');
  assert.ok(vm.pathD && vm.pathD.startsWith('M ') && vm.pathD.includes(' L '));
  assert.ok(vm.startPoint && vm.endPoint);
  assert.equal(vm.pointCount, 3);
});

test('2. Keine vorgetaeuschte Strecke bei blossen Start-/Zielkoordinaten (has_route_polyline=false)', () => {
  const vm = detailVm.buildRouteMapViewModel(
    makeDetailRow({
      map_polyline: null,
      map_summary_polyline: null,
      start_latlng: [48.2082, 16.3738],
      end_latlng: [48.215, 16.3845],
      has_route_polyline: false,
      has_gps: true,
    })
  );

  assert.equal(vm.mode, 'coords_only');
  assert.equal(vm.pathD, null);
  assert.equal(vm.startPoint, null);
  assert.ok(vm.startCoordText && vm.endCoordText);
});

test('3. Aktivitaet ohne GPS-Daten zeigt ehrlichen Leerzustand', () => {
  const vm = detailVm.buildRouteMapViewModel(makeDetailRow());
  assert.equal(vm.mode, 'no_gps');
  assert.equal(vm.pathD, null);
  assert.ok(vm.emptyMessage && vm.emptyMessage.length > 0);
});

test('4. Kilometer-Splits: schnellster voller km markiert, Teilkilometer ausgewiesen, fehlende Werte als —', () => {
  const vm = detailVm.buildSplitsViewModel(
    makeDetailRow({
      has_splits: true,
      splits_metric: [
        { split: 1, distanceM: 1000, movingTimeSec: 340, elapsedTimeSec: 342, paceSecPerKm: 340, elevationDiffM: 6, averageHeartrate: 145, paceZone: 2 },
        { split: 2, distanceM: 1000, movingTimeSec: 318, elapsedTimeSec: 318, paceSecPerKm: 318, elevationDiffM: null, averageHeartrate: null, paceZone: 3 },
        { split: 3, distanceM: 160, movingTimeSec: 48, elapsedTimeSec: 48, paceSecPerKm: 300, elevationDiffM: -1, averageHeartrate: 162, paceZone: 4 },
      ],
    })
  );

  assert.equal(vm.hasSplits, true);
  assert.equal(vm.rows.length, 3);
  // Schnellster VOLLER Kilometer ist KM 2 (nicht Teilkilometer 3!)
  assert.equal(vm.fastestSplitNumber, 2);
  assert.equal(vm.rows[1].isFastest, true);
  assert.equal(vm.rows[1].elevationText, '—');
  assert.equal(vm.rows[1].avgHrText, '—');
  assert.equal(vm.rows[2].isPartial, true);
  assert.equal(vm.rows[2].label, '0,16 km');
});

test('5. Dynamische Herzfrequenzzonen (6 Zonen, offene Obergrenze & Leerzustand)', () => {
  const vm6 = detailVm.buildHrZonesViewModel(
    makeDetailRow({
      has_hr_zones: true,
      hr_zones_source: 'strava_zones',
      hr_zones_custom: true,
      hr_zones_sensor_based: true,
      hr_zones: [
        { zone: 1, minBpm: 0, maxBpm: 115, timeSec: 120, pct: 10 },
        { zone: 2, minBpm: 115, maxBpm: 132, timeSec: 240, pct: 20 },
        { zone: 3, minBpm: 132, maxBpm: 148, timeSec: 360, pct: 30 },
        { zone: 4, minBpm: 148, maxBpm: 162, timeSec: 240, pct: 20 },
        { zone: 5, minBpm: 162, maxBpm: 176, timeSec: 180, pct: 15 },
        { zone: 6, minBpm: 176, maxBpm: null, timeSec: 60, pct: 5 },
      ],
    })
  );

  assert.equal(vm6.hasZones, true);
  assert.equal(vm6.zoneCount, 6);
  assert.equal(vm6.badgeText, 'PERSÖNLICH (6 ZONEN)');
  assert.equal(vm6.zones[0].bpmRangeText, '< 115 bpm');
  assert.equal(vm6.zones[5].bpmRangeText, '> 176 bpm');

  const vmEmpty = detailVm.buildHrZonesViewModel(makeDetailRow());
  assert.equal(vmEmpty.hasZones, false);
  assert.equal(vmEmpty.badgeText, 'NICHT VERFÜGBAR');
});

test('6. Integration in src/app/activity/[id].tsx: nutzt bestehende Session, rendert alle 3 Karten', () => {
  const detailScreenSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'app', 'activity', '[id].tsx'),
    'utf8'
  );
  const serviceSrc = fs.readFileSync(
    path.join(projectRoot, 'src', 'services', 'strava-activity-detail.ts'),
    'utf8'
  );

  assert.match(detailScreenSrc, /loadStravaActivityDetail/);
  assert.match(detailScreenSrc, /<ActivityRouteMapCard/);
  assert.match(detailScreenSrc, /<ActivitySplitsCard/);
  assert.match(detailScreenSrc, /<ActivityHrZonesCard/);
  assert.match(serviceSrc, /supabase\.functions\.invoke/);
  assert.doesNotMatch(serviceSrc, /SERVICE_ROLE/i);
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
  `\nErgebnis: ${tests.length - failed}/${tests.length} Activity-Detail-UI-Tests bestanden (${failed} fehlgeschlagen).`
);
process.exit(failed > 0 ? 1 : 0);
