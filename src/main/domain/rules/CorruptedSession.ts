import type { ChatSessionStateDiskEntry } from '@velaros/ipc'

import { isFiniteNumber, isNonBlankString, isPlainObject } from '@velaros-ai/velaros/core'

/** 只提取可辨认的当前会话摘要，不尝试解释或迁移损坏的正文。 */
export function describeCorruptedSession(
  value: unknown,
  owns: (sessionId: string) => boolean
): Nullable<ChatSessionStateDiskEntry> {
  if (!isPlainObject(value) || !isNonBlankString(value.sessionId) || !owns(value.sessionId))
    return null
  const session =
    isPlainObject(value.session) && value.session.id === value.sessionId ? value.session : {}
  return {
    sessionId: value.sessionId,
    corrupted: true,
    data: JSON.stringify({
      id: value.sessionId,
      title: isNonBlankString(session.title) ? session.title : undefined,
      createdAt: isFiniteNumber(session.createdAt) ? session.createdAt : 0,
      updatedAt: isFiniteNumber(session.updatedAt) ? session.updatedAt : 0,
    }),
    payloads: {},
  }
}
