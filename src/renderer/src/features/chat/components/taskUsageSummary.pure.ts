import type { ChatTaskUsageTotals } from '@velaros-ai/ui/conversation'
import { isFiniteNumber, isPresent } from '@velaros-ai/velaros/core'

import { type ChatUsageRecords, usageLedgerPage } from '@/hooks/chat/state/session/chatUsageLedger'

/** 缓存比例使用同一组已知请求的输入与缓存事实，不把缺失字段补成零命中。 */
export function summarizeChatTaskUsage(
  records?: ChatUsageRecords,
  startedAt?: LooseOptional<number>
): ChatTaskUsageTotals {
  const result: ChatTaskUsageTotals = {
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
  if (!records) return result
  for (const entry of usageLedgerPage(records)) {
    if (isPresent(startedAt) && entry.timestamp < startedAt) continue
    if (entry.scope === 'auxiliary' || (!entry.scope && entry.requestId.startsWith('context:')))
      continue
    result.requests++
    result.inputTokens += entry.inputTokens ?? 0
    result.outputTokens += entry.outputTokens ?? 0
    result.cacheReadTokens += entry.cacheReadInputTokens ?? 0
    if (
      !isFiniteNumber(entry.inputTokens) ||
      !isFiniteNumber(entry.outputTokens) ||
      entry.coverage === 'unknown' ||
      entry.coverage === 'inflight'
    )
      result.incompleteRequests++
    if (!isFiniteNumber(entry.cacheReadInputTokens) || !isFiniteNumber(entry.inputTokens))
      result.cacheMissingRequests++
    if (
      entry.coverage !== 'inflight' &&
      isFiniteNumber(entry.inputTokens) &&
      entry.inputTokens >= 0 &&
      isFiniteNumber(entry.cacheReadInputTokens) &&
      entry.cacheReadInputTokens >= 0
    ) {
      result.cacheKnownRequests++
      result.cacheKnownInputTokens += entry.inputTokens
      result.cacheKnownReadTokens += entry.cacheReadInputTokens
    }
  }
  return result
}
