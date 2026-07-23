import type { ChatRunStatus, ChatSession } from '@hooks/chat/runtime/models/chatTypes'

export const ACTIVE_CHAT_RUN_STATUSES: ReadonlySet<ChatRunStatus> = new Set([
  'running',
  'awaiting-confirmation',
  'awaiting-input',
])

/**
 * 会话交互状态 —— isStreaming（会话流式标记）与 runtime.status（run 生命周期）的
 * 唯一合并读法。消费方读这一个值，不要再自行组合两个原始信号：
 *  - `awaiting-confirmation` / `awaiting-input`：阻塞交互态，优先级最高
 *    （即使 isStreaming 残留为 true 也不当作流式，避免迟到 delta 盖掉确认卡片）；
 *  - `streaming`：流式输出中；
 *  - `running`：run 活跃但无流式输出（工具执行/重连等）；
 *  - `idle`：无活跃 run（含 completed/failed/aborted 终态）。
 */
export type ChatSessionInteractionState =
  | 'idle'
  | 'streaming'
  | 'running'
  | 'awaiting-confirmation'
  | 'awaiting-input'

export function resolveChatInteractionState(
  isStreaming: boolean,
  status: ChatRunStatus
): ChatSessionInteractionState {
  if (status === 'awaiting-confirmation' || status === 'awaiting-input') return status
  if (isStreaming) return 'streaming'
  if (status === 'running') return 'running'
  return 'idle'
}

export function resolveChatSessionInteractionState(
  session: Pick<ChatSession, 'isStreaming' | 'runtime'>
): ChatSessionInteractionState {
  return resolveChatInteractionState(session.isStreaming, session.runtime.status)
}

/** 是否有任何活跃 run（流式/运行中/等待交互）。等价于旧 `isStreaming || ACTIVE.has(status)`。 */
export function isChatInteractionBusy(state: ChatSessionInteractionState): boolean {
  return state !== 'idle'
}

/** run 是否在推进（流式或运行中）；等待交互不算推进（阻塞态由用户解锁）。 */
export function isChatInteractionRunActive(state: ChatSessionInteractionState): boolean {
  return state === 'streaming' || state === 'running'
}

export function isChatInteractionAwaiting(state: ChatSessionInteractionState): boolean {
  return state === 'awaiting-confirmation' || state === 'awaiting-input'
}

export function isChatSessionBusy(
  session: Pick<ChatSession, 'isStreaming' | 'runtime'>
): boolean {
  return isChatInteractionBusy(resolveChatSessionInteractionState(session))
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
  return !session.isStreaming || !ACTIVE_CHAT_RUN_STATUSES.has(session.runtime.status)
}

export function shouldStartPreparedChatExecution(
  session: Nullable<Pick<ChatSession, 'isStreaming' | 'runtime'>>,
  wasUserAborted: boolean
): boolean {
  return !!session && !wasUserAborted && !hasStaleStreamClaim(session)
}

export function hasStaleUserAbortForFreshSend(
  session: Pick<ChatSession, 'isStreaming' | 'runtime'>,
  wasUserAborted: boolean
): boolean {
  return wasUserAborted && hasStaleStreamClaim(session)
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
