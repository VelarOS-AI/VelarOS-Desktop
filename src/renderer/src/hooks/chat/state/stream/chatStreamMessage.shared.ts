import type { ChatMessage } from '@shared/types'
import type { ChatSession } from '@/hooks/chat'
import { genId } from '../session/chatSessionState'

export function createAssistantMessage(blocks: ChatMessage['blocks']): ChatMessage {
  return {
    id: genId(),
    role: 'assistant',
    blocks,
    timestamp: Date.now(),
  }
}

export function appendAssistantMessage(session: ChatSession, message: ChatMessage): ChatSession {
  return {
    ...session,
    updatedAt: Date.now(),
    messages: [...session.messages, message],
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
  const lastMessage = session.messages.last

  if (!lastMessage || lastMessage.role !== 'assistant') {
    return appendAssistantMessage(session, createAssistantMessage([block]))
  }

  return replaceLastAssistantMessage(session, {
    ...lastMessage,
    blocks: [...lastMessage.blocks, block],
  })
}
