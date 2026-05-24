import type { UserActionCard } from '@shared/types'

function shouldRenderUserActionCard(
  _card: UserActionCard,
  _activeUserActionCardIds: readonly string[] = []
): boolean {
  return true
}

export { shouldRenderUserActionCard }
