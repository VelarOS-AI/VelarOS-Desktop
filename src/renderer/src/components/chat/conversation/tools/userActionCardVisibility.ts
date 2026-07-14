import type { UserActionCard } from '@velaros/core/types'

import { isUserActionCardTimedOut } from '@utils/chat/userActionCard.utils'
import { shouldHideConsumedUserActionCard } from '@utils/chat/userActionCard.utils'
import { isUserActionCardConsumed } from '@utils/chat/userActionCard.utils'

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
