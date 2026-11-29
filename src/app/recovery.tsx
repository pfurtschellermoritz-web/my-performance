import React from 'react';

import { SectionPlaceholder } from '@/components/dashboard/section-placeholder';
import { FitnessColors } from '@/constants/fitness-theme';
import { DASHBOARD_DATA } from '@/data/mock-dashboard';

export default function RecoveryScreen() {
  return (
    <SectionPlaceholder
      kicker="REGENERATION & SCHLAF"
      title="Recovery"
      description="Hier entsteht deine detaillierte Erholungsanalyse mit HRV-Langzeittrends, Schlafphasen-Verläufen und täglicher Belastungssteuerung."
      accentColor={FitnessColors.recoveryGreen}
      accentSoft={FitnessColors.recoveryGreenSoft}
      icon={{ ios: 'heart.circle.fill', android: 'favorite', web: 'favorite' }}
      highlights={[
        { label: 'Heute', value: `${DASHBOARD_DATA.recovery.score} %` },
        { label: 'HRV', value: `${DASHBOARD_DATA.vitals.hrv.value} ms` },
        { label: 'Schlaf', value: '8h 12m' },
      ]}
      plannedFeatures={[
        '30-Tage-Trend für Recovery Score, HRV und Ruhepuls',
        'Detaillierte Schlafphasen-Timeline über die gesamte Nacht',
        'Einflussfaktoren (Journal für Stress, Ernährung & Regeneration)',
      ]}
    />
  );
}
