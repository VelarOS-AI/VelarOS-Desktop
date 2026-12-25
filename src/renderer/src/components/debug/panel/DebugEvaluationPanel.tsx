// 评测台展示当前支线的运行比较、单次指标和可定位的问题证据。
import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { isEmpty, isNumber, stringifyPretty, toNullable } from '@velaros-ai/velaros/core'

import { useI18n } from '@/i18n/core/I18nContext'
import type { MessageKey } from '@/i18n/messages/index'
import {
  buildDebugEvaluation,
  buildDebugEvaluationCsv,
  type DebugEvaluationReport,
  filterDebugEvaluationReports,
} from '@/utils/debug/debugEvaluation'
import { debugTraceBranchOptions } from '@/utils/debug/debugTurns'
import { downloadTextFile } from '@/utils/dom/download.utils'

import type { ChatDebugTurnTrace } from './ChatDebugTurns'
import { redactDebugExport } from './debugDownloadPackage'

import styles from '@/styles/components/debug/panel/DebugEvaluationPanel.module.css'

const MetricLabels: Record<keyof DebugEvaluationReport['metrics'], MessageKey> = {
  toolCalls: 'debug.eval.toolCalls',
  toolFailures: 'debug.eval.toolFailures',
  exec: 'debug.eval.exec',
  nodeExecutions: 'debug.eval.nodeExecutions',
  pythonExecutions: 'debug.eval.pythonExecutions',
  observations: 'debug.eval.observations',
  cacheRequestRate: 'debug.eval.cacheRequestRate',
  cacheTokenRate: 'debug.eval.cacheTokenRate',
  cacheUnknown: 'debug.eval.cacheUnknown',
  cacheWriteTokens: 'debug.eval.cacheWriteTokens',
  contextTimeMs: 'debug.eval.contextTimeMs',
  scriptTimeMs: 'debug.eval.scriptTimeMs',
  repairTokens: 'debug.eval.repairTokens',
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
  completedRuns: 'debug.eval.completedRuns',
  evidenceGaps: 'debug.eval.evidenceGaps',
  repeatedPrograms: 'debug.eval.repeatedPrograms',
}

const Dimensions = [
  {
    title: 'debug.eval.quality',
    metrics: [
      'completedRuns',
      'blockedCompletions',
      'rejected',
      'pendingResponses',
      'toolCalls',
      'toolFailures',
      'executionSuccessRate',
      'executions',
      'failedExecutions',
      'cancelledExecutions',
      'pendingExecutions',
      'exec',
      'nodeExecutions',
      'pythonExecutions',
      'observations',
      'workers',
      'failedWorkers',
      'evidenceGaps',
    ],
  },
  {
    title: 'debug.eval.elapsed',
    metrics: [
      'firstTextP95Ms',
      'modelP50Ms',
      'modelP95Ms',
      'modelTimeMs',
      'contextTimeMs',
      'scriptTimeMs',
    ],
  },
  {
    title: 'debug.eval.cost',
    metrics: [
      'requests',
      'usageReported',
      'inputTokens',
      'outputTokens',
      'cacheRequestRate',
      'cacheTokenRate',
      'cacheUnknown',
      'cacheReadTokens',
      'cacheWriteTokens',
      'repairs',
      'repairTokens',
      'repeatedPrograms',
    ],
  },
] as const

const FindingLabels = {
  response: 'debug.eval.finding_response',
  execution: 'debug.eval.finding_execution',
  completion: 'debug.eval.finding_completion',
  gap: 'debug.eval.finding_gap',
  repeat: 'debug.eval.finding_repeat',
} satisfies Record<string, MessageKey>

function formatMetric(key: string, value: Nullable<number>, locale: string): string {
  if (!isNumber(value)) return '—'
  if (key.endsWith('Ms'))
    return `${(value / 1000).toLocaleString(locale, { maximumFractionDigits: 2 })} s`
  if (key.endsWith('Rate')) return `${(value * 100).toFixed(1)}%`
  return value.toLocaleString(locale)
}

function EvaluationRun({ report }: { report: DebugEvaluationReport }): ReactElement {
  const { t, locale } = useI18n()
  const download = (): void =>
    downloadTextFile(
      `velaros-evaluation-${report.runId}.json`,
      stringifyPretty(redactDebugExport({ ...report, exportedAt: new Date().toISOString() })),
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
      {Dimensions.map((group) => (
        <table key={group.title} className={styles.metrics}>
          <thead>
            <tr>
              <th>
                {t(group.title)} · {t('debug.eval.metric')}
              </th>
              <th>{t('debug.eval.current')}</th>
            </tr>
          </thead>
          <tbody>
            {group.metrics.map((key) => (
              <tr key={key}>
                <th>{t(MetricLabels[key])}</th>
                <td>{formatMetric(key, report.metrics[key], locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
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

function EvaluationComparison({
  reports,
  runNumbers,
}: {
  reports: readonly DebugEvaluationReport[]
  runNumbers: ReadonlyMap<string, number>
}): ReactElement {
  const { t, locale } = useI18n()
  return (
    <div className={styles.comparisonScroll}>
      <table className={styles.comparison}>
        <thead>
          <tr>
            <th>{t('debug.eval.compareRun')}</th>
            <th>{t('debug.eval.compareModels')}</th>
            <th>{t('debug.eval.requests')}</th>
            <th>{t('debug.eval.inputTokens')}</th>
            <th>{t('debug.eval.outputTokens')}</th>
            <th>{t('debug.eval.cacheReadTokens')}</th>
            <th>{t('debug.eval.modelP95Ms')}</th>
            <th>{t('debug.eval.executionSuccessRate')}</th>
            <th>{t('debug.eval.failedExecutions')}</th>
            <th>{t('debug.eval.compareCoverage')}</th>
          </tr>
        </thead>
        <tbody>
          {reports.map((report) => (
            <tr key={`${report.sessionId}:${report.runId}`}>
              <th title={report.runId}>
                {t('debug.eval.run', { number: runNumbers.get(report.runId) ?? 0 })}
              </th>
              <td>{report.models.join(' · ') || '—'}</td>
              <td>{report.metrics.requests.toLocaleString(locale)}</td>
              <td>{report.metrics.inputTokens.toLocaleString(locale)}</td>
              <td>{report.metrics.outputTokens.toLocaleString(locale)}</td>
              <td>{report.metrics.cacheReadTokens.toLocaleString(locale)}</td>
              <td>{formatMetric('modelP95Ms', report.metrics.modelP95Ms, locale)}</td>
              <td>
                {formatMetric('executionSuccessRate', report.metrics.executionSuccessRate, locale)}
              </td>
              <td>{report.metrics.failedExecutions.toLocaleString(locale)}</td>
              <td>
                {report.coverage.usageComplete && report.coverage.omittedTurns === 0
                  ? t('debug.eval.compareComplete')
                  : t('debug.eval.compareIncomplete')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function DebugEvaluationPanel({ trace }: { trace: ChatDebugTurnTrace }): ReactElement {
  const { t } = useI18n()
  const [selected, setSelected] = useState('')
  const [model, setModel] = useState('')
  const [onlyIssues, setOnlyIssues] = useState(false)
  const runs = useMemo(
    () => [...new Set(trace.page?.turns.map((turn) => turn.runId) ?? [])].reverse(),
    [trace.page]
  )
  const runId = runs.includes(selected) ? selected : (runs[0] ?? '')
  const reports = useMemo(
    () => (trace.page ? runs.map((id) => buildDebugEvaluation(trace.page!, id)) : []),
    [trace.page, runs]
  )
  const filtered = useMemo(
    () => filterDebugEvaluationReports(reports, { model, onlyIssues }),
    [reports, model, onlyIssues]
  )
  const runNumbers = useMemo(
    () => new Map(runs.map((id, index) => [id, runs.length - index])),
    [runs]
  )
  const report = toNullable(reports.find((item) => item.runId === runId))
  const exportCsv = (): void =>
    downloadTextFile('velaros-evaluation-comparison.csv', buildDebugEvaluationCsv(filtered), {
      mimeType: 'text/csv;charset=utf-8',
    })
  const changeBranch = (value: string): void => {
    setSelected('')
    setModel('')
    setOnlyIssues(false)
    trace.setBranch(value === '__root__' ? null : value)
  }
  return (
    <section className={styles.panel}>
      <div className={styles.selectors}>
        <Select
          aria-label={t('debug.turns.branchRoot')}
          value={trace.branch ?? '__root__'}
          options={[
            { value: '__root__', label: t('debug.turns.branchRoot') },
            ...debugTraceBranchOptions(trace.branches, trace.branch, t),
          ]}
          onChange={changeBranch}
        />
        <Select
          aria-label={t('debug.eval.current')}
          value={runId}
          disabled={isEmpty(runs)}
          options={runs.map((value, index) => ({
            value,
            label: t('debug.eval.run', { number: runs.length - index }),
          }))}
          onChange={setSelected}
        />
      </div>
      {!!trace.error && <p role="alert">{trace.error}</p>}
      {!isEmpty(reports) && (
        <>
          <p className={styles.note}>{t('debug.eval.compareScope')}</p>
          <div className={styles.filters}>
            <Input
              size="sm"
              value={model}
              placeholder={t('debug.eval.modelFilter')}
              aria-label={t('debug.eval.modelFilter')}
              onChange={(event) => setModel(event.target.value)}
            />
            <label className={styles.issueFilter}>
              <Switch size="sm" checked={onlyIssues} onCheckedChange={setOnlyIssues} />
              {t('debug.eval.onlyIssues')}
            </label>
            <Button size="sm" variant="outline" disabled={isEmpty(filtered)} onClick={exportCsv}>
              {t('debug.eval.exportCsv')}
            </Button>
          </div>
          {isEmpty(filtered) ? (
            <p className={styles.empty}>{t('debug.eval.noMatchingRuns')}</p>
          ) : (
            <EvaluationComparison reports={filtered} runNumbers={runNumbers} />
          )}
        </>
      )}
      {report ? (
        <EvaluationRun key={`${report.sessionId}:${report.runId}`} report={report} />
      ) : (
        <p>{trace.loading ? t('common.loading') : t('debug.turns.empty')}</p>
      )}
    </section>
  )
}
