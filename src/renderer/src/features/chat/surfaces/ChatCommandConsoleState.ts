import type { ToolCallBlock } from '@velaros-ai/agent/protocol'
import type {
  ProjectBackgroundProcessInfo,
  ProjectCommandResult,
} from '@velaros-ai/project/contracts'
import type {
  SystemBackgroundTaskRecord,
  SystemShellDescriptor,
} from '@velaros-ai/system/contracts'

import type {
  WorkspaceProjectCommandOutputEvent,
  WorkspaceProjectCommandRunSnapshot,
} from '@velaros/ipc'

const MaximumOutputChars = 12_000
const MaximumSessions = 16

function boundOutput(value: string): string {
  let start = Math.max(0, value.length - MaximumOutputChars)
  const first = value.charCodeAt(start)
  if (start > 0 && first >= 0xdc00 && first <= 0xdfff) start += 1
  return value.slice(start)
}

/** 显示层按 UTF-16 长度截断时，把边界留在完整字符之后。 */
function commandOutputDisplayLimit(value: string, maximum = 6_000): number {
  const last = value.charCodeAt(maximum - 1)
  const next = value.charCodeAt(maximum)
  return last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff
    ? maximum - 1
    : maximum
}

type ChatCommandConsoleEntrySource = 'agent' | 'human'

interface ChatCommandConsoleEntry {
  id: string
  source: ChatCommandConsoleEntrySource
  block: ToolCallBlock
  result: Nullable<ProjectCommandResult>
  backgroundProcess: Nullable<ProjectBackgroundProcessInfo>
  runningBackgroundTask: Nullable<SystemBackgroundTaskRecord>
  command: string
  cwd: Nullable<string>
  isRunning: boolean
  stdout?: string
  stderr?: string
  shell?: SystemShellDescriptor
}

interface ChatCommandConsoleSessionState {
  entries: ChatCommandConsoleEntry[]
  runningRunId: Nullable<string>
}

const EmptyChatCommandConsoleSessionState: ChatCommandConsoleSessionState = {
  entries: [],
  runningRunId: null,
}

/**
 * 原生窗口之外的会话级命令状态。
 *
 * 生命周期跟随主 renderer，不跟随命令台窗口 mount；关窗只会移除 portal，运行状态和输出仍由
 * 这里接收，重开时 `getSessionState` 会返回同一会话的快照。
 */
class ChatCommandConsoleStateStore {
  private readonly sessionStates = new Map<string, ChatCommandConsoleSessionState>()
  private readonly runSessionIds = new Map<string, string>()
  private readonly listeners = new Set<() => void>()
  private readonly sequences = new Map<string, number>()

  constructor(private readonly historyLimit: number) {}

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public getSessionState(sessionId: string): ChatCommandConsoleSessionState {
    return this.sessionStates.get(sessionId) ?? EmptyChatCommandConsoleSessionState
  }

  public begin(sessionId: string, runId: string, entry: ChatCommandConsoleEntry): boolean {
    if (!this.sessionStates.has(sessionId) && this.sessionStates.size >= MaximumSessions) {
      const removable = [...this.sessionStates].find(([, state]) => !state.runningRunId)
      if (!removable) return false
      for (const old of removable[1].entries) this.sequences.delete(old.block.toolCallId)
      this.sessionStates.delete(removable[0])
    }
    const current = this.getSessionState(sessionId)
    if (current.runningRunId) return false

    this.runSessionIds.set(runId, sessionId)
    const entries = [...current.entries, entry].slice(-Math.min(this.historyLimit, 100))
    for (const old of current.entries) {
      if (!entries.includes(old)) this.sequences.delete(old.block.toolCallId)
    }
    this.publish(sessionId, {
      entries,
      runningRunId: runId,
    })
    return true
  }

  public appendOutput(event: WorkspaceProjectCommandOutputEvent): void {
    if (event.snapshot) {
      this.applySnapshot(event.snapshot)
      return
    }
    if (event.closed || !event.chunk || event.stream === 'system') return

    const sessionId = this.runSessionIds.get(event.runId)
    if (!sessionId) return

    this.updateEntry(sessionId, event.runId, (entry) => ({
      ...entry,
      stdout:
        event.stream === 'stdout'
          ? boundOutput(`${entry.stdout ?? ''}${event.chunk}`)
          : entry.stdout,
      stderr:
        event.stream === 'stderr'
          ? boundOutput(`${entry.stderr ?? ''}${event.chunk}`)
          : entry.stderr,
    }))
  }

  public applySnapshot(snapshot: WorkspaceProjectCommandRunSnapshot): boolean {
    if (snapshot.sequence <= (this.sequences.get(snapshot.runId) ?? -1)) return false
    this.sequences.set(snapshot.runId, snapshot.sequence)
    this.updateEntry(snapshot.sessionId, snapshot.runId, (entry) => ({
      ...entry,
      stdout: boundOutput(snapshot.stdout),
      stderr: boundOutput(snapshot.stderr),
      shell: snapshot.shell,
    }))
    return true
  }

  public settle(
    sessionId: string,
    runId: string,
    update: (entry: ChatCommandConsoleEntry) => ChatCommandConsoleEntry
  ): void {
    const current = this.getSessionState(sessionId)
    let changed = false
    const entries = current.entries.map((entry) => {
      if (entry.block.toolCallId !== runId) return entry
      changed = true
      return update(entry)
    })
    this.runSessionIds.delete(runId)
    if (!changed) return

    this.publish(sessionId, {
      entries,
      runningRunId: current.runningRunId === runId ? null : current.runningRunId,
    })
  }

  private updateEntry(
    sessionId: string,
    runId: string,
    update: (entry: ChatCommandConsoleEntry) => ChatCommandConsoleEntry
  ): void {
    const current = this.getSessionState(sessionId)
    let changed = false
    const entries = current.entries.map((entry) => {
      if (entry.block.toolCallId !== runId) return entry
      changed = true
      return update(entry)
    })
    if (!changed) return
    this.publish(sessionId, { ...current, entries })
  }

  private publish(sessionId: string, state: ChatCommandConsoleSessionState): void {
    this.sessionStates.set(sessionId, state)
    for (const listener of this.listeners) listener()
  }
}

export {
  ChatCommandConsoleStateStore,
  EmptyChatCommandConsoleSessionState,
  commandOutputDisplayLimit,
}
export type { ChatCommandConsoleEntry, ChatCommandConsoleSessionState }
