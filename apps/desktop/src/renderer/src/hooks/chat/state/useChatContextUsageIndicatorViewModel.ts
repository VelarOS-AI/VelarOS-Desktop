import { type CSSProperties, useMemo } from 'react'

import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import {
  buildChatContextUsageDisplayMetrics,
  buildChatContextUsageSnapshot,
  formatChatContextUsageRingProgress,
  resolveChatContextUsageIndicatorActionState,
} from '@utils/chat/chatContextUsage.utils'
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
    /** 窗口被治理钳制(模型窗口>治理窗口)时才有值,tooltip 追加压缩水位说明行。 */
    governedPercentLabel: Nullable<string>
    governedWindowLabel: Nullable<string>
  }
}

export function useChatContextUsageIndicatorViewModel(
  variant: 'badge' | 'icon' = 'badge'
): ChatContextUsageIndicatorViewModel {
  const { t, locale } = useI18n()
  const { currentSession } = useChat()
  const { config } = useChatConfig()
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
  const isIconOnly = variant === 'icon'
  const compactionStatus = currentSession.runtime.contextCompaction.status
  const isManualCompacting = compactionStatus === 'compacting'
  const isCompacting = isManualCompacting || currentSession.runtime.isContextCompacting
  const {
    tokenPercentLabel,
    usedTokenLabel,
    totalTokenLabel,
    governedPercentLabel,
    governedWindowLabel,
  } = usage
    ? buildChatContextUsageDisplayMetrics(usage, locale, currentSession.runtime.lastContextUsageEstimate)
    : {
        tokenPercentLabel: '',
        usedTokenLabel: '',
        totalTokenLabel: '',
        governedPercentLabel: null,
        governedWindowLabel: null,
      }
  const ringProgress = usage ? formatChatContextUsageRingProgress(usage.percent) : '0%'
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
      governedPercentLabel,
      governedWindowLabel,
    },
  }
}
