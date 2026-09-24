import { randomUUID } from 'node:crypto'

import { normalizeExecutionModes } from '@velaros-ai/agent/chat'
import type {
  ChatPromptFeatureId,
  ExecutionModeId,
  ReasoningLevel,
} from '@velaros-ai/agent/protocol'
import { normalizePromptFeatures } from '@velaros-ai/agent/protocol'
import { assertChatPromptFeatureIds, assertReasoningLevel } from '@velaros-ai/agent/protocol'
import { isBlank, isPresent, isString, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { type TimerLease, TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { ChatProviderId } from '@velaros-ai/model'

import type {
  ScheduledTask,
  ScheduledTaskAttachment,
  ScheduledTaskCreateInput,
  ScheduledTaskRun,
  ScheduledTaskRunner,
  ScheduledTaskRunStatus,
  ScheduledTaskRunTranscript,
  ScheduledTaskSchedule,
  ScheduledTaskSerializedImageAttachment,
  ScheduledTaskUpdateInput,
  SystemNotificationRequest,
  SystemNotificationResult,
} from '@velaros/ipc'
import { ScheduledTaskSessionPrefix } from '@velaros/ipc'

import {
  getSpaceDescriptor,
  inferWorkspaceSpaceFromBindings,
} from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import {
  assertWorkspaceSpaceKind,
  type WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'
import { userFacingError } from '@shared/errors/UserFacingError'

import type { SessionAccessApi } from '../../../../main/platform/application/runtime/SessionAccess'
import { sessionAccess } from '../../../../main/platform/application/runtime/SessionAccess'
import type { StorageCommitReceipt } from '../../../../main/platform/domain/types/StorageTypes'
import { isUnattendedRunSupportedSpace } from '../../../../main/agent/unattended/UnattendedTaskToolPolicy'
import type {
  UnattendedTaskChatStreamReceipt,
  UnattendedTaskChatStreamSink,
} from '../../../../main/agent/unattended/UnattendedTaskChatStream'
import type { ScheduledTaskLedgerStore } from '../storage/ScheduledTaskLedgerStore'
import type { ScheduledTaskTranscriptStore } from '../storage/ScheduledTaskTranscriptStore'

import {
  advanceNextRunAt,
  assertValidTimezone,
  computeNextRunAt,
  isScheduledTaskDue,
  normalizeRRuleBody,
} from './ScheduleComputation'
import type { ScheduledTaskStore } from './ScheduledTaskRepository'
import type { AgentScheduledTaskRunResult } from './AgentTaskRunner'

const log = Log.tag('ScheduledTaskService')

const DefaultTickIntervalMs = 30_000
const DefaultRunHistoryLimit = 20
const MaxRunHistoryLimit = 100
const MinIntervalMs = 60_000
const MinutesPerDay = 24 * 60
const TerminatedRunDetail = '定时任务运行已被终止。'
const InterruptedRunDetail = '上次运行的最终状态未确认，自动调度已暂停。请检查已发生的结果后，选择立即运行或重新启用任务。'

interface ScheduledTaskExecutionMetadata {
  space: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  browserUrl: Nullable<string>
  provider: Nullable<ChatProviderId>
  model: Nullable<string>
  reasoningLevel: Nullable<ReasoningLevel>
  promptFeatures: ChatPromptFeatureId[]
  executionModes: ExecutionModeId[]
  attachments: ScheduledTaskAttachment[]
  serializedImageAttachments: ScheduledTaskSerializedImageAttachment[]
}

interface ScheduledTaskServiceOptions {
  stream?: UnattendedTaskChatStreamSink
  /** 注入时钟，便于单测；默认 Date.now。 */
  now?: () => number
  /** tick 周期；默认 30s。 */
  tickIntervalMs?: number
  /** id 生成器，便于单测断言。 */
  idFactory?: () => string
  /** 计时器作用域，便于单测注入假计时器。 */
  timers?: TimerScope
  /** 运行 transcript 存储；提供时按运行历史保留集合清理孤儿 transcript。 */
  transcriptStore?: ScheduledTaskTranscriptStore
  /** 任务级执行账本；提供时任务删除会同步清理。 */
  ledgerStore?: Pick<ScheduledTaskLedgerStore, 'delete'>
  /** OS 通知出口；失败不影响任务运行状态。 */
  systemNotificationService?: {
    send: (request: SystemNotificationRequest) => SystemNotificationResult
  }
  /** 已由 Cloud 实时验证的会话闸门；未登录时任何触发路径都不得执行任务。 */
  sessionAccess?: Pick<SessionAccessApi, 'authenticated' | 'assertAuthenticated'>
}

interface ScheduledTaskPersistenceRunner extends ScheduledTaskRunner {
  run(task: ScheduledTask, signal: AbortSignal, runId: string): Promise<AgentScheduledTaskRunResult>
}

/**
 * 定时任务服务。
 *
 * 负责任务 CRUD、周期性 tick 触发到期任务、以及手动 runNow；实际执行委托给注入的
 * {@link ScheduledTaskRunner}，因此服务层（调度/记录/推进）可脱离 agent 执行独立单测。
 */
export class ScheduledTaskService {
  private readonly now: () => number
  private readonly idFactory: () => string
  private readonly tickIntervalMs: number
  private readonly timers: TimerScope
  private readonly inFlightControllers = new Map<string, AbortController>()
  private readonly inFlightRuns = new Map<string, Promise<ScheduledTaskRun>>()
  private readonly deletingTasks = new Set<string>()
  private readonly rescheduledRuns = new Set<string>()
  private readonly stream: UnattendedTaskChatStreamSink | undefined
  private readonly transcriptStore: Nullable<ScheduledTaskTranscriptStore>
  private readonly ledgerStore: Nullable<Pick<ScheduledTaskLedgerStore, 'delete'>>
  private readonly systemNotificationService: Nullable<
    NonNullable<ScheduledTaskServiceOptions['systemNotificationService']>
  >
  private readonly sessionAccess: Pick<SessionAccessApi, 'authenticated' | 'assertAuthenticated'>
  private tickLease: Nullable<TimerLease> = null
  private ticking = false
  private schedulingPaused = false
  private stopped = false
  private scheduleGeneration = 0
  private recoveredInterruptedRuns = false
  private readonly taskFinishedListeners = new Set<
    (task: ScheduledTask, run: ScheduledTaskRun) => void
  >()
  private readonly tasksChangedListeners = new Set<(taskIds: string[]) => void>()

  constructor(
    private readonly repository: ScheduledTaskStore,
    private readonly runner: ScheduledTaskPersistenceRunner,
    options: ScheduledTaskServiceOptions = {}
  ) {
    this.now = options.now ?? (() => Date.now())
    this.idFactory = options.idFactory ?? (() => randomUUID())
    this.tickIntervalMs = options.tickIntervalMs ?? DefaultTickIntervalMs
    this.timers = options.timers ?? new TimerScope({ name: 'ScheduledTaskService' })
    this.transcriptStore = options.transcriptStore ?? null
    this.ledgerStore = options.ledgerStore ?? null
    this.systemNotificationService = toNullable(options.systemNotificationService)
    this.sessionAccess = options.sessionAccess ?? sessionAccess
    this.stream = options.stream
  }

  /** 启动周期 tick；幂等。 */
  public start(): void {
    if (this.stopped || this.tickLease || !this.sessionAccess.authenticated) return
    this.recoverInterruptedRuns()
    this.schedulingPaused = false
    this.tickLease = this.timers.every(this.tickIntervalMs, () => {
      void this.tick()
    })
  }

  public subscribeTaskFinished(
    listener: (task: ScheduledTask, run: ScheduledTaskRun) => void
  ): () => void {
    this.taskFinishedListeners.add(listener)
    return () => this.taskFinishedListeners.delete(listener)
  }

  public subscribeTasksChanged(listener: (taskIds: string[]) => void): () => void {
    this.tasksChangedListeners.add(listener)
    return () => this.tasksChangedListeners.delete(listener)
  }

  /** 暂停 tick 并中止在跑任务；保留计时器作用域，后续登录可恢复。 */
  public pause(reason = TerminatedRunDetail): void {
    this.schedulingPaused = true
    this.scheduleGeneration++
    this.tickLease?.cancel()
    this.tickLease = null
    for (const controller of this.inFlightControllers.values()) {
      if (!controller.signal.aborted) controller.abort(reason)
    }
  }

  /** 永久停止调度器并释放计时器。 */
  public stop(): void {
    this.pause()
    this.stopped = true
    this.timers.dispose()
  }

  public listTasks(): ScheduledTask[] {
    return this.repository.listTasks().map((task) => this.withRuntimeState(task))
  }

  public getTask(id: string): ScheduledTask {
    return this.withRuntimeState(this.requireTask(id))
  }

  public listRuns(taskId: string, limit?: number): ScheduledTaskRun[] {
    const clamped = Math.min(Math.max(1, limit ?? DefaultRunHistoryLimit), MaxRunHistoryLimit)
    return this.repository.listRuns(taskId, clamped)
  }

  public createTask(input: ScheduledTaskCreateInput): ScheduledTask {
    const name = input.name.trim()
    const prompt = input.prompt.trim()
    if (isBlank(name)) throw new AppError('VALIDATION', '定时任务名称不能为空。')
    if (isBlank(prompt)) throw new AppError('VALIDATION', '定时任务提示词不能为空。')
    this.validateSchedule(input.schedule)

    // 幂等键直接当任务 id：已存在就原样返回，不新建也不覆盖用户后来的编辑。
    // 用 id 而不是额外一列的理由是它天然唯一、无需 schema 迁移，且 upsert 的冲突键正是它。
    const idempotencyKey = input.idempotencyKey?.trim() || null
    if (idempotencyKey) {
      const existing = this.repository.getTask(idempotencyKey)
      if (existing) return this.withRuntimeState(existing)
    }

    const now = this.now()
    const enabled = input.enabled ?? true
    const execution = this.normalizeExecutionMetadata(input)
    this.assertSpaceSupportsScheduling(execution.space)
    const task: ScheduledTask = {
      id: idempotencyKey ?? this.idFactory(),
      name,
      prompt,
      schedule: input.schedule,
      space: execution.space,
      workspaceRoot: execution.workspaceRoot,
      browserUrl: execution.browserUrl,
      provider: execution.provider,
      model: execution.model,
      reasoningLevel: execution.reasoningLevel,
      promptFeatures: execution.promptFeatures,
      executionModes: execution.executionModes,
      attachments: execution.attachments,
      serializedImageAttachments: execution.serializedImageAttachments,
      enabled,
      nextRunAt: enabled ? computeNextRunAt(input.schedule, now) : null,
      lastRunAt: null,
      lastRunStatus: null,
      createdAt: now,
      updatedAt: now,
    }
    this.repository.upsertTask(task)
    this.stream?.reopenSession?.(`${ScheduledTaskSessionPrefix}${task.id}`)
    this.emitTasksChanged([task.id])
    return task
  }

  public updateTask(input: ScheduledTaskUpdateInput): ScheduledTask {
    const existing = this.requireTask(input.id)
    if (input.schedule) this.validateSchedule(input.schedule)

    const name = input.name?.trim() ?? existing.name
    const prompt = input.prompt?.trim() ?? existing.prompt
    if (isBlank(name)) throw new AppError('VALIDATION', '定时任务名称不能为空。')
    if (isBlank(prompt)) throw new AppError('VALIDATION', '定时任务提示词不能为空。')

    const schedule = input.schedule ?? existing.schedule
    const enabled = input.enabled ?? existing.enabled
    const scheduleChanged =
      JSON.stringify(schedule) !== JSON.stringify(existing.schedule) || enabled !== existing.enabled
    const now = this.now()
    const execution = this.normalizeExecutionMetadata(input, existing)
    // 只在**显式改空间**时判：存量里可能已经躺着当年漏拦建出来的不支持空间任务，无条件判会把
    // 它们连"改名/停用"都锁死——用户连收拾残局的路都没有。改到不支持的空间照旧拦。
    if (isPresent(input.space)) this.assertSpaceSupportsScheduling(execution.space)

    const updated: ScheduledTask = {
      ...existing,
      name,
      prompt,
      schedule,
      space: execution.space,
      workspaceRoot: execution.workspaceRoot,
      browserUrl: execution.browserUrl,
      provider: execution.provider,
      model: execution.model,
      reasoningLevel: execution.reasoningLevel,
      promptFeatures: execution.promptFeatures,
      executionModes: execution.executionModes,
      attachments: execution.attachments,
      serializedImageAttachments: execution.serializedImageAttachments,
      enabled,
      // 仅在 schedule/启用态变化时重算下次触发；否则保留既有 nextRunAt 不打断节奏。
      nextRunAt: scheduleChanged
        ? enabled
          ? computeNextRunAt(schedule, now)
          : null
        : existing.nextRunAt,
      updatedAt: now,
    }
    this.repository.upsertTask(updated)
    if (scheduleChanged && this.inFlightControllers.has(input.id)) this.rescheduledRuns.add(input.id)
    this.emitTasksChanged([input.id])
    return updated
  }

  public async deleteTask(id: string): Promise<void> {
    this.deletingTasks.add(id)
    try {
      this.terminateRun(id)
      const running = this.inFlightRuns.get(id)
      if (running)
        await running.catch((error) =>
          log.warn('删除定时任务前等待运行收尾失败', { taskId: id, error })
        )
      await this.stream?.closeSession?.(`${ScheduledTaskSessionPrefix}${id}`)
      this.repository.deleteTask(id)
      this.ledgerStore?.delete(id)
      // 删除任务后其运行历史一并消失，对应 transcript 文件成为孤儿，顺手清理。
      this.pruneTranscripts()
      this.emitTasksChanged([id])
    } finally {
      this.deletingTasks.delete(id)
    }
  }

  /** 读取某次运行的 transcript（供回放）；存储未注入或不存在时返回 null。 */
  public loadRunTranscript(runId: string): Nullable<ScheduledTaskRunTranscript> {
    const transcript = this.transcriptStore?.load(runId) ?? null
    if (!transcript) return null
    const run = this.repository.listRuns(transcript.taskId, MaxRunHistoryLimit)
      .find((candidate) => candidate.id === runId)
    // 运行账本的恢复状态优先；transcript 修复写入失败也不能回放成仍在运行或已完成。
    return run?.status === 'interrupted'
      ? { ...transcript, status: run.status, finishedAt: null, detail: run.detail }
      : transcript
  }

  /** 手动立即触发一次（不改变既有调度节奏之外的语义，仍会推进 nextRunAt）。 */
  public async runNow(id: string): Promise<ScheduledTaskRun> {
    this.sessionAccess.assertAuthenticated()
    this.recoverInterruptedRuns()
    const task = this.requireTask(id)
    return this.fireTask(task)
  }

  /** 终止当前正在执行的这一轮；不改变任务自身的启用/暂停状态。 */
  public terminateRun(id: string): boolean {
    const controller = this.inFlightControllers.get(id)
    if (!controller) return false
    if (!controller.signal.aborted) controller.abort(TerminatedRunDetail)
    this.emitTasksChanged([id])
    return true
  }

  /** 扫描并串行触发当前所有到期任务；返回本次触发产生的运行记录。 */
  public async runDueTasks(): Promise<ScheduledTaskRun[]> {
    this.sessionAccess.assertAuthenticated()
    if (this.schedulingPaused || this.stopped) return []
    this.recoverInterruptedRuns()
    const generation = this.scheduleGeneration
    const now = this.now()
    const due = this.repository
      .listTasks()
      .filter((task) => isScheduledTaskDue(task, now) && !this.inFlightControllers.has(task.id))
    const runs: ScheduledTaskRun[] = []
    // 串行触发，避免一个 tick 内多个任务同时抢占模型/资源。
    for (const task of due) {
      // pause 后即使立即恢复，旧批次也不能借用新一代调度器的准入。
      if (generation !== this.scheduleGeneration || this.schedulingPaused || this.stopped) break
      const latest = this.repository.getTask(task.id)
      if (!latest || this.deletingTasks.has(task.id) || !isScheduledTaskDue(latest, this.now()))
        continue
      runs.push(await this.fireTask(latest))
    }
    return runs
  }

  private async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      await this.runDueTasks()
    } catch (error) {
      log.warn('scheduled task tick failed', { error: AppError.getMessage(error) })
    } finally {
      this.ticking = false
    }
  }

  /** 重启后的旧执行没有可证明的终态；保留证据并暂停，不能自动重放可能已有副作用的任务。 */
  private recoverInterruptedRuns(): void {
    if (this.recoveredInterruptedRuns) return
    for (const task of this.repository.listTasks()) {
      if (this.inFlightControllers.has(task.id)) continue
      const unfinished = this.repository.listRuns(task.id, MaxRunHistoryLimit)
        .filter((run) => run.finishedAt === null && run.status !== 'interrupted')
      if (unfinished.length === 0) continue
      this.repository.upsertTask({
        ...task, enabled: false, nextRunAt: null, lastRunAt: unfinished[0]!.startedAt,
        lastRunStatus: 'interrupted', updatedAt: this.now(),
      })
      for (const run of unfinished) {
        this.repository.recordRun({ ...run, status: 'interrupted', detail: InterruptedRunDetail })
        const transcript = this.transcriptStore?.load(run.id)
        if (transcript) this.transcriptStore?.save({
          ...transcript, status: 'interrupted', finishedAt: null, detail: InterruptedRunDetail,
        })
      }
      this.emitTasksChanged([task.id])
    }
    this.recoveredInterruptedRuns = true
  }

  private async fireTask(task: ScheduledTask): Promise<ScheduledTaskRun> {
    this.sessionAccess.assertAuthenticated()
    if (this.schedulingPaused || this.stopped)
      throw userFacingError('UNAVAILABLE', '定时任务调度器已暂停，当前不能开始新的执行。', {
        key: 'errors.scheduledTask.schedulerPaused',
      })
    if (this.inFlightControllers.has(task.id) || this.deletingTasks.has(task.id)) {
      const skipped: ScheduledTaskRun = {
        id: this.idFactory(),
        taskId: task.id,
        startedAt: this.now(),
        finishedAt: this.now(),
        status: 'skipped',
        detail: this.deletingTasks.has(task.id)
          ? '任务正在删除，已跳过本次触发。'
          : '上一次执行尚未结束，已跳过本次触发。',
      }
      this.repository.recordRun(skipped)
      this.emitTasksChanged([task.id])
      return skipped
    }

    const running = this.runTask(task)
    this.inFlightRuns.set(task.id, running)
    this.emitTasksChanged([task.id])
    try {
      return await running
    } finally {
      this.inFlightRuns.delete(task.id)
      this.inFlightControllers.delete(task.id)
      this.rescheduledRuns.delete(task.id)
      this.emitTasksChanged([task.id])
    }
  }

  private async runTask(task: ScheduledTask): Promise<ScheduledTaskRun> {
    const abortController = new AbortController()
    this.inFlightControllers.set(task.id, abortController)
    const startedAt = this.now()
    const runId = this.idFactory()
    this.repository.recordRun({
      id: runId,
      taskId: task.id,
      startedAt,
      finishedAt: null,
      status: 'running',
      detail: null,
    })

    let status: ScheduledTaskRunStatus = 'failed'
    let detail: Nullable<string> = null
    let recovery: UnattendedTaskChatStreamReceipt | undefined
    let transcriptCommit: StorageCommitReceipt | undefined
    try {
      const result = await this.runner.run(task, abortController.signal, runId)
      status = result.status
      detail = result.detail ?? null
      recovery = result.recovery
      transcriptCommit = result.transcriptCommit
    } catch (error) {
      // arch-guard:silent-catch-ok 错误已折入 run 结果 status/detail 并落账本，非静默
      if (abortController.signal.aborted) {
        status = 'skipped'
        detail = getAbortDetail(abortController.signal)
      } else {
        status = 'failed'
        detail = AppError.getMessage(error)
      }
    }

    const finishedAt = this.now()
    const finishedRun: ScheduledTaskRun = {
      id: runId,
      taskId: task.id,
      startedAt,
      finishedAt,
      status,
      detail,
    }
    const runCommit = this.repository.recordRun(finishedRun)

    // 重新读取最新任务（执行期间可能被改），再推进 lastRun / nextRun。
    const latest = this.repository.getTask(task.id)
    if (latest) {
      this.repository.upsertTask({
        ...latest,
        lastRunAt: startedAt,
        lastRunStatus: status,
        nextRunAt: this.rescheduledRuns.has(task.id)
          ? latest.nextRunAt
          : advanceNextRunAt(latest.schedule, latest.enabled, finishedAt),
        updatedAt: finishedAt,
      })
    }
    // 只接受本次终态写入的 owner 回执；确认仍在 task 互斥内，不能裁掉下一轮日志。
    if (
      recovery &&
      latest &&
      transcriptCommit?.status === 'committed' &&
      runCommit.status === 'committed'
    ) {
      try {
        await recovery.confirmPersisted()
      } catch (error) {
        log.warn('定时任务恢复日志确认失败，保留未确认内容', { taskId: task.id, runId, error })
      }
    }
    this.notifyTaskFinished(task, status, detail)
    this.taskFinishedListeners.forEach((listener) => {
      try {
        listener(task, finishedRun)
      } catch (error) {
        log.warn('scheduled task finished listener failed', {
          taskId: task.id,
          error: AppError.getMessage(error),
        })
      }
    })
    // transcript 与运行历史保留集合对齐：清理已被滚出历史窗口的孤儿 transcript。
    this.pruneTranscripts()
    return finishedRun
  }

  private notifyTaskFinished(
    task: ScheduledTask,
    status: ScheduledTaskRunStatus,
    detail: Nullable<string>
  ): void {
    if (!this.systemNotificationService) return

    const success = status === 'success'
    try {
      this.systemNotificationService.send({
        source: 'scheduled-task',
        title: success ? 'Scheduled task completed' : 'Scheduled task needs attention',
        body: this.buildTaskNotificationBody(task, detail),
        urgency: success ? 'normal' : 'attention',
      })
    } catch (error) {
      log.warn('scheduled task notification failed', {
        taskId: task.id,
        error: AppError.getMessage(error),
      })
    }
  }

  private emitTasksChanged(taskIds: string[]): void {
    for (const listener of this.tasksChangedListeners) {
      try { listener(taskIds) }
      catch (error) { log.warn('定时任务状态变更通知失败', { taskIds, error }) }
    }
  }

  private buildTaskNotificationBody(task: ScheduledTask, detail: Nullable<string>): string {
    const trimmedDetail = detail?.trim()
    if (!trimmedDetail) return task.name
    return `${task.name}: ${trimmedDetail}`
  }

  /**
   * 把 transcript 文件裁剪到与所有任务的运行历史一致；存储未注入时跳过。
   *
   * 收集每个任务仍保留的 run id（仓库已按 MaxRunsPerTask 限制运行历史），凡不在集合内的
   * transcript 文件都是孤儿（任务被删或运行滚出历史窗口），统一删除。
   */
  private pruneTranscripts(): void {
    if (!this.transcriptStore) return
    const keep = new Set<string>()
    for (const task of this.repository.listTasks()) {
      for (const run of this.repository.listRuns(task.id, MaxRunHistoryLimit)) {
        keep.add(run.id)
      }
    }
    this.transcriptStore.prune(keep)
  }

  private requireTask(id: string): ScheduledTask {
    const task = this.repository.getTask(id)
    if (!task) throw new AppError('NOT_FOUND', `未找到定时任务：${id}`)
    return task
  }

  private withRuntimeState(task: ScheduledTask): ScheduledTask {
    return this.inFlightControllers.has(task.id) ? { ...task, running: true } : task
  }

  private validateSchedule(schedule: ScheduledTaskSchedule): void {
    if (schedule.kind === 'interval') {
      if (!Number.isFinite(schedule.everyMs) || schedule.everyMs < MinIntervalMs) {
        throw new AppError('VALIDATION', `间隔触发的最小周期为 ${MinIntervalMs / 1000} 秒。`)
      }
      if (
        isPresent(schedule.startAt) &&
        (!Number.isFinite(schedule.startAt) || schedule.startAt < 0)
      ) {
        throw new AppError('VALIDATION', '间隔调度需要合法的开始时间 startAt。')
      }
      return
    }
    if (schedule.kind === 'daily') {
      if (
        !Number.isInteger(schedule.minuteOfDay) ||
        schedule.minuteOfDay < 0 ||
        schedule.minuteOfDay > MinutesPerDay - 1
      ) {
        throw new AppError('VALIDATION', '每日触发时间必须是 0–1439 之间的分钟数。')
      }
      return
    }
    if (schedule.kind === 'rrule') {
      if (!Number.isFinite(schedule.startAt) || schedule.startAt < 0) {
        throw new AppError('VALIDATION', 'RRULE 调度需要合法的起算时间 startAt。')
      }
      try {
        assertValidTimezone(schedule.timezone)
        normalizeRRuleBody(schedule.rrule)
      } catch (error) {
        throw new AppError('VALIDATION', `RRULE 非法：${AppError.getMessage(error)}`)
      }
      return
    }
    throw new AppError('VALIDATION', '不支持的调度类型。')
  }

  /**
   * 结构性不支持无人值守的空间一律拒绝建任务（判据见 `isUnattendedRunSupportedSpace`）。
   *
   * 拦在**服务层**而不是命令层：hook 的 `schedule-create`、renderer IPC、提案卡三条入口都汇到
   * 这里，拦在任何一条上游都会漏掉另外两条。
   */
  private assertSpaceSupportsScheduling(space: WorkspaceSpaceKind): void {
    if (isUnattendedRunSupportedSpace(space)) return
    throw new AppError(
      'VALIDATION',
      `空间 "${space}" 不支持定时任务：该空间没有可供无人值守执行的工具档或执行体绑定。请改用 system / project / browser 空间。`,
      undefined,
      { space }
    )
  }

  private normalizeExecutionMetadata(
    input: Partial<ScheduledTaskCreateInput & ScheduledTaskUpdateInput>,
    existing?: ScheduledTask
  ): ScheduledTaskExecutionMetadata {
    const workspaceRoot =
      input.workspaceRoot === undefined
        ? (existing?.workspaceRoot ?? null)
        : input.workspaceRoot?.trim() || null
    // 反推规则（有站点即浏览器 / 有根即项目 / 都没有即系统）走空间注册表单源；此前这里、hook
    // 网关、renderer 各抄了一份，抄本之间已经分家过一次（网关那份只认显式 space）。
    const fallbackSpace =
      existing?.space ??
      inferWorkspaceSpaceFromBindings({
        workspaceRoot: existing?.workspaceRoot,
        browserSiteUrl: existing?.browserUrl,
      })
    const inferredSpace = inferWorkspaceSpaceFromBindings({
      workspaceRoot,
      browserSiteUrl: input.browserUrl,
    })
    const space =
      input.space === undefined
        ? existing
          ? fallbackSpace
          : inferredSpace
        : assertWorkspaceSpaceKind(input.space)
    const browserUrl = this.normalizeBrowserUrl(
      space,
      input.browserUrl === undefined ? (existing?.browserUrl ?? null) : input.browserUrl
    )

    return {
      space,
      workspaceRoot,
      browserUrl,
      provider: this.normalizeProvider(input.provider, existing?.provider),
      model: this.normalizeStringSetting(input.model, existing?.model),
      reasoningLevel: this.normalizeReasoningLevel(input.reasoningLevel, existing?.reasoningLevel),
      promptFeatures: this.normalizePromptFeatures(input.promptFeatures, existing?.promptFeatures),
      executionModes: this.normalizeExecutionModes(input.executionModes, existing?.executionModes),
      attachments: this.normalizeAttachments(input.attachments, existing?.attachments),
      serializedImageAttachments: this.normalizeImageAttachments(
        input.serializedImageAttachments,
        existing?.serializedImageAttachments
      ),
    }
  }

  private normalizeBrowserUrl(
    space: WorkspaceSpaceKind,
    value: LooseOptional<string>
  ): Nullable<string> {
    const trimmed = value?.trim() ?? ''
    if (getSpaceDescriptor(space).binding !== 'site') return null
    if (isBlank(trimmed)) throw new AppError('VALIDATION', '浏览器工作区定时任务必须填写 URL。')

    try {
      // 这里仅校验“像 URL”，真正导航仍走 browser runtime 的地址归一化。
      const parsed = new URL(trimmed)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new AppError('VALIDATION', '浏览器工作区定时任务需要有效的 http(s) URL。')
      }
      return parsed.toString()
    } catch {
      throw new AppError('VALIDATION', '浏览器工作区定时任务需要有效的 http(s) URL。')
    }
  }

  private normalizeProvider(
    value: LooseOptional<ChatProviderId>,
    fallback: LooseOptional<ChatProviderId>
  ): Nullable<ChatProviderId> {
    if (value === undefined) return fallback ?? null
    return value?.trim() ? value : null
  }

  private normalizeStringSetting(
    value: LooseOptional<string>,
    fallback: LooseOptional<string>
  ): Nullable<string> {
    if (value === undefined) return fallback?.trim() || null
    return value?.trim() || null
  }

  private normalizeReasoningLevel(
    value: LooseOptional<ReasoningLevel>,
    fallback: LooseOptional<ReasoningLevel>
  ): Nullable<ReasoningLevel> {
    if (value === undefined) return fallback ?? null
    if (!value) return null
    return assertReasoningLevel(value)
  }

  private normalizePromptFeatures(
    value: LooseOptional<ChatPromptFeatureId[]>,
    fallback: LooseOptional<ChatPromptFeatureId[]>
  ): ChatPromptFeatureId[] {
    const features = normalizePromptFeatures(
      value === undefined ? (fallback ?? []) : assertChatPromptFeatureIds(value, 'promptFeatures')
    )
    if (features.includes('plan')) {
      throw userFacingError(
        'VALIDATION',
        'promptFeatures 不能包含执行模式，请使用 executionModes。',
        { key: 'errors.scheduledTask.executionModeInPromptFeatures' }
      )
    }
    return features
  }

  private normalizeExecutionModes(
    value: LooseOptional<ExecutionModeId[]>,
    fallback: LooseOptional<ExecutionModeId[]>
  ): ExecutionModeId[] {
    return normalizeExecutionModes(value ?? fallback ?? [])
  }

  private normalizeAttachments(
    value: LooseOptional<ScheduledTaskAttachment[]>,
    fallback: LooseOptional<ScheduledTaskAttachment[]>
  ): ScheduledTaskAttachment[] {
    return (value ?? fallback ?? []).flatMap((attachment): ScheduledTaskAttachment[] => {
      const kind =
        attachment.kind === 'image' || attachment.kind === 'file' ? attachment.kind : null
      const id = attachment.id?.trim()
      const name = attachment.name?.trim()
      if (!kind || !id || !name) return []

      return [
        {
          id,
          kind,
          name,
          mediaType: attachment.mediaType?.trim() || 'application/octet-stream',
          size: Number.isFinite(attachment.size) ? attachment.size : 0,
          path: attachment.path?.trim() || undefined,
          lastModified: Number.isFinite(attachment.lastModified ?? Number.NaN)
            ? attachment.lastModified
            : undefined,
        },
      ]
    })
  }

  private normalizeImageAttachments(
    value: LooseOptional<ScheduledTaskSerializedImageAttachment[]>,
    fallback: LooseOptional<ScheduledTaskSerializedImageAttachment[]>
  ): ScheduledTaskSerializedImageAttachment[] {
    return (value ?? fallback ?? []).flatMap(
      (attachment): ScheduledTaskSerializedImageAttachment[] => {
        const id = attachment.id?.trim()
        const filename = attachment.filename?.trim()
        const data = attachment.data?.trim()
        if (!id || !filename || !data) return []

        return [
          {
            id,
            kind: 'image',
            filename,
            mediaType: attachment.mediaType?.trim() || 'image/png',
            data,
            size: Number.isFinite(attachment.size) ? attachment.size : 0,
          },
        ]
      }
    )
  }
}

function getAbortDetail(signal: AbortSignal): string {
  if (isString(signal.reason) && !isBlank(signal.reason.trim())) return signal.reason
  if (signal.reason instanceof Error && !isBlank(signal.reason.message.trim()))
    return signal.reason.message
  return TerminatedRunDetail
}
