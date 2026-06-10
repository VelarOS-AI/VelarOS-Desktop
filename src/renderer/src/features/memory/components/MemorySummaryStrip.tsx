import { type ReactElement } from 'react'

import { StyleUtils } from '@utils/style/style.utils'
import type { MemoryPageStats } from '@/features/memory/models/memoryPageStats'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/memory/MemoryPage.module.css'

const cx = StyleUtils.bindCx(styles)

export function MemorySummaryStrip({ stats }: { stats: MemoryPageStats }): ReactElement {
  const { t } = useI18n()
  const listedTotal = stats.activeCount + stats.archivedCount
  const kindSegments = stats.kindMetrics.filter((metric) => metric.count > 0)
  const summaryItems = [
    {
      key: 'active',
      label: t('memoryPage.activeMemories'),
      title: t('memoryPage.archivedDetail', { count: stats.archivedCount }),
      value: String(stats.activeCount),
      meta: `${listedTotal ? Math.round((stats.activeCount / listedTotal) * 100) : 100}%`,
      tone: 'active',
    },
    {
      key: 'health',
      label: t('memoryPage.indexHealth'),
      title: t('memoryPage.readyDetail', { count: stats.readyCount }),
      value: `${stats.healthPercent}%`,
      meta: stats.issueCount > 0 ? String(stats.issueCount) : String(stats.readyCount),
      tone: stats.issueCount > 0 ? 'warn' : 'ok',
    },
    {
      key: 'candidates',
      label: t('memoryPage.reviewQueue'),
      title: t('memoryPage.candidateDetail'),
      value: String(stats.candidateCount),
      meta: stats.candidateCount > 0 ? t('memoryPage.candidateDetail') : t('memoryPage.noCandidates'),
      tone: stats.candidateCount > 0 ? 'hot' : 'muted',
    },
    {
      key: 'chunks',
      label: t('memoryPage.vectorChunks'),
      title: t('memoryPage.projectScopeDetail', { count: stats.projectScopes.length }),
      value: String(stats.chunkCount),
      meta: t('memoryPage.projectScopeDetail', { count: stats.projectScopes.length }),
      tone: 'chunks',
    },
  ]

  return (
    <section className={styles.summaryStrip} aria-label={t('memoryPage.metricsAriaLabel')}>
      <div className={styles.summaryMetrics}>
        {summaryItems.map((item) => (
          <div key={item.key} className={styles.summaryMetric} data-tone={item.tone} title={item.title}>
            <span className={styles.summaryValue}>{item.value}</span>
            <span className={styles.summaryLabel}>{item.label}</span>
            <span className={styles.summaryMeta}>{item.meta}</span>
          </div>
        ))}
      </div>
      <div className={styles.structureSummary}>
        <div className={styles.structureHeader}>
          <span>{t('memoryPage.kindStructure')}</span>
          <span>{t('memoryPage.activeShort', { count: stats.activeCount })}</span>
        </div>
        <div className={styles.structureStack} aria-hidden="true">
          {!kindSegments.isEmpty ? (
            kindSegments.map((metric) => (
              <span
                key={metric.kind}
                className={cx('structureSegment', `kind-${metric.kind}`)}
                style={{ flex: `${metric.count} 1 0%` }}
                title={`${metric.label} ${metric.count}`}
              />
            ))
          ) : (
            <span className={styles.structureEmptySegment} />
          )}
        </div>
        <div className={styles.structureLegend}>
          {stats.kindMetrics.map((metric) => (
            <span key={metric.kind} className={styles.structureLegendItem}>
              <span className={cx('structureDot', `kind-${metric.kind}`)} />
              <span>{metric.label}</span>
              <strong>{metric.count}</strong>
            </span>
          ))}
        </div>
      </div>
    </section>
  )
}
