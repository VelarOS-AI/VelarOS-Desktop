import type { ChatStreamEvent, ChatStreamSnapshotItem } from '../types'

import { isTerminalChatStreamEvent } from './chatStreamEvents'

/**
 * 渲染进程消费侧：流生命周期、已接收序号去重、后台待处理队列。
 * 已接收不代表已经投影；磁盘恢复确认由 ChatStreamProjectionCheckpoint 记录。
 * 不存快照日志（主进程侧由 `StreamRecoveryStore` 负责）。
 */
export class ChatStreamConsumer {
  private phase: 'idle' | 'streaming' | 'terminal' = 'idle'
  private userAborted = false
  private acceptedSequence = 0
  private pendingEntries: ChatStreamSnapshotItem[] = []

  get isActive(): boolean {
    return this.phase === 'streaming'
  }

  get hasPending(): boolean {
    return this.pendingEntries.length > 0
  }

  get wasUserAborted(): boolean {
    return this.userAborted
  }

  /** 断线重连后是否还可能恢复本会话的流式界面。 */
  get mayRecoverFromDisconnect(): boolean {
    return !this.wasUserAborted && this.phase !== 'terminal'
  }

  public activate(): void {
    if (this.wasUserAborted) return

    this.phase = 'streaming'
  }

  public prepareForStreamStart(): void {
    this.pendingEntries = []
    this.acceptedSequence = 0
    this.phase = 'streaming'
    this.userAborted = false
  }

  public markUserAborted(): void {
    this.phase = 'terminal'
    this.userAborted = true
  }

  public markTerminal(): void {
    this.phase = 'terminal'
  }

  public resetToIdle(): void {
    this.phase = 'idle'
    this.pendingEntries = []
    this.userAborted = false
  }

  /** 序号由入口合流器校验并排序；这里只去重，不确认投影。 */
  public acceptSequence(sequence: number): boolean {
    if (sequence <= this.acceptedSequence) return false

    this.acceptedSequence = sequence
    return true
  }

  public enqueuePendingEvent(sequence: number, event: ChatStreamEvent): void {
    this.pendingEntries.push({ kind: 'event', sequence, event })
    if (isTerminalChatStreamEvent(event)) this.markTerminal()
  }

  public drainPending(): ChatStreamSnapshotItem[] {
    const pending = this.pendingEntries
    this.pendingEntries = []
    return pending
  }
}
