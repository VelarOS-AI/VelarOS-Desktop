import type { ChatStreamSnapshotItem } from '@velaros-ai/agent/protocol'

import {
  type ChatStreamRecoveryCheckpoint,
  readChatStreamRecoveryCheckpoint,
} from '@shared/conversation/ChatStreamRecoveryCheckpoint'

/** 每个会话共用一个入口；实时事件与恢复快照按原始序号合流后再进入投影。 */
export class ChatStreamIngressOrder {
  private sequence = 0
  private readonly pending = new Map<number, ChatStreamSnapshotItem>()
  private readonly applied = new Set<number>()

  constructor(checkpoint?: ChatStreamRecoveryCheckpoint) {
    this.reset(checkpoint)
  }

  /** 仅表示已经交给投影的连续入口位置，不能用作磁盘恢复确认。 */
  public get latestContiguousSequence(): number {
    return this.sequence
  }

  public reset(checkpoint?: ChatStreamRecoveryCheckpoint): void {
    const restored = readChatStreamRecoveryCheckpoint(checkpoint)
    this.sequence = restored.sequence
    this.pending.clear()
    this.applied.clear()
    for (const sequence of restored.appliedSequences) this.applied.add(sequence)
    this.advanceApplied()
  }

  public ingest(item: ChatStreamSnapshotItem): ChatStreamSnapshotItem[] {
    if (
      !Number.isSafeInteger(item.sequence) ||
      item.sequence <= this.sequence ||
      this.applied.has(item.sequence) ||
      this.pending.has(item.sequence)
    ) {
      return []
    }

    // 已交付序号由连续游标去重；尚未交付序号只在 pending 中保留一份。
    this.pending.set(item.sequence, item)
    const ready: ChatStreamSnapshotItem[] = []
    while (true) {
      this.advanceApplied()
      const next = this.pending.get(this.sequence + 1)
      if (!next) return ready
      this.pending.delete(next.sequence)
      this.sequence = next.sequence
      ready.push(next)
    }
  }

  private advanceApplied(): void {
    while (this.applied.delete(this.sequence + 1)) this.sequence += 1
  }
}
