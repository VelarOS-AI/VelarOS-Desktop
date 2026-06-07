import { useEffect, useState } from 'react'

import {
  getRuntimeInspectionConsoleEntries,
  subscribeRuntimeInspectionConsoleEntries,
  type RuntimeInspectionConsoleEntry,
} from '@utils/debug'

export function useDebugConsoleEntries(enabled: boolean): RuntimeInspectionConsoleEntry[] {
  const [entries, setEntries] = useState<RuntimeInspectionConsoleEntry[]>(() =>
    getRuntimeInspectionConsoleEntries()
  )

  useEffect(() => {
    if (!enabled) return

    return subscribeRuntimeInspectionConsoleEntries(setEntries)
  }, [enabled])

  return entries
}
