import { useCallback, useSyncExternalStore } from 'react'

import {
  readStableDebugTraceSnapshot,
  subscribeDebugTraceExternalStore,
} from './debugTraceExternalStore'
import { getDebugNetworkEntries } from './debugTraceSessionStore'

export type { DebugNetworkEntry } from './debugTraceTypes'

const EMPTY_NETWORK_ENTRIES: ReturnType<typeof getDebugNetworkEntries> = []

const networkSnapshotCache: {
  current: Nullable<{
    scopeKey: string
    storeRevision: number
    snapshot: ReturnType<typeof getDebugNetworkEntries>
  }>
} = { current: null }

function getStableNetworkSnapshot(
  sessionId?: LooseOptional<string>,
  workspaceContextId?: LooseOptional<string>
) {
  return readStableDebugTraceSnapshot(
    sessionId,
    workspaceContextId,
    getDebugNetworkEntries,
    networkSnapshotCache
  )
}

export function useDebugNetworkTrace(
  enabled: boolean,
  sessionId?: LooseOptional<string>,
  workspaceContextId?: LooseOptional<string>
) {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!enabled) return () => {}

      return subscribeDebugTraceExternalStore(listener)
    },
    [enabled]
  )

  const getSnapshot = useCallback(
    () => (enabled ? getStableNetworkSnapshot(sessionId, workspaceContextId) : EMPTY_NETWORK_ENTRIES),
    [enabled, sessionId, workspaceContextId]
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
