import { type ConversationTextProjection } from '@velaros-ai/host-runtime/ConversationContracts'
import { isPlainObject, isString, isUndefined } from '@velaros-ai/velaros/core'

/** Platform 的正文预览和协议接纳共用既有 notice 信封与恢复序号。 */
export const ConversationTextNotice = 'conversation-text'

export type { ConversationTextProjection }

/** 校验跨进程传来的正文投影，避免未知 notice 修改消息。 */
export function isConversationTextProjection(value: unknown): value is ConversationTextProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    value.id.startsWith('conversation:') &&
    isString(value.runId) &&
    isString(value.turnId) &&
    isString(value.text) &&
    (isUndefined(value.parentInput) ||
      (isPlainObject(value.parentInput) &&
        (isUndefined(value.parentInput.appliedTurnId) ||
          isString(value.parentInput.appliedTurnId)))) &&
    isString(value.phase) &&
    ['preview', 'accepted', 'rejected'].includes(value.phase)
  )
}
