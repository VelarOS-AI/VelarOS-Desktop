import type { MemoryBackgroundJobFinishedEvent } from '@shared/types'
import { rendererIpc } from '@/ipc'

export type MemoryBackgroundJobFinishedHandler = (
  event: MemoryBackgroundJobFinishedEvent
) => void

type SourceSubscribe = (handler: MemoryBackgroundJobFinishedHandler) => () => void

interface MemoryBackgroundJobFinishedRegistry {
  subscribe: (jobId: string, handler: MemoryBackgroundJobFinishedHandler) => () => void
  subscribeAll: (handler: MemoryBackgroundJobFinishedHandler) => () => void
}

export function createMemoryBackgroundJobFinishedRegistry(
  sourceSubscribe: SourceSubscribe
): MemoryBackgroundJobFinishedRegistry {
  const subscribersByJobId = new Map<string, Set<MemoryBackgroundJobFinishedHandler>>()
  const globalSubscribers = new Set<MemoryBackgroundJobFinishedHandler>()
  let unsubscribeSource: Nullable<() => void> = null

  const handleSourceEvent = (event: MemoryBackgroundJobFinishedEvent): void => {
    for (const subscriber of [...globalSubscribers]) {
      subscriber(event)
    }

    const subscribers = subscribersByJobId.get(event.jobId)
    if (!subscribers) {
      return
    }

    for (const subscriber of [...subscribers]) {
      subscriber(event)
    }
  }

  const ensureSourceSubscription = (): void => {
    if (unsubscribeSource) {
      return
    }

    unsubscribeSource = sourceSubscribe(handleSourceEvent)
  }

  const disposeSourceSubscriptionIfIdle = (): void => {
    if (subscribersByJobId.size || globalSubscribers.size || !unsubscribeSource) {
      return
    }

    unsubscribeSource()
    unsubscribeSource = null
  }

  return {
    subscribeAll: (handler) => {
      globalSubscribers.add(handler)
      ensureSourceSubscription()

      let isSubscribed = true
      return () => {
        if (!isSubscribed) {
          return
        }
        isSubscribed = false

        globalSubscribers.delete(handler)
        disposeSourceSubscriptionIfIdle()
      }
    },
    subscribe: (jobId, handler) => {
      let subscribers = subscribersByJobId.get(jobId)
      if (!subscribers) {
        subscribers = new Set()
        subscribersByJobId.set(jobId, subscribers)
      }
      subscribers.add(handler)
      ensureSourceSubscription()

      let isSubscribed = true
      return () => {
        if (!isSubscribed) {
          return
        }
        isSubscribed = false

        const currentSubscribers = subscribersByJobId.get(jobId)
        currentSubscribers?.delete(handler)
        if (currentSubscribers?.size === 0) {
          subscribersByJobId.delete(jobId)
        }
        disposeSourceSubscriptionIfIdle()
      }
    },
  }
}

export const memoryBackgroundJobFinishedRegistry = createMemoryBackgroundJobFinishedRegistry(
  (handler) => rendererIpc.chat.onMemoryBackgroundJobFinished(handler)
)
