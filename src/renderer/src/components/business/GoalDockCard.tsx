import type { ReactElement } from 'react'
import {
  GoalDockCard as SharedGoalDockCard,
  type GoalDockCardProps,
} from '@velaros-ai/ui/conversation/cards/GoalDockCard'
import { useI18n } from '@/i18n/core/I18nContext'

export function GoalDockCard(props: Omit<GoalDockCardProps, 'labels'>): ReactElement {
  const { t } = useI18n()
  return (
    <SharedGoalDockCard
      {...props}
      labels={{
        title: t('chat.goalDockTitle'),
        pause: t('chat.goalDockActionPause'),
        continue: t('chat.goalDockActionContinue'),
        remove: t('chat.goalDockActionRemove'),
      }}
    />
  )
}
