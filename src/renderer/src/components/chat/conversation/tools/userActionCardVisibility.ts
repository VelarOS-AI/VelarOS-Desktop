import type { UserActionCard } from '@shared/types'

function shouldRenderUserActionCard(
  card: UserActionCard,
  activeUserActionCardIds: readonly string[] = []
): boolean {
  return !card.blocking || activeUserActionCardIds.includes(card.id)
}

export { shouldRenderUserActionCard }
