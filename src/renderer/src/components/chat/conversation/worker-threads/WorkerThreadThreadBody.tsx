import { type ReactElement, useCallback, useMemo, useState } from 'react'

import { isEmpty } from '@velaros/core'
import type { ChatMessage, WorkspaceRootEntry } from '@velaros/core/types'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { ChatTranscript } from '@components/chat/conversation/layout/ChatTranscript'
import type { ChatTurnContextSnapshot, ChatWorkerThread } from '@hooks/chat'
import { StyleUtils } from '@utils/style/style.utils'
import type { MessageKey } from '@/i18n'

import { WorkerThreadGuidanceInput } from './WorkerThreadGuidanceInput'
import { createWorkerThreadTranscriptMessages } from './workerThreadPresentation.pure'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)
const EmptyRuntimeCostContexts: ChatTurnContextSnapshot[] = []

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
    const baseMessages = createWorkerThreadTranscriptMessages(thread, t)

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
          onGuidanceSent={handleGuidanceSent}
          onSendGuidance={onSendGuidance}
        />
      )}
    </>
  )
}
