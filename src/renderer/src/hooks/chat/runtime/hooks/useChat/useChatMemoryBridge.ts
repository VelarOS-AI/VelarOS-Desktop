import { useEffect } from 'react'

import type { MemoryBackgroundJobFinishedEvent } from '@shared/types'

export function useMemoryBackgroundJobSubscription(
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
): void {
  useEffect(() => {
    if (!window.api?.onMemoryBackgroundJobFinished) {
      return
    }

    return window.api.onMemoryBackgroundJobFinished((event) => {
      appendMemorySaveCard(event)
    })
  }, [appendMemorySaveCard])
}
