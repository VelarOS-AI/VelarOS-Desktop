import { logRuntime } from '@velaros/core/logger'
import type { DevWorkbenchLedgerChangedEvent } from '@velaros/core/types'

type DevWorkbenchLedgerChangedListener = (event: DevWorkbenchLedgerChangedEvent) => void

const log = logRuntime.tag('DevWorkbenchEvents')

class DevWorkbenchEventBus {
  private readonly ledgerListeners = new Set<DevWorkbenchLedgerChangedListener>()

  public subscribeLedger(listener: DevWorkbenchLedgerChangedListener): () => void {
    this.ledgerListeners.add(listener)
    return () => {
      this.ledgerListeners.delete(listener)
    }
  }

  public publishLedger(event: DevWorkbenchLedgerChangedEvent): void {
    for (const listener of this.ledgerListeners) {
      try {
        listener(event)
      } catch (error) {
        log.warn('dev-workbench ledger listener failed', {
          runId: event.runId,
          changeKind: event.changeKind,
          error: AppError.getMessage(error),
        })
      }
    }
  }

}

const devWorkbenchEventBus = new DevWorkbenchEventBus()

export { devWorkbenchEventBus }
