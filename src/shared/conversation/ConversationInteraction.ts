import type { InteractionBlock } from '@velaros/ipc/protocol'

/**
 * 与用户的交互卡沿用可靠 notice 通道：模型的提问、表单、确认与能力申请，以及宿主要用户点头的危险命令和登录墙，
 * 每个请求一张卡，画在运行消息里；回答、跳过或运行收尾都原位更新这张卡。
 */
export const ConversationInteractionNotice = 'conversation-interaction'

/** 一张交互卡的整份内容，外加它所在的运行。 */
export type ConversationInteractionProjection = Omit<InteractionBlock, 'type'> & { runId: string }

/** 说明、补充与回答文字的上限：说明与回答同 Platform 的约定，补充只给看个大概。 */
export const ConversationInteractionLimits = Object.freeze({
  messageChars: 8000,
  detailChars: 4000,
  answerChars: 8000,
})
