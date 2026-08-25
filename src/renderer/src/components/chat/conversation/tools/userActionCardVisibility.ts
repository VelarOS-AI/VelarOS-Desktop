import { shouldHideConsumedUserActionCard } from '@velaros-ai/ui/conversation'
import type { ContentBlock } from '@velaros-ai/ui/conversation/contracts'

type UserActionCardBlock = Extract<ContentBlock, { type: 'user-action-card' }>

/**
 * transcript 里这张卡该不该渲染。
 *
 * 判据只读 block 自身的结算记录。当前展示策略是 `disable`（审批留痕），
 * 所以已作答的卡会以灰显形态留在 transcript 里。
 */
function shouldRenderUserActionCard(block: UserActionCardBlock): boolean {
  const resolution = block.resolution
  const consumed = !!resolution
  const timedOut = !!resolution?.timedOut

  return !shouldHideConsumedUserActionCard(consumed, timedOut)
}

export { shouldRenderUserActionCard }
