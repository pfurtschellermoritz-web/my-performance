import {
  Tabs,
  TabList,
  TabTrigger,
  TabSlot,
  type TabTriggerSlotProps,
  type TabListProps,
} from 'expo-router/ui';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FitnessRadius, FitnessSpacing } from '@/constants/fitness-theme';
import { createThemedStyles } from '@/context/theme-context';

const COMPACT_BREAKPOINT_PX = 440;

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
            <WebTabButton>Health</WebTabButton>
          </TabTrigger>
          <TabTrigger name="training" href="/training" asChild>
            <WebTabButton>Training</WebTabButton>
          </TabTrigger>
          <TabTrigger name="stats" href="/stats" asChild>
            <WebTabButton>Statistiken</WebTabButton>
          </TabTrigger>
          <TabTrigger name="coach" href="/coach" asChild>
            <WebTabButton>KI-Laufcoach</WebTabButton>
          </TabTrigger>
        </WebTabBar>
      </TabList>
    </Tabs>
  );
}

function WebTabButton({ children, isFocused, ref: _ref, ...props }: TabTriggerSlotProps) {
  const styles = useStyles();
  const { width } = useWindowDimensions();
  const isCompact = width < COMPACT_BREAKPOINT_PX;

  return (
    <Pressable
      {...props}
      style={({ pressed }) => [
        styles.tabButton,
        !isCompact && styles.tabButtonDesktop,
        pressed && styles.pressed,
      ]}>
      <View
        style={[
          styles.tabPill,
          isCompact && styles.tabPillCompact,
          isFocused && styles.tabPillActive,
        ]}>
        <Text
          numberOfLines={1}
          ellipsizeMode="clip"
          style={[
            styles.tabText,
            isCompact && styles.tabTextCompact,
            isFocused && styles.tabTextActive,
          ]}>
          {children}
        </Text>
      </View>
    </Pressable>
  );
}

function WebTabBar(props: TabListProps) {
  const styles = useStyles();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isCompact = width < COMPACT_BREAKPOINT_PX;

  const safeBottomPadding =
    insets.bottom > 0
      ? Math.max(insets.bottom, isCompact ? 10 : FitnessSpacing.md)
      : (`max(${isCompact ? 10 : FitnessSpacing.md}px, env(safe-area-inset-bottom))` as unknown as number);
  const safeLeftPadding =
    insets.left > 0
      ? Math.max(insets.left, isCompact ? 6 : FitnessSpacing.lg)
      : (`max(${isCompact ? 6 : FitnessSpacing.lg}px, env(safe-area-inset-left))` as unknown as number);
  const safeRightPadding =
    insets.right > 0
      ? Math.max(insets.right, isCompact ? 6 : FitnessSpacing.lg)
      : (`max(${isCompact ? 6 : FitnessSpacing.lg}px, env(safe-area-inset-right))` as unknown as number);

  return (
    <View
      {...props}
      style={[
        styles.barWrapper,
        isCompact && styles.barWrapperCompact,
        {
          paddingBottom: safeBottomPadding,
          paddingLeft: safeLeftPadding,
          paddingRight: safeRightPadding,
        },
      ]}>
      <View style={[styles.barInner, isCompact && styles.barInnerCompact]}>{props.children}</View>
    </View>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  barWrapper: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: FitnessSpacing.lg,
    paddingTop: FitnessSpacing.md,
    paddingBottom: FitnessSpacing.md,
    backgroundColor: FitnessColors.tabBarBackground,
    borderTopWidth: 1,
    borderTopColor: FitnessColors.tabBarBorder,
    alignItems: 'center',
    overflow: 'hidden',
  },
  barWrapperCompact: {
    paddingTop: 8,
  },
  barInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    width: '100%',
    maxWidth: 680,
    gap: 6,
  },
  barInnerCompact: {
    justifyContent: 'space-between',
    gap: 2,
  },
  tabButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 40,
    flexShrink: 1,
  },
  tabButtonDesktop: {
    flex: 1,
  },
  pressed: {
    opacity: 0.75,
  },
  tabPill: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: FitnessRadius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabPillCompact: {
    paddingVertical: 8,
    paddingHorizontal: 7,
  },
  tabPillActive: {
    backgroundColor: FitnessColors.recoveryGreenSoft,
  },
  tabText: {
    fontSize: 12,
    fontWeight: '600',
    color: FitnessColors.tabInactive,
  },
  tabTextCompact: {
    fontSize: 11,
    letterSpacing: -0.2,
  },
  tabTextActive: {
    color: FitnessColors.tabActive,
    fontWeight: '700',
  },
}));
