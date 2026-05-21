import { logRuntime } from '@shared/logger'
import type { SelfIterationLedgerChangedEvent, SelfIterationTargetChangedEvent } from '@shared/types'

type SelfIterationLedgerChangedListener = (event: SelfIterationLedgerChangedEvent) => void
type SelfIterationTargetChangedListener = (event: SelfIterationTargetChangedEvent) => void

const log = logRuntime.tag('SelfIterationEvents')

class SelfIterationEventBus {
  private readonly ledgerListeners = new Set<SelfIterationLedgerChangedListener>()
  private readonly targetListeners = new Set<SelfIterationTargetChangedListener>()

  public subscribeLedger(listener: SelfIterationLedgerChangedListener): () => void {
    this.ledgerListeners.add(listener)
    return () => {
      this.ledgerListeners.delete(listener)
    }
  }

  public subscribeTarget(listener: SelfIterationTargetChangedListener): () => void {
    this.targetListeners.add(listener)
    return () => {
      this.targetListeners.delete(listener)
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

  public publishTarget(event: SelfIterationTargetChangedEvent): void {
    for (const listener of this.targetListeners) {
      try {
        listener(event)
      } catch (error) {
        log.warn('self-iteration target listener failed', {
          status: event.status,
          workspaceRoot: event.workspaceRoot,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }
}

const selfIterationEventBus = new SelfIterationEventBus()

export { selfIterationEventBus }
