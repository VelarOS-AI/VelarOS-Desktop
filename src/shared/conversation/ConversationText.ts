import { isPlainObject, isString } from '@velaros-ai/core'

/** Platform 的正文预览和协议接纳共用既有 notice 信封与恢复序号。 */
export const ConversationTextNotice = 'conversation-text'

export interface ConversationTextProjection {
  /** 同一模型回合的稳定展示身份。 */
  id: string
  /** preview 是 Platform 已拼接的完整预览；accepted 替换正文；rejected 撤回预览。 */
  phase: 'preview' | 'accepted' | 'rejected'
  /** 完整预览或已经被协议接受的完整正文。 */
  text: string
}

/** 校验跨进程传来的正文投影，避免未知 notice 修改消息。 */
export function isConversationTextProjection(value: unknown): value is ConversationTextProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    value.id.startsWith('conversation:') &&
    isString(value.text) &&
    ['preview', 'accepted', 'rejected'].includes(String(value.phase))
  )
}

/** 尚未被协议接受的预览不能作为重启后已完成的回答恢复。 */
export function isConversationPreviewId(id: string): boolean {
  return id.startsWith('conversation:') && id.endsWith(':preview')
}
