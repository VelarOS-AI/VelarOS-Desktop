import type { AppLocale, ChatContextRetrievalIndexDiagnostics } from '@velaros-ai/agent/protocol'
import { isEmpty,isFiniteNumber, isPresent } from '@velaros-ai/core'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import type { ReactElement } from 'react'

import { translateMessage } from '@/i18n'

import { ContextOSMetricGrid } from './ContextOSMetricGrid'
import { ContextOSRecordCard } from './ContextOSRecordCard'
import { ContextOSStatusBadge } from './ContextOSStatusBadge'
import { ContextOSSubsection } from './ContextOSSubsection'

import styles from '@/styles/components/debug/panel/ContextOSPanel.module.css'

function formatDebugTimestamp(locale: AppLocale, timestamp: LooseOptional<number>): string {
  return isFiniteNumber(timestamp) ? new Date(timestamp).toLocaleString(locale) : '-'
}

function formatScore(value: LooseOptional<number>): string {
  return isFiniteNumber(value) ? value.toFixed(3) : '-'
}

function renderRetrievalScoreStats(
  scoreStats: ChatContextRetrievalIndexDiagnostics['recentQueries'][number]['scoreStats']
): ReactElement {
  const total = scoreStats.buckets.reduce((count, bucket) => count + bucket.count, 0)

  return (
    <div className={styles.scoreBars}>
      {scoreStats.buckets.map((bucket) => {
        const percent = total > 0 ? Math.round((bucket.count / total) * 100) : 0
        return (
          <div key={bucket.label} className={styles.scoreBarRow}>
            <Text className={styles.scoreBarLabel}>{bucket.label}</Text>
            <div className={styles.scoreTrack} aria-hidden>
              <div className={styles.scoreFill} style={{ width: `${percent}%` }} />
            </div>
            <Text className={styles.scoreBarCount}>{bucket.count}</Text>
          </div>
        )
      })}
    </div>
  )
}

export function ContextOSRetrievalPanel({
  retrievalIndexDiagnostics,
  locale,
}: {
  retrievalIndexDiagnostics: Nullable<ChatContextRetrievalIndexDiagnostics>
  locale: AppLocale
}): ReactElement | null {
  if (!retrievalIndexDiagnostics) return null

  const recentQueries = [...retrievalIndexDiagnostics.recentQueries].slice(-6).reverse()
  const freshnessLabel = retrievalIndexDiagnostics.fresh
    ? translateMessage(locale, 'debug.contextRetrievalStatusFresh')
    : translateMessage(locale, 'debug.contextRetrievalStatusStale')

  return (
    <div className={styles.sectionStack}>
      <ContextOSMetricGrid
        items={[
          {
            label: translateMessage(locale, 'debug.contextRetrievalFresh'),
            value: (
              <ContextOSStatusBadge
                label={freshnessLabel}
                tone={retrievalIndexDiagnostics.fresh ? 'ok' : 'warn'}
              />
            ),
            detail: retrievalIndexDiagnostics.staleReason,
          },
          {
            label: translateMessage(locale, 'debug.contextRetrievalLoadSource'),
            value: retrievalIndexDiagnostics.lastLoadSource ?? '-',
            detail: !isPresent(retrievalIndexDiagnostics.lastBuildDurationMs)
              ? null
              : `${retrievalIndexDiagnostics.lastBuildDurationMs} ms`,
          },
          {
            label: translateMessage(locale, 'debug.contextRetrievalMessages'),
            value: retrievalIndexDiagnostics.messageCount,
          },
          {
            label: translateMessage(locale, 'debug.contextRetrievalPayloads'),
            value: retrievalIndexDiagnostics.toolPayloadCount,
          },
          {
            label: translateMessage(locale, 'debug.contextRetrievalRecentQueries'),
            value: retrievalIndexDiagnostics.recentQueries.length,
          },
          {
            label: translateMessage(locale, 'debug.contextRetrievalLastBuiltAt'),
            value: formatDebugTimestamp(locale, retrievalIndexDiagnostics.lastBuiltAt),
          },
        ]}
      />

      {!!recentQueries.length && (
        <div className={styles.recordList}>
          {recentQueries.map((trace) => (
            <ContextOSRecordCard
              key={trace.id}
              title={trace.normalizedQuery}
              badge={trace.kind}
              meta={`${formatDebugTimestamp(locale, trace.requestedAt)} · matched ${trace.matchedCount} · returned ${trace.returnedCount} · top ${formatScore(trace.topScore)}`}
              summary={!isEmpty(trace.matchReasons) ? trace.matchReasons.join(', ') : trace.query}
            >
              {!!trace.warning && <Text className={styles.recordSummary}>{trace.warning}</Text>}
              {renderRetrievalScoreStats(trace.scoreStats)}
            </ContextOSRecordCard>
          ))}
        </div>
      )}
    </div>
  )
}

export function ContextOSRetrievalSubsection({
  retrievalIndexDiagnostics,
  locale,
}: {
  retrievalIndexDiagnostics: Nullable<ChatContextRetrievalIndexDiagnostics>
  locale: AppLocale
}): ReactElement {
  return (
    <ContextOSSubsection title={translateMessage(locale, 'debug.contextRetrievalIndexDiagnostics')}>
      {retrievalIndexDiagnostics ? (
        <ContextOSRetrievalPanel
          retrievalIndexDiagnostics={retrievalIndexDiagnostics}
          locale={locale}
        />
      ) : (
        <Paragraph spacing="none" className={styles.empty}>
          {translateMessage(locale, 'debug.noData')}
        </Paragraph>
      )}
    </ContextOSSubsection>
  )
}
