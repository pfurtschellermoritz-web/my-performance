import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  SvgProgressRing,
  SvgSparkline,
} from '@/components/charts/svg-charts';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  buildFitnessAgeDashboardViewModel,
  type FitnessConfidenceLevel,
  type FitnessHistoryWindowDays,
  type FitnessPillarDataStatus,
  type Vo2FreshnessStatus,
} from '@/data/fitness-age-engine';
import {
  fetchRecentDailyHealthMetrics,
  type DailyHealthMetricRow,
} from '@/services/daily-health-metrics';
import {
  loadLocalFitnessProfile,
  REFERENCE_GROUP_LABELS,
  saveLocalFitnessProfile,
  type FitnessReferenceGroup,
  type LocalFitnessProfile,
} from '@/services/fitness-profile';
import {
  fetchStravaActivities,
  type StravaActivityRow,
} from '@/services/strava';
import {
  fetchStrengthWorkouts,
  type StrengthWorkoutRow,
} from '@/services/strength';
import { createThemedStyles } from '@/context/theme-context';

const HISTORY_WINDOWS: readonly FitnessHistoryWindowDays[] = [30, 90, 365] as const;
const REFERENCE_GROUPS: readonly FitnessReferenceGroup[] = [
  'male',
  'female',
  'neutral',
] as const;

interface HealthFitnessAgeViewProps {
  userId: string;
  referenceDate: string;
  healthRows: readonly DailyHealthMetricRow[];
  stravaActivities: readonly StravaActivityRow[];
}

function getConfidenceColors(level: FitnessConfidenceLevel) {
  if (level === 'solid') {
    return {
      bg: FitnessColors.recoveryGreenSoft,
      border: FitnessColors.recoveryGreenBorder,
      text: FitnessColors.recoveryGreen,
    };
  }
  if (level === 'provisional') {
    return {
      bg: FitnessColors.recoveryYellowSoft,
      border: 'rgba(245, 183, 49, 0.35)',
      text: FitnessColors.recoveryYellow,
    };
  }
  return {
    bg: FitnessColors.surfaceElevated,
    border: FitnessColors.border,
    text: FitnessColors.textSecondary,
  };
}

function getFreshnessColors(status: Vo2FreshnessStatus) {
  if (status === 'aktuell') {
    return {
      bg: FitnessColors.recoveryGreenSoft,
      border: FitnessColors.recoveryGreenBorder,
      text: FitnessColors.recoveryGreen,
    };
  }
  if (status === 'verzoegert') {
    return {
      bg: FitnessColors.recoveryYellowSoft,
      border: 'rgba(245, 183, 49, 0.35)',
      text: FitnessColors.recoveryYellow,
    };
  }
  if (status === 'veraltet') {
    return {
      bg: 'rgba(239, 68, 68, 0.14)',
      border: 'rgba(239, 68, 68, 0.38)',
      text: FitnessColors.recoveryRed,
    };
  }
  return {
    bg: FitnessColors.surfaceElevated,
    border: FitnessColors.border,
    text: FitnessColors.textSecondary,
  };
}

function getPillarStatusMeta(status: FitnessPillarDataStatus) {
  if (status === 'valid') {
    return {
      label: 'Aktiv',
      bg: FitnessColors.recoveryGreenSoft,
      border: FitnessColors.recoveryGreenBorder,
      text: FitnessColors.recoveryGreen,
    };
  }
  if (status === 'true_zero') {
    return {
      label: '0 Aktivität (true_zero)',
      bg: FitnessColors.recoveryYellowSoft,
      border: 'rgba(245, 183, 49, 0.35)',
      text: FitnessColors.recoveryYellow,
    };
  }
  return {
    label: 'Unzureichende Daten',
    bg: FitnessColors.surface,
    border: FitnessColors.border,
    text: FitnessColors.textMuted,
  };
}

export function HealthFitnessAgeView({
  userId,
  referenceDate,
  healthRows,
  stravaActivities,
}: HealthFitnessAgeViewProps) {
  const styles = useStyles();
  const [profile, setProfile] = useState<LocalFitnessProfile | null>(null);
  const [isLoadingProfile, setIsLoadingProfile] = useState(true);
  const [showProfileEditor, setShowProfileEditor] = useState(false);

  const [birthDateInput, setBirthDateInput] = useState('');
  const [refGroupInput, setRefGroupInput] = useState<FitnessReferenceGroup>('neutral');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSavedHint, setProfileSavedHint] = useState<string | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Hybrid-Krafttrainingsdaten fuer Saeule 3
  const [strengthWorkouts, setStrengthWorkouts] = useState<StrengthWorkoutRow[]>([]);

  // Verlauf (30T / 90T / 365T) inkl. On-Demand 365T Nachladen ohne recovery-data-context zu aendern
  const [historyWindow, setHistoryWindow] = useState<FitnessHistoryWindowDays>(90);
  const [chartMetric, setChartMetric] = useState<'score' | 'vo2'>('score');
  const [extended365, setExtended365] = useState<{
    healthRows: DailyHealthMetricRow[];
    stravaActivities: StravaActivityRow[];
  } | null>(null);
  const [isLoading365, setIsLoading365] = useState(false);
  const [error365, setError365] = useState<string | null>(null);
  const fetch365InFlightRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoadingProfile(true);
      try {
        const [loadedProfile, loadedStrength] = await Promise.all([
          loadLocalFitnessProfile(userId),
          fetchStrengthWorkouts({ limit: 500 }).catch(() => [] as StrengthWorkoutRow[]),
        ]);
        if (cancelled) return;
        setProfile(loadedProfile);
        setStrengthWorkouts(loadedStrength);
        if (loadedProfile) {
          setBirthDateInput(loadedProfile.birthDate ?? '');
          setRefGroupInput(loadedProfile.referenceGroup);
          setShowProfileEditor(!loadedProfile.birthDate);
        } else {
          setShowProfileEditor(true);
        }
      } finally {
        if (!cancelled) setIsLoadingProfile(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const load365History = useCallback(async () => {
    if (fetch365InFlightRef.current || extended365) return;
    fetch365InFlightRef.current = true;
    setIsLoading365(true);
    setError365(null);
    try {
      const [healthRes, stravaRes] = await Promise.all([
        fetchRecentDailyHealthMetrics(365),
        fetchStravaActivities({ limit: 500 }),
      ]);
      setExtended365({
        healthRows: healthRes.rows,
        stravaActivities: stravaRes,
      });
    } catch (err) {
      setError365(
        err instanceof Error
          ? err.message
          : '365-Tage-Historie konnte nicht vollständig geladen werden.'
      );
    } finally {
      fetch365InFlightRef.current = false;
      setIsLoading365(false);
    }
  }, [extended365]);

  useEffect(() => {
    if (historyWindow === 365 && !extended365) {
      const timer = setTimeout(() => {
        void load365History();
      }, 0);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [historyWindow, extended365, load365History]);

  const effectiveHealthRows =
    historyWindow === 365 && extended365 && extended365.healthRows.length >= healthRows.length
      ? extended365.healthRows
      : healthRows;
  const effectiveStravaActivities =
    historyWindow === 365 &&
    extended365 &&
    extended365.stravaActivities.length >= stravaActivities.length
      ? extended365.stravaActivities
      : stravaActivities;

  const vm = useMemo(
    () =>
      buildFitnessAgeDashboardViewModel({
        referenceDate,
        profile,
        healthRows: effectiveHealthRows,
        stravaActivities: effectiveStravaActivities,
        strengthWorkouts,
        scoreWindowDays: 28,
        historyWindowDays: historyWindow,
      }),
    [
      referenceDate,
      profile,
      effectiveHealthRows,
      effectiveStravaActivities,
      strengthWorkouts,
      historyWindow,
    ]
  );

  const handleSaveProfile = async () => {
    if (isSavingProfile) return;
    setProfileError(null);
    setProfileSavedHint(null);
    setIsSavingProfile(true);
    try {
      const saved = await saveLocalFitnessProfile(
        userId,
        {
          birthDate: birthDateInput.trim() || null,
          referenceGroup: refGroupInput,
        },
        referenceDate
      );
      setProfile(saved);
      setShowProfileEditor(false);
      setProfileSavedHint('Profil lokal auf diesem Gerät gespeichert.');
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'Profil konnte nicht gespeichert werden.'
      );
    } finally {
      setIsSavingProfile(false);
    }
  };

  const ageConfColors = getConfidenceColors(vm.fitnessAge.confidence);
  const scoreConfColors = getConfidenceColors(vm.fitnessScore.confidence);
  const freshnessColors = getFreshnessColors(vm.fitnessAge.vo2Freshness);
  const hasScoreHistory = vm.history.scoreSparkline.some((p) => p.value !== null);
  const hasVo2History = vm.history.vo2Sparkline.some((p) => p.value !== null);
  const hasNonComparableHistory = vm.history.points.some(
    (p) => p.fitnessScore !== null && !p.isComparable
  );

  // Hauptkarte: FRIEND-2022-Perzentilbereich (RER >= 1.10) + reine HUNT3-VO2max-Altersaequivalenz
  const eq = vm.fitnessAge.vo2Equivalence;
  const friend = vm.fitnessAge.friend2022;
  const isDeterminable =
    vm.fitnessAge.status === 'in_reference_range' &&
    eq.status === 'determinable' &&
    eq.fitnessAgeYears !== null &&
    eq.ageDeltaYears !== null;
  const isOutOfRange =
    vm.fitnessAge.status === 'above_reference_range' ||
    vm.fitnessAge.status === 'below_reference_range';
  const hasFriendClassification =
    friend.status === 'classified' ||
    friend.status === 'above_p95' ||
    friend.status === 'below_p5';
  const isBuildingDataBasis =
    vm.fitnessAge.vo2Max === null ||
    vm.fitnessAge.chronologicalAge === null ||
    vm.dataReadiness.amazfitDays28 < 7;

  const formatYearsDe = (val: number) =>
    Number.isInteger(val) ? String(val) : val.toFixed(1).replace('.', ',');

  const heroRingColor =
    friend.category === 'überdurchschnittlich'
      ? FitnessColors.recoveryGreen
      : friend.category === 'durchschnittlich'
        ? FitnessColors.trainingBlue
        : friend.category === 'unterdurchschnittlich'
          ? FitnessColors.recoveryYellow
          : FitnessColors.textMuted;

  const heroRingProgress =
    vm.fitnessAge.vo2Max !== null && hasFriendClassification
      ? friend.category === 'überdurchschnittlich'
        ? 0.85
        : friend.category === 'durchschnittlich'
          ? 0.55
          : 0.25
      : null;

  const heroCategoryColor =
    friend.category === 'überdurchschnittlich'
      ? FitnessColors.recoveryGreen
      : friend.category === 'durchschnittlich'
        ? FitnessColors.trainingBlue
        : friend.category === 'unterdurchschnittlich'
          ? FitnessColors.recoveryYellow
          : FitnessColors.textSecondary;

  if (isLoadingProfile) {
    return (
      <View style={styles.loadingCard}>
        <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
        <Text style={styles.loadingText}>Lade Fitness-Age-Profil…</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* 0. Hauptkarte: Kardiorespiratorische Fitness (FRIEND 2022 RER >= 1.10 + ehrliche Altersaequivalenz-Erklaerung) */}
      <View style={styles.heroCard}>
        <View style={styles.cardHeader}>
          <View style={styles.titleRow}>
            <View style={[styles.accentBar, { backgroundColor: heroRingColor }]} />
            <Text style={styles.cardTitle}>KARDIORESPIRATORISCHE FITNESS</Text>
          </View>
          <View
            style={[
              styles.badgePill,
              {
                backgroundColor: ageConfColors.bg,
                borderColor: ageConfColors.border,
              },
            ]}>
            <Text style={[styles.badgeText, { color: ageConfColors.text }]}>
              {vm.fitnessAge.confidenceLabel.toUpperCase()}
            </Text>
          </View>
        </View>

        <View style={styles.heroMainRow}>
          <SvgProgressRing
            size={132}
            strokeWidth={9}
            progress={heroRingProgress}
            color={heroRingColor}
            isPlaceholder={vm.fitnessAge.vo2Max === null || !hasFriendClassification}>
            <Text style={styles.heroRingMicro}>VO₂MAX</Text>
            <Text
              style={[
                styles.heroRingNumber,
                vm.fitnessAge.vo2Max === null && styles.mutedText,
              ]}>
              {vm.fitnessAge.vo2Max !== null
                ? String(vm.fitnessAge.vo2Max).replace('.', ',')
                : '—'}
            </Text>
            <Text style={styles.heroRingUnit}>ml/kg/min</Text>
          </SvgProgressRing>

          <View style={styles.heroInfoCol}>
            <Text style={styles.microLabel}>VO₂MAX-SCHÄTZUNG · AMAZFIT</Text>
            {hasFriendClassification && friend.categoryLabel ? (
              <>
                <Text style={[styles.heroDeltaTitle, { color: heroCategoryColor }]}>
                  {friend.categoryLabel}
                </Text>
                <Text style={styles.heroBandText}>{friend.bandLabel}</Text>
                {friend.referenceLabel && (
                  <Text style={styles.heroRefLabel}>{friend.referenceLabel}</Text>
                )}
              </>
            ) : (
              <>
                <Text style={[styles.heroDeltaTitle, { color: FitnessColors.textSecondary }]}>
                  Datenbasis wird aufgebaut
                </Text>
                <Text style={styles.heroDeltaBody}>
                  {friend.reason ?? vm.fitnessAge.sublineText}
                </Text>
              </>
            )}

            <View style={styles.heroMetaList}>
              <View style={styles.heroMetaRow}>
                <Text style={styles.heroMetaLabel}>Tatsächliches Alter</Text>
                <Text style={styles.heroMetaValue}>
                  {vm.fitnessAge.chronologicalAge !== null
                    ? `${vm.fitnessAge.chronologicalAge} Jahre`
                    : '—'}
                </Text>
              </View>
              {vm.fitnessAge.vo2Max !== null && (
                <View style={styles.heroMetaRow}>
                  <Text style={styles.heroMetaLabel}>Aktualität</Text>
                  <Text style={[styles.heroMetaValue, { color: freshnessColors.text }]}>
                    {vm.fitnessAge.vo2FreshnessLabel}
                  </Text>
                </View>
              )}
              {isBuildingDataBasis && (
                <View style={styles.heroMetaRow}>
                  <Text style={styles.heroMetaLabel}>Status</Text>
                  <Text style={styles.heroMetaValue}>
                    Datenbasis wird aufgebaut ({vm.dataReadiness.amazfitDays28}/
                    {vm.dataReadiness.targetAmazfitDays}T)
                  </Text>
                </View>
              )}
            </View>
          </View>
        </View>

        {/* Fitness-Age-Einordnung (keine Extrapolation, keine Verwechslung mit biologischem Alter) */}
        <View style={styles.ageExplainBox}>
          <Text style={styles.microLabel}>FITNESS-AGE-EINORDNUNG</Text>
          {isDeterminable && eq.fitnessAgeYears !== null && eq.ageDeltaYears !== null ? (
            <>
              <Text style={styles.ageExplainTitle}>
                Grobe VO₂max-Referenzschätzung: ~{formatYearsDe(eq.fitnessAgeYears)} Jahre (
                {eq.ageDeltaYears < 0
                  ? `−${formatYearsDe(Math.abs(eq.ageDeltaYears))} J.`
                  : eq.ageDeltaYears > 0
                    ? `+${formatYearsDe(eq.ageDeltaYears)} J.`
                    : '±0 J.'}
                )
              </Text>
              <Text style={styles.noteLineMuted}>
                Orientierende VO₂max-Altersäquivalenz anhand von HUNT3-Mittelwerten – kein
                biologisches Alter.
              </Text>
            </>
          ) : isOutOfRange ? (
            <Text style={styles.noteLine}>
              Für diesen Wert lässt sich aus den verfügbaren Referenzdaten kein seriöses
              Altersäquivalent berechnen. Das ist keine negative Bewertung deiner Fitness.
            </Text>
          ) : (
            <Text style={styles.noteLineMuted}>
              Datenbasis wird aufgebaut. Sobald Geburtsdatum und gültige VO₂max-Schätzungen
              vorliegen, wird die Referenz-Einordnung angezeigt.
            </Text>
          )}
        </View>

        <Text style={styles.noteLineMuted}>
          Amazfit-Werte sind Smartwatch-Schätzungen; der FRIEND-2022-Vergleich beruht auf direkt
          gemessenen Laufband-CPET-Laborwerten (RER ≥ 1,10, Altersdekaden).
        </Text>
      </View>

      {/* 1. Wissenschaftliche Detailreferenz: HUNT3 (modellbasiert, Normalverteilungsannahme) */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.titleRow}>
            <View style={[styles.accentBar, { backgroundColor: FitnessColors.recoveryGreen }]} />
            <Text style={styles.cardTitle}>HUNT3-DETAILREFERENZ (MODELLBASIERT)</Text>
          </View>
          <View
            style={[
              styles.badgePill,
              {
                backgroundColor: ageConfColors.bg,
                borderColor: ageConfColors.border,
              },
            ]}>
            <Text style={[styles.badgeText, { color: ageConfColors.text }]}>
              {vm.fitnessAge.confidenceLabel.toUpperCase()}
            </Text>
          </View>
        </View>

        <View style={styles.heroRow}>
          <View style={styles.heroLeft}>
            <Text style={styles.microLabel}>
              MODELLBASIERTES PERZENTIL (NORMALVERTEILUNGSANNAHME)
            </Text>
            <Text
              style={[
                styles.heroValue,
                vm.fitnessAge.confidence === 'unavailable' && styles.mutedText,
              ]}>
              {vm.fitnessAge.primaryHeadlineText}
            </Text>
            <Text style={styles.secondaryAgeLine}>{vm.fitnessAge.secondaryAgeText}</Text>
            {vm.fitnessAge.chronologicalAge !== null && (
              <Text style={styles.heroCompare}>
                Chronologisches Alter: {vm.fitnessAge.chronologicalAge} Jahre
                {vm.fitnessAge.ageDeltaYears !== null
                  ? ` (${vm.fitnessAge.ageDeltaYears > 0 ? '+' : ''}${String(
                      vm.fitnessAge.ageDeltaYears
                    ).replace('.', ',')} J.)`
                  : ''}
              </Text>
            )}
          </View>

          {vm.fitnessAge.vo2Max !== null && (
            <View style={styles.vo2Box}>
              <Text style={styles.microLabel}>VO₂MAX</Text>
              <Text style={styles.vo2Value}>
                {String(vm.fitnessAge.vo2Max).replace('.', ',')}
              </Text>
              <Text style={styles.vo2Unit}>ml/kg/min</Text>
              <View
                style={[
                  styles.freshnessPill,
                  {
                    backgroundColor: freshnessColors.bg,
                    borderColor: freshnessColors.border,
                  },
                ]}>
                <Text style={[styles.freshnessText, { color: freshnessColors.text }]}>
                  {vm.fitnessAge.vo2FreshnessLabel}
                </Text>
              </View>
            </View>
          )}
        </View>

        <Text style={styles.bodyText}>{vm.fitnessAge.sublineText}</Text>
        <Text style={styles.noteLineMuted}>
          FRIEND 2022 und HUNT3 verwenden unterschiedliche Referenzgruppen und Methoden; ihre
          Perzentile sind nicht direkt vergleichbar.
        </Text>

        {/* Referenz- & Perzentil-Box */}
        {vm.fitnessAge.zScore !== null && vm.fitnessAge.estimatedPercentile !== null && (
          <View style={styles.refStatsStrip}>
            <View style={styles.statCol}>
              <Text style={styles.microLabel}>
                HUNT3 ({vm.fitnessAge.chronologicalAge ?? vm.fitnessAge.ageBandLabel} J.)
              </Text>
              <Text style={styles.statValue}>
                {String(vm.fitnessAge.referenceMean).replace('.', ',')} ±{' '}
                {String(vm.fitnessAge.referenceSd).replace('.', ',')}
              </Text>
            </View>
            <View style={styles.vSep} />
            <View style={styles.statCol}>
              <Text style={styles.microLabel}>Z-WERT</Text>
              <Text style={[styles.statValue, { color: FitnessColors.recoveryGreen }]}>
                {vm.fitnessAge.zScore > 0 ? '+' : ''}
                {String(vm.fitnessAge.zScore).replace('.', ',')} SD
              </Text>
            </View>
            <View style={styles.vSep} />
            <View style={styles.statCol}>
              <Text style={styles.microLabel}>PERZENTIL (CA.)</Text>
              <Text style={styles.statValue}>~{vm.fitnessAge.estimatedPercentile}.</Text>
            </View>
          </View>
        )}

        {/* Transparente qualitative Unsicherheit (keine erfundenen ±X-Jahre-Intervalle) */}
        <View style={styles.uncertaintyBox}>
          <Text style={styles.microLabel}>UNSICHERHEIT &amp; DATENGRUNDLAGE</Text>
          {vm.fitnessAge.confidenceReasons.map((reason, idx) => (
            <Text key={`cr-${idx}`} style={styles.noteLine}>
              • {reason}
            </Text>
          ))}
          {vm.fitnessAge.uncertaintyNotes.map((note, idx) => (
            <Text key={`un-${idx}`} style={styles.noteLineMuted}>
              • {note}
            </Text>
          ))}
        </View>
      </View>

      {/* 2. Fitness Score (0-100) – Eigene My-Performance-Produktmethodik */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.titleRow}>
            <View style={[styles.accentBar, { backgroundColor: FitnessColors.trainingBlue }]} />
            <Text style={styles.cardTitle}>FITNESS SCORE (0–100)</Text>
          </View>
          <View
            style={[
              styles.badgePill,
              {
                backgroundColor: scoreConfColors.bg,
                borderColor: scoreConfColors.border,
              },
            ]}>
            <Text style={[styles.badgeText, { color: scoreConfColors.text }]}>
              {vm.fitnessScore.confidenceLabel.toUpperCase()}
            </Text>
          </View>
        </View>

        <View style={styles.scoreHeroRow}>
          <SvgProgressRing
            size={96}
            strokeWidth={8}
            progress={
              vm.fitnessScore.available && vm.fitnessScore.score !== null
                ? vm.fitnessScore.score / 100
                : null
            }
            color={FitnessColors.recoveryGreen}
            isPlaceholder={!vm.fitnessScore.available}>
            <Text style={styles.ringNumber}>
              {vm.fitnessScore.score !== null ? vm.fitnessScore.score : '—'}
            </Text>
            <Text style={styles.ringSub}>/ 100</Text>
          </SvgProgressRing>

          <View style={styles.scoreHeroMeta}>
            <Text style={styles.scoreStatusTitle}>{vm.fitnessScore.statusLabel}</Text>
            <Text style={styles.scoreStatusSub}>
              {vm.fitnessScore.activePillarsCount}/{vm.fitnessScore.totalPillarsCount} Säulen aktiv
              {' · '}
              {vm.fitnessScore.amazfitDaysInWindow}/{vm.fitnessScore.windowDays}T Amazfit-Basis
            </Text>
            <Text style={styles.methodPillText}>
              Eigene My-Performance-Produktmethodik · v{vm.modelVersion}
            </Text>
          </View>
        </View>

        {/* Trennung Capacity (25 %) & Habits (75 %) */}
        <View style={styles.subScoreRow}>
          <View style={styles.subScoreCard}>
            <Text style={styles.microLabel}>CAPACITY (25 %)</Text>
            <Text style={styles.subScoreValue}>
              {vm.fitnessScore.capacityScore !== null ? `${vm.fitnessScore.capacityScore}` : '—'}
            </Text>
            <Text style={styles.subScoreHint}>Herz-Kreislauf</Text>
          </View>
          <View style={styles.subScoreCard}>
            <Text style={styles.microLabel}>HABITS (75 %)</Text>
            <Text style={styles.subScoreValue}>
              {vm.fitnessScore.habitsScore !== null ? `${vm.fitnessScore.habitsScore}` : '—'}
            </Text>
            <Text style={styles.subScoreHint}>Training, Schlaf &amp; Alltag</Text>
          </View>
        </View>

        {!vm.fitnessScore.available && (
          <View style={styles.infoBox}>
            <Text style={styles.infoText}>
              Für eine erste Fitness-Score-Ausgabe werden mindestens{' '}
              {vm.fitnessScore.minRequiredAmazfitDays} Amazfit-Tage und{' '}
              {vm.fitnessScore.minRequiredPillars} aktive Säulen benötigt (aktuell:{' '}
              {vm.fitnessScore.amazfitDaysInWindow} Tage, {vm.fitnessScore.activePillarsCount}{' '}
              Säulen).
            </Text>
          </View>
        )}

        {/* 5 Saeulen */}
        <View style={styles.pillarsList}>
          {vm.fitnessScore.pillars.map((pillar) => {
            const statusMeta = getPillarStatusMeta(pillar.dataStatus);
            const barWidthPct =
              pillar.score !== null && pillar.score > 0 ? Math.max(4, pillar.score) : 0;
            return (
              <View key={pillar.key} style={styles.pillarCard}>
                <View style={styles.pillarTopRow}>
                  <View style={styles.pillarTitleWrap}>
                    <View style={styles.pillarTitleLine}>
                      <Text style={styles.pillarLabel}>{pillar.label}</Text>
                      <View
                        style={[
                          styles.statusTag,
                          {
                            backgroundColor: statusMeta.bg,
                            borderColor: statusMeta.border,
                          },
                        ]}>
                        <Text style={[styles.statusTagText, { color: statusMeta.text }]}>
                          {statusMeta.label}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.pillarWeight}>
                      {pillar.key === 'cardio' ? 'Fitness-Score-Säule · ' : ''}
                      {pillar.category === 'capacity' ? 'Capacity' : 'Habits'} · Ziel{' '}
                      {pillar.targetWeightPct} %
                      {pillar.available
                        ? ` · eff. ${pillar.effectiveWeightPct} %`
                        : ' · ausgeschlossen'}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.pillarScore,
                      !pillar.available && styles.mutedText,
                      pillar.dataStatus === 'true_zero' && { color: FitnessColors.recoveryYellow },
                    ]}>
                    {pillar.score !== null ? `${pillar.score}` : '—'}
                  </Text>
                </View>

                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${barWidthPct}%`,
                        backgroundColor:
                          pillar.score !== null && pillar.score >= 80
                            ? FitnessColors.recoveryGreen
                            : pillar.score !== null && pillar.score >= 60
                              ? FitnessColors.trainingBlue
                              : FitnessColors.recoveryYellow,
                      },
                    ]}
                  />
                </View>

                <Text style={styles.pillarSummary}>{pillar.valueSummary}</Text>
                <Text style={styles.pillarExplain}>{pillar.explanation}</Text>
              </View>
            );
          })}
        </View>

        <Text style={styles.noteLineMuted}>{vm.fitnessScore.methodologyNote}</Text>
      </View>

      {/* 3. Historischer Verlauf (30T / 90T / 365T) */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.titleRow}>
            <View style={[styles.accentBar, { backgroundColor: FitnessColors.coachViolet }]} />
            <Text style={styles.cardTitle}>ENTWICKLUNG</Text>
          </View>

          <View style={styles.windowRow}>
            {HISTORY_WINDOWS.map((w) => {
              const active = historyWindow === w;
              return (
                <Pressable
                  key={w}
                  onPress={() => setHistoryWindow(w)}
                  style={({ pressed }) => [
                    styles.windowPill,
                    active && styles.windowPillActive,
                    pressed && styles.pressed,
                  ]}>
                  <Text
                    style={[
                      styles.windowPillText,
                      active && styles.windowPillTextActive,
                    ]}>
                    {w}T
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.metricToggleRow}>
          <Pressable
            onPress={() => setChartMetric('score')}
            style={[styles.togglePill, chartMetric === 'score' && styles.togglePillActive]}>
            <Text
              style={[
                styles.togglePillText,
                chartMetric === 'score' && styles.togglePillTextActive,
              ]}>
              Fitness Score
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setChartMetric('vo2')}
            style={[styles.togglePill, chartMetric === 'vo2' && styles.togglePillActive]}>
            <Text
              style={[
                styles.togglePillText,
                chartMetric === 'vo2' && styles.togglePillTextActive,
              ]}>
              VO₂max-Verlauf
            </Text>
          </Pressable>
        </View>

        {isLoading365 && (
          <View style={styles.inlineLoading}>
            <ActivityIndicator size="small" color={FitnessColors.recoveryGreen} />
            <Text style={styles.loadingText}>Lade 365-Tage-Historie…</Text>
          </View>
        )}

        {error365 && <Text style={styles.errorText}>{error365}</Text>}

        {chartMetric === 'score' ? (
          hasScoreHistory ? (
            <View style={styles.sparkWrap}>
              <SvgSparkline
                points={vm.history.scoreSparkline}
                color={FitnessColors.recoveryGreen}
                height={68}
                minScale={0}
                maxScale={100}
                showAllDots={vm.history.comparableScoreCount < 2}
                gradientId="fitnessScoreHistGrad"
              />
              <View style={styles.axisRow}>
                <Text style={styles.axisLabel}>{vm.history.axisStartLabel}</Text>
                <Text style={styles.axisLabel}>{vm.history.axisMidLabel}</Text>
                <Text style={styles.axisLabel}>{vm.history.axisEndLabel}</Text>
              </View>
              {vm.history.comparableScoreCount < 2 && (
                <View style={styles.infoBox}>
                  <Text style={styles.infoText}>
                    Deine historische Datenbasis wird noch aufgebaut. Sobald mindestens zwei
                    vergleichbare Datenpunkte vorhanden sind, wird dein Verlauf angezeigt.
                  </Text>
                </View>
              )}
              {hasNonComparableHistory && (
                <Text style={styles.noteLineMuted}>
                  Hinweis: Einzelne ältere Verlaufspunkte haben eine geringere Säulenabdeckung und
                  sind nur eingeschränkt direkt vergleichbar (v{vm.modelVersion}).
                </Text>
              )}
            </View>
          ) : (
            <View style={styles.infoBox}>
              <Text style={styles.infoText}>
                Deine historische Datenbasis wird noch aufgebaut. Sobald mindestens zwei
                vergleichbare Datenpunkte vorhanden sind, wird dein Verlauf angezeigt.
              </Text>
            </View>
          )
        ) : hasVo2History ? (
          <View style={styles.sparkWrap}>
            <SvgSparkline
              points={vm.history.vo2Sparkline}
              color={FitnessColors.trainingBlue}
              height={68}
              stepLine
              showAllDots
              showArea={false}
              gradientId="fitnessVo2HistGrad"
            />
            <View style={styles.axisRow}>
              <Text style={styles.axisLabel}>{vm.history.axisStartLabel}</Text>
              <Text style={styles.axisLabel}>{vm.history.axisMidLabel}</Text>
              <Text style={styles.axisLabel}>{vm.history.axisEndLabel}</Text>
            </View>
            <Text style={styles.noteLineMuted}>
              Stufenverlauf aus tatsächlichen VO₂max-Ersterfassungen &amp; Wertänderungen
              (Aktualitätsfenster 30 Tage, keine Interpolation).
            </Text>
          </View>
        ) : (
          <Text style={styles.bodyText}>
            Keine beobachteten VO₂max-Ersterfassungen oder Wertänderungen im Zeitraum{' '}
            {historyWindow}T vorhanden.
          </Text>
        )}
      </View>

      {/* 4. Verbesserungspotenzial */}
      {vm.fitnessScore.improvementTips.length > 0 && (
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.titleRow}>
              <View style={[styles.accentBar, { backgroundColor: FitnessColors.recoveryGreen }]} />
              <Text style={styles.cardTitle}>VERBESSERUNGSPOTENZIAL</Text>
            </View>
          </View>
          {vm.fitnessScore.improvementTips.map((tip, idx) => (
            <Text key={`tip-${idx}`} style={styles.noteLine}>
              • {tip}
            </Text>
          ))}
        </View>
      )}

      {/* 5. Lokales Profil & Datenqualitaet */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.titleRow}>
            <SymbolView
              name={{ ios: 'person.crop.circle', android: 'person', web: 'person' }}
              size={14}
              tintColor={FitnessColors.textSecondary}
            />
            <Text style={styles.cardTitle}>LOKALES PROFIL &amp; DATENQUALITÄT</Text>
          </View>
          <Pressable
            onPress={() => {
              setShowProfileEditor((prev) => !prev);
              setProfileError(null);
              setProfileSavedHint(null);
            }}
            style={styles.editBtn}>
            <Text style={styles.editBtnText}>
              {showProfileEditor ? 'Schließen' : 'Bearbeiten'}
            </Text>
          </Pressable>
        </View>

        {profileSavedHint && (
          <View style={styles.savedBox}>
            <Text style={styles.savedText}>{profileSavedHint}</Text>
          </View>
        )}

        {showProfileEditor ? (
          <View style={styles.profileForm}>
            <Text style={styles.noteLineMuted}>
              Deine Angaben werden ausschließlich lokal auf diesem Gerät (AsyncStorage) gespeichert
              und nicht an Supabase übertragen.
            </Text>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Geburtsdatum (JJJJ-MM-TT)</Text>
              <TextInput
                value={birthDateInput}
                onChangeText={setBirthDateInput}
                placeholder="z. B. 1991-05-14"
                placeholderTextColor={FitnessColors.textMuted}
                style={styles.input}
                autoCorrect={false}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>VO₂max-Referenzgruppe (optional)</Text>
              <View style={styles.chipRow}>
                {REFERENCE_GROUPS.map((grp) => {
                  const active = refGroupInput === grp;
                  return (
                    <Pressable
                      key={grp}
                      onPress={() => setRefGroupInput(grp)}
                      style={[styles.chip, active && styles.chipActive]}>
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {REFERENCE_GROUP_LABELS[grp]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {profileError && <Text style={styles.errorText}>{profileError}</Text>}

            <Pressable
              onPress={() => void handleSaveProfile()}
              disabled={isSavingProfile}
              style={({ pressed }) => [
                styles.primaryBtn,
                (pressed || isSavingProfile) && styles.pressed,
              ]}>
              {isSavingProfile ? (
                <ActivityIndicator size="small" color={FitnessColors.background} />
              ) : (
                <Text style={styles.primaryBtnText}>Lokal speichern</Text>
              )}
            </Pressable>
          </View>
        ) : (
          <View style={styles.readinessList}>
            <View style={styles.readinessRow}>
              <Text style={styles.readinessLabel}>Geburtsdatum (lokal)</Text>
              <Text style={styles.readinessValue}>
                {profile?.birthDate
                  ? `${profile.birthDate} (${vm.fitnessAge.chronologicalAge ?? '—'} J.)`
                  : 'Nicht hinterlegt'}
              </Text>
            </View>
            <View style={styles.readinessRow}>
              <Text style={styles.readinessLabel}>Referenzgruppe</Text>
              <Text style={styles.readinessValue}>
                {REFERENCE_GROUP_LABELS[profile?.referenceGroup ?? 'neutral']}
              </Text>
            </View>
            <View style={styles.readinessRow}>
              <Text style={styles.readinessLabel}>Amazfit-Basis (28T)</Text>
              <Text style={styles.readinessValue}>
                {vm.dataReadiness.amazfitDays28}/{vm.dataReadiness.targetAmazfitDays} Tage
              </Text>
            </View>
            <View style={styles.readinessRow}>
              <Text style={styles.readinessLabel}>VO₂max-Aktualität</Text>
              <Text style={[styles.readinessValue, { color: freshnessColors.text }]}>
                {vm.fitnessAge.vo2FreshnessLabel}
              </Text>
            </View>
            <View style={styles.readinessRow}>
              <Text style={styles.readinessLabel}>VO₂max-Wertänderungen</Text>
              <Text style={styles.readinessValue}>
                {vm.dataReadiness.vo2ValueChangesCount} ({vm.dataReadiness.vo2DistinctValuesCount}{' '}
                Werte)
              </Text>
            </View>
            <View style={styles.readinessRow}>
              <Text style={styles.readinessLabel}>Strava-only ausgeschlossen</Text>
              <Text style={styles.readinessValue}>{vm.dataReadiness.stravaOnlyExcluded} Tage</Text>
            </View>
            <View style={styles.readinessRow}>
              <Text style={styles.readinessLabel}>Modellversion</Text>
              <Text style={styles.readinessValue}>v{vm.modelVersion} (4×7T-Blöcke)</Text>
            </View>
          </View>
        )}
      </View>

      {/* 6. Transparenter medizinischer Hinweis */}
      <View style={styles.disclaimerBox}>
        <Text style={styles.disclaimerText}>{vm.medicalDisclaimer}</Text>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  container: {
    gap: FitnessSpacing.md + 2,
  },
  loadingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.lg,
  },
  inlineLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  card: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.lg,
    gap: FitnessSpacing.md,
  },
  heroCard: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    padding: FitnessSpacing.lg,
    gap: FitnessSpacing.md,
  },
  heroMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  heroRingMicro: {
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  heroRingNumber: {
    fontSize: 32,
    fontWeight: '900',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  heroRingUnit: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  heroInfoCol: {
    flex: 1,
    gap: 6,
  },
  heroDeltaTitle: {
    fontSize: 17,
    fontWeight: '800',
    lineHeight: 21,
    fontVariant: ['tabular-nums'],
  },
  heroBandText: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  heroRefLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  heroDeltaBody: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textSecondary,
  },
  ageExplainBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 4,
  },
  ageExplainTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  heroMetaList: {
    marginTop: 2,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 4,
  },
  heroMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  heroMetaLabel: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
  },
  heroMetaValue: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  accentBar: {
    width: 3,
    height: 13,
    borderRadius: 2,
  },
  cardTitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: FitnessColors.textPrimary,
  },
  badgePill: {
    borderWidth: 1,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  badgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  heroLeft: {
    flex: 1,
    gap: 3,
  },
  heroValue: {
    fontSize: 21,
    fontWeight: '900',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  secondaryAgeLine: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
  },
  heroCompare: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  vo2Box: {
    alignItems: 'flex-end',
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 2,
  },
  freshnessPill: {
    marginTop: 4,
    borderWidth: 1,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  freshnessText: {
    fontSize: 9,
    fontWeight: '800',
  },
  vo2Value: {
    fontSize: 22,
    fontWeight: '900',
    color: FitnessColors.recoveryGreen,
    fontVariant: ['tabular-nums'],
  },
  vo2Unit: {
    fontSize: 9,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  bodyText: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  refStatsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingVertical: 10,
    paddingHorizontal: 6,
  },
  statCol: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  vSep: {
    width: 1,
    height: 24,
    backgroundColor: FitnessColors.border,
  },
  statValue: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  microLabel: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  mutedText: {
    color: FitnessColors.textMuted,
  },
  uncertaintyBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 10,
    gap: 4,
  },
  noteLine: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textPrimary,
  },
  noteLineMuted: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  scoreHeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  ringNumber: {
    fontSize: 24,
    fontWeight: '900',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  ringSub: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  scoreHeroMeta: {
    flex: 1,
    gap: 4,
  },
  scoreStatusTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  scoreStatusSub: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  methodPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  subScoreRow: {
    flexDirection: 'row',
    gap: 10,
  },
  subScoreCard: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 2,
  },
  subScoreValue: {
    fontSize: 18,
    fontWeight: '900',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  subScoreHint: {
    fontSize: 10,
    color: FitnessColors.textSecondary,
  },
  infoBox: {
    backgroundColor: FitnessColors.recoveryYellowSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 183, 49, 0.35)',
    borderRadius: FitnessRadius.md,
    padding: 10,
  },
  infoText: {
    fontSize: 12,
    lineHeight: 17,
    color: FitnessColors.textPrimary,
  },
  pillarsList: {
    gap: 10,
  },
  pillarCard: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 11,
    gap: 5,
  },
  pillarTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pillarTitleWrap: {
    flex: 1,
    gap: 2,
  },
  pillarTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  statusTag: {
    borderWidth: 1,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  statusTagText: {
    fontSize: 9,
    fontWeight: '700',
  },
  pillarLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  pillarWeight: {
    fontSize: 10,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  pillarScore: {
    fontSize: 16,
    fontWeight: '900',
    color: FitnessColors.recoveryGreen,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    height: 6,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surface,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: FitnessRadius.pill,
  },
  pillarSummary: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  pillarExplain: {
    fontSize: 11,
    lineHeight: 15,
    color: FitnessColors.textSecondary,
  },
  windowRow: {
    flexDirection: 'row',
    gap: 4,
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    padding: 3,
  },
  windowPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: FitnessRadius.pill,
  },
  windowPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  windowPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  windowPillTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  metricToggleRow: {
    flexDirection: 'row',
    gap: 8,
  },
  togglePill: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  togglePillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  togglePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  togglePillTextActive: {
    color: FitnessColors.recoveryGreen,
    fontWeight: '800',
  },
  sparkWrap: {
    gap: 4,
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  axisLabel: {
    fontSize: 9,
    fontWeight: '600',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  editBtn: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  editBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  profileForm: {
    gap: 10,
  },
  field: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  input: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  chipActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  chipText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  chipTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  primaryBtn: {
    backgroundColor: FitnessColors.recoveryGreen,
    borderRadius: FitnessRadius.pill,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  savedBox: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.sm,
    padding: 8,
  },
  savedText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.recoveryRed,
  },
  readinessList: {
    gap: 6,
  },
  readinessRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  readinessLabel: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  readinessValue: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  disclaimerBox: {
    backgroundColor: FitnessColors.surface,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  disclaimerText: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
  },
  pressed: {
    opacity: 0.78,
  },
}));
