import {
  getDebugLogStoreRevision,
  getDebugLogRecords,
  subscribeDebugLogRecords,
  type DebugLogPanelRecord,
} from './debugLogBridge'

type LogSnapshotCache = {
  storeRevision: number
  snapshot: DebugLogPanelRecord[]
}

const logSnapshotCache: { current: LogSnapshotCache | null } = { current: null }

export function subscribeDebugLogExternalStore(listener: () => void): () => void {
  return subscribeDebugLogRecords(() => {
    listener()
  })
}

export function readStableDebugLogSnapshot(): DebugLogPanelRecord[] {
  const storeRevision = getDebugLogStoreRevision()
  if (logSnapshotCache.current && logSnapshotCache.current.storeRevision === storeRevision) {
    return logSnapshotCache.current.snapshot
  }

  const snapshot = getDebugLogRecords()
  logSnapshotCache.current = {
    storeRevision,
    snapshot,
  }
  return snapshot
}
