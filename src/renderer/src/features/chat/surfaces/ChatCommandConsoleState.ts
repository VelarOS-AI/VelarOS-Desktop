import type { SystemBackgroundTaskRecord } from '@velaros/ipc'

import { toNullable } from '@velaros-ai/velaros/core'
import type {
  ShellBackgroundTaskStatus,
  ShellConsoleChannel,
  ShellDescriptor,
} from '@velaros-ai/velaros/execution/contracts'

const MaximumSessions = 16

/** 显示层按 UTF-16 长度截断时，把边界留在完整字符之后。 */
function commandOutputDisplayLimit(value: string, maximum = 6_000): number {
  const last = value.charCodeAt(maximum - 1)
  const next = value.charCodeAt(maximum)
  return last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff
    ? maximum - 1
    : maximum
}

/** 谁起的命令：用户在命令台敲的，或 Agent 以交互方式起、等用户输入的。 */
type ChatCommandConsoleTaskSource = 'human' | 'agent'

/** 命令台里的一条控制台任务；输出在它的终端里，不在这里。 */
interface ChatCommandConsoleTask {
  taskId: string
  source: ChatCommandConsoleTaskSource
  command: string
  cwd: string
  startedAt: number
  status: ShellBackgroundTaskStatus
  acceptsInput: boolean
  /** 控制台后面是真终端还是管道；登记时任务已经没了控制台就不知道。 */
  channel: Nullable<ShellConsoleChannel>
  exitCode: LooseOptional<number>
  signal: LooseOptional<string>
  finishedAt: LooseOptional<number>
  shell?: ShellDescriptor
}

interface ChatCommandConsoleSessionState {
  tasks: ChatCommandConsoleTask[]
}

const EmptyChatCommandConsoleSessionState: ChatCommandConsoleSessionState = { tasks: [] }

/** 任务表里的一条此刻的状态：跑没跑完、还收不收输入、怎么结束的。 */
function statusOf(
  task: SystemBackgroundTaskRecord
): Pick<ChatCommandConsoleTask, 'status' | 'acceptsInput' | 'exitCode' | 'signal' | 'finishedAt'> {
  return {
    status: task.status,
    acceptsInput: !!task.console?.acceptsInput && task.status === 'running',
    exitCode: task.exitCode,
    signal: task.signal,
    finishedAt: task.finishedAt,
  }
}

/**
 * 各会话命令台里的控制台任务：谁起的、跑的什么、此刻的状态。
 *
 * 生命周期跟随主 renderer，不跟随命令台窗口 mount；关窗后重开拿到的是同一份任务，
 * 输出由终端按 cursor 从 Platform 的控制台缓冲回头读。
 */
class ChatCommandConsoleStateStore {
  private readonly sessions = new Map<string, ChatCommandConsoleSessionState>()
  private readonly listeners = new Set<() => void>()

  constructor(private readonly historyLimit: number) {}

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public getSessionState(sessionId: string): ChatCommandConsoleSessionState {
    return this.sessions.get(sessionId) ?? EmptyChatCommandConsoleSessionState
  }

  /**
   * 登记一条控制台任务，返回它是不是新登记的。已登记的只补上来源与 shell：命令台自己起的命令，
   * 可能先被任务变更的通知当成 Agent 的登记进来。
   */
  public track(
    sessionId: string,
    task: SystemBackgroundTaskRecord,
    source: ChatCommandConsoleTaskSource,
    shell?: ShellDescriptor
  ): boolean {
    const current = this.getSessionState(sessionId)
    const known = current.tasks.find((item) => item.taskId === task.id)
    if (known) {
      if (source === 'human' && known.source !== 'human')
        this.updateTask(sessionId, task.id, (item) => ({ ...item, source, shell }))
      return false
    }
    if (!this.sessions.has(sessionId) && this.sessions.size >= MaximumSessions) {
      const idle = [...this.sessions].find(
        ([, state]) => !state.tasks.some((item) => item.status === 'running')
      )
      if (idle) this.sessions.delete(idle[0])
    }
    const added: ChatCommandConsoleTask = {
      taskId: task.id,
      source,
      command: task.command,
      cwd: task.cwd,
      startedAt: task.startedAt,
      channel: toNullable(task.console?.channel),
      shell,
      ...statusOf(task),
    }
    const tasks = [...current.tasks, added]
      .sort((a, b) => a.startedAt - b.startedAt)
      .slice(-this.historyLimit)
    this.publish(sessionId, { tasks })
    return true
  }

  /**
   * 按任务表对一遍状态：列到的带控制台的任务新的登记成 Agent 的、已知的更新状态；
   * 还当它在跑、表里却已经没有了的（被清出任务表、应用重启过），不再当它在跑。
   * `listedAt` 是发出列表请求的时刻：在它之后才起的任务列表里本来就没有，不算没了。
   */
  public sync(
    sessionId: string,
    records: readonly SystemBackgroundTaskRecord[],
    listedAt: number
  ): void {
    for (const record of records) if (record.console) this.track(sessionId, record, 'agent')
    const byId = new Map(records.map((record) => [record.id, record]))
    const current = this.getSessionState(sessionId)
    let changed = false
    const tasks = current.tasks.map((task) => {
      const record = byId.get(task.taskId)
      const vanished = !record && task.status === 'running' && task.startedAt <= listedAt
      const next = record
        ? { ...task, ...statusOf(record) }
        : vanished
          ? { ...task, status: 'unknown' as const, acceptsInput: false }
          : task
      const same =
        next.status === task.status &&
        next.acceptsInput === task.acceptsInput &&
        next.exitCode === task.exitCode &&
        next.signal === task.signal &&
        next.finishedAt === task.finishedAt
      if (same) return task
      changed = true
      return next
    })
    if (changed) this.publish(sessionId, { tasks })
  }

  private updateTask(
    sessionId: string,
    taskId: string,
    update: (task: ChatCommandConsoleTask) => ChatCommandConsoleTask
  ): void {
    const current = this.getSessionState(sessionId)
    let changed = false
    const tasks = current.tasks.map((task) => {
      if (task.taskId !== taskId) return task
      const next = update(task)
      changed ||= next !== task
      return next
    })
    if (changed) this.publish(sessionId, { tasks })
  }

  private publish(sessionId: string, state: ChatCommandConsoleSessionState): void {
    this.sessions.set(sessionId, state)
    for (const listener of this.listeners) listener()
  }
}

export {
  ChatCommandConsoleStateStore,
  commandOutputDisplayLimit,
  EmptyChatCommandConsoleSessionState,
}
export type { ChatCommandConsoleSessionState, ChatCommandConsoleTask }
