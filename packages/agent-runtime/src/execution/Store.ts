import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { logRuntime } from '@velaros/core/logger'
import type {
  ExecutionEventRecord,
  ExecutionRecord,
  ExecutionTaskRecord,
  StreamExecutionGraphPayload,
  StreamStatePayload,
} from '@velaros/core/types'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import { ExecutionDebugPayloadBuilder } from './debug-payload'

const PERSIST_THROTTLE_MS = 250
const log = logRuntime.tag('ExecutionStore')

type ExecutionStateListener = (payload: StreamStatePayload) => void
type ExecutionDebugListener = (payload: StreamExecutionGraphPayload) => void

type AppendExecutionEventInput = Omit<ExecutionEventRecord, 'id' | 'executionId' | 'timestamp'> & {
  /** 允许调用方传入事件时间；不传则使用 store.now()。 */
  timestamp?: number
}

let executionEventCounter = 0

interface ExecutionStoreOptions {
  /** 是否将执行记录写入磁盘。 */
  persist?: boolean
  /** 自定义持久化文件路径，测试可覆盖。 */
  persistencePath?: string
  /** 启动时是否把未完成执行恢复为 aborted。 */
  recoverInterruptedExecutions?: boolean
  /** 可注入时间函数，方便测试稳定 id/timestamp。 */
  now?: () => number
}

interface PersistedExecutionStoreFile {
  version: 1
  savedAt: number
  executions: ExecutionRecord[]
}

/**
 * 执行记录存储。
 *
 * 这是 ExecutionRecord 的内存源和可选磁盘持久化层。
 * 它还保存 executionId 级别的 state/debug listener，让领域层不直接依赖 renderer。
 */
class ExecutionStore {
  /** executionId -> record。 */
  private readonly executions = new Map<string, ExecutionRecord>()
  /** executionId -> state stream listener。 */
  private readonly executionStateListeners = new Map<string, ExecutionStateListener>()
  /** executionId -> debug graph listener。 */
  private readonly executionDebugListeners = new Map<string, ExecutionDebugListener>()
  /** 把 ExecutionRecord 转成 renderer 调试图 payload。 */
  private readonly debugPayloadBuilder = new ExecutionDebugPayloadBuilder()
  /** persist=false 时为空。 */
  private readonly persistencePath: string | null
  /** 当前时间函数。 */
  private readonly now: () => number
  /** 节流写盘的定时器；存在表示有挂起的 persist 任务。 */
  private pendingPersistTimer: TimerLease | null = null
  /** 存储级 timer 作用域，用于托管节流持久化任务。 */
  private readonly timers = new TimerScope({ name: 'ExecutionStore' })
  /** 当前在途写盘任务，用于 disposeAsync flush。 */
  private persistPromise: Promise<void> | null = null
  /** 标记是否已 dispose；dispose 之后拒绝再排新的 persist 任务。 */
  private disposed = false

  constructor(options: ExecutionStoreOptions = {}) {
    if (options.persist && !options.persistencePath) {
      throw new Error('ExecutionStore persistencePath is required when persist is enabled.')
    }
    this.persistencePath = options.persist ? options.persistencePath! : null
    this.now = options.now ?? Date.now

    if (this.persistencePath) {
      // 先加载历史记录，再把未完成记录统一恢复成 aborted。
      this.loadPersistedExecutions()
      if (options.recoverInterruptedExecutions !== false) {
        this.recoverInterruptedExecutions()
      }
    }
  }

  /** 保存完整执行记录。 */
  public save(execution: ExecutionRecord): void {
    this.executions.set(execution.id, execution)
    this.schedulePersist()
  }

  /** 可空读取执行记录。 */
  public get(executionId: string): ExecutionRecord | null {
    return this.executions.get(executionId) ?? null
  }

  /** 必须存在的读取，不存在时抛错。 */
  public require(executionId: string): ExecutionRecord {
    const execution = this.executions.get(executionId)
    if (!execution) {
      throw new Error(`Execution not found: ${executionId}`)
    }

    return execution
  }

  /** 注册 state listener。 */
  public setStateListener(executionId: string, listener: ExecutionStateListener): void {
    this.executionStateListeners.set(executionId, listener)
  }

  /** 清理 state listener。 */
  public clearStateListener(executionId: string): void {
    this.executionStateListeners.delete(executionId)
  }

  /** 注册 debug listener。 */
  public setDebugListener(executionId: string, listener: ExecutionDebugListener): void {
    this.executionDebugListeners.set(executionId, listener)
  }

  /** 清理 debug listener。 */
  public clearDebugListener(executionId: string): void {
    this.executionDebugListeners.delete(executionId)
  }

  /** 发送 state payload。 */
  public emitState(executionId: string, payload: StreamStatePayload): void {
    this.executionStateListeners.get(executionId)?.(payload)
  }

  /** 构建并发送最新 debug graph。 */
  public emitDebug(executionId: string): void {
    const execution = this.executions.get(executionId)
    if (!execution) {
      return
    }

    this.executionDebugListeners.get(executionId)?.(this.debugPayloadBuilder.build(execution))
  }

  /** 追加执行事件，并返回补齐 id/timestamp 后的事件记录。 */
  public appendEvent(executionId: string, input: AppendExecutionEventInput): ExecutionEventRecord {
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

  /** 原子更新 execution record 并持久化。 */
  public updateExecution(
    executionId: string,
    updater: (execution: ExecutionRecord) => ExecutionRecord
  ): ExecutionRecord {
    const nextExecution = updater(this.require(executionId))
    this.executions.set(executionId, nextExecution)
    this.schedulePersist()
    return nextExecution
  }

  /** 更新指定 task；taskId 为空时保持原记录不变。 */
  public updateTask(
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

  /** 按 source session 和状态集合找最近更新的 execution。 */
  public findLatestBySourceSession(
    sourceSessionId: string,
    statuses: Array<ExecutionRecord['status']>
  ): ExecutionRecord | null {
    return (
      [...this.executions.values()]
        .filter(
          (record) => record.sourceSessionId === sourceSessionId && statuses.includes(record.status)
        )
        .sort((left, right) => right.updatedAt - left.updatedAt)[0] ?? null
    )
  }

  /** 从磁盘恢复 execution records；文件损坏时清空内存记录，避免启动失败。 */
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
    } catch (error) {
      log.warn('failed to load persisted executions; clearing in-memory records', { error })
      this.executions.clear()
    }
  }

  /** 应用重启后，任何未进入终态的执行都标记为 aborted。 */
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
      this.schedulePersist()
    }
  }

  /** 把单条未完成 execution 改写成 interrupted/aborted 形态。 */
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
      events: [...execution.events, this.createRecoveryEvent(execution, message, now)],
    }
  }

  /** 为恢复中断执行创建一条 warning 事件。 */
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

  /**
   * 节流持久化：合并 PERSIST_THROTTLE_MS 内的多次变更只写一次磁盘。
   *
   * 高频路径（appendEvent / updateTask）每次都触发同步 write+rename，会成为热点；
   * 这里改为合并写入并通过 tmp + atomic rename 保护磁盘内容完整性。
   * disposeAsync 会 await 在途的 persistPromise，保证退出前数据落盘。
   */
  public schedulePersist(): void {
    if (!this.persistencePath || this.disposed) {
      return
    }

    if (this.pendingPersistTimer) {
      return
    }

    this.pendingPersistTimer = this.timers.after(PERSIST_THROTTLE_MS, () => {
      this.pendingPersistTimer = null
      this.persistPromise = this.persistExecutions().catch((error) => {
        // 持久化失败不应阻塞进程，但要让运维通过日志感知。
        logRuntime.tag('ExecutionStore').warn('failed to persist executions', { error })
      })
    }, { unref: true })
  }

  /**
   * 立刻把节流缓冲里的 persist flush 到磁盘并等待完成。
   *
   * 退出前必须 await：否则 250ms 定时器还没触发，磁盘上可能丢最后几条事件。
   */
  public async disposeAsync(): Promise<void> {
    this.disposed = true
    if (this.pendingPersistTimer) {
      this.pendingPersistTimer.cancel()
      this.pendingPersistTimer = null
      // 节流期间已积累变更，需要在退出前立即写一次。
      this.persistPromise = this.persistExecutions().catch((error) => {
        logRuntime.tag('ExecutionStore').warn('failed to flush executions on dispose', { error })
      })
    }

    if (this.persistPromise) {
      await this.persistPromise
      this.persistPromise = null
    }
    this.timers.dispose()
  }

  /** 真正的磁盘写入：tmp + atomic rename。 */
  private async persistExecutions(): Promise<void> {
    if (!this.persistencePath) {
      return
    }

    await mkdir(dirname(this.persistencePath), { recursive: true })
    const payload: PersistedExecutionStoreFile = {
      version: 1,
      savedAt: this.now(),
      executions: [...this.executions.values()],
    }
    const tempPath = `${this.persistencePath}.tmp`
    try {
      await writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
      await rename(tempPath, this.persistencePath)
    } catch (error) {
      await unlink(tempPath).catch(() => undefined)
      throw error
    }
  }

  /** 粗略校验持久化对象是否像 ExecutionRecord。 */
  private isExecutionRecord(value: unknown): value is ExecutionRecord {
    return (
      typeof value === 'object' &&
      value !== null &&
      typeof Reflect.get(value, 'id') === 'string' &&
      typeof Reflect.get(value, 'sourceSessionId') === 'string' &&
      typeof Reflect.get(value, 'status') === 'string' &&
      Array.isArray(Reflect.get(value, 'tasks')) &&
      Array.isArray(Reflect.get(value, 'events'))
    )
  }

  /** execution 终态判断。 */
  private isTerminalStatus(status: ExecutionRecord['status']): boolean {
    return status === 'aborted' || status === 'completed' || status === 'failed'
  }

  /** task 终态判断。 */
  private isTerminalTaskStatus(status: ExecutionTaskRecord['status']): boolean {
    return status === 'aborted' || status === 'completed' || status === 'failed'
  }
}

export { ExecutionStore }
export type { AppendExecutionEventInput, ExecutionStoreOptions }
