import { type ReactElement, useMemo } from 'react'

import { ChatTaskUsagePopover } from '@velaros-ai/ui/conversation'

import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { useI18n } from '@/i18n/core/I18nContext'

import { summarizeChatTaskUsage } from './taskUsageSummary.pure'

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
  const summary = useMemo(() => summarizeChatTaskUsage(records, startedAt), [records, startedAt])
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
        cacheKnown: t('taskUsage.cacheKnown'),
        coverage: t('taskUsage.coverage'),
      }}
    />
  )
}
