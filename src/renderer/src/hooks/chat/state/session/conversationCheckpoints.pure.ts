import { isBlank, last,toNullable, truncate } from '@velaros/core'

import type {
  ConversationCheckpoint,
  ConversationCheckpointTimeline,
} from '../../runtime/models/chatTypes'

/**
 * 线性回退使用的检查点队列。
 */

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

export function findCheckpoint(
  timeline: ConversationCheckpointTimeline,
  checkpointId: string
): Nullable<ConversationCheckpoint> {
  return toNullable(timeline.checkpoints.find((checkpoint) => checkpoint.id === checkpointId))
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

/** 删除单个检查点（如某次工作区快照丢失）。 */
export function removeCheckpoint(
  timeline: ConversationCheckpointTimeline,
  checkpointId: string
): ConversationCheckpointTimeline {
  const checkpoints = timeline.checkpoints.filter((checkpoint) => checkpoint.id !== checkpointId)
  return { checkpoints, activeCheckpointId: null }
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
