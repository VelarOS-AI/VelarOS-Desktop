import { useMemo, useState } from 'react'
import type { AppLocale } from '@velaros-ai/agent/protocol'
import { isPresent } from '@velaros-ai/core'
import type { ReactElement, ReactNode } from 'react'

import type { DebugNetworkEntry } from '@hooks/debug/useDebugNetworkTrace'
import { formatTraceTimestamp } from '@utils/chat/chatTrace.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

interface DebugNetworkRowProps {
  entry: DebugNetworkEntry
  locale: AppLocale
}

function NetworkDetailSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}): ReactElement {
  return (
    <div className={styles.networkDetailSection}>
      <div className={styles.networkDetailTitle}>{title}</div>
      {children}
    </div>
  )
}

function NetworkKeyValueList({
  entries,
}: {
  entries: Array<{ key: string; value: string }>
}): ReactElement {
  if (!entries.length) return <div className={styles.networkDetailEmpty}>—</div>

  return (
    <dl className={styles.networkKvList}>
      {entries.map((item) => (
        <div key={`${item.key}:${item.value}`} className={styles.networkKvRow}>
          <dt className={styles.networkKvKey}>{item.key}</dt>
          <dd className={styles.networkKvValue}>{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function statusTone(status: Nullable<number>): string {
  if (!isPresent(status)) return styles.networkStatusFailed
  if (status >= 500) return styles.networkStatusFailed
  if (status >= 400) return styles.networkStatusWarn
  if (status >= 200 && status < 300) return styles.networkStatusOk
  return styles.networkStatusNeutral
}

export function DebugNetworkRow({ entry, locale }: DebugNetworkRowProps): ReactElement {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)

  const queryEntries = useMemo(
    () => Object.entries(entry.searchParams).map(([key, value]) => ({ key, value })),
    [entry.searchParams]
  )

  const requestHeaderEntries = useMemo(
    () => Object.entries(entry.requestHeaders).map(([key, value]) => ({ key, value })),
    [entry.requestHeaders]
  )

  const responseHeaderEntries = useMemo(
    () => Object.entries(entry.responseHeaders).map(([key, value]) => ({ key, value })),
    [entry.responseHeaders]
  )

  const statusLabel = isPresent(entry.status) ? String(entry.status) : '—'
  const urlLabel = useMemo(() => {
    try {
      const parsed = new URL(entry.url, window.location.origin)
      return `${parsed.pathname}${parsed.search}`
    } catch {
      // arch-guard:silent-catch-ok URL 解析失败退回原文显示
      return entry.url
    }
  }, [entry.url])

  return (
    <div className={styles.networkRow}>
      <button
        type="button"
        className={styles.networkRowButton}
        aria-expanded={expanded}
        onClick={() => setExpanded((previous) => !previous)}
      >
        <span className={`${styles.networkStatus} ${statusTone(entry.status)}`}>{statusLabel}</span>
        <span className={styles.networkMethod}>{entry.method}</span>
        <span className={styles.networkUrl} title={entry.url}>
          {urlLabel}
        </span>
        <span className={styles.networkMeta}>
          {entry.durationMs}ms · {formatTraceTimestamp(entry.startedAt, locale)}
        </span>
      </button>

      {expanded && (
        <div className={styles.networkDetail}>
          <NetworkDetailSection title={t('debug.network.general')}>
            <NetworkKeyValueList
              entries={[
                { key: t('debug.network.requestUrl'), value: entry.url },
                { key: t('debug.network.method'), value: entry.method },
                {
                  key: t('debug.network.status'),
                  value:
                    isPresent(entry.status)
                      ? `${entry.status}${entry.statusText ? ` ${entry.statusText}` : ''}`
                      : '—',
                },
                {
                  key: t('debug.network.startedAt'),
                  value: formatTraceTimestamp(entry.startedAt, locale),
                },
                {
                  key: t('debug.network.finishedAt'),
                  value: formatTraceTimestamp(entry.finishedAt, locale),
                },
                { key: t('debug.network.duration'), value: `${entry.durationMs}ms` },
                {
                  key: t('debug.network.responseSize'),
                  value: isPresent(entry.responseSizeBytes) ? `${entry.responseSizeBytes} B` : '—',
                },
                ...(entry.error ? [{ key: t('debug.network.error'), value: entry.error }] : []),
              ]}
            />
          </NetworkDetailSection>

          <NetworkDetailSection title={t('debug.network.queryString')}>
            <NetworkKeyValueList entries={queryEntries} />
          </NetworkDetailSection>

          {(!!entry.requestBody || !!requestHeaderEntries.length) && (
            <NetworkDetailSection title={t('debug.network.request')}>
              <NetworkKeyValueList entries={requestHeaderEntries} />
              {!!entry.requestBody && (
                <pre className={styles.networkBodyPreview}>
                  {entry.requestBody}
                  {entry.requestBodyTruncated ? `\n${t('debug.network.truncated')}` : ''}
                </pre>
              )}
            </NetworkDetailSection>
          )}

          <NetworkDetailSection title={t('debug.network.response')}>
            <NetworkKeyValueList
              entries={[
                ...(entry.responseContentType
                  ? [{ key: 'content-type', value: entry.responseContentType }]
                  : []),
                ...responseHeaderEntries,
              ]}
            />
            {entry.responseBody ? (
              <pre className={styles.networkBodyPreview}>
                {entry.responseBody}
                {entry.responseBodyTruncated ? `\n${t('debug.network.truncated')}` : ''}
              </pre>
            ) : (
              <div className={styles.networkDetailEmpty}>—</div>
            )}
          </NetworkDetailSection>
        </div>
      )}
    </div>
  )
}
