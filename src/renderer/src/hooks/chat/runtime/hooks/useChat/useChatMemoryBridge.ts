import { useEffect } from 'react'

import type { MemoryBackgroundJobFinishedEvent } from '@shared/types'
import { rendererIpc } from '@/ipc'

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
