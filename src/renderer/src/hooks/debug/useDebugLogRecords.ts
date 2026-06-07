import { useEffect, useState } from 'react'

import {
  getDebugLogRecords,
  subscribeDebugLogRecords,
  type DebugLogPanelRecord,
} from './debugLogBridge'

export function useDebugLogRecords(enabled: boolean): DebugLogPanelRecord[] {
  const [records, setRecords] = useState<DebugLogPanelRecord[]>(() => getDebugLogRecords())

  useEffect(() => {
    if (!enabled) return undefined

    return subscribeDebugLogRecords(setRecords)
  }, [enabled])

  return records
}
