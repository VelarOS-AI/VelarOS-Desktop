import { type TimerLease, TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import type { DebugIpcTapEvent } from './debugTraceTypes'

type DebugTracePersistenceSink = (sessionId: string, debugIpcTrace: DebugIpcTapEvent[]) => void

type DebugTraceSnapshotReader = (sessionId: string) => DebugIpcTapEvent[]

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

  for (const { sessionId } of scopes) sink(sessionId, snapshotReader(sessionId))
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
