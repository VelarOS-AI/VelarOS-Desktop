import { trimmedStringOrEmpty } from '@velaros/core'
import { createChatStreamScopeKey } from '@velaros/core/chat-stream'

import {
  getDebugTraceStoreRevision,
  subscribeDebugTraceStore,
} from './debugTraceSessionStore'

type SnapshotCache<T> = {
  scopeKey: string
  storeRevision: number
  snapshot: T
}

export function subscribeDebugTraceExternalStore(listener: () => void): () => void {
  return subscribeDebugTraceStore(listener)
}

export function readStableDebugTraceSnapshot<T>(
  sessionId: LooseOptional<string>,
  readEntries: (sessionId?: LooseOptional<string>) => T,
  cache: { current: Nullable<SnapshotCache<T>> }
): T {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  const scopeKey = createChatStreamScopeKey(normalizedSessionId)
  const storeRevision = getDebugTraceStoreRevision()
  if (
    cache.current &&
    cache.current.scopeKey === scopeKey &&
    cache.current.storeRevision === storeRevision
  ) return cache.current.snapshot

  const snapshot = readEntries(normalizedSessionId)
  cache.current = {
    scopeKey,
    storeRevision,
    snapshot,
  }
  return snapshot
}
