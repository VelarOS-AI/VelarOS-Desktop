import type { StreamReasoningPayload, TextBlock, ThinkingBlock } from '@velaros-ai/agent/protocol'
import { last } from '@velaros-ai/core'

import type { ProductConversationContentBlock } from '@shared/conversation/ProductConversation'
import type { ChatSession } from '@hooks/chat'

type ContentBlock = ProductConversationContentBlock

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

function findMergeableThinkingBlockIndex(blocks: readonly ContentBlock[]): number {
  // 纯按「相邻」判定,不看 id:只有紧邻的最后一块是思考块才续写。
  //   - 中间夹了 tool-call/文本 → 是模型的另一段思考,自然拆成新块(修掉了旧代码
  //     跨过 tool-call 向前找、把工具前后两段不同思考并成一块的 bug)。
  //   - 不引入 id 拆分:部分 provider 几乎每个 reasoning 增量都换一个 id,
  //     一旦按 id 拆,一整段思考会被打散成大量碎块。id 在这里不可靠,一律忽略。
  const lastIndex = blocks.length - 1
  const lastBlock = blocks[lastIndex]
  if (!lastBlock || lastBlock.type !== 'thinking') return -1

  return lastIndex
}

export function applyDeltaToSession(session: ChatSession, chunk: string): ChatSession {
  const lastMessage = last(session.messages)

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
  const lastMessage = last(session.messages)

  if (!lastMessage || lastMessage.role !== 'assistant') return clearConnectionRetryState(
      appendAssistantMessage(
        session,
        createAssistantMessage([makeThinkingBlock(payload.text, payload.id)])
      )
    )

  const thinkingBlockIndex = findMergeableThinkingBlockIndex(lastMessage.blocks)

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
