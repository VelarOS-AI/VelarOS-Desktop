import { memo, type ReactElement } from 'react'
import { CheckIcon, FolderOpenIcon, SpinnerGapIcon, XIcon } from '@phosphor-icons/react'

import { InteractionSuggestionCard } from '@components/business/chat'
import { ActionCardIconButton } from '@velaros/ui'

import { type ContentBlock } from '@shared/types'
import { useWorkspaceSwitchSuggestionViewModel } from '@hooks/chat/messages/useWorkspaceSwitchSuggestionViewModel'
import { useI18n } from '@/i18n'

function WorkspaceSwitchSuggestionCardInner({
  block,
  sessionId,
  formatPathForDisplay,
}: {
  block: Extract<ContentBlock, { type: 'workspace-switch-suggestion' }>
  sessionId: string
  formatPathForDisplay?: (path: string) => string
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const suggestion = block.suggestion
  const switchAction = useWorkspaceSwitchSuggestionViewModel({ sessionId, suggestion })
  const displayPath = formatPathForDisplay?.(suggestion.path) ?? suggestion.path
  const detail = `${t('workspaceSwitchSuggestion.compactDescription')} ${displayPath}`

  if (switchAction.status === 'done' || switchAction.status === 'rejected') return null

  return (
    <InteractionSuggestionCard
      tone="info"
      icon={<FolderOpenIcon size={17} weight="duotone" />}
      title={t('workspaceSwitchSuggestion.title')}
      description={detail}
      actions={
        <>
          <ActionCardIconButton
            label={t('workspaceSwitchSuggestion.approve')}
            disabled={switchAction.status === 'switching'}
            onClick={switchAction.approve}
          >
            {switchAction.status === 'switching' ? (
              <SpinnerGapIcon size={15} />
            ) : (
              <CheckIcon size={15} weight="bold" />
            )}
          </ActionCardIconButton>
          <ActionCardIconButton
            label={t('workspaceSwitchSuggestion.reject')}
            disabled={switchAction.status === 'switching'}
            onClick={switchAction.reject}
          >
            <XIcon size={15} weight="bold" />
          </ActionCardIconButton>
        </>
      }
    />
  )
}

export const WorkspaceSwitchSuggestionCard = memo(WorkspaceSwitchSuggestionCardInner)
WorkspaceSwitchSuggestionCard.displayName = 'WorkspaceSwitchSuggestionCard'
