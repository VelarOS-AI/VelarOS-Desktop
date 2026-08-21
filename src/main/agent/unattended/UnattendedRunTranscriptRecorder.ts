/**
 * **无人值守运行**的 transcript 累加器（定时任务 / 建议任务修复共用；曾叫
 * `scheduler/ScheduledTaskTranscriptRecorder`，2026-08-06 正名并搬家到 `agent/unattended/`）。
 *
 * 区块形状仍复用 `ScheduledTaskTranscriptBlock` 契约——那是 renderer 侧回放面的既有形状，
 * 与本类的归属无关。
 *
 * 旁路监听一次执行的 {@link AgentEvent} 流，累积成扁平的 transcript 区块：
 *  - text-delta      → 追加到当前 text 区块（连续 delta 合并为一段）。
 *  - reasoning-delta → 追加到当前 thinking 区块（按 reasoning id 合并）。
 *  - tool-start      → 新建一个 tool 区块。
 *  - tool-done       → 回填对应 tool 区块的 result/error。
 *
 * 纯内存、无 IO、无 React，便于单测。failsafe：未知/无关事件忽略；序列化失败兜底为占位串。
 */
import type { AgentEvent } from '@velaros-ai/agent/protocol'
import { isEmpty, isString } from '@velaros-ai/core'

import { type ScheduledTaskTranscriptBlock } from '@velaros/ipc'

/** 序列化工具结果为字符串，避免大对象/不可序列化值进入 transcript。 */
function serializeToolResult(result: unknown): Nullable<string> {
  if (result === null || result === undefined) return null
  if (isString(result)) return result
  try {
    return JSON.stringify(result)
  } catch {
    // arch-guard:silent-catch-ok 不可序列化结果用占位文本入账，属有界降级
    return '[unserializable result]'
  }
}

export class UnattendedRunTranscriptRecorder {
  private readonly blocks: ScheduledTaskTranscriptBlock[] = []
  /** 当前累积中的文本区块索引；遇到非文本事件后置空，形成新段。 */
  private activeTextIndex: Nullable<number> = null
  /** 当前累积中的思考区块的 reasoning id；id 变化则开新段。 */
  private activeReasoningId: Nullable<string> = null
  private activeReasoningIndex: Nullable<number> = null
  /** toolCallId → 区块索引，用于 tool-done 回填。 */
  private readonly toolIndexById = new Map<string, number>()

  /** 处理一条 agent 事件。 */
  public handle(event: AgentEvent): void {
    switch (event.type) {
      case 'text-delta': {
        if (isEmpty(event.text)) return
        if (this.activeTextIndex === null) {
          this.activeTextIndex = this.blocks.length
          this.blocks.push({ kind: 'text', text: event.text })
        } else {
          const block = this.blocks[this.activeTextIndex]
          if (block?.kind === 'text') block.text += event.text
        }
        // 文本流期间思考段已结束。
        this.activeReasoningId = null
        this.activeReasoningIndex = null
        return
      }
      case 'reasoning-delta': {
        if (isEmpty(event.text)) return
        if (this.activeReasoningId === event.id && this.activeReasoningIndex !== null) {
          const block = this.blocks[this.activeReasoningIndex]
          if (block?.kind === 'thinking') block.text += event.text
        } else {
          this.activeReasoningId = event.id
          this.activeReasoningIndex = this.blocks.length
          this.blocks.push({ kind: 'thinking', text: event.text })
        }
        this.activeTextIndex = null
        return
      }
      case 'tool-start': {
        this.toolIndexById.set(event.toolCallId, this.blocks.length)
        this.blocks.push({
          kind: 'tool',
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          args: event.args,
        })
        this.activeTextIndex = null
        this.activeReasoningId = null
        this.activeReasoningIndex = null
        return
      }
      case 'tool-done': {
        const index = this.toolIndexById.get(event.toolCallId)
        if (index === undefined) return
        const block = this.blocks[index]
        if (block?.kind !== 'tool') return
        block.result = serializeToolResult(event.result)
        block.error = event.error ?? null
        return
      }
      default:
        // turn-context / assistant-raw / worker-thread / runtime / notice：transcript 不记录。
        return
    }
  }

  /** 导出累积的区块（拷贝，调用方不应再改内部状态）。 */
  public getBlocks(): ScheduledTaskTranscriptBlock[] {
    return this.blocks.map((block) => ({ ...block }))
  }
}
