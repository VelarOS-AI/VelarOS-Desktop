import { logRuntime } from '@shared/logger'
import type { AiManagerHistoryChangedEvent } from '@shared/types'

type AiManagerHistoryChangedListener = (event: AiManagerHistoryChangedEvent) => void

const log = logRuntime.tag('AiManagerHistoryEvents')

class AiManagerHistoryEventBus {
  private readonly listeners = new Set<AiManagerHistoryChangedListener>()

  public subscribe(listener: AiManagerHistoryChangedListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public publish(event: AiManagerHistoryChangedEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch (error) {
        log.warn('AI manager history listener failed', {
          recordKind: event.recordKind,
          recordId: event.recordId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }
}

const aiManagerHistoryEventBus = new AiManagerHistoryEventBus()

export { aiManagerHistoryEventBus }
