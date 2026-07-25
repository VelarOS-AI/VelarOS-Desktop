import { type ReactElement, useMemo, useState } from 'react'
import { isEmpty } from '@velaros-ai/core'

import { useChatStore } from '@hooks/chat/runtime/models/chatStore'
import { usePetRealtimeUsageSessions } from '@/features/pet/petRealtimeUsage'
import { useI18n } from '@/i18n'
import type { TokenUsageBucket } from '@/pages/tokenUsagePage.model'
import { buildTokenUsageOverview, formatLocalDateInput } from '@/pages/tokenUsagePage.model'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import { useModelPricing } from '@/runtime/pricing/ModelPricingContext'

import styles from '@/styles/features/chat/ChatEmptyPlaceholder.module.css'

interface UsageCalendarCell {
  bucket: Nullable<TokenUsageBucket>
  day: Nullable<number>
  key: string
  level: 0 | 1 | 2 | 3 | 4
}

function formatCompactNumber(locale: string, value: number): string {
  const unit = value >= 1_000_000 ? 'M' : value >= 1_000 ? 'K' : ''
  const divisor = unit === 'M' ? 1_000_000 : unit === 'K' ? 1_000 : 1
  return `${new Intl.NumberFormat(locale, {
    maximumFractionDigits: unit === 'M' ? 2 : unit === 'K' ? 1 : 0,
  }).format(value / divisor)}${unit}`
}

function formatEstimatedUsd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

function resolveActivityLevel(value: number, maximum: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || maximum <= 0) return 0
  return Math.min(4, Math.max(1, Math.ceil((value / maximum) * 4))) as 1 | 2 | 3 | 4
}

function buildCalendarRows(buckets: TokenUsageBucket[]): UsageCalendarCell[][] {
  if (isEmpty(buckets)) return []

  const maximum = Math.max(...buckets.map((bucket) => bucket.totalTokens), 0)
  const firstWeekday = new Date(buckets[0].startAt).getDay()
  const mondayBasedOffset = (firstWeekday + 6) % 7
  const cells: UsageCalendarCell[] = Array.from({ length: mondayBasedOffset }, (_, index) => ({
    bucket: null,
    day: null,
    key: `leading-${index}`,
    level: 0,
  }))

  buckets.forEach((bucket) => {
    cells.push({
      bucket,
      day: new Date(bucket.startAt).getDate(),
      key: bucket.key,
      level: resolveActivityLevel(bucket.totalTokens, maximum),
    })
  })

  while (cells.length % 7 !== 0) {
    cells.push({
      bucket: null,
      day: null,
      key: `trailing-${cells.length}`,
      level: 0,
    })
  }

  const rows: UsageCalendarCell[][] = []
  for (let index = 0; index < cells.length; index += 7) rows.push(cells.slice(index, index + 7))
  return rows
}

function createWeekdayLabels(locale: string): string[] {
  const monday = new Date(2026, 0, 5)
  const formatter = new Intl.DateTimeFormat(locale, { weekday: 'narrow' })
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday)
    date.setDate(monday.getDate() + index)
    return formatter.format(date)
  })
}

export function ChatLaunchUsageSummary(): ReactElement {
  const { locale, t } = useI18n()
  const { state: accountState } = useCloudAccount()
  const { catalog: pricingCatalog } = useModelPricing()
  const sessions = useChatStore((state) => state.chat.sessions)
  const hydrated = useChatStore((state) => state.diskSessionHydrated)
  const [now] = useState(Date.now)
  const accountId = accountState.status === 'ready' ? accountState.snapshot.account.id : undefined
  const realtimeUsageSessions = usePetRealtimeUsageSessions(accountId)
  const overview = useMemo(
    () =>
      buildTokenUsageOverview({
        sessions: [...sessions, ...realtimeUsageSessions],
        selection: { mode: 'month', anchorDate: formatLocalDateInput(now) },
        locale,
        now,
        pricingCatalog,
      }),
    [locale, now, pricingCatalog, realtimeUsageSessions, sessions]
  )
  const calendarRows = useMemo(() => buildCalendarRows(overview.buckets), [overview.buckets])
  const weekdayLabels = useMemo(() => createWeekdayLabels(locale), [locale])
  const activeDays = overview.buckets.filter((bucket) => bucket.totalTokens > 0).length
  const favoriteModel = overview.models[0] ?? null
  const loadingValue = hydrated ? null : '…'
  const totalTokens = loadingValue ?? formatCompactNumber(locale, overview.totalTokens)
  const cost =
    loadingValue ?? (overview.hasUnpricedUsage ? '—' : formatEstimatedUsd(overview.costUsd))

  return (
    <section
      className={styles.usageSummary}
      aria-labelledby="workspace-usage-summary-title"
      aria-busy={!hydrated}
      data-loading={!hydrated}
    >
      <header className={styles.usageSummaryHeader}>
        <div>
          <h2 id="workspace-usage-summary-title">{t('workspace.launchUsageTitle')}</h2>
          <p>{t('workspace.launchUsageSubtitle')}</p>
        </div>
        <span>{t('workspace.launchUsageRange')}</span>
      </header>

      <div className={styles.usageSummaryBody}>
        <dl className={styles.usageMetrics}>
          <div className={styles.usageMetric}>
            <dt>{t('workspace.launchUsageTokens')}</dt>
            <dd>{totalTokens}</dd>
            <small>
              {t('workspace.launchUsageInputOutput', {
                input: hydrated ? formatCompactNumber(locale, overview.inputTokens) : '…',
                output: hydrated ? formatCompactNumber(locale, overview.outputTokens) : '…',
              })}
            </small>
          </div>
          <div className={styles.usageMetric}>
            <dt>{t('workspace.launchUsageActiveDays')}</dt>
            <dd>{hydrated ? activeDays : '…'}</dd>
            <small>{t('workspace.launchUsageActiveDaysHint')}</small>
          </div>
          <div className={styles.usageMetric}>
            <dt>{t('workspace.launchUsageCost')}</dt>
            <dd>{cost}</dd>
            <small>{t('workspace.launchUsageCostHint')}</small>
          </div>
          <div className={styles.usageMetric}>
            <dt>{t('workspace.launchUsageFavoriteModel')}</dt>
            <dd title={favoriteModel?.label}>{hydrated ? (favoriteModel?.label ?? '—') : '…'}</dd>
            <small>{hydrated ? (favoriteModel?.provider ?? '—') : '…'}</small>
          </div>
        </dl>

        <div className={styles.usageActivity}>
          <div className={styles.usageActivityHeader}>
            <strong>{t('workspace.launchUsageActivity')}</strong>
            <span>{t('workspace.launchUsageActivityHint')}</span>
          </div>
          <table className={styles.usageActivityTable}>
            <thead>
              <tr>
                {weekdayLabels.map((label, index) => (
                  <th key={`${label}-${index}`} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {calendarRows.map((row, rowIndex) => (
                <tr key={`week-${rowIndex}`}>
                  {row.map((cell) => (
                    <td
                      key={cell.key}
                      data-empty={!cell.bucket}
                      data-level={cell.level}
                      title={
                        cell.bucket
                          ? t('workspace.launchUsageActivityCell', {
                              date: cell.bucket.label,
                              tokens: formatCompactNumber(locale, cell.bucket.totalTokens),
                            })
                          : undefined
                      }
                    >
                      {cell.day ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
