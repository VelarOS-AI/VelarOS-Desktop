import type { ExecutionPendingInteractionSnapshot } from '@velaros/ipc/protocol'

import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'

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

/** 会话停在等回答，或者消息里还有等着回答的交互卡：都要和主进程对一遍。 */
export function sessionNeedsPendingInteractionReconcile(session: ChatSession): boolean {
  return (
    session.runtime.status === 'awaiting-confirmation' ||
    session.runtime.status === 'awaiting-input' ||
    session.messages.some((message) => message.blocks.some(isPendingInteractionBlock))
  )
}

function isPendingInteractionBlock(
  block: ChatSession['messages'][number]['blocks'][number]
): boolean {
  return block.type === 'interaction' && block.status === 'pending'
}

/**
 * 主进程已经不在等的交互卡按失效收掉：应用关掉重开、或者运行收尾时渲染层没收到那条更新，卡都会停在
 * 等回答的样子，点了也只会报过期。还在等的留着，照常能答。
 */
export function expireStalePendingInteractions(
  session: ChatSession,
  pendingIds: ReadonlySet<string>
): ChatSession {
  let changed = false
  const messages = session.messages.map((message) => {
    if (!message.blocks.some(isPendingInteractionBlock)) return message
    const blocks = message.blocks.map((block) => {
      if (block.type !== 'interaction' || block.status !== 'pending' || pendingIds.has(block.id))
        return block
      changed = true
      return { ...block, status: 'expired' as const }
    })
    return { ...message, blocks }
  })
  return changed ? { ...session, messages } : session
}
