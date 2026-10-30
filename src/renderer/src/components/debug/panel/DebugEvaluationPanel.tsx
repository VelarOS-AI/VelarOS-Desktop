// 评测台展示真实运行指标和可定位的问题证据。
import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'

import { isEmpty, isNumber, stringifyPretty } from '@velaros-ai/core'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'

import { useI18n } from '@/i18n/core/I18nContext'
import type { MessageKey } from '@/i18n/messages/index'
import { buildDebugEvaluation, type DebugEvaluationReport } from '@/utils/debug/debugEvaluation'
import { debugTraceBranchOptions } from '@/utils/debug/debugTurns'
import { downloadTextFile } from '@/utils/dom/download.utils'

import type { ChatDebugTurnTrace } from './ChatDebugTurns'

import styles from '@/styles/components/debug/panel/DebugEvaluationPanel.module.css'

const MetricLabels: Record<keyof DebugEvaluationReport['metrics'], MessageKey> = {
  requests: 'debug.eval.requests',
  rejected: 'debug.eval.rejected',
  repairs: 'debug.eval.repairs',
  pendingResponses: 'debug.eval.pendingResponses',
  usageReported: 'debug.eval.usageReported',
  inputTokens: 'debug.eval.inputTokens',
  outputTokens: 'debug.eval.outputTokens',
  cacheReadTokens: 'debug.eval.cacheReadTokens',
  modelTimeMs: 'debug.eval.modelTimeMs',
  modelP50Ms: 'debug.eval.modelP50Ms',
  modelP95Ms: 'debug.eval.modelP95Ms',
  firstTextP95Ms: 'debug.eval.firstTextP95Ms',
  executions: 'debug.eval.executions',
  failedExecutions: 'debug.eval.failedExecutions',
  cancelledExecutions: 'debug.eval.cancelledExecutions',
  pendingExecutions: 'debug.eval.pendingExecutions',
  executionSuccessRate: 'debug.eval.executionSuccessRate',
  workers: 'debug.eval.workers',
  failedWorkers: 'debug.eval.failedWorkers',
  blockedCompletions: 'debug.eval.blockedCompletions',
  verificationPassed: 'debug.eval.verificationPassed',
  evidenceGaps: 'debug.eval.evidenceGaps',
  repeatedPrograms: 'debug.eval.repeatedPrograms',
}

const FindingLabels = {
  response: 'debug.eval.finding_response',
  execution: 'debug.eval.finding_execution',
  verification: 'debug.eval.finding_verification',
  gap: 'debug.eval.finding_gap',
  repeat: 'debug.eval.finding_repeat',
} satisfies Record<string, MessageKey>

function EvaluationRun({ report }: { report: DebugEvaluationReport }): ReactElement {
  const { t, locale } = useI18n()
  const format = (key: string, value: Nullable<number>): string => {
    if (!isNumber(value)) return '—'
    if (key.endsWith('Ms'))
      return `${(value / 1000).toLocaleString(locale, { maximumFractionDigits: 2 })} s`
    if (key === 'executionSuccessRate') return `${(value * 100).toFixed(1)}%`
    return value.toLocaleString(locale)
  }
  const download = (): void =>
    downloadTextFile(
      `velaros-evaluation-${report.runId}.json`,
      stringifyPretty({
        ...report,
        exportedAt: new Date().toISOString(),
      }),
      { mimeType: 'application/json;charset=utf-8' }
    )
  return (
    <>
      <p className={styles.note}>{t('debug.eval.scope')}</p>
      <p className={styles.note} title={report.runId}>
        {report.models.join(' · ')}
      </p>
      {!report.coverage.usageComplete && (
        <p className={styles.warning}>{t('debug.eval.incompleteUsage')}</p>
      )}
      <table className={styles.metrics}>
        <thead>
          <tr>
            <th>{t('debug.eval.metric')}</th>
            <th>{t('debug.eval.current')}</th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(MetricLabels) as Array<keyof DebugEvaluationReport['metrics']>).map(
            (key) => {
              const current = report.metrics[key]
              return (
                <tr key={key}>
                  <th>{t(MetricLabels[key])}</th>
                  <td>{format(key, current)}</td>
                </tr>
              )
            }
          )}
        </tbody>
      </table>
      <p className={styles.note}>{t('debug.eval.definitions')}</p>
      <div className={styles.actions}>
        <Button size="sm" variant="outline" onClick={download}>
          {t('debug.eval.export')}
        </Button>
      </div>
      <section className={styles.evidence}>
        <h3>{t('debug.eval.findings')}</h3>
        {report.findings.map((finding, index) => (
          <article className={styles.finding} key={index}>
            <strong>
              {t(FindingLabels[finding.kind])} · #{finding.sequence}
            </strong>
            <p>{finding.message}</p>
            <code>{finding.reference}</code>
          </article>
        ))}
        {isEmpty(report.findings) && <p>{t('debug.eval.noFindings')}</p>}
      </section>
    </>
  )
}

export function DebugEvaluationPanel({ trace }: { trace: ChatDebugTurnTrace }): ReactElement {
  const { t } = useI18n()
  const [selected, setSelected] = useState('')
  const runs = useMemo(
    () => [...new Set(trace.page?.turns.map((turn) => turn.runId) ?? [])].reverse(),
    [trace.page]
  )
  const runId = runs.includes(selected) ? selected : (runs[0] ?? '')
  const report = useMemo(
    () => (trace.page && runId ? buildDebugEvaluation(trace.page, runId) : null),
    [trace.page, runId]
  )
  return (
    <section className={styles.panel}>
      <Select
        aria-label={t('debug.turns.branchRoot')}
        value={trace.branch ?? '__root__'}
        options={[
          { value: '__root__', label: t('debug.turns.branchRoot') },
          ...debugTraceBranchOptions(trace.branches, trace.branch, t),
        ]}
        onChange={(value) => trace.setBranch(value === '__root__' ? null : value)}
      />
      <div className={styles.actions}>
        <Select
          value={runId}
          options={runs.map((value, index) => ({
            value,
            label: t('debug.eval.run', { number: runs.length - index }),
          }))}
          onChange={setSelected}
        />
        <Button size="sm" variant="outline" disabled={trace.loading} onClick={trace.reload}>
          {t('debug.turns.reload')}
        </Button>
      </div>
      {!!trace.error && <p role="alert">{trace.error}</p>}
      {report ? (
        <EvaluationRun key={`${report.sessionId}:${report.runId}`} report={report} />
      ) : (
        <p>{trace.loading ? t('common.loading') : t('debug.turns.empty')}</p>
      )}
    </section>
  )
}
