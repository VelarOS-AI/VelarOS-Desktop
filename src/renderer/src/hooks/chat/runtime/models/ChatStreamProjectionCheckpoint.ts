import type { ChatStreamSnapshotItem } from '@velaros/ipc/protocol'

import {
  type ChatStreamRecoveryCheckpoint,
  readChatStreamRecoveryCheckpoint,
} from '@shared/conversation/ChatStreamRecoveryCheckpoint'

/**
 * 实际投影进会话的游标：哪些序号已经写进会话、随会话快照一起落盘。只追踪消费位置，不保存第二份
 * 会话内容；主进程按它确认并裁剪恢复日志。
 */
export class ChatStreamProjectionCheckpoint {
  private sequence: number
  private readonly applied: Set<number>

  constructor(checkpoint?: ChatStreamRecoveryCheckpoint) {
    const restored = readChatStreamRecoveryCheckpoint(checkpoint)
    this.sequence = restored.sequence
    this.applied = new Set(restored.appliedSequences)
  }

  public snapshot(): ChatStreamRecoveryCheckpoint {
    return {
      version: 1,
      sequence: this.sequence,
      appliedSequences: [...this.applied].sort((a, b) => a - b),
      partialText: [],
    }
  }

  public isApplied(sequence: number): boolean {
    return sequence <= this.sequence || this.applied.has(sequence)
  }

  public complete(sequence: number): void {
    if (!Number.isSafeInteger(sequence) || sequence <= this.sequence) return
    this.applied.add(sequence)
    while (this.applied.delete(this.sequence + 1)) this.sequence += 1
  }

  /** 恢复时跳过已经进入磁盘投影的项。 */
  public remainingItem(item: ChatStreamSnapshotItem): Nullable<ChatStreamSnapshotItem> {
    return this.isApplied(item.sequence) ? null : item
  }
}
