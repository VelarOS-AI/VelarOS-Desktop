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
