import type {
  ShellBackgroundTaskStatus,
  ShellConsoleChannel,
  ShellDescriptor,
} from '@velaros-ai/velaros/shell/contracts'
import type { SystemBackgroundTaskRecord, SystemConsoleOutput } from '@velaros/ipc'

const MaximumOutputChars = 12_000
const MaximumSessions = 16

/** 输出只留末尾一段，截断点不落在代理对中间；返回留下的文本和丢掉的字符数。 */
function boundOutput(value: string): { output: string; trimmed: number } {
  let start = Math.max(0, value.length - MaximumOutputChars)
  const first = value.charCodeAt(start)
  if (start > 0 && first >= 0xdc00 && first <= 0xdfff) start += 1
  return { output: value.slice(start), trimmed: start }
}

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

/** 命令台里的一条控制台任务。 */
interface ChatCommandConsoleTask {
  taskId: string
  source: ChatCommandConsoleTaskSource
  command: string
  cwd: string
  startedAt: number
  /** 输出的末尾一段。 */
  output: string
  /** 下一次从这里接着读输出。 */
  cursor: number
  /** 再也看不到的字符数：Platform 缓冲区挤掉的，加上这里只留末尾时截掉的。 */
  droppedChars: number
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

/**
 * 各会话命令台里的控制台任务与读到的输出。
 *
 * 生命周期跟随主 renderer，不跟随命令台窗口 mount；关窗后重开拿到的是同一份状态，
 * 输出从上次读到的位置接着读。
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
      output: '',
      cursor: 0,
      droppedChars: 0,
      status: task.status,
      acceptsInput: !!task.console?.acceptsInput,
      channel: task.console?.channel ?? null,
      exitCode: task.exitCode,
      signal: task.signal,
      finishedAt: task.finishedAt,
      shell,
    }
    const tasks = [...current.tasks, added]
      .sort((a, b) => a.startedAt - b.startedAt)
      .slice(-this.historyLimit)
    this.publish(sessionId, { tasks })
    return true
  }

  /** 并进一段从 `from` 起读到的输出；读的时候任务已经从别处读过了（位置对不上）就丢掉，免得重复。 */
  public applyOutput(
    sessionId: string,
    taskId: string,
    from: number,
    read: SystemConsoleOutput
  ): void {
    this.updateTask(sessionId, taskId, (task) => {
      if (task.cursor !== from) return task
      const { output, trimmed } = boundOutput(`${task.output}${read.text}`)
      return {
        ...task,
        output,
        cursor: read.cursor,
        droppedChars: task.droppedChars + read.droppedChars + trimmed,
        status: read.status,
        acceptsInput: read.acceptsInput,
        exitCode: read.exitCode,
        signal: read.signal,
        finishedAt: read.finishedAt,
      }
    })
  }

  /** 管道背后的进程不回显：写进去的一行由这里补进输出，用户才看得到自己打了什么；真终端自己回显，不补。 */
  public echoInput(sessionId: string, taskId: string, text: string): void {
    this.updateTask(sessionId, taskId, (task) => {
      if (task.channel !== 'pipe') return task
      const { output, trimmed } = boundOutput(`${task.output}${text}\n`)
      return { ...task, output, droppedChars: task.droppedChars + trimmed }
    })
  }

  /** 读不到了（任务已被清出任务表）：不再当它在跑。 */
  public markUnavailable(sessionId: string, taskId: string): void {
    this.updateTask(sessionId, taskId, (task) =>
      task.status === 'running' ? { ...task, status: 'unknown', acceptsInput: false } : task
    )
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
  EmptyChatCommandConsoleSessionState,
  commandOutputDisplayLimit,
}
export type { ChatCommandConsoleSessionState, ChatCommandConsoleTask }
