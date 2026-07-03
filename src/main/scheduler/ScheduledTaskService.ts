import { randomUUID } from 'node:crypto'

import { AppError } from '@velaros/core/error'
import type {
  ScheduledTask,
  ScheduledTaskCreateInput,
  ScheduledTaskRun,
  ScheduledTaskRunner,
  ScheduledTaskRunStatus,
  ScheduledTaskRunTranscript,
  ScheduledTaskSchedule,
  ScheduledTaskUpdateInput,
} from '@velaros/core/types'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import type { ScheduledTaskTranscriptStore } from '../storage/scheduler/ScheduledTaskTranscriptStore'

import {
  advanceNextRunAt,
  assertValidTimezone,
  computeNextRunAt,
  isScheduledTaskDue,
  normalizeRRuleBody,
} from './ScheduleComputation'
import type { ScheduledTaskStore } from './ScheduledTaskRepository'

const log = Log.tag('ScheduledTaskService')

const DefaultTickIntervalMs = 30_000
const DefaultRunHistoryLimit = 20
const MaxRunHistoryLimit = 100
const MinIntervalMs = 60_000
const MinutesPerDay = 24 * 60

interface ScheduledTaskServiceOptions {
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
  private readonly inFlight = new Set<string>()
  private readonly transcriptStore: Nullable<ScheduledTaskTranscriptStore>
  private tickLease: Nullable<TimerLease> = null
  private ticking = false

  constructor(
    private readonly repository: ScheduledTaskStore,
    private readonly runner: ScheduledTaskRunner,
    options: ScheduledTaskServiceOptions = {}
  ) {
    this.now = options.now ?? (() => Date.now())
    this.idFactory = options.idFactory ?? (() => randomUUID())
    this.tickIntervalMs = options.tickIntervalMs ?? DefaultTickIntervalMs
    this.timers = options.timers ?? new TimerScope({ name: 'ScheduledTaskService' })
    this.transcriptStore = options.transcriptStore ?? null
  }

  /** 启动周期 tick；幂等。 */
  public start(): void {
    if (this.tickLease) return
    this.tickLease = this.timers.every(this.tickIntervalMs, () => {
      void this.tick()
    })
  }

  /** 停止 tick 并释放计时器。 */
  public stop(): void {
    this.timers.dispose()
    this.tickLease = null
  }

  public listTasks(): ScheduledTask[] {
    return this.repository.listTasks()
  }

  public getTask(id: string): ScheduledTask {
    return this.requireTask(id)
  }

  public listRuns(taskId: string, limit?: number): ScheduledTaskRun[] {
    const clamped = Math.min(Math.max(1, limit ?? DefaultRunHistoryLimit), MaxRunHistoryLimit)
    return this.repository.listRuns(taskId, clamped)
  }

  public createTask(input: ScheduledTaskCreateInput): ScheduledTask {
    const name = input.name.trim()
    const prompt = input.prompt.trim()
    if (name.isBlank) throw new AppError('VALIDATION', '定时任务名称不能为空。')
    if (prompt.isBlank) throw new AppError('VALIDATION', '定时任务提示词不能为空。')
    this.validateSchedule(input.schedule)

    const now = this.now()
    const enabled = input.enabled ?? true
    const task: ScheduledTask = {
      id: this.idFactory(),
      name,
      prompt,
      schedule: input.schedule,
      workspaceRoot: input.workspaceRoot?.trim() || null,
      enabled,
      nextRunAt: enabled ? computeNextRunAt(input.schedule, now) : null,
      lastRunAt: null,
      lastRunStatus: null,
      createdAt: now,
      updatedAt: now,
    }
    this.repository.upsertTask(task)
    return task
  }

  public updateTask(input: ScheduledTaskUpdateInput): ScheduledTask {
    const existing = this.requireTask(input.id)
    if (input.schedule) this.validateSchedule(input.schedule)

    const name = input.name?.trim() ?? existing.name
    const prompt = input.prompt?.trim() ?? existing.prompt
    if (name.isBlank) throw new AppError('VALIDATION', '定时任务名称不能为空。')
    if (prompt.isBlank) throw new AppError('VALIDATION', '定时任务提示词不能为空。')

    const schedule = input.schedule ?? existing.schedule
    const enabled = input.enabled ?? existing.enabled
    const scheduleChanged =
      JSON.stringify(schedule) !== JSON.stringify(existing.schedule) ||
      enabled !== existing.enabled
    const now = this.now()

    const updated: ScheduledTask = {
      ...existing,
      name,
      prompt,
      schedule,
      workspaceRoot:
        input.workspaceRoot === undefined
          ? existing.workspaceRoot
          : input.workspaceRoot?.trim() || null,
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
    return updated
  }

  public deleteTask(id: string): void {
    this.repository.deleteTask(id)
    // 删除任务后其运行历史一并消失，对应 transcript 文件成为孤儿，顺手清理。
    this.pruneTranscripts()
  }

  /** 读取某次运行的 transcript（供回放）；存储未注入或不存在时返回 null。 */
  public loadRunTranscript(runId: string): Nullable<ScheduledTaskRunTranscript> {
    return this.transcriptStore?.load(runId) ?? null
  }

  /** 手动立即触发一次（不改变既有调度节奏之外的语义，仍会推进 nextRunAt）。 */
  public async runNow(id: string): Promise<ScheduledTaskRun> {
    const task = this.requireTask(id)
    return this.fireTask(task)
  }

  /** 扫描并串行触发当前所有到期任务；返回本次触发产生的运行记录。 */
  public async runDueTasks(): Promise<ScheduledTaskRun[]> {
    const now = this.now()
    const due = this.repository
      .listTasks()
      .filter((task) => isScheduledTaskDue(task, now) && !this.inFlight.has(task.id))
    const runs: ScheduledTaskRun[] = []
    // 串行触发，避免一个 tick 内多个任务同时抢占模型/资源。
    for (const task of due) {
      runs.push(await this.fireTask(task))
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

  private async fireTask(task: ScheduledTask): Promise<ScheduledTaskRun> {
    if (this.inFlight.has(task.id)) {
      const skipped: ScheduledTaskRun = {
        id: this.idFactory(),
        taskId: task.id,
        startedAt: this.now(),
        finishedAt: this.now(),
        status: 'skipped',
        detail: '上一次执行尚未结束，已跳过本次触发。',
      }
      this.repository.recordRun(skipped)
      return skipped
    }

    this.inFlight.add(task.id)
    const startedAt = this.now()
    const runId = this.idFactory()
    this.repository.recordRun({
      id: runId,
      taskId: task.id,
      startedAt,
      finishedAt: null,
      status: 'failed',
      detail: null,
    })

    let status: ScheduledTaskRunStatus = 'failed'
    let detail: Nullable<string> = null
    try {
      const result = await this.runner.run(task, new AbortController().signal, runId)
      status = result.status
      detail = result.detail ?? null
    } catch (error) {
      status = 'failed'
      detail = AppError.getMessage(error)
    } finally {
      this.inFlight.delete(task.id)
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
    this.repository.recordRun(finishedRun)

    // 重新读取最新任务（执行期间可能被改），再推进 lastRun / nextRun。
    const latest = this.repository.getTask(task.id)
    if (latest) {
      this.repository.upsertTask({
        ...latest,
        lastRunAt: startedAt,
        lastRunStatus: status,
        nextRunAt: advanceNextRunAt(latest.schedule, latest.enabled, finishedAt),
        updatedAt: finishedAt,
      })
    }
    // transcript 与运行历史保留集合对齐：清理已被滚出历史窗口的孤儿 transcript。
    this.pruneTranscripts()
    return finishedRun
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
}
