import type { SessionLineageContext } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty, isNumber } from '@velaros-ai/core'

import type { ChatSession, QueuedChatSubmission } from '@hooks/chat/runtime/models/chatTypes'

export const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'

export function buildSessionLineageContext(
  session: ChatSession,
  overrides: {
    activeCheckpointId?: LooseOptional<string>
    cutoffTimestamp?: LooseOptional<number>
  } = {}
): SessionLineageContext {
  const activeCheckpointId = overrides.activeCheckpointId
  const activeCheckpoint = activeCheckpointId
    ? session.checkpoints.checkpoints.find((checkpoint) => checkpoint.id === activeCheckpointId)
    : null
  const cutoffTimestamp = isNumber(overrides.cutoffTimestamp)
    ? overrides.cutoffTimestamp
    : activeCheckpoint?.cutoffTimestamp

  return {
    sessionId: session.id,
    activeBranchId: session.activeBranchId,
    visibleBranchIds: [session.activeBranchId],
    activeCheckpointId,
    cutoffTimestamp,
  }
}

export function normalizeManualSessionTitle(title: string): Nullable<string> {
  const normalized = title.replace(/\s+/g, ' ').trim()
  return isBlank(normalized) ? null : normalized
}

export function removeQueuedSubmission(
  queue: Record<string, QueuedChatSubmission[]>,
  sessionId: string,
  queuedId: string
): Record<string, QueuedChatSubmission[]> {
  const existing = queue[sessionId]
  if (!existing?.length) return queue

  const nextQueue = existing.filter((item) => item.id !== queuedId)
  const nextBySession = { ...queue }

  if (!isEmpty(nextQueue)) {
    nextBySession[sessionId] = nextQueue
  } else {
    delete nextBySession[sessionId]
  }

  return nextBySession
}

/** 投递未准入时恢复原队列项，暂停自动重试，保留附件与原始提交。 */
export function restoreUnacceptedQueuedSubmission(
  queue: Record<string, QueuedChatSubmission[]>,
  queued: QueuedChatSubmission
): Record<string, QueuedChatSubmission[]> {
  return { ...queue, [queued.sessionId]: [
    { ...queued, message: { ...queued.message, guidanceStatus: 'paused' } },
    ...(queue[queued.sessionId] ?? []).filter((entry) => entry.id !== queued.id),
  ] }
}

/** 用户显式发送并获准入后，继续该会话保留的队列。 */
export function resumeQueuedSubmissionsForSession(
  queue: Record<string, QueuedChatSubmission[]>,
  sessionId: string
): Record<string, QueuedChatSubmission[]> {
  const entries = queue[sessionId]
  if (!entries?.some((entry) => entry.message.guidanceStatus === 'paused')) return queue
  return { ...queue, [sessionId]: entries.map((entry) => entry.message.guidanceStatus === 'paused'
    ? { ...entry, message: { ...entry.message, guidanceStatus: 'pending' } } : entry) }
}
