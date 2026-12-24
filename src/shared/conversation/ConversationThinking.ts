import {
  type ConversationThinkingProjection,
  ConversationThinkingMaxChars,
} from '@velaros-ai/host-runtime/ConversationContracts'
import { isPlainObject, isString } from '@velaros-ai/velaros/core'

/** 模型的思考摘要沿用可靠 notice 通道：一个模型回合一段思考，同一段按 id 原位替换。 */
export const ConversationThinkingNotice = 'conversation-thinking'

export type { ConversationThinkingProjection }

/** 校验跨进程传来的思考投影，避免未知 notice 修改消息。 */
export function isConversationThinkingProjection(
  value: unknown
): value is ConversationThinkingProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    value.id.startsWith('conversation:thinking:') &&
    isString(value.runId) &&
    isString(value.turnId) &&
    isString(value.text) &&
    value.text.length <= ConversationThinkingMaxChars &&
    isString(value.phase) &&
    ['update', 'rejected'].includes(value.phase)
  )
}
