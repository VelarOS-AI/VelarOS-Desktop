import type {
  AppLocale,
  ChatMessageConversationKind,
  SerializedMessage,
  TextBlock,
} from '@velaros/ipc/protocol'
import {
  isConversationTurnInputMessage,
  resolveChatMessageConversationKind,
} from '@velaros/ipc/protocol'
import { isBlank, isNonBlankString, isPresent, last, toNullable, truncate } from '@velaros-ai/core'
import { type AppError } from '@velaros-ai/core/error'

import { translateAppErrorMessage, translateMessage } from '@/i18n'

import type { ChatMessage, ChatSession } from '../../runtime/models/chatTypes'

import { createAssistantTextMessage, createRuntimeState } from './chatSessionFactories'
import { resolveAbsoluteMessageIndex } from './chatMessagePaging.pure'

export interface RewindSessionBeforeMessageResult {
  session: ChatSession
  cutoffTimestamp: number
  removedMessageCount: number
  removedMessages: ChatMessage[]
}

interface FormatChatErrorMessageOptions {
  didRetry?: boolean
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

/**
 * 这次提交的一条用户消息跨 IPC 的形态；更早的对话在 Platform 会话里，不随请求重发。
 *
 * user role 同时承载新任务、运行内引导、交互回复和系统通知，产品语义（conversationKind）要随消息
 * 带过去，否则续接执行到了主进程会重新退化成一轮新任务。
 */
export function serializeUserMessage(message: ChatMessage): SerializedMessage {
  const serialized: SerializedMessage =
    message.serialized?.role === 'user'
      ? { ...message.serialized }
      : {
          role: 'user',
          textBlocks: message.blocks
            .filter((block): block is TextBlock => block.type === 'text')
            .map((block) => block.text)
            .filter((text) => !isBlank(text)),
          toolCalls: [],
        }
  serialized.conversationKind = resolveChatMessageConversationKind(message)
  serialized.messageId = message.id
  serialized.timestamp = message.timestamp
  if (isPresent(message.runId)) serialized.runId = message.runId
  if (isPresent(message.turnId)) serialized.turnId = message.turnId
  return serialized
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
      workerThreads: [],
      // 建议缓存是按被删掉的那一轮算出来的，留着会在回溯后继续推荐已经不存在的下一步。
      nextStepSuggestionCache: null,
    },
    cutoffTimestamp,
    removedMessageCount: removedMessages.length,
    removedMessages,
  }
}
