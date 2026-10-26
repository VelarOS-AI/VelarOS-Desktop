import { type ReactElement, useMemo } from 'react'
import type { ProjectRootEntry } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui'
import {
  ChatConversationPane,
  ConversationActionPortProvider,
  emptyConversationActionPort,
  type FileChangeSummaryListEntry,
  useScrollToBottom,
} from '@velaros-ai/ui/conversation'

import type { ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'
import type { MessageKey } from '@/i18n/messages/index'

import { workerThreadConversation } from './workerThreadConversation.pure'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

interface WorkerThreadThreadBodyProps {
  sessionId: string
  thread: ChatWorkerThread
  shouldScrollThreadBody: boolean
  activeProjectRoot?: LooseOptional<string>
  projectRoots?: ProjectRootEntry[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  t: (key: MessageKey, params?: Record<string, string | number>) => string
}

export function WorkerThreadThreadBody({
  sessionId,
  thread,
  shouldScrollThreadBody,
  activeProjectRoot,
  projectRoots,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
  t,
}: WorkerThreadThreadBodyProps): ReactElement {
  const conversation = useMemo(
    () => ({
      ...workerThreadConversation(sessionId, thread, t),
      activeProjectRoot,
      projectRoots,
    }),
    [sessionId, thread, t, activeProjectRoot, projectRoots]
  )
  const { scrollRef, followLocked, setFollowLocked } = useScrollToBottom<HTMLDivElement>(
    thread.updatedAt,
    conversation.sessionId
  )
  return (
    <div
      className={cx(
        'workerThreadNestedChat',
        shouldScrollThreadBody && 'workerThreadNestedChatScrollable'
      )}
    >
      <ConversationActionPortProvider value={emptyConversationActionPort}>
        <ChatConversationPane
          conversation={conversation}
          composer={null}
          scrollRef={scrollRef}
          followLocked={followLocked}
          onFollowLockedChange={setFollowLocked}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenFileChange={onOpenFileChange}
          onReviewFileChanges={onReviewFileChanges}
        />
      </ConversationActionPortProvider>
    </div>
  )
}
