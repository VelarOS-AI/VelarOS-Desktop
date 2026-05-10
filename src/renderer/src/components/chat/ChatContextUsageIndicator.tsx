import { useState, useMemo, useEffect, type CSSProperties, type ReactElement } from 'react'
import { GaugeIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { BubbleTooltip } from '@/components/ui'
import { useChatConfig, useChat } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import {
  isContextCompactionVisible,
  ContextCompactionVisualDurationMs,
} from '@/utils/chat/chatStatus.utils'
import {
  buildChatContextUsageSnapshot,
  formatChatContextUsagePercent,
} from '@/utils/chat/chatContextUsage.utils'
import {
  estimateSessionCost,
  formatMessageCostEstimate,
} from '@/utils/chat/messageCostEstimate.utils'
import styles from '@/styles/components/chat/ChatContextUsageIndicator.module.css'

interface ChatContextUsageIndicatorProps {
  variant?: 'badge' | 'icon'
}

function formatExactNumber(locale: string, value: number): string {
  return new Intl.NumberFormat(locale).format(value)
}

function formatBadgePercent(percent: number): string {
  if (percent <= 0) {
    return '0%'
  }

  if (percent < 1) {
    return '<1%'
  }

  if (percent >= 10) {
    return `${Math.round(percent)}%`
  }

  return `${percent.toFixed(1)}%`
}

export function ChatContextUsageIndicator({
  variant = 'badge',
}: ChatContextUsageIndicatorProps): ReactElement | null {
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
      }),
    [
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
        provider: config.provider,
        model: selectedModel,
        messages: currentSession.messages,
        turnContexts: currentSession.turnContexts,
      }),
    [config.provider, currentSession.messages, currentSession.turnContexts, selectedModel]
  )

  useEffect(() => {
    const lastCompactionAt = currentSession.runtime.lastContextCompactionAt

    if (
      currentSession.runtime.status !== 'running' ||
      typeof lastCompactionAt !== 'number' ||
      currentSession.runtime.isContextCompacting
    ) {
      return
    }

    const remaining = lastCompactionAt + ContextCompactionVisualDurationMs - Date.now()
    if (remaining <= 0) {
      return
    }

    const timer = window.setTimeout(() => {
      setRenderClock(Date.now())
    }, remaining)

    return () => {
      window.clearTimeout(timer)
    }
  }, [
    currentSession.runtime.isContextCompacting,
    currentSession.runtime.lastContextCompactionAt,
    currentSession.runtime.status,
  ])

  if (!usage) {
    return null
  }

  const isIconOnly = variant === 'icon'
  const isCompacting = isContextCompactionVisible(currentSession.runtime, renderClock)
  const percentLabel = formatChatContextUsagePercent(usage.percent)
  const usedExact = formatExactNumber(locale, usage.estimatedTokens)
  const totalExact = formatExactNumber(locale, usage.contextWindow)
  const payloadCharsExact = formatExactNumber(locale, usage.estimatedChars)
  const sessionCostLabel = sessionCostEstimate
    ? formatMessageCostEstimate(locale, sessionCostEstimate.usd)
    : null
  const sessionCostAria = sessionCostLabel
    ? `, ${t('topBar.sessionCostEstimate')}: ${sessionCostLabel}`
    : ''
  const ringProgress = `${Math.min(100, Math.max(usage.percent, usage.percent > 0 ? 6 : 0))}%`
  const usageDetail = isCompacting
    ? t('topBar.contextUsageCompactingDetail')
    : usage.tone === 'danger'
      ? t('topBar.contextUsageDetailDanger')
      : usage.tone === 'warning'
        ? t('topBar.contextUsageDetailWarning')
        : t('topBar.contextUsageDetailSafe')
  const ariaLabel = isCompacting
    ? `${t('topBar.contextUsage')}: ${t('topBar.contextUsageCompactingDetail')}, ${usedExact} / ${totalExact} tokens${sessionCostAria}`
    : `${t('topBar.contextUsage')}: ${percentLabel}, ${usedExact} / ${totalExact} tokens${sessionCostAria}`
  const progressStyle = {
    '--usage-progress': ringProgress,
  } as CSSProperties
  const rootClassName = [
    styles.root,
    styles[`tone${usage.tone[0].toUpperCase()}${usage.tone.slice(1)}`],
    isCompacting ? styles.compacting : '',
    isIconOnly ? styles.iconOnly : '',
  ]
    .filter(Boolean)
    .join(' ')
  const badgeLabel = isCompacting
    ? t('topBar.contextUsageCompactingShort')
    : formatBadgePercent(usage.percent)

  return (
    <BubbleTooltip
      side="bottom"
      align="start"
      sideOffset={10}
      ariaLabel={ariaLabel}
      contentClassName={styles.tooltipBubble}
      arrowClassName={styles.tooltipArrow}
      arrowWidth={14}
      arrowHeight={10}
      content={
        <div className={styles.tooltipContent}>
          <span className={styles.tooltipTitle}>{t('topBar.contextUsageEstimate')}</span>
          <span className={styles.tooltipMetric}>
            {percentLabel} · {usedExact} / {totalExact} tokens
          </span>
          <span className={styles.tooltipMeta}>
            {t('topBar.contextPayloadEstimate')}: {payloadCharsExact}
          </span>
          {sessionCostLabel && (
            <span className={styles.tooltipCost}>
              <span className={styles.tooltipCostLabel}>
                {t('topBar.sessionCostEstimate')}
              </span>
              <span className={styles.tooltipCostValue}>{sessionCostLabel}</span>
            </span>
          )}
          <span className={styles.tooltipState}>{usageDetail}</span>
        </div>
      }
    >
      <span
        className={rootClassName}
        aria-label={ariaLabel}
        tabIndex={0}
        style={progressStyle}
      >
        <span className={styles.iconOrb} aria-hidden="true">
          <span className={styles.iconRing} />
          <span className={styles.iconCore}>
            {isCompacting ? (
              <SpinnerGapIcon size={12} className={styles.spinIcon} weight="bold" />
            ) : (
              <GaugeIcon size={12} weight="bold" />
            )}
          </span>
        </span>
        {!isIconOnly && <span className={styles.percent}>{badgeLabel}</span>}
      </span>
    </BubbleTooltip>
  )
}
