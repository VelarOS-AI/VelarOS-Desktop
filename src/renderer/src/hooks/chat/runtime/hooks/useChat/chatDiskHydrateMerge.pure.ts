import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'

import { sortSessions } from '../../../state/session/chatSessionPersistence'

function shouldKeepInMemorySession(
  inMemorySession: ChatSession,
  diskSession: ChatSession
): boolean {
  if (inMemorySession.isStreaming) return true
  if (inMemorySession.runtime.status === 'awaiting-confirmation') return true
  if (inMemorySession.runtime.status === 'awaiting-input') return true
  if (inMemorySession.messages.isEmpty && !diskSession.messages.isEmpty) return false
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
    (session) => !diskIds.has(session.id) && !session.messages.isEmpty
  )
  return sortSessions([...mergedDiskSessions, ...onlyInMemory])
}
