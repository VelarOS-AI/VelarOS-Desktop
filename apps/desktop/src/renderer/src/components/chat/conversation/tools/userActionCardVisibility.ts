import { shouldHideConsumedUserActionCard } from '@velaros-ai/conversation-ui'
import type { UserActionCard } from '@velaros-ai/conversation-ui/contracts'

import { isUserActionCardConsumed, isUserActionCardTimedOut } from '@utils/chat/userActionCard.utils'

function shouldRenderUserActionCard(
  card: UserActionCard,
  sessionId: string,
  _activeUserActionCardIds: readonly string[] = []
): boolean {
  const consumed = isUserActionCardConsumed(sessionId, card)
  const timedOut = isUserActionCardTimedOut(sessionId, card.id)
  if (!card.blocking && !timedOut && _activeUserActionCardIds.includes(card.id)) return false

  return !shouldHideConsumedUserActionCard(consumed, timedOut)
}

export { shouldRenderUserActionCard }
