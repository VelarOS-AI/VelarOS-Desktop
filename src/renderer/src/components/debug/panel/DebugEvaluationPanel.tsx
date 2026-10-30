// 评测台以真实运行指标、人工验收、对照基线和可定位问题组成一条闭环。
import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'

import { isEmpty, isNumber, stringifyPretty } from '@velaros-ai/core'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'

import { useDebugEvaluationReview } from '@/hooks/debug/useDebugEvaluationReview'
import { useI18n } from '@/i18n/core/I18nContext'
import type { MessageKey } from '@/i18n/messages/index'
import { buildDebugEvaluation, type DebugEvaluationReport } from '@/utils/debug/debugEvaluation'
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

const OutcomeLabels = {
  pending: 'debug.eval.outcome_pending',
  passed: 'debug.eval.outcome_passed',
  failed: 'debug.eval.outcome_failed',
  blocked: 'debug.eval.outcome_blocked',
} satisfies Record<string, MessageKey>
const CategoryLabels = {
  unclassified: 'debug.eval.category_unclassified',
  system: 'debug.eval.category_system',
  decision: 'debug.eval.category_decision',
  model: 'debug.eval.category_model',
  environment: 'debug.eval.category_environment',
  operator: 'debug.eval.category_operator',
} satisfies Record<string, MessageKey>
const FindingLabels = {
  response: 'debug.eval.finding_response',
  execution: 'debug.eval.finding_execution',
  verification: 'debug.eval.finding_verification',
  gap: 'debug.eval.finding_gap',
  repeat: 'debug.eval.finding_repeat',
} satisfies Record<string, MessageKey>

function EvaluationRun({ report }: { report: DebugEvaluationReport }): ReactElement {
  const { t, locale } = useI18n()
  const { review, setReview, baseline, error, saved, save } = useDebugEvaluationReview(report)
  const comparable = !!review.task.trim() && baseline?.task === review.task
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
        review,
        baseline,
        comparisonEligible: comparable,
      }),
      { mimeType: 'application/json;charset=utf-8' }
    )
  return (
    <>
      <p className={styles.note}>{t('debug.eval.scope')}</p>
      <p className={styles.note}>
        {report.models.join(' · ')} · {report.runId}
      </p>
      {!report.coverage.usageComplete && (
        <p className={styles.warning}>{t('debug.eval.incompleteUsage')}</p>
      )}
      <table className={styles.metrics}>
        <thead>
          <tr>
            <th>{t('debug.eval.metric')}</th>
            <th>{t('debug.eval.current')}</th>
            <th>{t('debug.eval.delta')}</th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(MetricLabels) as Array<keyof DebugEvaluationReport['metrics']>).map(
            (key) => {
              const current = report.metrics[key]
              const before = comparable ? baseline?.metrics[key] : null
              return (
                <tr key={key}>
                  <th>{t(MetricLabels[key])}</th>
                  <td>{format(key, current)}</td>
                  <td>
                    {isNumber(before) && isNumber(current) ? format(key, current - before) : '—'}
                  </td>
                </tr>
              )
            }
          )}
        </tbody>
      </table>
      <p className={styles.note}>{t('debug.eval.definitions')}</p>
      {!!baseline && (
        <p className={styles.note}>
          {t('debug.eval.baselineInfo', {
            task: baseline.task,
            revision: baseline.revision,
            date: baseline.savedAt,
          })}
        </p>
      )}
      <section className={styles.form}>
        <h3>{t('debug.eval.review')}</h3>
        <label>
          {t('debug.eval.task')}
          <Input
            value={review.task}
            maxLength={256}
            onChange={(event) => setReview({ ...review, task: event.target.value })}
          />
        </label>
        <label>
          {t('debug.eval.revision')}
          <Input
            value={review.revision}
            maxLength={256}
            onChange={(event) => setReview({ ...review, revision: event.target.value })}
          />
        </label>
        <label>
          {t('debug.eval.criteria')}
          <Textarea
            value={review.criteria}
            maxLength={8000}
            onChange={(event) => setReview({ ...review, criteria: event.target.value })}
          />
        </label>
        <label>
          {t('debug.eval.evidence')}
          <Textarea
            value={review.evidence}
            maxLength={8000}
            onChange={(event) => setReview({ ...review, evidence: event.target.value })}
          />
        </label>
        <label>
          {t('debug.eval.outcome')}
          <Select
            value={review.outcome}
            options={(['pending', 'passed', 'failed', 'blocked'] as const).map((value) => ({
              value,
              label: t(OutcomeLabels[value]),
            }))}
            onChange={(value) => setReview({ ...review, outcome: value as typeof review.outcome })}
          />
        </label>
        <label>
          {t('debug.eval.category')}
          <Select
            value={review.category}
            options={(
              ['unclassified', 'system', 'decision', 'model', 'environment', 'operator'] as const
            ).map((value) => ({ value, label: t(CategoryLabels[value]) }))}
            onChange={(value) =>
              setReview({ ...review, category: value as typeof review.category })
            }
          />
        </label>
        <label>
          {t('debug.eval.interventions')}
          <Input
            type="number"
            min={0}
            step={1}
            value={review.interventions}
            onChange={(event) =>
              setReview({
                ...review,
                interventions: Math.max(0, Math.floor(+event.target.value || 0)),
              })
            }
          />
        </label>
        <label>
          {t('debug.eval.notes')}
          <Textarea
            value={review.notes}
            maxLength={8000}
            onChange={(event) => setReview({ ...review, notes: event.target.value })}
          />
        </label>
        <div className={styles.actions}>
          <Button size="sm" onClick={() => save()}>
            {t('debug.eval.save')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={
              !review.task.trim() || !review.criteria.trim() || review.outcome === 'pending'
            }
            onClick={() => save(true)}
          >
            {t('debug.eval.saveBaseline')}
          </Button>
          <Button size="sm" variant="outline" onClick={download}>
            {t('debug.eval.export')}
          </Button>
        </div>
        {saved && <p role="status">{t('debug.eval.saved')}</p>}
        {!!error && (
          <p role="alert" className={styles.warning}>
            {error}
          </p>
        )}
      </section>
      <section className={styles.form}>
        <h3>{t('debug.eval.findings')}</h3>
        <p className={styles.note}>{t('debug.eval.findingsHint')}</p>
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
          ...(trace.page?.branches ?? []).map((entry) => ({
            value: entry.sessionId,
            label: t(`debug.turns.branch.${entry.kind}`, { id: entry.sessionId }),
          })),
        ]}
        onChange={(value) => trace.setBranch(value === '__root__' ? null : value)}
      />
      <div className={styles.actions}>
        <Select
          value={runId}
          options={runs.map((value) => ({ value, label: value }))}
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
