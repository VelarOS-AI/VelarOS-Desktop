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

function normalizeWorkspaceContextId(workspaceContextId?: LooseOptional<string>): Nullable<string> {
  const normalized = workspaceContextId?.trim()
  return normalized ? normalized : null
}

function traceScopeKey(sessionId: string, workspaceContextId?: LooseOptional<string>): string {
  return createChatStreamScopeKey(sessionId.trim(), workspaceContextId)
}

function getOrCreateSessionTraces(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): SessionDebugTraces {
  const normalizedSessionId = sessionId.trim()
  const key = traceScopeKey(normalizedSessionId, workspaceContextId)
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
    workspaceContextId?: LooseOptional<string>
    debugNetworkTrace?: DebugNetworkEntry[]
    debugIpcTrace?: DebugIpcTapEvent[]
    workspaceContexts?: Array<{
      id: string
      debugNetworkTrace?: DebugNetworkEntry[]
      debugIpcTrace?: DebugIpcTapEvent[]
    }>
  },
  options: { emit?: boolean } = {}
): void {
  const normalizedSessionId = input.id.trim()
  if (!normalizedSessionId) return

  sessions.set(traceScopeKey(normalizedSessionId, input.workspaceContextId), {
    network: [...(input.debugNetworkTrace ?? [])],
    ipc: [...(input.debugIpcTrace ?? [])],
  })
  for (const context of input.workspaceContexts ?? []) {
    const workspaceContextId = normalizeWorkspaceContextId(context.id)
    if (!workspaceContextId) continue

    sessions.set(traceScopeKey(normalizedSessionId, workspaceContextId), {
      network: [...(context.debugNetworkTrace ?? [])],
      ipc: [...(context.debugIpcTrace ?? [])],
    })
  }
  if (!isFalse(options.emit)) {
    emit()
  }
}

export function hydrateDebugTraceStoreFromSessions(
  sessionList: ReadonlyArray<{
    id: string
    debugNetworkTrace?: DebugNetworkEntry[]
    debugIpcTrace?: DebugIpcTapEvent[]
    workspaceContexts?: Array<{
      id: string
      debugNetworkTrace?: DebugNetworkEntry[]
      debugIpcTrace?: DebugIpcTapEvent[]
    }>
  }>
): void {
  for (const session of sessionList) {
    hydrateDebugTraceStoreFromSession(session, { emit: false })
  }
  emit()
}

export function exportDebugTraceStoreForSession(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): SessionDebugTraces {
  const traces = sessions.get(traceScopeKey(sessionId, workspaceContextId))
  return {
    network: traces ? [...traces.network] : [],
    ipc: traces ? [...traces.ipc] : [],
  }
}

export function appendDebugNetworkEntry(entry: Omit<DebugNetworkEntry, 'id'>): DebugNetworkEntry {
  const normalizedSessionId = entry.sessionId.trim()
  const workspaceContextId = normalizeWorkspaceContextId(entry.workspaceContextId)
  const traces = getOrCreateSessionTraces(normalizedSessionId, workspaceContextId)
  const nextEntry: DebugNetworkEntry = {
    ...entry,
    sessionId: normalizedSessionId,
    workspaceContextId: toOptional(workspaceContextId),
    id: `network-${entry.startedAt}-${Math.random().toString(36).slice(2, 8)}`,
  }
  traces.network = [...traces.network.slice(-(MAX_NETWORK_ENTRIES_PER_SESSION - 1)), nextEntry]
  emit()
  notifyDebugTracePersistence(normalizedSessionId, workspaceContextId)
  return nextEntry
}

export function appendDebugIpcEntry(entry: DebugIpcTapEvent): void {
  const normalizedSessionId = entry.sessionId.trim()
  const workspaceContextId = normalizeWorkspaceContextId(entry.workspaceContextId)
  const traces = getOrCreateSessionTraces(normalizedSessionId, workspaceContextId)
  traces.ipc = [
    ...traces.ipc.slice(-(MAX_IPC_EVENTS_PER_SESSION - 1)),
    {
      ...entry,
      sessionId: normalizedSessionId,
      workspaceContextId: toOptional(workspaceContextId),
    },
  ]
  emit()
  notifyDebugTracePersistence(normalizedSessionId, workspaceContextId)
}

export function getDebugNetworkEntries(
  sessionId?: LooseOptional<string>,
  workspaceContextId?: LooseOptional<string>
): DebugNetworkEntry[] {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  if (!normalizedSessionId) return [...sessions.values()].flatMap((traces) => traces.network)

  return [...(sessions.get(traceScopeKey(normalizedSessionId, workspaceContextId))?.network ?? [])]
}

export function getDebugIpcEntries(
  sessionId?: LooseOptional<string>,
  workspaceContextId?: LooseOptional<string>
): DebugIpcTapEvent[] {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  if (!normalizedSessionId) return [...sessions.values()].flatMap((traces) => traces.ipc)

  return [...(sessions.get(traceScopeKey(normalizedSessionId, workspaceContextId))?.ipc ?? [])]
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
