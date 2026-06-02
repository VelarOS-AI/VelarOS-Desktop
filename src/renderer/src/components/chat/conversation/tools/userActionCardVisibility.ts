import type { UserActionCard } from '@shared/types'

import { isUserActionCardConsumed } from './userActionCardConsumption.pure'

function shouldRenderUserActionCard(
  card: UserActionCard,
  sessionId: string,
  _activeUserActionCardIds: readonly string[] = []
): boolean {
  return !isUserActionCardConsumed(sessionId, card)
}

export { shouldRenderUserActionCard }
