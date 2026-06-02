import type { UserActionCardAction } from '@shared/types'

export function cardHasRejectAction(
  entries: ReadonlyArray<{ action: UserActionCardAction }>
): boolean {
  return entries.some((entry) => entry.action.kind === 'reject')
}
