import { useEffect, useRef } from 'react'
import type {
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
} from '@shared/types'

interface StreamCallbacks {
  onDelta: (envelope: ChatStreamDeltaEnvelope) => void
  onEvent: (envelope: ChatStreamEventEnvelope) => void
}

export function useStreamListener(callbacks: StreamCallbacks): void {
  const callbacksRef = useRef(callbacks)

  useEffect(() => {
    callbacksRef.current = callbacks
  }, [callbacks])

  useEffect(() => {
    const offDelta = window.api.onStreamDelta((envelope) => callbacksRef.current.onDelta(envelope))
    const offEvent = window.api.onStreamEvent((envelope) => callbacksRef.current.onEvent(envelope))
    return () => {
      offDelta()
      offEvent()
    }
  }, [])
}
