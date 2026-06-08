import { useSyncExternalStore } from 'react'

import { getDebugIpcEvents, subscribeDebugTraceStore } from './debugTraceSessionStore'
import type { DebugIpcTapEvent } from './debugIpcTap'

function subscribe(listener: () => void): () => void {
  return subscribeDebugTraceStore(listener)
}

function getSnapshot(sessionId?: LooseOptional<string>): DebugIpcTapEvent[] {
  return getDebugIpcEvents(sessionId)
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
