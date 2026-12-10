import { randomUUID } from 'node:crypto'

import type {
  ScheduledTask,
  ScheduledTaskCommand,
  ScheduledTaskDraft,
  ScheduledTaskRun,
  ScheduledTaskReadiness,
  ScheduledTaskSnapshot,
  ScheduledTaskWorkflow,
} from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { type TimerLease, TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { userFacingError } from '@shared/UserFacingError'

import { nextScheduledOccurrence } from '../../domain/rules/ScheduledTaskRules'
import {
  type ScheduledTaskEntry,
  type ScheduledTaskState,
  ScheduledTaskStore,
} from '../../infrastructure/storage/ScheduledTaskStore'

interface ScheduledTaskServiceOptions {
  path: string
  run(
    task: ScheduledTaskDraft & Pick<ScheduledTaskEntry, 'workflow'>,
    runId: string,
    signal: AbortSignal,
    trigger: ScheduledTaskRun['trigger']
  ): Promise<string>
  buildWorkflow(
    task: ScheduledTaskDraft,
    trialRun: ScheduledTaskRun,
    signal: AbortSignal
  ): Promise<ScheduledTaskWorkflow>
  changed(): void
}

const MaxHistoryPerTask = 40
const ClockCheckMs = 15_000

function nextAt(task: ScheduledTaskEntry): Nullable<number> {
  return task.enabled && task.readiness === 'ready'
    ? nextScheduledOccurrence(task.schedule, task.after)
    : null
}

/** 在领取记录持久化以后开始执行。崩溃留下的领取记录在恢复时记为中断。 */
export class ScheduledTaskService {
  private readonly log = Log.tag('ScheduledTasks')
  private state: ScheduledTaskState = { tasks: [], runs: [] }
  private readonly active = new Map<
    string,
    { controller: AbortController; settled: Promise<void> }
  >()
  private tail = Promise.resolve()
  private readonly timers = new TimerScope({ name: 'ScheduledTaskService' })
  private timer?: TimerLease
  private readonly storage: ScheduledTaskStore
  private started?: Promise<void>
  private closing?: Promise<void>
  private stopped = false

  public constructor(private readonly options: ScheduledTaskServiceOptions) {
    this.storage = new ScheduledTaskStore(options.path)
  }

  public start(): Promise<void> {
    return (this.started ??= this.enqueue(async () => {
      this.state = await this.storage.read()
      const interruptedTrials = new Set(
        this.state.runs
          .filter((run) => run.status === 'running' && run.trigger === 'trial')
          .map((run) => run.taskId)
      )
      if (this.state.runs.some(({ status }) => status === 'running')) {
        await this.save({
          ...this.state,
          tasks: this.state.tasks.map((task) =>
            interruptedTrials.has(task.id)
              ? { ...task, readiness: 'trial-required' as const, enabled: false }
              : task
          ),
          runs: this.state.runs.map((run) =>
            run.status === 'running'
              ? { ...run, status: 'interrupted', finishedAt: Date.now() }
              : run
          ),
        })
      }
      this.arm()
    }))
  }

  public async list(): Promise<ScheduledTaskSnapshot> {
    await this.start()
    return {
      tasks: this.state.tasks.map(
        ({ after, ...task }): ScheduledTask => ({
          ...task,
          nextAt: nextAt({ ...task, after }),
        })
      ),
      runs: this.state.runs,
    }
  }

  public async command(command: ScheduledTaskCommand): Promise<void> {
    await this.start()
    await this.enqueue(async () => {
      if (this.stopped)
        throw userFacingError('CLOSED', '定时任务服务已关闭', {
          key: 'errors.scheduledTasks.closed',
        })
      const task = this.state.tasks.find(({ id }) => id === command.id)
      if (!task && (command.action !== 'save' || command.id))
        throw userFacingError('NOT_FOUND', '定时任务不存在', {
          key: 'errors.scheduledTasks.notFound',
        })
      if (command.action === 'save') {
        const promptChanged = task?.prompt !== command.draft.prompt
        const readiness: ScheduledTaskReadiness = promptChanged
          ? 'trial-required'
          : (task?.readiness ?? 'trial-required')
        const entry: ScheduledTaskEntry = {
          ...command.draft,
          id: task?.id ?? randomUUID(),
          enabled: promptChanged ? false : command.draft.enabled,
          readiness,
          workflow: promptChanged ? null : (task?.workflow ?? null),
          after:
            task?.enabled &&
            task.schedule.start === command.draft.schedule.start &&
            task.schedule.frequency === command.draft.schedule.frequency
              ? task.after
              : Date.now(),
        }
        if (entry.readiness === 'ready') this.assertUpcoming(entry)
        await this.put(entry)
      } else if (command.action === 'trial') {
        if (this.active.has(task!.id))
          throw userFacingError('CONFLICT', '该定时任务正在运行', {
            key: 'errors.scheduledTasks.running',
          })
        await this.claim(task!, 'trial', Date.now())
      } else if (command.action === 'cancel') {
        this.active.get(task!.id)?.controller.abort()
      } else if (command.action === 'run') {
        if (task!.readiness !== 'ready')
          throw userFacingError('VALIDATION', '请先完成试跑并固化工作流', {
            key: 'errors.scheduledTasks.trialRequired',
          })
        if (this.active.has(task!.id))
          throw userFacingError('CONFLICT', '该定时任务正在运行', {
            key: 'errors.scheduledTasks.running',
          })
        await this.claim(task!, 'manual', Date.now())
      } else if (command.action === 'delete') {
        if (this.active.has(task!.id))
          throw userFacingError('CONFLICT', '请先停止该任务', {
            key: 'errors.scheduledTasks.stopFirst',
          })
        await this.save({
          tasks: this.state.tasks.filter(({ id }) => id !== task!.id),
          runs: this.state.runs.filter(({ taskId }) => taskId !== task!.id),
        })
      } else if (task!.enabled !== (command.action === 'enable')) {
        if (command.action === 'enable' && task!.readiness !== 'ready')
          throw userFacingError('VALIDATION', '请先完成试跑并固化工作流', {
            key: 'errors.scheduledTasks.trialRequired',
          })
        const entry: ScheduledTaskEntry = {
          ...task!,
          enabled: command.action === 'enable',
          readiness: command.action === 'enable' ? 'ready' : 'paused',
          after: Date.now(),
        }
        this.assertUpcoming(entry)
        await this.put(entry)
      }
      this.arm()
    })
  }

  public close(): Promise<void> {
    if (this.closing) return this.closing
    this.stopped = true
    this.timers.dispose()
    for (const { controller } of this.active.values()) controller.abort()
    this.closing = this.tail.then(async () => {
      await Promise.allSettled([...this.active.values()].map(({ settled }) => settled))
      await this.tail
    })
    return this.closing
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation)
    this.tail = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  private assertUpcoming(task: ScheduledTaskEntry): void {
    if (task.enabled && nextAt(task) === null)
      throw userFacingError('VALIDATION', '一次性任务需要未来的运行时间', {
        key: 'errors.scheduledTasks.futureStart',
      })
  }

  private put(task: ScheduledTaskEntry): Promise<void> {
    const tasks = this.state.tasks.some(({ id }) => id === task.id)
      ? this.state.tasks.map((entry) => (entry.id === task.id ? task : entry))
      : [...this.state.tasks, task]
    return this.save({ ...this.state, tasks })
  }

  private async save(state: ScheduledTaskState): Promise<void> {
    await this.storage.write(state)
    this.state = state
    this.options.changed()
  }

  private arm(minDelay = 0): void {
    this.timer?.cancel()
    if (this.stopped) return
    const next = this.state.tasks.reduce(
      (earliest, task) =>
        this.active.has(task.id) ? earliest : Math.min(earliest, nextAt(task) ?? Infinity),
      Infinity
    )
    if (!Number.isFinite(next)) return
    this.timer = this.timers.after(
      Math.max(minDelay, Math.min(ClockCheckMs, next - Date.now())),
      () => {
        void this.enqueue(async () => {
          if (this.stopped) return
          const now = Date.now()
          for (const task of this.state.tasks) {
            const dueAt = nextAt(task)
            if (dueAt !== null && dueAt <= now && !this.active.has(task.id))
              await this.claim(task, 'scheduled', dueAt)
          }
          this.arm()
        }).catch((error) => {
          this.log.caught('领取定时任务', error)
          this.arm(ClockCheckMs)
        })
      },
      { unref: true }
    )
  }

  private async claim(
    task: ScheduledTaskEntry,
    trigger: ScheduledTaskRun['trigger'],
    dueAt: number
  ): Promise<void> {
    const startedAt = Date.now()
    const run: ScheduledTaskRun = {
      id: randomUUID(),
      taskId: task.id,
      trigger,
      dueAt,
      startedAt,
      status: 'running',
      ...(task.workflow ? { workflowVersion: task.workflow.version } : {}),
    }
    const tasks =
      trigger === 'trial'
        ? this.state.tasks.map((entry) =>
            entry.id === task.id
              ? { ...entry, readiness: 'trial-running' as const, enabled: false }
              : entry
          )
        : trigger === 'manual'
          ? this.state.tasks
          : this.state.tasks.map((entry) =>
              entry.id === task.id
                ? { ...entry, after: startedAt, enabled: task.schedule.frequency !== 'once' }
                : entry
            )
    const runs = [run, ...this.state.runs]
    let history = 0
    await this.save({
      tasks,
      runs: runs.filter(({ taskId }) => taskId !== task.id || ++history <= MaxHistoryPerTask),
    })
    const controller = new AbortController()
    if (this.stopped) controller.abort()
    const settled = this.execute(task, run, controller.signal).catch((error) => {
      this.log.caught('保存定时任务结果', error)
    })
    this.active.set(task.id, { controller, settled })
  }

  private async execute(
    task: ScheduledTaskEntry,
    run: ScheduledTaskRun,
    signal: AbortSignal
  ): Promise<void> {
    let status: ScheduledTaskRun['status'] = 'completed'
    let text: ScheduledTaskRun['text']
    try {
      signal.throwIfAborted()
      text = await this.options.run(task, run.id, signal, run.trigger)
      signal.throwIfAborted()
      if (run.trigger === 'trial') {
        await this.enqueue(async () => {
          const current = this.state.tasks.find(({ id }) => id === task.id)
          if (!current) return
          await this.save({
            ...this.state,
            tasks: this.state.tasks.map((entry) =>
              entry.id === task.id ? { ...entry, readiness: 'workflow-building' as const } : entry
            ),
          })
        })
        const workflow = await this.options.buildWorkflow(task, run, signal)
        await this.enqueue(async () => {
          const current = this.state.tasks.find(({ id }) => id === task.id)
          if (!current) return
          await this.save({
            ...this.state,
            tasks: this.state.tasks.map((entry) =>
              entry.id === task.id
                ? { ...entry, workflow, readiness: 'ready', enabled: false, after: Date.now() }
                : entry
            ),
          })
        })
      }
    } catch (error) {
      if (signal.aborted) {
        status = 'cancelled'
      } else {
        status = 'failed'
        this.log.caught('定时任务运行失败', error)
        text = AppError.getMessage(error)
      }
      if (run.trigger === 'trial')
        await this.enqueue(async () => {
          const current = this.state.tasks.find(({ id }) => id === task.id)
          if (!current) return
          await this.save({
            ...this.state,
            tasks: this.state.tasks.map((entry) =>
              entry.id === task.id
                ? { ...entry, readiness: 'trial-required' as const, enabled: false }
                : entry
            ),
          })
        })
    }
    await this.enqueue(async () => {
      try {
        await this.save({
          ...this.state,
          runs: this.state.runs.map((entry) =>
            entry.id === run.id ? { ...entry, status, text, finishedAt: Date.now() } : entry
          ),
        })
      } finally {
        this.active.delete(task.id)
        this.arm()
      }
    })
  }
}
