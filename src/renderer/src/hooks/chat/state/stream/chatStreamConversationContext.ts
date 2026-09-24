import { isPlainObject, isString } from '@velaros-ai/core'
import type { ConversationRequestProjection } from '@shared/conversation/ConversationRequest'
import type { ChatSession } from '@hooks/chat'
import { appendAssistantRaw } from '../session/chatSessionTraceState'

/** 校验有限大小的只读调试信封，缺失计量必须为 null。 */
function isConversationRequest(value: unknown): value is ConversationRequestProjection {
  if (
    !isPlainObject(value) ||
    !isString(value.id) ||
    !value.id.startsWith('conversation:request:') ||
    typeof value.turn !== 'number' ||
    !Number.isSafeInteger(value.turn) ||
    value.turn < 1 ||
    typeof value.repair !== 'number' ||
    !Number.isSafeInteger(value.repair) ||
    value.repair < 0 ||
    !isPlainObject(value.summary)
  )
    return false
  const s = value.summary
  return (
    isString(s.model) &&
    isString(s.fingerprint) &&
    (s.inputTokens === null ||
      (typeof s.inputTokens === 'number' &&
        Number.isSafeInteger(s.inputTokens) &&
        s.inputTokens >= 0)) &&
    (s.precision === null || s.precision === 'exact' || s.precision === 'estimate') &&
    (s.basis === null || isString(s.basis)) &&
    typeof s.outputTokens === 'number' &&
    Number.isSafeInteger(s.outputTokens) &&
    s.outputTokens >= 0 &&
    isString(s.system) &&
    s.system.length <= 8000 &&
    isString(s.messages) &&
    s.messages.length <= 24000 &&
    typeof s.systemTruncated === 'boolean' &&
    typeof s.messagesTruncated === 'boolean' &&
    typeof s.mediaOmitted === 'boolean'
  )
}

/** 以请求身份缓存最近 24 个封存快照，修复回合与后续运行不会覆盖同序号的历史。 */
export function applyConversationRequestToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationRequest(payload)) return session
  if (session.turnContexts.some((item) => item.id === payload.id)) return session
  const base = appendAssistantRaw([], {
    kind: 'assistant-raw',
    turn: payload.turn,
    content: null,
  })[0]!
  const snapshot = {
    ...base,
    id: payload.id,
    requestSnapshot: payload,
    systemPrompt: payload.summary.system,
    messages: [{ role: 'request', content: payload.summary.messages }],
  }
  return {
    ...session,
    turnContexts: [...session.turnContexts, snapshot].slice(-24),
    updatedAt: Date.now(),
  }
}
