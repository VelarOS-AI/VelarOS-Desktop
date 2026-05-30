import type { ExecutionInteractions, ExecutionRecords } from '@velaros/agent-runtime'

import type { ExecutionRecord, StreamStatePayload } from '@shared/types'
import { ChatRuntimeEvents } from '@shared/types'

/** Owns terminal execution state transitions and related cleanup side effects. */
class ExecutionStateFacade {
  constructor(
    private readonly records: ExecutionRecords,
    private readonly interactions: ExecutionInteractions,
    private readonly emitExecutionDebug: (executionId: string) => void,
    private readonly emitExecutionState: (executionId: string, payload: StreamStatePayload) => void
  ) {}

  public failExecution(executionId: string, error: string): ExecutionRecord {
    const transitionedExecution = this.records.transition(executionId, 'failed')
    this.records.failTask(transitionedExecution.id, transitionedExecution.currentTaskId, error)
    this.interactions.failPending(executionId, error)
    this.records.clearAwaitingConfirmation(executionId)
    this.records.clearAwaitingInput(executionId)
    const failedExecution = this.records.setExecutionError(executionId, error)
    this.emitExecutionDebug(executionId)
    return failedExecution
  }

  public abortExecution(executionId: string, reason: string): ExecutionRecord {
    const transitionedExecution = this.records.transition(executionId, 'aborted')
    this.records.abortTask(transitionedExecution.id, transitionedExecution.currentTaskId, reason)

    this.interactions.failPending(executionId, reason)
    this.records.clearAwaitingConfirmation(executionId)
    this.records.clearAwaitingInput(executionId)
    const abortedExecution = this.records.setExecutionError(executionId, reason)
    this.emitExecutionDebug(executionId)
    this.emitExecutionState(executionId, ChatRuntimeEvents.aborted(reason, executionId))
    return abortedExecution
  }

  public completeExecution(executionId: string): ExecutionRecord {
    const transitionedExecution = this.records.transition(executionId, 'completed')
    this.records.completeTask(transitionedExecution.id, transitionedExecution.currentTaskId)

    this.records.clearAwaitingConfirmation(executionId)
    const completedExecution = this.records.clearAwaitingInput(executionId)
    this.emitExecutionDebug(executionId)
    return completedExecution
  }
}

export { ExecutionStateFacade }
