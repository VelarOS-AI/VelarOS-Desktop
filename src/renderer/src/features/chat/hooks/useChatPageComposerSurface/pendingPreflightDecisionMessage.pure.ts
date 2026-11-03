import { isBlank } from '@velaros-ai/velaros/core'

import type { ChatMessage } from '@/hooks/chat/runtime/models/chatTypes'
import { makeTextBlock } from '@/hooks/chat/state/session/chatSessionFactories'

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
  if (isBlank(text)) return null

  return {
    id,
    role: 'user',
    conversationKind: 'turn-input',
    blocks: [makeTextBlock(text)],
    guidanceStatus: 'awaiting-decision',
    timestamp: createdAt,
  }
}
