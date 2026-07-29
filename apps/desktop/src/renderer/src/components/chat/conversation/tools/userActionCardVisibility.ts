import { shouldHideConsumedUserActionCard } from '@velaros-ai/ui/conversation'
import type { UserActionCard } from '@velaros-ai/ui/conversation/contracts'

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
