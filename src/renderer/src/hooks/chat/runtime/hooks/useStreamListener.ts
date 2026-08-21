import { useEffect } from 'react'
import type { ChatStreamDeltaEnvelope, ChatStreamEventEnvelope } from '@velaros-ai/agent/protocol'

import { useLatest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

interface StreamCallbacks {
  onDelta: (envelope: ChatStreamDeltaEnvelope) => void
  onEvent: (envelope: ChatStreamEventEnvelope) => void
}

export function useStreamListener(callbacks: StreamCallbacks): void {
  const callbacksRef = useLatest(callbacks)

  useEffect(() => {
    const offDelta = rendererIpc.chat.onStreamDelta((envelope) =>
      callbacksRef.current.onDelta(envelope)
    )
    const offEvent = rendererIpc.chat.onStreamEvent((envelope) =>
      callbacksRef.current.onEvent(envelope)
    )

    return () => {
      offDelta()
      offEvent()
    }
  }, [callbacksRef])
}
