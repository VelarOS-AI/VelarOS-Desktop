import { Log } from '@velaros-ai/core'
import { AppError, type ErrorCode } from '@velaros-ai/core/error'
import { TimerScope, type TimerLease } from '@velaros-ai/core/utils/TimerScope'
import type {
  LocalShellHostApi,
  ShellEnvironmentApi,
  ShellHostPort,
} from '@velaros-ai/velaros/shell'
import type {
  ShellBackgroundTaskQueryOptions,
  ShellBackgroundTaskRecord,
  ShellProcessConfinementMode,
  ShellTaskTerminateReport,
  ShellTaskTerminateRequest,
} from '@velaros-ai/velaros/shell/contracts'
import { createLocalShellHost } from '@velaros-ai/velaros/shell/local'
import type {
  SystemBackgroundTasksChangedEvent,
  SystemBackgroundTasksChangedKind,
  SystemSessionBackgroundTasksTerminateResult,
} from '@velaros/ipc'

// 会话运行时的集成测试把这条链打成独立包（外部包不打进去），路径别名在那里解析不了，所以相对引用。
import { userFacingError } from '../../../../shared/errors/UserFacingError'
import { rejectedReasons } from '../../utils/async'

const log = Log.tag('ShellHostRegistry')

/** 借出去的宿主：命令在它自己上面跑，后台任务的查与停走整张表；借用方不释放它。 */
type SharedShellHost = Required<ShellHostPort>

type BackgroundTasksListener = (event: SystemBackgroundTasksChangedEvent) => void

/**
 * 应用共用的本机 shell 宿主：每个工作区根、每种进程约束各一个，活到应用退出。
 *
 * 后台任务登记在启动它的宿主上，宿主释放时一并停掉，所以宿主不能跟着一轮运行开关：Agent 起的开发服务器、
 * 等用户输入的交互式命令，这一轮结束后都要接着跑，由后台任务页、侧栏和命令台去看、去停。
 * 这里把各宿主的任务合成一张表，按会话列、按会话停；任务起来、被停下、自己退出时通知订阅者。
 */
export interface ShellHostRegistryApi {
  /** 取这个根、这种约束下的宿主，没有就建一个。 */
  host(root: string, mode: ShellProcessConfinementMode): SharedShellHost
  /** 列出全部宿主上的后台任务，最新的在前；筛选条件与 Platform 宿主的相同。 */
  listBackgroundTasks(query?: ShellBackgroundTaskQueryOptions): Promise<ShellBackgroundTaskRecord[]>
  /** 停一个后台任务；不在表里、不属于请求里的会话、身份对不上或期限内没停下，都报用户看得懂的错。 */
  terminateBackgroundTask(request: ShellTaskTerminateRequest): Promise<ShellTaskTerminateReport>
  /** 停掉一个会话里还在跑的全部后台任务；有停不下的就报错，说明几个没停下。 */
  terminateSessionBackgroundTasks(
    sessionId: string,
    force: boolean
  ): Promise<SystemSessionBackgroundTasksTerminateResult>
  /** 强杀全部后台任务（退出登录时）；宿主留着，之后照常能用。 */
  terminateAll(): Promise<void>
  /** 订阅后台任务的起停；返回退订函数。 */
  addBackgroundTasksListener(listener: BackgroundTasksListener): () => void
  /** 应用退出：停掉全部后台任务，之后不再借出宿主。 */
  dispose(): Promise<void>
}

export class ShellHostRegistry implements ShellHostRegistryApi {
  /** 有任务在跑时，每隔这么久看一次哪些自己退出了。 */
  private static readonly ExitCheckIntervalMs = 1_000
  /** 宿主停任务失败时的错误码对应给用户看的文案。 */
  private static readonly TerminateFailureKeys: Partial<Record<ErrorCode, string>> = {
    NOT_FOUND: 'errors.backgroundTasks.notFound',
    PERMISSION: 'errors.backgroundTasks.identityUnknown',
    PLATFORM: 'errors.backgroundTasks.terminationUnconfirmed',
  }

  private readonly hosts = new Map<string, LocalShellHostApi>()
  private readonly listeners = new Set<BackgroundTasksListener>()
  /** 在跑的任务 → 所属会话；自己退出时据此通知。 */
  private readonly running = new Map<string, Nullable<string>>()
  private readonly timers = new TimerScope({ name: 'ShellHostRegistry' })
  private exitCheck?: TimerLease
  private closing?: Promise<void>

  constructor(private readonly environment?: ShellEnvironmentApi) {}

  public host(root: string, mode: ShellProcessConfinementMode): SharedShellHost {
    this.assertOpen()
    const host = this.hosts.get(`${mode}:${root}`) ?? this.createHost(root, mode)
    return {
      runCommand: async (command, options, allowDangerous, signal) => {
        this.assertOpen()
        const result = await host.runCommand(command, options, allowDangerous, signal)
        const started = result.backgroundProcess
        if (started?.taskId) this.recordStarted(started.taskId, started.sessionId)
        return result
      },
      runObservationCommand: (command, options, signal) =>
        host.runObservationCommand!(command, options, signal),
      listBackgroundTasks: (query) => this.listBackgroundTasks(query),
      terminateBackgroundTask: (request) => this.terminateBackgroundTask(request),
      refreshShellEnvironment: () => host.refreshShellEnvironment(),
    }
  }

  public async listBackgroundTasks({
    limit,
    ...filters
  }: ShellBackgroundTaskQueryOptions = {}): Promise<ShellBackgroundTaskRecord[]> {
    const lists = await Promise.all(
      [...this.hosts.values()].map((host) => host.listBackgroundTasks(filters))
    )
    return lists
      .flat()
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, limit ?? Number.POSITIVE_INFINITY)
  }

  public async terminateBackgroundTask(
    request: ShellTaskTerminateRequest
  ): Promise<ShellTaskTerminateReport> {
    const owner = await this.findOwner(request.taskId)
    if (!owner)
      throw userFacingError('NOT_FOUND', `未找到后台任务：${request.taskId}`, {
        key: 'errors.backgroundTasks.notFound',
      })
    if (request.sessionId && owner.task.sessionId !== request.sessionId)
      throw userFacingError(
        'PERMISSION',
        `后台任务 ${request.taskId} 不属于会话 ${request.sessionId}`,
        { key: 'errors.backgroundTasks.otherSession' }
      )
    const report = await owner.host.terminateBackgroundTask(request).catch((error: unknown) => {
      throw ShellHostRegistry.explainTerminateFailure(error)
    })
    this.running.delete(report.taskId)
    this.notify('terminated', report.sessionId, [report.taskId])
    return report
  }

  public async terminateSessionBackgroundTasks(
    sessionId: string,
    force: boolean
  ): Promise<SystemSessionBackgroundTasksTerminateResult> {
    const tasks = await this.listBackgroundTasks({ sessionId, onlyRunning: true })
    const outcomes = await Promise.allSettled(
      tasks.map((task) => this.terminateBackgroundTask({ taskId: task.id, sessionId, force }))
    )
    const failures = rejectedReasons(outcomes)
    if (failures.length)
      throw userFacingError(
        'PLATFORM',
        `会话 ${sessionId} 有 ${failures.length} 个后台任务没能停下`,
        { key: 'errors.backgroundTasks.someNotStopped', params: { count: failures.length } },
        { cause: new AggregateError(failures) }
      )
    const results = outcomes.flatMap((outcome) =>
      outcome.status === 'fulfilled' ? [outcome.value] : []
    )
    return {
      sessionId,
      requestedCount: tasks.length,
      terminatedCount: results.filter((result) => result.terminated).length,
      results,
    }
  }

  public async terminateAll(): Promise<void> {
    const tasks = await this.listBackgroundTasks({ onlyRunning: true })
    // 宿主的释放就是强杀它起过的全部后台进程并清空任务表；释放后的宿主照常能跑新命令。
    await Promise.all([...this.hosts.values()].map((host) => host.dispose()))
    for (const task of tasks) this.running.delete(task.id)
    this.notifyBySession(
      'terminated',
      tasks.map((task) => [task.id, task.sessionId])
    )
  }

  public addBackgroundTasksListener(listener: BackgroundTasksListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public dispose(): Promise<void> {
    this.closing ??= this.terminateAll().finally(() => {
      this.timers.dispose()
      this.listeners.clear()
    })
    return this.closing
  }

  private assertOpen(): void {
    if (this.closing)
      throw userFacingError('UNAVAILABLE', '应用正在退出，不再执行命令。', {
        key: 'errors.backgroundTasks.closing',
      })
  }

  private createHost(root: string, mode: ShellProcessConfinementMode): LocalShellHostApi {
    const host = createLocalShellHost({
      cwd: root,
      environment: this.environment,
      processConfinement: { mode, workspaceRoot: root },
    })
    this.hosts.set(`${mode}:${root}`, host)
    return host
  }

  /** 找出任务在哪个宿主上。 */
  private async findOwner(
    taskId: string
  ): Promise<{ host: LocalShellHostApi; task: ShellBackgroundTaskRecord } | undefined> {
    for (const host of this.hosts.values()) {
      const [task] = await host.listBackgroundTasks({ taskId })
      if (task) return { host, task }
    }
    return undefined
  }

  /** 记下刚在后台起来的任务、通知订阅者，并开始留意它什么时候自己退出。 */
  private recordStarted(taskId: string, sessionId: Nullable<string>): void {
    this.running.set(taskId, sessionId)
    this.notify('recorded', sessionId, [taskId])
    this.exitCheck ??= this.timers.every(
      ShellHostRegistry.ExitCheckIntervalMs,
      () =>
        void this.checkExits().catch((error: unknown) =>
          log.warn('检查后台任务是否退出失败', { error })
        ),
      { unref: true, label: 'exit-check' }
    )
  }

  /** 找出自己退出的任务，按会话通知；没有要留意的任务就停下。 */
  private async checkExits(): Promise<void> {
    const alive = new Set(
      (await this.listBackgroundTasks({ onlyRunning: true })).map((task) => task.id)
    )
    const exited = [...this.running].filter(([taskId]) => !alive.has(taskId))
    for (const [taskId] of exited) this.running.delete(taskId)
    this.notifyBySession('exited', exited)
    if (this.running.size) return
    this.exitCheck?.cancel()
    this.exitCheck = undefined
  }

  /** 一批任务的同一种变更，按会话各发一条通知。 */
  private notifyBySession(
    changeKind: SystemBackgroundTasksChangedKind,
    tasks: readonly (readonly [taskId: string, sessionId: Nullable<string>])[]
  ): void {
    const bySession = new Map<Nullable<string>, string[]>()
    for (const [taskId, sessionId] of tasks)
      bySession.set(sessionId, [...(bySession.get(sessionId) ?? []), taskId])
    for (const [sessionId, taskIds] of bySession) this.notify(changeKind, sessionId, taskIds)
  }

  private notify(
    changeKind: SystemBackgroundTasksChangedKind,
    sessionId: Nullable<string>,
    taskIds: string[]
  ): void {
    const event: SystemBackgroundTasksChangedEvent = {
      kind: 'velaros.systemBackgroundTasksChanged',
      changeKind,
      sessionId,
      taskIds,
      changedAt: Date.now(),
    }
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch (error) {
        log.warn('后台任务变更通知失败', { error })
      }
    }
  }

  /** 宿主停任务失败的错误换成用户看得懂的：任务已被清出表、身份核对不上、期限内没确认停下。 */
  private static explainTerminateFailure(error: unknown): AppError {
    const failure = AppError.from(error)
    const key = ShellHostRegistry.TerminateFailureKeys[failure.code]
    return key ? userFacingError(failure.code, failure.message, { key }, { cause: error }) : failure
  }
}

/** 由应用组装持有；工作区借用宿主，登录环境由应用统一刷新和关闭。 */
export function createShellHostRegistry(environment?: ShellEnvironmentApi): ShellHostRegistryApi {
  return new ShellHostRegistry(environment)
}
