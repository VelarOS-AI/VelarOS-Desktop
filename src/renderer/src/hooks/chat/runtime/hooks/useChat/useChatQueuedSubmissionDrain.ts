import { useEffect, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type { ChatComposerSubmission } from '@hooks/chat/runtime/models/chatTypes'
import type { ChatRunStatus } from '@hooks/chat/runtime/models/chatTypes'
import type { QueuedChatSubmission } from '@hooks/chat/runtime/models/chatTypes'

import { removeQueuedSubmission } from './pure'

export function selectQueuedSubmissionsForSession(
  queue: Record<string, QueuedChatSubmission[]>,
  sessionId: string
): QueuedChatSubmission[] {
  // member=session：每个会话即一个工作区，直接返回该会话排队的提交。
  return queue[sessionId] ?? []
}

function shouldDrainQueuedSubmission(input: {
  nextQueuedSubmission: Nullable<QueuedChatSubmission>
  isDraining: boolean
  activeWorkspaceContextStreamActive: boolean
  runtimeStatus: ChatRunStatus
}): boolean {
  if (!input.nextQueuedSubmission) return false
  if (input.isDraining) return false
  if (input.activeWorkspaceContextStreamActive) return false
  // 排队提交只让运行态挡；上下文治理在 main 进程回合内完成，渲染层没有需要等的治理窗口。
  return !ACTIVE_CHAT_RUN_STATUSES.has(input.runtimeStatus)
}

export function useChatQueuedSubmissionDrainEffect(params: {
  nextQueuedSubmission: Nullable<QueuedChatSubmission>
  currentSessionId: string
  runtimeStatus: ChatRunStatus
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
    activeWorkspaceContextStreamActive,
    sendMessageRef,
    queueDrainVersion,
    setQueuedSubmissionsBySession,
    setQueueDrainVersion,
  } = params

  const isDrainingQueuedSubmissionRef = useRef(false)

  useEffect(() => {
    if (
      !shouldDrainQueuedSubmission({
        nextQueuedSubmission,
        isDraining: isDrainingQueuedSubmissionRef.current,
        activeWorkspaceContextStreamActive,
        runtimeStatus,
      })
    )
      return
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
    runtimeStatus,
    nextQueuedSubmission,
    queueDrainVersion,
    sendMessageRef,
    setQueuedSubmissionsBySession,
    setQueueDrainVersion,
  ])
}
