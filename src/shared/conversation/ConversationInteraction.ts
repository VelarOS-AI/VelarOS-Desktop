import { type InteractionBlock, isContentBlock } from '@velaros/ipc/protocol'

import { isPlainObject, isString } from '@velaros-ai/velaros/core'

/**
 * 与用户的交互卡沿用可靠 notice 通道：模型的提问、表单、确认与能力申请，以及宿主要用户点头的危险命令和登录墙，
 * 每个请求一张卡，画在运行消息里；回答、跳过或运行收尾都原位更新这张卡。
 */
export const ConversationInteractionNotice = 'conversation-interaction'

/** 一张交互卡的整份内容，外加它所在的运行。 */
export type ConversationInteractionProjection = Omit<InteractionBlock, 'type'> & { runId: string }

/** 说明与回答文字的上限，同 Platform 的约定。 */
export const ConversationInteractionLimits = Object.freeze({
  messageChars: 8000,
  answerChars: 8000,
})

/** 直播与存盘使用同一消息块合同，投影只额外校验运行身份与说明长度。 */
export function isConversationInteractionProjection(
  value: unknown
): value is ConversationInteractionProjection {
  if (!isPlainObject(value) || !isString(value.runId)) return false
  const block = { ...value, type: 'interaction' as const }
  return isContentBlock(block) && block.message.length <= ConversationInteractionLimits.messageChars
}
