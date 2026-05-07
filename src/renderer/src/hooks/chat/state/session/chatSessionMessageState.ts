import { AppError } from '@shared/error'
import { serializeToolResultForModel } from '@shared/utils/toolResultSerialization'
import type {
  AppLocale,
  ChatMessage,
  SerializedMessage,
  TextBlock,
  ToolCallBlock,
} from '@shared/types'
import type { ChatSession } from '../../runtime/chatTypes'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'
import { createAssistantTextMessage, createRuntimeState } from './chatSessionFactories'

export interface RewindSessionBeforeMessageResult {
  session: ChatSession
  cutoffTimestamp: number
  removedMessageCount: number
  removedMessages: ChatMessage[]
}

function translate(locale: AppLocale, key: Parameters<typeof readMessage>[1]): string {
  return interpolate(readMessage(locale, key))
}

export function formatChatErrorMessage(error: AppError, locale: AppLocale): string {
  const message = error.message.trim()

  if (
    message.includes('Incorrect API key provided') ||
    message.includes('API Key 未配置') ||
    message.includes('API key not valid')
  ) {
    return translate(locale, 'chat.apiKeyInvalid')
  }

  if (message.toLowerCase() === 'terminated' || message.toLowerCase().includes('terminated')) {
    return translate(locale, 'chat.runTerminated')
  }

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

  if (normalizedText.isBlank) {
    return messages
  }

  const lastMessage = messages.last

  if (lastMessage?.role === 'assistant') {
    const lastAssistantText = lastMessage.blocks
      .filter((block): block is TextBlock => block.type === 'text')
      .map((block) => block.text.trim())
      .join('\n')
      .trim()

    if (lastAssistantText === normalizedText) {
      return messages
    }
  }

  return [...messages, createAssistantTextMessage(normalizedText, tone)]
}

export function deriveSessionTitle(messages: ChatMessage[]): string {
  const blocks = messages.flatMap((message) =>
    message.blocks
      .filter((block): block is TextBlock => block.type === 'text')
      .map((block) => block.text.trim())
  )
  const firstText = blocks.find((text) => !text.isBlank)

  if (!firstText) {
    const firstAttachmentName = messages
      .flatMap((message) => message.attachments ?? [])
      .map((attachment) => attachment.name.trim())
      .find((name) => !name.isBlank)

    return firstAttachmentName ? firstAttachmentName.replace(/\s+/g, ' ').truncate(28) : ''
  }

  return firstText.replace(/\s+/g, ' ').truncate(28)
}

export function serializeMessages(messages: ChatMessage[]): SerializedMessage[] {
  return messages.map((message): SerializedMessage => {
    if (message.role === 'user' && message.serialized?.role === 'user') {
      return message.serialized
    }

    const textBlocks = message.blocks
      .filter((block): block is TextBlock => block.type === 'text')
      .map((block) => block.text)
      .filter((text) => !text.isBlank)

    const toolCalls = message.blocks
      .filter(
        (block): block is ToolCallBlock =>
          block.type === 'tool-call' &&
          !block.isRunning &&
          (block.result !== undefined || typeof block.serializedResult === 'string')
      )
      .map((block) => ({
        toolCallId: block.toolCallId,
        toolName: block.toolName,
        args: block.args,
        serializedResult: block.serializedResult ?? serializeToolResultForModel(block.result),
      }))

    return {
      role: message.role,
      textBlocks,
      toolCalls,
    }
  })
}

export function rewindSessionBeforeMessage(
  session: ChatSession,
  messageId: string,
  now: number = Date.now()
): RewindSessionBeforeMessageResult | null {
  const targetIndex = session.messages.findIndex((message) => message.id === messageId)
  if (targetIndex < 0) {
    return null
  }

  const targetMessage = session.messages[targetIndex]
  const cutoffTimestamp =
    Number.isFinite(targetMessage.timestamp) && targetMessage.timestamp > 0
      ? targetMessage.timestamp
      : now
  const messages = session.messages.slice(0, targetIndex)
  const removedMessages = session.messages.slice(targetIndex)
  const keptMessageIds = new Set(messages.map((message) => message.id))

  return {
    session: {
      ...session,
      title: deriveSessionTitle(messages),
      updatedAt: now,
      messages,
      messageRunMarkers: session.messageRunMarkers.filter((marker) =>
        keptMessageIds.has(marker.messageId)
      ),
      isStreaming: false,
      runtime: createRuntimeState(),
      trace: session.trace.filter((event) => event.timestamp < cutoffTimestamp),
      turnContexts: session.turnContexts.filter((context) => context.timestamp < cutoffTimestamp),
      executionGraph: null,
    },
    cutoffTimestamp,
    removedMessageCount: removedMessages.length,
    removedMessages,
  }
}
