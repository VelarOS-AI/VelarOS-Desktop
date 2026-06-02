import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

/** 主进程已无对应等待态时，清掉 renderer 从磁盘恢复的交互壳状态。 */
export function clearRestoredPendingInteraction(session: ChatSession): ChatSession {
  const status = session.runtime.status
  if (status !== 'awaiting-confirmation' && status !== 'awaiting-input') {
    return session
  }

  return {
    ...session,
    isStreaming: false,
    runtime: {
      ...session.runtime,
      status: 'idle',
      teamPhase: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCards: [],
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
    },
  }
}

export function sessionNeedsPendingInteractionReconcile(session: ChatSession): boolean {
  return (
    session.runtime.status === 'awaiting-confirmation' ||
    session.runtime.status === 'awaiting-input'
  )
}
