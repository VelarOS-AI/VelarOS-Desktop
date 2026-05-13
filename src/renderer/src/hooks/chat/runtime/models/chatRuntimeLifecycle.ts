import type { ChatRunStatus, ChatSession } from '@hooks/chat/runtime/models/chatTypes'

const ACTIVE_CHAT_RUN_STATUSES: ReadonlySet<ChatRunStatus> = new Set([
  'running',
  'awaiting-confirmation',
  'awaiting-input',
])

export function isActiveChatRunStatus(status: ChatRunStatus): boolean {
  return ACTIVE_CHAT_RUN_STATUSES.has(status)
}

export function isAwaitingInputRunStatus(status: ChatRunStatus): boolean {
  return status === 'awaiting-input'
}

export function isAwaitingInteractionRunStatus(status: ChatRunStatus): boolean {
  return status === 'awaiting-confirmation' || status === 'awaiting-input'
}

export function hasStaleStreamClaim(
  session: Pick<ChatSession, 'isStreaming' | 'runtime'>
): boolean {
  return !session.isStreaming || !isActiveChatRunStatus(session.runtime.status)
}

export function clearInactiveStreamingFlag(session: ChatSession): ChatSession {
  if (!session.isStreaming || isActiveChatRunStatus(session.runtime.status)) {
    return session
  }

  return {
    ...session,
    isStreaming: false,
    updatedAt: Date.now(),
  }
}

/**
 * 流式收尾路径丢失时，会话仍标记 streaming/running，但 chatStreamingStore 已无 pending。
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
