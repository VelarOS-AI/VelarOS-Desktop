import { logRuntime } from '@shared/logger'
import type { SelfIterationLedgerChangedEvent } from '@shared/types'

type SelfIterationLedgerChangedListener = (event: SelfIterationLedgerChangedEvent) => void

const log = logRuntime.tag('SelfIterationEvents')

class SelfIterationEventBus {
  private readonly ledgerListeners = new Set<SelfIterationLedgerChangedListener>()

  public subscribeLedger(listener: SelfIterationLedgerChangedListener): () => void {
    this.ledgerListeners.add(listener)
    return () => {
      this.ledgerListeners.delete(listener)
    }
  }

  public publishLedger(event: SelfIterationLedgerChangedEvent): void {
    for (const listener of this.ledgerListeners) {
      try {
        listener(event)
      } catch (error) {
        log.warn('self-iteration ledger listener failed', {
          runId: event.runId,
          changeKind: event.changeKind,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }

}

const selfIterationEventBus = new SelfIterationEventBus()

export { selfIterationEventBus }
