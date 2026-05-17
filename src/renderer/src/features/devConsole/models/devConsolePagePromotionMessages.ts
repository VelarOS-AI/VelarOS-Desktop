import type { ChatMessage } from '@shared/types'
import {
  extractSelfIterationPromotionIntent,
  type SelfIterationPromotionIntent,
  stripSelfIterationPromotionIntentFromText,
} from '@/features/devConsole/selfIteration/selfIterationPromotionIntent'

export function stripPromotionIntentFromAssistantMessages(
  messages: readonly ChatMessage[]
): ChatMessage[] {
  return messages.map((entry) => {
    if (entry.role !== 'assistant') {
      return entry
    }
    return {
      ...entry,
      blocks: entry.blocks.map((block) =>
        block.type === 'text'
          ? { ...block, text: stripSelfIterationPromotionIntentFromText(block.text) }
          : block
      ),
    }
  })
}

export interface LatestAssistantPromotionIntent {
  messageId: string
  intent: SelfIterationPromotionIntent
}

export function pickLatestAssistantPromotionIntent(
  messages: readonly ChatMessage[]
): Nullable<LatestAssistantPromotionIntent> {
  const assistantMessage = [...messages].reverse().find((entry) => entry.role === 'assistant')
  if (!assistantMessage) {
    return null
  }

  const text = assistantMessage.blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
  const intent = extractSelfIterationPromotionIntent(text)

  return intent
    ? {
        messageId: assistantMessage.id,
        intent,
      }
    : null
}
