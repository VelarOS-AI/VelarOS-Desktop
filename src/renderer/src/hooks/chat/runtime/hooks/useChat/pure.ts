import {
  analyzeAutoMemoryValue,
  shouldTriggerAutoMemoryExtraction,
} from '@velaros/core/memory/autoMemoryHeuristics'

import type {
  ChatMessage,
  MemoryBackgroundJobFinishedEvent,
  MemoryCreateFromChatQaInput,
  MemorySaveCardBlock,
} from '@shared/types'
import type { ChatSession, QueuedChatSubmission } from '@hooks/chat/runtime/models/chatTypes'

export const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'

export const EmptyQueuedSubmissions: QueuedChatSubmission[] = []

interface AutoMemoryRequestPlan {
  key: string
  input: MemoryCreateFromChatQaInput
}

export interface LatestRunCompactionBoundary {
  latestRunId: string
  latestTurnId: string
  sourceMessages: ChatMessage[]
  sourceMessageCount: number
  sourceLastMessageId: Nullable<string>
  sourceLastMessageTimestamp: Nullable<number>
}

export function normalizeManualSessionTitle(title: string): Nullable<string> {
  const normalized = title.replace(/\s+/g, ' ').trim()
  return normalized.isBlank ? null : normalized
}

export function applyGeneratedContextTitle(
  session: ChatSession,
  generatedTitle: Nullable<string>
): ChatSession {
  if (session.titleManuallyEdited || !isString(generatedTitle)) {
    return session
  }

  const normalized = normalizeManualSessionTitle(generatedTitle)
  if (!normalized || normalized === session.title) {
    return session
  }

  return {
    ...session,
    title: normalized,
    updatedAt: Date.now(),
  }
}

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

export function buildMemorySaveCardBlock(
  event: MemoryBackgroundJobFinishedEvent
): Nullable<MemorySaveCardBlock> {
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

export function buildAutoMemoryRequestPlan(session: ChatSession): Nullable<AutoMemoryRequestPlan> {
  if (!session.autoMemoryEnabled) {
    return null
  }

  if (session.runtime.status !== 'completed' || session.isStreaming) {
    return null
  }

  const markerByMessageId = new Map(
    session.messageRunMarkers.map((marker) => [marker.messageId, marker])
  )
  const assistantIndex = findLastMessageIndex(session.messages, (message) => {
    if (message.role !== 'assistant') {
      return false
    }

    const marker = markerByMessageId.get(message.id)
    return marker?.status === 'completed'
  })
  if (assistantIndex < 0) {
    return null
  }

  const assistantMessage = session.messages[assistantIndex]
  if (!assistantMessage || shouldSkipAssistantForAutoMemory(assistantMessage)) {
    return null
  }

  const userMessage = findPreviousUserMessage(session.messages, assistantIndex)
  if (!userMessage) {
    return null
  }

  const question = getMessagePlainText(userMessage)
  const answer = getMessagePlainText(assistantMessage)
  if (question.isBlank || answer.isBlank) {
    return null
  }

  const valueAnalysis = analyzeAutoMemoryValue(question, answer)
  if (
    valueAnalysis.skipReason === 'explicit-no-memory' ||
    valueAnalysis.skipReason === 'sensitive-secret'
  ) {
    return null
  }

  const conversationTurnCount = countCompletedQaTurns(
    session.messages.slice(0, assistantIndex + 1),
    markerByMessageId
  )
  if (!shouldTriggerAutoMemoryExtraction(valueAnalysis, conversationTurnCount)) {
    return null
  }

  return {
    key: `${session.id}:${assistantMessage.id}`,
    input: {
      sessionId: session.id,
      userMessageId: userMessage.id,
      assistantMessageId: assistantMessage.id,
      question,
      answer,
      trigger: 'model',
      conversationMessageCount: session.messages.length,
      conversationTurnCount,
    },
  }
}

export function resolveLatestRunCompactionBoundary(
  messages: ChatMessage[]
): Nullable<LatestRunCompactionBoundary> {
  const latestUserIndex = findLastMessageIndex(
    messages,
    (message) => message.role === 'user' && message.guidanceStatus !== 'pending'
  )
  if (latestUserIndex < 0) {
    return null
  }

  const latestUser = messages[latestUserIndex]
  if (!isNonBlankString(latestUser.runId) || !isNonBlankString(latestUser.turnId)) {
    return null
  }

  const latestRunId = latestUser.runId
  const latestTurnId = latestUser.turnId
  const latestRunStartIndex = messages.findIndex(
    (message) => message.runId === latestRunId && message.turnId === latestTurnId
  )
  if (latestRunStartIndex <= 0) {
    return null
  }

  const sourceMessages = messages.slice(0, latestRunStartIndex)
  const sourceLastMessage = sourceMessages.last

  return {
    latestRunId,
    latestTurnId,
    sourceMessages,
    sourceMessageCount: sourceMessages.length,
    sourceLastMessageId: toNullable(sourceLastMessage?.id),
    sourceLastMessageTimestamp: toNullable(sourceLastMessage?.timestamp),
  }
}

function findLastMessageIndex(
  messages: ChatMessage[],
  predicate: (message: ChatMessage) => boolean
): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (predicate(messages[index])) {
      return index
    }
  }

  return -1
}

function findPreviousUserMessage(
  messages: ChatMessage[],
  beforeIndex: number
): Nullable<ChatMessage> {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role === 'user' && message.guidanceStatus !== 'pending') {
      return message
    }
  }

  return null
}

function getMessagePlainText(message: ChatMessage): string {
  return message.blocks
    .filter(
      (block): block is Extract<ChatMessage['blocks'][number], { type: 'text' }> =>
        block.type === 'text'
    )
    .map((block) => block.text.trim())
    .filter((text) => !text.isBlank)
    .join('\n\n')
}

function shouldSkipAssistantForAutoMemory(message: ChatMessage): boolean {
  return message.blocks.some(
    (block) =>
      block.type === 'memory-save-card' ||
      (block.type === 'tool-call' && block.toolName === 'save_memory' && !block.error)
  )
}

function countCompletedQaTurns(
  messages: ChatMessage[],
  markerByMessageId: Map<string, ChatSession['messageRunMarkers'][number]>
): number {
  let completedTurns = 0
  let hasUserSinceLastAssistant = false

  for (const message of messages) {
    if (message.role === 'user' && message.guidanceStatus !== 'pending') {
      hasUserSinceLastAssistant = true
      continue
    }

    if (message.role !== 'assistant' || !hasUserSinceLastAssistant) {
      continue
    }

    const marker = markerByMessageId.get(message.id)
    if (marker?.status !== 'completed') {
      continue
    }

    completedTurns += 1
    hasUserSinceLastAssistant = false
  }

  return completedTurns
}
