import { type TimerLease, TimerScope } from '@velaros-ai/core/utils/TimerScope'

import type { DebugIpcTapEvent, DebugNetworkEntry } from './debugTraceTypes'

interface DebugTracePersistenceSnapshot {
  debugNetworkTrace: DebugNetworkEntry[]
  debugIpcTrace: DebugIpcTapEvent[]
}

interface DebugTraceStoreSnapshot {
  network: DebugNetworkEntry[]
  ipc: DebugIpcTapEvent[]
}

type DebugTracePersistenceSink = (
  sessionId: string,
  snapshot: DebugTracePersistenceSnapshot
) => void

type DebugTraceSnapshotReader = (sessionId: string) => DebugTraceStoreSnapshot

const PERSIST_DEBOUNCE_MS = 400
const persistenceTimers = new TimerScope({ name: 'debugTracePersistence' })

let sink: Nullable<DebugTracePersistenceSink> = null
let snapshotReader: Nullable<DebugTraceSnapshotReader> = null
const pendingScopes = new Map<string, { sessionId: string }>()
let persistTimer: Nullable<TimerLease> = null

export function registerDebugTracePersistenceSink(
  nextSink: DebugTracePersistenceSink,
  nextSnapshotReader: DebugTraceSnapshotReader
): () => void {
  sink = nextSink
  snapshotReader = nextSnapshotReader
  return () => {
    if (sink === nextSink) {
      sink = null
      snapshotReader = null
    }
  }
}

function flushPendingDebugTracePersistence(): void {
  persistTimer = null
  if (!sink || !snapshotReader) {
    pendingScopes.clear()
    return
  }

  const scopes = [...pendingScopes.values()]
  pendingScopes.clear()

  for (const { sessionId } of scopes) {
    const traces = snapshotReader(sessionId)
    sink(sessionId, {
      debugNetworkTrace: traces.network,
      debugIpcTrace: traces.ipc,
    })
  }
}

export function notifyDebugTracePersistence(sessionId: string): void {
  const normalizedSessionId = sessionId.trim()
  if (!normalizedSessionId) return

  pendingScopes.set(normalizedSessionId, { sessionId: normalizedSessionId })
  if (persistTimer) return

  persistTimer = persistenceTimers.after(PERSIST_DEBOUNCE_MS, flushPendingDebugTracePersistence, {
    label: 'debug-trace-persistence.flush',
  })
}

export function flushDebugTracePersistenceNow(): void {
  if (persistTimer) {
    persistTimer.cancel()
    persistTimer = null
  }
  flushPendingDebugTracePersistence()
}
