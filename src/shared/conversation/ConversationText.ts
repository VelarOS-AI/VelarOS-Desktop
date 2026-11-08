import { isPlainObject, isString, isUndefined } from '@velaros-ai/velaros/core'

/** Platform 的正文预览和协议接纳共用既有 notice 信封与恢复序号。 */
export const ConversationTextNotice = 'conversation-text'

export interface ConversationTextProjection {
  /** 同一模型回合的稳定展示身份。 */
  id: string
  /** 所属运行与模型回合；渲染层按运行把回合正文和脚本卡归进同一条助手消息。 */
  runId: string
  turnId: string
  /** preview 是完整预览；accepted 正常结束；rejected 表示控制校验失败，正文仍保留。 */
  phase: 'preview' | 'accepted' | 'rejected'
  /** 完整正文；rejected 也携带已有正文，文本展示不代表工具执行或任务完成。 */
  text: string
  /** 父发送消息的实际请求归属；缺席时尚未纳入。 */
  parentInput?: { appliedTurnId?: string }
}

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
