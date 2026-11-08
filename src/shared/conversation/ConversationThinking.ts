import { isPlainObject, isString } from '@velaros-ai/velaros/core'

/** 模型的思考摘要沿用可靠 notice 通道：一个模型回合一段思考，同一段按 id 原位替换。 */
export const ConversationThinkingNotice = 'conversation-thinking'

/** 一段思考的展示上限：与 Platform 单条响应的转发上限相同，更长的不会到这里。 */
export const ConversationThinkingMaxChars = 200_000

export interface ConversationThinkingProjection {
  /** 思考身份：`conversation:thinking:${runId}:${turnId}`。 */
  id: string
  /** 所属运行与模型回合；渲染层把它归进这次运行的助手消息，排在同一回合的正文前面。 */
  runId: string
  turnId: string
  /** update 带这一回合到目前为止的完整思考；rejected 表示这一回合的响应作废，撤掉它的思考。 */
  phase: 'update' | 'rejected'
  text: string
}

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
