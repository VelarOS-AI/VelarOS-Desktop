import { useEffect, useState } from 'react'
import {
  getRuntimeInspectionConsoleEntries,
  subscribeRuntimeInspectionConsoleEntries,
  type RuntimeInspectionConsoleEntry,
} from '@/utils/debug/runtimeInspectionBuffer'

export type RuntimeConsoleEntry = RuntimeInspectionConsoleEntry

export function useRuntimeConsoleBuffer(): RuntimeConsoleEntry[] {
  const [entries, setEntries] = useState<RuntimeConsoleEntry[]>(() =>
    getRuntimeInspectionConsoleEntries()
  )

  useEffect(() => {
    return subscribeRuntimeInspectionConsoleEntries((nextEntries) => {
      setEntries(nextEntries.slice(-80))
    })
  }, [])

  return entries
}
