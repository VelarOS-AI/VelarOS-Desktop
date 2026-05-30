import {
  ExecutionAgentEventLedger,
  type ExecutionRecords,
  type ExecutionStore,
} from '@velaros/agent-runtime'

import type { AgentEvent, ExecutionRecord, StreamTurnContextPayload } from '@shared/types'

interface ExecutionAgentEventFacadeDependencies {
  records: ExecutionRecords
  store: ExecutionStore
  emitExecutionDebug: (executionId: string) => void
  getExecution: (executionId: string) => ExecutionRecord
  completeExecution: (executionId: string) => ExecutionRecord
  abortExecution: (executionId: string, reason: string) => ExecutionRecord
  failExecution: (executionId: string, error: string) => ExecutionRecord
}

/** Owns agent event ledger writes and turn-context side effects. */
class ExecutionAgentEventFacade {
  private readonly latestTurnContextByExecutionId = new Map<string, StreamTurnContextPayload>()
  private readonly agentEventLedger: ExecutionAgentEventLedger

  constructor(private readonly dependencies: ExecutionAgentEventFacadeDependencies) {
    this.agentEventLedger = new ExecutionAgentEventLedger(
      dependencies.store,
      (executionId) => dependencies.emitExecutionDebug(executionId)
    )
  }

  public getLatestTurnContextForSourceSession(
    sourceSessionId: string
  ): Nullable<{ execution: ExecutionRecord; turnContext: StreamTurnContextPayload }> {
    const execution = this.dependencies.records.findLatestBySourceSession(sourceSessionId, [
      'running',
      'awaiting_confirmation',
      'awaiting_input',
      'completed',
      'failed',
      'aborted',
    ])
    if (!execution) {
      return null
    }

    const turnContext = this.latestTurnContextByExecutionId.get(execution.id)
    return turnContext ? { execution, turnContext } : null
  }

  public handleAgentEvent(executionId: string, event: AgentEvent): void {
    this.agentEventLedger.appendAgentEvent(executionId, event)

    if (event.type === 'turn-context') {
      this.latestTurnContextByExecutionId.set(executionId, event.payload)
      this.updateRole(executionId, event.payload)
      return
    }

    if (event.type === 'runtime') {
      if (event.payload.kind === 'done') {
        const execution = this.dependencies.getExecution(executionId)
        if (execution.status === 'running') {
          this.dependencies.completeExecution(executionId)
        }
        return
      }

      if (event.payload.kind === 'aborted') {
        this.dependencies.abortExecution(executionId, event.payload.message)
        return
      }

      if (event.payload.kind === 'error') {
        this.dependencies.failExecution(executionId, event.payload.message)
      }
    }
  }

  private updateRole(executionId: string, payload: StreamTurnContextPayload): void {
    this.dependencies.records.updateRole(executionId, payload)
  }
}

export { ExecutionAgentEventFacade }
