import type { CSSProperties } from 'react'

import { useChat } from '@/hooks/chat/runtime/hooks/useChat'
import { useI18n } from '@/i18n/core/I18nContext'
import {
  formatChatContextUsagePercent,
  formatChatContextUsageRingProgress,
  resolveChatContextUsageTone,
} from '@/utils/chat/chatContextUsage.utils'
import { formatRoundedKNumber } from '@/utils/numberFormat.utils'

interface ChatContextUsageIndicatorViewModel {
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
    percentLabel: string
    usedTokenLabel: string
    totalTokenLabel: string
    capacityNote: string
  }
}

export function useChatContextUsageIndicatorViewModel(
  variant: 'badge' | 'icon' = 'badge'
): ChatContextUsageIndicatorViewModel {
  const { t, locale } = useI18n()
  const { currentSession } = useChat()
  /**
   * 用量表只读主进程报告的最近一次真实模型请求：分子是供应方计量的输入 token，分母是当前
   * 可用窗口。执行中保留最近一次记录，直到新请求报告用量；还没有记录时不显示。
   *
   * 对外只有**一把尺子**（2026-08-06 用户裁决）：环、数字、色阶、tooltip 四格全部从这一份取，
   * 不接第二个来源——一个控件两把尺子，数就对不上。色阶的两条阈值也按这把尺子定义，见
   * {@link resolveChatContextUsageTone}。
   */
  const usage = currentSession.runtime.lastContextUsageEstimate
  const isIconOnly = variant === 'icon'
  const percent = usage?.percent ?? 0
  const percentLabel = usage ? formatChatContextUsagePercent(percent) : ''
  const usedTokenLabel = usage ? formatRoundedKNumber(locale, usage.estimatedTokens) : ''
  const totalTokenLabel = usage ? formatRoundedKNumber(locale, usage.usableContextWindow) : ''
  const capacityNote = usage?.contextWindowEstimated ? t('topBar.contextCapacityProvisional') : ''
  const progressStyle = {
    '--usage-progress': usage ? formatChatContextUsageRingProgress(percent) : '0%',
  } as CSSProperties

  return {
    hidden: !usage,
    isIconOnly,
    ariaLabel: `${t('topBar.contextUsage')}: ${percentLabel}, ${usedTokenLabel} / ${totalTokenLabel} tokens${capacityNote ? `. ${capacityNote}` : ''}`,
    // badge 档与 tooltip 共用同一串文字。上一版给 badge 单配了一个紧凑格式化器，把 0.4% 写成
    // 「<1%」而 tooltip 写「0.4%」——同一个数在同一个控件上两种写法，与上面那条同一类不一致；
    // 那个只此一处消费的格式化器已随之删除。
    badgeLabel: percentLabel,
    progressStyle,
    rootClassNameArgs: {
      tone: usage ? resolveChatContextUsageTone(percent) : 'normal',
      isIconOnly,
    },
    tooltip: {
      percentLabel,
      usedTokenLabel,
      totalTokenLabel,
      capacityNote,
    },
  }
}
