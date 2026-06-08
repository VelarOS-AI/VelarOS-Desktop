import { useSyncExternalStore } from 'react'

import { getDebugIpcEntries, subscribeDebugTraceStore } from './debugTraceSessionStore'
import type { DebugIpcTapEvent } from './debugTraceTypes'

function subscribe(listener: () => void): () => void {
  return subscribeDebugTraceStore(listener)
}

function getSnapshot(sessionId?: LooseOptional<string>): DebugIpcTapEvent[] {
  return getDebugIpcEntries(sessionId)
}

export function useDebugIpcTrace(
  _enabled: boolean,
  sessionId?: LooseOptional<string>
): DebugIpcTapEvent[] {
  return useSyncExternalStore(
    subscribe,
    () => getSnapshot(sessionId),
    () => getSnapshot(sessionId)
  )
}
