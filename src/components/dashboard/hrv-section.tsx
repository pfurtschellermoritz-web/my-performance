import { SymbolView } from 'expo-symbols';
import React, { useMemo, useState } from 'react';
import {
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
  FitnessSpacing,
} from '@/constants/fitness-theme';
import {
  buildHrvTrendSummary,
  calculatePersonalHrvBaseline,
  formatHrvMs,
  getRepresentativeKindLabel,
  resolveDailyHrvRecords,
  type HrvDataset,
  type HrvTrendWindowDays,
} from '@/services/hrv-analytics';
import { getTodayIsoVienna } from '@/services/strava';

import { MetricBarChart, type ChartDataPoint } from './metric-charts';
import { createThemedStyles } from '@/context/theme-context';

interface HrvSectionProps {
  dataset: HrvDataset;
  isDemoMode: boolean;
  demoValueText?: string;
  demoNote?: string;
  migrationPending?: boolean;
  onOpenModal: (mode?: 'daily' | 'measurements', dateIso?: string) => void;
}

function formatShortGermanDate(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}.${parts[1]}.`;
}

export function HrvSection({
  dataset,
  isDemoMode,
  demoValueText,
  demoNote,
  migrationPending = false,
  onOpenModal,
}: HrvSectionProps) {
  const styles = useStyles();
  const [trendWindow, setTrendWindow] = useState<HrvTrendWindowDays>(7);
  const { width } = useWindowDimensions();
  const maxVisibleBars = width < 400 ? 7 : 10;
  const todayIso = getTodayIsoVienna();

  const resolvedDays = useMemo(() => resolveDailyHrvRecords(dataset), [dataset]);
  const latestDay = resolvedDays[0] ?? null;

  // Konsistente Baseline-Berechnung mit recovery-engine.ts:
  // - Fuer den Aufbau-Fortschritt (heutiger Stand) zaehlen alle gueltigen Vortage streng vor todayIso.
  // - Fuer den Delta-Vergleich eines aelteren latestDay bleibt latestDay selbst aus seiner eigenen Vergleichs-Baseline ausgeschlossen.
  const todayBaseline = useMemo(
    () =>
      calculatePersonalHrvBaseline(
        resolvedDays,
        todayIso,
        latestDay?.metricDate === todayIso ? latestDay.representativeMs : null
      ),
    [resolvedDays, latestDay, todayIso]
  );

  const baseline = useMemo(() => {
    if (todayBaseline.status === 'building') {
      return todayBaseline;
    }
    if (latestDay && latestDay.metricDate < todayIso) {
      return calculatePersonalHrvBaseline(
        resolvedDays,
        latestDay.metricDate,
        latestDay.representativeMs
      );
    }
    return todayBaseline;
  }, [todayBaseline, resolvedDays, latestDay, todayIso]);

  const trendSummary = useMemo(
    () => buildHrvTrendSummary(resolvedDays, trendWindow, todayIso),
    [resolvedDays, trendWindow, todayIso]
  );

  const chartPoints: ChartDataPoint[] = useMemo(() => {
    // Responsives Balkenlimit, damit Datumslabels auch auf kleinen iPhones (375px) sauber lesbar bleiben
    const sliced =
      trendSummary.points.length > maxVisibleBars
        ? trendSummary.points.slice(trendSummary.points.length - maxVisibleBars)
        : trendSummary.points;

    return sliced.map((pt, idx) => ({
      key: `hrv-${pt.metricDate}`,
      label: formatShortGermanDate(pt.metricDate),
      value: pt.valueMs,
      displayValue: formatHrvMs(pt.valueMs),
      color: FitnessColors.recoveryGreen,
      isLatest: idx === sliced.length - 1,
    }));
  }, [trendSummary.points, maxVisibleBars]);

  const deltaColor =
    baseline.direction === 'above'
      ? FitnessColors.recoveryGreen
      : baseline.direction === 'below'
        ? FitnessColors.recoveryYellow
        : FitnessColors.textSecondary;

  const deltaText =
    baseline.deltaMs !== null && baseline.deltaPct !== null
      ? `${baseline.deltaMs > 0 ? '+' : ''}${formatHrvMs(baseline.deltaMs)} ms (${
          baseline.deltaPct > 0 ? '+' : ''
        }${baseline.deltaPct} %)`
      : '—';

  const baselineProgressPct = Math.min(
    100,
    Math.round((baseline.daysCollected / Math.max(1, baseline.daysRequired)) * 100)
  );

  return (
    <View style={styles.container}>
      {/* HRV Header + Gut sichtbarer Button "HRV erfassen" */}
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>HRV (RMSSD)</Text>
          <View style={styles.manualPill}>
            <Text style={styles.manualPillText}>
              {isDemoMode ? 'DEMO' : 'MANUELL'}
            </Text>
          </View>
        </View>

        <Pressable
          onPress={() => onOpenModal('daily', latestDay?.metricDate ?? todayIso)}
          accessibilityRole="button"
          accessibilityLabel="HRV erfassen"
          style={({ pressed }) => [styles.captureBtn, pressed && styles.pressed]}>
          <SymbolView
            name={{ ios: 'plus', android: 'add', web: 'add' }}
            size={12}
            tintColor={FitnessColors.background}
          />
          <Text style={styles.captureBtnText}>HRV erfassen</Text>
        </Pressable>
      </View>

      {isDemoMode && !latestDay ? (
        <View style={styles.demoBox}>
          <View style={styles.heroValueRow}>
            <Text style={styles.heroValue}>{demoValueText ?? '—'}</Text>
            <Text style={styles.heroUnit}>ms</Text>
          </View>
          <Text style={styles.subText}>
            {demoNote ?? 'Demo-Wert – melde dich an, um deine echte HRV zu erfassen.'}
          </Text>
        </View>
      ) : !latestDay ? (
        <Pressable
          onPress={() => onOpenModal('daily', todayIso)}
          style={({ pressed }) => [styles.emptyBox, pressed && styles.pressed]}>
          <Text style={styles.emptyTitle}>Noch keine HRV-Daten erfasst</Text>
          <Text style={styles.emptySub}>
            Erfasse deinen täglichen RMSSD-Wert (z. B. aus Zepp/Amazfit) oder mehrere
            Einzelmessungen mit Uhrzeit. Ab 14 Messtagen wird automatisch deine persönliche
            Baseline berechnet.
          </Text>
          {migrationPending && (
            <Text style={styles.migrationHint}>
              Hinweis: SQL-Migration 20261201220000_create_hrv_module.sql noch lokal ausstehend.
            </Text>
          )}
        </Pressable>
      ) : (
        <>
          {/* Hauptkennzahlen: Letzter HRV-Wert & Persönliche Baseline */}
          <Pressable
            onPress={() =>
              onOpenModal(
                latestDay.representativeKind === 'measurements_median'
                  ? 'measurements'
                  : 'daily',
                latestDay.metricDate
              )
            }
            style={({ pressed }) => [styles.metricsPanel, pressed && styles.pressed]}>
            <View style={styles.metricCol}>
              <Text style={styles.microLabel}>
                LETZTER WERT · {formatShortGermanDate(latestDay.metricDate)}
              </Text>
              <View style={styles.heroValueRow}>
                <Text style={styles.heroValue}>
                  {formatHrvMs(latestDay.representativeMs)}
                </Text>
                <Text style={styles.heroUnit}>ms</Text>
              </View>
              <Text style={styles.metaText} numberOfLines={1}>
                {getRepresentativeKindLabel(latestDay.representativeKind)}
              </Text>
              <Text style={styles.sourceText} numberOfLines={1}>
                Quelle: {latestDay.source}
              </Text>
            </View>

            <View style={styles.verticalDivider} />

            <View style={styles.metricCol}>
              <Text style={styles.microLabel}>PERSÖNLICHE BASELINE</Text>
              {baseline.status === 'ready' && baseline.baselineMs !== null ? (
                <>
                  <View style={styles.heroValueRow}>
                    <Text style={styles.baselineValue}>
                      {formatHrvMs(baseline.baselineMs)}
                    </Text>
                    <Text style={styles.heroUnit}>ms</Text>
                  </View>
                  <Text style={[styles.deltaText, { color: deltaColor }]} numberOfLines={1}>
                    {deltaText}
                  </Text>
                  <Text style={styles.sourceText} numberOfLines={1}>
                    30T-Median ({baseline.daysCollected} Tage)
                  </Text>
                </>
              ) : (
                <>
                  <Text style={styles.buildingTitle}>Wird aufgebaut</Text>
                  <Text style={styles.buildingCount}>
                    {baseline.daysCollected} / {baseline.daysRequired} Tage
                  </Text>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${Math.max(6, baselineProgressPct)}%` },
                      ]}
                    />
                  </View>
                </>
              )}
            </View>
          </Pressable>

          {/* 7 / 30 / 90 Tage Verlaufs-Umschalter + Diagramm */}
          <View style={styles.trendHeaderRow}>
            <Text style={styles.microLabel}>HRV-VERLAUF</Text>
            <View style={styles.windowPills}>
              {([7, 30, 90] as HrvTrendWindowDays[]).map((w) => {
                const active = trendWindow === w;
                return (
                  <Pressable
                    key={w}
                    onPress={() => setTrendWindow(w)}
                    style={[styles.windowPill, active && styles.windowPillActive]}>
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

          <MetricBarChart
            title={`${trendWindow}-TAGE HRV (RMSSD)`}
            subtitle={
              trendSummary.medianMs !== null
                ? `Median ${formatHrvMs(trendSummary.medianMs)} ms · ${trendSummary.trackedDays} ${
                    trendSummary.trackedDays === 1 ? 'Tag' : 'Tage'
                  }`
                : '0 Tage'
            }
            points={chartPoints}
            accentColor={FitnessColors.recoveryGreen}
            minScale={0}
            emptyNote={`Keine HRV-Einträge in den letzten ${trendWindow} Tagen.`}
            singleDayNote="1 Messtag erfasst – fehlende Tage werden niemals als 0 dargestellt."
          />

          {/* Einzelmessungen mit Uhrzeit (chronologisch) */}
          {latestDay.measurements.length > 0 && (
            <View style={styles.measurementsBlock}>
              <View style={styles.measurementsHeader}>
                <Text style={styles.microLabel}>
                  EINZELMESSUNGEN AM {formatShortGermanDate(latestDay.metricDate)} (
                  {latestDay.measurements.length})
                </Text>
                <Pressable
                  onPress={() => onOpenModal('measurements', latestDay.metricDate)}>
                  <Text style={styles.editAllLink}>Bearbeiten</Text>
                </Pressable>
              </View>

              {latestDay.representativeKind === 'daily_entry_with_measurements' &&
                latestDay.measurementsMedianMs !== null && (
                  <Text style={styles.precedenceNote}>
                    Tageswert ({formatHrvMs(latestDay.representativeMs)} ms) hat Vorrang ·
                    Einzelmessungs-Median: {formatHrvMs(latestDay.measurementsMedianMs)} ms
                  </Text>
                )}

              <View style={styles.measurementsList}>
                {latestDay.measurements.map((m) => (
                  <View key={m.id} style={styles.measurementRow}>
                    <Text style={styles.measurementTime}>{m.measured_time}</Text>
                    <Text style={styles.measurementValue}>
                      {formatHrvMs(m.rmssd_ms)} ms
                    </Text>
                    <Text style={styles.measurementSource} numberOfLines={1}>
                      {m.source}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  container: {
    marginTop: FitnessSpacing.lg,
    paddingTop: FitnessSpacing.lg,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: FitnessSpacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    color: FitnessColors.textPrimary,
  },
  manualPill: {
    backgroundColor: FitnessColors.surfaceSubtle,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: FitnessRadius.pill,
  },
  manualPillText: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textSecondary,
  },
  captureBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: FitnessColors.recoveryGreen,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: FitnessRadius.pill,
  },
  captureBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: FitnessColors.background,
  },
  pressed: {
    opacity: 0.78,
  },
  demoBox: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 4,
  },
  emptyBox: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    padding: 14,
    gap: 5,
  },
  emptyTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  emptySub: {
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textSecondary,
  },
  migrationHint: {
    fontSize: 10,
    color: FitnessColors.recoveryYellow,
    marginTop: 2,
  },
  metricsPanel: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.lg,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  metricCol: {
    flex: 1,
    gap: 3,
  },
  verticalDivider: {
    width: 1,
    height: 58,
    backgroundColor: FitnessColors.border,
    marginHorizontal: 12,
  },
  microLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: FitnessColors.textMuted,
  },
  heroValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  heroValue: {
    fontSize: 32,
    fontWeight: '800',
    color: FitnessColors.recoveryGreen,
    letterSpacing: -0.9,
    fontVariant: ['tabular-nums'],
  },
  baselineValue: {
    fontSize: 28,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
  },
  heroUnit: {
    fontSize: 13,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  metaText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
  },
  sourceText: {
    fontSize: 10,
    color: FitnessColors.textMuted,
  },
  deltaText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  buildingTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
    marginTop: 2,
  },
  buildingCount: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 5,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surfaceSubtle,
    overflow: 'hidden',
    marginTop: 4,
  },
  progressFill: {
    height: '100%',
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.recoveryGreen,
  },
  trendHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: -10,
  },
  windowPills: {
    flexDirection: 'row',
    gap: 4,
  },
  windowPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: FitnessRadius.pill,
    backgroundColor: FitnessColors.surface,
  },
  windowPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
  },
  windowPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: FitnessColors.textMuted,
  },
  windowPillTextActive: {
    color: FitnessColors.recoveryGreen,
  },
  measurementsBlock: {
    backgroundColor: FitnessColors.surface,
    borderRadius: FitnessRadius.md,
    padding: 12,
    gap: 8,
  },
  measurementsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  editAllLink: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.trainingBlue,
  },
  precedenceNote: {
    fontSize: 10,
    color: FitnessColors.textMuted,
  },
  measurementsList: {
    gap: 6,
  },
  measurementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  measurementTime: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
    width: 44,
  },
  measurementValue: {
    fontSize: 13,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
    width: 64,
  },
  measurementSource: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    flex: 1,
    textAlign: 'right',
  },
  subText: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
  },
}));
