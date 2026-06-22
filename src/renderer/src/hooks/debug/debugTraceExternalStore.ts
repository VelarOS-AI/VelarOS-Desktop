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
  workspaceContextId: LooseOptional<string>,
  readEntries: (sessionId?: LooseOptional<string>, workspaceContextId?: LooseOptional<string>) => T,
  cache: { current: Nullable<SnapshotCache<T>> }
): T {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  const normalizedContextId = trimmedStringOrEmpty(workspaceContextId)
  const scopeKey = createChatStreamScopeKey(normalizedSessionId, toOptional(normalizedContextId))
  const storeRevision = getDebugTraceStoreRevision()
  if (
    cache.current &&
    cache.current.scopeKey === scopeKey &&
    cache.current.storeRevision === storeRevision
  ) return cache.current.snapshot

  const snapshot = readEntries(normalizedSessionId, toOptional(normalizedContextId))
  cache.current = {
    scopeKey,
    storeRevision,
    snapshot,
  }
  return snapshot
}
