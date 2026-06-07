import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'
import { type ReactElement, useEffect, useMemo } from 'react'
import { SparkleIcon, SpinnerGapIcon, XIcon } from '@phosphor-icons/react'

import type { ChatInputManualTestPromptOption } from '@components/chat/composer/ChatInput'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import { useMemoryManagerAgentSurface } from '@/features/agentSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/memory/MemoryPage.module.css'

function MemoryAssistantSessionPanel(): ReactElement {
  const { t } = useI18n()
  const { composer, conversation, execution, session } = useMemoryManagerAgentSurface({
    composerPlaceholder: t('memoryPage.assistantPlaceholder'),
  })

  const quickPrompts = useMemo<ChatInputManualTestPromptOption[]>(
    () => [
      {
        id: 'audit',
        title: t('memoryPage.quickAudit'),
        prompt: t('memoryPage.quickAuditPrompt'),
      },
      {
        id: 'deduplicate',
        title: t('memoryPage.quickDeduplicate'),
        prompt: t('memoryPage.quickDeduplicatePrompt'),
      },
      {
        id: 'projectIndex',
        title: t('memoryPage.quickProjectIndex'),
        prompt: t('memoryPage.quickProjectIndexPrompt'),
      },
    ],
    [t]
  )

  const composerControl = {
    ...composer.control,
    input: {
      ...composer.control.input,
      features: {
        ...composer.control.input.features,
        quickPrompts,
      },
    },
  }

  return (
    <div className={styles.assistantBody}>
      <div className={styles.assistantChatFrame}>
        <ChatSessionPaneSurface
          capabilities={{ composer, execution }}
          composerControl={composerControl}
          composerDensity="compact"
          conversation={conversation.conversationState}
          isLanding={conversation.isLanding}
          landingSideLayout="centerDock"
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
