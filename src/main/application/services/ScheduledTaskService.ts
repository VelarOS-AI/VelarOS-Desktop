import { randomUUID } from 'node:crypto'

import type {
  ScheduledTask,
  ScheduledTaskCommand,
  ScheduledTaskDraft,
  ScheduledTaskRun,
  ScheduledTaskSnapshot,
  ScheduledTaskWorkflow,
} from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { type TimerLease, TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { canRunTask, nextScheduledOccurrence } from '@shared/ScheduledTaskSchedule'
import { userFacingError } from '@shared/UserFacingError'

import {
  type ScheduledTaskEntry,
  type ScheduledTaskState,
  ScheduledTaskStore,
} from '../../infrastructure/storage/ScheduledTaskStore'

/** 仅供项目会话读取的调度摘要。 */
type ProjectTaskSummary = Pick<
  ScheduledTask,
  'id' | 'name' | 'enabled' | 'readiness' | 'nextAt'
> & {
  projectRoot: string
}

interface ScheduledTaskServiceOptions {
  path: string
  activation?(): AbortSignal
  run(
    task: ScheduledTaskDraft & Pick<ScheduledTaskEntry, 'workflow' | 'projectRoot'>,
    runId: string,
    signal: AbortSignal,
    trigger: ScheduledTaskRun['trigger']
  ): Promise<string>
  buildWorkflow(
    task: ScheduledTaskDraft,
    trialRun: ScheduledTaskRun,
    signal: AbortSignal
  ): Promise<Omit<ScheduledTaskWorkflow, 'version'>>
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

  public async start(): Promise<void> {
    const activation = this.options.activation?.()
    if (this.stopped || activation?.aborted) return
    await (this.started ??= this.restore().catch((error: unknown) => {
      this.started = undefined
      throw error
    }))
    if (!activation?.aborted && !this.timer) this.arm()
  }

  /** 停用只撤回新的领取。已领取的任务仍由本实例结算，保留游标、计划和运行历史。 */
  public suspend(): void {
    this.timer?.cancel()
    this.timer = undefined
  }

  private restore(): Promise<void> {
    return this.enqueue(async () => {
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
    })
  }

  /** 对外操作只接受当前本机计划库中的目标，复用已恢复的同一份调度状态。 */
  public ownsTask(id: string): boolean {
    return this.state.tasks.some((task) => task.id === id)
  }

  public async list(): Promise<ScheduledTaskSnapshot> {
    const activation = this.requireAccess()
    await this.start()
    this.requireAccess(activation)
    return {
      tasks: this.state.tasks.map(
        ({ after, projectRoot: _projectRoot, ...task }): ScheduledTask => ({
          ...task,
          nextAt: nextAt({ ...task, after }),
        })
      ),
      runs: this.state.runs,
    }
  }

  /** Agent 只读宿主确认过归属的摘要。运行记录、任务指令和工作流留在调度服务内。 */
  public async listForProjects(
    currentProjects: () => readonly string[]
  ): Promise<ProjectTaskSummary[]> {
    const activation = this.requireAccess()
    await this.start()
    this.requireAccess(activation)
    const visible = new Set(currentProjects())
    return this.state.tasks.flatMap((task) =>
      task.projectRoot && visible.has(task.projectRoot)
        ? [
            {
              id: task.id,
              name: task.name,
              projectRoot: task.projectRoot,
              enabled: task.enabled,
              readiness: task.readiness,
              nextAt: nextAt(task),
            },
          ]
        : []
    )
  }

  public async createProjectDraft(
    draft: ScheduledTaskDraft,
    projectRoot: string,
    beforeApply: () => void
  ): Promise<string> {
    const activation = this.requireAccess()
    await this.start()
    return this.enqueue(async () => {
      this.requireAccess(activation)
      beforeApply()
      return this.saveDraft(draft, undefined, projectRoot)
    })
  }

  public pauseForProject(target: ProjectTaskSummary, beforeApply: () => void): Promise<void> {
    return this.command({ action: 'pause', id: target.id }, () => {
      const task = this.state.tasks.find((item) => item.id === target.id)
      if (!task || task.projectRoot !== target.projectRoot || task.name !== target.name)
        throw new AppError('CONFLICT', 'The confirmed project task has changed.')
      beforeApply()
    })
  }

  public async command(command: ScheduledTaskCommand, beforeApply?: () => void): Promise<void> {
    const activation = this.requireAccess()
    await this.start()
    await this.enqueue(async () => {
      this.requireAccess(activation)
      // 外部调用排队期间可被撤权。读取目标和提交变更之前复核当前授权。
      beforeApply?.()
      const task = this.state.tasks.find(({ id }) => id === command.id)
      if (!task && (command.action !== 'save' || command.id))
        throw userFacingError('NOT_FOUND', '定时任务不存在', {
          key: 'errors.scheduledTasks.notFound',
        })

      if (
        task &&
        this.active.has(task.id) &&
        command.action !== 'cancel' &&
        command.action !== 'pause'
      )
        throw userFacingError('CONFLICT', '该定时任务正在运行', {
          key:
            command.action === 'delete'
              ? 'errors.scheduledTasks.stopFirst'
              : 'errors.scheduledTasks.running',
        })
      if (command.action === 'save') await this.saveDraft(command.draft, task)
      else await this.applyAction(task!, command.action)
      this.arm()
    })
  }

  private requireAccess(activation = this.options.activation?.()): AbortSignal | undefined {
    if (this.stopped)
      throw userFacingError('CLOSED', '定时任务服务已关闭', { key: 'errors.scheduledTasks.closed' })
    activation?.throwIfAborted()
    return activation
  }

  private async saveDraft(
    draft: ScheduledTaskDraft,
    task?: ScheduledTaskEntry,
    projectRoot = task?.projectRoot
  ): Promise<string> {
    const unchanged = task && task.prompt === draft.prompt
    const sameSchedule =
      task &&
      task.schedule.start === draft.schedule.start &&
      task.schedule.frequency === draft.schedule.frequency &&
      task.schedule.weekdays?.join() === draft.schedule.weekdays?.join()
    const entry: ScheduledTaskEntry = {
      ...draft,
      ...(projectRoot ? { projectRoot } : {}),
      id: task?.id ?? randomUUID(),
      // 保存表单永远不能替用户开启自动执行，也不能用旧快照覆盖暂停或一次性任务的消费结果。
      enabled: unchanged ? task.enabled : false,
      readiness: unchanged ? task.readiness : 'trial-required',
      workflow: unchanged ? task.workflow : null,
      after: sameSchedule ? task.after : Date.now(),
    }
    if (!sameSchedule || entry.enabled) this.assertUpcoming(entry)
    await this.put(entry)
    return entry.id
  }

  private async applyAction(
    task: ScheduledTaskEntry,
    action: Exclude<ScheduledTaskCommand['action'], 'save'>
  ): Promise<void> {
    if ((action === 'enable' || action === 'run') && !canRunTask(task))
      throw userFacingError('VALIDATION', '请先完成试跑并固化工作流', {
        key: 'errors.scheduledTasks.trialRequired',
      })
    switch (action) {
      case 'cancel':
        this.active.get(task.id)?.controller.abort()
        return
      case 'trial':
      case 'run':
        return this.claim(task, action === 'trial' ? 'trial' : 'manual', Date.now())
      case 'delete':
        return this.save({
          tasks: this.state.tasks.filter(({ id }) => id !== task.id),
          runs: this.state.runs.filter(({ taskId }) => taskId !== task.id),
        })
      case 'enable':
      case 'pause': {
        const enabled = action === 'enable'
        if (task.enabled === enabled) return
        const entry: ScheduledTaskEntry = {
          ...task,
          enabled,
          readiness: enabled ? 'ready' : 'paused',
          after: Date.now(),
        }
        if (enabled) this.assertUpcoming(entry)
        return this.put(entry)
      }
    }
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
    if (nextScheduledOccurrence(task.schedule, task.after) === null)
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
    if (!this.stopped && !this.options.activation?.().aborted) this.options.changed()
  }

  private arm(minDelay = 0): void {
    this.suspend()
    const activation = this.options.activation?.()
    if (this.stopped || activation?.aborted) return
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
          const now = Date.now()
          for (const task of this.state.tasks) {
            if (this.stopped || activation?.aborted) return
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
      prompt: task.prompt,
      trigger,
      dueAt,
      startedAt,
      status: 'running',
      ...(trigger !== 'trial' && task.workflow ? { workflowVersion: task.workflow.version } : {}),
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
    let workflow: Nullable<ScheduledTaskWorkflow> = null
    try {
      signal.throwIfAborted()
      text = await this.options.run(task, run.id, signal, run.trigger)
      signal.throwIfAborted()
      if (run.trigger === 'trial') {
        await this.enqueue(() =>
          this.put({ ...task, enabled: false, readiness: 'workflow-building' })
        )
        signal.throwIfAborted()
        const generated = await this.options.buildWorkflow(task, { ...run, text }, signal)
        const previous = this.state.runs.reduce(
          (version, entry) =>
            entry.taskId === task.id ? Math.max(version, entry.workflowVersion ?? 0) : version,
          task.workflow?.version ?? 0
        )
        workflow = { ...generated, version: previous + 1 }
      }
    } catch (error) {
      if (!signal.aborted) {
        status = 'failed'
        this.log.caught('定时任务运行失败', error)
        text = AppError.getMessage(error)
      }
    }

    // 领取和收尾都在同一队列。取消可能发生在工作流已生成、尚未入队落盘的间隙。
    await this.enqueue(async () => {
      try {
        if (signal.aborted) {
          status = 'cancelled'
          workflow = null
        }
        const finishedAt = Date.now()
        const finished: ScheduledTaskRun = {
          ...run,
          status,
          text,
          finishedAt,
          ...(workflow ? { workflowVersion: workflow.version } : {}),
        }
        const tasks =
          run.trigger === 'trial'
            ? this.state.tasks.map(
                (entry): ScheduledTaskEntry =>
                  entry.id === task.id
                    ? {
                        ...entry,
                        workflow,
                        readiness: workflow ? 'ready' : 'trial-required',
                        enabled: false,
                        after: finishedAt,
                      }
                    : entry
              )
            : this.state.tasks
        await this.save({
          tasks,
          runs: this.state.runs.map((entry) => (entry.id === run.id ? finished : entry)),
        })
      } finally {
        this.active.delete(task.id)
        this.arm()
      }
    })
  }
}
