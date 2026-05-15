import { useEffect, useState } from 'react'

import {
  getRuntimeInspectionConsoleEntries,
  type RuntimeInspectionConsoleEntry,
  subscribeRuntimeInspectionConsoleEntries,
} from '@utils/debug/runtimeInspectionBuffer'

export type RuntimeConsoleEntry = RuntimeInspectionConsoleEntry

export function useRuntimeConsoleBuffer(): RuntimeConsoleEntry[] {
  const [entries, setEntries] = useState<RuntimeConsoleEntry[]>(() =>
    getRuntimeInspectionConsoleEntries()
  )

  useEffect(() => subscribeRuntimeInspectionConsoleEntries((nextEntries) => {
      setEntries(nextEntries.slice(-80))
    }), [])

  return entries
}
