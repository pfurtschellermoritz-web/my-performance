/**
 * Unit-Tests fuer die optimierte Amazfit-Balance-2-Synchronisierung in my-performance:
 * - Strava-only-Zeilen verdraengen niemals echte Amazfit-Daten
 * - Neue Uploads werden per Snapshot-ID & Zeitstempel erkannt (auch 2x am selben Tag: Morgen & Abend)
 * - >24-Stunden-Alterswarnung unabhaengig vom Strava-Sync
 * - Saubere Trennung zwischen uebertragenen, fehlenden und technisch nicht unterstuetzten (HRV) Werten
 * - Fehlerbehandlung & Fallback bei daily_health_metric_snapshots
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
    reportDiagnostics: true,
  });

  if (transpiled.diagnostics && transpiled.diagnostics.length > 0) {
    throw new Error(`TS diagnostics in ${relPath}: ${JSON.stringify(transpiled.diagnostics)}`);
  }

  const mod = { exports: {} };
  const stubRequire = (id) => {
    if (id in customStubs) return customStubs[id];
    return {};
  };
  new Function('exports', 'require', 'module', transpiled.outputText)(
    mod.exports,
    stubRequire,
    mod
  );
  return mod.exports;
}

// In-Memory AsyncStorage Stub (RN __DEV__ Flag fuer Node-Testlauf setzen)
globalThis.__DEV__ = false;
const asyncStore = new Map();
const asyncStorageStub = {
  __esModule: true,
  default: {
    getItem: async (k) => (asyncStore.has(k) ? asyncStore.get(k) : null),
    setItem: async (k, v) => {
      asyncStore.set(k, v);
    },
  },
};

const syncManager = loadTsModule('src/services/sync-manager.ts', {
  '@react-native-async-storage/async-storage': asyncStorageStub,
});

const dailyHealth = loadTsModule('src/services/daily-health-metrics.ts', {
  '@/lib/supabase': { supabase: {} },
});

const amazfitSync = loadTsModule('src/services/amazfit-sync.ts', {
  '@/services/daily-health-metrics': dailyHealth,
  '@/services/strava': { getTodayIsoVienna: () => '2026-11-29' },
  '@/services/sync-manager': syncManager,
});

const dashboardVm = loadTsModule('src/data/dashboard-viewmodel.ts', {
  '@/constants/fitness-theme': {
    FitnessColors: {
      recoveryGreen: '#2CE59B',
      recoveryGreenSoft: 'rgba(44,229,155,0.14)',
      recoveryYellow: '#F5B731',
      recoveryYellowSoft: 'rgba(245,183,49,0.14)',
      recoveryRed: '#FF4D5E',
      heartCoral: '#FF5E7E',
      trainingBlue: '#4DA6FF',
      sleepDeep: '#5E6AD2',
      sleepRem: '#8B7BFF',
      sleepLight: '#4DA6FF',
      sleepAwake: '#FF8A5B',
      textSecondary: '#A0AAB8',
      surfaceElevated: '#1A212B',
    },
    getRecoveryColor: () => '#2CE59B',
  },
  '@/data/mock-dashboard': { DASHBOARD_DATA: {} },
  '@/services/daily-health-metrics': dailyHealth,
  '@/services/running-coach': {
    formatShortDateDe: (d) => d,
    getIntensityLabel: (i) => i,
    isRecommendationFromToday: () => false,
  },
  '@/services/strava': {
    formatActivityDateTime: (s) => s,
    formatActivityDuration: (s) => `${s}s`,
    formatDistanceKm: (m) => `${(m / 1000).toFixed(1)} km`,
    formatPaceMinPerKm: () => '5:30 min/km',
    getGermanCategoryLabel: () => 'Laufen',
    getGermanSportLabel: () => 'Laufen',
    getTodayIsoVienna: () => '2026-11-29',
  },
});

function makeBaseRow(overrides = {}) {
  return {
    id: 'row-1',
    user_id: 'user-1',
    metric_date: '2026-11-28',
    timezone: 'Europe/Vienna',
    resting_hr_bpm: 49,
    hr_avg_bpm: 62,
    hr_min_bpm: 45,
    hr_max_bpm: 142,
    hr_sample_count: 640,
    sleep_total_minutes: 465,
    sleep_score: 84,
    sleep_deep_minutes: 95,
    sleep_rem_minutes: 105,
    sleep_light_minutes: 245,
    sleep_wake_minutes: 20,
    sleep_start_minute: 1370,
    sleep_end_minute: 415,
    nap_total_minutes: null,
    stress_avg: 31,
    stress_max: 62,
    stress_latest: 28,
    stress_sample_count: 18,
    spo2_avg_pct: 97.6,
    spo2_min_pct: 95,
    spo2_latest_pct: 98,
    spo2_sample_count: 10,
    steps: 9420,
    steps_target: 10000,
    calories_kcal: 610,
    calories_target_kcal: 650,
    vo2_max: 52,
    training_load: 74,
    full_recovery_time_raw: '18',
    hrv_rmssd_ms: null,
    hrv_source: null,
    strava_workout_count: null,
    strava_duration_sec: null,
    strava_distance_m: null,
    strava_elevation_gain_m: null,
    data_sources: ['zepp_os'],
    first_snapshot_id: 'snap-1',
    last_snapshot_id: 'snap-1',
    first_recorded_at: '2026-11-28T06:30:00.000Z',
    last_recorded_at: '2026-11-28T06:30:00.000Z',
    snapshot_count: 1,
    created_at: '2026-11-28T06:30:00.000Z',
    updated_at: '2026-11-28T06:30:00.000Z',
    ...overrides,
  };
}

function makeStravaOnlyRow(metricDate) {
  return makeBaseRow({
    id: `strava-only-${metricDate}`,
    metric_date: metricDate,
    resting_hr_bpm: null,
    hr_avg_bpm: null,
    hr_min_bpm: null,
    hr_max_bpm: null,
    hr_sample_count: 0,
    sleep_total_minutes: null,
    sleep_score: null,
    sleep_deep_minutes: null,
    sleep_rem_minutes: null,
    sleep_light_minutes: null,
    sleep_wake_minutes: null,
    sleep_start_minute: null,
    sleep_end_minute: null,
    nap_total_minutes: null,
    stress_avg: null,
    stress_max: null,
    stress_latest: null,
    stress_sample_count: 0,
    spo2_avg_pct: null,
    spo2_min_pct: null,
    spo2_latest_pct: null,
    spo2_sample_count: 0,
    steps: null,
    steps_target: null,
    calories_kcal: null,
    calories_target_kcal: null,
    vo2_max: null,
    training_load: null,
    full_recovery_time_raw: null,
    strava_workout_count: 1,
    strava_duration_sec: 3000,
    strava_distance_m: 10200,
    strava_elevation_gain_m: 85,
    data_sources: ['strava'],
    first_snapshot_id: null,
    last_snapshot_id: null,
    first_recorded_at: `${metricDate}T08:00:00.000Z`,
    last_recorded_at: `${metricDate}T08:00:00.000Z`,
    snapshot_count: 0,
  });
}

const tests = [];
const test = (name, run) => tests.push({ name, run });

test('Strava-only-Zeilen werden sauber ausgefiltert und verdraengen niemals Amazfit-Daten', () => {
  const stravaToday = makeStravaOnlyRow('2026-11-29');
  const amazfitYesterday = makeBaseRow({ metric_date: '2026-11-28' });

  assert.equal(dailyHealth.isAmazfitHealthRow(stravaToday), false);
  assert.equal(dailyHealth.isAmazfitHealthRow(amazfitYesterday), true);

  const latestAmazfit = dailyHealth.findLatestAmazfitHealthRow([stravaToday, amazfitYesterday]);
  assert.equal(latestAmazfit?.id, amazfitYesterday.id);

  // Dashboard ViewModel zeigt echte Amazfit-Werte von gestern UND heutige Strava-Zusammenfassung!
  const vm = dashboardVm.buildLiveDashboardViewModel(
    [stravaToday, amazfitYesterday],
    'today',
    { status: { is_connected: true }, latestActivity: null }
  );
  assert.equal(vm.mode, 'live');
  assert.equal(vm.heartRate.restingBpm, 49);
  assert.equal(vm.sleep.hasData, true);
  assert.equal(vm.activity.steps, 9420);
  assert.equal(vm.training.vo2Max, 52);
  assert.equal(vm.training.strava.hasTodayData, true);
  assert.equal(vm.training.strava.todayWorkoutCount, 1);
  assert.equal(vm.training.strava.todayDistanceKmText, '10,2 km');
});

test('Morgen- und Abend-Sync am selben Kalendertag werden per Snapshot-ID & Zeitstempel erkannt', () => {
  const morning = {
    snapshotId: 'snap-morning-1',
    recordedAt: '2026-11-29T06:15:00.000Z',
    metricDate: '2026-11-29',
    snapshotCount: 1,
  };
  const evening = {
    snapshotId: 'snap-evening-2',
    recordedAt: '2026-11-29T19:45:00.000Z',
    metricDate: '2026-11-29',
    snapshotCount: 2,
  };

  assert.equal(syncManager.isNewerAmazfitSnapshot(morning, evening), true);
  assert.equal(syncManager.isNewerAmazfitSnapshot(evening, evening), false);
  assert.equal(syncManager.isNewerAmazfitSnapshot(evening, morning), false);

  // Auch ohne Snapshot-ID (Fallback ueber Zeitstempel / snapshotCount)
  assert.equal(
    syncManager.isNewerAmazfitSnapshot(
      { snapshotId: null, recordedAt: '2026-11-29T06:15:00.000Z', metricDate: '2026-11-29', snapshotCount: 1 },
      { snapshotId: null, recordedAt: '2026-11-29T19:45:00.000Z', metricDate: '2026-11-29', snapshotCount: 2 }
    ),
    true
  );
});

test('24-Stunden-Alterswarnung & Verbindungsstatus unabhaengig von Strava', () => {
  const nowMs = Date.parse('2026-11-29T20:00:00.000Z');
  const freshIso = '2026-11-29T16:00:00.000Z'; // 4h alt
  const dueIso = '2026-11-29T04:00:00.000Z'; // 16h alt
  const staleIso = '2026-11-28T18:00:00.000Z'; // 26h alt

  assert.equal(syncManager.isAmazfitDataStale24h(freshIso, nowMs), false);
  assert.equal(syncManager.isAmazfitDataStale24h(dueIso, nowMs), false);
  assert.equal(syncManager.isAmazfitDataStale24h(staleIso, nowMs), true);

  // Selbst wenn heute eine Strava-only-Zeile existiert, zählt nur der echte Amazfit-Timestamp!
  const staleState = amazfitSync.buildAmazfitSyncSnapshotState({
    dailyRowsDescending: [
      makeStravaOnlyRow('2026-11-29'),
      makeBaseRow({ metric_date: '2026-11-28', last_recorded_at: staleIso, last_snapshot_id: 'snap-old' }),
    ],
    snapshotsDescending: [
      {
        daily_metric_id: 'row-1',
        user_id: 'user-1',
        metric_date: '2026-11-28',
        snapshot_id: 'snap-old',
        recorded_at: staleIso,
        created_at: staleIso,
      },
    ],
    todayDateIso: '2026-11-29',
    nowMs,
  });
  assert.equal(staleState.isStale24h, true);
  assert.equal(staleState.connectionState, 'stale');
  assert.equal(staleState.todaySnapshotCount, 0);
  assert.equal(staleState.latestSnapshotId, 'snap-old');

  // Reiner Strava-Bestand ohne jeden Amazfit-Upload -> no_data
  const noAmazfitState = amazfitSync.buildAmazfitSyncSnapshotState({
    dailyRowsDescending: [makeStravaOnlyRow('2026-11-29')],
    snapshotsDescending: [],
    todayDateIso: '2026-11-29',
    nowMs,
  });
  assert.equal(noAmazfitState.connectionState, 'no_data');
  assert.equal(noAmazfitState.lastUploadedAt, null);
  assert.equal(noAmazfitState.latestRow, null);
});

test('Heutige Morgen- & Abend-Uploads werden vollstaendig gezaehlt und sortiert', () => {
  const nowMs = Date.parse('2026-11-29T20:15:00.000Z');
  const todayRow = makeBaseRow({
    metric_date: '2026-11-29',
    last_recorded_at: '2026-11-29T19:45:00.000Z',
    last_snapshot_id: 'snap-evening',
    snapshot_count: 2,
  });
  const state = amazfitSync.buildAmazfitSyncSnapshotState({
    dailyRowsDescending: [todayRow],
    snapshotsDescending: [
      {
        daily_metric_id: 'row-1',
        user_id: 'user-1',
        metric_date: '2026-11-29',
        snapshot_id: 'snap-evening',
        recorded_at: '2026-11-29T19:45:00.000Z',
        created_at: '2026-11-29T19:45:01.000Z',
      },
      {
        daily_metric_id: 'row-1',
        user_id: 'user-1',
        metric_date: '2026-11-29',
        snapshot_id: 'snap-morning',
        recorded_at: '2026-11-29T06:15:00.000Z',
        created_at: '2026-11-29T06:15:01.000Z',
      },
    ],
    todayDateIso: '2026-11-29',
    nowMs,
  });

  assert.equal(state.connectionState, 'fresh');
  assert.equal(state.todaySnapshotCount, 2);
  assert.deepEqual(state.todayUploadTimestamps, [
    '2026-11-29T06:15:00.000Z',
    '2026-11-29T19:45:00.000Z',
  ]);
  assert.equal(state.latestSnapshotId, 'snap-evening');
});

test('Datenabdeckung trennt uebertragene, fehlende und technisch nicht unterstuetzte Werte (HRV)', () => {
  const fullCov = amazfitSync.analyzeAmazfitDataCoverage(makeBaseRow());
  assert.equal(fullCov.transferredCount, 7);
  assert.equal(fullCov.totalSupportedCount, 7);
  assert.equal(fullCov.missingGroups.length, 0);
  assert.equal(fullCov.unsupportedMetrics.length, 1);
  assert.equal(fullCov.unsupportedMetrics[0].key, 'hrv_rmssd_ms');

  const partialRow = makeBaseRow({
    spo2_avg_pct: null,
    spo2_min_pct: null,
    spo2_latest_pct: null,
    spo2_sample_count: 0,
    stress_avg: null,
    stress_max: null,
    stress_latest: null,
    stress_sample_count: 0,
    sleep_deep_minutes: null,
    sleep_rem_minutes: null,
    sleep_light_minutes: null,
  });
  const partialCov = amazfitSync.analyzeAmazfitDataCoverage(partialRow);
  assert.equal(partialCov.transferredCount, 5);
  assert.deepEqual(
    partialCov.missingGroups.map((g) => g.key).sort(),
    ['spo2', 'stress']
  );
  // HRV steht nicht in missingGroups, sondern getrennt unter unsupportedMetrics
  assert.equal(
    partialCov.missingGroups.some((g) => g.key === 'hrv_rmssd_ms'),
    false
  );
  const sleepGroup = partialCov.groups.find((g) => g.key === 'sleep');
  assert.equal(sleepGroup?.transferred, true);
  assert.match(sleepGroup?.missingNote ?? '', /Schlafphasen/);
});

test('Fehleruebersetzung liefert klare deutsche Meldungen fuer Netzwerk- und Auth-Fehler', () => {
  assert.match(
    amazfitSync.translateAmazfitSyncError(new Error('Network request failed')),
    /Keine Verbindung zu Supabase/
  );
  assert.match(
    amazfitSync.translateAmazfitSyncError(new Error('JWT expired')),
    /Anmeldung ist abgelaufen/
  );
});

test('Persistenz-Marker fuer Amazfit & Coach bleiben getrennt und erhalten juengeren Stand', async () => {
  const m1 = {
    snapshotId: 'snap-1',
    recordedAt: '2026-11-29T07:00:00.000Z',
    metricDate: '2026-11-29',
    snapshotCount: 1,
  };
  const m2 = {
    snapshotId: 'snap-2',
    recordedAt: '2026-11-29T20:00:00.000Z',
    metricDate: '2026-11-29',
    snapshotCount: 2,
  };

  await syncManager.savePersistedAmazfitMarker('u-1', m2);
  // Ein aelterer Marker darf den juengeren niemals ueberschreiben
  await syncManager.savePersistedAmazfitMarker('u-1', m1);
  const loaded = await syncManager.loadPersistedAmazfitMarker('u-1');
  assert.equal(loaded?.snapshotId, 'snap-2');

  const key = syncManager.buildAmazfitMarkerKey(m2);
  await syncManager.saveCoachEvaluatedAmazfitKey('u-1', 'plan-1', key);
  const loadedCoachKey = await syncManager.loadCoachEvaluatedAmazfitKey('u-1', 'plan-1');
  assert.equal(loadedCoachKey, key);
});

async function runAll() {
  let passed = 0;
  let failed = 0;
  for (const tc of tests) {
    try {
      await tc.run();
      passed++;
      console.log(`PASS  ${tc.name}`);
    } catch (err) {
      failed++;
      console.error(`FAIL  ${tc.name}`);
      console.error('     ', err instanceof Error ? err.message : String(err));
    }
  }
  console.log(`\nErgebnis: ${passed}/${tests.length} Amazfit-Sync-Tests bestanden (${failed} fehlgeschlagen).`);
  if (failed > 0) process.exit(1);
}

void runAll();
