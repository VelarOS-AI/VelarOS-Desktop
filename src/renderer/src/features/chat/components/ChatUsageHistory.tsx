import { type ReactElement, useState } from 'react'
import type { StreamUsageTelemetryPayload } from '@velaros/ipc/protocol'

import { isEmpty, isFiniteNumber } from '@velaros-ai/core'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'

import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import {
  type ChatUsageRecords,
  usageLedgerHistoryPage,
  usageLedgerTotals,
  usageRequestIdentity,
} from '@/hooks/chat/state/session/chatUsageLedger'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/features/chat/ChatUsageHistory.module.css'

const UsageHistoryPageSize = 25

/** 完整账本独立于图表的日期范围；逐页查询，迟到补账保持请求身份与首次时间。 */
export function ChatUsageHistory({
  sessions,
}: {
  sessions: ReadonlyArray<Pick<ChatSession, 'id' | 'title' | 'runtime'>>
}): ReactElement {
  const { t } = useI18n()
  const [selectedId, setSelectedId] = useState('')
  const choices = sessions.filter(
    (session) => usageLedgerTotals(session.runtime.usageTelemetry).requests > 0
  )
  const session = choices.find((choice) => choice.id === selectedId) ?? choices[0]
  return (
    <section className={styles.root} aria-label={t('account.tokenUsageHistory')}>
      <div className={styles.header}>
        <div>
          <h2>{t('account.tokenUsageHistory')}</h2>
          <p>{t('account.tokenUsageHistoryScope')}</p>
        </div>
        {!isEmpty(choices) && (
          <Select
            aria-label={t('account.tokenUsageHistorySession')}
            value={session.id}
            options={choices.map((choice) => ({
              value: choice.id,
              label: choice.title || choice.id,
            }))}
            onChange={setSelectedId}
          />
        )}
      </div>
      {session ? (
        <UsageHistoryTable key={session.id} records={session.runtime.usageTelemetry} />
      ) : (
        <p>{t('account.tokenUsageModelEmpty')}</p>
      )}
    </section>
  )
}

function UsageHistoryTable({ records }: { records: ChatUsageRecords }): ReactElement {
  const { locale, t } = useI18n()
  const [selectedPage, setSelectedPage] = useState(0)
  const totals = usageLedgerTotals(records)
  const pageCount = Math.max(1, Math.ceil(totals.requests / UsageHistoryPageSize))
  const page = Math.min(selectedPage, pageCount - 1)
  const rows = usageLedgerHistoryPage(records, page * UsageHistoryPageSize, UsageHistoryPageSize)
  const number = (value: LooseOptional<number>): string =>
    isFiniteNumber(value)
      ? new Intl.NumberFormat(locale).format(value)
      : t('account.tokenUsageUnknown')
  const cost = (value: LooseOptional<number>): string =>
    isFiniteNumber(value)
      ? new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: 'USD',
          maximumFractionDigits: 6,
        }).format(value)
      : t('account.tokenUsageUnknown')
  const status = (row: StreamUsageTelemetryPayload): string =>
    t(
      row.coverage === 'inflight'
        ? 'account.tokenUsageInflight'
        : row.coverage === 'unknown' ||
            !isFiniteNumber(row.inputTokens) ||
            !isFiniteNumber(row.outputTokens)
          ? 'account.tokenUsageUnknown'
          : 'account.tokenUsageKnown'
    )
  return (
    <>
      <p className={styles.totals}>
        {t('account.tokenUsageHistoryTotals', {
          count: totals.requests,
          input: number(totals.inputTokens),
          output: number(totals.outputTokens),
        })}
      </p>
      {totals.unknownRequests > 0 && (
        <p>{t('account.tokenUsageUnknownRequests', { count: totals.unknownRequests })}</p>
      )}
      <p>
        {t('account.tokenUsageReportedTotal', {
          cost: cost(totals.costUsd),
          count: totals.unknownCostRequests,
        })}
      </p>
      <div className={styles.tableScroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t('account.tokenUsageRequest')}</th>
              <th scope="col">{t('account.tokenUsageRequestModel')}</th>
              <th scope="col">{t('account.tokenUsageRequestStatus')}</th>
              <th scope="col">{t('account.tokenUsageInputOutput')}</th>
              <th scope="col">{t('account.tokenUsageReportedCost')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={usageRequestIdentity(row)}>
                <td>
                  <time>
                    {isFiniteNumber(row.timestamp)
                      ? new Date(row.timestamp).toLocaleString(locale)
                      : t('account.tokenUsageUnknown')}
                  </time>
                  <code>{row.requestId ?? usageRequestIdentity(row)}</code>
                </td>
                <td>
                  {row.model}
                  <small>{row.provider}</small>
                </td>
                <td>{status(row)}</td>
                <td>
                  {number(row.inputTokens)} / {number(row.outputTokens)}
                </td>
                <td>{cost(row.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav className={styles.pagination} aria-label={t('account.tokenUsageHistory')}>
        <Button
          size="sm"
          variant="outline"
          disabled={page === 0}
          onClick={() => setSelectedPage(page - 1)}
        >
          {t('account.tokenUsagePreviousPage')}
        </Button>
        <span aria-live="polite">
          {t('account.tokenUsagePage', { page: page + 1, pages: pageCount })}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={page + 1 >= pageCount}
          onClick={() => setSelectedPage(page + 1)}
        >
          {t('account.tokenUsageNextPage')}
        </Button>
      </nav>
    </>
  )
}
