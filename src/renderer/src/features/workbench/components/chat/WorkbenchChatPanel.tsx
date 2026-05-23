import { type ReactElement, useEffect } from 'react'
import { SparkleIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import { Text, Title } from '@velaros/ui-foundation'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useChat } from '@hooks/chat'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import { useWorkbenchAgentSurface } from '@/features/workbench/hooks/useWorkbenchAgentSurface'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchChatPanelProps {
  projectRoot: string
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

interface WorkbenchChatSessionPanelProps {
  projectRoot: string
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

function WorkbenchChatSessionPanel({
  projectRoot,
  onOpenFileChange,
  onReviewFileChanges,
}: WorkbenchChatSessionPanelProps): ReactElement {
  const { composer, conversation, execution, session } = useWorkbenchAgentSurface({ projectRoot })

  return (
    <ChatSessionPaneSurface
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
      onOpenFileChange={onOpenFileChange}
      onReviewFileChanges={onReviewFileChanges}
      onResolveConfirmation={(approved, rejectionMessage, options) => {
        void execution.resolveConfirmation(approved, rejectionMessage, options)
      }}
      onSubmitInput={composer.submitAwaitingInput}
      onRewindToMessage={async (messageId) => {
        const rewoundMessage = await execution.rewindToMessage(messageId)
        await composer.restoreMessageToInput(rewoundMessage)
      }}
      onDismissStickyDockItem={execution.dismissStickyDockItem}
    />
  )
}

export function WorkbenchChatPanel({
  projectRoot,
  onOpenFileChange,
  onReviewFileChanges,
}: WorkbenchChatPanelProps): ReactElement {
  const { t } = useI18n()
  const { currentSession, ensureSessionKind } = useChat()

  useEffect(() => {
    if (currentSession.kind !== 'chat') {
      ensureSessionKind('chat')
    }
  }, [currentSession.kind, ensureSessionKind])

  const ready = currentSession.kind === 'chat'

  return (
    <section className={`${styles.workbenchChatPanel} ${styles.toolWindowPanel}`}>
      <div className={styles.toolWindowHeader}>
        <div className={styles.toolWindowTitleGroup}>
          <SparkleIcon size={15} />
          <Title level={5} className={styles.toolWindowTitle}>
            {t('workbench.aiChatToolWindow')}
          </Title>
        </div>
      </div>
      <div className={styles.workbenchChatBody}>
        {ready ? (
          <WorkbenchChatSessionPanel
            projectRoot={projectRoot}
            onOpenFileChange={onOpenFileChange}
            onReviewFileChanges={onReviewFileChanges}
          />
        ) : (
          <div className={styles.workbenchChatLoading}>
            <SpinnerGapIcon size={16} className={styles.spinIcon} />
            <Text tone="caption">{t('chat.running')}</Text>
          </div>
        )}
      </div>
    </section>
  )
}
