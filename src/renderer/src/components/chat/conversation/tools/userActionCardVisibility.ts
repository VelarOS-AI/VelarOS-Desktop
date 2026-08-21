import { shouldHideConsumedUserActionCard } from '@velaros-ai/ui/conversation'
import type { ContentBlock } from '@velaros-ai/ui/conversation/contracts'

type UserActionCardBlock = Extract<ContentBlock, { type: 'user-action-card' }>

/**
 * transcript 里这张卡该不该渲染。
 *
 * 判据只有两条，且都读 block 自身（结算记录随会话存档走，不再问 localStorage）：
 *  1. 同一张非阻塞卡正挂在顶栏坞位上 → transcript 不重复渲染一份；
 *  2. 已结算且展示策略为 `hide` → 不渲染。当前策略是 `disable`（审批留痕），所以已作答的卡
 *     会以灰显形态留在 transcript 里。
 */
function shouldRenderUserActionCard(
  block: UserActionCardBlock,
  activeUserActionCardIds: readonly string[] = []
): boolean {
  const resolution = block.resolution
  const consumed = !!resolution
  const timedOut = !!resolution?.timedOut
  if (!block.card.blocking && !timedOut && activeUserActionCardIds.includes(block.card.id))
    return false

  return !shouldHideConsumedUserActionCard(consumed, timedOut)
}

export { shouldRenderUserActionCard }
