import { type ReactElement, useMemo } from 'react'
import type { ProjectRootEntry } from '@velaros-ai/project/contracts'
import { StyleUtils } from '@velaros-ai/ui'
import type {
  ConversationTurnContextView,
  FileChangeSummaryListEntry,
} from '@velaros-ai/ui/conversation'
import { ChatTranscript } from '@velaros-ai/ui/conversation'

import type { ChatWorkerThread } from '@hooks/chat'
import type { MessageKey } from '@/i18n'
import { projectProductConversationMessagesForUi } from '@/runtime/conversation/projectProductConversationForUi'
import { createWorkerThreadTranscriptMessages } from './workerThreadPresentation.pure'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)
const EmptyRuntimeCostContexts: ConversationTurnContextView[] = []

interface WorkerThreadThreadBodyProps {
  sessionId: string
  thread: ChatWorkerThread
  shouldScrollThreadBody: boolean
  activeProjectRoot?: LooseOptional<string>
  projectRoots?: ProjectRootEntry[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  fillHeight?: boolean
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
  fillHeight = false,
  t,
}: WorkerThreadThreadBodyProps): ReactElement {
  const threadMessages = useMemo(() => {
    const baseMessages = projectProductConversationMessagesForUi(
      createWorkerThreadTranscriptMessages(thread, t)
    )
    return baseMessages
  }, [t, thread])

  return (
    <>
      <div
        className={cx(
          'workerThreadNestedChat',
          shouldScrollThreadBody && 'workerThreadNestedChatScrollable',
          fillHeight && 'workerThreadNestedChatFillHeight'
        )}
      >
        <ChatTranscript
          className={cx(fillHeight && 'workerThreadNestedChatTranscriptFillHeight')}
          messages={threadMessages}
          sessionId={`${sessionId}:${thread.threadId}`}
          showToolDetails
          activeProjectRoot={activeProjectRoot}
          projectRoots={projectRoots}
          billingModel={null}
          getRuntimeCostContexts={() => EmptyRuntimeCostContexts}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenFileChange={onOpenFileChange}
          onReviewFileChanges={onReviewFileChanges}
          canRewindToMessage={false}
        />
      </div>
    </>
  )
}
