import { useCallback, useSyncExternalStore } from 'react'

import {
  readStableDebugLogSnapshot,
  subscribeDebugLogExternalStore,
} from './debugLogExternalStore'
import type { DebugLogPanelRecord } from './debugLogBridge'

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
