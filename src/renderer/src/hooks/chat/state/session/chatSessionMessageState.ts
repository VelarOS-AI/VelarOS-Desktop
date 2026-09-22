import { compactToolInputForModel, serializeToolResultForRecall } from '@velaros-ai/agent/chat'
import type {
  AppLocale,
  ChatMessageConversationKind,
  SerializedMessage,
  TextBlock,
  ToolCallBlock,
} from '@velaros-ai/agent/protocol'
import {
  isConversationTurnInputMessage,
  resolveChatMessageConversationKind,
} from '@velaros-ai/agent/protocol'
import {
  isBlank,
  isEmpty,
  isNonBlankString,
  isNumber,
  isPresent,
  isString,
  last,
  toNullable,
  truncate,
} from '@velaros-ai/core'
import { type AppError } from '@velaros-ai/core/error'

import { translateAppErrorMessage, translateMessage } from '@/i18n'

import type {
  ChatMessage,
  ChatSession,
  ConversationCheckpoint,
} from '../../runtime/models/chatTypes'

import { createAssistantTextMessage, createRuntimeState } from './chatSessionFactories'
import { resolveAbsoluteMessageIndex } from './conversationCheckpoints.pure'

export interface RewindSessionBeforeMessageResult {
  session: ChatSession
  cutoffTimestamp: number
  removedMessageCount: number
  removedMessages: ChatMessage[]
  workspaceCheckpoint: Nullable<ConversationCheckpoint>
  evictedCheckpoints: ConversationCheckpoint[]
  /**
   * 被移除的各轮各自开跑前的检查点（时间线顺序，最早的在前）：回溯到的那一轮自己的检查点（若有）加上
   * 它之后的每一个。回溯只撤回这几轮里 Agent 的改动。
   */
  removedRoundCheckpoints: ConversationCheckpoint[]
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
  // user role 同时承载新任务、运行内引导、交互回复和系统通知；跨 IPC 必须保留产品语义，
  // 否则续接执行到了主进程会重新退化成一轮新任务。
  if (message.role === 'user') next.conversationKind = resolveChatMessageConversationKind(message)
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
  isGuidance: boolean,
  continuesInterruptedRun = false
): ChatMessageConversationKind {
  return isGuidance || continuesInterruptedRun ? 'run-guidance' : 'turn-input'
}

/** 只有正常完成才结束一轮；失败或中止后的下一条用户消息继续当前轮。 */
export function shouldContinueInterruptedConversation(
  session: Pick<ChatSession, 'messageRunMarkers' | 'runtime'>
): boolean {
  const latestMarker = last(session.messageRunMarkers)
  const status = latestMarker?.status ?? session.runtime.status
  return status === 'failed' || status === 'aborted'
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
  // 主进程按 `userFacingError(...)` 挂了 i18n key 的错误在这里直接翻译；供应商返回的原始错误
  // 再按稳定文本特征归一成用户可读提示。
  const message = translateAppErrorMessage(locale, error).trim()

  if (
    message.includes('Incorrect API key provided') ||
    message.includes('API Key 未配置') ||
    message.includes('API key not valid')
  )
    return translateMessage(locale, 'chat.apiKeyInvalid')

  if (error.code === 'EXECUTION_ABORTED') return translateMessage(locale, 'chat.runTerminated')

  if (error.code === 'NOT_FOUND' && (message.includes('等待确认') || message.includes('等待输入')))
    return translateMessage(locale, 'chat.stalePendingInteraction')

  if (isContextCapacityError(error, message))
    return translateMessage(locale, 'chat.contextCapacityExceeded')

  if (isConnectionInterruptedError(error, message))
    return translateMessage(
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
    if (message.role === 'user' && message.serialized?.role === 'user')
      return withRuntimeMessageMetadata(message.serialized, message)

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
          args: compactToolInputForModel(block.args, block.toolCallId),
          // 回放走全保真档:超模型预算的部分由 main 侧 sanitize 统一重裁,存储层不预裁。
          serializedResult: block.serializedResult ?? serializeToolResultForRecall(block.result),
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
  now: number = Date.now(),
  options: { notice?: Nullable<ChatMessage> } = {}
): Nullable<RewindSessionBeforeMessageResult> {
  const targetIndex = session.messages.findIndex((message) => message.id === messageId)
  if (targetIndex < 0) return null

  const targetMessage = session.messages[targetIndex]
  const cutoffTimestamp =
    Number.isFinite(targetMessage.timestamp) && targetMessage.timestamp > 0
      ? targetMessage.timestamp
      : now
  const removedMessages = session.messages.slice(targetIndex)
  const notice = toNullable(options.notice)
  const messages = notice
    ? [...session.messages.slice(0, targetIndex), notice]
    : session.messages.slice(0, targetIndex)
  const keptMessageIds = new Set(messages.map((message) => message.id))
  // 检查点边界记的是**绝对**下标，而 targetIndex 是内存尾窗内的相对下标：分页会话里两者直接
  // 相比会一个检查点都选不中（无声地不还原文件），同时把全部检查点判成「未来的」并删掉 ref。
  const absoluteTargetIndex = resolveAbsoluteMessageIndex(session.messagePaging, targetIndex)
  const boundaries = new Map<string, number>(
    session.checkpoints.checkpoints.map((checkpoint) => [
      checkpoint.id,
      checkpoint.captureMessageCount,
    ])
  )
  const isAfterTarget = (checkpoint: ConversationCheckpoint): boolean => {
    const boundary = boundaries.get(checkpoint.id)
    return isNumber(boundary) && boundary > absoluteTargetIndex
  }
  const keptCheckpoints = session.checkpoints.checkpoints.filter(
    (checkpoint) => !isAfterTarget(checkpoint)
  )
  const evictedCheckpoints = session.checkpoints.checkpoints.filter(isAfterTarget)
  const workspaceCheckpoint = toNullable(last(keptCheckpoints))
  const isTargetRound = (checkpoint: ConversationCheckpoint): boolean =>
    boundaries.get(checkpoint.id) === absoluteTargetIndex
  const removedRoundCheckpoints = session.checkpoints.checkpoints.filter(
    (checkpoint) => isTargetRound(checkpoint) || isAfterTarget(checkpoint)
  )

  return {
    session: {
      ...session,
      // member.title = 工作区身份名，rewind 不改它；对话名由 folder 层按消息派生。
      updatedAt: now,
      messages,
      // 分页会话必须同步收窄总数，否则落盘走 partial merge：磁盘上「回溯点之后」的消息原样留着，
      // 重启或再翻页就把被删的对话复活。totalCount 收到新的绝对末尾，StateStore 才会真截断。
      messagePaging: session.messagePaging
        ? {
            ...session.messagePaging,
            totalCount: resolveAbsoluteMessageIndex(session.messagePaging, messages.length),
          }
        : session.messagePaging,
      messageRunMarkers: session.messageRunMarkers.filter((marker) =>
        keptMessageIds.has(marker.messageId)
      ),
      isStreaming: false,
      runtime: createRuntimeState(),
      trace: session.trace.filter((event) => event.timestamp < cutoffTimestamp),
      turnContexts: session.turnContexts.filter((context) => context.timestamp < cutoffTimestamp),
      checkpoints: {
        // 回溯到的那一轮的检查点留着当还原点，但那一轮已经不在了：它的改动不再归到任何一轮头上，
        // 以后再回溯过它时不能拿这份旧记录去拼改动链。
        checkpoints: keptCheckpoints.map((checkpoint) =>
          isTargetRound(checkpoint) && checkpoint.runChanges
            ? {
                ...checkpoint,
                runChanges: { status: 'captured', capturedAt: now, basis: 'unknown', files: [] },
              }
            : checkpoint
        ),
      },
      executionGraph: null,
      workerThreads: [],
      // 建议缓存是按被删掉的那一轮算出来的，留着会在回溯后继续推荐已经不存在的下一步。
      nextStepSuggestionCache: null,
    },
    cutoffTimestamp,
    removedMessageCount: removedMessages.length,
    removedMessages,
    workspaceCheckpoint,
    evictedCheckpoints,
    removedRoundCheckpoints,
  }
}
