import type { ReactElement } from 'react'
import { CheckCircleIcon, FolderOpenIcon, SpinnerGapIcon, XCircleIcon } from '@phosphor-icons/react'
import type { ContentBlock } from '@shared/types'
import { Button } from '@/components/ui'
import { useWorkspaceSwitchSuggestionViewModel } from '@/hooks/chat/messages/useWorkspaceSwitchSuggestionViewModel'
import { useI18n } from '@/i18n'
import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

export function WorkspaceSwitchSuggestionCard({
  block,
  sessionId,
}: {
  block: Extract<ContentBlock, { type: 'workspace-switch-suggestion' }>
  sessionId: string
}): ReactElement | null {
  const { t } = useI18n()
  const suggestion = block.suggestion
  const switchAction = useWorkspaceSwitchSuggestionViewModel({ sessionId, suggestion })

  if (switchAction.status === 'done' || switchAction.status === 'rejected') {
    return null
  }

  return (
    <div className={styles.workspaceSwitchSuggestionCard}>
      <div className={styles.workspaceSwitchSuggestionIcon} aria-hidden="true">
        <FolderOpenIcon size={17} weight="duotone" />
      </div>
      <div className={styles.workspaceSwitchSuggestionBody}>
        <div className={styles.workspaceSwitchSuggestionTitle}>
          {t('workspaceSwitchSuggestion.title')}
        </div>
        <div className={styles.workspaceSwitchSuggestionDescription}>
          {t('workspaceSwitchSuggestion.description')}
        </div>
        <code className={styles.workspaceSwitchSuggestionPath}>{suggestion.path}</code>
        {suggestion.reason ? (
          <div className={styles.workspaceSwitchSuggestionReason}>{suggestion.reason}</div>
        ) : null}
      </div>
      <Button
        size="sm"
        disabled={switchAction.status === 'switching'}
        onClick={switchAction.approve}
        className={styles.workspaceSwitchSuggestionButton}
      >
        {switchAction.status === 'switching' ? (
          <SpinnerGapIcon size={14} />
        ) : (
          <CheckCircleIcon size={14} weight="fill" />
        )}
        {t('workspaceSwitchSuggestion.approve')}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={switchAction.status === 'switching'}
        onClick={switchAction.reject}
        className={styles.workspaceSwitchSuggestionButton}
      >
        <XCircleIcon size={14} weight="fill" />
        {t('workspaceSwitchSuggestion.reject')}
      </Button>
    </div>
  )
}
