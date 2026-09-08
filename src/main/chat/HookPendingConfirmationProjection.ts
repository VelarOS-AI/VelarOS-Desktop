import type { UserActionCard } from '@velaros-ai/agent/protocol'

interface HookPendingConfirmationProjection {
  confirmationId?: string
  message: string
  userActionCards: UserActionCard[]
}

/**
 * Headless 驱动必须拿到与界面同一张卡的动作参数与表单字段，才能构造合法回执。
 * 只投影 actionKinds 会让 submit_form / submit_input 卡不可驱动，最终逼调用方去翻 transcript 猜字段。
 */
function projectHookPendingConfirmation(
  message: string,
  cards?: Nullable<readonly UserActionCard[]>,
  confirmationId?: string
): HookPendingConfirmationProjection {
  return {
    confirmationId,
    message: message.slice(0, 600),
    userActionCards: [...(cards ?? [])],
  }
}

export { projectHookPendingConfirmation }
export type { HookPendingConfirmationProjection }
