import { type CSSProperties, useMemo } from 'react'

import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import {
  buildChatContextUsageDisplayMetrics,
  buildChatContextUsageSnapshot,
  formatChatContextUsageRingProgress,
  resolveChatContextUsageTone,
} from '@utils/chat/chatContextUsage.utils'
import { formatBadgePercent } from '@utils/format/numberFormat.utils'
import { useI18n } from '@/i18n'

export interface ChatContextUsageIndicatorViewModel {
  hidden: boolean
  isIconOnly: boolean
  ariaLabel: string
  badgeLabel: string
  progressStyle: CSSProperties
  rootClassNameArgs: {
    tone: string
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
  // 占用率的权威是 main 进程治理器推来的只读投影；没有治理会话（首轮、旧落盘）才回落本地估算。
  const displayPercent =
    currentSession.runtime.lastContextUsageEstimate?.governance?.occupancyPercent ??
    usage?.percent ??
    0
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
  const ringProgress = usage ? formatChatContextUsageRingProgress(displayPercent) : '0%'
  const ariaLabel = `${t('topBar.contextUsage')}: ${t('topBar.contextTokenEstimate')}: ${tokenPercentLabel}, ${usedTokenLabel} / ${totalTokenLabel} tokens`
  const progressStyle = {
    '--usage-progress': ringProgress,
  } as CSSProperties
  const badgeLabel = usage ? formatBadgePercent(displayPercent) : ''

  return {
    hidden: !usage,
    isIconOnly,
    ariaLabel,
    badgeLabel,
    progressStyle,
    rootClassNameArgs: {
      tone: usage ? resolveChatContextUsageTone(displayPercent) : 'normal',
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
