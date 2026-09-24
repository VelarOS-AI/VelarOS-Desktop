import type { ChatStreamEvent } from '../index'

import { type ChatStreamProtocol, chatStreamProtocol } from './ChatStreamProtocol'
import type {
  ChatStreamLifecyclePhase,
  ChatStreamLogEntry,
  ChatStreamTerminationReason,
} from './types'

/**
 * 渲染进程消费侧：IPC 流生命周期、`applied sequence` 去重、后台待处理队列。
 * 不存快照日志（主进程侧由 `StreamRecoveryStore` 负责）。
 */
export class ChatStreamConsumer {
  readonly sessionId: string

  private phase: ChatStreamLifecyclePhase
  private terminationReason: Nullable<ChatStreamTerminationReason> = null
  private appliedSequence = 0
  private pendingEntries: ChatStreamLogEntry[] = []
  private readonly protocol: ChatStreamProtocol

  constructor(
    sessionId: string,
    options: { initialPhase?: ChatStreamLifecyclePhase; protocol?: ChatStreamProtocol } = {}
  ) {
    this.sessionId = sessionId
    this.phase = options.initialPhase ?? 'idle'
    this.protocol = options.protocol ?? chatStreamProtocol
  }

  get lifecyclePhase(): ChatStreamLifecyclePhase {
    return this.phase
  }

  get isActive(): boolean {
    return this.phase === 'streaming'
  }

  get wasUserAborted(): boolean {
    return this.terminationReason === 'user_abort'
  }

  /** 断线重连后是否还可能恢复本会话的流式界面。 */
  get mayRecoverFromDisconnect(): boolean {
    return !this.wasUserAborted && this.phase !== 'terminal'
  }

  get latestAppliedSequence(): number {
    return this.appliedSequence
  }

  public activate(): void {
    if (this.wasUserAborted) return

    this.phase = 'streaming'
  }

  public prepareForStreamStart(): void {
    this.pendingEntries = []
    this.appliedSequence = 0
    this.phase = 'streaming'
    this.terminationReason = null
  }

  public markUserAborted(): void {
    this.phase = 'terminal'
    this.terminationReason = 'user_abort'
  }

  public markTerminal(
    reason: Exclude<ChatStreamTerminationReason, 'user_abort'> = 'completed'
  ): void {
    if (this.wasUserAborted) return

    this.phase = 'terminal'
    this.terminationReason = reason
  }

  public resetToIdle(): void {
    this.phase = 'idle'
    this.pendingEntries = []
    this.terminationReason = null
  }

  public acceptAppliedSequence(sequence?: number): boolean {
    if (!Number.isFinite(sequence)) return true

    const next = Math.floor(sequence as number)
    if (next <= this.appliedSequence) return false

    this.appliedSequence = next
    return true
  }

  public enqueuePendingEvent(sequence: number, event: ChatStreamEvent): void {
    this.pendingEntries.push({ kind: 'event', sequence, event })
    if (this.protocol.isTerminalEvent(event)) {
      this.markTerminal(event.type === 'error' ? 'failed' : 'completed')
    }
  }

  public drainPending(): ChatStreamLogEntry[] {
    const pending = this.pendingEntries
    this.pendingEntries = []
    return pending
  }
}
