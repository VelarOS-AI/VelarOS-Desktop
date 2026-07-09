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

function findMergeableThinkingBlockIndex(
  blocks: readonly ContentBlock[],
  incomingId: LooseOptional<string>
): number {
  // 只看紧邻的最后一个块:一旦中间夹了工具调用/文本(哪怕 provider 复用同一个 id),
  // 就说明这是模型的另一段思考,必须拆成独立思考块。历史上这里会跨过 tool-call 向前找,
  // 导致「工具前后两段不同思考」被并进同一个块。
  const lastIndex = blocks.length - 1
  const lastBlock = blocks[lastIndex]
  if (!lastBlock || lastBlock.type !== 'thinking') return -1

  // id 只作为相邻情况下的二次拆分信号:两侧都带 id 且不同 → 是不同推理流,拆开;
  // 缺省 id(部分 provider 不给 / 给空)时退回按相邻续写,避免「按 id 分」把同一段拆碎。
  if (
    isPresent(lastBlock.streamId) &&
    isPresent(incomingId) &&
    lastBlock.streamId !== incomingId
  ) {
    return -1
  }

  return lastIndex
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

  const thinkingBlockIndex = findMergeableThinkingBlockIndex(lastMessage.blocks, payload.id)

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
