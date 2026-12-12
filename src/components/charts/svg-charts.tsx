import React from 'react';
import { Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';

import { createThemedStyles, useAppTheme } from '@/context/theme-context';

export interface SvgProgressRingProps {
  size: number;
  strokeWidth: number;
  /** 0..1 fuer echten Fortschritt; null fuer leeren / neutralen Zustand (niemals 0 erzwingen). */
  progress: number | null;
  color: string;
  trackColor?: string;
  /** Gestrichelter Innenring fuer Platzhalter / unzureichende Daten. */
  isPlaceholder?: boolean;
  /** Zeigt den Ring voll geschlossen ohne Prozent-Anteil (z. B. Rohwert-Rahmen). */
  fullFrame?: boolean;
  children?: React.ReactNode;
}

/**
 * Hochaufloesender SVG-Fortschrittsring (react-native-svg).
 * Ersetzt CSS-Border-Rotationen durch gestochen scharfe, abgerundete Boegen.
 */
export function SvgProgressRing({
  size,
  strokeWidth,
  progress,
  color,
  trackColor,
  isPlaceholder = false,
  fullFrame = false,
  children,
}: SvgProgressRingProps) {
  const { colors, isDark } = useAppTheme();
  const styles = useStyles();
  const effectiveTrackColor = trackColor ?? colors.surfaceSubtle;
  const center = size / 2;
  const radius = Math.max(4, (size - strokeWidth) / 2);
  const circumference = 2 * Math.PI * radius;
  const clamped = progress !== null ? Math.max(0, Math.min(1, progress)) : 0;
  const hasArc = fullFrame || (progress !== null && clamped > 0);
  const effectiveProgress = fullFrame ? 1 : clamped;
  const strokeDashoffset = circumference * (1 - effectiveProgress);
  const innerRadius = Math.max(2, radius - strokeWidth / 2 - 4);
  const innerStroke = isPlaceholder
    ? isDark
      ? 'rgba(255, 255, 255, 0.14)'
      : 'rgba(15, 23, 42, 0.18)'
    : isDark
      ? 'rgba(255, 255, 255, 0.05)'
      : 'rgba(15, 23, 42, 0.07)';

  return (
    <View style={[styles.ringRoot, { width: size, height: size }]}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {/* Basis-Track */}
        <Circle
          cx={center}
          cy={center}
          r={radius}
          stroke={effectiveTrackColor}
          strokeWidth={strokeWidth}
          fill="none"
        />

        {/* Feiner Innenring */}
        <Circle
          cx={center}
          cy={center}
          r={innerRadius}
          stroke={innerStroke}
          strokeWidth={1}
          strokeDasharray={isPlaceholder ? '3 4' : undefined}
          fill="none"
        />

        {/* Aktiver Bogen (Start bei 12 Uhr -> -90 deg) */}
        {hasArc && (
          <Circle
            cx={center}
            cy={center}
            r={radius}
            stroke={color}
            strokeWidth={strokeWidth}
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap={fullFrame ? 'butt' : 'round'}
            fill="none"
            rotation={-90}
            origin={`${center}, ${center}`}
          />
        )}
      </Svg>

      {children ? <View style={styles.ringCenterOverlay}>{children}</View> : null}
    </View>
  );
}

export interface SvgSparklinePoint {
  key: string;
  label?: string;
  /** null = echte Datenluecke (bricht die Linie sauber auf, niemals 0!). */
  value: number | null;
  /**
   * Optionale kalenderproportionale X-Position im Bereich 0..1.
   * Falls nicht gesetzt, erfolgt gleichmaessige Verteilung nach Array-Index.
   */
  xPosition?: number;
}

export interface SvgSparklineProps {
  points: SvgSparklinePoint[];
  color: string;
  width?: number;
  height?: number;
  minScale?: number;
  maxScale?: number;
  showArea?: boolean;
  showDots?: boolean;
  /** Zeichnet eine Stufenlinie (horizontal -> vertikal) statt diagonaler Interpolation. */
  stepLine?: boolean;
  /** Zeigt Messpunkte auf allen gueltigen Beobachtungen (z. B. bei VO2max-Meilensteinen). */
  showAllDots?: boolean;
  gradientId?: string;
}

/**
 * Praezises SVG-Liniendiagramm mit sanfter Flaechenfuellung und echtem Luecken-Handling.
 */
export function SvgSparkline({
  points,
  color,
  width = 280,
  height = 56,
  minScale,
  maxScale,
  showArea = true,
  showDots = true,
  stepLine = false,
  showAllDots = false,
  gradientId = 'sparkGrad',
}: SvgSparklineProps) {
  const { isDark } = useAppTheme();
  const validValues = points
    .map((p) => p.value)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  if (validValues.length === 0) {
    return null;
  }

  const padX = 6;
  const padY = 8;
  const plotW = Math.max(1, width - padX * 2);
  const plotH = Math.max(1, height - padY * 2);

  const rawMin = Math.min(...validValues);
  const rawMax = Math.max(...validValues);
  const lower = minScale !== undefined ? Math.min(minScale, rawMin) : rawMin - Math.max(1, (rawMax - rawMin) * 0.15);
  const upper = maxScale !== undefined ? Math.max(maxScale, rawMax) : rawMax + Math.max(1, (rawMax - rawMin) * 0.15);
  const span = Math.max(0.001, upper - lower);

  const count = points.length;
  const getX = (idx: number, xPos?: number) => {
    if (typeof xPos === 'number' && Number.isFinite(xPos)) {
      const clampedPos = Math.max(0, Math.min(1, xPos));
      return padX + clampedPos * plotW;
    }
    return count <= 1 ? padX + plotW / 2 : padX + (idx / (count - 1)) * plotW;
  };
  const getY = (val: number) => padY + plotH - ((val - lower) / span) * plotH;

  // Segmente bei null-Werten sauber trennen (keine kuenstliche Interpolation ueber Luecken)
  const segments: { x: number; y: number; isLast: boolean }[][] = [];
  let currentSeg: { x: number; y: number; isLast: boolean }[] = [];
  let lastValidIdx = -1;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].value !== null) {
      lastValidIdx = i;
      break;
    }
  }

  points.forEach((pt, idx) => {
    if (pt.value === null || !Number.isFinite(pt.value)) {
      if (currentSeg.length > 0) {
        segments.push(currentSeg);
        currentSeg = [];
      }
      return;
    }
    currentSeg.push({
      x: getX(idx, pt.xPosition),
      y: getY(pt.value),
      isLast: idx === lastValidIdx,
    });
  });
  if (currentSeg.length > 0) {
    segments.push(currentSeg);
  }

  const baselineY = padY + plotH;

  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      <Defs>
        <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <Stop offset="100%" stopColor={color} stopOpacity="0.01" />
        </LinearGradient>
      </Defs>

      {/* Dezente Referenzlinien */}
      <Line
        x1={padX}
        y1={padY}
        x2={width - padX}
        y2={padY}
        stroke={isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.08)'}
        strokeWidth={1}
      />
      <Line
        x1={padX}
        y1={padY + plotH / 2}
        x2={width - padX}
        y2={padY + plotH / 2}
        stroke={isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.06)'}
        strokeWidth={1}
      />
      <Line
        x1={padX}
        y1={baselineY}
        x2={width - padX}
        y2={baselineY}
        stroke={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.10)'}
        strokeWidth={1}
      />

      {segments.map((seg, segIdx) => {
        if (seg.length === 1) {
          return (
            <Circle
              key={`pt-${segIdx}`}
              cx={seg[0].x}
              cy={seg[0].y}
              r={seg[0].isLast ? 4 : 3}
              fill={color}
            />
          );
        }

        const linePath = stepLine
          ? seg
              .map((p, i) => {
                if (i === 0) return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
                const prev = seg[i - 1];
                return `L ${p.x.toFixed(1)} ${prev.y.toFixed(1)} L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
              })
              .join(' ')
          : seg
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
              .join(' ');
        const areaPath = `${linePath} L ${seg[seg.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${seg[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`;

        return (
          <React.Fragment key={`seg-${segIdx}`}>
            {showArea && <Path d={areaPath} fill={`url(#${gradientId})`} />}
            <Path
              d={linePath}
              stroke={color}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
            {showDots &&
              seg.map((p, i) =>
                p.isLast ? (
                  <React.Fragment key={`dot-${segIdx}-${i}`}>
                    <Circle cx={p.x} cy={p.y} r={5.5} fill={color} fillOpacity={0.25} />
                    <Circle cx={p.x} cy={p.y} r={3} fill={color} />
                  </React.Fragment>
                ) : showAllDots ? (
                  <Circle key={`dot-${segIdx}-${i}`} cx={p.x} cy={p.y} r={3} fill={color} />
                ) : null
              )}
          </React.Fragment>
        );
      })}
    </Svg>
  );
}

export interface SvgBarPoint {
  key: string;
  label: string;
  /** null = fehlender Wert (kein Balken, niemals 0!) */
  value: number | null;
  isHighlight?: boolean;
}

export interface SvgMiniBarChartProps {
  points: SvgBarPoint[];
  color: string;
  height?: number;
  minScale?: number;
  maxScale?: number;
}

/**
 * Kompaktes SVG-Balkendiagramm (z. B. 7-Tage-Schritte oder Wochenaktivitaet).
 */
export function SvgMiniBarChart({
  points,
  color,
  height = 58,
  minScale = 0,
  maxScale,
}: SvgMiniBarChartProps) {
  const { isDark } = useAppTheme();
  const styles = useStyles();
  if (points.length === 0) return null;

  const validValues = points
    .map((p) => p.value)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const dataMax = validValues.length > 0 ? Math.max(...validValues) : 1;
  const upper = maxScale !== undefined ? Math.max(maxScale, dataMax) : Math.max(dataMax, minScale + 1);
  const span = Math.max(1, upper - minScale);

  const viewW = 280;
  const chartH = height - 18;
  const gap = 8;
  const barW = Math.max(8, (viewW - gap * (points.length - 1)) / points.length);

  return (
    <View style={styles.barChartWrap}>
      <Svg width="100%" height={chartH} viewBox={`0 0 ${viewW} ${chartH}`} preserveAspectRatio="none">
        <Line
          x1={0}
          y1={chartH - 1}
          x2={viewW}
          y2={chartH - 1}
          stroke={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.10)'}
          strokeWidth={1}
        />
        {points.map((pt, idx) => {
          const x = idx * (barW + gap);
          if (pt.value === null || !Number.isFinite(pt.value) || pt.value <= 0) {
            return (
              <Rect
                key={pt.key}
                x={x}
                y={chartH - 3}
                width={barW}
                height={2}
                rx={1}
                fill={isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.12)'}
              />
            );
          }

          const ratio = Math.max(0, Math.min(1, (pt.value - minScale) / span));
          const barH = Math.max(5, ratio * (chartH - 4));
          const y = chartH - barH;
          return (
            <Rect
              key={pt.key}
              x={x}
              y={y}
              width={barW}
              height={barH}
              rx={4}
              fill={color}
              fillOpacity={pt.isHighlight ? 1 : 0.42}
            />
          );
        })}
      </Svg>

      <View style={styles.barLabelsRow}>
        {points.map((pt) => (
          <Text
            key={`lbl-${pt.key}`}
            style={[styles.barLabel, pt.isHighlight && styles.barLabelHighlight]}
            numberOfLines={1}>
            {pt.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  ringRoot: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  ringCenterOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  barChartWrap: {
    gap: 5,
  },
  barLabelsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  barLabel: {
    flex: 1,
    textAlign: 'center',
    fontSize: 9,
    fontWeight: '600',
    color: FitnessColors.textMuted,
  },
  barLabelHighlight: {
    color: FitnessColors.textPrimary,
    fontWeight: '700',
  },
}));
