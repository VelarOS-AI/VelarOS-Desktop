import type { ChatMessage } from '@velaros/core/types'

import { makeTextBlock } from '@hooks/chat/state/session/chatSessionState'

interface CreatePreflightDecisionPendingMessageInput {
  id: string
  input: string
  createdAt: number
}

export function createPreflightDecisionPendingMessage({
  id,
  input,
  createdAt,
}: CreatePreflightDecisionPendingMessageInput): Nullable<ChatMessage> {
  const text = input.trim()
  if (text.isBlank) return null

  return {
    id,
    role: 'user',
    blocks: [makeTextBlock(text)],
    guidanceStatus: 'awaiting-decision',
    timestamp: createdAt,
  }
}
