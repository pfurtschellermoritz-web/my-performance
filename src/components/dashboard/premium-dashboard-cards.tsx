import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  SvgMiniBarChart,
  SvgSparkline,
  type SvgBarPoint,
  type SvgSparklinePoint,
} from '@/components/charts/svg-charts';
import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import type {
  CurrentWeekTrainingSummary,
  WeekOverWeekComparison,
} from '@/data/dashboard-summary-analytics';
import {
  formatNumberDe,
  type ActivityViewData,
  type HeartRateViewData,
  type SleepViewData,
} from '@/data/dashboard-viewmodel';
import type { RecoveryHeroViewData } from '@/data/recovery-viewmodel';
import { formatHrvMs, type HrvDataset } from '@/services/hrv-analytics';
import {
  FEELING_LEVEL_LABELS,
  type RecoveryCheckInRow,
} from '@/services/recovery-checkins';
import {
  formatActivityDateTime,
  formatActivityDuration,
  formatDistanceKm,
  formatPaceMinPerKm,
  formatTotalDurationSummary,
  getGermanSportLabel,
  type StravaActivityRow,
} from '@/services/strava';

import { ProgressGoalBar, RangeGaugeBar } from './metric-charts';
import { createThemedStyles } from '@/context/theme-context';

// ---------------------------------------------------------------------------
// 1. Kompakte Recovery- & Check-in-Karte (ohne Aenderung der Recovery-Engine)
// ---------------------------------------------------------------------------

export function DashboardRecoveryQuickCard({
  hero,
  todayCheckIn,
  isDemo,
  onOpenRecovery,
  onOpenCheckIn,
}: {
  hero: RecoveryHeroViewData | null;
  todayCheckIn: RecoveryCheckInRow | null;
  isDemo: boolean;
  onOpenRecovery: () => void;
  onOpenCheckIn: () => void;
}) {
  const styles = useStyles();
  const hasScore = hero !== null && hero.score !== null;
  const accentColor = hasScore ? hero.ringColor : FitnessColors.textMuted;

  const checkInSummary = todayCheckIn
    ? todayCheckIn.feels_sick
      ? 'Krankheitsgefühl gemeldet'
      : todayCheckIn.has_pain
        ? todayCheckIn.pain_area
          ? `Schmerzen (${todayCheckIn.pain_area})`
          : 'Schmerzen gemeldet'
        : `Befinden: ${FEELING_LEVEL_LABELS[todayCheckIn.feeling_level]}`
    : 'Noch kein Check-in heute';

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.titleRow}>
          <View style={[styles.accentBar, { backgroundColor: accentColor }]} />
          <Text style={styles.cardTitle}>RECOVERY &amp; CHECK-IN</Text>
        </View>
        <Pressable
          onPress={onOpenRecovery}
          style={({ pressed }) => [styles.headerAction, pressed && styles.pressed]}>
          <Text style={styles.headerActionText}>Details</Text>
          <SymbolView
            name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
            size={11}
            tintColor={FitnessColors.recoveryGreen}
          />
        </Pressable>
      </View>

      <View style={styles.recoveryBody}>
        <View style={styles.recoveryMain}>
          <Text style={styles.recoveryHeadline}>
            {isDemo
              ? 'Demo-Recovery aktiv'
              : hasScore
                ? `${hero.zoneLabel} · ${hero.recommendedIntensityLabel}`
                : 'Unzureichende Daten für heutigen Score'}
          </Text>
          <Text style={styles.recoverySub} numberOfLines={2}>
            {isDemo
              ? 'Melde dich an, um deine echte Recovery-Bewertung auf Basis von Amazfit, HRV & Strava zu sehen.'
              : hero?.summary ??
                'Synchronisiere Schlaf, Ruhepuls oder HRV, um deine tägliche Erholung zu bewerten.'}
          </Text>
        </View>

        {hero?.safetyOverride.active && (
          <View style={styles.safetyPill}>
            <Text style={styles.safetyPillText}>
              {hero.safetyOverride.warningTitle ?? 'Sicherheits-Hinweis aktiv'}
            </Text>
          </View>
        )}

        <View style={styles.checkInRow}>
          <View style={styles.checkInMeta}>
            <Text style={styles.microLabel}>HEUTIGER CHECK-IN</Text>
            <Text
              style={[
                styles.checkInValue,
                !todayCheckIn && styles.mutedText,
              ]}>
              {checkInSummary}
            </Text>
          </View>
          <Pressable
            onPress={onOpenCheckIn}
            style={({ pressed }) => [styles.checkInBtn, pressed && styles.pressed]}>
            <Text style={styles.checkInBtnText}>
              {todayCheckIn ? 'Bearbeiten' : '+ Check-in'}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 2. Trainingsuebersicht aktuelle Woche + Letzte Aktivitaet (direkt klickbar)
// ---------------------------------------------------------------------------

export function DashboardWeeklyTrainingCard({
  week,
  latestActivity,
  isStravaConnected,
}: {
  week: CurrentWeekTrainingSummary;
  latestActivity: StravaActivityRow | null;
  isStravaConnected: boolean;
}) {
  const styles = useStyles();
  const isRunning = latestActivity?.activity_category === 'running';
  const isStrength = latestActivity?.activity_category === 'strength';

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.titleRow}>
          <View style={[styles.accentBar, { backgroundColor: FitnessColors.trainingBlue }]} />
          <Text style={styles.cardTitle}>TRAINING · AKTUELLE WOCHE</Text>
        </View>
        <Text style={styles.badgeMuted}>{week.weekRangeLabel}</Text>
      </View>

      {/* Wochen-KPIs */}
      <View style={styles.kpiStrip4}>
        <View style={styles.kpiCol}>
          <Text style={styles.microLabel}>EINHEITEN</Text>
          <Text style={styles.kpiValue}>{week.activityCount}</Text>
        </View>
        <View style={styles.vSep} />
        <View style={styles.kpiCol}>
          <Text style={styles.microLabel}>DISTANZ</Text>
          <Text
            style={[
              styles.kpiValue,
              week.totalDistanceKm > 0
                ? { color: FitnessColors.trainingBlue }
                : styles.mutedText,
            ]}>
            {week.totalDistanceKm > 0
              ? `${week.totalDistanceKm.toFixed(1).replace('.', ',')} km`
              : '—'}
          </Text>
        </View>
        <View style={styles.vSep} />
        <View style={styles.kpiCol}>
          <Text style={styles.microLabel}>DAUER</Text>
          <Text style={[styles.kpiValue, week.totalDurationSec === 0 && styles.mutedText]}>
            {week.totalDurationSec > 0
              ? formatTotalDurationSummary(week.totalDurationSec)
              : '—'}
          </Text>
        </View>
        <View style={styles.vSep} />
        <View style={styles.kpiCol}>
          <Text style={styles.microLabel}>HÖHENM.</Text>
          <Text style={[styles.kpiValue, week.totalElevationM === 0 && styles.mutedText]}>
            {week.totalElevationM > 0 ? `${week.totalElevationM} hm` : '—'}
          </Text>
        </View>
      </View>

      {/* 7-Tage Aktivitaetsbalken (Mo - So) */}
      <SvgMiniBarChart
        points={week.dailyBars}
        color={FitnessColors.trainingBlue}
        height={54}
      />

      {/* Letzte Aktivitaet mit direktem Zugriff auf activity/[id] */}
      <View style={styles.divider} />

      {latestActivity ? (
        <Pressable
          onPress={() =>
            router.push({
              pathname: '/activity/[id]',
              params: { id: latestActivity.id },
            })
          }
          accessibilityRole="button"
          accessibilityLabel={`Letzte Aktivität ${latestActivity.name} öffnen`}
          style={({ pressed }) => [styles.latestActivityBox, pressed && styles.pressed]}>
          <View style={styles.latestHeader}>
            <View style={styles.latestTitleWrap}>
              <Text style={styles.microLabel}>LETZTE AKTIVITÄT</Text>
              <Text style={styles.latestName} numberOfLines={1}>
                {latestActivity.name}
              </Text>
              <Text style={styles.latestDate}>
                {formatActivityDateTime(latestActivity.start_date)}
              </Text>
            </View>
            <View style={styles.latestRight}>
              <View style={styles.sportPill}>
                <Text style={styles.sportPillText}>
                  {getGermanSportLabel(latestActivity.sport_type)}
                </Text>
              </View>
              <SymbolView
                name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                size={13}
                tintColor={FitnessColors.textMuted}
              />
            </View>
          </View>

          <View style={styles.latestStatsRow}>
            <Text style={styles.latestStatText}>
              {formatActivityDuration(latestActivity.moving_time_sec)}
            </Text>
            {!isStrength && Number(latestActivity.distance_m) > 0 && (
              <>
                <Text style={styles.dotSep}>·</Text>
                <Text style={[styles.latestStatText, { color: FitnessColors.trainingBlue }]}>
                  {formatDistanceKm(latestActivity.distance_m)}
                </Text>
              </>
            )}
            {isRunning && latestActivity.average_pace_sec_per_km && (
              <>
                <Text style={styles.dotSep}>·</Text>
                <Text style={styles.latestStatText}>
                  {formatPaceMinPerKm(latestActivity.average_pace_sec_per_km)}
                </Text>
              </>
            )}
            {latestActivity.has_heartrate && latestActivity.average_heartrate !== null && (
              <>
                <Text style={styles.dotSep}>·</Text>
                <Text style={[styles.latestStatText, { color: FitnessColors.heartCoral }]}>
                  {Math.round(Number(latestActivity.average_heartrate))} bpm
                </Text>
              </>
            )}
          </View>
        </Pressable>
      ) : (
        <Pressable
          onPress={() => router.navigate('/training')}
          style={({ pressed }) => [styles.emptyLinkRow, pressed && styles.pressed]}>
          <Text style={styles.emptyLinkText}>
            {isStravaConnected
              ? 'Noch keine Aktivitäten synchronisiert – im Training-Tab aktualisieren'
              : 'Strava im Training-Tab verbinden, um deine Aktivitäten zu sehen'}
          </Text>
          <SymbolView
            name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
            size={12}
            tintColor={FitnessColors.trainingBlue}
          />
        </Pressable>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 3. Kompakte Schlafuebersicht mit Phasenbalken & 7T SVG-Sparkline
// ---------------------------------------------------------------------------

export function DashboardSleepCompactCard({
  data,
  sparkline,
}: {
  data: SleepViewData;
  sparkline: SvgSparklinePoint[];
}) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.titleRow}>
          <View style={[styles.accentBar, { backgroundColor: FitnessColors.sleepDeep }]} />
          <Text style={styles.cardTitle}>SCHLAF</Text>
        </View>
        <Text style={[styles.badgeAccent, { color: FitnessColors.sleepRem }]}>
          {data.badgeText}
        </Text>
      </View>

      <View style={styles.sleepHeroRow}>
        <View style={styles.sleepMain}>
          <Text style={[styles.bigMetric, !data.hasData && styles.mutedText]}>
            {data.durationShort}
          </Text>
          <Text style={styles.subCaption} numberOfLines={1}>
            {data.windowStart && data.windowEnd
              ? `${data.windowStart} – ${data.windowEnd} · ${data.qualitySummary}`
              : data.qualitySummary}
          </Text>
        </View>
        <View style={styles.sleepScoreBox}>
          <Text style={styles.microLabel}>{data.rightPillLabel}</Text>
          <Text style={[styles.kpiValue, { color: FitnessColors.sleepRem }]}>
            {data.rightPillValue}
          </Text>
        </View>
      </View>

      {data.phases.length > 0 ? (
        <View style={styles.phasesWrap}>
          <View style={styles.phasesBar}>
            {data.phases.map((p) => (
              <View
                key={p.id}
                style={[
                  styles.phaseSeg,
                  { flex: Math.max(p.percent, 1), backgroundColor: p.color },
                ]}
              />
            ))}
          </View>
          <View style={styles.phasesLegendRow}>
            {data.phases.map((p) => (
              <View key={p.id} style={styles.phaseLegendItem}>
                <View style={[styles.phaseDot, { backgroundColor: p.color }]} />
                <Text style={styles.phaseLegendText} numberOfLines={1}>
                  {p.label.split('-')[0]} {p.percent}%
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : (
        <Text style={styles.mutedNote}>
          {data.phasesEmptyNote ?? 'Keine Schlafphasen verfügbar.'}
        </Text>
      )}

      {sparkline.some((p) => p.value !== null) && (
        <View style={styles.sparkWrap}>
          <Text style={styles.microLabel}>7-TAGE-VERLAUF (STD.)</Text>
          <SvgSparkline
            points={sparkline}
            color={FitnessColors.sleepDeep}
            height={46}
            gradientId="sleepGrad"
          />
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 4. Herzfrequenz, Ruhepuls & HRV-Schnellzugriff
// ---------------------------------------------------------------------------

export function DashboardVitalsBentoCard({
  data,
  hrvDataset,
  sparkline,
  onOpenHrvModal,
}: {
  data: HeartRateViewData;
  hrvDataset: HrvDataset;
  sparkline: SvgSparklinePoint[];
  onOpenHrvModal: () => void;
}) {
  const styles = useStyles();
  const latestDailyHrv = hrvDataset.dailyEntries[0] ?? null;
  const latestMeasHrv = hrvDataset.measurements[0] ?? null;
  const latestHrvVal = latestDailyHrv?.rmssd_ms ?? latestMeasHrv?.rmssd_ms ?? null;

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.titleRow}>
          <View style={[styles.accentBar, { backgroundColor: FitnessColors.heartCoral }]} />
          <Text style={styles.cardTitle}>HERZFREQUENZ &amp; RUHEPULS</Text>
        </View>
        <Pressable
          onPress={onOpenHrvModal}
          style={({ pressed }) => [styles.hrvBtn, pressed && styles.pressed]}>
          <Text style={styles.hrvBtnText}>+ HRV</Text>
        </Pressable>
      </View>

      <View style={styles.triRow}>
        <View style={styles.triCol}>
          <Text style={styles.microLabel}>RUHEPULS</Text>
          <View style={styles.valUnitRow}>
            <Text style={[styles.mediumMetric, data.restingBpm === null && styles.mutedText]}>
              {data.restingBpm !== null ? data.restingBpm : '—'}
            </Text>
            {data.restingBpm !== null && <Text style={styles.unitSmall}>bpm</Text>}
          </View>
          <Text style={styles.tinySub} numberOfLines={1}>
            {data.restingDeltaText}
          </Text>
        </View>

        <View style={styles.vSep} />

        <View style={styles.triCol}>
          <Text style={styles.microLabel}>TAGES-Ø</Text>
          <View style={styles.valUnitRow}>
            <Text style={[styles.mediumMetric, data.avgBpm === null && styles.mutedText]}>
              {data.avgBpm !== null ? data.avgBpm : '—'}
            </Text>
            {data.avgBpm !== null && <Text style={styles.unitSmall}>bpm</Text>}
          </View>
          <Text style={styles.tinySub} numberOfLines={1}>
            {data.minBpm !== null && data.maxBpm !== null
              ? `${data.minBpm}–${data.maxBpm} bpm`
              : 'Keine Spanne'}
          </Text>
        </View>

        <View style={styles.vSep} />

        <View style={styles.triCol}>
          <Text style={styles.microLabel}>HRV (RMSSD)</Text>
          <View style={styles.valUnitRow}>
            <Text
              style={[
                styles.mediumMetric,
                latestHrvVal !== null
                  ? { color: FitnessColors.recoveryGreen }
                  : styles.mutedText,
              ]}>
              {latestHrvVal !== null ? formatHrvMs(latestHrvVal) : '—'}
            </Text>
            {latestHrvVal !== null && <Text style={styles.unitSmall}>ms</Text>}
          </View>
          <Text style={styles.tinySub} numberOfLines={1}>
            {latestHrvVal !== null ? 'Manuell erfasst' : 'Noch offen'}
          </Text>
        </View>
      </View>

      {data.hasData && (data.minBpm !== null || data.maxBpm !== null) && (
        <RangeGaugeBar
          min={data.minBpm}
          max={data.maxBpm}
          marker={data.avgBpm}
          scaleMin={35}
          scaleMax={190}
          accentColor={FitnessColors.heartCoral}
          leftLabel={data.minBpm !== null ? `Min ${data.minBpm}` : 'Min —'}
          centerLabel={data.avgBpm !== null ? `Ø ${data.avgBpm} bpm` : undefined}
          rightLabel={data.maxBpm !== null ? `Max ${data.maxBpm}` : 'Max —'}
        />
      )}

      {sparkline.some((p) => p.value !== null) && (
        <View style={styles.sparkWrap}>
          <Text style={styles.microLabel}>7-TAGE RUHEPULS</Text>
          <SvgSparkline
            points={sparkline}
            color={FitnessColors.heartCoral}
            height={44}
            gradientId="rhrGrad"
          />
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 5. Schritte & Kalorien (2-Spalten-Bento + 7T Balken)
// ---------------------------------------------------------------------------

export function DashboardActivityBentoCard({
  data,
  stepsBars,
}: {
  data: ActivityViewData;
  stepsBars: SvgBarPoint[];
}) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.titleRow}>
          <View style={[styles.accentBar, { backgroundColor: FitnessColors.recoveryGreen }]} />
          <Text style={styles.cardTitle}>SCHRITTE &amp; KALORIEN</Text>
        </View>
        <Text style={styles.badgeMuted}>{data.badgeText}</Text>
      </View>

      <View style={styles.dualGrid}>
        <View style={styles.bentoTile}>
          <Text style={styles.microLabel}>SCHRITTE</Text>
          <Text
            style={[
              styles.mediumMetric,
              data.steps !== null ? { color: FitnessColors.recoveryGreen } : styles.mutedText,
            ]}>
            {data.steps !== null ? formatNumberDe(data.steps) : '—'}
          </Text>
          <ProgressGoalBar
            current={data.steps}
            target={data.stepsTarget}
            accentColor={FitnessColors.recoveryGreen}
          />
          {data.stepsTarget === null && (
            <Text style={styles.tinySub}>Kein Tagesziel hinterlegt</Text>
          )}
        </View>

        <View style={styles.bentoTile}>
          <Text style={styles.microLabel}>KALORIEN</Text>
          <View style={styles.valUnitRow}>
            <Text
              style={[
                styles.mediumMetric,
                data.calories !== null ? { color: FitnessColors.sleepAwake } : styles.mutedText,
              ]}>
              {data.calories !== null ? formatNumberDe(data.calories) : '—'}
            </Text>
            {data.calories !== null && <Text style={styles.unitSmall}>kcal</Text>}
          </View>
          <ProgressGoalBar
            current={data.calories}
            target={data.caloriesTarget}
            accentColor={FitnessColors.sleepAwake}
            unit="kcal"
          />
          {data.caloriesTarget === null && (
            <Text style={styles.tinySub}>Kein Tagesziel hinterlegt</Text>
          )}
        </View>
      </View>

      {stepsBars.some((p) => p.value !== null) && (
        <View style={styles.sparkWrap}>
          <Text style={styles.microLabel}>7-TAGE SCHRITTE</Text>
          <SvgMiniBarChart
            points={stepsBars}
            color={FitnessColors.recoveryGreen}
            height={52}
          />
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 6. VO2max & Trainingsbelastung (nur echte Werte, keine Schaetzung)
// ---------------------------------------------------------------------------

export function DashboardVo2LoadCard({
  vo2Max,
  vo2MaxDateLabel,
  vo2MaxDelta30d,
  vo2MaxSparkline,
  trainingLoad,
  fullRecoveryTimeRaw,
}: {
  vo2Max: number | null;
  vo2MaxDateLabel: string | null;
  vo2MaxDelta30d: number | null;
  vo2MaxSparkline: SvgSparklinePoint[];
  trainingLoad: number | null;
  fullRecoveryTimeRaw: string | null;
}) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.titleRow}>
          <View style={[styles.accentBar, { backgroundColor: FitnessColors.recoveryGreen }]} />
          <Text style={styles.cardTitle}>VO₂MAX &amp; BELASTUNG</Text>
        </View>
        <Text style={styles.badgeMuted}>AMAZFIT BALANCE 2</Text>
      </View>

      <View style={styles.dualGrid}>
        <View style={styles.bentoTile}>
          <Text style={styles.microLabel}>VO₂MAX</Text>
          <View style={styles.valUnitRow}>
            <Text
              style={[
                styles.bigMetric,
                vo2Max !== null ? { color: FitnessColors.recoveryGreen } : styles.mutedText,
              ]}>
              {vo2Max !== null ? vo2Max : '—'}
            </Text>
            {vo2Max !== null && <Text style={styles.unitSmall}>ml/kg</Text>}
          </View>
          <Text style={styles.tinySub}>
            {vo2Max !== null
              ? vo2MaxDelta30d !== null && vo2MaxDelta30d !== 0
                ? `30T: ${vo2MaxDelta30d > 0 ? '+' : ''}${vo2MaxDelta30d} · Stand ${vo2MaxDateLabel ?? ''}`
                : `Stand ${vo2MaxDateLabel ?? 'aktuell'}`
              : 'Nicht verfügbar'}
          </Text>
        </View>

        <View style={styles.bentoTile}>
          <Text style={styles.microLabel}>TRAINING LOAD</Text>
          <Text
            style={[
              styles.bigMetric,
              trainingLoad !== null ? { color: FitnessColors.trainingBlue } : styles.mutedText,
            ]}>
            {trainingLoad !== null ? trainingLoad : '—'}
          </Text>
          <Text style={styles.tinySub} numberOfLines={1}>
            {fullRecoveryTimeRaw !== null
              ? `Erholung (Roh): ${fullRecoveryTimeRaw}`
              : trainingLoad !== null
                ? 'Aktuelle Belastung'
                : 'Nicht verfügbar'}
          </Text>
        </View>
      </View>

      {vo2MaxSparkline.filter((p) => p.value !== null).length >= 2 && (
        <View style={styles.sparkWrap}>
          <Text style={styles.microLabel}>30-TAGE VO₂MAX-VERLAUF</Text>
          <SvgSparkline
            points={vo2MaxSparkline}
            color={FitnessColors.recoveryGreen}
            height={44}
            gradientId="vo2Grad"
          />
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 7. Wochenvergleich (nur bei genuegend echten Daten)
// ---------------------------------------------------------------------------

export function DashboardWeekComparisonCard({
  comparison,
}: {
  comparison: WeekOverWeekComparison;
}) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.titleRow}>
          <View style={[styles.accentBar, { backgroundColor: FitnessColors.recoveryYellow }]} />
          <Text style={styles.cardTitle}>WOCHENVERGLEICH</Text>
        </View>
        <Text style={styles.badgeMuted}>7T VS. VORWOCHE</Text>
      </View>

      {!comparison.hasEnoughData ? (
        <Text style={styles.mutedNote}>{comparison.missingHint}</Text>
      ) : (
        <View style={styles.compGrid}>
          {comparison.metrics.map((item) => {
            const deltaColor =
              item.sentiment === 'positive'
                ? FitnessColors.recoveryGreen
                : item.sentiment === 'negative'
                  ? FitnessColors.recoveryRed
                  : FitnessColors.textSecondary;
            const deltaBg =
              item.sentiment === 'positive'
                ? FitnessColors.recoveryGreenSoft
                : item.sentiment === 'negative'
                  ? FitnessColors.recoveryRedSoft
                  : FitnessColors.surfaceSubtle;

            return (
              <View key={item.key} style={styles.compTile}>
                <View style={styles.compTop}>
                  <Text style={styles.microLabel} numberOfLines={1}>
                    {item.label.toUpperCase()}
                  </Text>
                  <View style={[styles.deltaPill, { backgroundColor: deltaBg }]}>
                    <Text style={[styles.deltaPillText, { color: deltaColor }]}>
                      {item.deltaDisplay}
                    </Text>
                  </View>
                </View>
                <Text style={styles.compValue}>{item.currentDisplay}</Text>
                <Text style={styles.tinySub}>{item.previousDisplay}</Text>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  card: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.xl,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: FitnessSpacing.lg,
    gap: FitnessSpacing.md,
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
    letterSpacing: 1.4,
    color: FitnessColors.textPrimary,
  },
  badgeMuted: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  badgeAccent: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  headerAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  headerActionText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.recoveryGreen,
  },
  microLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: FitnessColors.textMuted,
  },
  bigMetric: {
    fontSize: 28,
    fontWeight: '900',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  mediumMetric: {
    fontSize: 22,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  kpiValue: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  unitSmall: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  valUnitRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  subCaption: {
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },
  tinySub: {
    fontSize: 10,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  mutedText: {
    color: FitnessColors.textMuted,
  },
  mutedNote: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textMuted,
  },
  divider: {
    height: 1,
    backgroundColor: FitnessColors.border,
  },
  vSep: {
    width: 1,
    height: 30,
    backgroundColor: FitnessColors.border,
  },
  sparkWrap: {
    gap: 6,
    paddingTop: 4,
  },
  pressed: {
    opacity: 0.76,
  },

  // Recovery Quick Card
  recoveryBody: {
    gap: 10,
  },
  recoveryMain: {
    gap: 3,
  },
  recoveryHeadline: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  recoverySub: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  safetyPill: {
    alignSelf: 'flex-start',
    backgroundColor: FitnessColors.recoveryRedSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  safetyPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.recoveryRed,
  },
  checkInRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  checkInMeta: {
    flex: 1,
    gap: 2,
  },
  checkInValue: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  checkInBtn: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  checkInBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },

  // Weekly Training
  kpiStrip4: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingVertical: 10,
    paddingHorizontal: 6,
  },
  kpiCol: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  latestActivityBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
    gap: 8,
  },
  latestHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  latestTitleWrap: {
    flex: 1,
    gap: 2,
  },
  latestName: {
    fontSize: 15,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  latestDate: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  latestRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sportPill: {
    backgroundColor: FitnessColors.trainingBlueSoft,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  sportPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  latestStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  latestStatText: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  dotSep: {
    fontSize: 12,
    color: FitnessColors.textMuted,
  },
  emptyLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    padding: 12,
  },
  emptyLinkText: {
    flex: 1,
    fontSize: 12,
    color: FitnessColors.textSecondary,
  },

  // Sleep
  sleepHeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sleepMain: {
    flex: 1,
    gap: 2,
  },
  sleepScoreBox: {
    alignItems: 'flex-end',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 2,
  },
  phasesWrap: {
    gap: 8,
  },
  phasesBar: {
    flexDirection: 'row',
    height: 9,
    borderRadius: FitnessRadius.pill,
    overflow: 'hidden',
    gap: 2,
  },
  phaseSeg: {
    height: '100%',
    borderRadius: 3,
  },
  phasesLegendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  phaseLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  phaseDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  phaseLegendText: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },

  // Vitals
  hrvBtn: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  hrvBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
  },
  triRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  triCol: {
    flex: 1,
    gap: 2,
  },

  // Bento Dual Grid
  dualGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  bentoTile: {
    flex: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
    gap: 4,
  },

  // Week Comparison
  compGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  compTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 12,
    gap: 4,
  },
  compTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  deltaPill: {
    borderRadius: FitnessRadius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  deltaPillText: {
    fontSize: 10,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  compValue: {
    fontSize: 18,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
}));
