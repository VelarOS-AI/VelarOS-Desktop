import { type ReactElement } from 'react'
import { GaugeIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import { Text } from '@velaros/ui/primitives/display/Text'
import { BubbleTooltip } from '@velaros/ui/primitives/overlays/Tooltip'

import { useChatContextUsageIndicatorViewModel } from '@hooks/chat/state/useChatContextUsageIndicatorViewModel'
import { formatRoundedKNumber } from '@utils/format/numberFormat.utils'
import { StyleUtils } from '@utils/style/style.utils'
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
  const vm = useChatContextUsageIndicatorViewModel(variant)

  if (vm.hidden) return null

  const { tone, isCompacting, isIconOnly } = vm.rootClassNameArgs
  const rootClassName = cx(
    'root',
    `tone${tone[0].toUpperCase()}${tone.slice(1)}`,
    isCompacting && 'compacting',
    isIconOnly && 'iconOnly'
  )

  return (
    <BubbleTooltip
      side="bottom"
      align="start"
      sideOffset={10}
      ariaLabel={vm.ariaLabel}
      contentClassName={styles.tooltipBubble}
      arrowClassName={styles.tooltipArrow}
      arrowWidth={14}
      arrowHeight={10}
      content={
        <div className={styles.tooltipContent}>
          <Text className={styles.tooltipTitle}>{t('topBar.contextUsageEstimate')}</Text>
          <Text className={styles.tooltipMeta}>
            {t('topBar.contextTokenEstimate')}: {vm.tooltip.tokenPercentLabel} ·{' '}
            {vm.tooltip.usedTokenLabel} / {vm.tooltip.totalTokenLabel} tokens
          </Text>
          {vm.tooltip.zoneRows.length > 0 ? (
            <div className={styles.tooltipZoneList}>
              <Text className={styles.tooltipTitle}>
                {locale.startsWith('zh') ? '分区用量' : 'Zone usage'}
              </Text>
              {vm.tooltip.zoneRows.map((row) => (
                <div key={row.zone} className={styles.tooltipZoneRow}>
                  <Text className={styles.tooltipZoneName}>{row.zone}</Text>
                  <Text className={styles.tooltipZoneMeta}>
                    {formatRoundedKNumber(locale, row.usedTokens)} /{' '}
                    {formatRoundedKNumber(locale, row.limitTokens)} · {row.pressureLabel}
                  </Text>
                </div>
              ))}
            </div>
          ) : vm.tooltip.zoneBreakdownLabel ? (
            <Text className={styles.tooltipMeta}>{vm.tooltip.zoneBreakdownLabel}</Text>
          ) : null}
          {vm.tooltip.sessionCostLabel ? (
            <Text className={styles.tooltipMeta}>
              {vm.tooltip.sessionCostTitle}: {vm.tooltip.sessionCostLabel}
            </Text>
          ) : null}
          <Text className={styles.tooltipMeta}>{t('topBar.contextUsageThresholds')}</Text>
        </div>
      }
    >
      <button
        type="button"
        className={rootClassName}
        aria-label={`${vm.ariaLabel}, ${vm.actionLabel}`}
        aria-disabled={!vm.canRequestManualCompaction}
        tabIndex={0}
        style={vm.progressStyle}
        onClick={() => {
          if (vm.canRequestManualCompaction) {
            vm.requestContextCompaction()
          }
        }}
      >
        <span className={styles.iconOrb} aria-hidden="true">
          <span className={styles.iconRing} />
          <span className={styles.iconCore}>
            {vm.isCompacting ? (
              <SpinnerGapIcon size={12} className={styles.spinIcon} weight="bold" />
            ) : (
              <GaugeIcon size={12} weight="bold" />
            )}
          </span>
        </span>
        {!vm.isIconOnly && <Text className={styles.percent}>{vm.badgeLabel}</Text>}
      </button>
    </BubbleTooltip>
  )
}
