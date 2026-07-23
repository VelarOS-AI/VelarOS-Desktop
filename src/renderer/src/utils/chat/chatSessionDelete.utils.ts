import { isEmpty,toNullable } from '@velaros/core'

import type { ChatSession, ChatSessionKind } from '@hooks/chat/runtime/models/chatTypes'

/** 删除会话后决定下一个 activeSessionId；仅在被删的是当前活跃会话时重选。 */
type SessionIdentity = Pick<ChatSession, 'id' | 'kind'>

export function pickNextActiveSessionIdAfterDelete(
  deletedSession: SessionIdentity,
  remainingSessions: readonly SessionIdentity[],
  previousActiveSessionId: string
): Nullable<string> {
  if (previousActiveSessionId !== deletedSession.id) return previousActiveSessionId

  return toNullable(remainingSessions.find((session) => session.kind === deletedSession.kind)?.id)
}

export function shouldCreateSessionAfterDelete(
  deletedKind: ChatSessionKind,
  remainingSessions: readonly SessionIdentity[]
): boolean {
  return (
    isEmpty(remainingSessions) ||
    !remainingSessions.some((session) => session.kind === deletedKind)
  )
}
