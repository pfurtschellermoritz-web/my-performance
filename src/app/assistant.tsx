import React from 'react';

import { SectionPlaceholder } from '@/components/dashboard/section-placeholder';
import { FitnessColors } from '@/constants/fitness-theme';

export default function AssistantScreen() {
  return (
    <SectionPlaceholder
      kicker="ALL-IN-ONE BEGLEITER"
      title="Assistent"
      description="Stelle Fragen zu deinem Training, deiner Regeneration oder deiner Ernährung – dein persönlicher Fitness-Assistent kennt deine Kennzahlen."
      accentColor={FitnessColors.sleepRem}
      accentSoft={FitnessColors.sleepSoft}
      icon={{
        ios: 'bubble.left.and.bubble.right.fill',
        android: 'chat',
        web: 'chat',
      }}
      highlights={[
        { label: 'Kontext', value: 'Aktiv' },
        { label: 'Recovery', value: '82 %' },
        { label: 'Modus', value: 'Demo' },
      ]}
      plannedFeatures={[
        'Chat-Interface für Trainings-, Schlaf- und Ernährungsfragen',
        'Schnellaktionen wie „Lauf für heute anpassen“ oder „Regeneration prüfen“',
        'Tägliche Kurz-Briefings direkt am Morgen',
      ]}
    />
  );
}
