import { isNonBlankString, last } from '@velaros-ai/core'
import type { ChatMessage } from '@velaros-ai/core/types'

import type { ChatSession } from '@hooks/chat'

import { genId } from '../session/chatSessionState'

type ChatMessageRunScope = Pick<ChatMessage, 'runId' | 'turnId'>

function isNonBlank(value: unknown): value is string {
  return isNonBlankString(value)
}

function resolveLatestRunScope(session: ChatSession): ChatMessageRunScope {
  const latest = [...session.messages]
    .reverse()
    .find((message) => isNonBlank(message.runId) && isNonBlank(message.turnId))

  return {
    runId: latest?.runId,
    turnId: latest?.turnId,
  }
}

function applyRunScope(
  session: ChatSession,
  message: ChatMessage
): ChatMessage {
  if (isNonBlank(message.runId) && isNonBlank(message.turnId)) return message

  const scope = resolveLatestRunScope(session)
  return {
    ...message,
    runId: message.runId ?? scope.runId,
    turnId: message.turnId ?? scope.turnId,
  }
}

export function createAssistantMessage(
  blocks: ChatMessage['blocks'],
  scope: ChatMessageRunScope = {}
): ChatMessage {
  return {
    id: genId(),
    role: 'assistant',
    runId: scope.runId,
    turnId: scope.turnId,
    blocks,
    timestamp: Date.now(),
  }
}

export function appendAssistantMessage(session: ChatSession, message: ChatMessage): ChatSession {
  return {
    ...session,
    updatedAt: Date.now(),
    messages: [...session.messages, applyRunScope(session, message)],
  }
}

export function replaceLastAssistantMessage(
  session: ChatSession,
  nextMessage: ChatMessage
): ChatSession {
  return {
    ...session,
    updatedAt: Date.now(),
    messages: [...session.messages.slice(0, -1), nextMessage],
  }
}

export function appendAssistantBlock(
  session: ChatSession,
  block: ChatMessage['blocks'][number]
): ChatSession {
  const lastMessage = last(session.messages)

  if (!lastMessage || lastMessage.role !== 'assistant') return appendAssistantMessage(session, createAssistantMessage([block]))

  return replaceLastAssistantMessage(session, {
    ...lastMessage,
    blocks: [...lastMessage.blocks, block],
  })
}
