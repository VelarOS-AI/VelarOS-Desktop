import { type ReactElement, useEffect } from 'react'
import { SparkleIcon, SpinnerGapIcon, XIcon } from '@phosphor-icons/react'

import { Button, IconButton, Text, Title } from '@velaros/ui-foundation'

import { useChat } from '@hooks/chat'
import { useMemoryManagerAgentSurface } from '@/features/agentSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/memory/MemoryPage.module.css'

function MemoryAssistantSessionPanel(): ReactElement {
  const { t } = useI18n()
  const { composer, conversation, execution, session } = useMemoryManagerAgentSurface({
    composerPlaceholder: t('memoryPage.assistantPlaceholder'),
  })
  const quickPromptDisabled =
    !!composer.control.input.input.disabled || !!composer.control.input.streaming?.isStreaming

  const submitQuickPrompt = (prompt: string): void => {
    composer.control.input.input.onValueChange(prompt)
    void composer.control.input.input.onSend({ value: prompt, files: [] })
  }

  return (
    <div className={styles.assistantBody}>
      <div className={styles.quickPrompts}>
        <Button
          size="sm"
          variant="outline"
          disabled={quickPromptDisabled}
          onClick={() => submitQuickPrompt(t('memoryPage.quickAuditPrompt'))}
        >
          {t('memoryPage.quickAudit')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={quickPromptDisabled}
          onClick={() => submitQuickPrompt(t('memoryPage.quickDeduplicatePrompt'))}
        >
          {t('memoryPage.quickDeduplicate')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={quickPromptDisabled}
          onClick={() => submitQuickPrompt(t('memoryPage.quickProjectIndexPrompt'))}
        >
          {t('memoryPage.quickProjectIndex')}
        </Button>
      </div>
      <div className={styles.assistantChatFrame}>
        <ChatSessionPaneSurface
          capabilities={{ composer, execution }}
          composerControl={composer.control}
          composerDensity="compact"
          conversation={conversation.conversationState}
          isLanding={conversation.isLanding}
          landingSideLayout="center"
          scrollRef={conversation.scrollRef}
          sessionId={session.id}
          showLandingWorkspaceControl={false}
          workspaceVersion={session.workspaceVersion}
          variant="side"
        />
      </div>
    </div>
  )
}

export function MemoryAssistantDrawer({ onClose }: { onClose: () => void }): ReactElement {
  const { t } = useI18n()
  const { currentSession, ensureSessionKind } = useChat()

  useEffect(() => {
    if (currentSession.kind !== 'chat') {
      ensureSessionKind('chat')
    }
  }, [currentSession.kind, ensureSessionKind])

  return (
    <aside
      className={styles.assistantDrawer}
      role="dialog"
      aria-label={t('memoryPage.assistantTitle')}
    >
      <div className={styles.assistantHeader}>
        <div className={styles.assistantTitleGroup}>
          <SparkleIcon size={16} />
          <Title level={4} className={styles.assistantTitle}>
            {t('memoryPage.assistantTitle')}
          </Title>
        </div>
        <IconButton
          label={t('memoryPage.closeAssistant')}
          size="icon-sm"
          variant="ghost"
          onClick={onClose}
        >
          <XIcon size={17} />
        </IconButton>
      </div>
      {currentSession.kind === 'chat' ? (
        <MemoryAssistantSessionPanel />
      ) : (
        <div className={styles.assistantLoading}>
          <SpinnerGapIcon size={16} className={styles.spinIcon} />
          <Text tone="caption">{t('chat.running')}</Text>
        </div>
      )}
    </aside>
  )
}
