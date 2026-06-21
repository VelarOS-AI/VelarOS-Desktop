import type { ContentBlock, StreamReasoningPayload, TextBlock, ThinkingBlock } from '@velaros/core/types'

import type { ChatSession } from '@hooks/chat'

import { makeTextBlock, makeThinkingBlock } from '../session/chatSessionState'

import {
  appendAssistantBlock,
  appendAssistantMessage,
  createAssistantMessage,
  replaceLastAssistantMessage,
} from './chatStreamMessage.shared'
import { clearConnectionRetryState } from './chatStreamRuntime.shared'

function updateLastTextBlock(lastBlock: TextBlock, chunk: string): TextBlock {
  return {
    ...lastBlock,
    text: lastBlock.text + chunk,
  }
}

export function findCurrentVisibleTextBlockIndex(blocks: readonly ContentBlock[]): number {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]
    if (!block) continue

    if (block.type === 'text') return index

    if (block.type !== 'thinking') return -1
  }

  return -1
}

const MAX_REASONING_OVERLAP_SCAN_LENGTH = 4096

function findSuffixPrefixOverlap(left: string, right: string): number {
  const maxLength = Math.min(left.length, right.length, MAX_REASONING_OVERLAP_SCAN_LENGTH)

  for (let length = maxLength; length > 0; length -= 1) {
    if (left.endsWith(right.slice(0, length))) return length
  }

  return 0
}

export function getReasoningAppendText(previousText: string, nextText: string): string {
  if (!nextText) return ''

  if (!previousText) return nextText

  if (nextText.startsWith(previousText)) return nextText.slice(previousText.length)

  if (previousText.endsWith(nextText)) return ''

  const overlapLength = findSuffixPrefixOverlap(previousText, nextText)
  return nextText.slice(overlapLength)
}

function updateLastThinkingBlock(
  lastBlock: ThinkingBlock,
  payload: StreamReasoningPayload
): ThinkingBlock {
  const appendText = getReasoningAppendText(lastBlock.text, payload.text)

  if (!appendText) return {
      ...lastBlock,
      streamId: lastBlock.streamId ?? payload.id,
    }

  return {
    ...lastBlock,
    streamId: lastBlock.streamId ?? payload.id,
    text: lastBlock.text + appendText,
  }
}

function findCurrentActivityThinkingBlockIndex(blocks: readonly ContentBlock[]): number {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]
    if (!block) {
      continue
    }

    if (block.type === 'thinking') return index

    if (block.type !== 'tool-call') return -1
  }

  return -1
}

export function applyDeltaToSession(session: ChatSession, chunk: string): ChatSession {
  const lastMessage = session.messages.last

  if (!lastMessage || lastMessage.role !== 'assistant') return clearConnectionRetryState(
      appendAssistantMessage(session, createAssistantMessage([makeTextBlock(chunk)]))
    )

  const textBlockIndex = findCurrentVisibleTextBlockIndex(lastMessage.blocks)

  if (textBlockIndex >= 0) return clearConnectionRetryState(
      replaceLastAssistantMessage(session, {
        ...lastMessage,
        blocks: lastMessage.blocks.map((block, index) =>
          index === textBlockIndex ? updateLastTextBlock(block as TextBlock, chunk) : block
        ),
      })
    )

  return clearConnectionRetryState(appendAssistantBlock(session, makeTextBlock(chunk)))
}

export function applyReasoningDeltaToSession(
  session: ChatSession,
  payload: StreamReasoningPayload
): ChatSession {
  const lastMessage = session.messages.last

  if (!lastMessage || lastMessage.role !== 'assistant') return clearConnectionRetryState(
      appendAssistantMessage(
        session,
        createAssistantMessage([makeThinkingBlock(payload.text, payload.id)])
      )
    )

  const thinkingBlockIndex = findCurrentActivityThinkingBlockIndex(lastMessage.blocks)

  if (thinkingBlockIndex >= 0) return clearConnectionRetryState(
      replaceLastAssistantMessage(session, {
        ...lastMessage,
        blocks: lastMessage.blocks.map((block, index) =>
          index === thinkingBlockIndex
            ? updateLastThinkingBlock(block as ThinkingBlock, payload)
            : block
        ),
      })
    )

  return clearConnectionRetryState(
    appendAssistantBlock(session, makeThinkingBlock(payload.text, payload.id))
  )
}
