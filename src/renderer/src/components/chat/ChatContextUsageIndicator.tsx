import { type CSSProperties, type ReactElement, useMemo, useState } from 'react'
import { GaugeIcon, SpinnerGapIcon } from '@phosphor-icons/react'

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
import { formatBadgePercent, formatExactNumber } from '@utils/format/numberFormat.utils'
import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/components/chat/ChatContextUsageIndicator.module.css'

interface ChatContextUsageIndicatorProps {
  variant?: 'badge' | 'icon'
}

export function ChatContextUsageIndicator({
  variant = 'badge',
}: ChatContextUsageIndicatorProps): ReactElement | null {
  const { t, locale } = useI18n()
  const { currentSession, requestContextCompaction } = useChat()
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
        usageTelemetry: currentSession.runtime.usageTelemetry,
      }),
    [
      config.provider,
      currentSession.messages,
      currentSession.runtime.usageTelemetry,
      currentSession.turnContexts,
      selectedModel,
    ]
  )
  const contextView = currentSession.contextView
  const hasContextViewSummary = !!contextView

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
  const payloadPercentLabel = formatChatContextUsagePercent(usage.payloadPercent)
  const usedExact = formatExactNumber(locale, usage.estimatedTokens)
  const totalExact = formatExactNumber(locale, usage.contextWindow)
  const payloadCharsExact = formatExactNumber(locale, usage.estimatedChars)
  const sessionCostLabel = sessionCostEstimate
    ? formatMessageCostEstimate(locale, sessionCostEstimate.usd)
    : null
  const sessionCostTitle =
    sessionCostEstimate?.usageSource === 'gateway-cost'
      ? t('topBar.sessionCostGatewayActual')
      : sessionCostEstimate?.isRuntimeBacked
        ? t('topBar.sessionCostProviderUsageEstimate')
        : t('topBar.sessionCostEstimate')
  const sessionCostSourceLabel = sessionCostEstimate
    ? getCostSourceLabel(sessionCostEstimate.usageSource, t)
    : null
  const sessionCostConfidenceLabel = sessionCostEstimate
    ? getCostConfidenceLabel(sessionCostEstimate.confidence, t)
    : null
  const sessionCostAria = sessionCostLabel
    ? `, ${sessionCostTitle}: ${sessionCostLabel}`
    : ''
  const ringProgress = `${Math.min(100, Math.max(usage.percent, usage.percent > 0 ? 6 : 0))}%`
  const usageDetail = isPendingAfterRun
    ? t('topBar.contextUsagePendingAfterRun')
    : isAutoArmed
      ? t('topBar.contextUsageAutoArmed')
      : isFailed
      ? currentSession.runtime.contextCompaction.error ?? t('topBar.contextUsageManualFailed')
      : isCompacting
        ? t('topBar.contextUsageCompactingDetail')
        : usage.tone === 'danger'
          ? t('topBar.contextUsageDetailDanger')
          : usage.tone === 'warning'
            ? t('topBar.contextUsageDetailWarning')
            : t('topBar.contextUsageDetailSafe')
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
    .filter((value) => !!value)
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
            {t('topBar.contextTokenEstimate')}: {tokenPercentLabel} · {usedExact} / {totalExact}{' '}
            tokens
          </Text>
          <Text className={styles.tooltipMeta}>
            {t('topBar.contextPayloadEstimate')}: {payloadPercentLabel} · {payloadCharsExact}
          </Text>
          {sessionCostLabel && (
            <Text className={styles.tooltipCost}>
              <Text className={styles.tooltipCostLabel}>{sessionCostTitle}</Text>
              <Text className={styles.tooltipCostValue}>{sessionCostLabel}</Text>
            </Text>
          )}
          {sessionCostLabel && sessionCostSourceLabel && sessionCostConfidenceLabel && (
            <Text className={styles.tooltipMeta}>
              {t('topBar.contextUsageCostMeta', {
                source: sessionCostSourceLabel,
                confidence: sessionCostConfidenceLabel,
              })}
            </Text>
          )}
          <Text className={styles.tooltipMeta}>{t('topBar.contextUsageThresholds')}</Text>
          <Text className={styles.tooltipState}>{usageDetail}</Text>
          {hasContextViewSummary && (
            <div className={styles.contextViewSummary}>
              <Text className={styles.contextViewTitle}>
                {t('topBar.contextViewSummaryTitle')}
              </Text>
              <Text className={styles.tooltipMeta}>
                {t('topBar.contextViewSummaryMeta', {
                  profile: contextView.pipeline.profile,
                  evidence: contextView.evidenceLedger.length,
                  handles: contextView.retrievalHandles.length,
                })}
              </Text>
            </div>
          )}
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

function getCostSourceLabel(
  source: NonNullable<ReturnType<typeof estimateSessionCost>>['usageSource'],
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (source) {
    case 'provider':
      return t('topBar.contextUsageCostSourceProvider')
    case 'provider-count':
      return t('topBar.contextUsageCostSourceProviderCount')
    case 'gateway-cost':
      return t('topBar.contextUsageCostSourceGateway')
    case 'local-estimate':
      return t('topBar.contextUsageCostSourceLocal')
  }
}

function getCostConfidenceLabel(
  confidence: NonNullable<ReturnType<typeof estimateSessionCost>>['confidence'],
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (confidence) {
    case 'high':
      return t('topBar.contextUsageCostConfidenceHigh')
    case 'medium':
      return t('topBar.contextUsageCostConfidenceMedium')
    case 'low':
      return t('topBar.contextUsageCostConfidenceLow')
  }
}
