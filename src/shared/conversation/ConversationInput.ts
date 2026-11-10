import { isFiniteNumber, isNull, isPlainObject, isString } from '@velaros-ai/velaros/core'

/** 主进程已登记任务的持久输入，与执行输出共用恢复序号和快照确认。 */
export const ConversationInputNotice = 'conversation-input'

export interface ConversationInputProjection {
  id: string
  text: string
  timestamp: number
  origin: { teamId: string; personId: string; sessionId: string; title: Nullable<string> }
}

export function isConversationInputProjection(
  value: unknown
): value is ConversationInputProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    isString(value.text) &&
    isFiniteNumber(value.timestamp) &&
    isPlainObject(value.origin) &&
    isString(value.origin.teamId) &&
    isString(value.origin.personId) &&
    isString(value.origin.sessionId) &&
    (isNull(value.origin.title) || isString(value.origin.title))
  )
}
