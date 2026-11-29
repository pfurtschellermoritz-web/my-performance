import { NativeTabs } from 'expo-router/native-tabs';

import { FitnessColors } from '@/constants/fitness-theme';

export default function AppTabs() {
  return (
    <NativeTabs
      backgroundColor={FitnessColors.tabBarBackground}
      blurEffect="systemChromeMaterialDark"
      shadowColor={FitnessColors.tabBarBorder}
      indicatorColor={FitnessColors.recoveryGreenSoft}
      tintColor={FitnessColors.tabActive}
      iconColor={{
        default: FitnessColors.tabInactive,
        selected: FitnessColors.tabActive,
      }}
      labelStyle={{
        default: { color: FitnessColors.tabInactive, fontSize: 10, fontWeight: '600' },
        selected: { color: FitnessColors.tabActive, fontSize: 10, fontWeight: '700' },
      }}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Dashboard</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' }}
          md="dashboard"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="recovery">
        <NativeTabs.Trigger.Label>Recovery</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'heart.circle', selected: 'heart.circle.fill' }}
          md="favorite"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="training">
        <NativeTabs.Trigger.Label>Training</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="figure.run" md="directions_run" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="coach">
        <NativeTabs.Trigger.Label>KI-Laufcoach</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="sparkles" md="auto_awesome" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="assistant">
        <NativeTabs.Trigger.Label>Assistent</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{
            default: 'bubble.left.and.bubble.right',
            selected: 'bubble.left.and.bubble.right.fill',
          }}
          md="chat"
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
