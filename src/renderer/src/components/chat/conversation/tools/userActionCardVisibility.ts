import type { UserActionCard } from '@shared/types'

import { isUserActionCardConsumed } from './userActionCardConsumption.pure'
import { shouldHideConsumedUserActionCard } from './userActionCardConsumedDisplay.pure'

function shouldRenderUserActionCard(
  card: UserActionCard,
  sessionId: string,
  _activeUserActionCardIds: readonly string[] = []
): boolean {
  const consumed = isUserActionCardConsumed(sessionId, card)
  return !shouldHideConsumedUserActionCard(consumed)
}

export { shouldRenderUserActionCard }
