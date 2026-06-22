import { useCallback, useSyncExternalStore } from 'react'

import {
  readStableDebugTraceSnapshot,
  subscribeDebugTraceExternalStore,
} from './debugTraceExternalStore'
import { getDebugIpcEntries } from './debugTraceSessionStore'
import type { DebugIpcTapEvent } from './debugTraceTypes'

const EMPTY_IPC_EVENTS: DebugIpcTapEvent[] = []

const ipcSnapshotCache: {
  current: Nullable<{
    scopeKey: string
    storeRevision: number
    snapshot: DebugIpcTapEvent[]
  }>
} = { current: null }

function getStableIpcSnapshot(
  sessionId?: LooseOptional<string>,
  workspaceContextId?: LooseOptional<string>
): DebugIpcTapEvent[] {
  return readStableDebugTraceSnapshot(
    sessionId,
    workspaceContextId,
    getDebugIpcEntries,
    ipcSnapshotCache
  )
}

export function useDebugIpcTrace(
  enabled: boolean,
  sessionId?: LooseOptional<string>,
  workspaceContextId?: LooseOptional<string>
): DebugIpcTapEvent[] {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!enabled) return () => {}

      return subscribeDebugTraceExternalStore(listener)
    },
    [enabled]
  )

  const getSnapshot = useCallback(
    () => (enabled ? getStableIpcSnapshot(sessionId, workspaceContextId) : EMPTY_IPC_EVENTS),
    [enabled, sessionId, workspaceContextId]
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
