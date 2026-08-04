import type { ThinkingBlock } from '@velaros-ai/agent/protocol'

import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

export interface ThinkingTranslationTarget {
  session: ChatSession
  block: ThinkingBlock
}

export function findThinkingTranslationTarget(
  sessions: readonly ChatSession[],
  messageId: string,
  blockIndex: number
): Nullable<ThinkingTranslationTarget> {
  for (const session of sessions) {
    const message = session.messages.find((item) => item.id === messageId)
    if (!message || message.role !== 'assistant') continue

    const block = message.blocks[blockIndex]
    if (block?.type !== 'thinking') continue

    return { session, block }
  }

  return null
}
