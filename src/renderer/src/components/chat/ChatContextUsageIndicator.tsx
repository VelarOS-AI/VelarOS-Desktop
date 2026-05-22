import { type CSSProperties, type ReactElement, useMemo, useState } from 'react'
import { GaugeIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { BubbleTooltip, Text } from '@velaros/ui-foundation'

import { ContextUsageManualCompactionPercent } from '@shared/utils/contextUsage'
import { useChat, useChatConfig } from '@hooks/chat'
import { useTimeout } from '@hooks/generic'
import {
  buildChatContextUsageSnapshot,
  formatChatContextUsagePercent,
} from '@utils/chat/chatContextUsage.utils'
import {
  ContextCompactionVisualDurationMs,
  isContextCompactionVisible,
} from '@utils/chat/chatStatus.utils'
import {
  estimateSessionCost,
  formatMessageCostEstimate,
} from '@utils/chat/messageCostEstimate.utils'
import { formatBadgePercent, formatRoundedKNumber } from '@utils/format/numberFormat.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/ChatContextUsageIndicator.module.css'

const cx = StyleUtils.bindCx(styles)

interface ChatContextUsageIndicatorProps {
  variant?: 'badge' | 'icon'
}

export function ChatContextUsageIndicator({
  variant = 'badge',
}: ChatContextUsageIndicatorProps): Nullable<ReactElement> {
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
  const compactionStatus = currentSession.runtime.contextCompaction.status
  const isManualCompacting = compactionStatus === 'compacting'
  const isPendingAfterRun = compactionStatus === 'pending-after-run'
  const isAutoArmed = compactionStatus === 'auto-armed'
  const isFailed = compactionStatus === 'failed'
  const isCompacting =
    isManualCompacting || isContextCompactionVisible(currentSession.runtime, renderClock)
  const canRequestManualCompaction =
    usage.percent > ContextUsageManualCompactionPercent &&
    !isCompacting &&
    !isPendingAfterRun &&
    !isAutoArmed
  const pressurePercentLabel = formatChatContextUsagePercent(usage.percent)
  const tokenPercentLabel = formatChatContextUsagePercent(usage.tokenPercent)
  const usedTokenLabel = formatRoundedKNumber(locale, usage.estimatedTokens)
  const totalTokenLabel = formatRoundedKNumber(locale, usage.contextWindow)
  const sessionCostLabel = sessionCostEstimate
    ? formatMessageCostEstimate(locale, sessionCostEstimate.usd)
    : null
  const sessionCostTitle = locale.startsWith('zh') ? '费用' : 'Cost'
  const sessionCostAria = sessionCostLabel ? `, ${sessionCostTitle}: ${sessionCostLabel}` : ''
  const ringProgress = `${Math.min(100, Math.max(usage.percent, usage.percent > 0 ? 6 : 0))}%`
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
    : `${t('topBar.contextUsage')}: ${t('topBar.contextUsagePressure')}: ${pressurePercentLabel}, ${t('topBar.contextTokenEstimate')}: ${tokenPercentLabel}, ${usedTokenLabel} / ${totalTokenLabel} tokens${sessionCostAria}`
  const progressStyle = {
    '--usage-progress': ringProgress,
  } as CSSProperties
  const rootClassName = cx(
    'root',
    `tone${usage.tone[0].toUpperCase()}${usage.tone.slice(1)}`,
    isCompacting && 'compacting',
    isIconOnly && 'iconOnly'
  )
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
          <Text className={styles.tooltipMeta}>
            {t('topBar.contextTokenEstimate')}: {tokenPercentLabel} · {usedTokenLabel} /{' '}
            {totalTokenLabel} tokens
          </Text>
          {sessionCostLabel ? (
            <Text className={styles.tooltipMeta}>
              {sessionCostTitle}: {sessionCostLabel}
            </Text>
          ) : null}
          <Text className={styles.tooltipMeta}>{t('topBar.contextUsageThresholds')}</Text>
        </div>
      }
    >
      <button
        type="button"
        className={rootClassName}
        aria-label={`${ariaLabel}, ${actionLabel}`}
        aria-disabled={!canRequestManualCompaction}
        tabIndex={0}
        style={progressStyle}
        onClick={() => {
          if (canRequestManualCompaction) {
            requestContextCompaction()
          }
        }}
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
      </button>
    </BubbleTooltip>
  )
}
