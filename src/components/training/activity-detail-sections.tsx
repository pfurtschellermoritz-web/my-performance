import React from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import { DashboardCard } from '@/components/dashboard/dashboard-card';
import {
  FitnessColors,
  FitnessRadius,
} from '@/constants/fitness-theme';
import type {
  HrZonesSectionViewModel,
  RouteMapViewModel,
  SplitsSectionViewModel,
} from '@/data/activity-detail-viewmodel';
import { createThemedStyles, useAppTheme } from '@/context/theme-context';

export function ActivityRouteMapCard({ routeMap }: { routeMap: RouteMapViewModel }) {
  const { isDark } = useAppTheme();
  const styles = useStyles();
  const mapBg = isDark ? '#070B0E' : '#F1F5F9';
  const gridStroke = isDark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.08)';
  const badgeColor =
    routeMap.mode === 'route'
      ? FitnessColors.recoveryGreen
      : routeMap.mode === 'coords_only'
        ? FitnessColors.recoveryYellow
        : FitnessColors.textMuted;
  const badgeBg =
    routeMap.mode === 'route'
      ? FitnessColors.recoveryGreenSoft
      : routeMap.mode === 'coords_only'
        ? FitnessColors.recoveryYellowSoft
        : FitnessColors.surfaceElevated;

  return (
    <DashboardCard
      title="GPS-Laufkarte"
      accentColor={FitnessColors.recoveryGreen}
      badgeText={routeMap.badgeText}
      badgeColor={badgeColor}
      badgeBackground={badgeBg}>
      {routeMap.mode === 'route' && routeMap.pathD ? (
        <View style={styles.mapWrap}>
          <View style={styles.svgCanvasBox}>
            <Svg
              width="100%"
              height={routeMap.svgHeight}
              viewBox={`0 0 ${routeMap.svgWidth} ${routeMap.svgHeight}`}
              preserveAspectRatio="xMidYMid meet">
              <Rect
                x={0}
                y={0}
                width={routeMap.svgWidth}
                height={routeMap.svgHeight}
                rx={12}
                fill={mapBg}
              />
              {/* Dezentes Koordinatenraster */}
              {[0.25, 0.5, 0.75].map((ratio) => (
                <Line
                  key={`h-${ratio}`}
                  x1={10}
                  y1={routeMap.svgHeight * ratio}
                  x2={routeMap.svgWidth - 10}
                  y2={routeMap.svgHeight * ratio}
                  stroke={gridStroke}
                  strokeWidth={1}
                />
              ))}
              {[0.25, 0.5, 0.75].map((ratio) => (
                <Line
                  key={`v-${ratio}`}
                  x1={routeMap.svgWidth * ratio}
                  y1={10}
                  x2={routeMap.svgWidth * ratio}
                  y2={routeMap.svgHeight - 10}
                  stroke={gridStroke}
                  strokeWidth={1}
                />
              ))}

              {/* Gruener Glow-Pfad */}
              <Path
                d={routeMap.pathD}
                stroke={FitnessColors.recoveryGreen}
                strokeOpacity={0.22}
                strokeWidth={7}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
              {/* Haupt-Streckenpfad */}
              <Path
                d={routeMap.pathD}
                stroke={FitnessColors.recoveryGreen}
                strokeWidth={2.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />

              {/* Startpunkt (Gruen) */}
              {routeMap.startPoint && (
                <>
                  <Circle
                    cx={routeMap.startPoint.x}
                    cy={routeMap.startPoint.y}
                    r={7}
                    fill={FitnessColors.recoveryGreen}
                    fillOpacity={0.28}
                  />
                  <Circle
                    cx={routeMap.startPoint.x}
                    cy={routeMap.startPoint.y}
                    r={4}
                    fill={FitnessColors.recoveryGreen}
                    stroke={mapBg}
                    strokeWidth={1.5}
                  />
                </>
              )}

              {/* Zielpunkt (Koralle / Weiss) */}
              {routeMap.endPoint && (
                <>
                  <Circle
                    cx={routeMap.endPoint.x}
                    cy={routeMap.endPoint.y}
                    r={7}
                    fill={FitnessColors.heartCoral}
                    fillOpacity={0.28}
                  />
                  <Circle
                    cx={routeMap.endPoint.x}
                    cy={routeMap.endPoint.y}
                    r={4}
                    fill={FitnessColors.heartCoral}
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                  />
                </>
              )}
            </Svg>
          </View>

          <View style={styles.mapLegendRow}>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: FitnessColors.recoveryGreen }]} />
              <Text style={styles.legendText}>Start</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: FitnessColors.heartCoral }]} />
              <Text style={styles.legendText}>Ziel</Text>
            </View>
            <Text style={styles.legendMeta}>{routeMap.pointCount} GPS-Punkte</Text>
          </View>
        </View>
      ) : (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>{routeMap.emptyTitle}</Text>
          <Text style={styles.emptyDesc}>{routeMap.emptyMessage}</Text>
          {routeMap.mode === 'coords_only' && (routeMap.startCoordText || routeMap.endCoordText) && (
            <View style={styles.coordMetaBox}>
              {routeMap.startCoordText && (
                <Text style={styles.coordText}>Start: {routeMap.startCoordText}</Text>
              )}
              {routeMap.endCoordText && (
                <Text style={styles.coordText}>Ziel: {routeMap.endCoordText}</Text>
              )}
            </View>
          )}
        </View>
      )}
    </DashboardCard>
  );
}

export function ActivitySplitsCard({ splits }: { splits: SplitsSectionViewModel }) {
  const styles = useStyles();
  return (
    <DashboardCard
      title="Kilometer-Splits"
      accentColor={FitnessColors.trainingBlue}
      badgeText={
        splits.hasSplits
          ? `${splits.rows.length} ${splits.rows.length === 1 ? 'ABSCHNITT' : 'ABSCHNITTE'}`
          : 'KEINE SPLITS'
      }
      badgeColor={splits.hasSplits ? FitnessColors.trainingBlue : FitnessColors.textMuted}
      badgeBackground={
        splits.hasSplits ? FitnessColors.trainingBlueSoft : FitnessColors.surfaceElevated
      }>
      {!splits.hasSplits ? (
        <Text style={styles.emptyDesc}>{splits.emptyMessage}</Text>
      ) : (
        <View style={styles.splitsWrap}>
          {splits.fastestSplitNumber !== null && splits.fastestPaceText && (
            <View style={styles.fastestBanner}>
              <Text style={styles.fastestBannerLabel}>SCHNELLSTER KILOMETER</Text>
              <Text style={styles.fastestBannerValue}>
                KM {splits.fastestSplitNumber} · {splits.fastestPaceText}
              </Text>
            </View>
          )}

          {/* Tabellenkopf */}
          <View style={styles.splitHeaderRow}>
            <Text style={[styles.splitColHeader, styles.colKm]}>KM</Text>
            <Text style={[styles.splitColHeader, styles.colPace]}>PACE</Text>
            <Text style={[styles.splitColHeader, styles.colTime]}>ZEIT</Text>
            <Text style={[styles.splitColHeader, styles.colElev]}>Δ HM</Text>
            <Text style={[styles.splitColHeader, styles.colHr]}>Ø HF</Text>
          </View>

          {splits.rows.map((row) => (
            <View
              key={`split-${row.split}`}
              style={[styles.splitRowCard, row.isFastest && styles.splitRowFastest]}>
              <View style={styles.splitRowTop}>
                <Text
                  style={[
                    styles.splitCellBold,
                    styles.colKm,
                    row.isFastest && { color: FitnessColors.recoveryGreen },
                  ]}
                  numberOfLines={1}>
                  {row.label}
                </Text>
                <Text
                  style={[
                    styles.splitCellBold,
                    styles.colPace,
                    row.isFastest && { color: FitnessColors.recoveryGreen },
                    row.paceText === '—' && styles.muted,
                  ]}
                  numberOfLines={1}>
                  {row.paceText.replace(' min/km', '')}
                </Text>
                <Text
                  style={[
                    styles.splitCell,
                    styles.colTime,
                    row.movingTimeText === '—' && styles.muted,
                  ]}
                  numberOfLines={1}>
                  {row.movingTimeText.replace(' Min.', '')}
                </Text>
                <Text
                  style={[
                    styles.splitCell,
                    styles.colElev,
                    row.elevationText === '—' && styles.muted,
                  ]}
                  numberOfLines={1}>
                  {row.elevationText}
                </Text>
                <Text
                  style={[
                    styles.splitCell,
                    styles.colHr,
                    row.avgHrText === '—' && styles.muted,
                  ]}
                  numberOfLines={1}>
                  {row.avgHrText.replace(' bpm', '')}
                </Text>
              </View>

              {row.barWidthPct > 0 && (
                <View style={styles.splitBarTrack}>
                  <View
                    style={[
                      styles.splitBarFill,
                      {
                        width: `${row.barWidthPct}%`,
                        backgroundColor: row.isFastest
                          ? FitnessColors.recoveryGreen
                          : FitnessColors.trainingBlue,
                      },
                    ]}
                  />
                </View>
              )}
            </View>
          ))}

          <Text style={styles.footnote}>
            Pace und Abschnittsdauer basieren auf der reinen Bewegungszeit (Strava splits_metric).
            Einheiten: Pace in min/km, Ø HF in bpm.
          </Text>
        </View>
      )}
    </DashboardCard>
  );
}

export function ActivityHrZonesCard({ hrZones }: { hrZones: HrZonesSectionViewModel }) {
  const styles = useStyles();
  return (
    <DashboardCard
      title="Herzfrequenzzonen"
      accentColor={FitnessColors.heartCoral}
      badgeText={hrZones.badgeText}
      badgeColor={hrZones.hasZones ? FitnessColors.heartCoral : FitnessColors.textMuted}
      badgeBackground={
        hrZones.hasZones ? FitnessColors.heartCoralSoft : FitnessColors.surfaceElevated
      }>
      {!hrZones.hasZones ? (
        <Text style={styles.emptyDesc}>{hrZones.emptyMessage}</Text>
      ) : (
        <View style={styles.zonesWrap}>
          {(hrZones.subtitleText || hrZones.totalTimeText) && (
            <View style={styles.zonesMetaRow}>
              <Text style={styles.zonesMetaText}>{hrZones.subtitleText ?? 'Strava HF-Zonen'}</Text>
              {hrZones.totalTimeText && (
                <Text style={styles.zonesTotalText}>Gesamt: {hrZones.totalTimeText}</Text>
              )}
            </View>
          )}

          {hrZones.zones.map((z) => (
            <View key={`zone-${z.zone}`} style={styles.zoneRow}>
              <View style={styles.zoneTopRow}>
                <View style={styles.zoneLabelGroup}>
                  <View style={[styles.zoneDot, { backgroundColor: z.color }]} />
                  <Text style={styles.zoneTitle}>{z.zoneLabel}</Text>
                  <Text style={styles.zoneBpm}>{z.bpmRangeText}</Text>
                </View>
                <View style={styles.zoneValueGroup}>
                  <Text style={styles.zoneTime}>{z.timeText.replace(' Min.', '')}</Text>
                  <Text style={[styles.zonePct, { color: z.color }]}>{z.pctText}</Text>
                </View>
              </View>

              <View style={styles.zoneBarTrack}>
                {z.barWidthPct > 0 && (
                  <View
                    style={[
                      styles.zoneBarFill,
                      {
                        width: `${z.barWidthPct}%`,
                        backgroundColor: z.color,
                      },
                    ]}
                  />
                )}
              </View>
            </View>
          ))}
        </View>
      )}
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors, isDark) => ({
  mapWrap: {
    gap: 10,
  },
  svgCanvasBox: {
    borderRadius: FitnessRadius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: FitnessColors.border,
    backgroundColor: '#070B0E',
  },
  mapLegendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 2,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
  },
  legendMeta: {
    marginLeft: 'auto',
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  emptyBox: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    padding: 13,
    gap: 5,
  },
  emptyTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: FitnessColors.textPrimary,
  },
  emptyDesc: {
    fontSize: 12,
    lineHeight: 18,
    color: FitnessColors.textSecondary,
  },
  coordMetaBox: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.border,
    gap: 2,
  },
  coordText: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  splitsWrap: {
    gap: 7,
  },
  fastestBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: FitnessColors.recoveryGreenSoft,
    borderWidth: 1,
    borderColor: FitnessColors.recoveryGreenBorder,
    borderRadius: FitnessRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 4,
  },
  fastestBannerLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: FitnessColors.recoveryGreen,
  },
  fastestBannerValue: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  splitHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingBottom: 2,
  },
  splitColHeader: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  splitRowCard: {
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.sm,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  splitRowFastest: {
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  splitRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  splitCellBold: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  splitCell: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  colKm: {
    width: '21%',
  },
  colPace: {
    width: '21%',
  },
  colTime: {
    width: '21%',
  },
  colElev: {
    width: '19%',
    textAlign: 'right',
  },
  colHr: {
    width: '18%',
    textAlign: 'right',
  },
  splitBarTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.10)',
    overflow: 'hidden',
  },
  splitBarFill: {
    height: '100%',
    borderRadius: 2,
  },
  footnote: {
    marginTop: 4,
    fontSize: 11,
    lineHeight: 16,
    color: FitnessColors.textMuted,
  },
  zonesWrap: {
    gap: 10,
  },
  zonesMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  zonesMetaText: {
    fontSize: 11,
    color: FitnessColors.textSecondary,
  },
  zonesTotalText: {
    fontSize: 11,
    fontWeight: '700',
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  zoneRow: {
    gap: 5,
  },
  zoneTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  zoneLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  zoneDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  zoneTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: FitnessColors.textPrimary,
  },
  zoneBpm: {
    fontSize: 11,
    color: FitnessColors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  zoneValueGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  zoneTime: {
    fontSize: 12,
    fontWeight: '700',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  zonePct: {
    fontSize: 12,
    fontWeight: '800',
    minWidth: 44,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  zoneBarTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.10)',
    overflow: 'hidden',
  },
  zoneBarFill: {
    height: '100%',
    borderRadius: 4,
  },
  muted: {
    color: FitnessColors.textMuted,
  },
}));
