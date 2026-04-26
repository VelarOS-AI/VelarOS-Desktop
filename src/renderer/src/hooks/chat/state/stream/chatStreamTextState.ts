import type { StreamReasoningPayload, TextBlock, ThinkingBlock } from '@shared/types'
import type { ChatSession } from '@/hooks/chat'
import { makeThinkingBlock, makeTextBlock } from '../session/chatSessionState'
import { clearConnectionRetryState } from './chatStreamRuntime.shared'
import {
  appendAssistantBlock,
  appendAssistantMessage,
  createAssistantMessage,
  replaceLastAssistantMessage,
} from './chatStreamMessage.shared'

function updateLastTextBlock(lastBlock: TextBlock, chunk: string): TextBlock {
  return {
    ...lastBlock,
    text: lastBlock.text + chunk,
  }
}

function updateLastThinkingBlock(
  lastBlock: ThinkingBlock,
  payload: StreamReasoningPayload
): ThinkingBlock {
  return {
    ...lastBlock,
    streamId: lastBlock.streamId ?? payload.id,
    text: lastBlock.text + payload.text,
  }
}

export function applyDeltaToSession(session: ChatSession, chunk: string): ChatSession {
  const lastMessage = session.messages.last

  if (!lastMessage || lastMessage.role !== 'assistant') {
    return clearConnectionRetryState(
      appendAssistantMessage(session, createAssistantMessage([makeTextBlock(chunk)]))
    )
  }

  const lastBlock = lastMessage.blocks.last

  if (lastBlock?.type === 'text') {
    return clearConnectionRetryState(
      replaceLastAssistantMessage(session, {
        ...lastMessage,
        blocks: [...lastMessage.blocks.slice(0, -1), updateLastTextBlock(lastBlock, chunk)],
      })
    )
  }

  return clearConnectionRetryState(appendAssistantBlock(session, makeTextBlock(chunk)))
}

export function applyReasoningDeltaToSession(
  session: ChatSession,
  payload: StreamReasoningPayload
): ChatSession {
  const lastMessage = session.messages.last

  if (!lastMessage || lastMessage.role !== 'assistant') {
    return clearConnectionRetryState(
      appendAssistantMessage(
        session,
        createAssistantMessage([makeThinkingBlock(payload.text, payload.id)])
      )
    )
  }

  const lastBlock = lastMessage.blocks.last

  if (lastBlock?.type === 'thinking') {
    return clearConnectionRetryState(
      replaceLastAssistantMessage(session, {
        ...lastMessage,
        blocks: [...lastMessage.blocks.slice(0, -1), updateLastThinkingBlock(lastBlock, payload)],
      })
    )
  }

  return clearConnectionRetryState(
    appendAssistantBlock(session, makeThinkingBlock(payload.text, payload.id))
  )
}
