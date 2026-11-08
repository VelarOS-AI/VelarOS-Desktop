import {
  ConversationRequestCacheEntries,
  isConversationRequestProjection,
} from '@shared/conversation/ConversationRequest'
import {
  type ChatSession,
  type ChatTurnContextSnapshot,
} from '@/hooks/chat/runtime/hooks/useChat/index'

/** 以请求身份缓存最近 24 个封存快照，修复回合与后续运行不会覆盖同序号的历史。 */
export function applyConversationRequestToSession(
  session: ChatSession,
  payload: unknown
): ChatSession {
  if (!isConversationRequestProjection(payload)) return session
  if (session.turnContexts.some((item) => item.id === payload.id)) return session
  const snapshot: ChatTurnContextSnapshot = {
    id: payload.id,
    timestamp: Date.now(),
    turn: payload.turn,
    requestSnapshot: payload,
  }
  return {
    ...session,
    turnContexts: [...session.turnContexts, snapshot].slice(-ConversationRequestCacheEntries),
    updatedAt: Date.now(),
  }
}
