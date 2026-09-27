import type { ReactElement } from 'react'

import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'

import type { ChatRuntimeContextUsageEstimate } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import { formatExactNumber } from '@/utils/format/numberFormat.utils'

import { DebugJsonBlock } from './DebugJsonBlock'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

interface ChatDebugContextSectionProps {
  estimate: Nullable<ChatRuntimeContextUsageEstimate>
}

/** 最近一次模型请求的上下文占用：分子是供应方报告的输入 token，分母是扣掉输出预留后的可用窗口。 */
export function ChatDebugContextSection({ estimate }: ChatDebugContextSectionProps): ReactElement {
  const { t, locale } = useI18n()

  if (!estimate)
    return (
      <Paragraph spacing="none" className={styles.empty}>
        —
      </Paragraph>
    )

  const tokens = (value: number): string => formatExactNumber(locale, value)
  const metrics = [
    {
      label: t('debug.context.usage'),
      value: `${estimate.tokenPercent.toFixed(1)}%`,
      detail: t('debug.context.usableWindow', { tokens: tokens(estimate.usableContextWindow) }),
    },
    {
      label: t('debug.context.inputTokens'),
      value: tokens(estimate.estimatedTokens),
      detail: estimate.source,
    },
    {
      label: t('debug.context.window'),
      value: tokens(estimate.contextWindow),
      detail: t('debug.context.reservedOutput', { tokens: tokens(estimate.reservedOutputTokens) }),
    },
    {
      label: t('debug.context.model'),
      value: estimate.model,
      detail: estimate.turn ? t('debug.context.turn', { turn: estimate.turn }) : null,
    },
  ]

  return (
    <section className={styles.contextSectionStack}>
      <div className={styles.contextMetricGrid}>
        {metrics.map((metric) => (
          <div key={metric.label} className={styles.contextMetricCard}>
            <span className={styles.contextMetricLabel}>{metric.label}</span>
            <span className={styles.contextMetricValue}>{metric.value}</span>
            {!!metric.detail && <span className={styles.contextMetricDetail}>{metric.detail}</span>}
          </div>
        ))}
      </div>
      <section className={styles.block}>
        <Paragraph spacing="none" className={styles.blockTitle}>
          {t('debug.context.latestEstimate')}
        </Paragraph>
        <DebugJsonBlock value={estimate} previewLines={6} />
      </section>
    </section>
  )
}
