import type { DebugIpcTapEvent, DebugNetworkEntry } from './debugTraceTypes'
import { notifyDebugTracePersistence } from './debugTracePersistence'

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

function getOrCreateSessionTraces(sessionId: string): SessionDebugTraces {
  const normalizedSessionId = sessionId.trim()
  let traces = sessions.get(normalizedSessionId)
  if (!traces) {
    traces = { network: [], ipc: [] }
    sessions.set(normalizedSessionId, traces)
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

  sessions.set(normalizedSessionId, {
    network: [...(input.debugNetworkTrace ?? [])],
    ipc: [...(input.debugIpcTrace ?? [])],
  })
  if (options.emit !== false) {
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
  const traces = sessions.get(sessionId.trim())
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
  traces.ipc = [...traces.ipc.slice(-(MAX_IPC_EVENTS_PER_SESSION - 1)), entry]
  emit()
  notifyDebugTracePersistence(normalizedSessionId)
}

export function getDebugNetworkEntries(sessionId?: LooseOptional<string>): DebugNetworkEntry[] {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  if (!normalizedSessionId) {
    return [...sessions.values()].flatMap((traces) => traces.network)
  }

  return [...(sessions.get(normalizedSessionId)?.network ?? [])]
}

export function getDebugIpcEntries(sessionId?: LooseOptional<string>): DebugIpcTapEvent[] {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  if (!normalizedSessionId) {
    return [...sessions.values()].flatMap((traces) => traces.ipc)
  }

  return [...(sessions.get(normalizedSessionId)?.ipc ?? [])]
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

  sessions.delete(normalizedSessionId)
  emit()
}
