import type {
  AppLocale,
  ChatMessageConversationKind,
  SerializedMessage,
  TextBlock,
} from '@velaros/ipc/protocol'
import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'

import { isBlank, isNonBlankString, isPresent, last, truncate } from '@velaros-ai/velaros/core'
import { type AppError } from '@velaros-ai/velaros/core/error'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { translateMessage } from '@/i18n/core/i18n.shared'

import type { ChatMessage } from '../../runtime/models/chatTypes'

import { createAssistantTextMessage } from './chatSessionFactories'

interface FormatChatErrorMessageOptions {
  didRetry?: boolean
}

/** 当前运行的消息归属；运行中追加引导必须沿用它，不能伪造一轮新对话。 */
export function resolveLatestMessageRunScope(
  messages: readonly ChatMessage[]
): Pick<ChatMessage, 'runId' | 'turnId'> {
  const latest = messages.findLast(
    (message) => isNonBlankString(message.runId) && isNonBlankString(message.turnId)
  )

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

function isConnectionInterruptedError(error: AppError, message: string): boolean {
  const code = error.code.toLowerCase()
  const normalized = message.toLowerCase()

  return (
    code === 'network' ||
    code === 'und_err_socket' ||
    normalized.includes('net::err_') ||
    normalized.includes('und_err_socket') ||
    normalized.includes('other side closed') ||
    normalized.includes('socket closed') ||
    normalized.includes('socket hang up') ||
    normalized.includes('stream disconnected') ||
    normalized.includes('server disconnected') ||
    normalized.includes('connection closed') ||
    normalized.includes('connection lost') ||
    normalized === 'terminated' ||
    normalized.includes('typeerror: terminated') ||
    isProviderHeartbeatPayload(normalized)
  )
}

/** 服务商心跳帧被当成响应时，用户看到的是「连接中断」，而不是一段 schema 诊断。 */
function isProviderHeartbeatPayload(message: string): boolean {
  return (
    /"(?:type|event)"\s*:\s*"(?:ping|heartbeat|keep-?alive)"/u.test(message) &&
    (message.includes('invalid_union') || message.includes('invalid input'))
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

const SessionTitlePreviewLength = 28

function sessionTitleSource(messages: readonly ChatMessage[]): string {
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

    return firstAttachmentName?.replace(/\s+/g, ' ') ?? ''
  }

  return firstText.replace(/\s+/g, ' ')
}

export function deriveSessionTitle(messages: readonly ChatMessage[]): string {
  return truncate(sessionTitleSource(messages), SessionTitlePreviewLength)
}

/** 仅还原由首轮输入生成的摘要，避免把不同分支或自定义标题替换成消息正文。 */
export function expandSessionTitle(title: string, messages: readonly ChatMessage[]): string {
  const firstInput = messages.find(isConversationTurnInputMessage)
  if (!firstInput) return title
  const source = sessionTitleSource([firstInput])
  return truncate(source, SessionTitlePreviewLength) === title ? source : title
}

/**
 * 这次提交的一条用户消息跨 IPC 的形态；更早的对话在 Platform 会话里，不随请求重发。
 * 执行、引导和交互回答通过各自入口投递，消息分类保存在产品会话账本中。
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
  serialized.messageId = message.id
  serialized.timestamp = message.timestamp
  if (isPresent(message.runId)) serialized.runId = message.runId
  if (isPresent(message.turnId)) serialized.turnId = message.turnId
  return serialized
}
