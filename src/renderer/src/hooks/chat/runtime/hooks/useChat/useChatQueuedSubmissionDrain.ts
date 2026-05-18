import { useEffect, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type { ChatComposerSubmission } from '@hooks/chat/runtime/models/chatTypes'
import type { ChatContextCompactionUiStatus } from '@hooks/chat/runtime/models/chatTypes'
import type { ChatRunStatus } from '@hooks/chat/runtime/models/chatTypes'
import type { QueuedChatSubmission } from '@hooks/chat/runtime/models/chatTypes'

import { removeQueuedSubmission } from './pure'

export function useChatQueuedSubmissionDrainEffect(params: {
  nextQueuedSubmission: Nullable<QueuedChatSubmission>
  currentSessionId: string
  runtimeStatus: ChatRunStatus
  contextCompactionStatus: ChatContextCompactionUiStatus
  currentSessionIsStreaming: boolean
  sendMessageRef: MutableRefObject<(submission: ChatComposerSubmission) => Promise<void>>
  queueDrainVersion: number
  setQueuedSubmissionsBySession: Dispatch<SetStateAction<Record<string, QueuedChatSubmission[]>>>
  setQueueDrainVersion: Dispatch<SetStateAction<number>>
}): void {
  const {
    nextQueuedSubmission,
    currentSessionId,
    runtimeStatus,
    contextCompactionStatus,
    currentSessionIsStreaming,
    sendMessageRef,
    queueDrainVersion,
    setQueuedSubmissionsBySession,
    setQueueDrainVersion,
  } = params

  const isDrainingQueuedSubmissionRef = useRef(false)

  useEffect(() => {
    if (
      !nextQueuedSubmission ||
      isDrainingQueuedSubmissionRef.current ||
      ACTIVE_CHAT_RUN_STATUSES.has(runtimeStatus) ||
      contextCompactionStatus === 'pending-after-run' ||
      contextCompactionStatus === 'auto-armed' ||
      contextCompactionStatus === 'compacting'
    ) {
      return
    }

    isDrainingQueuedSubmissionRef.current = true
    setQueuedSubmissionsBySession((prev) =>
      removeQueuedSubmission(prev, currentSessionId, nextQueuedSubmission.id)
    )

    void sendMessageRef.current(nextQueuedSubmission.submission).finally(() => {
      isDrainingQueuedSubmissionRef.current = false
      setQueueDrainVersion((value) => value + 1)
    })
  }, [
    currentSessionId,
    currentSessionIsStreaming,
    contextCompactionStatus,
    runtimeStatus,
    nextQueuedSubmission,
    queueDrainVersion,
    sendMessageRef,
    setQueuedSubmissionsBySession,
    setQueueDrainVersion,
  ])
}
