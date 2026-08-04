import {
  compactToolInputForModel,
  serializeToolResultForRecall,
} from '@velaros-ai/agent/chat'
import type {
  AppLocale,
  ChatMessageConversationKind,
  SerializedMessage,
  TextBlock,
  ToolCallBlock,
} from '@velaros-ai/agent/protocol'
import { isConversationTurnInputMessage } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty, isNonBlankString, isNumber, isPresent, isString, last, toNullable,truncate } from '@velaros-ai/core'
import { type AppError } from '@velaros-ai/core/error'

import { translateMessage } from '@/i18n'

import type {
  ChatMessage,
  ChatSession,
  ConversationCheckpoint,
} from '../../runtime/models/chatTypes'

import { createAssistantTextMessage, createRuntimeState } from './chatSessionFactories'

export interface RewindSessionBeforeMessageResult {
  session: ChatSession
  cutoffTimestamp: number
  removedMessageCount: number
  removedMessages: ChatMessage[]
  workspaceCheckpoint: Nullable<ConversationCheckpoint>
  evictedCheckpoints: ConversationCheckpoint[]
}

interface FormatChatErrorMessageOptions {
  didRetry?: boolean
}

function isModelVisibleTextBlock(message: ChatMessage, block: TextBlock): boolean {
  return message.role !== 'assistant' || block.tone !== 'error'
}

function isProviderReplayToolCallBlock(block: ToolCallBlock): boolean {
  const toolCallId = block.toolCallId.trim()

  return (
    !toolCallId.startsWith('worker:') &&
    !toolCallId.endsWith(':nested') &&
    !/:step-\d+$/.test(toolCallId)
  )
}

function withRuntimeMessageMetadata(
  serialized: SerializedMessage,
  message: ChatMessage
): SerializedMessage {
  const next: SerializedMessage = { ...serialized }
  if (isPresent(message.id)) next.messageId = message.id
  if (isPresent(message.runId)) next.runId = message.runId
  if (isPresent(message.turnId)) next.turnId = message.turnId
  if (isPresent(message.timestamp)) next.timestamp = message.timestamp
  return next
}

/** 当前运行的消息归属；运行中追加引导必须沿用它，不能伪造一轮新对话。 */
export function resolveLatestMessageRunScope(
  messages: readonly ChatMessage[]
): Pick<ChatMessage, 'runId' | 'turnId'> {
  const latest = [...messages]
    .reverse()
    .find((message) => isNonBlankString(message.runId) && isNonBlankString(message.turnId))

  return {
    runId: latest?.runId,
    turnId: latest?.turnId,
  }
}

export function resolveNewUserMessageConversationKind(
  isGuidance: boolean
): ChatMessageConversationKind {
  return isGuidance ? 'run-guidance' : 'turn-input'
}

function collapseRepeatedSequence<T>(values: T[], isEqual: (left: T, right: T) => boolean): T[] {
  if (values.length < 2) return values

  for (let length = 1; length <= Math.floor(values.length / 2); length += 1) {
    if (values.length % length !== 0) {
      continue
    }

    let repeated = true
    for (let index = length; index < values.length; index += 1) {
      if (!isEqual(values[index], values[index % length])) {
        repeated = false
        break
      }
    }

    if (repeated) return values.slice(0, length)
  }

  return values
}

function normalizeTextBlocks(textBlocks: string[]): string[] {
  return collapseRepeatedSequence(textBlocks, (left, right) => left === right)
}

function isConnectionInterruptedError(error: AppError, message: string): boolean {
  const code = error.code.toLowerCase()
  const normalized = message.toLowerCase()

  return (
    code === 'und_err_socket' ||
    normalized.includes('und_err_socket') ||
    normalized.includes('other side closed') ||
    normalized.includes('socket closed') ||
    normalized.includes('socket hang up') ||
    normalized.includes('stream disconnected') ||
    normalized.includes('server disconnected') ||
    normalized.includes('connection closed') ||
    normalized.includes('connection lost') ||
    normalized === 'terminated' ||
    normalized.includes('typeerror: terminated')
  )
}

function isContextCapacityError(error: AppError, message: string): boolean {
  const code = error.code.toLowerCase()
  const normalized = message.toLowerCase()

  return (
    code === 'context_length_exceeded' ||
    normalized.includes('context_length_exceeded') ||
    normalized.includes('context length') ||
    normalized.includes('context window') ||
    normalized.includes('maximum context') ||
    normalized.includes('too many tokens') ||
    normalized.includes('prompt is too long') ||
    normalized.includes('input is too large')
  )
}

function dedupeToolCallsById(
  toolCalls: SerializedMessage['toolCalls']
): SerializedMessage['toolCalls'] {
  const deduped: SerializedMessage['toolCalls'] = []
  const seenIndexes = new Map<string, number>()

  toolCalls.forEach((toolCall) => {
    const existingIndex = seenIndexes.get(toolCall.toolCallId)
    if (isNumber(existingIndex)) {
      deduped[existingIndex] = toolCall
      return
    }

    seenIndexes.set(toolCall.toolCallId, deduped.length)
    deduped.push(toolCall)
  })

  return deduped
}

export function formatChatErrorMessage(
  error: AppError,
  locale: AppLocale,
  options: FormatChatErrorMessageOptions = {}
): string {
  const message = error.message.trim()

  if (
    message.includes('Incorrect API key provided') ||
    message.includes('API Key 未配置') ||
    message.includes('API key not valid')
  ) return translateMessage(locale, 'chat.apiKeyInvalid')

  if (error.code === 'EXECUTION_ABORTED') return translateMessage(locale, 'chat.runTerminated')

  if (
    error.code === 'NOT_FOUND' &&
    (message.includes('等待确认') || message.includes('等待输入'))
  ) return translateMessage(locale, 'chat.stalePendingInteraction')

  if (isContextCapacityError(error, message)) return translateMessage(locale, 'chat.contextCapacityExceeded')

  if (isConnectionInterruptedError(error, message)) return translateMessage(
      locale,
      options.didRetry ? 'chat.connectionInterruptedAfterRetry' : 'chat.connectionInterrupted'
    )

  return message
}

export function buildAssistantFailureMessage(message: string): string {
  return message.trim()
}

export function appendAssistantFeedbackMessage(
  messages: ChatMessage[],
  text: string,
  tone: TextBlock['tone'] = 'default'
): ChatMessage[] {
  const normalizedText = text.trim()

  if (isBlank(normalizedText)) return messages

  const lastMessage = last(messages)

  if (lastMessage?.role === 'assistant') {
    const lastAssistantText = lastMessage.blocks
      .filter((block): block is TextBlock => block.type === 'text')
      .map((block) => block.text.trim())
      .join('\n')
      .trim()

    if (lastAssistantText === normalizedText) return messages
  }

  const latestScope = {
    runId: last(messages)?.runId,
    turnId: last(messages)?.turnId,
  }

  return [...messages, createAssistantTextMessage(normalizedText, tone, latestScope)]
}

export function deriveSessionTitle(messages: ChatMessage[]): string {
  const turnInputMessages = messages.filter(isConversationTurnInputMessage)
  const blocks = turnInputMessages.flatMap((message) =>
    message.blocks
      .filter((block): block is TextBlock => block.type === 'text')
      .map((block) => block.text.trim())
  )
  const firstText = blocks.find((text) => !isBlank(text))

  if (!firstText) {
    const firstAttachmentName = turnInputMessages
      .flatMap((message) => message.attachments ?? [])
      .map((attachment) => attachment.name.trim())
      .find((name) => !isBlank(name))

    return firstAttachmentName ? truncate(firstAttachmentName.replace(/\s+/g, ' '), 28) : ''
  }

  return truncate(firstText.replace(/\s+/g, ' '), 28)
}

export function serializeMessages(messages: ChatMessage[]): SerializedMessage[] {
  return messages.map((message): SerializedMessage => {
    if (message.role === 'user' && message.serialized?.role === 'user') return withRuntimeMessageMetadata(message.serialized, message)

    const textBlocks = normalizeTextBlocks(
      message.blocks
        .filter((block): block is TextBlock => block.type === 'text')
        .filter((block) => isModelVisibleTextBlock(message, block))
        .map((block) => block.text)
        .filter((text) => !isBlank(text))
    )

    const toolCalls = dedupeToolCallsById(
      message.blocks
        .filter(
          (block): block is ToolCallBlock =>
            block.type === 'tool-call' &&
            isProviderReplayToolCallBlock(block) &&
            !block.isRunning &&
            (isPresent(block.result) || isString(block.serializedResult))
        )
        .map((block) => ({
          toolCallId: block.toolCallId,
          toolName: block.toolName,
          args: compactToolInputForModel(block.args),
          // 回放走全保真档:超模型预算的部分由 main 侧 sanitize 统一重裁,存储层不预裁。
          serializedResult:
            block.serializedResult ?? serializeToolResultForRecall(block.result),
        }))
    )

    const serialized: SerializedMessage = {
      role: message.role,
      textBlocks,
      toolCalls,
    }
    if (isEmpty(textBlocks) && isEmpty(toolCalls)) return serialized
    return withRuntimeMessageMetadata(serialized, message)
  })
}

export function rewindSessionBeforeMessage(
  session: ChatSession,
  messageId: string,
  now: number = Date.now()
): Nullable<RewindSessionBeforeMessageResult> {
  const targetIndex = session.messages.findIndex((message) => message.id === messageId)
  if (targetIndex < 0) return null

  const targetMessage = session.messages[targetIndex]
  const cutoffTimestamp =
    Number.isFinite(targetMessage.timestamp) && targetMessage.timestamp > 0
      ? targetMessage.timestamp
      : now
  const messages = session.messages.slice(0, targetIndex)
  const removedMessages = session.messages.slice(targetIndex)
  const keptMessageIds = new Set(messages.map((message) => message.id))
  const keptCheckpoints = session.checkpoints.checkpoints.filter(
    (checkpoint) => checkpoint.messageCount <= targetIndex
  )
  const evictedCheckpoints = session.checkpoints.checkpoints.filter(
    (checkpoint) => checkpoint.messageCount > targetIndex
  )
  const workspaceCheckpoint = toNullable(last(keptCheckpoints))

  return {
    session: {
      ...session,
      // member.title = 工作区身份名，rewind 不改它；对话名由 folder 层按消息派生。
      updatedAt: now,
      messages,
      messageRunMarkers: session.messageRunMarkers.filter((marker) =>
        keptMessageIds.has(marker.messageId)
      ),
      isStreaming: false,
      runtime: createRuntimeState(),
      trace: session.trace.filter((event) => event.timestamp < cutoffTimestamp),
      turnContexts: session.turnContexts.filter((context) => context.timestamp < cutoffTimestamp),
      checkpoints: {
        checkpoints: keptCheckpoints,
        activeCheckpointId: null,
      },
      executionGraph: null,
      workerThreads: [],
    },
    cutoffTimestamp,
    removedMessageCount: removedMessages.length,
    removedMessages,
    workspaceCheckpoint,
    evictedCheckpoints,
  }
}
