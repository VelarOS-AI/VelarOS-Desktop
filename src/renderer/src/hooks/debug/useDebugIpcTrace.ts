import { useCallback, useSyncExternalStore } from 'react'

import {
  readStableDebugTraceSnapshot,
  subscribeDebugTraceExternalStore,
} from './debugTraceExternalStore'
import { getDebugIpcEntries } from './debugTraceSessionStore'
import type { DebugIpcTapEvent } from './debugTraceTypes'

const EMPTY_IPC_EVENTS: DebugIpcTapEvent[] = []

const ipcSnapshotCache: {
  current: {
    sessionId: string
    storeRevision: number
    snapshot: DebugIpcTapEvent[]
  } | null
} = { current: null }

function getStableIpcSnapshot(sessionId?: LooseOptional<string>): DebugIpcTapEvent[] {
  return readStableDebugTraceSnapshot(sessionId ?? undefined, getDebugIpcEntries, ipcSnapshotCache)
}

export function useDebugIpcTrace(
  enabled: boolean,
  sessionId?: LooseOptional<string>
): DebugIpcTapEvent[] {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!enabled) return () => {}

      return subscribeDebugTraceExternalStore(listener)
    },
    [enabled]
  )

  const getSnapshot = useCallback(
    () => (enabled ? getStableIpcSnapshot(sessionId) : EMPTY_IPC_EVENTS),
    [enabled, sessionId]
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
