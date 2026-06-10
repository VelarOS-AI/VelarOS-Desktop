import {
  getDebugTraceStoreRevision,
  subscribeDebugTraceStore,
} from './debugTraceSessionStore'

type SnapshotCache<T> = {
  sessionId: string
  storeRevision: number
  snapshot: T
}

export function subscribeDebugTraceExternalStore(listener: () => void): () => void {
  return subscribeDebugTraceStore(listener)
}

export function readStableDebugTraceSnapshot<T>(
  sessionId: string | undefined,
  readEntries: (sessionId?: string) => T,
  cache: { current: SnapshotCache<T> | null }
): T {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  const storeRevision = getDebugTraceStoreRevision()
  if (
    cache.current &&
    cache.current.sessionId === normalizedSessionId &&
    cache.current.storeRevision === storeRevision
  ) {
    return cache.current.snapshot
  }

  const snapshot = readEntries(normalizedSessionId || undefined)
  cache.current = {
    sessionId: normalizedSessionId,
    storeRevision,
    snapshot,
  }
  return snapshot
}
