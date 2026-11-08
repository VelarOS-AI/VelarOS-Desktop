import { useCallback, useMemo, useSyncExternalStore } from 'react'

import {
  getDebugIpcEntries,
  getDebugTraceStoreRevision,
  subscribeDebugTraceStore,
} from './debugIpcTraceStore'
import type { DebugIpcTapEvent } from './debugTraceTypes'

const EMPTY_IPC_EVENTS: DebugIpcTapEvent[] = []

export function useDebugIpcTrace(
  enabled: boolean,
  sessionId?: LooseOptional<string>
): DebugIpcTapEvent[] {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!enabled) return () => {}

      return subscribeDebugTraceStore(listener)
    },
    [enabled]
  )

  // 每个订阅持有自己的派生快照；两个会话面板不能相互驱逐缓存引用。
  const getSnapshot = useMemo(() => {
    let revision = -1
    let snapshot = EMPTY_IPC_EVENTS
    return (): DebugIpcTapEvent[] => {
      if (!enabled) return EMPTY_IPC_EVENTS
      const currentRevision = getDebugTraceStoreRevision()
      if (revision !== currentRevision) {
        revision = currentRevision
        snapshot = getDebugIpcEntries(sessionId)
      }
      return snapshot
    }
  }, [enabled, sessionId])

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
