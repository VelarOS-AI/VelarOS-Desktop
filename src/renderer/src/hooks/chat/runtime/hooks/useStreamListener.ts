import { useEffect } from 'react'
import type { ChatStreamEventEnvelope } from '@velaros/ipc/protocol'
import { useLatest } from 'ahooks'

import { rendererIpc } from '@/ipc'

export function useStreamListener(onEvent: (envelope: ChatStreamEventEnvelope) => void): void {
  const onEventRef = useLatest(onEvent)

  useEffect(
    () => rendererIpc.chat.onStreamEvent((envelope) => onEventRef.current(envelope)),
    [onEventRef]
  )
}
