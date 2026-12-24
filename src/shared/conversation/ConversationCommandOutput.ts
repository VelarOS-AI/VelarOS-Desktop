import {
  type ConversationCommandOutputProjection,
  ConversationCommandOutputMaxChars,
} from '@velaros-ai/host-runtime/ConversationContracts'
import { isPlainObject, isString } from '@velaros-ai/velaros/core'

/**
 * 脚本卡上的运行中输出：Node 执行进程跑着时刚吐出的末尾一段，按脚本卡发；调用有了结果或运行收尾
 * 时发空串清掉。它只是展示，不进会话记录。
 */
export const ConversationCommandOutputNotice = 'conversation-command-output'

export type { ConversationCommandOutputProjection }

export function isConversationCommandOutputProjection(
  value: unknown
): value is ConversationCommandOutputProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    isString(value.text) &&
    value.text.length <= ConversationCommandOutputMaxChars
  )
}
