import { useEffect } from 'react'
import { rendererIpc } from '@/ipc'

import type { MemoryBackgroundJobFinishedEvent } from '@shared/types'

export function useMemoryBackgroundJobSubscription(
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
): void {
  useEffect(() => {
    if (!rendererIpc.onMemoryBackgroundJobFinished) {
      return
    }

    return rendererIpc.onMemoryBackgroundJobFinished((event) => {
      appendMemorySaveCard(event)
    })
  }, [appendMemorySaveCard])
}
