import type { ChatRunStatus, ChatSession } from '@/hooks/chat/runtime/models/chatTypes'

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
