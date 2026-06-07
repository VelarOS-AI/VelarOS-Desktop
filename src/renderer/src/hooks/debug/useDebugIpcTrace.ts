import { useEffect, useState } from 'react'

import { getDebugIpcEvents, subscribeDebugIpcEvents, type DebugIpcTapEvent } from './debugIpcTap'

export function useDebugIpcTrace(enabled: boolean): DebugIpcTapEvent[] {
  const [ipcEvents, setIpcEvents] = useState<DebugIpcTapEvent[]>(() => getDebugIpcEvents())

  useEffect(() => {
    if (!enabled) return undefined

    return subscribeDebugIpcEvents(setIpcEvents)
  }, [enabled])

  return ipcEvents
}
