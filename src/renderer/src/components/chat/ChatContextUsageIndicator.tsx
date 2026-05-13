import { useState, useMemo, type CSSProperties, type ReactElement } from 'react'
import { useTimeout } from '@hooks/generic'
import { GaugeIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { BubbleTooltip, Text } from '@velaros/ui-foundation'
import { useChatConfig, useChat } from '@hooks/chat'
import { useI18n } from '@/i18n'
import {
  isContextCompactionVisible,
  ContextCompactionVisualDurationMs,
} from '@utils/chat/chatStatus.utils'
import {
  buildChatContextUsageSnapshot,
  formatChatContextUsagePercent,
} from '@utils/chat/chatContextUsage.utils'
import {
  estimateSessionCost,
  formatMessageCostEstimate,
} from '@utils/chat/messageCostEstimate.utils'
import { formatBadgePercent, formatExactNumber } from '@utils/format/numberFormat.utils'
import styles from '@/styles/components/chat/ChatContextUsageIndicator.module.css'

interface ChatContextUsageIndicatorProps {
  variant?: 'badge' | 'icon'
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

  const compactionVisualDelayMs = useMemo(() => {
    const lastCompactionAt = currentSession.runtime.lastContextCompactionAt

    if (
      currentSession.runtime.status !== 'running' ||
      typeof lastCompactionAt !== 'number' ||
      currentSession.runtime.isContextCompacting
    ) {
      return undefined
    }

    const remaining = lastCompactionAt + ContextCompactionVisualDurationMs - Date.now()
    return remaining > 0 ? remaining : undefined
  }, [
    currentSession.runtime.isContextCompacting,
    currentSession.runtime.lastContextCompactionAt,
    currentSession.runtime.status,
  ])

  useTimeout(() => {
    setRenderClock(Date.now())
  }, compactionVisualDelayMs)

  if (!usage) {
    return null
  }

  const isIconOnly = variant === 'icon'
  const isCompacting = isContextCompactionVisible(currentSession.runtime, renderClock)
  const pressurePercentLabel = formatChatContextUsagePercent(usage.percent)
  const tokenPercentLabel = formatChatContextUsagePercent(usage.tokenPercent)
  const payloadPercentLabel = formatChatContextUsagePercent(usage.payloadPercent)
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
    ? `${t('topBar.contextUsage')}: ${t('topBar.contextUsageCompactingDetail')}, ${t('topBar.contextTokenEstimate')}: ${usedExact} / ${totalExact} tokens${sessionCostAria}`
    : `${t('topBar.contextUsage')}: ${t('topBar.contextUsagePressure')}: ${pressurePercentLabel}, ${t('topBar.contextTokenEstimate')}: ${tokenPercentLabel}, ${usedExact} / ${totalExact} tokens${sessionCostAria}`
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
          <Text className={styles.tooltipTitle}>{t('topBar.contextUsageEstimate')}</Text>
          <Text className={styles.tooltipMetric}>
            {t('topBar.contextUsagePressure')}: {pressurePercentLabel}
          </Text>
          <Text className={styles.tooltipMeta}>
            {t('topBar.contextTokenEstimate')}: {tokenPercentLabel} · {usedExact} /{' '}
            {totalExact} tokens
          </Text>
          <Text className={styles.tooltipMeta}>
            {t('topBar.contextPayloadEstimate')}: {payloadPercentLabel} · {payloadCharsExact}
          </Text>
          {sessionCostLabel && (
            <Text className={styles.tooltipCost}>
              <Text className={styles.tooltipCostLabel}>{t('topBar.sessionCostEstimate')}</Text>
              <Text className={styles.tooltipCostValue}>{sessionCostLabel}</Text>
            </Text>
          )}
          <Text className={styles.tooltipState}>{usageDetail}</Text>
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
        {!isIconOnly && <Text className={styles.percent}>{badgeLabel}</Text>}
      </span>
    </BubbleTooltip>
  )
}
