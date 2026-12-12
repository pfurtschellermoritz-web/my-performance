import React from 'react';
import { Text, View } from 'react-native';

import {
  FitnessColors,
  FitnessRadius,
} from '@/constants/fitness-theme';
import type { RecentDaySummary } from '@/data/dashboard-viewmodel';

import { DashboardCard } from './dashboard-card';
import { createThemedStyles } from '@/context/theme-context';

interface RecentDaysCardProps {
  days: RecentDaySummary[];
  title?: string;
}

export function RecentDaysCard({ days, title = 'Erfasste Tage' }: RecentDaysCardProps) {
  const styles = useStyles();
  if (days.length === 0) return null;

  return (
    <DashboardCard
      title={title}
      accentColor={FitnessColors.recoveryGreen}
      badgeText={`${days.length} ${days.length === 1 ? 'TAG' : 'TAGE'}`}
      badgeColor={FitnessColors.recoveryGreen}
      badgeBackground={FitnessColors.recoveryGreenSoft}>
      {/* Spaltenüberschriften */}
      <View style={styles.tableHeader}>
        <Text style={[styles.colHeader, styles.colDate]}>DATUM</Text>
        <Text style={[styles.colHeader, styles.colSleep]}>SCHLAF</Text>
        <Text style={[styles.colHeader, styles.colNum]}>RHF</Text>
        <Text style={[styles.colHeader, styles.colNum]}>STR.</Text>
        <Text style={[styles.colHeader, styles.colNum]}>SPO2</Text>
        <Text style={[styles.colHeader, styles.colSteps]}>SCHR.</Text>
      </View>

      <View style={styles.rowsContainer}>
        {days.map((day, index) => {
          const isLatest = index === 0;
          return (
            <View
              key={day.dateIso}
              style={[styles.row, isLatest && styles.rowLatest]}>
              <View style={styles.colDate}>
                <Text style={[styles.dateText, isLatest && styles.dateTextLatest]}>
                  {day.weekdayShort} {day.dateLabel}
                </Text>
              </View>
              <Text style={[styles.cellText, styles.colSleep]} numberOfLines={1}>
                {day.sleepText}
              </Text>
              <Text style={[styles.cellText, styles.colNum]} numberOfLines={1}>
                {day.restingHrText}
              </Text>
              <Text style={[styles.cellText, styles.colNum]} numberOfLines={1}>
                {day.stressText}
              </Text>
              <Text style={[styles.cellText, styles.colNum]} numberOfLines={1}>
                {day.spo2Text}
              </Text>
              <Text style={[styles.cellText, styles.colSteps]} numberOfLines={1}>
                {day.stepsText}
              </Text>
            </View>
          );
        })}
      </View>
    </DashboardCard>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    marginBottom: 8,
  },
  colHeader: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: FitnessColors.textMuted,
  },
  rowsContainer: {
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FitnessColors.surfaceElevated,
    borderRadius: FitnessRadius.md,
    borderWidth: 1,
    borderColor: FitnessColors.border,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  rowLatest: {
    borderColor: FitnessColors.recoveryGreenBorder,
  },
  colDate: {
    width: 64,
  },
  colSleep: {
    flex: 1,
    textAlign: 'right',
  },
  colNum: {
    width: 40,
    textAlign: 'right',
  },
  colSteps: {
    width: 48,
    textAlign: 'right',
  },
  dateText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  dateTextLatest: {
    color: FitnessColors.recoveryGreen,
    fontWeight: '700',
  },
  cellText: {
    fontSize: 11,
    fontWeight: '600',
    color: FitnessColors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
}));
