import { memo, type ReactElement } from 'react'
import { CheckIcon, FolderOpenIcon, SpinnerGapIcon, XIcon } from '@phosphor-icons/react'

import { type ContentBlock } from '@velaros/core/types'

import { ActionCardIconButton, InteractionSuggestionCard } from '@components/business/chat'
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

  // 阻断式委托：suggestion.approved 表示用户已在确认卡上点过批准，切换+接力由 LIVE notice 事件
  // 在 ChatStreamEventApplicator 里一次性触发（不在持久化卡片上触发，避免重载/重挂载重复执行）。
  // 这里只负责不再渲染这张建议卡。非阻断回退路径（无 execution）才渲染下面带按钮的建议卡。
  if (suggestion.approved) return null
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
