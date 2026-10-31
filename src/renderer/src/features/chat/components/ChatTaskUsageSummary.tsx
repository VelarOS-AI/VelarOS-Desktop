import { type ReactElement, useMemo } from 'react'

import { isFiniteNumber, isPresent } from '@velaros-ai/core'
import { ChatTaskUsagePopover, type ChatTaskUsageTotals } from '@velaros-ai/ui/conversation'

import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { usageLedgerPage } from '@/hooks/chat/state/session/chatUsageLedger'
import { useI18n } from '@/i18n/core/I18nContext'

/** 从当前会话的请求账汇总本次任务的输入、输出与缓存命中。 */
export function ChatTaskUsageSummary({ sessionId }: { sessionId: string }): ReactElement {
  const { t, locale } = useI18n()
  const records = useChatStore(
    (state) =>
      state.chat.sessions.find((session) => session.id === sessionId)?.runtime.usageTelemetry
  )
  const startedAt = useChatStore(
    (state) =>
      state.chat.sessions.find((session) => session.id === sessionId)?.runtime.lastRunStartedAt
  )
  const summary = useMemo(() => {
    const result: ChatTaskUsageTotals = {
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      incompleteRequests: 0,
      cacheMissingRequests: 0,
    }
    if (!records) return result
    for (const entry of usageLedgerPage(records)) {
      if (isPresent(startedAt) && entry.timestamp < startedAt) continue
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
    }
    return result
  }, [records, startedAt])
  return (
    <ChatTaskUsagePopover
      locale={locale}
      total={summary}
      labels={{
        title: t('taskUsage.title'),
        requests: t('taskUsage.requests'),
        input: t('taskUsage.input'),
        output: t('taskUsage.output'),
        cache: t('taskUsage.cache'),
      }}
    />
  )
}
