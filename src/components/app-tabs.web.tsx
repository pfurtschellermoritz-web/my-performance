import {
  Tabs,
  TabList,
  TabTrigger,
  TabSlot,
  type TabTriggerSlotProps,
  type TabListProps,
} from 'expo-router/ui';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FitnessColors, FitnessRadius, FitnessSpacing } from '@/constants/fitness-theme';

export default function AppTabs() {
  return (
    <Tabs>
      <TabSlot style={{ height: '100%' }} />
      <TabList asChild>
        <WebTabBar>
          <TabTrigger name="index" href="/" asChild>
            <WebTabButton>Dashboard</WebTabButton>
          </TabTrigger>
          <TabTrigger name="recovery" href="/recovery" asChild>
            <WebTabButton>Recovery</WebTabButton>
          </TabTrigger>
          <TabTrigger name="training" href="/training" asChild>
            <WebTabButton>Training</WebTabButton>
          </TabTrigger>
          <TabTrigger name="coach" href="/coach" asChild>
            <WebTabButton>KI-Laufcoach</WebTabButton>
          </TabTrigger>
          <TabTrigger name="assistant" href="/assistant" asChild>
            <WebTabButton>Assistent</WebTabButton>
          </TabTrigger>
        </WebTabBar>
      </TabList>
    </Tabs>
  );
}

function WebTabButton({ children, isFocused, ref: _ref, ...props }: TabTriggerSlotProps) {
  return (
    <Pressable {...props} style={({ pressed }) => [styles.tabButton, pressed && styles.pressed]}>
      <View style={[styles.tabPill, isFocused && styles.tabPillActive]}>
        <Text style={[styles.tabText, isFocused && styles.tabTextActive]}>{children}</Text>
      </View>
    </Pressable>
  );
}

function WebTabBar(props: TabListProps) {
  return (
    <View {...props} style={styles.barWrapper}>
      <View style={styles.barInner}>{props.children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  barWrapper: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: FitnessSpacing.lg,
    paddingVertical: FitnessSpacing.md,
    backgroundColor: FitnessColors.tabBarBackground,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.tabBarBorder,
    alignItems: 'center',
  },
  barInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    width: '100%',
    maxWidth: 680,
    gap: 6,
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
  },
  pressed: {
    opacity: 0.75,
  },
  tabPill: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: FitnessRadius.pill,
  },
  tabPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
  },
  tabText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.tabInactive,
  },
  tabTextActive: {
    color: FitnessColors.tabActive,
    fontWeight: '700',
  },
});
