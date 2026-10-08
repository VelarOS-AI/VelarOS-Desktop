import {
  getRuntimeInspectionConsoleRevision,
  type RuntimeInspectionConsoleEntry,
  subscribeRuntimeInspectionConsoleEntries,
} from '@/utils/debug/runtimeInspectionBuffer'

type ConsoleSnapshotCache = {
  storeRevision: number
  snapshot: RuntimeInspectionConsoleEntry[]
}

const consoleSnapshotCache: { current: Nullable<ConsoleSnapshotCache> } = { current: null }

export function subscribeDebugConsoleExternalStore(listener: () => void): () => void {
  return subscribeRuntimeInspectionConsoleEntries(() => {
    listener()
  })
}

export function readStableConsoleSnapshot(
  readEntries: () => RuntimeInspectionConsoleEntry[]
): RuntimeInspectionConsoleEntry[] {
  const storeRevision = getRuntimeInspectionConsoleRevision()
  if (consoleSnapshotCache.current && consoleSnapshotCache.current.storeRevision === storeRevision)
    return consoleSnapshotCache.current.snapshot

  const snapshot = readEntries()
  consoleSnapshotCache.current = {
    storeRevision,
    snapshot,
  }
  return snapshot
}
