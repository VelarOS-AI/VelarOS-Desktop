import type {
  ExecutionEventRecord,
  ExecutionRecord,
  ExecutionTaskRecord,
  StreamExecutionGraphPayload,
  StreamStatePayload,
} from '@shared/types'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { storagePathService } from '../../storage/core/PathService'
import { ExecutionDebugPayloadBuilder } from './ExecutionDebugPayloadBuilder'

type ExecutionStateListener = (payload: StreamStatePayload) => void
type ExecutionDebugListener = (payload: StreamExecutionGraphPayload) => void

type AppendExecutionEventInput = Omit<ExecutionEventRecord, 'id' | 'executionId' | 'timestamp'> & {
  timestamp?: number
}

let executionEventCounter = 0

interface ExecutionStoreOptions {
  persist?: boolean
  persistencePath?: string
  recoverInterruptedExecutions?: boolean
  now?: () => number
}

interface PersistedExecutionStoreFile {
  version: 1
  savedAt: number
  executions: ExecutionRecord[]
}

class ExecutionStore {
  private readonly executions = new Map<string, ExecutionRecord>()
  private readonly executionStateListeners = new Map<string, ExecutionStateListener>()
  private readonly executionDebugListeners = new Map<string, ExecutionDebugListener>()
  private readonly debugPayloadBuilder = new ExecutionDebugPayloadBuilder()
  private readonly persistencePath: string | null
  private readonly now: () => number

  constructor(options: ExecutionStoreOptions = {}) {
    this.persistencePath = options.persist
      ? (options.persistencePath ?? storagePathService.getExecutionRecordsPath())
      : null
    this.now = options.now ?? Date.now

    if (this.persistencePath) {
      this.loadPersistedExecutions()
      if (options.recoverInterruptedExecutions !== false) {
        this.recoverInterruptedExecutions()
      }
    }
  }

  save(execution: ExecutionRecord): void {
    this.executions.set(execution.id, execution)
    this.persistExecutions()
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
      id: `execution-event-${this.now()}-${executionEventCounter}`,
      executionId,
      timestamp: input.timestamp ?? this.now(),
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
    this.persistExecutions()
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

  private loadPersistedExecutions(): void {
    if (!this.persistencePath || !existsSync(this.persistencePath)) {
      return
    }

    try {
      const raw = readFileSync(this.persistencePath, 'utf-8').trim()
      if (!raw) {
        return
      }

      const parsed = JSON.parse(raw) as Partial<PersistedExecutionStoreFile>
      if (!Array.isArray(parsed.executions)) {
        return
      }

      parsed.executions
        .filter((execution): execution is ExecutionRecord => this.isExecutionRecord(execution))
        .forEach((execution) => {
          this.executions.set(execution.id, execution)
        })
    } catch {
      this.executions.clear()
    }
  }

  private recoverInterruptedExecutions(): void {
    let changed = false
    for (const execution of [...this.executions.values()]) {
      if (this.isTerminalStatus(execution.status)) {
        continue
      }

      this.executions.set(execution.id, this.markExecutionInterrupted(execution))
      changed = true
    }

    if (changed) {
      this.persistExecutions()
    }
  }

  private markExecutionInterrupted(execution: ExecutionRecord): ExecutionRecord {
    const now = this.now()
    const message = '应用重启后，上一轮未结束的执行已标记为中断。'
    return {
      ...execution,
      status: 'aborted',
      awaitingConfirmation: null,
      awaitingInput: null,
      error: message,
      updatedAt: now,
      tasks: execution.tasks.map((task) =>
        !this.isTerminalTaskStatus(task.status)
          ? {
            ...task,
            status: 'aborted',
            executionPlan: task.executionPlan.map((step) =>
              step.status === 'running' || step.status === 'delegated'
                ? {
                  ...step,
                  status: 'failed',
                  updatedAt: now,
                }
                : step
            ),
            error: message,
            completedAt: now,
            updatedAt: now,
          }
          : task
      ),
      events: [
        ...execution.events,
        this.createRecoveryEvent(execution, message, now),
      ],
    }
  }

  private createRecoveryEvent(
    execution: ExecutionRecord,
    message: string,
    timestamp: number
  ): ExecutionEventRecord {
    executionEventCounter += 1
    return {
      id: `execution-event-${timestamp}-${executionEventCounter}`,
      executionId: execution.id,
      timestamp,
      kind: 'execution-status-changed',
      severity: 'warning',
      title: '执行已从持久化记录恢复',
      message: `${execution.status} -> aborted`,
      taskId: execution.currentTaskId,
      planStepId: null,
      payload: {
        previousStatus: execution.status,
        status: 'aborted',
        reason: message,
      },
    }
  }

  private persistExecutions(): void {
    if (!this.persistencePath) {
      return
    }

    mkdirSync(dirname(this.persistencePath), { recursive: true })
    const payload: PersistedExecutionStoreFile = {
      version: 1,
      savedAt: this.now(),
      executions: [...this.executions.values()],
    }
    const tempPath = `${this.persistencePath}.tmp`
    writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
    renameSync(tempPath, this.persistencePath)
  }

  private isExecutionRecord(value: unknown): value is ExecutionRecord {
    return (
      typeof value === 'object'
      && value !== null
      && typeof Reflect.get(value, 'id') === 'string'
      && typeof Reflect.get(value, 'sourceSessionId') === 'string'
      && typeof Reflect.get(value, 'status') === 'string'
      && Array.isArray(Reflect.get(value, 'tasks'))
      && Array.isArray(Reflect.get(value, 'events'))
    )
  }

  private isTerminalStatus(status: ExecutionRecord['status']): boolean {
    return status === 'aborted' || status === 'completed' || status === 'failed'
  }

  private isTerminalTaskStatus(status: ExecutionTaskRecord['status']): boolean {
    return status === 'aborted' || status === 'completed' || status === 'failed'
  }
}

export { ExecutionStore }
export type { AppendExecutionEventInput, ExecutionStoreOptions }
