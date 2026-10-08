import { useCallback, useSyncExternalStore } from 'react'

import {
  getRuntimeInspectionConsoleEntries,
  type RuntimeInspectionConsoleEntry,
} from '@/utils/debug/runtimeInspectionBuffer'

import {
  readStableConsoleSnapshot,
  subscribeDebugConsoleExternalStore,
} from './debugConsoleExternalStore'

const EMPTY_CONSOLE_ENTRIES: RuntimeInspectionConsoleEntry[] = []

export function useDebugConsoleEntries(enabled: boolean): RuntimeInspectionConsoleEntry[] {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!enabled) return () => {}

      return subscribeDebugConsoleExternalStore(onStoreChange)
    },
    [enabled]
  )

  const getSnapshot = useCallback(
    () =>
      enabled
        ? readStableConsoleSnapshot(getRuntimeInspectionConsoleEntries)
        : EMPTY_CONSOLE_ENTRIES,
    [enabled]
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
