import { PauseIcon } from '@phosphor-icons/react/dist/csr/Pause'
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play'
import { TargetIcon } from '@phosphor-icons/react/dist/csr/Target'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import type { ChatGoalLifecycleAction } from '@velaros/ipc/protocol'
import type { ReactElement } from 'react'

import { InteractionSuggestionCard } from '@velaros-ai/ui'
import type { ConversationCardContent } from '@velaros-ai/ui/conversation/render-slots'
import { ActionCardIconButton } from '@velaros-ai/ui/product/layout/ActionCard'

import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/components/business/GoalDockCard.module.css'

/** 会话壳交给目标卡的视图模型，形状由 ui 的会话卡片内容定义。 */
type GoalDockViewModel = Extract<ConversationCardContent, { kind: 'goal-lifecycle' }>['model']

interface GoalDockCardProps {
  model: GoalDockViewModel
  busy?: boolean
  onAction: (action: ChatGoalLifecycleAction) => unknown | Promise<unknown>
  onContinue: () => void | Promise<void>
}

function getCardTone(
  tone: GoalDockViewModel['tone']
): 'neutral' | 'info' | 'success' | 'warning' | 'error' {
  switch (tone) {
    case 'active':
      return 'info'
    case 'paused':
      return 'warning'
    case 'complete':
      return 'success'
    case 'blocked':
      return 'error'
    case 'cancelled':
      return 'neutral'
  }
}

export function GoalDockCard({
  busy = false,
  model,
  onAction,
  onContinue,
}: GoalDockCardProps): ReactElement {
  const { t } = useI18n()

  return (
    <InteractionSuggestionCard
      className={styles.card}
      data-goal-status={model.status}
      tone={getCardTone(model.tone)}
      icon={<TargetIcon size={14} weight="bold" />}
      title={t('chat.goalDockTitle')}
      description={
        <span className={styles.description} title={model.objective}>
          {model.objective}
        </span>
      }
      actions={
        <>
          {model.actions.map((action) =>
            action === 'pause' ? (
              <ActionCardIconButton
                key={action}
                label={t('chat.goalDockActionPause')}
                title={t('chat.goalDockActionPause')}
                disabled={busy}
                onClick={(event) => {
                  event.stopPropagation()
                  void onAction('pause')
                }}
              >
                <PauseIcon size={15} weight="bold" />
              </ActionCardIconButton>
            ) : action === 'continue' ? (
              <ActionCardIconButton
                key={action}
                label={t('chat.goalDockActionContinue')}
                title={t('chat.goalDockActionContinue')}
                disabled={busy}
                onClick={(event) => {
                  event.stopPropagation()
                  void onContinue()
                }}
              >
                <PlayIcon size={15} weight="bold" />
              </ActionCardIconButton>
            ) : (
              <ActionCardIconButton
                key={action}
                label={t('chat.goalDockActionRemove')}
                title={t('chat.goalDockActionRemove')}
                disabled={busy}
                tone="danger"
                onClick={(event) => {
                  event.stopPropagation()
                  void onAction('remove')
                }}
              >
                <TrashIcon size={15} weight="bold" />
              </ActionCardIconButton>
            )
          )}
        </>
      }
    />
  )
}
