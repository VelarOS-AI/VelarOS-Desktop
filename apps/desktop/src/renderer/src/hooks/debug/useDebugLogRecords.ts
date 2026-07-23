import { useCallback, useSyncExternalStore } from 'react'

import type { DebugLogPanelRecord } from './debugLogBridge'
import {
  readStableDebugLogSnapshot,
  subscribeDebugLogExternalStore,
} from './debugLogExternalStore'

const EMPTY_LOG_RECORDS: DebugLogPanelRecord[] = []

export function useDebugLogRecords(enabled: boolean): DebugLogPanelRecord[] {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!enabled) return () => {}

      return subscribeDebugLogExternalStore(onStoreChange)
    },
    [enabled]
  )

  const getSnapshot = useCallback(
    () => (enabled ? readStableDebugLogSnapshot() : EMPTY_LOG_RECORDS),
    [enabled]
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
