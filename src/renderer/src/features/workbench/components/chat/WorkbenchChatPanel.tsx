import { type ReactElement, useEffect, useRef } from 'react'
import { SparkleIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import { Text, Title } from '@velaros/ui-foundation'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useChat } from '@hooks/chat'
import { useSessionWorkspace } from '@hooks/workspace/useSessionWorkspace'
import { useChatPageSurface } from '@/features/chat/hooks/useChatPageSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchChatPanelProps {
  projectRoot: string
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
}

interface WorkbenchChatSessionPanelProps {
  projectRoot: string
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
}

interface UseWorkbenchChatWorkspaceSyncOptions {
  projectRoot: string
  refreshKey: number
  sessionId: string
}

function useWorkbenchChatWorkspaceSync({
  projectRoot,
  refreshKey,
  sessionId,
}: UseWorkbenchChatWorkspaceSyncOptions): void {
  const workspace = useSessionWorkspace(sessionId, refreshKey)
  const syncInFlightRef = useRef<string>(null)

  useEffect(() => {
    const normalizedProjectRoot = projectRoot.trim()
    const overview = workspace.overview

    if (!normalizedProjectRoot || !overview || workspace.isMutating) {
      return undefined
    }

    const hasProjectRoot = overview.workspaceRoots.some(
      (root) => root.path === normalizedProjectRoot
    )
    const isProjectRootActive = overview.activeWorkspaceRoot === normalizedProjectRoot

    if (hasProjectRoot && isProjectRootActive) {
      syncInFlightRef.current = null
      return undefined
    }

    const syncKey = [
      sessionId,
      normalizedProjectRoot,
      hasProjectRoot ? 'registered' : 'missing',
      overview.activeWorkspaceRoot ?? '',
    ].join(':')

    if (syncInFlightRef.current === syncKey) {
      return undefined
    }

    let disposed = false
    syncInFlightRef.current = syncKey

    const syncWorkspace = async (): Promise<void> => {
      try {
        if (!hasProjectRoot) {
          await workspace.addRoot(normalizedProjectRoot)
          return
        }

        await workspace.setActiveRoot(normalizedProjectRoot)
      } finally {
        if (!disposed) {
          syncInFlightRef.current = null
        }
      }
    }

    void syncWorkspace().catch(() => {
      if (!disposed) {
        syncInFlightRef.current = null
      }
    })

    return () => {
      disposed = true
    }
  }, [
    projectRoot,
    sessionId,
    workspace.addRoot,
    workspace.isMutating,
    workspace.overview,
    workspace.setActiveRoot,
  ])
}

function WorkbenchChatSessionPanel({
  projectRoot,
  onOpenFileChange,
}: WorkbenchChatSessionPanelProps): ReactElement {
  const { composer, conversation, execution, session } = useChatPageSurface({})

  useWorkbenchChatWorkspaceSync({
    projectRoot,
    refreshKey: session.workspaceVersion,
    sessionId: session.id,
  })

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
      onResolveConfirmation={(approved, rejectionMessage) => {
        void execution.resolveConfirmation(approved, rejectionMessage)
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
