import { type CSSProperties, useMemo, useState } from 'react'

import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import { useTimeout } from '@hooks/generic'
import {
  buildChatContextUsageDisplayMetrics,
  buildChatContextUsageSnapshot,
  resolveChatContextUsageIndicatorActionState,
} from '@utils/chat/chatContextUsage.utils'
import {
  ContextCompactionVisualDurationMs,
  isContextCompactionVisible,
} from '@utils/chat/chatStatus.utils'
import { formatBadgePercent } from '@utils/format/numberFormat.utils'
import { useI18n } from '@/i18n'

export interface ChatContextUsageIndicatorViewModel {
  hidden: boolean
  isIconOnly: boolean
  isCompacting: boolean
  ariaLabel: string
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
  }
}

export function useChatContextUsageIndicatorViewModel(
  variant: 'badge' | 'icon' = 'badge'
): ChatContextUsageIndicatorViewModel {
  const { t, locale } = useI18n()
  const { currentSession } = useChat()
  const { config } = useChatConfig()
  const [renderClock, setRenderClock] = useState(() => Date.now())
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
  const isCompacting =
    isManualCompacting || isContextCompactionVisible(currentSession.runtime, renderClock)
  const { tokenPercentLabel, usedTokenLabel, totalTokenLabel } = usage
    ? buildChatContextUsageDisplayMetrics(usage, locale, currentSession.runtime.lastContextUsageEstimate)
    : {
        tokenPercentLabel: '',
        usedTokenLabel: '',
        totalTokenLabel: '',
      }
  const ringProgress = usage ? `${Math.min(100, Math.max(0, usage.percent))}%` : '0%'
  const actionState = resolveChatContextUsageIndicatorActionState({
    percent: usage?.percent ?? 0,
    status: compactionStatus,
    isCompacting,
  })
  const stateLabel = actionState.stateLabelKey ? t(actionState.stateLabelKey) : null
  const stateAria = stateLabel ? `, ${stateLabel}` : ''
  const ariaLabel = isCompacting
    ? `${t('topBar.contextUsage')}: ${t('topBar.contextUsageCompactingDetail')}, ${t('topBar.contextTokenEstimate')}: ${usedTokenLabel} / ${totalTokenLabel} tokens`
    : `${t('topBar.contextUsage')}: ${t('topBar.contextTokenEstimate')}: ${tokenPercentLabel}, ${usedTokenLabel} / ${totalTokenLabel} tokens${stateAria}`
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
    ariaLabel,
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
    },
  }
}
