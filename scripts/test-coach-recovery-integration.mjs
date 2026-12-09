/**
 * Phase 4.2.2 – Automatisierte Tests: Recovery-Kontext im KI-Laufcoach
 *
 * Prueft alle 12 geforderten Szenarien fuer:
 * - running-coach-generate/context.ts & gemini.ts
 * - running-coach-evaluate/engine.ts & adapt-gemini.ts
 * - _shared/coach-rules.ts (deterministische Recovery-Guardrails)
 * - _shared/recovery-context.ts (Benutzerisolation & kein Freitext-Leak)
 *
 * Ausfuehrung:
 *   node ./scripts/test-coach-recovery-integration.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(projectRoot, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const moduleObj = { exports: {} };
  const sandbox = {
    module: moduleObj,
    exports: moduleObj.exports,
    require: (specifier) => {
      if (specifier in mocks) return mocks[specifier];
      throw new Error(`Unexpected require("${specifier}") while loading ${relPath}`);
    },
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Promise,
    Error,
    Intl,
    JSON,
    RegExp,
    Deno: { env: { get: () => '' } },
    setTimeout,
    clearTimeout,
    AbortController,
    DOMException,
  };

  vm.runInNewContext(transpiled, sandbox, { filename: fullPath });
  return moduleObj.exports;
}

// Backend-Module laden
const beHrvAnalytics = loadTsModule('supabase/functions/_shared/hrv-analytics.ts');
const beRecoveryEngine = loadTsModule('supabase/functions/_shared/recovery-engine.ts', {
  './hrv-analytics.ts': beHrvAnalytics,
});
const beRecoveryContext = loadTsModule('supabase/functions/_shared/recovery-context.ts', {
  './hrv-analytics.ts': beHrvAnalytics,
  './recovery-engine.ts': beRecoveryEngine,
});
const coachRules = loadTsModule('supabase/functions/_shared/coach-rules.ts');
const generateContext = loadTsModule('supabase/functions/running-coach-generate/context.ts', {
  '../_shared/coach-rules.ts': coachRules,
  '../_shared/recovery-context.ts': beRecoveryContext,
});
const generateGemini = loadTsModule('supabase/functions/running-coach-generate/gemini.ts', {
  '../_shared/coach-rules.ts': coachRules,
  './context.ts': generateContext,
});
const adaptGemini = loadTsModule('supabase/functions/running-coach-evaluate/adapt-gemini.ts', {
  '../_shared/coach-rules.ts': coachRules,
  '../_shared/recovery-context.ts': beRecoveryContext,
  '../running-coach-generate/context.ts': generateContext,
  '../running-coach-generate/gemini.ts': generateGemini,
});
const evaluateEngine = loadTsModule('supabase/functions/running-coach-evaluate/engine.ts', {
  '../_shared/coach-rules.ts': coachRules,
  '../_shared/recovery-context.ts': beRecoveryContext,
  '../running-coach-generate/context.ts': generateContext,
  '../running-coach-generate/gemini.ts': generateGemini,
  './adapt-gemini.ts': adaptGemini,
  './late-strava-sync.ts': { runExtendedStravaLookback: async () => null },
});
const sessionActions = loadTsModule('supabase/functions/running-coach-session-action/actions.ts', {
  '../_shared/coach-rules.ts': coachRules,
  '../running-coach-generate/gemini.ts': generateGemini,
});

// --- Testdaten-Helfer ---

const REF_DATE = '2026-12-02';
const USER_ID = 'user-jwt-marathon-1';

function makeHealthRow(metricDate, overrides = {}) {
  return {
    id: `h-${metricDate}`,
    user_id: USER_ID,
    metric_date: metricDate,
    timezone: 'Europe/Vienna',
    resting_hr_bpm: 49,
    hr_avg_bpm: 60,
    hr_min_bpm: 44,
    hr_max_bpm: 145,
    hr_sample_count: 200,
    sleep_total_minutes: 470,
    sleep_score: 86,
    sleep_deep_minutes: 95,
    sleep_rem_minutes: 92,
    sleep_light_minutes: 263,
    sleep_wake_minutes: 20,
    stress_avg: 28,
    stress_max: 50,
    stress_latest: 26,
    stress_sample_count: 18,
    spo2_avg_pct: 97.6,
    spo2_min_pct: 95,
    spo2_latest_pct: 98,
    spo2_sample_count: 14,
    steps: 9800,
    calories_kcal: 620,
    vo2_max: 52,
    training_load: 70,
    full_recovery_time_raw: '16',
    hrv_rmssd_ms: null,
    data_sources: ['zepp_os'],
    last_snapshot_id: `snap-${metricDate}`,
    snapshot_count: 2,
    ...overrides,
  };
}

function makeHrvDaily(metricDate, rmssdMs, userId = USER_ID) {
  return {
    id: `hrv-${userId}-${metricDate}`,
    user_id: userId,
    metric_date: metricDate,
    rmssd_ms: rmssdMs,
    source: 'Zepp/Amazfit',
    entry_mode: 'manual_daily',
    created_at: `${metricDate}T07:00:00Z`,
    updated_at: `${metricDate}T07:00:00Z`,
  };
}

function makeCheckIn(metricDate, overrides = {}) {
  return {
    id: `chk-${metricDate}`,
    user_id: USER_ID,
    metric_date: metricDate,
    timezone: 'Europe/Vienna',
    feeling_level: 4,
    soreness_level: 0,
    has_pain: false,
    pain_area: null,
    feels_sick: false,
    notes: 'GEHEIME_FREITEXT_NOTIZ_DARF_NICHT_AN_GEMINI',
    created_at: `${metricDate}T07:30:00Z`,
    updated_at: `${metricDate}T07:30:00Z`,
    ...overrides,
  };
}

function buildFullHistory(refDate = REF_DATE, days = 22) {
  const healthRows = [];
  const dailyEntries = [];
  for (let i = 0; i < days; i += 1) {
    const d = beHrvAnalytics.shiftIsoDate(refDate, -i);
    healthRows.push(makeHealthRow(d, { resting_hr_bpm: 48 + (i % 2), training_load: 68 + (i % 4) }));
    dailyEntries.push(makeHrvDaily(d, 60 + (i % 4)));
  }
  return { healthRows, dailyEntries };
}

function makeWeekSessions(refDate = REF_DATE) {
  const mk = (offset, workoutType, intensity, km, dur, status = 'open', locked = false) => {
    const d = beHrvAnalytics.shiftIsoDate(refDate, offset);
    return {
      id: `sess-${offset}`,
      weekId: 'week-1',
      sessionDate: d,
      weekday: coachRules.getWeekdayDe(d),
      title: workoutType === 'rest' ? 'Ruhetag' : `Einheit ${offset}`,
      workoutType,
      workoutTypeLabel: workoutType === 'rest' ? 'Ruhetag' : 'Lauf',
      intensity,
      targetDurationMin: dur,
      targetDistanceKm: km,
      targetPaceRange: workoutType === 'rest' ? 'Kein Tempo-Ziel' : '5:45–6:05 min/km',
      targetHrHint: null,
      notes: null,
      planLocked: locked,
      status,
      completionSource: status === 'completed' ? 'strava' : null,
      syncUncertain: false,
      statusReason: null,
      manualCompletedAt: null,
      manualNote: null,
      matchedStravaActivityId: null,
      actualDistanceKm: status === 'completed' ? km : null,
      actualDurationMin: status === 'completed' ? dur : null,
      actualAvgPaceSecPerKm: null,
      actualAvgHr: null,
      complianceRating: status === 'completed' ? 'on_target' : null,
    };
  };

  return [
    mk(-2, 'easy_run', 'low', 8, 48, 'completed', true),
    mk(-1, 'rest', 'rest', 0, 0, 'rest', true),
    mk(0, 'tempo', 'high', 10, 52, 'open', false),
    mk(1, 'rest', 'rest', 0, 0, 'open', false),
    mk(2, 'easy_run', 'moderate', 8, 48, 'open', false),
    mk(3, 'rest', 'rest', 0, 0, 'open', false),
    mk(4, 'long_run', 'moderate', 16, 98, 'open', false),
  ];
}

function createMockAdminClient(tableData, options = {}) {
  const queryLog = [];
  const mutations = [];
  let casConflict = Boolean(options.casConflict);

  return {
    queryLog,
    mutations,
    from(table) {
      const entry = {
        table,
        op: 'select',
        selectCols: null,
        filters: [],
        payload: null,
      };
      queryLog.push(entry);

      const builder = {
        select(cols) {
          entry.selectCols = cols;
          return builder;
        },
        insert(payload) {
          entry.op = 'insert';
          entry.payload = payload;
          mutations.push({ table, op: 'insert', payload });
          return builder;
        },
        update(payload) {
          entry.op = 'update';
          entry.payload = payload;
          mutations.push({ table, op: 'update', payload });
          return builder;
        },
        upsert(payload) {
          entry.op = 'upsert';
          entry.payload = payload;
          mutations.push({ table, op: 'upsert', payload });
          return builder;
        },
        eq(col, val) {
          entry.filters.push({ op: 'eq', col, val });
          return builder;
        },
        is(col, val) {
          entry.filters.push({ op: 'is', col, val });
          return builder;
        },
        gte(col, val) {
          entry.filters.push({ op: 'gte', col, val });
          return builder;
        },
        lte(col, val) {
          entry.filters.push({ op: 'lte', col, val });
          return builder;
        },
        order() {
          return builder;
        },
        limit(n) {
          entry.limitVal = n;
          return builder;
        },
        maybeSingle() {
          entry.single = 'maybeSingle';
          return builder;
        },
        single() {
          entry.single = 'single';
          return builder;
        },
        then(resolve, reject) {
          try {
            if (entry.op === 'insert' || entry.op === 'upsert') {
              const row = { id: `inserted-${table}-1`, ...entry.payload };
              resolve({ data: entry.single ? row : [row], error: null });
              return;
            }
            if (entry.op === 'update') {
              if (table === 'training_plans' && casConflict) {
                resolve({ data: [], error: null });
                return;
              }
              let matched = [...(tableData[table] ?? [])];
              for (const f of entry.filters) {
                if (f.op === 'eq') matched = matched.filter((r) => r[f.col] === f.val);
                if (f.op === 'is') matched = matched.filter((r) => r[f.col] === f.val);
              }
              if (matched.length === 0 && (table === 'training_plan_adaptations' || table === 'training_plan_sessions')) {
                resolve({ data: [], error: null });
                return;
              }
              const base = matched[0] ?? { id: 'plan-vcm-2027' };
              const row = { ...base, ...entry.payload };
              resolve({ data: entry.single ? row : [row], error: null });
              return;
            }
            let rows = [...(tableData[table] ?? [])];
            for (const f of entry.filters) {
              if (f.op === 'eq') rows = rows.filter((r) => r[f.col] === f.val);
              if (f.op === 'is') rows = rows.filter((r) => r[f.col] === f.val);
              if (f.op === 'gte') rows = rows.filter((r) => r[f.col] >= f.val);
              if (f.op === 'lte') rows = rows.filter((r) => r[f.col] <= f.val);
            }
            if (entry.single === 'maybeSingle') {
              resolve({ data: rows[0] ?? null, error: null });
              return;
            }
            if (entry.single === 'single') {
              resolve({ data: rows[0] ?? null, error: rows[0] ? null : { code: 'PGRST116' } });
              return;
            }
            resolve({ data: rows, error: null });
          } catch (err) {
            reject(err);
          }
        },
      };
      return builder;
    },
  };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('1 & 11 & 12. Generate laedt Recovery-Kontext fuer verifizierte userId, ohne Freitextnotizen & ohne fremde Daten', async () => {
  const { healthRows, dailyEntries } = buildFullHistory(REF_DATE, 22);
  const mockAdmin = createMockAdminClient({
    running_coach_profiles: [
      {
        user_id: USER_ID,
        goal_type: 'marathon',
        goal_target_date: '2027-04-18',
        goal_target_time_sec: 13800,
        runs_per_week: 4,
        experience_level: 'intermediate',
        notes: null,
      },
    ],
    strava_activities: [],
    daily_health_metrics: healthRows,
    hrv_daily_entries: [
      ...dailyEntries,
      makeHrvDaily(REF_DATE, 12, 'foreign-user-999'),
    ],
    hrv_measurements: [],
    recovery_checkins: [
      makeCheckIn(REF_DATE, { feeling_level: 4 }),
      makeCheckIn(REF_DATE, {
        id: 'chk-foreign',
        user_id: 'foreign-user-999',
        has_pain: true,
        feels_sick: true,
      }),
    ],
  });

  const ctx = await generateContext.loadCoachInputContext(
    mockAdmin,
    USER_ID,
    new Date(`${REF_DATE}T09:00:00Z`)
  );

  assert.ok(ctx.recovery, 'CoachInputContext.recovery muss geladen sein');
  assert.equal(ctx.recovery.confidence, 'high');
  assert.ok(ctx.recovery.score !== null && ctx.recovery.score >= 70);
  assert.equal(ctx.recovery.factors.hrv.baselineStatus, 'ready');
  assert.equal(ctx.healthStats.hasHrvData, true);
  assert.equal(ctx.unavailableMetrics.includes('recovery_score'), false);
  assert.equal(ctx.unavailableMetrics.includes('hrv_rmssd_ms'), false);

  // Fremder Benutzer hat keinen Einfluss
  assert.equal(ctx.recovery.checkIn.hasPain, false);
  assert.equal(ctx.recovery.safetyOverride.active, false);

  // Keine Check-in-Freitextnotiz in CoachInputContext / JSON-Serialisierung fuer Gemini
  const serialized = JSON.stringify(ctx);
  assert.equal(serialized.includes('GEHEIME_FREITEXT_NOTIZ'), false);

  // Alle Abfragen enthalten user_id === USER_ID
  for (const q of mockAdmin.queryLog) {
    assert.ok(
      q.filters.some((f) => f.op === 'eq' && f.col === 'user_id' && f.val === USER_ID),
      `Fehlender user_id-Filter auf ${q.table}`
    );
  }
});

test('3 & 4. Schmerz & Krankheit erzwingen REST trotz hohem Recovery Score (Generate & Evaluate Guardrails)', () => {
  const { healthRows, dailyEntries } = buildFullHistory(REF_DATE, 22);
  const weekSessions = makeWeekSessions(REF_DATE);

  for (const scenario of [
    { label: 'Schmerz', checkIn: makeCheckIn(REF_DATE, { has_pain: true, pain_area: 'Achillessehne' }) },
    { label: 'Krankheit', checkIn: makeCheckIn(REF_DATE, { feels_sick: true }) },
  ]) {
    const rec = beRecoveryContext.buildServerCoachRecoveryContext({
      referenceDate: REF_DATE,
      healthRows,
      hrvDataset: { dailyEntries, measurements: [] },
      stravaActivities: [],
      checkInRows: [scenario.checkIn],
    }).context;

    assert.ok(rec.score !== null && rec.score >= 75, `${scenario.label}: hoher Score erwartet`);

    // A) Generate Post-Gemini-Guardrail: Gemini schlaegt fälschlich Tempo-Lauf vor -> deterministisch REST
    const enforced = coachRules.enforceRecoveryGuardrailOnDailyWorkout(
      {
        title: 'Tempodauerlauf',
        summary: 'Schneller Lauf',
        workoutType: 'tempo',
        workoutTypeLabel: 'Tempodauerlauf',
        intensity: 'high',
        targetDurationMin: 50,
        targetDistanceKm: 10,
        targetPaceRange: '5:00 min/km',
        targetHrHint: 'RPE 7/10',
        reasoning: ['Guter Score'],
        dataLimitationsNote: '',
      },
      rec
    );
    assert.equal(enforced.adjusted, true, scenario.label);
    assert.equal(enforced.daily.workoutType, 'rest', scenario.label);
    assert.equal(enforced.daily.intensity, 'rest', scenario.label);
    assert.equal(enforced.daily.targetDistanceKm, 0, scenario.label);

    // B) Evaluate Guardrail: Gemini schlaegt fälschlich easy_run statt rest vor -> ABGELEHNT!
    const badReport = coachRules.validateAdaptationProposal({
      todayVienna: REF_DATE,
      weekSessions,
      originalWeekTargetKm: 42,
      runsPerWeek: 4,
      avgWeeklyRunKm4Weeks: 40,
      longestRunKmLast8Weeks: 18,
      triggerType: 'recovery_signal',
      recovery: rec,
      candidateChanges: [
        {
          sessionId: 'sess-0',
          sessionDate: REF_DATE,
          changeSummary: 'Auf lockeren Lauf reduziert',
          reason: 'Leichte Anpassung wegen Beschwerden',
          after: {
            title: 'Lockerer Lauf',
            workoutType: 'easy_run',
            workoutTypeLabel: 'Grundlagenlauf',
            intensity: 'low',
            targetDurationMin: 35,
            targetDistanceKm: 6,
            targetPaceRange: '6:00 min/km',
            targetHrHint: null,
            notes: null,
          },
        },
      ],
    });
    assert.equal(badReport.isValid, false, `${scenario.label}: non-rest Vorschlag muss abgelehnt werden`);
  }
});

test('5. Muskelkater >= 2 & Befinden <= 2 begrenzen auf maximal LOW (Generate & Evaluate)', () => {
  const { healthRows, dailyEntries } = buildFullHistory(REF_DATE, 22);
  const weekSessions = makeWeekSessions(REF_DATE);

  for (const checkIn of [
    makeCheckIn(REF_DATE, { soreness_level: 3 }),
    makeCheckIn(REF_DATE, { feeling_level: 2 }),
  ]) {
    const rec = beRecoveryContext.buildServerCoachRecoveryContext({
      referenceDate: REF_DATE,
      healthRows,
      hrvDataset: { dailyEntries, measurements: [] },
      stravaActivities: [],
      checkInRows: [checkIn],
    }).context;

    const enforced = coachRules.enforceRecoveryGuardrailOnDailyWorkout(
      {
        title: 'Intervalle',
        summary: 'Hartes Training',
        workoutType: 'intervals',
        workoutTypeLabel: 'Intervalle',
        intensity: 'high',
        targetDurationMin: 45,
        targetDistanceKm: 8,
        targetPaceRange: '4:45 min/km',
        targetHrHint: 'RPE 8/10',
        reasoning: [],
        dataLimitationsNote: '',
      },
      rec
    );
    assert.equal(enforced.daily.intensity, 'low');
    assert.equal(enforced.daily.workoutType, 'recovery_run');

    // Evaluate: moderate Vorschlag wird abgelehnt
    const badReport = coachRules.validateAdaptationProposal({
      todayVienna: REF_DATE,
      weekSessions,
      originalWeekTargetKm: 42,
      runsPerWeek: 4,
      avgWeeklyRunKm4Weeks: 40,
      longestRunKmLast8Weeks: 18,
      triggerType: 'recovery_signal',
      recovery: rec,
      candidateChanges: [
        {
          sessionId: 'sess-0',
          sessionDate: REF_DATE,
          changeSummary: 'Auf moderaten Lauf angepasst',
          reason: 'Leichte Entlastung bei Muskelkater',
          after: {
            title: 'Moderater Lauf',
            workoutType: 'easy_run',
            workoutTypeLabel: 'Grundlagenlauf',
            intensity: 'moderate',
            targetDurationMin: 40,
            targetDistanceKm: 7,
            targetPaceRange: '5:45 min/km',
            targetHrHint: null,
            notes: null,
          },
        },
      ],
    });
    assert.equal(badReport.isValid, false);
  }
});

test('6. Confidence limited begrenzt auf maximal MODERATE (Generate & Evaluate)', () => {
  const limitedHealth = [];
  for (let i = 15; i >= 1; i -= 1) {
    limitedHealth.push(
      makeHealthRow(beHrvAnalytics.shiftIsoDate(REF_DATE, -i), {
        sleep_total_minutes: null,
        sleep_score: null,
        resting_hr_bpm: null,
        training_load: 70,
        stress_avg: null,
        stress_latest: null,
        spo2_avg_pct: null,
        spo2_latest_pct: null,
      })
    );
  }
  limitedHealth.push(
    makeHealthRow(REF_DATE, {
      sleep_total_minutes: 500,
      sleep_score: 92,
      resting_hr_bpm: null,
      training_load: 65,
      stress_avg: null,
      stress_latest: null,
      spo2_avg_pct: null,
      spo2_latest_pct: null,
    })
  );

  const rec = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows: limitedHealth,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [],
  }).context;

  assert.equal(rec.confidence, 'limited');
  assert.equal(rec.recommendedMaxIntensity, 'moderate');

  const enforced = coachRules.enforceRecoveryGuardrailOnDailyWorkout(
    {
      title: 'Intervalle',
      summary: 'Schnelle Intervalle',
      workoutType: 'intervals',
      workoutTypeLabel: 'Intervalle',
      intensity: 'high',
      targetDurationMin: 50,
      targetDistanceKm: 9,
      targetPaceRange: '4:40 min/km',
      targetHrHint: 'RPE 8/10',
      reasoning: [],
      dataLimitationsNote: '',
    },
    rec
  );
  assert.equal(enforced.daily.intensity, 'moderate');
  assert.notEqual(enforced.daily.workoutType, 'intervals');

  // Evaluate Trigger bei limited + geplanter high-Session
  const trigger = coachRules.decideAdaptationTrigger(
    { missedCount: 0, missedKeySessionCount: 0, unplannedRunCount: 0, higherLoadCount: 0, lowerLoadCount: 0 },
    { shouldSuggestRecoveryAdaptation: false, overallSeverity: 'none', signals: [], ignoredMetrics: [], summaryDe: '' },
    true,
    rec,
    { workoutType: 'tempo', intensity: 'high' }
  );
  assert.equal(trigger.shouldProposeAdaptation, true);
  assert.equal(trigger.triggerType, 'recovery_signal');
});

test('7 & 8. Insufficient erzeugt keinen kuenstlichen Trigger; hoher Score verschaerft keinen Ruhetag', () => {
  const recInsuff = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows: [],
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [],
  }).context;

  assert.equal(recInsuff.confidence, 'insufficient');
  assert.equal(recInsuff.score, null);

  const triggerInsuff = coachRules.decideAdaptationTrigger(
    { missedCount: 0, missedKeySessionCount: 0, unplannedRunCount: 0, higherLoadCount: 0, lowerLoadCount: 0 },
    { shouldSuggestRecoveryAdaptation: false, overallSeverity: 'none', signals: [], ignoredMetrics: [], summaryDe: '' },
    true,
    recInsuff,
    { workoutType: 'tempo', intensity: 'high' }
  );
  assert.equal(triggerInsuff.shouldProposeAdaptation, false);

  // Hoher Recovery Score: Ruhetag bleibt Ruhetag & darf nicht in Training geaendert werden!
  const { healthRows, dailyEntries } = buildFullHistory(REF_DATE, 22);
  const recHigh = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows,
    hrvDataset: { dailyEntries, measurements: [] },
    stravaActivities: [],
    checkInRows: [makeCheckIn(REF_DATE, { feeling_level: 5 })],
  }).context;
  assert.ok(recHigh.score >= 80);

  const restKept = coachRules.enforceRecoveryGuardrailOnDailyWorkout(
    {
      title: 'Ruhetag',
      summary: 'Geplanter Ruhetag',
      workoutType: 'rest',
      workoutTypeLabel: 'Ruhetag',
      intensity: 'rest',
      targetDurationMin: 0,
      targetDistanceKm: 0,
      targetPaceRange: 'Kein Tempo-Ziel',
      targetHrHint: 'Erholung',
      reasoning: [],
      dataLimitationsNote: '',
    },
    recHigh
  );
  assert.equal(restKept.adjusted, false);
  assert.equal(restKept.daily.workoutType, 'rest');

  // Evaluate Guardrail: Versuch, Ruhetag sess-1 in easy_run zu aendern -> ABGELEHNT!
  const weekSessions = makeWeekSessions(REF_DATE);
  const restOverrideAttempt = coachRules.validateAdaptationProposal({
    todayVienna: REF_DATE,
    weekSessions,
    originalWeekTargetKm: 42,
    runsPerWeek: 4,
    avgWeeklyRunKm4Weeks: 40,
    longestRunKmLast8Weeks: 18,
    triggerType: 'recovery_signal',
    recovery: recHigh,
    candidateChanges: [
      {
        sessionId: 'sess-1',
        sessionDate: beHrvAnalytics.shiftIsoDate(REF_DATE, 1),
        changeSummary: 'Ruhetag durch Lauf ersetzt',
        reason: 'Hoher Recovery Score erlaubt Zusatzlauf',
        after: {
          title: 'Zusatzlauf',
          workoutType: 'easy_run',
          workoutTypeLabel: 'Grundlagenlauf',
          intensity: 'moderate',
          targetDurationMin: 40,
          targetDistanceKm: 7,
          targetPaceRange: '5:45 min/km',
          targetHrHint: null,
          notes: null,
        },
      },
    ],
  });
  assert.equal(restOverrideAttempt.isValid, false);
});

test('2, 9 & 10. Evaluate erhaelt Recovery-Kontext, erzeugt NUR pending-Vorschlaege (nie direkte Session-Aenderung) & wahrt CAS-Lock', async () => {
  const { healthRows, dailyEntries } = buildFullHistory(REF_DATE, 22);
  const painCheckIn = makeCheckIn(REF_DATE, { has_pain: true, pain_area: 'Knie' });
  const dbSessions = makeWeekSessions(REF_DATE).map((s) => ({
    id: s.id,
    plan_id: 'plan-vcm-2027',
    week_id: s.weekId,
    user_id: USER_ID,
    session_date: s.sessionDate,
    weekday: s.weekday,
    title: s.title,
    workout_type: s.workoutType,
    workout_type_label: s.workoutTypeLabel,
    intensity: s.intensity,
    target_duration_min: s.targetDurationMin,
    target_distance_km: s.targetDistanceKm,
    target_pace_range: s.targetPaceRange,
    target_hr_hint: s.targetHrHint,
    notes: s.notes,
    plan_locked: s.planLocked,
    status: s.status,
    completion_source: s.completionSource,
    sync_uncertain: s.syncUncertain,
    status_reason: s.statusReason,
  }));

  const baseTables = {
    training_plans: [
      {
        id: 'plan-vcm-2027',
        user_id: USER_ID,
        status: 'active',
        plan_scope: 'marathon_block',
        start_date: beHrvAnalytics.shiftIsoDate(REF_DATE, -2),
        end_date: '2027-04-18',
        total_weeks: 20,
        runs_per_week: 4,
        last_evaluated_at: null,
        last_evaluated_strava_sync_at: null,
        last_evaluated_health_date: null,
      },
    ],
    training_plan_weeks: [
      {
        id: 'week-1',
        plan_id: 'plan-vcm-2027',
        user_id: USER_ID,
        week_number: 1,
        start_date: beHrvAnalytics.shiftIsoDate(REF_DATE, -2),
        end_date: beHrvAnalytics.shiftIsoDate(REF_DATE, 4),
        phase: 'base',
        week_type: 'build',
        target_weekly_km: 42,
        target_run_days: 4,
        target_long_run_km: 16,
        focus_summary: 'Grundlagenaufbau',
        is_detailed_generated: true,
      },
    ],
    strava_connection_status: [
      { user_id: USER_ID, is_connected: true, last_sync_at: `${REF_DATE}T08:00:00Z`, last_sync_status: 'success' },
    ],
    daily_health_metrics: healthRows,
    hrv_daily_entries: dailyEntries,
    hrv_measurements: [],
    recovery_checkins: [painCheckIn],
    training_plan_sessions: dbSessions,
    training_plan_adaptations: [],
    strava_activities: [],
    running_coach_profiles: [
      {
        user_id: USER_ID,
        goal_type: 'marathon',
        goal_target_date: '2027-04-18',
        goal_target_time_sec: 13800,
        runs_per_week: 4,
        experience_level: 'intermediate',
        notes: null,
      },
    ],
  };

  // A) Normaler Lauf mit Schmerz-Check-in -> erzeugt pending-Vorschlag, veraendert training_plan_sessions NICHT direkt
  const mockAdmin = createMockAdminClient(baseTables);
  let capturedAdaptationInput = null;
  const evalRes = await evaluateEngine.runAdaptiveEvaluation({
    adminClient: mockAdmin,
    userId: USER_ID,
    now: new Date(`${REF_DATE}T09:00:00Z`),
    options: { force: true },
    generateAdaptationFn: async (input) => {
      capturedAdaptationInput = input;
      return {
        overallReasoning: 'Aufgrund gemeldeter Knieschmerzen wird heute ein Ruhetag vorgeschlagen.',
        changes: [
          {
            sessionId: 'sess-0',
            sessionDate: REF_DATE,
            changeSummary: 'Tempodauerlauf durch Ruhetag ersetzen',
            reason: 'Schmerzen im Knie im Tages-Check-in – Erholung hat Vorrang.',
            after: {
              title: 'Ruhetag (Erholung)',
              workoutType: 'rest',
              workoutTypeLabel: 'Ruhetag',
              intensity: 'rest',
              targetDurationMin: 0,
              targetDistanceKm: 0,
              targetPaceRange: 'Kein Tempo-Ziel',
              targetHrHint: null,
              notes: null,
            },
          },
        ],
      };
    },
  });

  assert.equal(evalRes.status, 'evaluated');
  assert.ok(evalRes.recoveryContext, 'recoveryContext muss im Evaluierungsergebnis enthalten sein');
  assert.equal(evalRes.triggerType, 'recovery_signal');
  assert.equal(evalRes.adaptationStatus, 'created');
  assert.ok(capturedAdaptationInput?.recovery, 'Gemini-Anpassung muss recovery-Kontext erhalten');
  assert.equal('notes' in capturedAdaptationInput.recovery.checkIn, false);

  // Pruefen: training_plan_adaptations Insert hat status === 'pending'
  const adaptInserts = mockAdmin.mutations.filter(
    (m) => m.table === 'training_plan_adaptations' && m.op === 'insert'
  );
  assert.equal(adaptInserts.length, 1);
  assert.equal(adaptInserts[0].payload.status, 'pending');

  // Pruefen: KEINE direkte Aenderung an Soll-Feldern von training_plan_sessions durch Recovery-Signal!
  const sessionTargetMutations = mockAdmin.mutations.filter(
    (m) =>
      m.table === 'training_plan_sessions' &&
      m.payload &&
      ('workout_type' in m.payload ||
        'intensity' in m.payload ||
        'target_distance_km' in m.payload ||
        'target_duration_min' in m.payload ||
        'title' in m.payload)
  );
  assert.equal(sessionTargetMutations.length, 0);

  // B) CAS-Konflikt -> sofort 'already_running' & 0 Gemini-Aufrufe!
  const casAdmin = createMockAdminClient(baseTables, { casConflict: true });
  let geminiCalledOnCasConflict = false;
  const casRes = await evaluateEngine.runAdaptiveEvaluation({
    adminClient: casAdmin,
    userId: USER_ID,
    now: new Date(`${REF_DATE}T09:00:00Z`),
    options: { force: true },
    generateAdaptationFn: async () => {
      geminiCalledOnCasConflict = true;
      return { overallReasoning: '', changes: [] };
    },
  });
  assert.equal(casRes.status, 'already_running');
  assert.equal(geminiCalledOnCasConflict, false);
});

test('Phase 4.3 – Szenarien 2, 8, 9, 10 & 11: HRV-Baseline im Aufbau, fehlende Amazfit-/Strava-Daten, neue HRV & Check-in', async () => {
  const { healthRows } = buildFullHistory(REF_DATE, 20);
  const profileRows = [
    {
      user_id: USER_ID,
      goal_type: 'marathon',
      goal_target_date: '2027-04-18',
      goal_target_time_sec: 13800,
      runs_per_week: 4,
      experience_level: 'intermediate',
      notes: null,
    },
  ];

  // Szenario 2 & 9 & 10: HRV-Baseline im Aufbau (3 Tage < 14), fehlende Strava-Daten, neue manuelle HRV (71 ms)
  const mockBuilding = createMockAdminClient({
    running_coach_profiles: profileRows,
    strava_activities: [],
    daily_health_metrics: healthRows,
    hrv_daily_entries: [
      makeHrvDaily(REF_DATE, 71),
      makeHrvDaily(beHrvAnalytics.shiftIsoDate(REF_DATE, -1), 60),
      makeHrvDaily(beHrvAnalytics.shiftIsoDate(REF_DATE, -2), 59),
    ],
    hrv_measurements: [],
    recovery_checkins: [makeCheckIn(REF_DATE, { feeling_level: 3, soreness_level: 1 })],
  });

  const ctxBuilding = await generateContext.loadCoachInputContext(
    mockBuilding,
    USER_ID,
    new Date(`${REF_DATE}T09:00:00Z`)
  );
  assert.equal(ctxBuilding.recovery.factors.hrv.baselineStatus, 'building');
  assert.equal(ctxBuilding.recovery.factors.hrv.latestMs, 71);
  assert.equal(ctxBuilding.recovery.isProvisional, true);
  assert.equal(ctxBuilding.unavailableMetrics.includes('hrv_baseline_building'), true);
  assert.equal(ctxBuilding.unavailableMetrics.includes('strava_activities'), true);
  assert.equal(ctxBuilding.recovery.checkIn.hasTodayCheckIn, true);
  assert.equal(ctxBuilding.recovery.checkIn.feelingLevel, 3);

  // Szenario 8: Fehlende Amazfit-Daten -> kein Absturz, score = null, klar deklariert
  const mockNoAmazfit = createMockAdminClient({
    running_coach_profiles: profileRows,
    strava_activities: [],
    daily_health_metrics: [],
    hrv_daily_entries: [],
    hrv_measurements: [],
    recovery_checkins: [],
  });
  const ctxNoAmazfit = await generateContext.loadCoachInputContext(
    mockNoAmazfit,
    USER_ID,
    new Date(`${REF_DATE}T09:00:00Z`)
  );
  assert.equal(ctxNoAmazfit.recovery.score, null);
  assert.equal(ctxNoAmazfit.recovery.confidence, 'insufficient');
  assert.equal(ctxNoAmazfit.unavailableMetrics.includes('amazfit_daily_health_metrics'), true);
  assert.equal(ctxNoAmazfit.unavailableMetrics.includes('recovery_score'), true);
});

test('Phase 4.3 – Szenarien 13, 14 & 15: Abgelehnter Vorschlag aendert nichts, angenommener nur offene Zukunft, keine doppelten Vorschlaege', async () => {
  const { healthRows, dailyEntries } = buildFullHistory(REF_DATE, 22);
  const painCheckIn = makeCheckIn(REF_DATE, { has_pain: true, pain_area: 'Knie' });
  const dbSessions = makeWeekSessions(REF_DATE).map((s) => ({
    id: s.id,
    plan_id: 'plan-vcm-2027',
    week_id: s.weekId,
    user_id: USER_ID,
    session_date: s.sessionDate,
    weekday: s.weekday,
    title: s.title,
    workout_type: s.workoutType,
    workout_type_label: s.workoutTypeLabel,
    intensity: s.intensity,
    target_duration_min: s.targetDurationMin,
    target_distance_km: s.targetDistanceKm,
    target_pace_range: s.targetPaceRange,
    target_hr_hint: s.targetHrHint,
    notes: s.notes,
    plan_locked: s.planLocked,
    status: s.status,
    completion_source: s.completionSource,
    sync_uncertain: s.syncUncertain,
    status_reason: s.statusReason,
  }));

  const pendingAdaptationRow = {
    id: 'adapt-pending-1',
    plan_id: 'plan-vcm-2027',
    week_id: 'week-1',
    user_id: USER_ID,
    status: 'pending',
    trigger_type: 'recovery_signal',
    trigger_summary: 'Schmerzen (Knie) im Tages-Check-in gemeldet',
    overall_reasoning: 'Ruhetag fuer heute vorgeschlagen.',
    data_context_summary: { generatedForDate: REF_DATE, avgWeeklyRunKm4Weeks: 40 },
    proposed_changes: [
      {
        sessionId: 'sess-0',
        sessionDate: REF_DATE,
        changeSummary: 'Tempodauerlauf durch Ruhetag ersetzen',
        reason: 'Knieschmerzen im Check-in – Erholung hat Vorrang.',
        after: {
          title: 'Ruhetag (Erholung)',
          workoutType: 'rest',
          workoutTypeLabel: 'Ruhetag',
          intensity: 'rest',
          targetDurationMin: 0,
          targetDistanceKm: 0,
          targetPaceRange: 'Kein Tempo-Ziel',
          targetHrHint: null,
          notes: null,
        },
      },
    ],
  };

  const actionTables = {
    training_plan_adaptations: [pendingAdaptationRow],
    training_plans: [
      {
        id: 'plan-vcm-2027',
        user_id: USER_ID,
        status: 'active',
        runs_per_week: 4,
      },
    ],
    training_plan_weeks: [
      {
        id: 'week-1',
        plan_id: 'plan-vcm-2027',
        user_id: USER_ID,
        target_weekly_km: 42,
        target_run_days: 4,
        target_long_run_km: 16,
      },
    ],
    training_plan_sessions: dbSessions,
  };

  // Szenario 13: Ablehnen ueber running-coach-session-action -> 0 Aenderungen an training_plan_sessions!
  const rejectAdmin = createMockAdminClient(actionTables);
  const rejectRes = await sessionActions.executeSessionAction({
    adminClient: rejectAdmin,
    userId: USER_ID,
    now: new Date(`${REF_DATE}T10:00:00Z`),
    request: { action: 'reject_adaptation', adaptationId: 'adapt-pending-1' },
  });
  assert.equal(rejectRes.ok, true);
  assert.equal(rejectRes.adaptation.status, 'rejected');
  assert.equal(
    rejectAdmin.mutations.filter((m) => m.table === 'training_plan_sessions').length,
    0
  );

  // Szenario 14: Annehmen ueber running-coach-session-action -> aendert NUR zulässige offene sess-0!
  const acceptAdmin = createMockAdminClient(actionTables);
  const acceptRes = await sessionActions.executeSessionAction({
    adminClient: acceptAdmin,
    userId: USER_ID,
    now: new Date(`${REF_DATE}T10:00:00Z`),
    request: { action: 'accept_adaptation', adaptationId: 'adapt-pending-1' },
  });
  assert.equal(acceptRes.ok, true);
  assert.equal(acceptRes.adaptation.status, 'accepted');
  assert.equal(acceptRes.updatedSessions.length, 1);
  assert.equal(acceptRes.updatedSessions[0].id, 'sess-0');
  assert.equal(acceptRes.updatedSessions[0].workout_type, 'rest');

  // Szenario 15: Wiederholter Evaluate-Aufruf bei identischem pending-Vorschlag -> kept_existing, 0 neue Inserts!
  const repeatAdmin = createMockAdminClient({
    ...actionTables,
    training_plans: [
      {
        id: 'plan-vcm-2027',
        user_id: USER_ID,
        status: 'active',
        plan_scope: 'marathon_block',
        start_date: beHrvAnalytics.shiftIsoDate(REF_DATE, -2),
        end_date: '2027-04-18',
        total_weeks: 20,
        runs_per_week: 4,
        last_evaluated_at: null,
        last_evaluated_strava_sync_at: null,
        last_evaluated_health_date: null,
      },
    ],
    training_plan_weeks: [
      {
        id: 'week-1',
        plan_id: 'plan-vcm-2027',
        user_id: USER_ID,
        week_number: 1,
        start_date: beHrvAnalytics.shiftIsoDate(REF_DATE, -2),
        end_date: beHrvAnalytics.shiftIsoDate(REF_DATE, 4),
        phase: 'base',
        week_type: 'build',
        target_weekly_km: 42,
        target_run_days: 4,
        target_long_run_km: 16,
        focus_summary: 'Grundlagenaufbau',
        is_detailed_generated: true,
      },
    ],
    strava_connection_status: [
      { user_id: USER_ID, is_connected: true, last_sync_at: `${REF_DATE}T08:00:00Z`, last_sync_status: 'success' },
    ],
    daily_health_metrics: healthRows,
    hrv_daily_entries: dailyEntries,
    hrv_measurements: [],
    recovery_checkins: [painCheckIn],
    strava_activities: [],
    running_coach_profiles: [
      {
        user_id: USER_ID,
        goal_type: 'marathon',
        goal_target_date: '2027-04-18',
        goal_target_time_sec: 13800,
        runs_per_week: 4,
        experience_level: 'intermediate',
        notes: null,
      },
    ],
  });

  const repeatRes = await evaluateEngine.runAdaptiveEvaluation({
    adminClient: repeatAdmin,
    userId: USER_ID,
    now: new Date(`${REF_DATE}T10:05:00Z`),
    options: { force: true },
    generateAdaptationFn: async () => ({
      overallReasoning: 'Ruhetag fuer heute vorgeschlagen.',
      changes: pendingAdaptationRow.proposed_changes,
    }),
  });
  assert.equal(repeatRes.adaptationStatus, 'kept_existing');
  assert.equal(
    repeatAdmin.mutations.filter(
      (m) => m.table === 'training_plan_adaptations' && m.op === 'insert'
    ).length,
    0
  );
});

test('Phase 4.3.5 – Regression: Regenerationswochen bei niedrigem (8,1 / 10 km) bis hohem Umfang (20 / 30 / 40 km) strikt <= 85 %', () => {
  const baseProfile = {
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: null,
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  };

  // Pruefe alle 5 Umfangsstufen: ~8 km (exakter iPhone-Fehlerfall!), 10 km, 20 km, 30 km, 40 km
  const volumeCases = [
    { label: 'Sehr niedrig (~8 km)', avgWeekly: 7.0, run7d: 7.0, longest: 6.5, runs28d: 4 },
    { label: 'Niedrig (~10 km)', avgWeekly: 9.5, run7d: 9.5, longest: 7.0, runs28d: 6 },
    { label: 'Mittel (~20 km)', avgWeekly: 19.0, run7d: 19.0, longest: 11.0, runs28d: 12 },
    { label: 'Fortgeschritten (~30 km)', avgWeekly: 29.0, run7d: 29.0, longest: 14.0, runs28d: 14 },
    { label: 'Hoch (~40 km)', avgWeekly: 39.0, run7d: 39.0, longest: 18.0, runs28d: 16 },
  ];

  for (const vc of volumeCases) {
    const bp = coachRules.buildPeriodizationBlueprint({
      todayVienna: '2026-12-05',
      planScope: 'marathon_block',
      profile: baseProfile,
      history: {
        avgWeeklyRunKm4Weeks: vc.avgWeekly,
        runKmLast7Days: vc.run7d,
        longestRunKmLast8Weeks: vc.longest,
        runsLast28Days: vc.runs28d,
        avgRunPaceSecPerKm: 360,
      },
      requestedWeeks: 20,
      eventName: 'Vienna City Marathon 2027',
    });

    const recWeeks = bp.weeks.filter((w) => w.weekType === 'recovery' && w.dayCount === 7);
    assert.ok(recWeeks.length >= 1, `${vc.label}: mindestens eine Regenerationswoche erwartet`);

    for (const rw of recWeeks) {
      const prevBuild = bp.weeks
        .slice(0, rw.weekNumber - 1)
        .reverse()
        .find((w) => w.weekType === 'build' || w.weekType === 'peak');
      assert.ok(prevBuild, `${vc.label}: Vorwoche fuer W${rw.weekNumber} erwartet`);

      // Streng <= 85 % der unmittelbar vorherigen Belastungswoche (auch nach Rundung!)
      assert.ok(
        rw.targetWeeklyKm <= prevBuild.targetWeeklyKm * 0.85 + 1e-9,
        `${vc.label} W${rw.weekNumber}: ${rw.targetWeeklyKm} km > 85 % von W${prevBuild.weekNumber} (${prevBuild.targetWeeklyKm} km)`
      );
      // Keine 0-km- oder negativen Laufeinheiten, keine Long-Run-Mindestdistanz ueber Wochenumfang
      assert.ok(rw.targetWeeklyKm > 0, `${vc.label} W${rw.weekNumber}: Umfang > 0`);
      assert.ok(rw.targetLongRunKm > 0, `${vc.label} W${rw.weekNumber}: Long Run > 0`);
      assert.ok(
        rw.targetLongRunKm <= rw.targetWeeklyKm + 1e-9,
        `${vc.label} W${rw.weekNumber}: Long Run (${rw.targetLongRunKm}) <= Wochenumfang (${rw.targetWeeklyKm})`
      );
      assert.ok(
        rw.targetLongRunKm <= prevBuild.targetLongRunKm * 0.86 + 1e-9,
        `${vc.label} W${rw.weekNumber}: Long Run (${rw.targetLongRunKm}) entlastet vs. Vorwoche (${prevBuild.targetLongRunKm})`
      );
      assert.ok(
        rw.targetRunDays >= 1 && rw.targetRunDays <= 4,
        `${vc.label} W${rw.weekNumber}: Lauftage plausibel (${rw.targetRunDays})`
      );
    }
  }

  // Konkreter Niedrig-Umfangsfall (10 km/Woche Historie, 3:1 -> W3 build, W4 recovery <= 85 % mit 1–2 Laeufen)
  const bpLow = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-05',
    planScope: 'marathon_block',
    profile: baseProfile,
    history: {
      avgWeeklyRunKm4Weeks: 10.0,
      runKmLast7Days: 10.0,
      longestRunKmLast8Weeks: 6.5,
      runsLast28Days: 6,
      avgRunPaceSecPerKm: 390,
    },
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
  });
  const w3 = bpLow.weeks.find((w) => w.weekNumber === 3);
  const w4 = bpLow.weeks.find((w) => w.weekNumber === 4);
  assert.equal(w4.weekType, 'recovery');
  assert.ok(w4.targetWeeklyKm <= w3.targetWeeklyKm * 0.85 + 1e-9);
  assert.ok(w4.targetRunDays >= 1 && w4.targetRunDays <= 2);

  // Qualitaetspruefung bleibt UNVERAENDERT streng: manipulierte Regenerationswoche (> 86 %, z. B. 14,5 km nach 8,1 km) wird weiterhin abgelehnt!
  const corruptedBp = {
    ...bpLow,
    weeks: bpLow.weeks.map((w) =>
      w.weekNumber === 3
        ? { ...w, targetWeeklyKm: 8.1, targetLongRunKm: 8.1, targetRunDays: 1 }
        : w.weekNumber === 4
          ? { ...w, targetWeeklyKm: 14.5, targetLongRunKm: 6.5, targetRunDays: 3 }
          : w
    ),
  };
  const dummyDay = (idx) => ({
    dayOffset: idx,
    date: beHrvAnalytics.shiftIsoDate(bpLow.weeks[0].startDate, idx),
    weekday: coachRules.getWeekdayDe(beHrvAnalytics.shiftIsoDate(bpLow.weeks[0].startDate, idx)),
    title: idx === 0 ? 'Lockerer Lauf' : 'Ruhetag',
    workoutType: idx === 0 ? 'easy_run' : 'rest',
    workoutTypeLabel: idx === 0 ? 'Grundlagenlauf' : 'Ruhetag',
    intensity: idx === 0 ? 'low' : 'rest',
    targetDurationMin: idx === 0 ? 45 : 0,
    targetDistanceKm: idx === 0 ? bpLow.weeks[0].targetWeeklyKm : 0,
    targetPaceRange: idx === 0 ? '6:30–6:50 min/km' : 'Kein Tempo-Ziel',
    notes: 'Test',
  });
  const badCheck = coachRules.validatePlanBeforeActivation({
    blueprint: corruptedBp,
    profile: baseProfile,
    history: {
      avgWeeklyRunKm4Weeks: 7.0,
      runKmLast7Days: 7.0,
      longestRunKmLast8Weeks: 6.5,
      runsLast28Days: 4,
      avgRunPaceSecPerKm: 360,
    },
    unavailableMetrics: [],
    daily: {
      ...dummyDay(0),
      summary: 'Test',
      targetHrHint: 'Gespraechstest RPE 3/10',
      reasoning: ['Test'],
      dataLimitationsNote: 'Test',
    },
    weeklyPlan: {
      title: 'Test',
      summary: 'Test',
      plannedWeeklyKm: bpLow.weeks[0].targetWeeklyKm,
      plannedRunDays: 1,
      days: [0, 1, 2, 3, 4, 5, 6].map(dummyDay),
      dataLimitationsNote: 'Test',
    },
  });
  assert.equal(badCheck.isValid, false);
  assert.ok(
    badCheck.errors.some((e) => e.includes('entlastet nicht ausreichend')),
    'Bestehende 86-%-Qualitaetsregel muss eine 14,5-km-Regenerationswoche nach 8,1 km weiterhin ablehnen'
  );
});

test('Phase 4.3.8 – Regression Teil B: Verkuerzte Startwoche (Sa 05.12.2026 / So 06.12.2026) vs. regulaerer Montag (30.11.2026)', () => {
  const profile = {
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: null,
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  };
  const history = {
    avgWeeklyRunKm4Weeks: 23.0,
    runKmLast7Days: 23.0,
    longestRunKmLast8Weeks: 13.1,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 330,
  };
  const fitnessSignals = { vo2Max: 52, restingHrBpm: 48 };

  const bpSat = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-05',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
    profile,
    history,
    fitnessSignals,
  });
  const bpSun = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-06',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
    profile,
    history,
    fitnessSignals,
  });
  const bpMon = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-11-30',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
    profile,
    history,
    fitnessSignals,
  });

  // Nur Woche 1 ist verkuerzt; Woche 2–20 haben jeweils exakt 7 Tage
  assert.equal(bpSat.weeks[0].dayCount, 2);
  assert.equal(bpSun.weeks[0].dayCount, 1);
  assert.equal(bpMon.weeks[0].dayCount, 7);
  assert.ok(bpSat.weeks[0].targetWeeklyKm < bpMon.weeks[0].targetWeeklyKm);
  assert.ok(bpSun.weeks[0].targetWeeklyKm < bpSat.weeks[0].targetWeeklyKm);

  for (let i = 1; i < 20; i += 1) {
    assert.equal(bpSat.weeks[i].dayCount, 7, `Sa-Plan W${i + 1} muss 7 Tage haben`);
    assert.equal(bpSun.weeks[i].dayCount, 7, `So-Plan W${i + 1} muss 7 Tage haben`);
    assert.equal(
      bpSat.weeks[i].targetWeeklyKm,
      bpMon.weeks[i].targetWeeklyKm,
      `Sa-Start W${i + 1} muss ab W02 identisch zur 7-Tage-Startwoche aufbauen`
    );
    assert.equal(
      bpSun.weeks[i].targetWeeklyKm,
      bpMon.weeks[i].targetWeeklyKm,
      `So-Start W${i + 1} muss ab W02 identisch zur 7-Tage-Startwoche aufbauen`
    );
    assert.equal(
      bpSat.weeks[i].targetLongRunKm,
      bpMon.weeks[i].targetLongRunKm,
      `Sa-Start W${i + 1} Long Run muss ab W02 identisch sein`
    );
  }
});

test('Phase 4.3.8 – Regression Teil A: Tapering W18/W19 (niedrig & normal) strikt abnehmend, Long Run <= Wochenumfang, W20 exakt 42,195 km am 18.04.2027', () => {
  const cases = [
    { label: 'Sehr niedrig (10 km, 4d, beginner, Sa)', today: '2026-12-05', avgKm: 10, runsPerWeek: 4, level: 'beginner' },
    { label: 'Niedrig (12 km, 4d, intermediate, Mo)', today: '2026-11-30', avgKm: 12, runsPerWeek: 4, level: 'intermediate' },
    { label: 'Niedrig (10 km, 5d, intermediate, Mo)', today: '2026-11-30', avgKm: 10, runsPerWeek: 5, level: 'intermediate' },
    { label: 'Niedrig (10 km, 3d, intermediate, Sa)', today: '2026-12-05', avgKm: 10, runsPerWeek: 3, level: 'intermediate' },
    { label: 'Normal (18 km, 4d, intermediate, Sa)', today: '2026-12-05', avgKm: 18, runsPerWeek: 4, level: 'intermediate' },
    { label: 'Normal (23 km, 4d, intermediate, Sa)', today: '2026-12-05', avgKm: 23, runsPerWeek: 4, level: 'intermediate' },
    { label: 'Hoch (35 km, 4d, intermediate, Mo)', today: '2026-11-30', avgKm: 35, runsPerWeek: 4, level: 'intermediate' },
  ];

  for (const c of cases) {
    const profile = {
      goalType: 'marathon',
      goalTargetDate: '2027-04-18',
      goalTargetTimeSec: null,
      runsPerWeek: c.runsPerWeek,
      experienceLevel: c.level,
    };
    const bp = coachRules.buildPeriodizationBlueprint({
      todayVienna: c.today,
      planScope: 'marathon_block',
      requestedWeeks: 20,
      eventName: 'Vienna City Marathon 2027',
      profile,
      history: {
        avgWeeklyRunKm4Weeks: c.avgKm,
        runKmLast7Days: c.avgKm,
        longestRunKmLast8Weeks: Math.min(13.1, c.avgKm),
        runsLast28Days: 8,
        avgRunPaceSecPerKm: 345,
      },
      fitnessSignals: { vo2Max: 52, restingHrBpm: 48 },
    });

    const w17 = bp.weeks[16];
    const w18 = bp.weeks[17];
    const w19 = bp.weeks[18];
    const w20 = bp.weeks[19];

    assert.equal(w17.weekType, 'peak', `${c.label}: W17 muss peak sein`);
    assert.equal(w18.weekType, 'taper', `${c.label}: W18 muss taper sein`);
    assert.equal(w19.weekType, 'taper', `${c.label}: W19 muss taper sein`);
    assert.equal(w20.weekType, 'race', `${c.label}: W20 muss race sein`);

    // Tapering strikt abnehmend: W19 < W18 < W17
    assert.ok(w18.targetWeeklyKm < w17.targetWeeklyKm, `${c.label}: W18 (${w18.targetWeeklyKm}) < W17 (${w17.targetWeeklyKm})`);
    assert.ok(w19.targetWeeklyKm < w18.targetWeeklyKm, `${c.label}: W19 (${w19.targetWeeklyKm}) < W18 (${w18.targetWeeklyKm})`);

    // Lauftage: W19 <= W18 und mindestens 1 Lauf
    assert.ok(w18.targetRunDays >= 1, `${c.label}: W18 >= 1 Lauf`);
    assert.ok(w19.targetRunDays >= 1 && w19.targetRunDays <= w18.targetRunDays, `${c.label}: W19 Lauftage (${w19.targetRunDays}) <= W18 (${w18.targetRunDays})`);

    // Long Run niemals groesser als Wochenumfang
    assert.ok(w18.targetLongRunKm <= w18.targetWeeklyKm + 1e-9, `${c.label}: W18 Long Run (${w18.targetLongRunKm}) <= Wochenumfang (${w18.targetWeeklyKm})`);
    assert.ok(w19.targetLongRunKm <= w19.targetWeeklyKm + 1e-9, `${c.label}: W19 Long Run (${w19.targetLongRunKm}) <= Wochenumfang (${w19.targetWeeklyKm})`);

    // W20 Wettkampfwoche exakt am 18.04.2027 mit 42,195 km Marathon
    assert.equal(w20.endDate, '2027-04-18', `${c.label}: W20 endet exakt am 18.04.2027`);
    assert.equal(w20.raceDistanceKm, 42.195, `${c.label}: W20 raceDistanceKm === 42.195`);
    assert.equal(w20.targetLongRunKm, 42.2, `${c.label}: W20 targetLongRunKm === 42.2`);
  }

  // Qualitaetsregel taperDecreasing bleibt UNVERAENDERT streng
  const normalProfile = {
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: null,
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  };
  const validBp = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-05',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
    profile: normalProfile,
    history: {
      avgWeeklyRunKm4Weeks: 18,
      runKmLast7Days: 18,
      longestRunKmLast8Weeks: 13.1,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 330,
    },
    fitnessSignals: { vo2Max: 52, restingHrBpm: 48 },
  });
  const badTaperBp = {
    ...validBp,
    weeks: validBp.weeks.map((w) =>
      w.weekNumber === 18
        ? { ...w, targetWeeklyKm: 4.0, targetLongRunKm: 4.0, targetRunDays: 1 }
        : w.weekNumber === 19
          ? { ...w, targetWeeklyKm: 10.5, targetLongRunKm: 6.5, targetRunDays: 2 }
          : w
    ),
  };
  const dummyDay = (idx) => ({
    dayOffset: idx,
    date: beHrvAnalytics.shiftIsoDate(validBp.weeks[0].startDate, idx),
    weekday: coachRules.getWeekdayDe(beHrvAnalytics.shiftIsoDate(validBp.weeks[0].startDate, idx)),
    title: idx === 0 ? 'Lockerer Lauf' : 'Ruhetag',
    workoutType: idx === 0 ? 'easy_run' : 'rest',
    workoutTypeLabel: idx === 0 ? 'Grundlagenlauf' : 'Ruhetag',
    intensity: idx === 0 ? 'low' : 'rest',
    targetDurationMin: idx === 0 ? 35 : 0,
    targetDistanceKm: idx === 0 ? validBp.weeks[0].targetWeeklyKm : 0,
    targetPaceRange: idx === 0 ? '6:00–6:20 min/km' : 'Kein Tempo-Ziel',
    notes: 'Test',
  });
  const badTaperReport = coachRules.validatePlanBeforeActivation({
    blueprint: badTaperBp,
    profile: normalProfile,
    history: {
      avgWeeklyRunKm4Weeks: 18,
      runKmLast7Days: 18,
      longestRunKmLast8Weeks: 13.1,
      runsLast28Days: 8,
      avgRunPaceSecPerKm: 330,
    },
    unavailableMetrics: [],
    daily: {
      ...dummyDay(0),
      summary: 'Test',
      targetHrHint: 'Gespraechstest RPE 3/10',
      reasoning: ['Test'],
      dataLimitationsNote: 'Test',
    },
    weeklyPlan: {
      title: 'Test',
      summary: 'Test',
      plannedWeeklyKm: validBp.weeks[0].targetWeeklyKm,
      plannedRunDays: 1,
      days: [0, 1].map(dummyDay),
      dataLimitationsNote: 'Test',
    },
  });
  assert.equal(badTaperReport.isValid, false);
  assert.equal(badTaperReport.checks.taperDecreasing, false);
  assert.ok(
    badTaperReport.errors.some((e) => e.includes('Tapering-Woche 19 faellt nicht weiter ab')),
    'Qualitaetsregel taperDecreasing muss W19 >= W18 weiterhin strikt ablehnen'
  );
});

test('Phase 4.3.10 – Regression Teil A & B: Kein 1-Lauf-Kollaps, kein 10k-Test < 15 km & Marathon-Eignungspruefung (10–23 km, 3–5 Lauftage, Sa/So/Mo)', () => {
  const volumes = [10, 12, 16.9, 18, 20, 23];
  const runDayOptions = [3, 4, 5];
  const startDates = ['2026-12-05', '2026-12-06', '2026-11-30'];

  for (const avgKm of volumes) {
    for (const runsPerWeek of runDayOptions) {
      for (const todayVienna of startDates) {
        const profile = {
          goalType: 'marathon',
          goalTargetDate: '2027-04-18',
          goalTargetTimeSec: null,
          runsPerWeek,
          experienceLevel: 'intermediate',
        };
        const history = {
          avgWeeklyRunKm4Weeks: avgKm,
          runKmLast7Days: avgKm,
          longestRunKmLast8Weeks: Math.min(13.1, avgKm),
          runsLast28Days: 8,
          avgRunPaceSecPerKm: 330,
        };
        const bp = coachRules.buildPeriodizationBlueprint({
          todayVienna,
          planScope: 'marathon_block',
          requestedWeeks: 20,
          eventName: 'Vienna City Marathon 2027',
          profile,
          history,
          fitnessSignals: { vo2Max: 52, restingHrBpm: 48 },
        });

        // 1. Kein 1-Lauf-Kollaps in Regenerationswochen bei 10–12 km & strikt <= 85 %
        for (const w of bp.weeks) {
          if (w.weekType === 'recovery' && w.dayCount === 7) {
            const prev = bp.weeks[w.weekNumber - 2];
            assert.ok(
              w.targetWeeklyKm <= prev.targetWeeklyKm * 0.85 + 1e-9,
              `${avgKm}km/${runsPerWeek}d/${todayVienna} W${w.weekNumber}: ${w.targetWeeklyKm} <= 85 % von ${prev.targetWeeklyKm}`
            );
            assert.ok(
              w.targetLongRunKm <= w.targetWeeklyKm + 1e-9,
              `${avgKm}km/${runsPerWeek}d/${todayVienna} W${w.weekNumber}: LR <= Wochenumfang`
            );
            if (avgKm >= 10) {
              assert.ok(
                w.targetRunDays >= 2,
                `${avgKm}km/${runsPerWeek}d/${todayVienna} W${w.weekNumber}: kein 1-Lauf-Kollaps (hat ${w.targetRunDays} Lauf)`
              );
            }
          }
          // 2. Kein 10-km-Test in einer Woche mit < 15 km Gesamtumfang
          if (w.diagnosticTest === '10k_test') {
            assert.ok(
              w.targetWeeklyKm >= 15.0,
              `${avgKm}km/${runsPerWeek}d/${todayVienna} W${w.weekNumber}: 10k_test nur ab >= 15 km (ist ${w.targetWeeklyKm} km)`
            );
          }
        }

        // 3. Keine Abwaertsspirale: Peak ueber Ausgangsumfang
        assert.ok(
          bp.peakWeeklyKm >= bp.startingWeeklyKm,
          `${avgKm}km/${runsPerWeek}d/${todayVienna}: Peak (${bp.peakWeeklyKm}) >= Start (${bp.startingWeeklyKm})`
        );

        // 4. Tapering W18/W19 & W20 Marathon 42,195 km am 18.04.2027
        const w17 = bp.weeks[16];
        const w18 = bp.weeks[17];
        const w19 = bp.weeks[18];
        const w20 = bp.weeks[19];
        assert.ok(w18.targetWeeklyKm < w17.targetWeeklyKm);
        assert.ok(w19.targetWeeklyKm < w18.targetWeeklyKm);
        assert.equal(w20.endDate, '2027-04-18');
        assert.equal(w20.raceDistanceKm, 42.195);

        // 5. Sportliche Marathon-Eignungspruefung
        const readiness = coachRules.evaluateMarathonReadiness({ blueprint: bp, profile, history });
        if (avgKm < 15) {
          assert.equal(
            readiness.isEligible,
            false,
            `${avgKm}km/${runsPerWeek}d/${todayVienna}: muss als nicht marathontauglich abgelehnt werden`
          );
          assert.equal(readiness.level, 'not_eligible');
          assert.ok(readiness.reasons.length >= 1);
          assert.ok(readiness.alternativeRecommendationDe && readiness.alternativeRecommendationDe.length > 20);
        } else if (runsPerWeek === 4 || (runsPerWeek === 5 && avgKm >= 20)) {
          assert.equal(
            readiness.isEligible,
            true,
            `${avgKm}km/${runsPerWeek}d/${todayVienna}: ausreichende Basis muss Vorschau ermoeglichen`
          );
          if (avgKm >= 20 && readiness.metrics.achievableMaxLongRunKm >= 25) {
            assert.equal(readiness.level, 'eligible');
          } else {
            assert.equal(readiness.level, 'eligible_with_caution');
          }
        }
      }
    }
  }

  // Zu wenig Laufkontinuitaet (< 4 Laeufe in 28 Tagen) wird ebenfalls begruendet abgelehnt
  const lowContinuityProfile = {
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: null,
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  };
  const lowContinuityHistory = {
    avgWeeklyRunKm4Weeks: 18,
    runKmLast7Days: 18,
    longestRunKmLast8Weeks: 12,
    runsLast28Days: 2,
    avgRunPaceSecPerKm: 340,
  };
  const bpLowCont = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-05',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
    profile: lowContinuityProfile,
    history: lowContinuityHistory,
  });
  const lowContReadiness = coachRules.evaluateMarathonReadiness({
    blueprint: bpLowCont,
    profile: lowContinuityProfile,
    history: lowContinuityHistory,
  });
  assert.equal(lowContReadiness.isEligible, false);
  assert.ok(lowContReadiness.reasons.some((r) => r.includes('28 Tagen')));

  // Weekly-Plan wird von der Marathon-Eignungspruefung nicht blockiert
  const bpWeekly = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-05',
    planScope: 'weekly',
    profile: lowContinuityProfile,
    history: {
      avgWeeklyRunKm4Weeks: 8,
      runKmLast7Days: 8,
      longestRunKmLast8Weeks: 5,
      runsLast28Days: 2,
      avgRunPaceSecPerKm: 380,
    },
  });
  const weeklyReadiness = coachRules.evaluateMarathonReadiness({
    blueprint: bpWeekly,
    profile: lowContinuityProfile,
    history: {
      avgWeeklyRunKm4Weeks: 8,
      runKmLast7Days: 8,
      longestRunKmLast8Weeks: 5,
      runsLast28Days: 2,
      avgRunPaceSecPerKm: 380,
    },
  });
  assert.equal(weeklyReadiness.isEligible, true);
});

test('Phase 4.3.16 – Optimierung: W10 Mo <= 8 km, W15 LR <= 16 km, integrierte Marathonpace nur bei guter Recovery & Zielzeit 3:50 nicht ohne Evidenz on_track', () => {
  const profile = {
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800, // 3:50:00 -> 5:27 min/km
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  };
  const history = {
    avgWeeklyRunKm4Weeks: 21.9,
    runKmLast7Days: 28.2,
    longestRunKmLast8Weeks: 13.1,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 330,
  };
  const bp = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-05',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
    profile,
    history,
    fitnessSignals: { vo2Max: 52, restingHrBpm: 48, strengthSessionsLast28Days: 4 },
  });

  // 1. W10: Montagslauf max. 8,0 km, Mittwoch 10,0 km Test, Summe === Wochenumfang
  const w10 = bp.weeks[9];
  assert.equal(w10.diagnosticTest, '10k_test');
  const w10Days = coachRules.buildDeterministicPreviewWeekSessions({
    week: w10,
    profile,
    avgRunPaceSecPerKm: 330,
    targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
    raceDate: bp.raceDate,
    eventName: bp.eventName,
    includeStrengthSessions: true,
  });
  const w10Mon = w10Days.find((d) => d.weekday === 'Mo');
  const w10Wed = w10Days.find((d) => d.weekday === 'Mi');
  const w10Sum = Math.round(w10Days.reduce((acc, d) => acc + d.targetDistanceKm, 0) * 10) / 10;
  assert.ok(w10Mon && w10Mon.targetDistanceKm <= 8.0, `W10 Mo (${w10Mon?.targetDistanceKm}) muss <= 8,0 km sein`);
  assert.ok(w10Wed && w10Wed.targetDistanceKm === 10.0 && w10Wed.intensity === 'high', 'W10 Mi muss 10-km-Test sein');
  assert.equal(w10Sum, w10.targetWeeklyKm, 'W10 Tagesdistanzen muessen exakt dem Wochenumfang entsprechen');

  // 2a. W15 im konservativen Modus / ohne leistungsorientiertes A-Ziel: Long Run strikt <= 16,0 km
  const bpNoGoalTime = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-05',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
    profile: { ...profile, goalTargetTimeSec: null },
    history,
    fitnessSignals: { vo2Max: 52, restingHrBpm: 48, strengthSessionsLast28Days: 4 },
  });
  const w15Std = bpNoGoalTime.weeks[14];
  assert.equal(w15Std.weekType, 'recovery');
  assert.ok(w15Std.targetLongRunKm <= 16.0, `W15 Long Run im Standardmodus (${w15Std.targetLongRunKm}) muss <= 16,0 km sein`);

  // 2b. W15 & W17 im leistungsorientierten 3:50-h-Modus: W15 echte −15-%-Regeneration ohne Tempo, W17 Peak LR >= 26 km!
  const w14 = bp.weeks[13];
  const w15 = bp.weeks[14];
  const w17 = bp.weeks[16];
  assert.equal(w15.weekType, 'recovery');
  assert.ok(w15.targetWeeklyKm <= w14.targetWeeklyKm * 0.85 + 1e-9, 'W15 muss strikt <= 85 % von W14 bleiben');
  assert.ok(w17.targetLongRunKm >= 26.0, `W17 Peak Long Run (${w17.targetLongRunKm}) muss im 3:50-Modus >= 26,0 km erreichen`);
  const w15Days = coachRules.buildDeterministicPreviewWeekSessions({
    week: w15,
    profile,
    avgRunPaceSecPerKm: 330,
    targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
    raceDate: bp.raceDate,
    eventName: bp.eventName,
    includeStrengthSessions: true,
  });
  assert.equal(
    w15Days.some((d) => d.workoutType === 'tempo' || d.workoutType === 'intervals'),
    false,
    'W15 darf keine Tempo- oder Intervalleinheit enthalten'
  );

  // 3. Integrierte Marathonpace in W14 & W16 bei guter Recovery (0 Zusatzkilometer, Long Run bleibt ruhig)
  const { healthRows, dailyEntries } = buildFullHistory(REF_DATE, 22);
  const goodRecovery = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows,
    hrvDataset: { dailyEntries, measurements: [] },
    stravaActivities: [],
    checkInRows: [makeCheckIn(REF_DATE, { feeling_level: 5 })],
  }).context;
  assert.equal(goodRecovery.recommendedMaxIntensity, 'high');

  const w14GoodDays = coachRules.buildDeterministicPreviewWeekSessions({
    week: w14,
    profile,
    avgRunPaceSecPerKm: 330,
    targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
    raceDate: bp.raceDate,
    eventName: bp.eventName,
    includeStrengthSessions: true,
    recovery: goodRecovery,
  });
  const w14Mp = w14GoodDays.find((d) => d.weekday === 'Mi');
  const w14GoodSum = Math.round(w14GoodDays.reduce((acc, d) => acc + d.targetDistanceKm, 0) * 10) / 10;
  assert.ok(w14Mp && w14Mp.title.includes('Marathonpace'), 'W14 Mi muss bei guter Recovery Marathonpace integrieren');
  assert.ok(w14Mp.targetPaceRange.includes('5:22') && w14Mp.targetPaceRange.includes('5:32'), 'Marathonpace ~5:27 min/km');
  assert.equal(w14GoodSum, w14.targetWeeklyKm, 'Marathonpace darf keine Zusatzkilometer erzeugen');
  const w14Lr = w14GoodDays.find((d) => d.workoutType === 'long_run');
  assert.equal(w14Lr.intensity, 'moderate', 'Long Run wird nicht unnoetig auf high intensiviert');

  // 4. Keine Marathonpace bei eingeschraenkter Recovery (Schmerz, Krankheit, limited)
  const painRecovery = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows,
    hrvDataset: { dailyEntries, measurements: [] },
    stravaActivities: [],
    checkInRows: [makeCheckIn(REF_DATE, { has_pain: true, pain_area: 'Knie' })],
  }).context;
  const illnessRecovery = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows,
    hrvDataset: { dailyEntries, measurements: [] },
    stravaActivities: [],
    checkInRows: [makeCheckIn(REF_DATE, { feels_sick: true })],
  }).context;
  const lowIntensityRecovery = {
    ...goodRecovery,
    confidence: 'limited',
    recommendedMaxIntensity: 'low',
  };
  const insufficientRecovery = {
    ...goodRecovery,
    score: null,
    confidence: 'insufficient',
    recommendedMaxIntensity: 'moderate',
  };

  for (const restrictedRec of [painRecovery, illnessRecovery, lowIntensityRecovery, insufficientRecovery]) {
    const w14Restricted = coachRules.buildDeterministicPreviewWeekSessions({
      week: w14,
      profile,
      avgRunPaceSecPerKm: 330,
      targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
      raceDate: bp.raceDate,
      eventName: bp.eventName,
      includeStrengthSessions: true,
      recovery: restrictedRec,
    });
    assert.equal(
      w14Restricted.some((d) => d.title.includes('Marathonpace')),
      false,
      'Bei Schmerz / Krankheit / low-Intensitaet / insufficient darf keine Marathonpace-Einheit geplant werden'
    );
  }

  // 5. Zielzeit 3:50 wird auch mit schnellem 10-km-Test NICHT ohne Long Runs, Umfang, Kontinuitaet & Recovery als on_track bestaetigt
  const goalOnly10k = coachRules.evaluateMarathonGoalReadiness({
    profile,
    history, // 21,9 km/Wo., 8 Laeufe/28d, LR 13,1 km -> noch keine Marathon-Endurance!
    raceBenchmarks: { recent10kTimeSec: 2880, recent10kDate: '2027-02-03' }, // 48:00 auf 10 km!
    weeksRemaining: 20,
    projectedPeakWeeklyKm: bp.peakWeeklyKm,
    projectedMaxLongRunKm: 23.2,
    currentWeekNumber: 10,
    recovery: goodRecovery,
  });
  assert.notEqual(
    goalOnly10k.aGoal.status,
    'on_track',
    '3:50 darf allein durch 10-km-Test ohne ausreichende Long Runs/Umfang/Kontinuitaet nicht on_track sein'
  );
  assert.ok(goalOnly10k.bGoal.estimatedTimeRangeDe !== null, 'Konservativeres B-Ziel wird als Richtwert empfohlen');

  // Auch bei starker Basis sperrt Schmerz-Override Marathonpace & on_track
  const goalWithPain = coachRules.evaluateMarathonGoalReadiness({
    profile,
    history: {
      avgWeeklyRunKm4Weeks: 50,
      runKmLast7Days: 50,
      longestRunKmLast8Weeks: 28,
      runsLast28Days: 16,
      avgRunPaceSecPerKm: 325,
    },
    weeksRemaining: 8,
    projectedPeakWeeklyKm: 55,
    projectedMaxLongRunKm: 30,
    currentWeekNumber: 12,
    recovery: painRecovery,
  });
  assert.equal(goalWithPain.allowMarathonPaceWorkouts, false);
  assert.notEqual(goalWithPain.aGoal.status, 'on_track');
});

test('Phase 4.3.17 – Dynamische Moduswahl (performance vs. conservative), Einzelwert-Schutz, fehlende HRV neutral & W17-Vertraeglichkeit', () => {
  const profile = {
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800,
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  };
  const history = {
    avgWeeklyRunKm4Weeks: 21.9,
    runKmLast7Days: 28.2,
    longestRunKmLast8Weeks: 13.1,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 330,
  };
  const fitnessSignals = {
    vo2Max: 52,
    restingHrBpm: 48,
    avgRestingHrBpm7d: 48,
    latestRestingHrBpm: 48,
    avgSleepMinutes7d: 460,
    avgStress7d: 32,
  };

  const { healthRows, dailyEntries } = buildFullHistory(REF_DATE, 22);
  const goodRecovery = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows,
    hrvDataset: { dailyEntries, measurements: [] },
    stravaActivities: [],
    checkInRows: [makeCheckIn(REF_DATE, { feeling_level: 5 })],
  }).context;

  // 1. Gute Basis + gute Recovery -> performance
  const perfDecision = coachRules.selectMarathonTrainingMode({
    profile,
    history,
    fitnessSignals,
    recovery: goodRecovery,
  });
  assert.equal(perfDecision.mode, 'performance');
  assert.equal(perfDecision.safetyOverrideActive, false);
  assert.equal(perfDecision.multiDayFatigueDetected, false);

  // 2. Einzelner RHR-Ausreisser (+6 bpm) ohne mehrtaegigen Trend -> bleibt performance (nur Advisory!)
  const singleOutlierDecision = coachRules.selectMarathonTrainingMode({
    profile,
    history,
    fitnessSignals: { ...fitnessSignals, latestRestingHrBpm: 54 },
    recovery: goodRecovery,
  });
  assert.equal(singleOutlierDecision.mode, 'performance');
  assert.equal(singleOutlierDecision.singleDayOutlierOnly, true);
  assert.ok(singleOutlierDecision.advisories.length >= 1);

  // 3. Fehlende HRV (building/unavailable) -> neutral, kein Absturz in conservative!
  const noHrvRecovery = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows,
    hrvDataset: { dailyEntries: [], measurements: [] },
    stravaActivities: [],
    checkInRows: [makeCheckIn(REF_DATE, { feeling_level: 4 })],
  }).context;
  const noHrvDecision = coachRules.selectMarathonTrainingMode({
    profile,
    history,
    fitnessSignals,
    recovery: noHrvRecovery,
  });
  assert.equal(noHrvDecision.mode, 'performance', 'Fehlende HRV darf nicht als schlechte HRV gewertet werden');

  // 4. Mehrtaegiger Recovery-Abwaertstrend -> conservative (W15 LR <= 16 km, geringerer Peak, kein MP)
  const decliningRecovery = {
    ...goodRecovery,
    score: 48,
    trend7d: { ...goodRecovery.trend7d, direction: 'declining' },
  };
  const bpCons = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-05',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
    profile,
    history,
    fitnessSignals,
    recovery: decliningRecovery,
  });
  assert.equal(bpCons.trainingMode.mode, 'conservative');
  assert.equal(bpCons.trainingMode.multiDayFatigueDetected, true);
  assert.ok(bpCons.weeks[14].targetLongRunKm <= 16.0, 'Konservativer Modus: W15 LR <= 16,0 km');
  assert.ok(bpCons.weeks[16].targetWeeklyKm < 50.0, 'Konservativer Modus: geringerer Peak-Umfang');

  // 5. Schmerz/Krankheit -> sofort conservative + safetyOverrideActive
  const painRecovery = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows,
    hrvDataset: { dailyEntries, measurements: [] },
    stravaActivities: [],
    checkInRows: [makeCheckIn(REF_DATE, { has_pain: true, pain_area: 'Achillessehne' })],
  }).context;
  const painDecision = coachRules.selectMarathonTrainingMode({
    profile,
    history,
    fitnessSignals,
    recovery: painRecovery,
  });
  assert.equal(painDecision.mode, 'conservative');
  assert.equal(painDecision.safetyOverrideActive, true);

  // 6. Wiedereinstieg: nach Wegfall von Override & stabilem Trend -> wieder performance
  const reentryDecision = coachRules.selectMarathonTrainingMode({
    profile,
    history,
    fitnessSignals,
    recovery: goodRecovery,
  });
  assert.equal(reentryDecision.mode, 'performance');

  // 7. W17 Peak-Long-Run: optionales MP-Finish nur bei performance + nachgewiesener Vertraeglichkeit + guter Recovery
  const bpPerf = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-05',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
    profile,
    history,
    fitnessSignals,
    recovery: goodRecovery,
  });
  assert.equal(bpPerf.trainingMode.mode, 'performance');
  const w17PerfDays = coachRules.buildDeterministicPreviewWeekSessions({
    week: bpPerf.weeks[16],
    profile,
    avgRunPaceSecPerKm: 330,
    targetRacePaceSecPerKm: bpPerf.targetRacePaceSecPerKm,
    raceDate: bpPerf.raceDate,
    eventName: bpPerf.eventName,
    includeStrengthSessions: true,
    recovery: goodRecovery,
    trainingMode: 'performance',
    hasProvenLoadTolerance: true,
  });
  const w17PerfLr = w17PerfDays.find((d) => d.workoutType === 'long_run');
  assert.ok(w17PerfLr.notes.includes('Marathon-Renntempo'), 'W17 Peak LR enthaelt optionalen MP-Hinweis bei guter Vertraeglichkeit');

  const w17NoToleranceDays = coachRules.buildDeterministicPreviewWeekSessions({
    week: bpPerf.weeks[16],
    profile,
    avgRunPaceSecPerKm: 330,
    targetRacePaceSecPerKm: bpPerf.targetRacePaceSecPerKm,
    raceDate: bpPerf.raceDate,
    eventName: bpPerf.eventName,
    includeStrengthSessions: true,
    recovery: goodRecovery,
    trainingMode: 'performance',
    hasProvenLoadTolerance: false,
  });
  const w17NoTolLr = w17NoToleranceDays.find((d) => d.workoutType === 'long_run');
  assert.equal(
    w17NoTolLr.notes.includes('Marathon-Renntempo'),
    false,
    'Ohne nachgewiesene Vertraeglichkeit der Vorwochen kein MP-Finish in W17'
  );
});

test('Phase 4.3.17 (R1–R3) – E2E Evaluate: Performance -> Conservative (pending-Vorschlag, Sessions geschuetzt) -> Performance (kein automatischer Lastanstieg) & W15-Wochenwechsel', async () => {
  const { healthRows, dailyEntries } = buildFullHistory(REF_DATE, 22);
  const goodRecovery = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows,
    hrvDataset: { dailyEntries, measurements: [] },
    stravaActivities: [],
    checkInRows: [makeCheckIn(REF_DATE, { feeling_level: 5 })],
  }).context;
  const decliningRecovery = {
    ...goodRecovery,
    score: 48,
    zone: 'yellow',
    recommendedMaxIntensity: 'moderate',
    trend7d: { ...goodRecovery.trend7d, direction: 'declining', consecutiveDecliningDays: 2 },
  };

  const buildEvalDb = () => {
    const sessToday = {
      id: 'sess-tempo-today',
      plan_id: 'plan-vcm-2027',
      week_id: 'week-14',
      user_id: USER_ID,
      session_date: REF_DATE,
      weekday: coachRules.getWeekdayDe(REF_DATE),
      title: 'Marathonpace-Einheit (integriert)',
      workout_type: 'tempo',
      workout_type_label: 'Marathonpace-Lauf',
      intensity: 'moderate',
      target_duration_min: 46,
      target_distance_km: 8.1,
      target_pace_range: '5:22–5:32 min/km',
      target_hr_hint: 'RPE 6/10',
      notes: 'Integrierte Marathonpace-Einheit',
      plan_locked: false,
      status: 'open',
      completion_source: null,
      sync_uncertain: false,
      status_reason: null,
    };
    const sessPastLocked = {
      id: 'sess-past-completed',
      plan_id: 'plan-vcm-2027',
      week_id: 'week-14',
      user_id: USER_ID,
      session_date: beHrvAnalytics.shiftIsoDate(REF_DATE, -2),
      weekday: coachRules.getWeekdayDe(beHrvAnalytics.shiftIsoDate(REF_DATE, -2)),
      title: 'Lockerer Grundlagenlauf',
      workout_type: 'easy_run',
      workout_type_label: 'Grundlagenlauf',
      intensity: 'low',
      target_duration_min: 44,
      target_distance_km: 7.6,
      target_pace_range: '5:50–6:10 min/km',
      target_hr_hint: 'RPE 3/10',
      notes: 'Bereits absolviert und gesperrt',
      plan_locked: true,
      status: 'completed',
      completion_source: 'manual',
      sync_uncertain: false,
      status_reason: null,
    };
    return createMockAdminClient({
      training_plans: [
        {
          id: 'plan-vcm-2027',
          user_id: USER_ID,
          status: 'active',
          plan_scope: 'marathon_block',
          goal_type: 'marathon',
          goal_target_date: '2027-04-18',
          start_date: beHrvAnalytics.shiftIsoDate(REF_DATE, -90),
          end_date: '2027-04-18',
          total_weeks: 20,
          runs_per_week: 4,
          last_evaluated_at: null,
          last_evaluated_strava_sync_at: null,
          last_evaluated_health_date: null,
        },
      ],
      training_plan_weeks: [
        {
          id: 'week-14',
          plan_id: 'plan-vcm-2027',
          user_id: USER_ID,
          week_number: 14,
          start_date: beHrvAnalytics.shiftIsoDate(REF_DATE, -2),
          end_date: beHrvAnalytics.shiftIsoDate(REF_DATE, 4),
          phase: 'build',
          week_type: 'build',
          target_weekly_km: 47.4,
          target_run_days: 4,
          target_long_run_km: 24.1,
          focus_summary: 'Spezifische Marathonphase',
          is_detailed_generated: true,
        },
      ],
      strava_connection_status: [
        { user_id: USER_ID, is_connected: true, last_sync_at: `${REF_DATE}T08:00:00Z`, last_sync_status: 'success' },
      ],
      daily_health_metrics: healthRows,
      hrv_daily_entries: dailyEntries,
      hrv_measurements: [],
      recovery_checkins: [],
      training_plan_sessions: [sessPastLocked, sessToday],
      training_plan_adaptations: [],
      strava_activities: [],
      running_coach_profiles: [
        {
          user_id: USER_ID,
          goal_type: 'marathon',
          goal_target_date: '2027-04-18',
          goal_target_time_sec: 13800,
          runs_per_week: 4,
          experience_level: 'intermediate',
          notes: null,
        },
      ],
    });
  };

  // 1. Performance -> Conservative bei mehrtaegiger Ermuedung vor Tempoeinheit -> pending-Vorschlag!
  const adminCons = buildEvalDb();
  let capturedTrainingMode = null;
  const resCons = await evaluateEngine.runAdaptiveEvaluation({
    adminClient: adminCons,
    userId: USER_ID,
    now: new Date(`${REF_DATE}T10:00:00Z`),
    options: { force: true },
    loadRecoveryFn: async () => ({ context: decliningRecovery, summaryDe: 'Declining' }),
    generateAdaptationFn: async (input) => {
      capturedTrainingMode = input.trainingMode;
      return {
        overallReasoning: 'Mehrtägige Ermüdung: Tempoeinheit durch lockeren Grundlagenlauf ersetzen.',
        changes: [
          {
            sessionId: 'sess-tempo-today',
            sessionDate: REF_DATE,
            changeSummary: 'Marathonpace-Einheit auf lockeren Lauf reduziert',
            reason: 'Konservativer Modus wegen mehrtägigem Recovery-Abwärtstrend',
            after: {
              title: 'Lockerer Grundlagenlauf',
              workoutType: 'easy_run',
              workoutTypeLabel: 'Grundlagenlauf',
              intensity: 'low',
              targetDurationMin: 38,
              targetDistanceKm: 6.0,
              targetPaceRange: '6:05–6:25 min/km',
              targetHrHint: 'RPE 3/10',
              notes: 'Entlastung statt Marathonpace',
            },
          },
        ],
      };
    },
  });

  assert.equal(resCons.status, 'evaluated');
  assert.equal(resCons.trainingMode.mode, 'conservative');
  assert.equal(resCons.trainingMode.multiDayFatigueDetected, true);
  assert.equal(resCons.triggerType, 'recovery_signal');
  assert.equal(resCons.adaptationStatus, 'created');
  assert.ok(capturedTrainingMode && capturedTrainingMode.mode === 'conservative', 'trainingMode muss an generateAdaptationFn uebergeben werden');
  // Abgeschlossene/gesperrte und aktive Sessions duerfen NICHT in Trainingsinhalt/Distanz/Intensitaet ueberschrieben werden!
  const sessionTargetMutationsCons = adminCons.mutations.filter(
    (m) =>
      m.table === 'training_plan_sessions' &&
      m.payload &&
      (m.payload.workout_type !== undefined ||
        m.payload.target_distance_km !== undefined ||
        m.payload.intensity !== undefined ||
        m.payload.target_duration_min !== undefined)
  );
  assert.equal(
    sessionTargetMutationsCons.length,
    0,
    'Evaluate darf niemals Trainingsart, Distanz, Dauer oder Intensitaet in training_plan_sessions direkt veraendern'
  );

  // 2. Conservative -> Performance nach wiederhergestellter Erholung -> KEINE automatische Lasterhoehung!
  const adminPerf = buildEvalDb();
  const resPerf = await evaluateEngine.runAdaptiveEvaluation({
    adminClient: adminPerf,
    userId: USER_ID,
    now: new Date(`${REF_DATE}T10:00:00Z`),
    options: { force: true },
    loadRecoveryFn: async () => ({ context: goodRecovery, summaryDe: 'Good' }),
    loadContextFn: async () => ({
      todayDateVienna: REF_DATE,
      upcoming7Days: [],
      profile: {
        hasCustomProfile: true,
        goalType: 'marathon',
        goalTargetDate: '2027-04-18',
        goalTargetTimeSec: 13800,
        runsPerWeek: 4,
        experienceLevel: 'intermediate',
        notes: null,
      },
      runningStats: {
        runsLast7Days: 4,
        runKmLast7Days: 45,
        runsLast28Days: 16,
        runKmLast28Days: 170,
        avgWeeklyRunKm4Weeks: 42.5,
        longestRunKmLast8Weeks: 23.2,
        avgRunPaceSecPerKm: 330,
        avgRunPaceFormatted: '5:30 min/km',
        avgRunHrBpm: 148,
        daysSinceLastRun: 1,
        strengthSessionsLast7Days: 1,
        strengthSessionsLast28Days: 4,
        totalActivitiesAnalyzed: 20,
        weeklyBreakdown: [],
      },
      recentActivities: [],
      healthStats: {
        trackedDaysLast14Days: 14,
        latestDate: REF_DATE,
        latestRestingHrBpm: 48,
        avgRestingHrBpm7d: 48,
        latestSleepMinutes: 460,
        avgSleepMinutes7d: 460,
        latestSleepScore: 85,
        latestStressAvg: 30,
        avgStress7d: 30,
        latestSpo2AvgPct: 97,
        latestSteps: 9000,
        latestVo2Max: 52,
        latestTrainingLoad: 80,
        latestFullRecoveryTimeRaw: null,
        hasHrvData: true,
        latestHrvRmssdMs: 65,
      },
      recovery: goodRecovery,
      unavailableMetrics: [],
    }),
  });
  assert.equal(resPerf.status, 'evaluated');
  assert.equal(resPerf.adaptationStatus, 'none', 'Rueckwechsel zu performance darf keinen automatischen Anpassungsvorschlag erzeugen');
  assert.equal(
    adminPerf.mutations.filter(
      (m) =>
        m.table === 'training_plan_sessions' &&
        m.payload &&
        (m.payload.workout_type !== undefined ||
          m.payload.target_distance_km !== undefined ||
          m.payload.intensity !== undefined ||
          m.payload.target_duration_min !== undefined)
    ).length,
    0,
    'Rueckwechsel zu performance darf niemals aktive Sessions veraendern'
  );

  // 3. W15-Wochenwechsel (computeAdaptedNewWeekTargets): 20,4 km im performance-Modus, <= 16,0 km bei conservative
  const w15Base = {
    weekNumber: 15,
    phase: 'recovery',
    weekType: 'recovery',
    targetWeeklyKm: 40.2,
    targetRunDays: 4,
    targetLongRunKm: 20.4,
    focusSummary: 'Regenerationswoche vor Spitzenphase',
  };
  const w15AdaptedCons = coachRules.computeAdaptedNewWeekTargets({
    plannedWeek: w15Base,
    previousWeeks: [],
    fatigueAnalysis: null,
    recovery: decliningRecovery,
    trainingMode: resCons.trainingMode,
  });
  assert.ok(w15AdaptedCons.targetLongRunKm <= 16.0, `W15 Long Run im konservativen Wochenwechsel (${w15AdaptedCons.targetLongRunKm}) muss <= 16,0 km sein`);
  assert.equal(w15AdaptedCons.allowQualityWorkouts, false);
});

test('Phase 4.3.19 (Option 2) – 19-Wochen-Transfer (05./06./07.12. -> Start Mo 07.12.2026), Validator-Ausnahme, MP in W13/W15 & Peak in W16', () => {
  const profile = {
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800,
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  };
  const history = {
    avgWeeklyRunKm4Weeks: 21.9,
    runKmLast7Days: 28.2,
    longestRunKmLast8Weeks: 13.1,
    runsLast28Days: 8,
    avgRunPaceSecPerKm: 330,
  };
  const fitnessSignals = {
    vo2Max: 52,
    restingHrBpm: 48,
    avgRestingHrBpm7d: 48,
    latestRestingHrBpm: 48,
    avgSleepMinutes7d: 460,
    avgStress7d: 32,
    strengthSessionsLast28Days: 4,
  };
  const { healthRows, dailyEntries } = buildFullHistory(REF_DATE, 22);
  const goodRecovery = beRecoveryContext.buildServerCoachRecoveryContext({
    referenceDate: REF_DATE,
    healthRows,
    hrvDataset: { dailyEntries, measurements: [] },
    stravaActivities: [],
    checkInRows: [makeCheckIn(REF_DATE, { feeling_level: 5 })],
  }).context;

  // 20-Wochen-Referenzblock zum 1:1-Vergleich (W02..W20)
  const bp20 = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-05',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    eventName: 'Vienna City Marathon 2027',
    profile,
    history,
    fitnessSignals,
    recovery: goodRecovery,
  });

  // 1. Identische 19-Wochen-Struktur am Sa 05.12., So 06.12. UND Mo 07.12.2026!
  for (const [today, expectedTransDays] of [
    ['2026-12-05', 2],
    ['2026-12-06', 1],
    ['2026-12-07', 0],
  ]) {
    const bp19 = coachRules.buildPeriodizationBlueprint({
      todayVienna: today,
      planScope: 'marathon_block',
      requestedWeeks: 20,
      skipInitialPartialWeek: true,
      eventName: 'Vienna City Marathon 2027',
      profile,
      history,
      fitnessSignals,
      recovery: goodRecovery,
    });

    assert.equal(bp19.totalWeeks, 19, `${today}: exakt 19 Wochen`);
    assert.equal(bp19.weeks.length, 19);
    assert.equal(bp19.skippedInitialWeek, true);
    assert.equal(bp19.startDate, '2026-12-07', `${today}: Start exakt am Mo 07.12.2026`);
    assert.equal(bp19.endDate, '2027-04-18', `${today}: Ende exakt am So 18.04.2027`);
    if (expectedTransDays === 0) {
      assert.equal(bp19.transitionPeriod, null, 'Am Mo 07.12. keine Uebergangszeit');
    } else {
      assert.equal(bp19.transitionPeriod?.dayCount, expectedTransDays);
    }

    // 1:1-Paritaet alte W02..W20 -> neue W01..W19
    for (let i = 0; i < 19; i += 1) {
      const oldW = bp20.weeks[i + 1];
      const newW = bp19.weeks[i];
      assert.equal(newW.weekNumber, i + 1);
      assert.equal(newW.dayCount, 7);
      assert.equal(newW.startDate, oldW.startDate);
      assert.equal(newW.endDate, oldW.endDate);
      assert.equal(newW.weekType, oldW.weekType);
      assert.equal(newW.targetWeeklyKm, oldW.targetWeeklyKm);
      assert.equal(newW.targetLongRunKm, oldW.targetLongRunKm);
      assert.equal(newW.targetRunDays, oldW.targetRunDays);
      assert.equal(newW.diagnosticTest, oldW.diagnosticTest);
    }

    // Schluesselwochen pruefen
    assert.equal(bp19.weeks[0].targetWeeklyKm, 26.2, 'Neue W01 = 26,2 km');
    assert.equal(bp19.weeks[8].diagnosticTest, '10k_test', 'Neue W09 = 10-km-Test');
    assert.equal(bp19.weeks[12].includeMarathonPace, true, 'Neue W13 = Marathonpace');
    assert.equal(bp19.weeks[13].weekType, 'recovery', 'Neue W14 = flexible Regeneration');
    assert.equal(bp19.weeks[14].includeMarathonPace, true, 'Neue W15 = Marathonpace');
    assert.equal(bp19.weeks[15].weekType, 'peak', 'Neue W16 = Peak');
    assert.equal(bp19.weeks[15].targetWeeklyKm, 50.7, 'Neue W16 Peak = 50,7 km');
    assert.equal(bp19.weeks[15].targetLongRunKm, 26.9, 'Neue W16 Peak LR = 26,9 km');
    assert.equal(bp19.weeks[16].weekType, 'taper', 'Neue W17 = Taper 1');
    assert.equal(bp19.weeks[17].weekType, 'taper', 'Neue W18 = Taper 2');
    assert.equal(bp19.weeks[18].weekType, 'race', 'Neue W19 = Marathon');
    assert.equal(bp19.weeks[18].raceDistanceKm, 42.195);

    // Readiness = eligible
    const readiness = coachRules.evaluateMarathonReadiness({ blueprint: bp19, profile, history });
    assert.equal(readiness.isEligible, true);
    assert.equal(readiness.level, 'eligible');

    // Marathonpace-Sessions in neuer W13 & W15 (und NICHT in neuer W14 Recovery)
    const w13Days = coachRules.buildDeterministicPreviewWeekSessions({
      week: bp19.weeks[12],
      profile,
      avgRunPaceSecPerKm: 330,
      targetRacePaceSecPerKm: bp19.targetRacePaceSecPerKm,
      raceDate: bp19.raceDate,
      eventName: bp19.eventName,
      includeStrengthSessions: true,
      recovery: goodRecovery,
      trainingMode: 'performance',
    });
    const w15Days = coachRules.buildDeterministicPreviewWeekSessions({
      week: bp19.weeks[14],
      profile,
      avgRunPaceSecPerKm: 330,
      targetRacePaceSecPerKm: bp19.targetRacePaceSecPerKm,
      raceDate: bp19.raceDate,
      eventName: bp19.eventName,
      includeStrengthSessions: true,
      recovery: goodRecovery,
      trainingMode: 'performance',
    });
    assert.ok(w13Days.some((d) => d.title.includes('Marathonpace')), `${today}: Neue W13 muss MP-Einheit enthalten`);
    assert.ok(w15Days.some((d) => d.title.includes('Marathonpace')), `${today}: Neue W15 muss MP-Einheit enthalten`);

    // 2. Validator Option 2: Mit realer 7T-Basis (28,2 km) besteht neue W01 (26,2 km)!
    const w1Days = coachRules.buildDeterministicPreviewWeekSessions({
      week: bp19.weeks[0],
      profile,
      avgRunPaceSecPerKm: 330,
      targetRacePaceSecPerKm: bp19.targetRacePaceSecPerKm,
      raceDate: bp19.raceDate,
      eventName: bp19.eventName,
      includeStrengthSessions: true,
      recovery: goodRecovery,
      trainingMode: 'performance',
    });
    const firstRun = w1Days.find((d) => d.targetDistanceKm > 0);
    const valOk = coachRules.validatePlanBeforeActivation({
      blueprint: bp19,
      profile,
      history,
      unavailableMetrics: [],
      daily: {
        summary: 'Startwoche 1 ab Montag 07.12.2026.',
        reasoning: ['Aufbau ab bestaetigter 7-Tage-Basis.'],
        title: firstRun.title,
        workoutType: firstRun.workoutType,
        workoutTypeLabel: firstRun.workoutTypeLabel,
        intensity: firstRun.intensity,
        targetDurationMin: firstRun.targetDurationMin,
        targetDistanceKm: firstRun.targetDistanceKm,
        targetPaceRange: firstRun.targetPaceRange,
        targetHrHint: firstRun.targetHrHint ?? 'RPE 3/10',
        dataLimitationsNote: 'Keine.',
      },
      weeklyPlan: {
        title: 'Woche 1',
        summary: 'Woche 1 umfasst 26,2 km auf 4 Laufeinheiten.',
        plannedWeeklyKm: 26.2,
        plannedRunDays: 4,
        days: w1Days.map((d, idx) => ({
          dayOffset: idx,
          date: d.sessionDate,
          weekday: d.weekday,
          title: d.title,
          workoutType: d.workoutType,
          workoutTypeLabel: d.workoutTypeLabel,
          intensity: d.intensity,
          targetDurationMin: d.targetDurationMin,
          targetDistanceKm: d.targetDistanceKm,
          targetPaceRange: d.targetPaceRange,
          notes: d.notes ?? '',
        })),
        dataLimitationsNote: 'Keine.',
      },
    });
    assert.equal(valOk.isValid, true, `${today}: Validator muss neue W01 (26,2 km) bei 28,2 km 7T-Basis akzeptieren (${valOk.errors.join(' | ')})`);
  }

  // 3. Ablehnung bei unzureichender 7-Tage-Datenbasis (z. B. runKmLast7Days = 0 oder 18 km)
  const bp19Test = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-06',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    skipInitialPartialWeek: true,
    eventName: 'Vienna City Marathon 2027',
    profile,
    history,
    fitnessSignals,
    recovery: goodRecovery,
  });
  const w1TestDays = coachRules.buildDeterministicPreviewWeekSessions({
    week: bp19Test.weeks[0],
    profile,
    avgRunPaceSecPerKm: 330,
    targetRacePaceSecPerKm: bp19Test.targetRacePaceSecPerKm,
    raceDate: bp19Test.raceDate,
    eventName: bp19Test.eventName,
    includeStrengthSessions: true,
  });
  const firstTestRun = w1TestDays.find((d) => d.targetDistanceKm > 0);
  const makeValPayload = (bpArg, histArg) =>
    coachRules.validatePlanBeforeActivation({
      blueprint: bpArg,
      profile,
      history: histArg,
      unavailableMetrics: [],
      daily: {
        summary: 'Test',
        reasoning: ['Test'],
        title: firstTestRun.title,
        workoutType: firstTestRun.workoutType,
        workoutTypeLabel: firstTestRun.workoutTypeLabel,
        intensity: firstTestRun.intensity,
        targetDurationMin: firstTestRun.targetDurationMin,
        targetDistanceKm: firstTestRun.targetDistanceKm,
        targetPaceRange: firstTestRun.targetPaceRange,
        targetHrHint: firstTestRun.targetHrHint ?? 'RPE 3/10',
        dataLimitationsNote: 'Test',
      },
      weeklyPlan: {
        title: 'Woche 1',
        summary: 'Woche 1 umfasst 26,2 km.',
        plannedWeeklyKm: 26.2,
        plannedRunDays: 4,
        days: w1TestDays.map((d, idx) => ({
          dayOffset: idx,
          date: d.sessionDate,
          weekday: d.weekday,
          title: d.title,
          workoutType: d.workoutType,
          workoutTypeLabel: d.workoutTypeLabel,
          intensity: d.intensity,
          targetDurationMin: d.targetDurationMin,
          targetDistanceKm: d.targetDistanceKm,
          targetPaceRange: d.targetPaceRange,
          notes: d.notes ?? '',
        })),
        dataLimitationsNote: 'Test',
      },
    });

  const valNo7d = makeValPayload(bp19Test, { ...history, runKmLast7Days: 0 });
  assert.equal(valNo7d.isValid, false, 'Ohne 7T-Laufdaten darf Option-2-Ausnahme nicht greifen');
  const valLow7d = makeValPayload(bp19Test, { ...history, runKmLast7Days: 18.0 });
  assert.equal(valLow7d.isValid, false, 'Bei 7T-Daten unter 26,2 km darf Option-2-Ausnahme nicht greifen');
  // Ohne skippedInitialWeek bleibt die Standardgrenze (25,1 km) strikt erhalten!
  const valNotShifted = makeValPayload({ ...bp19Test, skippedInitialWeek: false }, history);
  assert.equal(valNotShifted.isValid, false, 'Ohne skipInitialPartialWeek muss Standardgrenze 25,1 km greifen');

  // 4. Conservative-Modus im 19-Wochen-Plan: neue W14 LR <= 16,0 km & kein Marathonpace
  const bp19Cons = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-06',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    skipInitialPartialWeek: true,
    eventName: 'Vienna City Marathon 2027',
    profile,
    history,
    fitnessSignals: { ...fitnessSignals, avgSleepMinutes7d: 360 },
  });
  assert.equal(bp19Cons.trainingMode.mode, 'conservative');
  assert.equal(bp19Cons.totalWeeks, 19);
  assert.ok(bp19Cons.weeks[13].targetLongRunKm <= 16.0, 'Conservative 19W: neue W14 LR <= 16,0 km');
});

test('Phase 4.3.21 – Konsistenter 19-Wochen-Fallback bei unzureichenden 7T-Daten (7,1 km), Option-2-Erhalt & gemini.ts-Paritaet', async () => {
  const profile = {
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800,
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  };
  const fitnessSignals = {
    vo2Max: 52,
    restingHrBpm: 48,
    latestRestingHrBpm: 48,
    avgRestingHrBpm7d: 48,
    avgSleepMinutes7d: 460,
    avgStress7d: 26,
    strengthSessionsLast28Days: 4,
    profileNotes: null,
  };

  // 1. Unzureichende 7T-Daten (7,1 km) bei avg 19,3 & 16,9 -> konservativer, konsistenter 19-Wo.-Plan ohne Sprung
  for (const avg4w of [19.3, 16.9]) {
    const low7dHistory = {
      avgWeeklyRunKm4Weeks: avg4w,
      runKmLast7Days: 7.1,
      longestRunKmLast8Weeks: 13.1,
      runsLast28Days: 10,
      avgRunPaceSecPerKm: 330,
    };
    const bp = coachRules.buildPeriodizationBlueprint({
      todayVienna: '2026-12-06',
      planScope: 'marathon_block',
      requestedWeeks: 20,
      skipInitialPartialWeek: true,
      eventName: 'Vienna City Marathon 2027',
      profile,
      history: low7dHistory,
      fitnessSignals,
    });
    assert.equal(bp.totalWeeks, 19, `avg=${avg4w}: exakt 19 Wochen`);
    assert.equal(bp.startDate, '2026-12-07', `avg=${avg4w}: Start Mo 07.12.2026`);
    assert.equal(bp.endDate, '2027-04-18', `avg=${avg4w}: Ende So 18.04.2027`);
    assert.notEqual(bp.skippedInitialWeek, true, `avg=${avg4w}: keine Option-2-Ausnahme bei 7,1 km`);

    const cap = coachRules.evaluateWeek1HistoryEntryCap(low7dHistory, bp.skippedInitialWeek === true);
    assert.equal(cap.hasVerifiedRecent7dSupport, false);
    assert.ok(
      bp.weeks[0].targetWeeklyKm <= cap.effectiveRebalancerCapKm,
      `avg=${avg4w}: W01 (${bp.weeks[0].targetWeeklyKm}) <= Rebalancer-Cap (${cap.effectiveRebalancerCapKm})`
    );

    const w1Sessions = coachRules.buildDeterministicPreviewWeekSessions({
      week: bp.weeks[0],
      profile: { ...profile, notes: null },
      avgRunPaceSecPerKm: 330,
      targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
      raceDate: '2027-04-18',
      eventName: 'Vienna City Marathon 2027',
    });
    const val = coachRules.validatePlanBeforeActivation({
      blueprint: bp,
      profile,
      history: low7dHistory,
      unavailableMetrics: ['hrv_rmssd_ms', 'recovery_score'],
      daily: {
        workoutType: 'easy_run',
        intensity: 'low',
        targetDistanceKm: 5.0,
        targetDurationMin: 30,
        targetPaceRange: '5:55–6:25 min/km',
        summary: 'Lockerer Uebergangslauf.',
        reasoning: ['Gute Basis.'],
        dataLimitationsNote: 'HRV und Recovery Score nicht verfuegbar.',
      },
      weeklyPlan: {
        summary: `Woche 1 startet mit ${bp.weeks[0].targetWeeklyKm.toFixed(1).replace('.', ',')} km.`,
        plannedWeeklyKm: bp.weeks[0].targetWeeklyKm,
        plannedRunDays: bp.weeks[0].targetRunDays,
        days: w1Sessions.map((d) => ({
          date: d.sessionDate,
          workoutType: d.workoutType,
          intensity: d.intensity,
          targetDistanceKm: d.targetDistanceKm,
          targetDurationMin: d.targetDurationMin,
          targetPaceRange: d.targetPaceRange,
          notes: d.notes ?? '',
        })),
        dataLimitationsNote: 'HRV und Recovery Score nicht verfuegbar.',
      },
    });
    assert.equal(val.isValid, true, `avg=${avg4w}: Validierung muss bestehen (${val.errors.join(' | ')})`);
    assert.equal(val.checks.noAbruptVolumeJumps, true);
  }

  // 2. Ausreichende 7T-Daten (26,2 km bei avg 21,9) -> Option-2-Cap fuer Validator & Rebalancer synchron
  const full7dCap = coachRules.evaluateWeek1HistoryEntryCap(
    { avgWeeklyRunKm4Weeks: 21.9, runKmLast7Days: 26.2, runsLast28Days: 14 },
    true
  );
  assert.equal(full7dCap.hasVerifiedRecent7dSupport, true);
  assert.equal(full7dCap.effectiveValidatorMaxKm, 26.2);
  assert.equal(full7dCap.effectiveRebalancerCapKm, 26.2);

  // 3. Fehlende / unvollstaendige 7T-Daten -> keine Ausnahme
  for (const bad7d of [0, Number.NaN]) {
    const badCap = coachRules.evaluateWeek1HistoryEntryCap(
      { avgWeeklyRunKm4Weeks: 21.9, runKmLast7Days: bad7d, runsLast28Days: 14 },
      true
    );
    assert.equal(badCap.hasVerifiedRecent7dSupport, false);
    assert.equal(badCap.effectiveValidatorMaxKm, badCap.standardValidatorMaxKm);
    assert.equal(badCap.effectiveRebalancerCapKm, badCap.standardRebalancerCapKm);
  }
});

test('Phase 4.3.23 – 19-Wochen-Periodisierung W11/W14 Regeneration, W13/W15 bedingte Marathonpace bei limited, Sperren, 0 Zusatz-km & Evaluate-Pruefung', async () => {
  const profile = {
    goalType: 'marathon',
    goalTargetDate: '2027-04-18',
    goalTargetTimeSec: 13800,
    runsPerWeek: 4,
    experienceLevel: 'intermediate',
  };
  const history = {
    avgWeeklyRunKm4Weeks: 19.3,
    runKmLast7Days: 7.1,
    longestRunKmLast8Weeks: 13.1,
    runsLast28Days: 10,
    avgRunPaceSecPerKm: 330,
  };
  const fitnessSignals = {
    vo2Max: 52,
    restingHrBpm: 48,
    latestRestingHrBpm: 48,
    avgRestingHrBpm7d: 48,
    avgSleepMinutes7d: 460,
    avgStress7d: 26,
    strengthSessionsLast28Days: 4,
    profileNotes: null,
  };

  const bp = coachRules.buildPeriodizationBlueprint({
    todayVienna: '2026-12-06',
    planScope: 'marathon_block',
    requestedWeeks: 20,
    skipInitialPartialWeek: true,
    eventName: 'Vienna City Marathon 2027',
    profile,
    history,
    fitnessSignals,
  });

  assert.equal(bp.totalWeeks, 19);
  assert.equal(bp.trainingMode.mode, 'performance');

  // 1. W11 und W14 sind echte Regenerationswochen (nicht nur Label, sondern echte -15%-Entlastung & 0 Tempo!)
  const w10 = bp.weeks[9];
  const w11 = bp.weeks[10];
  const w12 = bp.weeks[11];
  const w13 = bp.weeks[12];
  const w14 = bp.weeks[13];
  const w15 = bp.weeks[14];
  const w16 = bp.weeks[15];

  assert.equal(w10.diagnosticTest, '10k_test');
  assert.equal(w11.weekType, 'recovery');
  assert.ok(w11.targetWeeklyKm <= w10.targetWeeklyKm * 0.855, `W11 muss <=85,5% von W10 sein (${w11.targetWeeklyKm} vs ${w10.targetWeeklyKm})`);
  assert.ok(w11.targetLongRunKm <= w10.targetLongRunKm * 0.855, 'W11 Long Run muss entlastet sein');
  assert.equal(w12.weekType, 'build');
  assert.equal(w13.weekType, 'build');
  assert.equal(w13.includeMarathonPace, true);
  assert.equal(w14.weekType, 'recovery');
  assert.ok(w14.targetWeeklyKm <= w13.targetWeeklyKm * 0.855, `W14 muss <=85,5% von W13 sein (${w14.targetWeeklyKm} vs ${w13.targetWeeklyKm})`);
  assert.ok(w14.targetLongRunKm <= w13.targetLongRunKm * 0.855, 'W14 Long Run muss entlastet sein');
  assert.equal(w15.weekType, 'build');
  assert.equal(w15.includeMarathonPace, true);
  assert.equal(w16.weekType, 'peak');

  const limitedGoodRecovery = {
    score: 83,
    status: 'good',
    confidence: 'limited',
    coveragePct: 45,
    recommendedMaxIntensity: 'moderate',
    safetyOverride: { active: false, reason: null },
    trend7d: { direction: 'stable' },
    factors: { hrv: { baselineStatus: 'missing' } },
    checkIn: { hasTodayCheckIn: false },
  };

  // Tatsaechliche Sessions in W11 & W14: 0 Tempo/Intervalle, exakte Summe
  for (const recW of [w11, w14]) {
    const recSess = coachRules.buildDeterministicPreviewWeekSessions({
      week: recW,
      profile: { ...profile, notes: null },
      avgRunPaceSecPerKm: 330,
      targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
      raceDate: '2027-04-18',
      eventName: 'Vienna City Marathon 2027',
      recovery: limitedGoodRecovery,
      trainingMode: bp.trainingMode.mode,
    });
    assert.equal(
      recSess.some((s) => s.workoutType === 'tempo' || s.workoutType === 'intervals'),
      false,
      `Regenerationswoche W${recW.weekNumber} darf keine Tempo-/Intervalleinheit enthalten`
    );
    const recSum = Math.round(recSess.reduce((acc, s) => acc + s.targetDistanceKm, 0) * 10) / 10;
    assert.equal(recSum, recW.targetWeeklyKm);
  }

  // 2. W13 und W15: integrierte, bedingte Marathonpace-Einheiten bei limited + moderate + performance
  //    UND 0 Zusatzkilometer gegenueber Sperre (z. B. conservative)
  for (const mpW of [w13, w15]) {
    const mpSess = coachRules.buildDeterministicPreviewWeekSessions({
      week: mpW,
      profile: { ...profile, notes: null },
      avgRunPaceSecPerKm: 330,
      targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
      raceDate: '2027-04-18',
      eventName: 'Vienna City Marathon 2027',
      recovery: limitedGoodRecovery,
      trainingMode: 'performance',
    });
    const mpTempo = mpSess.find((s) => s.workoutType === 'tempo');
    assert.ok(mpTempo, `W${mpW.weekNumber} braucht Mittwoch-Tempo-Slot`);
    assert.match(mpTempo.title, /Marathonpace-Einheit/i);
    assert.equal(mpTempo.workoutTypeLabel, 'Marathonpace-Lauf');
    assert.match(mpTempo.targetPaceRange, /Marathonpace-Abschnitt/i);
    assert.match(mpTempo.notes, /bedingt/i);
    assert.match(mpTempo.notes, /aktuellen Recovery-Bewertung/i);
    const mpSum = Math.round(mpSess.reduce((acc, s) => acc + s.targetDistanceKm, 0) * 10) / 10;
    assert.equal(mpSum, mpW.targetWeeklyKm, `W${mpW.weekNumber}: 0 Zusatzkilometer durch Marathonpace`);

    // 3. Strikte Sperre bei Safety-Override, conservative, insufficient & low-Intensitaet
    const blockedVariants = [
      { label: 'conservative', recovery: limitedGoodRecovery, trainingMode: 'conservative' },
      {
        label: 'safetyOverride',
        recovery: { ...limitedGoodRecovery, safetyOverride: { active: true, reason: 'Schmerzen' } },
        trainingMode: 'performance',
      },
      {
        label: 'insufficient',
        recovery: { ...limitedGoodRecovery, score: null, confidence: 'insufficient', recommendedMaxIntensity: 'moderate' },
        trainingMode: 'performance',
      },
      {
        label: 'lowIntensity',
        recovery: { ...limitedGoodRecovery, recommendedMaxIntensity: 'low' },
        trainingMode: 'performance',
      },
    ];
    for (const v of blockedVariants) {
      const blockedSess = coachRules.buildDeterministicPreviewWeekSessions({
        week: mpW,
        profile: { ...profile, notes: null },
        avgRunPaceSecPerKm: 330,
        targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
        raceDate: '2027-04-18',
        eventName: 'Vienna City Marathon 2027',
        recovery: v.recovery,
        trainingMode: v.trainingMode,
      });
      const blockedTempo = blockedSess.find((s) => s.workoutType === 'tempo');
      assert.ok(blockedTempo);
      assert.doesNotMatch(
        blockedTempo.title,
        /Marathonpace/i,
        `W${mpW.weekNumber} darf bei ${v.label} keine Marathonpace freigeben`
      );
      assert.equal(
        blockedTempo.targetDistanceKm,
        mpTempo.targetDistanceKm,
        `W${mpW.weekNumber}: Identische Distanz mit/ohne MP (${v.label})`
      );
    }
  }

  // 4. Peak-Woche W16 bleibt flexibler Orientierungswert & adaptiv reduzierbar
  const peakSess = coachRules.buildDeterministicPreviewWeekSessions({
    week: w16,
    profile: { ...profile, notes: null },
    avgRunPaceSecPerKm: 330,
    targetRacePaceSecPerKm: bp.targetRacePaceSecPerKm,
    raceDate: '2027-04-18',
    eventName: 'Vienna City Marathon 2027',
    recovery: limitedGoodRecovery,
    trainingMode: 'performance',
    hasProvenLoadTolerance: true,
  });
  const peakLr = peakSess.find((s) => s.workoutType === 'long_run');
  assert.ok(peakLr);
  assert.match(peakLr.title, /Orientierungswert/i);
  assert.match(peakLr.notes, /Orientierungswert/i);
  assert.match(peakLr.notes, /reduziert der Coach|verkuerzen|verkürzen/i);

  // Adaptive Reduktion bei Ermuedung im Wochenwechsel auf Peak W16
  const reducedPeakTargets = coachRules.computeAdaptedNewWeekTargets({
    plannedWeek: w16,
    previousWeeks: [
      {
        weekNumber: 15,
        plannedKm: w15.targetWeeklyKm,
        actualCompletedKm: w15.targetWeeklyKm,
        plannedRunDays: w15.targetRunDays,
        completedRunDays: w15.targetRunDays,
        missedRunDays: 0,
        uncertainRunDays: 0,
        longestCompletedRunKm: w15.targetLongRunKm,
      },
    ],
    fatigueAnalysis: {
      hasFreshData: true,
      latestHealthDate: '2027-03-21',
      overallSeverity: 'moderate',
      signals: [{ metric: 'sleep', severity: 'moderate', currentValue: 350, baselineValue: 450, baselineDays: 7, summaryDe: 'Wenig Schlaf' }],
      unavailableMetrics: [],
      shouldSuggestRecoveryAdaptation: true,
      summaryDe: 'Moderate Ermuedung',
    },
    trainingMode: 'conservative',
  });
  assert.ok(
    reducedPeakTargets.targetLongRunKm < w16.targetLongRunKm,
    `Peak-Long-Run muss bei Ermuedung reduziert werden (${reducedPeakTargets.targetLongRunKm} < ${w16.targetLongRunKm})`
  );

  // 5. Dynamische erneute Pruefung durch running-coach-evaluate (bei Schmerzen/Ermuedung am Trainingstag)
  const triggerDecision = coachRules.decideAdaptationTrigger(
    {
      missedKeySessions: 0,
      missedEasySessions: 0,
      uncertainPastSessions: 0,
      lateSyncCorrections: 0,
      unplannedRunKm: 0,
      plannedCompletedKm: 0,
      actualCompletedKm: 0,
      significantHigherLoad: false,
      significantLowerLoad: false,
      hasAnyComplianceDeviation: false,
      notes: [],
    },
    {
      hasFreshData: true,
      latestHealthDate: '2027-03-03',
      overallSeverity: 'strong',
      signals: [],
      unavailableMetrics: [],
      shouldSuggestRecoveryAdaptation: true,
      summaryDe: 'Sicherheits-Override aktiv',
    },
    true,
    { ...limitedGoodRecovery, safetyOverride: { active: true, reason: 'Schmerzen' }, recommendedMaxIntensity: 'rest' },
    { workoutType: 'tempo', intensity: 'moderate' },
    { mode: 'conservative', reasons: ['Schmerzen'], advisories: [], safetyOverrideActive: true, multiDayFatigueDetected: false, singleDayOutlierOnly: false, reentryCriteriaDe: '' }
  );
  assert.equal(triggerDecision.shouldProposeAdaptation, true);
  assert.equal(triggerDecision.triggerType, 'recovery_signal');
});

let passed = 0;
let failed = 0;

for (const t of tests) {
  try {
    await t.fn();
    console.log(`PASS  ${t.name}`);
    passed += 1;
  } catch (err) {
    console.error(`FAIL  ${t.name}`);
    console.error(err);
    failed += 1;
  }
}

console.log(
  `\nErgebnis: ${passed}/${tests.length} Coach-Recovery-Integrationstests bestanden (${failed} fehlgeschlagen).`
);
if (failed > 0) {
  process.exit(1);
}
