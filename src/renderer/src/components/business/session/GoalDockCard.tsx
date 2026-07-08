import { PauseIcon, PlayIcon, TargetIcon, TrashIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import type { ChatGoalLifecycleAction } from '@velaros/core/types'
import type { GoalDockViewModel } from '@velaros/core/utils/goalLifecycle'

import { ActionCardIconButton, InteractionSuggestionCard } from '@components/business/chat'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/business/session/GoalDockCard.module.css'

export interface GoalDockCardProps {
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

function getStatusLabel(
  status: GoalDockViewModel['status'],
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (status) {
    case 'active':
      return t('chat.goalDockStatusActive')
    case 'paused':
      return t('chat.goalDockStatusPaused')
    case 'complete':
      return t('chat.goalDockStatusComplete')
    case 'blocked':
      return t('chat.goalDockStatusBlocked')
    case 'cancelled':
      return t('chat.goalDockStatusCancelled')
    case 'removed':
      return t('chat.goalDockStatusRemoved')
  }
}

export function GoalDockCard({
  busy = false,
  model,
  onAction,
  onContinue,
}: GoalDockCardProps): ReactElement {
  const { t } = useI18n()
  const statusLabel = getStatusLabel(model.status, t)

  return (
    <InteractionSuggestionCard
      tone={getCardTone(model.tone)}
      icon={<TargetIcon size={17} weight="bold" />}
      title={
        <span className={styles.titleLine}>
          <span>{t('chat.goalDockTitle')}</span>
          <span className={styles.statusBadge}>{statusLabel}</span>
        </span>
      }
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
