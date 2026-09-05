import type { ChatStreamSnapshotItem } from '@velaros-ai/agent/protocol'

import {
  type ChatStreamRecoveryCheckpoint,
  readChatStreamRecoveryCheckpoint,
} from '@shared/conversation/ChatStreamRecoveryCheckpoint'

interface TextFragment {
  sequence: number
  length: number
  offset: number
}

/** Pacer 适配层的实际投影游标；只追踪消费位置，不保存第二份会话内容。 */
export class ChatStreamProjectionCheckpoint {
  private sequence: number
  private readonly applied: Set<number>
  private readonly partial: Map<number, number>
  private readonly fragments = new Map<string, TextFragment[]>()

  constructor(checkpoint?: ChatStreamRecoveryCheckpoint) {
    const restored = readChatStreamRecoveryCheckpoint(checkpoint)
    this.sequence = restored.sequence
    this.applied = new Set(restored.appliedSequences)
    this.partial = new Map(restored.partialText.map((entry) => [entry.sequence, entry.offset]))
  }

  public snapshot(): ChatStreamRecoveryCheckpoint {
    return {
      version: 1,
      sequence: this.sequence,
      appliedSequences: [...this.applied].sort((a, b) => a - b),
      partialText: [...this.partial].map(([sequence, offset]) => ({ sequence, offset })),
    }
  }

  public isApplied(sequence: number): boolean {
    return sequence <= this.sequence || this.applied.has(sequence)
  }

  public offsetOf(sequence: number): number {
    return this.partial.get(sequence) ?? 0
  }

  public discardPendingFragments(): void {
    this.fragments.clear()
  }

  public registerText(key: string, sequence: number, text: string, prefixLength = 0): void {
    if (!Number.isSafeInteger(sequence) || sequence <= 0 || this.isApplied(sequence)) return
    const fragments = this.fragments.get(key) ?? []
    if (fragments.some((fragment) => fragment.sequence === sequence)) return
    const offset = Math.max(prefixLength, this.offsetOf(sequence))
    if (offset >= text.length) {
      this.complete(sequence)
      return
    }
    fragments.push({ sequence, length: text.length, offset })
    this.fragments.set(key, fragments)
  }

  public consumeText(key: string, characterCount: number): void {
    const fragments = this.fragments.get(key) ?? []
    let remaining = characterCount
    while (remaining > 0 && fragments.length > 0) {
      const fragment = fragments[0]
      const count = Math.min(remaining, fragment.length - fragment.offset)
      fragment.offset += count
      remaining -= count
      if (fragment.offset === fragment.length) {
        fragments.shift()
        this.complete(fragment.sequence)
      } else this.partial.set(fragment.sequence, fragment.offset)
    }
    if (!fragments.length) this.fragments.delete(key)
  }

  public complete(sequence: number): void {
    if (!Number.isSafeInteger(sequence) || sequence <= this.sequence) return
    this.applied.add(sequence)
    this.partial.delete(sequence)
    while (this.applied.delete(this.sequence + 1)) this.sequence += 1
  }

  /** 恢复时只切掉已经进入磁盘投影的文本前缀；结构事件按完整项确认。 */
  public remainingItem(item: ChatStreamSnapshotItem): ChatStreamSnapshotItem | null {
    if (this.isApplied(item.sequence)) return null
    const offset = this.offsetOf(item.sequence)
    if (item.kind === 'delta') return { ...item, text: item.text.slice(offset) }
    if (item.event.type === 'reasoning' && offset > 0)
      return {
        ...item,
        event: {
          ...item.event,
          payload: { ...item.event.payload, text: item.event.payload.text.slice(offset) },
        },
      }
    return item
  }
}
