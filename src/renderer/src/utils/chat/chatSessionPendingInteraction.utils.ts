import type { ExecutionPendingInteractionSnapshot } from '@velaros-ai/agent/protocol'

import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

/** 点击必须仍指向界面当时展示的卡；查询新卡不能把旧点击升级成新授权。 */
export function isPendingConfirmationCurrent(
  session: ChatSession,
  confirmationId?: string
): boolean {
  return (
    !!confirmationId &&
    session.runtime.status === 'awaiting-confirmation' &&
    session.runtime.awaitingConfirmationId === confirmationId
  )
}

function applyRestoredConfirmationInteraction(
  session: ChatSession,
  interaction: Extract<ExecutionPendingInteractionSnapshot, { kind: 'confirmation' }>
): ChatSession {
  return {
    ...session,
    isStreaming: false,
    runtime: {
      ...session.runtime,
      status: 'awaiting-confirmation',
      teamPhase: 'waiting-confirmation',
      activeTurn: null,
      lastError: null,
      awaitingConfirmationId: interaction.confirmationId,
      awaitingConfirmationExecutionId: interaction.executionId,
      awaitingConfirmationMessage: interaction.message,
      awaitingConfirmationUserActionCards: interaction.userActionCards ?? [],
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
    },
  }
}

function applyRestoredInputInteraction(
  session: ChatSession,
  interaction: Extract<ExecutionPendingInteractionSnapshot, { kind: 'input' }>
): ChatSession {
  return {
    ...session,
    isStreaming: false,
    runtime: {
      ...session.runtime,
      status: 'awaiting-input',
      teamPhase: 'waiting-confirmation',
      activeTurn: null,
      lastError: null,
      awaitingConfirmationId: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCards: [],
      awaitingInputExecutionId: interaction.executionId,
      awaitingInputQuestion: interaction.question,
    },
  }
}

/** 主进程已无对应等待态时，清掉 renderer 从磁盘恢复的交互壳状态。 */
export function clearRestoredPendingInteraction(session: ChatSession): ChatSession {
  const status = session.runtime.status
  if (status !== 'awaiting-confirmation' && status !== 'awaiting-input') return session

  return {
    ...session,
    isStreaming: false,
    runtime: {
      ...session.runtime,
      status: 'idle',
      teamPhase: null,
      awaitingConfirmationId: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCards: [],
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
    },
  }
}

export function applyRestoredPendingInteraction(
  session: ChatSession,
  interaction: ExecutionPendingInteractionSnapshot
): ChatSession {
  return interaction.kind === 'confirmation'
    ? applyRestoredConfirmationInteraction(session, interaction)
    : applyRestoredInputInteraction(session, interaction)
}

export function sessionNeedsPendingInteractionReconcile(session: ChatSession): boolean {
  return (
    session.runtime.status === 'awaiting-confirmation' ||
    session.runtime.status === 'awaiting-input'
  )
}
