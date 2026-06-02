import { useEffect } from 'react'

import type { MemoryBackgroundJobFinishedEvent } from '@shared/types'
import { memoryBackgroundJobFinishedRegistry } from '@hooks/chat/messages/memoryBackgroundJobFinishedRegistry'

export function useMemoryBackgroundJobSubscription(
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
): void {
  useEffect(
    () =>
      memoryBackgroundJobFinishedRegistry.subscribeAll((event) => {
        appendMemorySaveCard(event)
      }),
    [appendMemorySaveCard]
  )
}
