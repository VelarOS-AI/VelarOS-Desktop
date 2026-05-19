import type { MemoryBackgroundJobFinishedEvent, MemorySaveCardBlock } from '@shared/types'
import type { QueuedChatSubmission } from '@hooks/chat/runtime/models/chatTypes'

export const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'

export const EmptyQueuedSubmissions: QueuedChatSubmission[] = []

export function removeQueuedSubmission(
  queue: Record<string, QueuedChatSubmission[]>,
  sessionId: string,
  queuedId: string
): Record<string, QueuedChatSubmission[]> {
  const existing = queue[sessionId]
  if (!existing?.length) {
    return queue
  }

  const nextQueue = existing.filter((item) => item.id !== queuedId)
  const nextBySession = { ...queue }

  if (!nextQueue.isEmpty) {
    nextBySession[sessionId] = nextQueue
  } else {
    delete nextBySession[sessionId]
  }

  return nextBySession
}

export function buildMemorySaveCardBlock(event: MemoryBackgroundJobFinishedEvent): Nullable<MemorySaveCardBlock> {
  if (!event.ok || !event.memory) {
    return null
  }

  return {
    type: 'memory-save-card',
    jobId: event.jobId,
    trigger: event.trigger,
    savedAt: event.completedAt,
    memory: {
      id: event.memory.id,
      kind: event.memory.kind,
      title: event.memory.title,
      summary: event.memory.summary,
      source: event.memory.source,
      tags: event.memory.tags,
      updatedAt: event.memory.updatedAt,
    },
  }
}
