import { useCallback, useSyncExternalStore } from 'react'

import {
  getRuntimeInspectionConsoleEntries,
  type RuntimeInspectionConsoleEntry,
  subscribeRuntimeInspectionConsoleEntries,
} from '@/utils/debug/runtimeInspectionBuffer'

const EMPTY_CONSOLE_ENTRIES: RuntimeInspectionConsoleEntry[] = []

export function useDebugConsoleEntries(enabled: boolean): RuntimeInspectionConsoleEntry[] {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!enabled) return () => {}

      return subscribeRuntimeInspectionConsoleEntries(onStoreChange)
    },
    [enabled]
  )

  const getSnapshot = useCallback(
    () => (enabled ? getRuntimeInspectionConsoleEntries() : EMPTY_CONSOLE_ENTRIES),
    [enabled]
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
