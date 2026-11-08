import type { ActRequestSummary } from '@velaros-ai/velaros/contracts'
import { isBoolean, isNull, isNumber, isPlainObject, isString } from '@velaros-ai/velaros/core'

/** Desktop 调试面的封存请求信封；数据解释由 Platform 持有。 */
export const ConversationRequestNotice = 'conversation-request'
export const ConversationRequestCacheEntries = 24
export interface ConversationRequestProjection {
  id: string
  turn: number
  repair: number
  summary: ActRequestSummary
}

/** 校验当前有界封存请求；直播与磁盘恢复遵守同一份合同。 */
export function isConversationRequestProjection(
  value: unknown
): value is ConversationRequestProjection {
  if (
    !isPlainObject(value) ||
    !isString(value.id) ||
    !value.id.startsWith('conversation:request:') ||
    !isNumber(value.turn) ||
    !Number.isSafeInteger(value.turn) ||
    value.turn < 1 ||
    !isNumber(value.repair) ||
    !Number.isSafeInteger(value.repair) ||
    value.repair < 0 ||
    !isPlainObject(value.summary)
  )
    return false
  const summary = value.summary
  return (
    isString(summary.model) &&
    isString(summary.fingerprint) &&
    (isNull(summary.inputTokens) ||
      (isNumber(summary.inputTokens) &&
        Number.isSafeInteger(summary.inputTokens) &&
        summary.inputTokens >= 0)) &&
    (isNull(summary.precision) ||
      summary.precision === 'exact' ||
      summary.precision === 'estimate') &&
    (isNull(summary.basis) || isString(summary.basis)) &&
    isNumber(summary.outputTokens) &&
    Number.isSafeInteger(summary.outputTokens) &&
    summary.outputTokens >= 0 &&
    isString(summary.system) &&
    summary.system.length <= 8000 &&
    isString(summary.messages) &&
    summary.messages.length <= 24000 &&
    isBoolean(summary.systemTruncated) &&
    isBoolean(summary.messagesTruncated) &&
    isBoolean(summary.mediaOmitted)
  )
}
