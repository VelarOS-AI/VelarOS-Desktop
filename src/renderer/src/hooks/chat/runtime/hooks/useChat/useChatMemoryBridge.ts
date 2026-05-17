import { useEffect } from 'react'

import type { MemoryBackgroundJobFinishedEvent } from '@shared/types'
import { rendererIpc } from '@/ipc'

export function useMemoryBackgroundJobSubscription(
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
): void {
  useEffect(() => rendererIpc.chat.onMemoryBackgroundJobFinished((event) => {
      appendMemorySaveCard(event)
    }), [appendMemorySaveCard])
}
