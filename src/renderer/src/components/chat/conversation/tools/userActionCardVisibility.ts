import type { UserActionCard } from '@velaros/core/types'

import { shouldHideConsumedUserActionCard } from '@utils/chat/userActionCard.utils'
import { isUserActionCardConsumed } from '@utils/chat/userActionCard.utils'

function shouldRenderUserActionCard(
  card: UserActionCard,
  sessionId: string,
  _activeUserActionCardIds: readonly string[] = []
): boolean {
  const consumed = isUserActionCardConsumed(sessionId, card)
  return !shouldHideConsumedUserActionCard(consumed)
}

export { shouldRenderUserActionCard }
