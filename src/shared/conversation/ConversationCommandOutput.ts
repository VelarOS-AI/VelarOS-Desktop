import { isPlainObject, isString } from '@velaros-ai/core'

/**
 * 脚本卡上的运行中输出：`velaros:shell` 的前台命令跑着时刚吐出的末尾一段，按脚本卡发；调用有了结果或运行收尾
 * 时发空串清掉。它只是展示，不进会话记录。
 */
export const ConversationCommandOutputNotice = 'conversation-command-output'

export interface ConversationCommandOutputProjection {
  /** 脚本卡 id。 */
  id: string
  /** 正在跑的那次调用刚吐出的末尾一段，去掉了终端控制序列；空串表示没有在跑的输出了。 */
  text: string
}

/** 每张卡最多带多少字符：界面只露最后几行，多了白占通道。 */
export const ConversationCommandOutputMaxChars = 2_000

export function isConversationCommandOutputProjection(
  value: unknown
): value is ConversationCommandOutputProjection {
  return isPlainObject(value) && isString(value.id) && isString(value.text)
}
