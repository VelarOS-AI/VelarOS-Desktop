import type { ChatMessage } from '@shared/types'

import type {
  ConversationCheckpoint,
  ConversationCheckpointTimeline,
} from '../../runtime/models/chatTypes'

/**
 * 会话级时间旅行的纯逻辑层：维护检查点时间线与「前进/后退」游标。
 *
 * 设计为非破坏式——后退到某检查点不丢弃后续检查点（仍可前进/重做）；只有当用户在「过去某点」
 * 发出新消息时才 fork（丢弃该点之后的分支）。检查点本身轻量（仅记录消息边界 + 工作区快照引用），
 * 不复制 transcript。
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
  if (normalized.isBlank) {
    return `检查点 · ${new Date(createdAt).toLocaleTimeString()}`
  }
  return normalized.truncate(CheckpointLabelMaxChars)
}

/** 当前活动检查点在数组中的下标；停在头部时返回 checkpoints.length。 */
export function activeCheckpointIndex(timeline: ConversationCheckpointTimeline): number {
  if (!isPresent(timeline.activeCheckpointId)) {
    return timeline.checkpoints.length
  }
  const index = timeline.checkpoints.findIndex(
    (checkpoint) => checkpoint.id === timeline.activeCheckpointId
  )
  return index < 0 ? timeline.checkpoints.length : index
}

export function findCheckpoint(
  timeline: ConversationCheckpointTimeline,
  checkpointId: string
): Nullable<ConversationCheckpoint> {
  return toNullable(timeline.checkpoints.find((checkpoint) => checkpoint.id === checkpointId))
}

/**
 * 时间旅行到某检查点时，应回填到组合器的用户消息。
 *
 * 检查点在发送前捕获，`messageCount` 为该回合用户消息追加前的边界；对应提示词位于
 * `headMessages[messageCount]`。
 */
export function resolveCheckpointComposerUserMessage(
  headMessages: readonly ChatMessage[],
  checkpoint: ConversationCheckpoint
): Nullable<ChatMessage> {
  const candidate = headMessages[checkpoint.messageCount]
  return candidate?.role === 'user' ? candidate : null
}

export function isTimeTraveling(timeline: ConversationCheckpointTimeline): boolean {
  return isPresent(timeline.activeCheckpointId)
}

/**
 * 持久化恢复时的防御：无 headSnapshot 时不应处于时间旅行游标，否则无法回到头部。
 */
export function reconcileCheckpointTimelineWithHead(
  timeline: ConversationCheckpointTimeline,
  headSnapshot: Nullable<{ messages: unknown[] }>
): ConversationCheckpointTimeline {
  if (headSnapshot === null && isPresent(timeline.activeCheckpointId)) {
    return { ...timeline, activeCheckpointId: null }
  }
  return timeline
}

export function canStepBack(timeline: ConversationCheckpointTimeline): boolean {
  return activeCheckpointIndex(timeline) > 0 && !timeline.checkpoints.isEmpty
}

export function canStepForward(timeline: ConversationCheckpointTimeline): boolean {
  return isPresent(timeline.activeCheckpointId)
}

export interface AppendCheckpointResult {
  timeline: ConversationCheckpointTimeline
  /** 因超出保留上限被淘汰的检查点（调用方据此清理其工作区快照）。 */
  evicted: ConversationCheckpoint[]
}

/**
 * 追加一个新检查点（捕获自最新回合前），游标回到头部；超出上限淘汰最旧的。
 */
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

export interface StepResult {
  timeline: ConversationCheckpointTimeline
  /** 跳转目标检查点；null 表示回到「活动头部」（最新状态）。 */
  target: Nullable<ConversationCheckpoint>
}

/** 跳转到指定检查点（开始/继续时间旅行）。 */
export function jumpToCheckpoint(
  timeline: ConversationCheckpointTimeline,
  checkpointId: string
): Nullable<StepResult> {
  const target = findCheckpoint(timeline, checkpointId)
  if (!isPresent(target)) {
    return null
  }
  return {
    timeline: { ...timeline, activeCheckpointId: checkpointId },
    target,
  }
}

/** 后退一格（更早的检查点）。 */
export function stepBack(timeline: ConversationCheckpointTimeline): Nullable<StepResult> {
  if (!canStepBack(timeline)) {
    return null
  }
  const target = timeline.checkpoints[activeCheckpointIndex(timeline) - 1]
  return {
    timeline: { ...timeline, activeCheckpointId: target.id },
    target,
  }
}

/**
 * 前进一格（更晚的检查点）；越过最后一个检查点即回到「活动头部」（清空游标）。
 */
export function stepForward(timeline: ConversationCheckpointTimeline): Nullable<StepResult> {
  if (!canStepForward(timeline)) {
    return null
  }
  const nextIndex = activeCheckpointIndex(timeline) + 1
  if (nextIndex >= timeline.checkpoints.length) {
    return {
      timeline: { ...timeline, activeCheckpointId: null },
      target: null,
    }
  }
  const target = timeline.checkpoints[nextIndex]
  return {
    timeline: { ...timeline, activeCheckpointId: target.id },
    target,
  }
}

export interface ForkResult {
  timeline: ConversationCheckpointTimeline
  /** 因 fork 被丢弃的「未来分支」检查点（调用方据此清理其工作区快照）。 */
  evicted: ConversationCheckpoint[]
}

/**
 * 在某检查点处 fork：丢弃该检查点之后的全部检查点并清空游标。
 *
 * 当用户在「过去某检查点」发出新消息时调用——选择了一条新分支，旧的未来不再保留。
 * 若 `checkpointId` 为 null（已在头部），原样返回。
 */
export function forkAtCheckpoint(
  timeline: ConversationCheckpointTimeline,
  checkpointId: Nullable<string>
): ForkResult {
  if (!isPresent(checkpointId)) {
    return { timeline: { ...timeline, activeCheckpointId: null }, evicted: [] }
  }
  const index = timeline.checkpoints.findIndex((checkpoint) => checkpoint.id === checkpointId)
  if (index < 0) {
    return { timeline: { ...timeline, activeCheckpointId: null }, evicted: [] }
  }
  const kept = timeline.checkpoints.slice(0, index + 1)
  const evicted = timeline.checkpoints.slice(index + 1)
  return {
    timeline: { checkpoints: kept, activeCheckpointId: null },
    evicted,
  }
}

/** 删除单个检查点（如某次工作区快照丢失），并在删的是活动检查点时清空游标。 */
export function removeCheckpoint(
  timeline: ConversationCheckpointTimeline,
  checkpointId: string
): ConversationCheckpointTimeline {
  const checkpoints = timeline.checkpoints.filter((checkpoint) => checkpoint.id !== checkpointId)
  const activeCheckpointId =
    timeline.activeCheckpointId === checkpointId ? null : timeline.activeCheckpointId
  return { checkpoints, activeCheckpointId }
}

export function advanceLatestCheckpointToMessageBoundary(
  timeline: ConversationCheckpointTimeline,
  input: { messageCount: number; cutoffTimestamp: number }
): ConversationCheckpointTimeline {
  const latestCheckpoint = timeline.checkpoints.last
  if (!latestCheckpoint) {
    return timeline
  }

  const messageCount = Math.max(0, Math.floor(input.messageCount))
  const cutoffTimestamp = Math.max(latestCheckpoint.cutoffTimestamp, input.cutoffTimestamp)
  if (
    latestCheckpoint.messageCount >= messageCount &&
    latestCheckpoint.cutoffTimestamp >= cutoffTimestamp
  ) {
    return timeline
  }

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
