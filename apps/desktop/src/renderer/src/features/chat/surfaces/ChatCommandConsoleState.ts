import type { ToolCallBlock } from '@velaros-ai/agent/protocol'
import type {
  ProjectBackgroundProcessInfo,
  ProjectCommandResult,
} from '@velaros-ai/project/contracts'
import type { SystemBackgroundTaskRecord } from '@velaros-ai/system/contracts'

import type { WorkspaceProjectCommandOutputEvent } from '@velaros/ipc'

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

  constructor(private readonly historyLimit: number) {}

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public getSessionState(sessionId: string): ChatCommandConsoleSessionState {
    return this.sessionStates.get(sessionId) ?? EmptyChatCommandConsoleSessionState
  }

  public begin(sessionId: string, runId: string, entry: ChatCommandConsoleEntry): boolean {
    const current = this.getSessionState(sessionId)
    if (current.runningRunId) return false

    this.runSessionIds.set(runId, sessionId)
    this.publish(sessionId, {
      entries: [...current.entries, entry].slice(-this.historyLimit),
      runningRunId: runId,
    })
    return true
  }

  public appendOutput(event: WorkspaceProjectCommandOutputEvent): void {
    if (event.closed || !event.chunk || event.stream === 'system') return

    const sessionId = this.runSessionIds.get(event.runId)
    if (!sessionId) return

    this.updateEntry(sessionId, event.runId, (entry) => ({
      ...entry,
      stdout: event.stream === 'stdout' ? `${entry.stdout ?? ''}${event.chunk}` : entry.stdout,
      stderr: event.stream === 'stderr' ? `${entry.stderr ?? ''}${event.chunk}` : entry.stderr,
    }))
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

export { ChatCommandConsoleStateStore, EmptyChatCommandConsoleSessionState }
export type { ChatCommandConsoleEntry, ChatCommandConsoleSessionState }
