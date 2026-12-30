import type { ChatReview } from '@velaros/ipc'
import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'
import type { ConversationView } from '@velaros-ai/ui/conversation'
type AnchoredReview = ChatReview & { sessionId: string }
const empty = new Map<string, AnchoredReview>()
export function reviewsByReply(
  { sessionId, messages }: Pick<ConversationView, 'sessionId' | 'messages'>,
  rows: ChatReview[]
) {
  if (!rows.length) return empty
  const inputs = new Map(rows.map((row) => [row.inputId, row]))
  const result = new Map<string, AnchoredReview>()
  let active: ChatReview | undefined
  let last: string | undefined
  for (const message of messages) {
    if (isConversationTurnInputMessage(message)) {
      active = inputs.get(message.id)
      last = undefined
    } else if (active && message.role === 'assistant') {
      if (last) result.delete(last)
      last = message.id
      result.set(last, { sessionId, ...active })
    }
  }
  return result
}
