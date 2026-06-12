import { exportDebugTraceStoreForSession } from './debugTraceSessionStore'
import type { DebugIpcTapEvent, DebugNetworkEntry } from './debugTraceTypes'

export interface DebugTracePersistenceSnapshot {
  debugNetworkTrace: DebugNetworkEntry[]
  debugIpcTrace: DebugIpcTapEvent[]
}

type DebugTracePersistenceSink = (
  sessionId: string,
  snapshot: DebugTracePersistenceSnapshot
) => void

const PERSIST_DEBOUNCE_MS = 400

let sink: Nullable<DebugTracePersistenceSink> = null
const pendingSessionIds = new Set<string>()
let persistTimer: Nullable<ReturnType<typeof setTimeout>> = null

export function registerDebugTracePersistenceSink(nextSink: DebugTracePersistenceSink): () => void {
  sink = nextSink
  return () => {
    if (sink === nextSink) {
      sink = null
    }
  }
}

function flushPendingDebugTracePersistence(): void {
  persistTimer = null
  if (!sink) {
    pendingSessionIds.clear()
    return
  }

  const sessionIds = [...pendingSessionIds]
  pendingSessionIds.clear()

  for (const sessionId of sessionIds) {
    const traces = exportDebugTraceStoreForSession(sessionId)
    sink(sessionId, {
      debugNetworkTrace: traces.network,
      debugIpcTrace: traces.ipc,
    })
  }
}

export function notifyDebugTracePersistence(sessionId: string): void {
  const normalizedSessionId = sessionId.trim()
  if (!normalizedSessionId) return

  pendingSessionIds.add(normalizedSessionId)
  if (persistTimer) return

  persistTimer = setTimeout(() => {
    flushPendingDebugTracePersistence()
  }, PERSIST_DEBOUNCE_MS)
}

export function flushDebugTracePersistenceNow(): void {
  if (persistTimer) {
    clearTimeout(persistTimer)
    persistTimer = null
  }
  flushPendingDebugTracePersistence()
}
