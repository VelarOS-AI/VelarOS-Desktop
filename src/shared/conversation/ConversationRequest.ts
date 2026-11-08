import type { ActRequestSummary } from '@velaros-ai/velaros/contracts'
import { isBoolean, isNumber, isPlainObject, isString } from '@velaros-ai/velaros/core'
import { ModelRequestAuditLimits } from '@velaros-ai/velaros/model/contracts'

/** Desktop 调试面的有界请求元数据信封；数据解释由 Platform 持有。 */
export const ConversationRequestNotice = 'conversation-request'
export const ConversationRequestCacheEntries = 24
export interface ConversationRequestProjection {
  id: string
  turn: number
  repair: number
  summary: ActRequestSummary
}

/** 校验当前请求元数据；直播与磁盘恢复共用合同，不接收正文或旧摘要字段。 */
export function isConversationRequestProjection(
  value: unknown
): value is ConversationRequestProjection {
  if (
    !isPlainObject(value) ||
    Object.keys(value).some((key) => !['id', 'turn', 'repair', 'summary'].includes(key)) ||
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
  const {
    model,
    modelTruncated,
    fingerprint,
    inputTokens,
    precision,
    basis,
    basisTruncated,
    outputTokens,
    messageCount,
    toolCount,
    ...unknown
  } = value.summary
  return (
    Object.keys(unknown).length === 0 &&
    isString(model) &&
    model.length <= ModelRequestAuditLimits.modelChars &&
    isBoolean(modelTruncated) &&
    isString(fingerprint) &&
    /^[0-9a-f]{16}$/u.test(fingerprint) &&
    isNonnegativeInteger(inputTokens) &&
    (precision === 'exact' || precision === 'estimate') &&
    isString(basis) &&
    basis.length <= ModelRequestAuditLimits.basisChars &&
    isBoolean(basisTruncated) &&
    isNonnegativeInteger(outputTokens) &&
    outputTokens > 0 &&
    isNonnegativeInteger(messageCount) &&
    isNonnegativeInteger(toolCount)
  )
}

function isNonnegativeInteger(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value) && value >= 0
}
