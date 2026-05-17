import { useEffect } from 'react'
import { rendererIpc } from '@/ipc'

import type { ChatStreamDeltaEnvelope, ChatStreamEventEnvelope } from '@shared/types'
import { useLatest } from '@hooks/generic'

interface StreamCallbacks {
  onDelta: (envelope: ChatStreamDeltaEnvelope) => void
  onEvent: (envelope: ChatStreamEventEnvelope) => void
}

export function useStreamListener(callbacks: StreamCallbacks): void {
  const callbacksRef = useLatest(callbacks)

  useEffect(() => {
    const offDelta = rendererIpc.onStreamDelta((envelope) => callbacksRef.current.onDelta(envelope))
    const offEvent = rendererIpc.onStreamEvent((envelope) => callbacksRef.current.onEvent(envelope))

    return () => {
      offDelta()
      offEvent()
    }
  }, [])
}
