import { isEmpty, isNonBlankString } from '@velaros-ai/core'

import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'

import { sortSessions } from '../../../state/session/chatSessionPersistence'

function hasLiveRuntime(session: Pick<ChatSession, 'isStreaming' | 'runtime'>): boolean {
  if (session.isStreaming) return true

  switch (session.runtime.status) {
    case 'awaiting-confirmation':
    case 'awaiting-input':
      return true
    default:
      return false
  }
}

function hasInMemoryContentOrLiveRun(session: ChatSession): boolean {
  return (
    (isNonBlankString(session.id) && isNonBlankString(session.folderId)) ||
    !isEmpty(session.messages) ||
    hasLiveRuntime(session)
  )
}

/**
 * 水合冲突的裁决：**内存里活着的 run 永远赢**——磁盘那份是这次 run 开始前的旧照片，
 * 用它覆盖等于把正在流式的回答抹掉。
 * 反向的一条：内存空而磁盘有消息时让磁盘赢（启动期的空壳会话不许覆盖历史）。
 * 两条之外按 updatedAt 比新旧。
 */
function shouldKeepInMemorySession(
  inMemorySession: ChatSession,
  diskSession: ChatSession
): boolean {
  if (hasLiveRuntime(inMemorySession)) return true
  if (isEmpty(inMemorySession.messages) && !isEmpty(diskSession.messages)) return false

  return inMemorySession.updatedAt > diskSession.updatedAt
}

export function mergeDiskSessionsPreservingInMemory(
  prev: ChatState,
  diskSessions: ChatSession[]
): ChatSession[] {
  const previousById = new Map(prev.sessions.map((session) => [session.id, session]))
  const diskIds = new Set(diskSessions.map((session) => session.id))
  const mergedDiskSessions = diskSessions.map((diskSession) => {
    const inMemorySession = previousById.get(diskSession.id)
    return inMemorySession && shouldKeepInMemorySession(inMemorySession, diskSession)
      ? inMemorySession
      : diskSession
  })
  const onlyInMemory = prev.sessions.filter(
    (session) => !diskIds.has(session.id) && hasInMemoryContentOrLiveRun(session)
  )
  return sortSessions([...mergedDiskSessions, ...onlyInMemory])
}
