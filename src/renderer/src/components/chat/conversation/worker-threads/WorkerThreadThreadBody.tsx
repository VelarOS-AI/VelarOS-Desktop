import { type ReactElement, useMemo } from 'react'
import type { ProjectRootEntry } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui'
import {
  ChatConversationPane,
  ConversationActionPortProvider,
  type ConversationWorkerThread,
  emptyConversationActionPort,
  type FileChangeSummaryListEntry,
  useScrollToBottom,
} from '@velaros-ai/ui/conversation'

import { useWorkerThreadDetail } from '@/features/agentSurface/hooks/useWorkerThreadDetail'
import type { MessageKey } from '@/i18n/messages/index'

import { workerThreadConversation } from './workerThreadConversation.pure'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

interface WorkerThreadThreadBodyProps {
  sessionId: string
  thread: ConversationWorkerThread
  shouldScrollThreadBody: boolean
  variant: 'default' | 'side'
  activationOnly?: boolean
  activeProjectRoot?: LooseOptional<string>
  projectRoots?: ProjectRootEntry[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenProjectPath?: (path: string) => void
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  t: (key: MessageKey, params?: Record<string, string | number>) => string
}

export function WorkerThreadThreadBody({
  sessionId,
  thread,
  shouldScrollThreadBody,
  variant,
  activationOnly = false,
  activeProjectRoot,
  projectRoots,
  onOpenBrowserLink,
  onOpenFileChange,
  onOpenProjectPath,
  onReviewFileChanges,
  t,
}: WorkerThreadThreadBodyProps): ReactElement {
  const detail = useWorkerThreadDetail(sessionId, thread)
  const conversation = useMemo(
    () => ({
      ...workerThreadConversation(sessionId, detail.thread, t, activationOnly),
      activeProjectRoot,
      projectRoots,
    }),
    [sessionId, detail.thread, t, activeProjectRoot, projectRoots, activationOnly]
  )
  const { scrollRef, followLocked, setFollowLocked } = useScrollToBottom<HTMLDivElement>(
    detail.thread.updatedAt,
    conversation.sessionId
  )
  return (
    <div
      aria-busy={detail.loading}
      className={cx(
        'workerThreadNestedChat',
        shouldScrollThreadBody && 'workerThreadNestedChatScrollable'
      )}
    >
      {detail.failed && <p role="alert">{t('chat.workerThreadDetailLoadFailed')}</p>}
      <ConversationActionPortProvider value={emptyConversationActionPort}>
        <ChatConversationPane
          variant={variant}
          conversation={conversation}
          composer={null}
          scrollRef={scrollRef}
          followLocked={followLocked}
          onFollowLockedChange={setFollowLocked}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenFileChange={onOpenFileChange}
          onOpenProjectPath={onOpenProjectPath}
          onReviewFileChanges={onReviewFileChanges}
        />
      </ConversationActionPortProvider>
    </div>
  )
}
