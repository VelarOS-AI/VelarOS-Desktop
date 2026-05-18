import type { ChatMessage, MemoryBackgroundJobFinishedEvent, MemorySaveCardBlock } from '@shared/types'
import type { ChatSession, QueuedChatSubmission } from '@hooks/chat/runtime/models/chatTypes'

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

export function readMessageText(message: ChatMessage): string {
  return message.blocks
    .map((block) => (block.type === 'text' ? block.text : ''))
    .filter((text) => !!text.trim())
    .join('\n\n')
}

export function hasMemorySaveCard(message: ChatMessage): boolean {
  return message.blocks.some((block) => block.type === 'memory-save-card')
}

export function collectCompletedAssistantMessageIds(sessions: ChatSession[]): Set<string> {
  const ids = new Set<string>()

  for (const session of sessions) {
    for (const marker of session.messageRunMarkers) {
      if (marker.status === 'completed') {
        ids.add(marker.messageId)
      }
    }
  }

  return ids
}

export function findQuestionForAssistant(messages: ChatMessage[], assistantIndex: number): Nullable<ChatMessage> {
  for (let index = assistantIndex - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user') {
      return message
    }
  }

  return null
}
