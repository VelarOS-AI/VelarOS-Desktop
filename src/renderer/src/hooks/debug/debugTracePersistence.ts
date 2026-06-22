import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import { exportDebugTraceStoreForSession } from './debugTraceSessionStore'
import type { DebugIpcTapEvent, DebugNetworkEntry } from './debugTraceTypes'

export interface DebugTracePersistenceSnapshot {
  debugNetworkTrace: DebugNetworkEntry[]
  debugIpcTrace: DebugIpcTapEvent[]
}

type DebugTracePersistenceSink = (
  sessionId: string,
  snapshot: DebugTracePersistenceSnapshot,
  workspaceContextId?: LooseOptional<string>
) => void

const PERSIST_DEBOUNCE_MS = 400
const persistenceTimers = new TimerScope({ name: 'debugTracePersistence' })

let sink: Nullable<DebugTracePersistenceSink> = null
const pendingScopes = new Map<string, { sessionId: string; workspaceContextId?: string }>()
let persistTimer: Nullable<TimerLease> = null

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
    pendingScopes.clear()
    return
  }

  const scopes = [...pendingScopes.values()]
  pendingScopes.clear()

  for (const { sessionId, workspaceContextId } of scopes) {
    const traces = exportDebugTraceStoreForSession(sessionId, workspaceContextId)
    sink(
      sessionId,
      {
        debugNetworkTrace: traces.network,
        debugIpcTrace: traces.ipc,
      },
      workspaceContextId
    )
  }
}

export function notifyDebugTracePersistence(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): void {
  const normalizedSessionId = sessionId.trim()
  if (!normalizedSessionId) return
  const normalizedContextId = workspaceContextId?.trim()
  const scopeKey = normalizedContextId
    ? `${normalizedSessionId}\0${normalizedContextId}`
    : normalizedSessionId

  pendingScopes.set(scopeKey, {
    sessionId: normalizedSessionId,
    workspaceContextId: toOptional(normalizedContextId),
  })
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
