import type { ChatTaskUsageTotals } from '@velaros-ai/ui/conversation'
import { isFiniteNumber } from '@velaros-ai/velaros/core'

import {
  type ChatUsageRecords,
  createUsageLedgerAggregation,
} from '@/hooks/chat/state/session/chatUsageLedger'

const empty: ChatTaskUsageTotals = {
  requests: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  incompleteRequests: 0,
  cacheMissingRequests: 0,
  cacheKnownRequests: 0,
  cacheKnownInputTokens: 0,
  cacheKnownReadTokens: 0,
}

/** 会话账本按请求去重；只累计主线模型已结算的用量，缺少缓存读数不进入命中率分母。 */
const sessionUsage = createUsageLedgerAggregation<ChatTaskUsageTotals>({
  empty,
  record: (entry) => {
    const { inputTokens, outputTokens } = entry
    if (
      entry.source !== 'provider' ||
      entry.scope === 'auxiliary' ||
      (!entry.scope && entry.requestId.startsWith('context:')) ||
      entry.coverage === 'unknown' ||
      entry.coverage === 'inflight' ||
      !isFiniteNumber(inputTokens) ||
      inputTokens < 0 ||
      !isFiniteNumber(outputTokens) ||
      outputTokens < 0
    )
      return empty
    const cached = entry.cacheReadInputTokens ?? entry.cachedInputTokens
    const known =
      inputTokens > 0 && isFiniteNumber(cached) && cached >= 0 && cached <= inputTokens
    return {
      requests: 1,
      inputTokens,
      outputTokens,
      cacheReadTokens: known ? cached : 0,
      incompleteRequests: 0,
      cacheMissingRequests: known ? 0 : 1,
      cacheKnownRequests: known ? 1 : 0,
      cacheKnownInputTokens: known ? inputTokens : 0,
      cacheKnownReadTokens: known ? cached : 0,
    }
  },
  merge: (left, right) => ({
    requests: left.requests + right.requests,
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    cacheReadTokens: left.cacheReadTokens + right.cacheReadTokens,
    incompleteRequests: 0,
    cacheMissingRequests: left.cacheMissingRequests + right.cacheMissingRequests,
    cacheKnownRequests: left.cacheKnownRequests + right.cacheKnownRequests,
    cacheKnownInputTokens: left.cacheKnownInputTokens + right.cacheKnownInputTokens,
    cacheKnownReadTokens: left.cacheKnownReadTokens + right.cacheKnownReadTokens,
  }),
})

export function summarizeChatTaskUsage(records?: ChatUsageRecords): ChatTaskUsageTotals {
  return records ? sessionUsage(records) : empty
}
