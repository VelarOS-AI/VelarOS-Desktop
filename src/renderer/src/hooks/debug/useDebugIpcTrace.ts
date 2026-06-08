import { useEffect, useState } from 'react'

import { getDebugIpcEvents, subscribeDebugIpcEvents, type DebugIpcTapEvent } from './debugIpcTap'

export function useDebugIpcTrace(
  enabled: boolean,
  sessionId?: LooseOptional<string>
): DebugIpcTapEvent[] {
  const [ipcEvents, setIpcEvents] = useState<DebugIpcTapEvent[]>(() =>
    getDebugIpcEvents(sessionId)
  )

  useEffect(() => {
    if (!enabled) return undefined

    setIpcEvents(getDebugIpcEvents(sessionId))
    return subscribeDebugIpcEvents(() => {
      setIpcEvents(getDebugIpcEvents(sessionId))
    })
  }, [enabled, sessionId])

  return ipcEvents
}
