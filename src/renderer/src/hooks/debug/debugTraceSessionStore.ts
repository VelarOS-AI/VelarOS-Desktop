import { isFalse, trimmedStringOrEmpty } from '@velaros/core'
import { createChatStreamScopeKey, readChatStreamSourceSessionId } from '@velaros/core/chat-stream'

import { notifyDebugTracePersistence } from './debugTracePersistence'
import type { DebugIpcTapEvent, DebugNetworkEntry } from './debugTraceTypes'

const MAX_NETWORK_ENTRIES_PER_SESSION = 120
const MAX_IPC_EVENTS_PER_SESSION = 200

export interface SessionDebugTraces {
  network: DebugNetworkEntry[]
  ipc: DebugIpcTapEvent[]
}

const sessions = new Map<string, SessionDebugTraces>()
const listeners = new Set<() => void>()
let storeRevision = 0

export function getDebugTraceStoreRevision(): number {
  return storeRevision
}

function emit(): void {
  storeRevision += 1
  listeners.forEach((listener) => listener())
}

// member=session：debug trace 按 sessionId 唯一分区（scope key 即 sessionId）。
function traceScopeKey(sessionId: string): string {
  return createChatStreamScopeKey(sessionId.trim())
}

function getOrCreateSessionTraces(sessionId: string): SessionDebugTraces {
  const key = traceScopeKey(sessionId.trim())
  let traces = sessions.get(key)
  if (!traces) {
    traces = { network: [], ipc: [] }
    sessions.set(key, traces)
  }
  return traces
}

export function hydrateDebugTraceStoreFromSession(
  input: {
    id: string
    debugNetworkTrace?: DebugNetworkEntry[]
    debugIpcTrace?: DebugIpcTapEvent[]
  },
  options: { emit?: boolean } = {}
): void {
  const normalizedSessionId = input.id.trim()
  if (!normalizedSessionId) return

  sessions.set(traceScopeKey(normalizedSessionId), {
    network: [...(input.debugNetworkTrace ?? [])],
    ipc: [...(input.debugIpcTrace ?? [])],
  })
  if (!isFalse(options.emit)) {
    emit()
  }
}

export function hydrateDebugTraceStoreFromSessions(
  sessionList: ReadonlyArray<{
    id: string
    debugNetworkTrace?: DebugNetworkEntry[]
    debugIpcTrace?: DebugIpcTapEvent[]
  }>
): void {
  for (const session of sessionList) {
    hydrateDebugTraceStoreFromSession(session, { emit: false })
  }
  emit()
}

export function exportDebugTraceStoreForSession(sessionId: string): SessionDebugTraces {
  const traces = sessions.get(traceScopeKey(sessionId))
  return {
    network: traces ? [...traces.network] : [],
    ipc: traces ? [...traces.ipc] : [],
  }
}

export function appendDebugNetworkEntry(entry: Omit<DebugNetworkEntry, 'id'>): DebugNetworkEntry {
  const normalizedSessionId = entry.sessionId.trim()
  const traces = getOrCreateSessionTraces(normalizedSessionId)
  const nextEntry: DebugNetworkEntry = {
    ...entry,
    sessionId: normalizedSessionId,
    id: `network-${entry.startedAt}-${Math.random().toString(36).slice(2, 8)}`,
  }
  traces.network = [...traces.network.slice(-(MAX_NETWORK_ENTRIES_PER_SESSION - 1)), nextEntry]
  emit()
  notifyDebugTracePersistence(normalizedSessionId)
  return nextEntry
}

export function appendDebugIpcEntry(entry: DebugIpcTapEvent): void {
  const normalizedSessionId = entry.sessionId.trim()
  const traces = getOrCreateSessionTraces(normalizedSessionId)
  traces.ipc = [
    ...traces.ipc.slice(-(MAX_IPC_EVENTS_PER_SESSION - 1)),
    {
      ...entry,
      sessionId: normalizedSessionId,
    },
  ]
  emit()
  notifyDebugTracePersistence(normalizedSessionId)
}

export function getDebugNetworkEntries(
  sessionId?: LooseOptional<string>
): DebugNetworkEntry[] {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  if (!normalizedSessionId) return [...sessions.values()].flatMap((traces) => traces.network)

  return [...(sessions.get(traceScopeKey(normalizedSessionId))?.network ?? [])]
}

export function getDebugIpcEntries(
  sessionId?: LooseOptional<string>
): DebugIpcTapEvent[] {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  if (!normalizedSessionId) return [...sessions.values()].flatMap((traces) => traces.ipc)

  return [...(sessions.get(traceScopeKey(normalizedSessionId))?.ipc ?? [])]
}

export function subscribeDebugTraceStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function clearDebugTraceStoreForSession(sessionId: string): void {
  const normalizedSessionId = sessionId.trim()
  if (!normalizedSessionId) return

  for (const key of sessions.keys()) {
    if (readChatStreamSourceSessionId(key) === normalizedSessionId) {
      sessions.delete(key)
    }
  }
  emit()
}
