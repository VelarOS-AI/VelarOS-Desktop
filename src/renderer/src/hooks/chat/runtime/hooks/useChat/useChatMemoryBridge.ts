import { useEffect } from 'react'

import type { MemoryBackgroundJobFinishedEvent } from '@velaros/core/types'

export function useMemoryBackgroundJobSubscription(
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
): void {
  useEffect(() => {
    let disposed = false
    let unsubscribe: () => void = () => {}

    void import('@hooks/chat/messages/memoryBackgroundJobFinishedRegistry').then((module) => {
      if (disposed) return

      unsubscribe = module.memoryBackgroundJobFinishedRegistry.subscribeAll((event) => {
        appendMemorySaveCard(event)
      })
    })

    return () => {
      disposed = true
      unsubscribe()
    }
  }, [appendMemorySaveCard])
}
