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

/**
 * 起搏器入队时的思考去重（全链只在这一处）：到达原文以同 id 已登记原文开头时是累计快照，
 * 只取差量；其余一律是增量，原样返回。不能按尾部重叠裁剪——增量本来就可能以已有文本的
 * 结尾字符开头（"wel" + "l"、"120" + "0"），裁掉就吞字。
 */
export function getReasoningAppendText(previousText: string, nextText: string): string {
  if (previousText && nextText.startsWith(previousText)) return nextText.slice(previousText.length)

  return nextText
}

/**
 * 到这里的思考都是增量（起搏器吐出的切片、缓存与恢复回放的日志项；上游 StreamConsumer 保证
 * 每条流的思考只有一个来源），直接拼接、不再去重。
 */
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

function findMergeableThinkingBlockIndex(blocks: readonly ContentBlock[]): number {
  // 纯按「相邻」判定,不看 id:只有紧邻的最后一块是思考块才续写。
  //   - 中间夹了 tool-call/文本 → 是模型的另一段思考,自然拆成新块(修掉了旧代码
  //     跨过 tool-call 向前找、把工具前后两段不同思考并成一块的 bug)。
  //   - 紧邻的思考就是同一段,id 只在新建块时记下。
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
