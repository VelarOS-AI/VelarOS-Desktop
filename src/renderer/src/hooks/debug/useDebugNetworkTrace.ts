import { useSyncExternalStore } from 'react'

import {
  getDebugNetworkEntries,
  subscribeDebugTraceStore,
} from './debugTraceSessionStore'

export type { DebugNetworkEntry } from './debugTraceTypes'

type FilteredSnapshotCache = {
  sessionId: string
  sourceRevision: number
  filtered: ReturnType<typeof getDebugNetworkEntries>
}

let sourceRevision = 0
let filteredSnapshotCache: FilteredSnapshotCache | null = null

function bumpSourceRevision(): void {
  sourceRevision += 1
  filteredSnapshotCache = null
}

function getSnapshot(sessionId?: LooseOptional<string>) {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  const sourceEntries = getDebugNetworkEntries(normalizedSessionId || undefined)

  if (
    filteredSnapshotCache &&
    filteredSnapshotCache.sessionId === normalizedSessionId &&
    filteredSnapshotCache.sourceRevision === sourceRevision
  ) {
    return filteredSnapshotCache.filtered
  }

  filteredSnapshotCache = {
    sessionId: normalizedSessionId,
    sourceRevision,
    filtered: sourceEntries,
  }
  return sourceEntries
}

function subscribe(listener: () => void): () => void {
  return subscribeDebugTraceStore(() => {
    bumpSourceRevision()
    listener()
  })
}

export function useDebugNetworkTrace(
  _subscribeToUpdates: boolean,
  sessionId?: LooseOptional<string>
) {
  return useSyncExternalStore(
    subscribe,
    () => getSnapshot(sessionId),
    () => getSnapshot(sessionId)
  )
}
