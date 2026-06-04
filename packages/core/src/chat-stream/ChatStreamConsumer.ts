import type { ChatStreamEvent } from '../types'

import { chatStreamProtocol, type ChatStreamProtocol } from './ChatStreamProtocol'
import type { ChatStreamLifecyclePhase, ChatStreamLogEntry } from './types'

/**
 * Renderer 消费侧：IPC 流 lifecycle、applied sequence dedupe、后台 pending 队列。
 * 不存 snapshot log（main 侧 {@link ChatStreamSessionLog} 负责）。
 */
export class ChatStreamConsumer {
  readonly sessionId: string

  private phase: ChatStreamLifecyclePhase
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

  get latestAppliedSequence(): number {
    return this.appliedSequence
  }

  activate(): void {
    this.phase = 'streaming'
  }

  prepareForStreamStart(): void {
    this.pendingEntries = []
    this.appliedSequence = 0
    this.phase = 'streaming'
  }

  markTerminal(): void {
    this.phase = 'terminal'
  }

  resetToIdle(): void {
    this.phase = 'idle'
    this.pendingEntries = []
  }

  acceptAppliedSequence(sequence?: number): boolean {
    if (!Number.isFinite(sequence)) {
      return true
    }

    const next = Math.floor(sequence as number)
    if (next <= this.appliedSequence) {
      return false
    }

    this.appliedSequence = next
    return true
  }

  enqueuePendingDelta(sequence: number, text: string): void {
    this.pendingEntries.push({ kind: 'delta', sequence, text })
  }

  enqueuePendingEvent(sequence: number, event: ChatStreamEvent): void {
    this.pendingEntries.push({ kind: 'event', sequence, event })
    if (this.protocol.isTerminalEvent(event)) {
      this.markTerminal()
    }
  }

  drainPending(): ChatStreamLogEntry[] {
    const pending = this.pendingEntries
    this.pendingEntries = []
    return pending
  }
}
