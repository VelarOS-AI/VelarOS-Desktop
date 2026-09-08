import { type CSSProperties, useMemo } from 'react'

import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import {
  buildChatContextUsageSnapshot,
  formatChatContextUsagePercent,
  formatChatContextUsageRingProgress,
  resolveChatContextUsageTone,
} from '@utils/chat/chatContextUsage.utils'
import { formatRoundedKNumber } from '@utils/format/numberFormat.utils'
import { useI18n } from '@/i18n'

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
        includeEmpty: variant === 'icon',
      }),
    [
      variant,
      currentSession.messages,
      currentSession.turnContexts,
      currentSession.runtime.lastContextUsageEstimate,
      selectedModel,
    ]
  )
  const isIconOnly = variant === 'icon'
  /**
   * 对外只有**一把尺子**：占模型可用窗口（`estimatedTokens / usableContextWindow`）。
   *
   * 判决（2026-08-06 用户裁决）。main 侧治理器还有另一套占用率——账本正文投影 ÷ 治理窗口 G，
   * 它驱动 epoch 触发与转交布防，是**内部信号，不上仪表**。两者分子分母都不同（1M 窗口下 G 被
   * cap 锁在 200K），同一条会话「占 G 20%」与「占可用窗口 6%」可以同时为真；上一版把环挂在治理
   * 占用、tooltip 挂在门估算，一个控件两把尺子，于是数常年对不上、还各按各的节奏跳。
   *
   * 所以下面四格（环 / 数字 / 色阶 / tooltip）全部从 `usage` 这一份取，不接第二个来源。
   * 色阶的两条阈值也正是按这把尺子定义的，见 {@link resolveChatContextUsageTone}。
   */
  const percent = usage?.percent ?? 0
  const unknownMedia = usage?.mediaTokenCoverage === 'unknown'
  const percentLabel = unknownMedia ? t('topBar.contextUsageMediaUnknown') : usage ? formatChatContextUsagePercent(percent) : ''
  const usedTokenLabel = usage ? `${unknownMedia ? t('topBar.contextUsageTextEstimate') : ''}${formatRoundedKNumber(locale, usage.estimatedTokens)}` : ''
  const totalTokenLabel = usage ? formatRoundedKNumber(locale, usage.usableContextWindow) : ''
  const progressStyle = {
    '--usage-progress': usage && !unknownMedia ? formatChatContextUsageRingProgress(percent) : '0%',
  } as CSSProperties

  return {
    hidden: !usage,
    isIconOnly,
    ariaLabel: `${t('topBar.contextUsage')}: ${percentLabel}, ${usedTokenLabel} / ${totalTokenLabel} tokens`,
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
    },
  }
}
