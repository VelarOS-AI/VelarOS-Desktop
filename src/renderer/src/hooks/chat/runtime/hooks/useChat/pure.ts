import {
  analyzeAutoMemorySafety,
  AutoMemoryExtractionWindowTurnCount,
  shouldTriggerAutoMemoryExtractionWindow,
} from '@velaros/core/memory/autoMemoryHeuristics'

import type {
  ChatMessage,
  MemoryBackgroundJobFinishedEvent,
  MemoryCreateFromChatQaInput,
  MemorySaveCardBlock,
} from '@velaros/core/types'
import type { ChatSession, QueuedChatSubmission } from '@hooks/chat/runtime/models/chatTypes'

export const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'

export const EmptyQueuedSubmissions: QueuedChatSubmission[] = []
const AutoMemoryWindowQuestionMaxChars = 900
const AutoMemoryWindowAnswerMaxChars = 1_300

interface AutoMemoryRequestPlan {
  key: string
  input: MemoryCreateFromChatQaInput
}

interface CompletedQaTurn {
  userMessage: ChatMessage
  assistantMessage: ChatMessage
  question: string
  answer: string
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
  if (session.titleManuallyEdited || !isString(generatedTitle)) return session

  const normalized = normalizeManualSessionTitle(generatedTitle)
  if (!normalized || normalized === session.title) return session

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
  if (!existing?.length) return queue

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
  if (!event.ok || !event.memory) return null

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
  if (!session.autoMemoryEnabled) return null

  if (session.runtime.status !== 'completed' || session.isStreaming) return null

  const markerByMessageId = new Map(
    session.messageRunMarkers.map((marker) => [marker.messageId, marker])
  )
  const completedTurns = collectCompletedQaTurns(session.messages, markerByMessageId)
  const conversationTurnCount = completedTurns.length
  if (!shouldTriggerAutoMemoryExtractionWindow(conversationTurnCount)) return null

  const windowTurns = completedTurns.slice(-AutoMemoryExtractionWindowTurnCount)
  if (windowTurns.length !== AutoMemoryExtractionWindowTurnCount) return null

  const firstTurn = windowTurns[0]
  const lastTurn = windowTurns.last
  if (!firstTurn || !lastTurn) return null

  const rawQuestion = formatAutoMemoryWindowText(
    windowTurns,
    (turn) => `第 ${turn.index + 1} 轮用户：\n${turn.value.question}`
  )
  const rawAnswer = formatAutoMemoryWindowText(
    windowTurns,
    (turn) => `第 ${turn.index + 1} 轮助手：\n${turn.value.answer}`
  )
  const safetyAnalysis = analyzeAutoMemorySafety(rawQuestion, rawAnswer)
  if (!safetyAnalysis.safeToAttempt) return null
  const question = formatAutoMemoryWindowText(
    windowTurns,
    (turn) =>
      `第 ${turn.index + 1} 轮用户：\n${truncateAutoMemoryTurnText(
        turn.value.question,
        AutoMemoryWindowQuestionMaxChars
      )}`
  )
  const answer = formatAutoMemoryWindowText(
    windowTurns,
    (turn) =>
      `第 ${turn.index + 1} 轮助手：\n${truncateAutoMemoryTurnText(
        turn.value.answer,
        AutoMemoryWindowAnswerMaxChars
      )}`
  )

  return {
    key: `${session.id}:${firstTurn.userMessage.id}:${lastTurn.assistantMessage.id}`,
    input: {
      sessionId: session.id,
      userMessageId: firstTurn.userMessage.id,
      assistantMessageId: lastTurn.assistantMessage.id,
      sourceMessageIds: windowTurns.flatMap((turn) => [
        turn.userMessage.id,
        turn.assistantMessage.id,
      ]),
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
  if (latestUserIndex < 0) return null

  const latestUser = messages[latestUserIndex]
  if (!isNonBlankString(latestUser.runId) || !isNonBlankString(latestUser.turnId)) return null

  const latestRunId = latestUser.runId
  const latestTurnId = latestUser.turnId
  const latestRunStartIndex = messages.findIndex(
    (message) => message.runId === latestRunId && message.turnId === latestTurnId
  )
  if (latestRunStartIndex <= 0) return null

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
    if (predicate(messages[index])) return index
  }

  return -1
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

function collectCompletedQaTurns(
  messages: ChatMessage[],
  markerByMessageId: Map<string, ChatSession['messageRunMarkers'][number]>
): CompletedQaTurn[] {
  const completedTurns: CompletedQaTurn[] = []
  let pendingUserMessage: Nullable<ChatMessage> = null

  for (const message of messages) {
    if (message.role === 'user' && message.guidanceStatus !== 'pending') {
      pendingUserMessage = message
      continue
    }

    if (message.role !== 'assistant' || !pendingUserMessage) {
      continue
    }

    const marker = markerByMessageId.get(message.id)
    if (marker?.status !== 'completed' || shouldSkipAssistantForAutoMemory(message)) {
      continue
    }

    const question = getMessagePlainText(pendingUserMessage)
    const answer = getMessagePlainText(message)
    if (!question.isBlank && !answer.isBlank) {
      completedTurns.push({
        userMessage: pendingUserMessage,
        assistantMessage: message,
        question,
        answer,
      })
    }
    pendingUserMessage = null
  }

  return completedTurns
}

function formatAutoMemoryWindowText(
  turns: CompletedQaTurn[],
  render: (turn: { value: CompletedQaTurn; index: number }) => string
): string {
  return turns
    .map((value, index) => render({ value, index }))
    .join('\n\n')
}

function truncateAutoMemoryTurnText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text

  return `${text.slice(0, maxChars).trimEnd()}...`
}
