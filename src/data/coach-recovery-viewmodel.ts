/**
 * My Performance – Phase 4.2.3: ViewModel fuer die kompakte Recovery-Uebersicht im KI-Coach-Tab
 *
 * Reine, seiteneffektfreie Aufbereitung direkt aus dem gemeinsamen RecoveryDashboardViewModel
 * (aus useRecoveryData()). Keine zweite Recovery-Berechnung, keine erfundenen Werte.
 *
 * Strikte Transparenzregel:
 * Trennt eindeutig zwischen lokal angezeigten App-Daten und tatsaechlich vom Backend-KI-Coach
 * im `data_context_summary.recoverySummary` bestaetigten Daten.
 */

import { FitnessColors } from '@/constants/fitness-theme';
import type { RecoveryDashboardViewModel } from '@/data/recovery-viewmodel';
import type { RecoveryConfidenceLevel } from '@/services/recovery-engine';
import type {
  CoachDataContextSummary,
  EvaluatedRecoverySummary,
} from '@/services/running-coach';

export type CoachRecoveryCardState = 'demo' | 'loading' | 'error' | 'ready';

export type CoachBackendSyncStatus = 'synced' | 'outdated' | 'local_only';

export interface CoachRecoverySafetyNotice {
  severity: 'rest' | 'low' | 'limited';
  title: string;
  message: string;
  recommendedIntensityLabel: string;
}

export interface CoachRecoveryFactorTile {
  label: string;
  valueDisplay: string;
  subDisplay: string;
  tag?: string;
  isAvailable: boolean;
}

export interface CoachRecoveryOverviewData {
  state: CoachRecoveryCardState;
  errorMessage: string | null;

  // 1. Recovery Score & Aussagekraft
  score: number | null;
  scoreDisplay: string;
  statusLabel: string;
  zoneLabel: string;
  ringColor: string;
  ringSoftColor: string;
  confidence: RecoveryConfidenceLevel | null;
  confidenceLabel: string;
  confidenceColor: string;
  confidenceBg: string;
  coverageText: string;
  isProvisional: boolean;
  badgeText: string;
  badgeColor: string;
  badgeBackground: string;
  lastUpdatedLabel: string;

  // 2. Sicherheitshinweis (Schmerz / Krankheit / Muskelkater / Befinden / limited)
  safetyNotice: CoachRecoverySafetyNotice | null;

  // 3. Kompakte Faktoren (HRV manuell, Schlaf, Ruhepuls, Training Load)
  hrv: CoachRecoveryFactorTile;
  sleep: CoachRecoveryFactorTile;
  restingHr: CoachRecoveryFactorTile;
  trainingLoad: CoachRecoveryFactorTile;

  // 4. Transparenz: Lokale App-Ansicht vs. bestaetigter Backend-KI-Coach-Kontext
  backendSyncStatus: CoachBackendSyncStatus;
  backendBadgeText: string;
  backendNote: string;
}

export interface BuildCoachRecoveryOverviewInput {
  viewModel: RecoveryDashboardViewModel | null;
  isLoading?: boolean;
  errorMessage?: string | null;
  isDemoMode?: boolean;
  latestDataContextSummary?: CoachDataContextSummary | null;
  /** Phase 4.3.18: Zuletzt serverseitig durch `running-coach-evaluate` bestaetigter Recovery-Stand. */
  lastEvaluatedRecoverySummary?: EvaluatedRecoverySummary | null;
}

function getConfidenceColors(confidence: RecoveryConfidenceLevel): {
  color: string;
  bg: string;
} {
  switch (confidence) {
    case 'high':
      return { color: FitnessColors.recoveryGreen, bg: FitnessColors.recoveryGreenSoft };
    case 'medium':
      return { color: FitnessColors.trainingBlue, bg: FitnessColors.trainingBlueSoft };
    case 'limited':
      return { color: FitnessColors.recoveryYellow, bg: FitnessColors.recoveryYellowSoft };
    default:
      return { color: FitnessColors.textMuted, bg: FitnessColors.surfaceElevated };
  }
}

function evaluateBackendSyncTransparency(
  viewModel: RecoveryDashboardViewModel,
  latestSummary?: CoachDataContextSummary | null,
  lastEvaluated?: EvaluatedRecoverySummary | null
): {
  status: CoachBackendSyncStatus;
  badgeText: string;
  note: string;
} {
  // 1. Bevorzugt frische serverseitige Bestaetigung aus `running-coach-evaluate` (Phase 4.3.18)
  if (lastEvaluated && typeof lastEvaluated.referenceDate === 'string') {
    const sameDate = lastEvaluated.referenceDate === viewModel.referenceDate;
    const sameScore = lastEvaluated.score === viewModel.hero.score;
    const sameConfidence = lastEvaluated.confidence === viewModel.hero.confidence;
    const sameCoverage = lastEvaluated.coveragePct === viewModel.hero.coveragePct;
    const sameStatus = lastEvaluated.status === viewModel.hero.status;
    const sameOverride =
      lastEvaluated.safetyOverrideActive === viewModel.hero.safetyOverride.active;
    const sameOverrideMax =
      lastEvaluated.safetyOverrideMaxIntensity ===
      viewModel.hero.safetyOverride.maxRecommendedIntensity;
    const sameCheckIn =
      lastEvaluated.hasTodayCheckIn === Boolean(viewModel.checkIn.todayEntry);
    const sameHrv = lastEvaluated.hrvLatestMs === viewModel.hrv.latestValueMs;

    if (
      sameDate &&
      sameScore &&
      sameConfidence &&
      sameCoverage &&
      sameStatus &&
      sameOverride &&
      sameOverrideMax &&
      sameCheckIn &&
      sameHrv
    ) {
      return {
        status: 'synced',
        badgeText: 'IM COACH-KONTEXT',
        note: 'Dieser Recovery-Stand wurde beim letzten serverseitigen Plan-Abgleich bestätigt und berücksichtigt.',
      };
    }

    return {
      status: 'outdated',
      badgeText: 'LOKAL AKTUALISIERT',
      note: 'Lokale Recovery-Daten (z. B. Check-in, HRV oder Messwerte) wurden nach dem letzten Plan-Abgleich geändert. Ein erneuter Abgleich übernimmt diesen Stand im Backend.',
    };
  }

  // 2. Fallback: Zuletzt gespeicherte KI-Empfehlung (`running_coach_recommendations.data_context_summary`)
  const backendRecovery = latestSummary?.recoverySummary;

  if (!backendRecovery) {
    return {
      status: 'local_only',
      badgeText: 'LOKALE ANSICHT',
      note: 'Lokale App-Übersicht. Es liegt noch keine serverseitige Bestätigung aus einem Plan-Abgleich oder einer gespeicherten KI-Empfehlung vor.',
    };
  }

  const sameDate = latestSummary?.generatedForDate === viewModel.referenceDate;
  const sameScore = backendRecovery.score === viewModel.hero.score;
  const sameOverride =
    backendRecovery.safetyOverrideActive === viewModel.hero.safetyOverride.active;
  const sameConfidence = backendRecovery.confidence === viewModel.hero.confidence;
  const sameCoverage =
    typeof backendRecovery.coveragePct === 'number'
      ? backendRecovery.coveragePct === viewModel.hero.coveragePct
      : false;
  const sameStatus =
    typeof backendRecovery.status === 'string'
      ? backendRecovery.status === viewModel.hero.status
      : false;
  const sameCheckIn =
    backendRecovery.hasTodayCheckIn === Boolean(viewModel.checkIn.todayEntry);

  if (
    sameDate &&
    sameScore &&
    sameOverride &&
    sameConfidence &&
    sameCoverage &&
    sameStatus &&
    sameCheckIn
  ) {
    return {
      status: 'synced',
      badgeText: 'IM COACH-KONTEXT',
      note: 'Dieser Recovery-Stand wurde im letzten Backend-Lauf erfolgreich an den KI-Laufcoach übergeben.',
    };
  }

  return {
    status: 'outdated',
    badgeText: 'LOKAL AKTUALISIERT',
    note: 'Lokale App-Werte sind neuer als der letzte serverseitig bestätigte Stand. Erst ein neuer Coach-Abgleich übernimmt diesen Stand im Backend.',
  };
}

export function buildCoachRecoveryOverviewData(
  input: BuildCoachRecoveryOverviewInput
): CoachRecoveryOverviewData {
  const isDemoMode = Boolean(input.isDemoMode);
  const isLoading = Boolean(input.isLoading);
  const errorMessage = input.errorMessage ?? null;
  const vm = input.viewModel;

  const emptyTile = (label: string, tag?: string): CoachRecoveryFactorTile => ({
    label,
    valueDisplay: 'Nicht verfügbar',
    subDisplay: 'Keine Daten',
    tag,
    isAvailable: false,
  });

  if (isDemoMode) {
    return {
      state: 'demo',
      errorMessage: null,
      score: null,
      scoreDisplay: '—',
      statusLabel: 'Anmeldung erforderlich',
      zoneLabel: 'DEMO-MODUS',
      ringColor: FitnessColors.textMuted,
      ringSoftColor: FitnessColors.surfaceElevated,
      confidence: null,
      confidenceLabel: 'Nicht verfügbar',
      confidenceColor: FitnessColors.textMuted,
      confidenceBg: FitnessColors.surfaceElevated,
      coverageText: 'Keine Demo-Recovery-Scores',
      isProvisional: false,
      badgeText: 'ANMELDUNG NÖTIG',
      badgeColor: FitnessColors.textSecondary,
      badgeBackground: FitnessColors.surfaceElevated,
      lastUpdatedLabel: 'Demo-Modus',
      safetyNotice: null,
      hrv: emptyTile('HRV (RMSSD)', 'MANUELL'),
      sleep: emptyTile('SCHLAF'),
      restingHr: emptyTile('RUHEPULS'),
      trainingLoad: emptyTile('TRAINING LOAD'),
      backendSyncStatus: 'local_only',
      backendBadgeText: 'LOKALE ANSICHT',
      backendNote: 'Im Demo-Modus werden keine fiktiven Recovery-Daten an den KI-Coach übergeben.',
    };
  }

  if (isLoading && !vm) {
    return {
      state: 'loading',
      errorMessage: null,
      score: null,
      scoreDisplay: '…',
      statusLabel: 'Recovery wird geladen…',
      zoneLabel: 'LÄDT',
      ringColor: FitnessColors.textMuted,
      ringSoftColor: FitnessColors.surfaceElevated,
      confidence: null,
      confidenceLabel: 'Lädt…',
      confidenceColor: FitnessColors.textMuted,
      confidenceBg: FitnessColors.surfaceElevated,
      coverageText: 'Gemeinsamer Recovery-Datenstand wird geladen',
      isProvisional: false,
      badgeText: 'LÄDT…',
      badgeColor: FitnessColors.textSecondary,
      badgeBackground: FitnessColors.surfaceElevated,
      lastUpdatedLabel: 'Lädt…',
      safetyNotice: null,
      hrv: emptyTile('HRV (RMSSD)', 'MANUELL'),
      sleep: emptyTile('SCHLAF'),
      restingHr: emptyTile('RUHEPULS'),
      trainingLoad: emptyTile('TRAINING LOAD'),
      backendSyncStatus: 'local_only',
      backendBadgeText: 'LOKALE ANSICHT',
      backendNote: 'Lokale Recovery-Daten werden geladen.',
    };
  }

  if (errorMessage && (!vm || vm.hero.score === null)) {
    return {
      state: 'error',
      errorMessage,
      score: null,
      scoreDisplay: '!',
      statusLabel: 'Recovery nicht ladbar',
      zoneLabel: 'FEHLER',
      ringColor: FitnessColors.recoveryRed,
      ringSoftColor: FitnessColors.recoveryRedSoft,
      confidence: null,
      confidenceLabel: 'Nicht verfügbar',
      confidenceColor: FitnessColors.recoveryRed,
      confidenceBg: FitnessColors.recoveryRedSoft,
      coverageText: 'Datenabruf fehlgeschlagen',
      isProvisional: false,
      badgeText: 'LADEFEHLER',
      badgeColor: FitnessColors.recoveryRed,
      badgeBackground: FitnessColors.recoveryRedSoft,
      lastUpdatedLabel: 'Fehler',
      safetyNotice: null,
      hrv: emptyTile('HRV (RMSSD)', 'MANUELL'),
      sleep: emptyTile('SCHLAF'),
      restingHr: emptyTile('RUHEPULS'),
      trainingLoad: emptyTile('TRAINING LOAD'),
      backendSyncStatus: 'local_only',
      backendBadgeText: 'LOKALE ANSICHT',
      backendNote: 'Aufgrund eines Ladefehlers stehen aktuell keine lokalen Recovery-Daten bereit.',
    };
  }

  if (!vm) {
    return {
      state: 'ready',
      errorMessage: null,
      score: null,
      scoreDisplay: '—',
      statusLabel: 'Datenbasis unzureichend',
      zoneLabel: 'UNZUREICHENDE DATEN',
      ringColor: FitnessColors.textMuted,
      ringSoftColor: FitnessColors.surfaceElevated,
      confidence: 'insufficient',
      confidenceLabel: 'Unzureichend',
      confidenceColor: FitnessColors.textMuted,
      confidenceBg: FitnessColors.surfaceElevated,
      coverageText: '0 % (0/4 Kernfaktoren)',
      isProvisional: false,
      badgeText: 'UNZUREICHEND',
      badgeColor: FitnessColors.textSecondary,
      badgeBackground: FitnessColors.surfaceElevated,
      lastUpdatedLabel: 'Keine Daten',
      safetyNotice: null,
      hrv: emptyTile('HRV (RMSSD)', 'MANUELL'),
      sleep: emptyTile('SCHLAF'),
      restingHr: emptyTile('RUHEPULS'),
      trainingLoad: emptyTile('TRAINING LOAD'),
      backendSyncStatus: 'local_only',
      backendBadgeText: 'LOKALE ANSICHT',
      backendNote: 'Noch keine ausreichenden Recovery-Daten vorhanden.',
    };
  }

  const { hero, hrv, sleep, restingHr, trainingLoad } = vm;
  const hasScore = hero.score !== null;
  const confColors = getConfidenceColors(hero.confidence);

  // Sicherheitshinweis (Schmerz/Krankheit -> REST, Muskelkater/Befinden -> LOW, limited -> MODERATE)
  let safetyNotice: CoachRecoverySafetyNotice | null = null;
  if (hero.safetyOverride.active) {
    const isRest = hero.safetyOverride.maxRecommendedIntensity === 'rest';
    safetyNotice = {
      severity: isRest ? 'rest' : 'low',
      title:
        hero.safetyOverride.warningTitle ??
        (isRest ? 'Ruhetag empfohlen (REST)' : 'Belastung reduziert (LOW)'),
      message:
        hero.safetyOverride.warningMessage ??
        (isRest
          ? 'Subjektive Beschwerden haben Vorrang vor Wearable-Werten (keine medizinische Diagnose).'
          : 'Deutlicher Muskelkater oder gedrücktes Befinden – maximal niedrige Intensität empfohlen.'),
      recommendedIntensityLabel: hero.recommendedIntensityLabel,
    };
  } else if (hero.confidence === 'limited' && hasScore) {
    safetyNotice = {
      severity: 'limited',
      title: 'Eingeschränkte Aussagekraft (vorläufig)',
      message: `Bei ${hero.coveragePct} % Datenabdeckung wird die Trainingsintensität vorsorglich auf maximal Moderat begrenzt.`,
      recommendedIntensityLabel: hero.recommendedIntensityLabel,
    };
  }

  // Kompakte Faktoren (niemals erfundene Werte; fehlende klar als "Nicht verfügbar")
  const hrvTile: CoachRecoveryFactorTile = {
    label: 'HRV (RMSSD)',
    tag: 'MANUELL',
    isAvailable: hrv.hasData && hrv.latestValueMs !== null,
    valueDisplay: hrv.hasData && hrv.latestValueMs !== null ? hrv.latestValueDisplay : 'Nicht verfügbar',
    subDisplay:
      hrv.baselineStatus === 'ready' && hrv.baselineMs !== null
        ? `Baseline ${hrv.baselineDisplay}${hrv.deltaDisplay !== '—' ? ` · ${hrv.deltaDisplay}` : ''}`
        : `Baseline im Aufbau (${hrv.daysCollected}/${hrv.daysRequired} Tage)`,
  };

  const sleepTile: CoachRecoveryFactorTile = {
    label: 'SCHLAF',
    isAvailable: sleep.hasData && sleep.durationMinutes !== null,
    valueDisplay:
      sleep.hasData && sleep.durationMinutes !== null ? sleep.durationDisplay : 'Nicht verfügbar',
    subDisplay:
      sleep.sleepScore !== null ? `Schlafscore ${sleep.sleepScoreDisplay}` : 'Kein Schlafscore',
  };

  const restingHrTile: CoachRecoveryFactorTile = {
    label: 'RUHEPULS',
    isAvailable: restingHr.hasData && restingHr.currentBpm !== null,
    valueDisplay:
      restingHr.hasData && restingHr.currentBpm !== null
        ? restingHr.currentDisplay
        : 'Nicht verfügbar',
    subDisplay:
      restingHr.baselineStatus === 'ready' && restingHr.baselineBpm !== null
        ? `Baseline ${restingHr.baselineDisplay}`
        : restingHr.baselineDisplay,
  };

  const loadTile: CoachRecoveryFactorTile = {
    label: 'TRAINING LOAD',
    isAvailable: trainingLoad.currentAmazfitLoad !== null,
    valueDisplay:
      trainingLoad.currentAmazfitLoad !== null
        ? trainingLoad.currentAmazfitDisplay
        : 'Nicht verfügbar',
    subDisplay:
      trainingLoad.sourceUsed === 'amazfit'
        ? 'Amazfit Load'
        : trainingLoad.sourceUsed === 'strava_fallback'
          ? 'Strava-Fallback aktiv'
          : 'Nicht verfügbar',
  };

  const badgeText = hero.safetyOverride.active
    ? hero.safetyOverride.maxRecommendedIntensity === 'rest'
      ? 'SCHUTZ: REST'
      : 'SCHUTZ: LOW'
    : !hasScore
      ? 'UNZUREICHEND'
      : hero.isProvisional
        ? `VORLÄUFIG · ${hero.confidenceLabel.toUpperCase()}`
        : `${hero.zoneLabel} · ${hero.confidenceLabel.toUpperCase()}`;

  const badgeColor = hero.safetyOverride.active
    ? hero.safetyOverride.maxRecommendedIntensity === 'rest'
      ? FitnessColors.recoveryRed
      : FitnessColors.recoveryYellow
    : hasScore
      ? hero.ringColor
      : FitnessColors.textSecondary;

  const badgeBackground = hero.safetyOverride.active
    ? hero.safetyOverride.maxRecommendedIntensity === 'rest'
      ? FitnessColors.recoveryRedSoft
      : FitnessColors.recoveryYellowSoft
    : hasScore
      ? hero.ringSoftColor
      : FitnessColors.surfaceElevated;

  const backendTransparency = evaluateBackendSyncTransparency(
    vm,
    input.latestDataContextSummary,
    input.lastEvaluatedRecoverySummary
  );

  return {
    state: 'ready',
    errorMessage: null,
    score: hero.score,
    scoreDisplay: hasScore ? `${Math.round(hero.score as number)} %` : '—',
    statusLabel: hasScore ? hero.statusLabel : 'Datenbasis unzureichend',
    zoneLabel: hero.zoneLabel,
    ringColor: hero.ringColor,
    ringSoftColor: hero.ringSoftColor,
    confidence: hero.confidence,
    confidenceLabel: hero.confidenceLabel,
    confidenceColor: confColors.color,
    confidenceBg: confColors.bg,
    coverageText: `Abdeckung ${hero.coveragePct} % (${hero.availableCoreFactors}/4 Kernfaktoren)`,
    isProvisional: hero.isProvisional,
    badgeText,
    badgeColor,
    badgeBackground,
    lastUpdatedLabel: hero.lastUpdatedLabel,
    safetyNotice,
    hrv: hrvTile,
    sleep: sleepTile,
    restingHr: restingHrTile,
    trainingLoad: loadTile,
    backendSyncStatus: backendTransparency.status,
    backendBadgeText: backendTransparency.badgeText,
    backendNote: backendTransparency.note,
  };
}
