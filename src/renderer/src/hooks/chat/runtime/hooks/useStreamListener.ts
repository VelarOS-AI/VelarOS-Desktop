import { useEffect } from 'react'
import type {
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
} from '@shared/types'
import { useLatest } from '@hooks/generic'

interface StreamCallbacks {
  onDelta: (envelope: ChatStreamDeltaEnvelope) => void
  onEvent: (envelope: ChatStreamEventEnvelope) => void
}

export function useStreamListener(callbacks: StreamCallbacks): void {
  const callbacksRef = useLatest(callbacks)

  useEffect(() => {
    const offDelta = window.api.onStreamDelta((envelope) => callbacksRef.current.onDelta(envelope))
    const offEvent = window.api.onStreamEvent((envelope) => callbacksRef.current.onEvent(envelope))
    return () => {
      offDelta()
      offEvent()
    }
  }, [])
}
