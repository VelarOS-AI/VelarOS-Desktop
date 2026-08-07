import { isBlank, isPresent, last, truncate } from '@velaros-ai/core'

import type {
  ChatMessagePaging,
  ConversationCheckpoint,
  ConversationCheckpointTimeline,
} from '../../runtime/models/chatTypes'

/**
 * 线性回退使用的检查点队列。
 */

/**
 * 把「内存中 messages 的下标」换算成全量历史里的绝对下标。
 *
 * 长会话重启后 `messages` 只是磁盘全量的**尾窗**（`messagePaging.loadedFromIndex > 0`），而检查点
 * 边界记的是绝对下标。两把尺子直接相比会让长会话一个检查点都选不中（无声地不还原文件），
 * 顺带把「未来检查点」判成全部并删掉底层 ref。凡是要和检查点边界比较的下标，都必须先过这里。
 */
export function resolveAbsoluteMessageIndex(
  paging: LooseOptional<ChatMessagePaging>,
  relativeIndex: number
): number {
  return Math.max(0, paging?.loadedFromIndex ?? 0) + relativeIndex
}

/**
 * 回退选点用的捕获边界；**拿不准就返回 null**，调用方必须按「这个检查点不可用」处理。
 *
 * 两种拿不准：
 * ① 旧数据没有 `captureMessageCount`，只能回落到会被 run 推进的 `messageCount`——用它当捕获边界
 *    会把「本轮开工前的快照」判成属于下一轮，回退时多退一轮。
 * ② 更糟的是分页会话：`captureMessageCount` 之前的存量数据记的是**尾窗内的相对下标**，而回退
 *    比较的是绝对下标。相对值恒小于绝对值 → 全部落进「保留」→ `last()` 挑到的是回退点**之后**
 *    的快照，用户勾了「同时回退文件」会被还原到几轮之后的树，而正确的快照一个都不会被淘汰。
 *
 * 所以只有两种情形边界可信：带 `captureMessageCount`（新数据，绝对），或会话没有分页
 * （`loadedFromIndex === 0`，相对 === 绝对）。
 */
export function resolveCheckpointCaptureBoundary(
  checkpoint: ConversationCheckpoint,
  paging: LooseOptional<ChatMessagePaging>
): Nullable<number> {
  if (isPresent(checkpoint.captureMessageCount)) return checkpoint.captureMessageCount
  return (paging?.loadedFromIndex ?? 0) > 0 ? null : checkpoint.messageCount
}

/** 单个会话保留的检查点上限；超出时淘汰最旧的（其工作区快照交由调用方做底层清理）。 */
export const ConversationCheckpointMaxRetained = 80

/** 自动检查点标签的最大长度（取用户消息摘要）。 */
const CheckpointLabelMaxChars = 48

export function createCheckpointTimeline(): ConversationCheckpointTimeline {
  return { checkpoints: [], activeCheckpointId: null }
}

/** 从一段文本派生检查点标签（折叠空白、截断）；空文本回退到时间戳。 */
export function buildCheckpointLabel(summary: LooseOptional<string>, createdAt: number): string {
  const normalized = (summary ?? '').replace(/\s+/g, ' ').trim()
  if (isBlank(normalized)) return `检查点 · ${new Date(createdAt).toLocaleTimeString()}`
  return truncate(normalized, CheckpointLabelMaxChars)
}

export interface AppendCheckpointResult {
  timeline: ConversationCheckpointTimeline
  /** 因超出保留上限被淘汰的检查点（调用方据此清理其工作区快照）。 */
  evicted: ConversationCheckpoint[]
}

/** 追加一个新检查点（捕获自最新回合前）；超出上限淘汰最旧的。 */
export function appendCheckpoint(
  timeline: ConversationCheckpointTimeline,
  checkpoint: ConversationCheckpoint,
  maxRetained: number = ConversationCheckpointMaxRetained
): AppendCheckpointResult {
  const combined = [...timeline.checkpoints, checkpoint]
  const overflow = Math.max(0, combined.length - Math.max(1, maxRetained))
  const evicted = overflow > 0 ? combined.slice(0, overflow) : []
  const kept = overflow > 0 ? combined.slice(overflow) : combined
  return {
    timeline: { checkpoints: kept, activeCheckpointId: null },
    evicted,
  }
}

export function advanceLatestCheckpointToMessageBoundary(
  timeline: ConversationCheckpointTimeline,
  input: { messageCount: number; cutoffTimestamp: number }
): ConversationCheckpointTimeline {
  const latestCheckpoint = last(timeline.checkpoints)
  if (!latestCheckpoint) return timeline

  const messageCount = Math.max(0, Math.floor(input.messageCount))
  const cutoffTimestamp = Math.max(latestCheckpoint.cutoffTimestamp, input.cutoffTimestamp)
  if (
    latestCheckpoint.messageCount >= messageCount &&
    latestCheckpoint.cutoffTimestamp >= cutoffTimestamp
  ) return timeline

  return {
    ...timeline,
    checkpoints: timeline.checkpoints.map((checkpoint, index) =>
      index === timeline.checkpoints.length - 1
        ? {
            ...checkpoint,
            messageCount: Math.max(checkpoint.messageCount, messageCount),
            cutoffTimestamp,
          }
        : checkpoint
    ),
  }
}
