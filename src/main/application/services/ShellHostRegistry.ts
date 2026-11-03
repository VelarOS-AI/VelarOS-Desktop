import type {
  SystemBackgroundTasksChangedEvent,
  SystemBackgroundTasksChangedKind,
  SystemConsoleOutput,
  SystemConsoleOutputEvent,
  SystemSessionBackgroundTasksTerminateResult,
} from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError, type ErrorCode } from '@velaros-ai/velaros/core/error'
import { type TimerLease, TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'
import type {
  LocalShellHostApi,
  LocalShellHostOptions,
  ShellEnvironmentApi,
  ShellHostPort,
  ShellTerminalFactory,
} from '@velaros-ai/velaros/execution'
import type {
  ShellBackgroundTaskQueryOptions,
  ShellBackgroundTaskRecord,
  ShellConsoleControlResult,
  ShellConsoleInputRequest,
  ShellConsoleInterruptRequest,
  ShellConsoleOutputRequest,
  ShellConsoleResizeRequest,
  ShellDescriptor,
  ShellTaskTerminateReport,
  ShellTaskTerminateRequest,
} from '@velaros-ai/velaros/execution/contracts'
import { createLocalShellHost } from '@velaros-ai/velaros/execution/local'

// 会话运行时的集成测试把这条链打成独立包（外部包不打进去），路径别名在那里解析不了，所以相对引用。
import { userFacingError } from '../../../shared/UserFacingError'
import { rejectedReasons } from '../../utils/async'

const log = Log.tag('ShellHostRegistry')

/** 借出去的宿主：命令在它自己上面跑，后台任务的查与停走整张表；借用方不释放它。 */
/** 共用的宿主：Platform 的宿主端口全套，外加查本机有没有某几个命令（办公文档找 LibreOffice、LaTeX 用）。 */
type SharedShellHost = Required<ShellHostPort> & Pick<LocalShellHostApi, 'inspectEnvironment'>

type BackgroundTasksListener = (event: SystemBackgroundTasksChangedEvent) => void | Promise<void>

type ConsoleOutputListener = (event: SystemConsoleOutputEvent) => void

/** 交互式命令用的终端：第一次建宿主时才问，没有就用管道。 */
type ShellTerminalLoader = () => Nullable<ShellTerminalFactory>

/** 任务和登记它的宿主。 */
interface OwnedTask {
  host: LocalShellHostApi
  task: ShellBackgroundTaskRecord
}

/** 命令台起一条命令：哪个会话、敲了什么、在哪个目录跑。 */
interface ConsoleCommand {
  sessionId: string
  command: string
  cwd: string
}

/** 命令台起来的任务，和跑它的 shell。 */
interface ConsoleCommandStart {
  task: ShellBackgroundTaskRecord
  shell?: ShellDescriptor
}

/**
 * 应用共用的本机 shell 宿主：每个工作区根、每种进程约束各一个，活到应用退出。
 *
 * 后台任务登记在启动它的宿主上，宿主释放时一并停掉，所以宿主不能跟着一轮运行开关：Agent 起的开发服务器、
 * 等用户输入的交互式命令，这一轮结束后都要接着跑，由后台任务页、侧栏和命令台去看、去停。
 * 这里把各宿主的任务合成一张表，按会话列、按会话停；任务起来、被停下、自己退出时通知订阅者。
 * 有终端后端时交互式命令跑在真终端里；带控制台的任务一起来就订阅它的新输出，推给命令台，直到它结束。
 */
export interface ShellHostRegistryApi {
  /** 取以这个目录为工作目录的本机宿主，没有就建一个。 */
  host(root: string): SharedShellHost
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
  /**
   * 命令台：在会话的执行根里把用户敲的命令起成带控制台的后台任务。
   * 命令台是用户自己的终端，不受 Agent 的沙箱设置约束，也不问危险命令。
   */
  startConsoleCommand(request: ConsoleCommand): Promise<ConsoleCommandStart>
  /** 读控制台从 cursor 起的增量输出；任务结束后带上退出码、信号与结束时间。 */
  readConsoleOutput(request: ShellConsoleOutputRequest): Promise<SystemConsoleOutput>
  /** 往控制台写一段输入，缺省在末尾补回车。 */
  writeConsoleInput(request: ShellConsoleInputRequest): Promise<ShellConsoleControlResult>
  /** 给控制台发中断，相当于按 Ctrl+C。 */
  interruptConsole(request: ShellConsoleInterruptRequest): Promise<ShellConsoleControlResult>
  /** 改控制台的终端尺寸；不在终端里跑的任务没有尺寸，`accepted` 为 false。 */
  resizeConsole(request: ShellConsoleResizeRequest): Promise<ShellConsoleControlResult>
  /** 订阅后台任务的起停；返回退订函数。 */
  addBackgroundTasksListener(listener: BackgroundTasksListener): () => void
  /** 订阅带控制台的任务的新输出（每段带着结束处的 cursor）；返回退订函数。 */
  addConsoleOutputListener(listener: ConsoleOutputListener): () => void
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
  private readonly notifications = new Set<Promise<void>>()
  private readonly consoleListeners = new Set<ConsoleOutputListener>()
  /** 正在订阅新输出的控制台任务 → 退订函数；任务结束或被停下时退订。 */
  private readonly consoleWatches = new Map<string, () => void>()
  /** 在跑的任务 → 所属会话；自己退出时据此通知。 */
  private readonly running = new Map<string, Nullable<string>>()
  private readonly timers = new TimerScope({ name: 'ShellHostRegistry' })
  private exitCheck?: TimerLease
  private closing?: Promise<void>

  constructor(
    private readonly environment?: ShellEnvironmentApi,
    private readonly terminal?: ShellTerminalLoader
  ) {}

  public host(root: string): SharedShellHost {
    this.assertOpen()
    const host = this.hosts.get(root) ?? this.createHost(root)
    return {
      runCommand: async (command, options, allowDangerous, signal) => {
        this.assertOpen()
        const result = await host.runCommand(command, options, allowDangerous, signal)
        const started = result.backgroundProcess
        if (started?.taskId) {
          this.recordStarted(started.taskId, started.sessionId)
          if (started.console) this.watchConsole(host, started.taskId, started.sessionId)
        }
        return result
      },
      runObservationCommand: (command, options, signal) =>
        host.runObservationCommand!(command, options, signal),
      listBackgroundTasks: (query) => this.listBackgroundTasks(query),
      terminateBackgroundTask: (request) => this.terminateBackgroundTask(request),
      refreshShellEnvironment: () => host.refreshShellEnvironment(),
      inspectEnvironment: (commands) => host.inspectEnvironment(commands),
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
    const owner = await this.requireTask(request.taskId, request.sessionId)
    const report = await owner.host.terminateBackgroundTask(request).catch((error: unknown) => {
      throw ShellHostRegistry.explainTerminateFailure(error)
    })
    this.running.delete(report.taskId)
    this.unwatchConsole(report.taskId)
    this.notify('terminated', report.sessionId, [report.taskId])
    await this.settleNotifications()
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
        { cause: new AggregateError(failures, 'Background tasks did not stop') }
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
    for (const task of tasks) {
      this.running.delete(task.id)
      this.unwatchConsole(task.id)
    }
    this.notifyBySession(
      'terminated',
      tasks.map((task) => [task.id, task.sessionId])
    )
    await this.settleNotifications()
  }

  public async startConsoleCommand({
    sessionId,
    command,
    cwd,
  }: ConsoleCommand): Promise<ConsoleCommandStart> {
    const result = await this.host(cwd).runCommand(command, {
      cwd,
      background: true,
      interactive: true,
      sessionId,
    })
    const taskId = result.backgroundProcess?.taskId
    const [task] = taskId ? await this.listBackgroundTasks({ taskId }) : []
    if (!task?.console)
      throw userFacingError('PLATFORM', `命令没能在控制台里起来：${command}`, {
        key: 'errors.backgroundTasks.consoleUnavailable',
        params: { command },
      })
    return { task, shell: result.shell }
  }

  public async readConsoleOutput(request: ShellConsoleOutputRequest): Promise<SystemConsoleOutput> {
    const { host } = await this.requireTask(request.taskId, request.sessionId)
    const chunk = await host.readConsoleOutput(request)
    if (chunk.status === 'running') return chunk
    const [task] = await host.listBackgroundTasks({ taskId: request.taskId })
    return {
      ...chunk,
      exitCode: task?.exitCode,
      signal: task?.signal,
      finishedAt: task?.finishedAt,
    }
  }

  public async writeConsoleInput(
    request: ShellConsoleInputRequest
  ): Promise<ShellConsoleControlResult> {
    const { host } = await this.requireTask(request.taskId, request.sessionId)
    return host.writeConsoleInput(request)
  }

  public async interruptConsole(
    request: ShellConsoleInterruptRequest
  ): Promise<ShellConsoleControlResult> {
    const { host, task } = await this.requireTask(request.taskId, request.sessionId)
    const result = await host.interruptConsole(request)
    if (
      process.platform !== 'win32' ||
      task.console?.channel !== 'pipe' ||
      result.accepted ||
      result.status !== 'running'
    )
      return result
    // Platform 0.6.61 的管道中断使用非强制 taskkill，Windows 控制台进程会拒绝。
    // 走已有受管任务终止接口，仍核对进程身份并等待退出；PTY 保留真正的 Ctrl+C。
    const report = await this.terminateBackgroundTask({ ...request, force: true })
    return {
      taskId: report.taskId,
      accepted: report.terminated,
      status: report.statusAfter,
      message: report.message,
    }
  }

  public async resizeConsole(
    request: ShellConsoleResizeRequest
  ): Promise<ShellConsoleControlResult> {
    const { host } = await this.requireTask(request.taskId, request.sessionId)
    return host.resizeConsole(request)
  }

  public addBackgroundTasksListener(listener: BackgroundTasksListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public addConsoleOutputListener(listener: ConsoleOutputListener): () => void {
    this.consoleListeners.add(listener)
    return () => this.consoleListeners.delete(listener)
  }

  public dispose(): Promise<void> {
    this.closing ??= this.terminateAll().finally(() => {
      this.timers.dispose()
      this.listeners.clear()
      this.consoleListeners.clear()
    })
    return this.closing
  }

  private assertOpen(): void {
    if (this.closing)
      throw userFacingError('UNAVAILABLE', '应用正在退出，不再执行命令。', {
        key: 'errors.backgroundTasks.closing',
      })
  }

  private createHost(root: string): LocalShellHostApi {
    const options: LocalShellHostOptions = {
      cwd: root,
      environment: this.environment,
      processConfinement: { mode: 'danger-full-access' },
    }
    // 有终端后端时交互式命令跑在真终端里，没有就用管道。
    const terminal = this.terminal?.()
    if (terminal) options.terminal = terminal
    const host = createLocalShellHost(options)
    this.hosts.set(root, host)
    return host
  }

  /** 找出任务在哪个宿主上并核对会话；不在表里、属于别的会话都报用户看得懂的错。 */
  private async requireTask(taskId: string, sessionId: LooseOptional<string>): Promise<OwnedTask> {
    for (const host of this.hosts.values()) {
      const [task] = await host.listBackgroundTasks({ taskId })
      if (!task) continue
      if (sessionId && task.sessionId !== sessionId)
        throw userFacingError('PERMISSION', `后台任务 ${taskId} 不属于会话 ${sessionId}`, {
          key: 'errors.backgroundTasks.otherSession',
        })
      return { host, task }
    }
    throw userFacingError('NOT_FOUND', `未找到后台任务：${taskId}`, {
      key: 'errors.backgroundTasks.notFound',
    })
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

  /**
   * 订阅一条带控制台的任务的新输出，转给订阅者，带上它所属的会话；任务结束或被停下时退订。
   * 起来到订阅之间吐的那一点输出不会丢：命令台按 cursor 发现有缺口就回头读。
   */
  private watchConsole(host: LocalShellHostApi, taskId: string, sessionId: Nullable<string>): void {
    if (this.consoleWatches.has(taskId)) return
    const stop = host.watchConsoleOutput({ taskId }, ({ text, cursor }) => {
      const event: SystemConsoleOutputEvent = { sessionId, taskId, text, cursor }
      for (const listener of this.consoleListeners) {
        try {
          listener(event)
        } catch (error) {
          log.warn('控制台新输出通知失败', { taskId, error })
        }
      }
    })
    this.consoleWatches.set(taskId, stop)
  }

  private unwatchConsole(taskId: string): void {
    this.consoleWatches.get(taskId)?.()
    this.consoleWatches.delete(taskId)
  }

  /** 找出自己退出的任务，按会话通知；没有要留意的任务就停下。 */
  private async checkExits(): Promise<void> {
    const alive = new Set(
      (await this.listBackgroundTasks({ onlyRunning: true })).map((task) => task.id)
    )
    const exited = [...this.running].filter(([taskId]) => !alive.has(taskId))
    for (const [taskId] of exited) {
      this.running.delete(taskId)
      this.unwatchConsole(taskId)
    }
    this.notifyBySession('exited', exited)
    if (this.running.size) return
    this.exitCheck?.cancel()
    this.exitCheck = undefined
  }

  /** 一批任务的同一种变更，按会话各发一条通知。 */
  private notifyBySession(
    changeKind: SystemBackgroundTasksChangedKind,
    tasks: ReadonlyArray<readonly [taskId: string, sessionId: Nullable<string>]>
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
        const pending = Promise.resolve(listener(event))
          .catch((error: unknown) => {
            log.warn('后台任务异步通知失败', { error })
          })
          .finally(() => {
            this.notifications.delete(pending)
          })
        this.notifications.add(pending)
      } catch (error) {
        log.warn('后台任务变更通知失败', { error })
      }
    }
  }

  /** 停止回执前等待任务通知释放环境租约，避免退出与清理资源互相抢跑。 */
  private async settleNotifications(): Promise<void> {
    // Skill 依赖租约跟随后台任务退出释放；返回关闭回执前必须等收尾完成。
    while (this.notifications.size) await Promise.all(this.notifications)
  }

  /** 宿主停任务失败的错误换成用户看得懂的：任务已被清出表、身份核对不上、期限内没确认停下。 */
  private static explainTerminateFailure(error: unknown): AppError {
    const failure = AppError.from(error)
    const key = ShellHostRegistry.TerminateFailureKeys[failure.code]
    return key ? userFacingError(failure.code, failure.message, { key }, { cause: error }) : failure
  }
}

/** 由应用组装持有；工作区借用宿主，登录环境由应用统一刷新和关闭；给了终端后端，交互式命令跑在真终端里。 */
export function createShellHostRegistry(
  environment?: ShellEnvironmentApi,
  terminal?: ShellTerminalLoader
): ShellHostRegistryApi {
  return new ShellHostRegistry(environment, terminal)
}
