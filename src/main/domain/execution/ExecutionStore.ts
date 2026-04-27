import type {
  ExecutionEventRecord,
  ExecutionRecord,
  ExecutionTaskRecord,
  StreamExecutionGraphPayload,
  StreamStatePayload,
} from '@shared/types'
import { ExecutionDebugPayloadBuilder } from './ExecutionDebugPayloadBuilder'

type ExecutionStateListener = (payload: StreamStatePayload) => void
type ExecutionDebugListener = (payload: StreamExecutionGraphPayload) => void

type AppendExecutionEventInput = Omit<ExecutionEventRecord, 'id' | 'executionId' | 'timestamp'> & {
  timestamp?: number
}

let executionEventCounter = 0

class ExecutionStore {
  private readonly executions = new Map<string, ExecutionRecord>()
  private readonly executionStateListeners = new Map<string, ExecutionStateListener>()
  private readonly executionDebugListeners = new Map<string, ExecutionDebugListener>()
  private readonly debugPayloadBuilder = new ExecutionDebugPayloadBuilder()

  save(execution: ExecutionRecord): void {
    this.executions.set(execution.id, execution)
  }

  get(executionId: string): ExecutionRecord | null {
    return this.executions.get(executionId) ?? null
  }

  require(executionId: string): ExecutionRecord {
    const execution = this.executions.get(executionId)
    if (!execution) {
      throw new Error(`Execution not found: ${executionId}`)
    }

    return execution
  }

  setStateListener(executionId: string, listener: ExecutionStateListener): void {
    this.executionStateListeners.set(executionId, listener)
  }

  clearStateListener(executionId: string): void {
    this.executionStateListeners.delete(executionId)
  }

  setDebugListener(executionId: string, listener: ExecutionDebugListener): void {
    this.executionDebugListeners.set(executionId, listener)
  }

  clearDebugListener(executionId: string): void {
    this.executionDebugListeners.delete(executionId)
  }

  emitState(executionId: string, payload: StreamStatePayload): void {
    this.executionStateListeners.get(executionId)?.(payload)
  }

  emitDebug(executionId: string): void {
    const execution = this.executions.get(executionId)
    if (!execution) {
      return
    }

    this.executionDebugListeners.get(executionId)?.(this.debugPayloadBuilder.build(execution))
  }

  appendEvent(executionId: string, input: AppendExecutionEventInput): ExecutionEventRecord {
    executionEventCounter += 1
    const event: ExecutionEventRecord = {
      id: `execution-event-${Date.now()}-${executionEventCounter}`,
      executionId,
      timestamp: input.timestamp ?? Date.now(),
      kind: input.kind,
      severity: input.severity,
      title: input.title,
      message: input.message,
      taskId: input.taskId,
      planStepId: input.planStepId,
      payload: input.payload,
    }

    this.updateExecution(executionId, (execution) => ({
      ...execution,
      events: [...execution.events, event],
    }))

    return event
  }

  updateExecution(
    executionId: string,
    updater: (execution: ExecutionRecord) => ExecutionRecord
  ): ExecutionRecord {
    const nextExecution = updater(this.require(executionId))
    this.executions.set(executionId, nextExecution)
    return nextExecution
  }

  updateTask(
    executionId: string,
    taskId: string | null,
    updater: (task: ExecutionTaskRecord) => ExecutionTaskRecord
  ): ExecutionRecord {
    if (!taskId) {
      return this.require(executionId)
    }

    return this.updateExecution(executionId, (execution) => ({
      ...execution,
      tasks: execution.tasks.map((task) => (task.id === taskId ? updater(task) : task)),
      updatedAt: Date.now(),
    }))
  }

  findLatestBySourceSession(
    sourceSessionId: string,
    statuses: ExecutionRecord['status'][]
  ): ExecutionRecord | null {
    return (
      [...this.executions.values()]
        .filter(
          (record) => record.sourceSessionId === sourceSessionId && statuses.includes(record.status)
        )
        .sort((left, right) => right.updatedAt - left.updatedAt)[0] ?? null
    )
  }
}

export { ExecutionStore }
export type { AppendExecutionEventInput }
