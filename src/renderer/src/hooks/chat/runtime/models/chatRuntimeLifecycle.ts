import type { ChatRunStatus, ChatSession } from '@hooks/chat/runtime/models/chatTypes'

export const ACTIVE_CHAT_RUN_STATUSES: ReadonlySet<ChatRunStatus> = new Set([
  'running',
  'awaiting-confirmation',
  'awaiting-input',
])

export function isAwaitingInputRunStatus(status: ChatRunStatus): boolean {
  return status === 'awaiting-input'
}

export function isAwaitingInteractionRunStatus(status: ChatRunStatus): boolean {
  return status === 'awaiting-confirmation' || status === 'awaiting-input'
}

export function hasStaleStreamClaim(
  session: Pick<ChatSession, 'isStreaming' | 'runtime'>
): boolean {
  return !session.isStreaming || !ACTIVE_CHAT_RUN_STATUSES.has(session.runtime.status)
}

export function shouldStartPreparedChatExecution(
  session: Nullable<Pick<ChatSession, 'isStreaming' | 'runtime'>>,
  isLocallyInterrupted: boolean
): boolean {
  return !!session && !isLocallyInterrupted && !hasStaleStreamClaim(session)
}

export function hasStaleLocalInterruptForFreshSend(
  session: Pick<ChatSession, 'isStreaming' | 'runtime'>,
  isLocallyInterrupted: boolean
): boolean {
  return isLocallyInterrupted && hasStaleStreamClaim(session)
}

export function clearInactiveStreamingFlag(session: ChatSession): ChatSession {
  if (!session.isStreaming || ACTIVE_CHAT_RUN_STATUSES.has(session.runtime.status)) return session

  return {
    ...session,
    isStreaming: false,
    updatedAt: Date.now(),
  }
}

/**
 * 流式收尾路径丢失时，会话仍标记 streaming/running，但 ChatStreamConsumer 已无活跃 lifecycle。
 * 发送队列会认为仍在运行而卡住；此处收敛 UI 状态以便继续发送。
 */
export function repairOrphanStreamingClaim(session: ChatSession): ChatSession {
  return {
    ...session,
    isStreaming: false,
    updatedAt: Date.now(),
    runtime: {
      ...session.runtime,
      status: 'completed',
      teamPhase: 'completed',
      activeTurn: null,
      isContextCompacting: false,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      lastRunFinishedAt: session.runtime.lastRunFinishedAt ?? Date.now(),
    },
  }
}
