import {
  AutoMemoryExtractionWindowTurnCount,
  shouldTriggerAutoMemoryExtractionWindow,
} from '@velaros/core/memory/autoMemoryHeuristics'
import type {
  ChatMessage,
  MemoryBackgroundJobFinishedEvent,
  MemoryCreateFromChatQaInput,
  MemorySaveCardBlock,
  SessionLineageContext,
} from '@velaros/core/types'

import type { ChatSession, QueuedChatSubmission } from '@hooks/chat/runtime/models/chatTypes'

export const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'
export const PromptFeaturesDisabledEventName = 'velaros:prompt-features-disabled'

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
  _generatedTitle: Nullable<string>
): ChatSession {
  // member.title = 工作区身份名，不被 AI 语义标题改写；对话名由 folder 层按消息派生。
  // （AI 对话标题待后续接入 folder 层时再启用。）
  return session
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

export function appendMemorySaveCardToSession(
  session: ChatSession,
  event: MemoryBackgroundJobFinishedEvent
): ChatSession {
  const block = buildMemorySaveCardBlock(event)
  if (!block) return session

  let didAppend = false
  const messages = session.messages.map((message) => {
    if (message.id !== event.input.assistantMessageId || message.role !== 'assistant')
      return message

    const hasSameCard = message.blocks.some(
      (item) =>
        item.type === 'memory-save-card' &&
        (item.jobId === event.jobId || item.memory.id === block.memory.id)
    )
    if (hasSameCard) return message

    didAppend = true
    return {
      ...message,
      blocks: [...message.blocks, block],
    }
  })

  return didAppend
    ? {
        ...session,
        updatedAt: Date.now(),
        messages,
      }
    : session
}

export function buildAutoMemoryRequestPlan(session: ChatSession): Nullable<AutoMemoryRequestPlan> {
  if (session.kind === 'memory') return null
  if (session.runtime.status !== 'completed' || session.isStreaming) return null

  const workspaceRoot = session.workspaceSourceRoot?.trim() ?? ''
  if (workspaceRoot.isBlank) return null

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
      targetKind: 'fact',
      workspaceRoot,
      trigger: 'model',
      conversationMessageCount: session.messages.length,
      conversationTurnCount,
      sessionLineage: buildSessionLineageContext(session),
    },
  }
}

export function buildPostRunSummaryMemoryRequestPlan(
  session: ChatSession
): Nullable<AutoMemoryRequestPlan> {
  if (session.kind === 'memory') return null
  if (session.runtime.status !== 'completed' || session.isStreaming) return null

  const workspaceRoot = session.workspaceSourceRoot?.trim() ?? ''
  if (workspaceRoot.isBlank) return null

  const markerByMessageId = new Map(
    session.messageRunMarkers.map((marker) => [marker.messageId, marker])
  )
  const assistantMatch = findLatestCompletedAssistantMessage(session, markerByMessageId)
  if (!assistantMatch) return null

  const { message: assistantMessage, marker, index: assistantIndex } = assistantMatch
  if (shouldSkipAssistantForAutoMemory(assistantMessage)) return null

  const answer = getMessagePlainText(assistantMessage)
  if (answer.isBlank) return null

  if (!hasPostRunSummaryTaskActivitySignal(session, assistantMessage, marker)) return null

  const userMatch = findPreviousUserMessage(session.messages, assistantIndex)
  if (!userMatch) return null

  const question = getMessagePlainText(userMatch.message)
  if (question.isBlank) return null

  const input: MemoryCreateFromChatQaInput = {
    sessionId: session.id,
    userMessageId: userMatch.message.id,
    assistantMessageId: assistantMessage.id,
    sourceMessageIds: [userMatch.message.id, assistantMessage.id],
    question,
    answer,
    targetKind: 'fact',
    workspaceRoot,
    trigger: 'model',
    conversationMessageCount: session.messages.length,
    sessionLineage: buildSessionLineageContext(session),
  }
  if (isNumber(marker.turnCount)) {
    input.conversationTurnCount = marker.turnCount
  }

  return {
    key: `post-run-summary:${session.id}:${assistantMessage.id}`,
    input,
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

function findLatestCompletedAssistantMessage(
  session: ChatSession,
  markerByMessageId: Map<string, ChatSession['messageRunMarkers'][number]>
): Nullable<{
  message: ChatMessage
  marker: ChatSession['messageRunMarkers'][number]
  index: number
}> {
  for (let index = session.messages.length - 1; index >= 0; index -= 1) {
    const message = session.messages[index]
    if (message.role !== 'assistant') continue

    const marker = markerByMessageId.get(message.id)
    if (marker?.status !== 'completed') continue

    return { message, marker, index }
  }

  return null
}

function findPreviousUserMessage(
  messages: ChatMessage[],
  beforeIndex: number
): Nullable<{ message: ChatMessage; index: number }> {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role === 'user' && message.guidanceStatus !== 'pending')
      return {
        message,
        index,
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

function hasPostRunSummaryTaskActivitySignal(
  session: ChatSession,
  assistantMessage: ChatMessage,
  marker: ChatSession['messageRunMarkers'][number]
): boolean {
  if (session.goalMode || marker.goalMode) return true

  const checkpointDiff = marker.workspaceCheckpointDiff
  if (
    checkpointDiff &&
    (!checkpointDiff.changes.isEmpty ||
      !checkpointDiff.failedRoots.isEmpty ||
      !!checkpointDiff.error)
  )
    return true

  if (
    assistantMessage.blocks.some(
      (block) => block.type === 'tool-call' && block.toolName !== 'save_memory' && !block.isRunning
    )
  )
    return true

  return session.trace.some((event) => event.kind === 'tool-finish')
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
  return turns.map((value, index) => render({ value, index })).join('\n\n')
}

function truncateAutoMemoryTurnText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text

  return `${text.slice(0, maxChars).trimEnd()}...`
}
