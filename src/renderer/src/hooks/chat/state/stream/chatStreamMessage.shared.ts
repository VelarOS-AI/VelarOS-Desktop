import { isNonBlankString, last } from '@velaros-ai/core'

import type { ChatMessage, ChatSession } from '@hooks/chat'

import { genId } from '../session/chatSessionFactories'

type ChatMessageRunScope = Pick<ChatMessage, 'runId' | 'turnId'>

function resolveLatestRunScope(session: ChatSession): ChatMessageRunScope {
  const latest = [...session.messages]
    .reverse()
    .find((message) => isNonBlankString(message.runId) && isNonBlankString(message.turnId))

  return {
    runId: latest?.runId,
    turnId: latest?.turnId,
  }
}

/**
 * 补齐消息的 run/turn 归属：**新块必须落在当前 run 上**，否则它在历史里成为无归属孤儿，
 * 回退（按 run 切分）与 run 标记（按 runId 聚合）都会漏掉它。
 * 已带完整归属的消息原样返回——上游显式指定的 scope 优先于这里的推断。
 */
function applyRunScope(session: ChatSession, message: ChatMessage): ChatMessage {
  if (isNonBlankString(message.runId) && isNonBlankString(message.turnId)) return message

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
