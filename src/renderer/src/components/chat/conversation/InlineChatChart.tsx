import { lazy, type ReactElement, Suspense, useMemo } from 'react'

import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { useI18n } from '@/i18n/core/I18nContext'

import { parseInlineChatChart } from './inlineChatChartSpec'

import styles from '@/styles/components/chat/conversation/InlineChatChart.module.css'

const LazyPlot = lazy(async () =>
  import('./InlineChatChartPlot').then((module) => ({ default: module.InlineChatChartPlot }))
)

export function InlineChatChart({
  code,
  isStreaming,
}: {
  code: string
  isStreaming: boolean
}): ReactElement {
  const { t } = useI18n()
  const chart = useMemo(
    () => (isStreaming ? null : parseInlineChatChart(code)),
    [code, isStreaming]
  )
  if (!chart && !isStreaming) return <p role="alert">{t('chat.inlineChartInvalid')}</p>

  const pending = (
    <div className={styles.status} role="status">
      {t('chat.inlineChartLoading')}
    </div>
  )

  return (
    <figure className={styles.figure} data-slot="inline-chat-chart">
      {!!chart?.title && <figcaption className={styles.title}>{chart.title}</figcaption>}
      <div className={styles.viewport}>
        {chart ? (
          <RenderErrorBoundary
            scope="chat-inline-chart"
            resetKeys={[chart]}
            selfHeal={renderErrorSelfHealPort}
            fallback={() => (
              <div className={styles.status} role="alert">
                {t('chat.inlineChartFailed')}
              </div>
            )}
          >
            <Suspense fallback={pending}>
              <LazyPlot chart={chart} label={chart.title ?? t('chat.inlineChartLabel')} />
            </Suspense>
          </RenderErrorBoundary>
        ) : (
          pending
        )}
      </div>
    </figure>
  )
}
