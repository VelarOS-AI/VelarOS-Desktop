import { type ReactElement, useCallback, useMemo, useState } from 'react'
import { isEmpty } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import type { ConversationTurnContextView, FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { ChatTranscript } from '@velaros-ai/ui/conversation'
import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'
import type { WorkspaceRootEntry } from '@velaros-ai/workspace/contracts'

import type { ChatWorkerThread } from '@hooks/chat'
import type { MessageKey } from '@/i18n'
import {
  projectProductConversationMessageForUi,
  projectProductConversationMessagesForUi,
} from '@/runtime/conversation/projectProductConversationForUi'

import { WorkerThreadGuidanceInput } from './WorkerThreadGuidanceInput'
import { createWorkerThreadTranscriptMessages } from './workerThreadPresentation.pure'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)
const EmptyRuntimeCostContexts: ConversationTurnContextView[] = []

export interface WorkerThreadThreadBodyProps {
  sessionId: string
  thread: ChatWorkerThread
  shouldScrollThreadBody: boolean
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  showGuidanceInput?: boolean
  fillHeight?: boolean
  onSendGuidance?: (message: string) => Promise<boolean>
  t: (key: MessageKey, params?: Record<string, string | number>) => string
}

export function WorkerThreadThreadBody({
  sessionId,
  thread,
  shouldScrollThreadBody,
  activeWorkspaceRoot,
  workspaceRoots,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
  showGuidanceInput = true,
  fillHeight = false,
  onSendGuidance,
  t,
}: WorkerThreadThreadBodyProps): ReactElement {
  const [localGuidanceMessages, setLocalGuidanceMessages] = useState<ChatMessage[]>([])

  const handleGuidanceSent = useCallback((message: ChatMessage): void => {
    setLocalGuidanceMessages((current) => [...current, message])
  }, [])

  const threadMessages = useMemo(() => {
    const baseMessages = projectProductConversationMessagesForUi(
      createWorkerThreadTranscriptMessages(thread, t)
    )

    if (isEmpty(localGuidanceMessages)) return baseMessages

    return [...baseMessages, ...localGuidanceMessages]
  }, [localGuidanceMessages, t, thread])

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
          activeWorkspaceRoot={activeWorkspaceRoot}
          workspaceRoots={workspaceRoots}
          billingModel={null}
          getRuntimeCostContexts={() => EmptyRuntimeCostContexts}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenFileChange={onOpenFileChange}
          onReviewFileChanges={onReviewFileChanges}
          canRewindToMessage={false}
        />
      </div>
      {showGuidanceInput && (
        <WorkerThreadGuidanceInput
          sessionId={sessionId}
          thread={thread}
          onGuidanceSent={(message) =>
            handleGuidanceSent(projectProductConversationMessageForUi(message))
          }
          onSendGuidance={onSendGuidance}
        />
      )}
    </>
  )
}
