import { trimmedStringOrEmpty } from '@velaros-ai/velaros/core'

import { notifyDebugTracePersistence } from './debugTracePersistence'
import type { DebugIpcTapEvent } from './debugTraceTypes'

const MAX_IPC_EVENTS_PER_SESSION = 200

const sessions = new Map<string, DebugIpcTapEvent[]>()
const listeners = new Set<() => void>()
let storeRevision = 0

export function getDebugTraceStoreRevision(): number {
  return storeRevision
}

function emit(): void {
  storeRevision += 1
  listeners.forEach((listener) => listener())
}

/** 启动时从落盘会话恢复每个会话的 IPC 调用记录。 */
export function hydrateDebugTraceStoreFromSessions(
  sessionList: ReadonlyArray<{ id: string; debugIpcTrace?: DebugIpcTapEvent[] }>
): void {
  for (const session of sessionList) {
    const sessionId = session.id.trim()
    if (sessionId) sessions.set(sessionId, [...(session.debugIpcTrace ?? [])])
  }
  emit()
}

export function exportDebugTraceStoreForSession(sessionId: string): DebugIpcTapEvent[] {
  return [...(sessions.get(sessionId.trim()) ?? [])]
}

export function appendDebugIpcEntry(entry: DebugIpcTapEvent): void {
  const sessionId = entry.sessionId.trim()
  const entries = sessions.get(sessionId) ?? []
  sessions.set(sessionId, [
    ...entries.slice(-(MAX_IPC_EVENTS_PER_SESSION - 1)),
    { ...entry, sessionId },
  ])
  emit()
  notifyDebugTracePersistence(sessionId)
}

export function getDebugIpcEntries(sessionId?: LooseOptional<string>): DebugIpcTapEvent[] {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  if (!normalizedSessionId) return [...sessions.values()].flat()

  return [...(sessions.get(normalizedSessionId) ?? [])]
}

export function subscribeDebugTraceStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
