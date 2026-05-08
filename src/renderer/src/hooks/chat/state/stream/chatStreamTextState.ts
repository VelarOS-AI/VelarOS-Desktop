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

const MAX_REASONING_OVERLAP_SCAN_LENGTH = 4096

function findSuffixPrefixOverlap(left: string, right: string): number {
  const maxLength = Math.min(left.length, right.length, MAX_REASONING_OVERLAP_SCAN_LENGTH)

  for (let length = maxLength; length > 0; length -= 1) {
    if (left.endsWith(right.slice(0, length))) {
      return length
    }
  }

  return 0
}

function getReasoningAppendText(previousText: string, nextText: string): string {
  if (!nextText) {
    return ''
  }

  if (!previousText) {
    return nextText
  }

  if (nextText.startsWith(previousText)) {
    return nextText.slice(previousText.length)
  }

  if (previousText.endsWith(nextText)) {
    return ''
  }

  const overlapLength = findSuffixPrefixOverlap(previousText, nextText)
  return nextText.slice(overlapLength)
}

function updateLastThinkingBlock(
  lastBlock: ThinkingBlock,
  payload: StreamReasoningPayload
): ThinkingBlock {
  const appendText = getReasoningAppendText(lastBlock.text, payload.text)

  if (!appendText) {
    return {
      ...lastBlock,
      streamId: lastBlock.streamId ?? payload.id,
    }
  }

  return {
    ...lastBlock,
    streamId: lastBlock.streamId ?? payload.id,
    text: lastBlock.text + appendText,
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

  if (
    lastBlock?.type === 'thinking' &&
    (!lastBlock.streamId || lastBlock.streamId === payload.id)
  ) {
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
