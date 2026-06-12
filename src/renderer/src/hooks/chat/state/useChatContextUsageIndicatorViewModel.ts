import { type CSSProperties, useMemo, useState } from 'react'

import { ContextUsageManualCompactionPercent } from '@velaros/core/utils/contextUsage'

import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import { useTimeout } from '@hooks/generic'
import {
  buildChatContextUsageDisplayMetrics,
  buildChatContextUsageSnapshot,
} from '@utils/chat/chatContextUsage.utils'
import {
  ContextCompactionVisualDurationMs,
  isContextCompactionVisible,
} from '@utils/chat/chatStatus.utils'
import {
  estimateSessionCost,
  formatMessageCostEstimate,
} from '@utils/chat/messageCostEstimate.utils'
import { formatBadgePercent } from '@utils/format/numberFormat.utils'
import { useI18n } from '@/i18n'

export interface ChatContextUsageIndicatorViewModel {
  hidden: boolean
  isIconOnly: boolean
  isCompacting: boolean
  canRequestManualCompaction: boolean
  requestContextCompaction: () => void
  ariaLabel: string
  actionLabel: string
  badgeLabel: string
  progressStyle: CSSProperties
  rootClassNameArgs: {
    tone: string
    isCompacting: boolean
    isIconOnly: boolean
  }
  tooltip: {
    tokenPercentLabel: string
    usedTokenLabel: string
    totalTokenLabel: string
    zoneBreakdownLabel: Nullable<string>
    zoneRows: Array<{
      zone: string
      usedTokens: number
      limitTokens: number
      overBudgetTokens: number
      usagePercent: number
      pressureLabel: string
    }>
    sessionCostLabel: Nullable<string>
    sessionCostTitle: string
  }
}

export function useChatContextUsageIndicatorViewModel(
  variant: 'badge' | 'icon' = 'badge'
): ChatContextUsageIndicatorViewModel {
  const { t, locale } = useI18n()
  const { currentSession, requestContextCompaction } = useChat()
  const { config } = useChatConfig()
  const [renderClock, setRenderClock] = useState(() => Date.now())
  const selectedProvider = currentSession.selectedProvider ?? config.provider
  const selectedModel = currentSession.selectedModel || config.model
  const usage = useMemo(
    () =>
      buildChatContextUsageSnapshot({
        messages: currentSession.messages,
        turnContexts: currentSession.turnContexts,
        lastRuntimeEstimate: currentSession.runtime.lastContextUsageEstimate,
        selectedModel,
        systemPromptAppend: config.systemPromptAppend,
        includeEmpty: variant === 'icon',
      }),
    [
      variant,
      currentSession.messages,
      currentSession.turnContexts,
      currentSession.runtime.lastContextUsageEstimate,
      selectedModel,
      config.systemPromptAppend,
    ]
  )
  const sessionCostEstimate = useMemo(
    () =>
      estimateSessionCost({
        provider: selectedProvider,
        model: selectedModel,
        messages: currentSession.messages,
        turnContexts: currentSession.turnContexts,
        usageTelemetry: currentSession.runtime.usageTelemetry,
      }),
    [
      selectedProvider,
      currentSession.messages,
      currentSession.runtime.usageTelemetry,
      currentSession.turnContexts,
      selectedModel,
    ]
  )

  const compactionVisualDelayMs = useMemo(() => {
    const lastCompactionAt = currentSession.runtime.lastContextCompactionAt

    if (
      currentSession.runtime.status !== 'running' ||
      !isNumber(lastCompactionAt) ||
      currentSession.runtime.isContextCompacting
    ) return undefined

    const remaining = lastCompactionAt + ContextCompactionVisualDurationMs - Date.now()
    return optionalWhen(remaining > 0, remaining)
  }, [
    currentSession.runtime.isContextCompacting,
    currentSession.runtime.lastContextCompactionAt,
    currentSession.runtime.status,
  ])

  useTimeout(() => {
    setRenderClock(Date.now())
  }, compactionVisualDelayMs)

  const isIconOnly = variant === 'icon'
  const compactionStatus = currentSession.runtime.contextCompaction.status
  const isManualCompacting = compactionStatus === 'compacting'
  const isPendingAfterRun = compactionStatus === 'pending-after-run'
  const isAutoArmed = compactionStatus === 'auto-armed'
  const isFailed = compactionStatus === 'failed'
  const isCompacting =
    isManualCompacting || isContextCompactionVisible(currentSession.runtime, renderClock)
  const canRequestManualCompaction =
    !!usage &&
    usage.percent > ContextUsageManualCompactionPercent &&
    !isCompacting &&
    !isPendingAfterRun &&
    !isAutoArmed
  const { tokenPercentLabel, usedTokenLabel, totalTokenLabel, zoneBreakdownLabel, zoneRows } = usage
    ? buildChatContextUsageDisplayMetrics(usage, locale, currentSession.runtime.lastContextUsageEstimate)
    : {
        tokenPercentLabel: '',
        usedTokenLabel: '',
        totalTokenLabel: '',
        zoneBreakdownLabel: null,
        zoneRows: [],
      }
  const sessionCostLabel = sessionCostEstimate
    ? formatMessageCostEstimate(locale, sessionCostEstimate.usd)
    : null
  const sessionCostTitle = locale.startsWith('zh') ? '费用' : 'Cost'
  const sessionCostAria = sessionCostLabel ? `, ${sessionCostTitle}: ${sessionCostLabel}` : ''
  const ringProgress = usage ? `${Math.min(100, Math.max(0, usage.percent))}%` : '0%'
  const actionLabel = canRequestManualCompaction
    ? t('topBar.contextUsageManualReady')
    : isPendingAfterRun
      ? t('topBar.contextUsagePendingAfterRun')
      : isAutoArmed
        ? t('topBar.contextUsageAutoArmed')
        : isManualCompacting
          ? t('topBar.contextUsageCompactingDetail')
          : isFailed
            ? t('topBar.contextUsageRetry')
            : t('topBar.contextUsageManualUnavailable')
  const ariaLabel = isCompacting
    ? `${t('topBar.contextUsage')}: ${t('topBar.contextUsageCompactingDetail')}, ${t('topBar.contextTokenEstimate')}: ${usedTokenLabel} / ${totalTokenLabel} tokens${sessionCostAria}`
    : `${t('topBar.contextUsage')}: ${t('topBar.contextTokenEstimate')}: ${tokenPercentLabel}, ${usedTokenLabel} / ${totalTokenLabel} tokens${sessionCostAria}`
  const progressStyle = {
    '--usage-progress': ringProgress,
  } as CSSProperties
  const badgeLabel = isCompacting
    ? t('topBar.contextUsageCompactingShort')
    : usage
      ? formatBadgePercent(usage.percent)
      : ''

  return {
    hidden: !usage,
    isIconOnly,
    isCompacting,
    canRequestManualCompaction,
    requestContextCompaction,
    ariaLabel,
    actionLabel,
    badgeLabel,
    progressStyle,
    rootClassNameArgs: {
      tone: usage?.tone ?? 'normal',
      isCompacting,
      isIconOnly,
    },
    tooltip: {
      tokenPercentLabel,
      usedTokenLabel,
      totalTokenLabel,
      zoneBreakdownLabel,
      zoneRows,
      sessionCostLabel,
      sessionCostTitle,
    },
  }
}
