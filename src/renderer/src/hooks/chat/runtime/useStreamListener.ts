import { useEffect, useRef } from 'react'
import type {
  ChatStreamEvent,
} from '@shared/types'

interface StreamCallbacks {
  onDelta: (chunk: string) => void
  onEvent: (event: ChatStreamEvent) => void
}

export function useStreamListener(callbacks: StreamCallbacks): void {
  const callbacksRef = useRef(callbacks)

  useEffect(() => {
    callbacksRef.current = callbacks
  }, [callbacks])

  useEffect(() => {
    const offDelta = window.api.onStreamDelta((chunk) => callbacksRef.current.onDelta(chunk))
    const offEvent = window.api.onStreamEvent((event) => callbacksRef.current.onEvent(event))
    return () => {
      offDelta()
      offEvent()
    }
  }, [])
}
