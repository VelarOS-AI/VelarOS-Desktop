import { useEffect, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type { ChatComposerSubmission } from '@hooks/chat/runtime/models/chatTypes'
import type { ChatContextCompactionUiStatus } from '@hooks/chat/runtime/models/chatTypes'
import type { ChatRunStatus } from '@hooks/chat/runtime/models/chatTypes'
import type { QueuedChatSubmission } from '@hooks/chat/runtime/models/chatTypes'

import { removeQueuedSubmission } from './pure'

const BlockingContextCompactionStatuses = new Set<ChatContextCompactionUiStatus>([
  'pending-after-run',
  'auto-armed',
  'compacting',
])

export function selectQueuedSubmissionsForWorkspaceContext(
  queue: Record<string, QueuedChatSubmission[]>,
  sessionId: string,
  workspaceContextId: string
): QueuedChatSubmission[] {
  const normalizedContextId = workspaceContextId.trim()
  if (!normalizedContextId) return []

  return (queue[sessionId] ?? []).filter(
    (entry) => entry.workspaceContextId.trim() === normalizedContextId
  )
}

export function shouldDrainQueuedSubmission(input: {
  nextQueuedSubmission: Nullable<QueuedChatSubmission>
  isDraining: boolean
  activeWorkspaceContextStreamActive: boolean
  runtimeStatus: ChatRunStatus
  contextCompactionStatus: ChatContextCompactionUiStatus
}): boolean {
  if (!input.nextQueuedSubmission) return false
  if (input.isDraining) return false
  if (input.activeWorkspaceContextStreamActive) return false
  if (ACTIVE_CHAT_RUN_STATUSES.has(input.runtimeStatus)) return false
  return !BlockingContextCompactionStatuses.has(input.contextCompactionStatus)
}

export function useChatQueuedSubmissionDrainEffect(params: {
  nextQueuedSubmission: Nullable<QueuedChatSubmission>
  currentSessionId: string
  runtimeStatus: ChatRunStatus
  contextCompactionStatus: ChatContextCompactionUiStatus
  activeWorkspaceContextStreamActive: boolean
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
    activeWorkspaceContextStreamActive,
    sendMessageRef,
    queueDrainVersion,
    setQueuedSubmissionsBySession,
    setQueueDrainVersion,
  } = params

  const isDrainingQueuedSubmissionRef = useRef(false)

  useEffect(() => {
    if (!shouldDrainQueuedSubmission({
      nextQueuedSubmission,
      isDraining: isDrainingQueuedSubmissionRef.current,
      activeWorkspaceContextStreamActive,
      runtimeStatus,
      contextCompactionStatus,
    })) return
    const queuedSubmission = nextQueuedSubmission
    if (!queuedSubmission) return

    isDrainingQueuedSubmissionRef.current = true
    setQueuedSubmissionsBySession((prev) =>
      removeQueuedSubmission(prev, currentSessionId, queuedSubmission.id)
    )

    void sendMessageRef.current(queuedSubmission.submission).finally(() => {
      isDrainingQueuedSubmissionRef.current = false
      setQueueDrainVersion((value) => value + 1)
    })
  }, [
    currentSessionId,
    activeWorkspaceContextStreamActive,
    contextCompactionStatus,
    runtimeStatus,
    nextQueuedSubmission,
    queueDrainVersion,
    sendMessageRef,
    setQueuedSubmissionsBySession,
    setQueueDrainVersion,
  ])
}
