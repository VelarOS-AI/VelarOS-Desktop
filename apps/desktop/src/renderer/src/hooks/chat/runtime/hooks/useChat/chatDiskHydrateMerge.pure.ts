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

function hasLiveWorkspaceContext(session: ChatSession): boolean {
  return [session].some((context) => hasLiveRuntime(context))
}

function hasWorkspaceContextContent(session: ChatSession): boolean {
  return [session].some((context) => !isEmpty(context.messages))
}

function hasInMemoryContentOrLiveRun(session: ChatSession): boolean {
  return (
    (isNonBlankString(session.id) && isNonBlankString(session.folderId)) ||
    !isEmpty(session.messages) ||
    hasWorkspaceContextContent(session) ||
    hasLiveWorkspaceContext(session)
  )
}

function shouldKeepInMemorySession(
  inMemorySession: ChatSession,
  diskSession: ChatSession
): boolean {
  if (hasLiveRuntime(inMemorySession)) return true
  if (hasLiveWorkspaceContext(inMemorySession)) return true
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
