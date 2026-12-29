// 评测台展示当前支线的运行比较、单次指标和可定位的问题证据。
import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { ChartBarIcon } from '@phosphor-icons/react/dist/csr/ChartBar'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { TargetIcon } from '@phosphor-icons/react/dist/csr/Target'
import { CoinsIcon } from '@phosphor-icons/react/dist/csr/Coins'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle'
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight'
import { ExportIcon } from '@phosphor-icons/react/dist/csr/Export'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { isEmpty, isNumber, stringifyPretty, toNullable } from '@velaros-ai/velaros/core'

import { useI18n } from '@/i18n/core/I18nContext'
import type { MessageKey } from '@/i18n/messages/index'
import {
  buildDebugEvaluation,
  buildDebugEvaluationCsv,
  type DebugEvaluationReport,
  filterDebugEvaluationReports,
} from '@/utils/debug/debugEvaluation'
import { formatDebugModel, groupDebugRuns } from '@/utils/debug/debugTurns'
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
    icon: TargetIcon,
    summary: 'executionSuccessRate',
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
    icon: ClockIcon,
    summary: 'modelTimeMs',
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
    icon: CoinsIcon,
    summary: 'tokens',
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
  truncated: 'debug.eval.finding_truncated',
  tool: 'debug.toolError',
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

type Metric = keyof DebugEvaluationReport['metrics']
function models(report: DebugEvaluationReport) {
  return report.models.map(formatDebugModel).join(' · ') || '—'
}

const purposeLabels: Record<string, MessageKey> = {
  'task-decision': 'debug.eval.auxDecision',
  'task-repair': 'debug.eval.auxRepair',
  'environment-setup': 'debug.eval.auxSetup',
  'skill-capture': 'debug.eval.auxSkill',
  history: 'debug.eval.auxHistory',
  recovery: 'debug.eval.auxRecovery',
  brief: 'debug.eval.auxBrief',
  progress: 'debug.eval.auxProgress',
  memory: 'debug.eval.auxMemory',
  routing: 'debug.eval.auxRouting',
}
const skipLabels: Record<string, MessageKey> = {
  continuation: 'debug.eval.auxContinue',
  inherited: 'debug.eval.auxInherited',
  disabled: 'debug.eval.auxDisabled',
  unavailable: 'debug.eval.auxUnavailable',
}

function AuxiliaryActivity({ page }: { page: ChatDebugTurnTrace['page'] }) {
  const { t, locale } = useI18n()
  if (!page?.auxiliary) return null
  const { requests, skippedPreflight } = page.auxiliary
  const known = requests.filter((row) => isNumber(row.inputTokens) && isNumber(row.outputTokens))
  const groups = Map.groupBy(requests, (row) => row.purpose)
  return (
    <div className={styles.groups}>
      <details>
        <summary>
          {t('debug.eval.auxTitle')}
          <span>{t('debug.eval.auxCount', { count: requests.length })}</span>
          <CaretRightIcon size={13} />
        </summary>
        <dl>
          {skippedPreflight && (
            <div>
              <dt>{t('debug.eval.auxSkip')}</dt>
              <dd>{t(skipLabels[skippedPreflight] ?? 'debug.eval.auxUnavailable')}</dd>
            </div>
          )}
          <div>
            <dt>{t('debug.eval.auxKnown')}</dt>
            <dd>
              {known.length} / {requests.length}
            </dd>
          </div>
          {!groups.has('memory') && (
            <div>
              <dt>{t('debug.eval.auxMemory')}</dt>
              <dd>{t('debug.eval.auxCount', { count: 0 })}</dd>
            </div>
          )}
          {Array.from(groups, ([purpose, rows]) => (
            <div key={purpose} className={styles.auxRows}>
              <dt>
                {purposeLabels[purpose] ? t(purposeLabels[purpose]) : purpose} · {rows.length}
              </dt>
              <dd>
                {rows.map((row, index) => {
                  const status = row.truncated
                    ? t('debug.eval.finding_truncated')
                    : row.failed
                      ? t('debug.eval.auxFailed')
                      : row.adopted === null
                        ? null
                        : t(row.adopted ? 'debug.eval.auxAccepted' : 'debug.eval.auxUnused')
                  const result = (value: typeof row.skillResult) =>
                    value === 'saved'
                      ? t('debug.eval.reviewSaved')
                      : value === 'pending'
                        ? t('debug.eval.reviewPending')
                        : value === 'failed'
                          ? t('debug.eval.auxFailed')
                          : value === 'declined'
                            ? t('debug.eval.reviewDeclined')
                            : t('debug.eval.reviewSkipped')
                  const tokens =
                    isNumber(row.inputTokens) && isNumber(row.outputTokens)
                      ? '↑ ' +
                        row.inputTokens.toLocaleString(locale) +
                        ' ↓ ' +
                        row.outputTokens.toLocaleString(locale)
                      : t('debug.eval.auxUnknown')
                  return (
                    <div key={index}>
                      <strong>
                        {[
                          row.model,
                          status,
                          row.memoryResult &&
                            t('debug.eval.reviewMemory', { status: result(row.memoryResult) }),
                          row.skillResult &&
                            t('debug.eval.reviewSkill', { status: result(row.skillResult) }),
                          isNumber(row.suggestions)
                            ? t('debug.eval.auxSuggestions', { count: row.suggestions })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </strong>
                      <div>
                        {[
                          tokens,
                          isNumber(row.cacheReadTokens)
                            ? t('debug.eval.cacheReadTokens') +
                              ' ' +
                              row.cacheReadTokens.toLocaleString(locale)
                            : null,
                          isNumber(row.durationMs)
                            ? formatMetric('modelTimeMs', row.durationMs, locale)
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  )
                })}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  )
}

function EvaluationRun({
  report,
  turnNumbers,
  onInspect,
}: {
  report: DebugEvaluationReport
  turnNumbers: ReadonlyMap<number, number>
  onInspect: (sequence: number) => void
}): ReactElement {
  const { metrics, findings } = report
  const cells: readonly Metric[] = [
    'cacheTokenRate',
    'cacheRequestRate',
    'toolCalls',
    'toolFailures',
  ]

  const { t, locale } = useI18n()
  const download = (): void =>
    downloadTextFile(
      `velaros-evaluation-${report.runId}.json`,
      stringifyPretty(redactDebugExport({ ...report, exportedAt: new Date().toISOString() })),
      { mimeType: 'application/json;charset=utf-8' }
    )
  return (
    <>
      <div className={styles.modelLine}>
        <strong title={report.runId}>{models(report)}</strong>
        <IconButton size="icon-sm" label={t('debug.eval.export')} onClick={download}>
          <ExportIcon size={16} />
        </IconButton>
      </div>
      <dl className={styles.metrics}>
        {cells.map((key) => (
          <div key={key} data-attention={key === 'toolFailures' && metrics.toolFailures > 0}>
            <dt>{t(MetricLabels[key])}</dt>
            <dd>{formatMetric(key, metrics[key], locale)}</dd>
            {key.endsWith('Rate') && isNumber(metrics[key]) && (
              <progress aria-hidden="true" value={metrics[key] ?? 0} max={1} />
            )}
          </div>
        ))}
      </dl>
      <dl className={styles.usage}>
        <div>
          <dt>{t('debug.input')}</dt>
          <dd>
            {metrics.usageReported ? formatMetric('inputTokens', metrics.inputTokens, locale) : '—'}
          </dd>
        </div>
        <div>
          <dt>{t('debug.output')}</dt>
          <dd>
            {metrics.usageReported
              ? formatMetric('outputTokens', metrics.outputTokens, locale)
              : '—'}
          </dd>
        </div>
        <div>
          <dt>{t('debug.modelTime')}</dt>
          <dd>{formatMetric('modelTimeMs', metrics.modelTimeMs, locale)}</dd>
        </div>
      </dl>
      {!report.coverage.usageComplete && (
        <p className={styles.warning}>{t('debug.eval.incompleteUsage')}</p>
      )}
      <section className={styles.evidence}>
        <h3>
          {findings.length ? (
            <WarningCircleIcon size={16} weight="fill" />
          ) : (
            <CheckCircleIcon size={16} weight="fill" />
          )}
          {t('debug.eval.findings')}
          <span>{findings.length}</span>
        </h3>
        {findings.map((finding, index) => (
          <button
            type="button"
            className={styles.finding}
            onClick={() => onInspect(finding.sequence)}
            key={index}
            title={t('debug.viewTurn')}
          >
            <strong>
              {t(FindingLabels[finding.kind])} ·{' '}
              {t('debug.turns.title', { turn: turnNumbers.get(finding.sequence)! })}
              <ArrowRightIcon size={14} />
            </strong>
            <span>{finding.message}</span>
            <code>
              #{finding.sequence} · {finding.reference}
            </code>
          </button>
        ))}
        {isEmpty(findings) && <p className={styles.note}>{t('debug.eval.noFindings')}</p>}
      </section>
      <section className={styles.groups}>
        {Dimensions.map(({ title, metrics: keys, icon: Icon, summary }) => (
          <details key={title}>
            <summary>
              <Icon size={17} weight="duotone" />
              {t(title)}
              <span>
                {summary === 'tokens' ? (
                  metrics.usageReported ? (
                    `${(metrics.inputTokens + metrics.outputTokens).toLocaleString(locale)} Token`
                  ) : (
                    '—'
                  )
                ) : (
                  <>
                    {summary === 'executionSuccessRate' && t('debug.scriptRate') + ' '}
                    {formatMetric(summary, metrics[summary], locale)}
                  </>
                )}
              </span>
              <CaretRightIcon size={13} />
            </summary>
            <dl aria-label={t('debug.eval.metric')}>
              {keys.map((key) => (
                <div key={key}>
                  <dt>{t(MetricLabels[key])}</dt>
                  <dd>{formatMetric(key, metrics[key], locale)}</dd>
                </div>
              ))}
            </dl>
          </details>
        ))}
      </section>
      <details className={styles.note}>
        <summary>{t('debug.definitionsTitle')}</summary>
        <p>{t('debug.eval.scope')}</p>
        <p>{t('debug.eval.definitions')}</p>
      </details>
    </>
  )
}

const CompareMetrics = [
  'requests',
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheTokenRate',
  'modelP95Ms',
  'executionSuccessRate',
  'failedExecutions',
  'toolCalls',
  'toolFailures',
] as const

function EvaluationComparison({
  reports,
  runNumbers,
  onSelect,
}: {
  reports: readonly DebugEvaluationReport[]
  runNumbers: ReadonlyMap<string, number>
  onSelect: (value: string) => void
}): ReactElement {
  const { t, locale } = useI18n()
  return (
    <div className={styles.comparisons}>
      {reports.map((report) => (
        <article key={report.runId}>
          <button type="button" onClick={() => onSelect(report.runId)} title={report.runId}>
            {t('debug.eval.run', { number: runNumbers.get(report.runId) ?? 0 })}
            <span>
              {report.coverage.usageComplete && report.coverage.omittedTurns === 0
                ? t('debug.eval.compareComplete')
                : t('debug.eval.compareIncomplete')}
            </span>
            <ArrowRightIcon size={15} />
          </button>
          <p>{models(report)}</p>
          <dl>
            {CompareMetrics.map((key) => (
              <div key={key}>
                <dt>{t(MetricLabels[key])}</dt>
                <dd>{formatMetric(key, report.metrics[key], locale)}</dd>
              </div>
            ))}
          </dl>
        </article>
      ))}
    </div>
  )
}

export function DebugEvaluationPanel({
  trace,
  selected,
  setSelected,
  onInspect,
}: {
  trace: ChatDebugTurnTrace
  selected: string
  setSelected: (value: string) => void
  onInspect: (sequence: number) => void
}): ReactElement {
  const { t } = useI18n()
  const [comparing, setComparing] = useState(false)
  const [model, setModel] = useState('')
  const [onlyIssues, setOnlyIssues] = useState(false)
  const groups = useMemo(() => groupDebugRuns(trace.page?.turns ?? []), [trace.page])
  const runs = useMemo(() => [...groups.keys()].reverse(), [groups])
  const runId = groups.has(selected) ? selected : (runs[0] ?? '')
  const turnNumbers = useMemo(
    () => new Map(groups.get(runId)?.turns.map((turn) => [turn.sequence, turn.turn])),
    [groups, runId]
  )
  const reports = useMemo(() => {
    const page = trace.page
    if (!page || !runs.length) return []
    return (comparing ? runs : [runId]).map((id) =>
      buildDebugEvaluation({ ...page, turns: groups.get(id)!.turns }, id)
    )
  }, [trace.page, runs, groups, comparing, runId])
  const filtered = useMemo(
    () => filterDebugEvaluationReports(reports, { model, onlyIssues }),
    [reports, model, onlyIssues]
  )
  const runNumbers = useMemo(
    () => new Map([...groups].map(([id, run]) => [id, run.number])),
    [groups]
  )
  const report = toNullable(reports.find((item) => item.runId === runId))
  const exportCsv = (): void =>
    downloadTextFile('velaros-evaluation-comparison.csv', buildDebugEvaluationCsv(filtered), {
      mimeType: 'text/csv;charset=utf-8',
    })
  return (
    <section className={styles.panel}>
      {!!trace.error && (
        <p className={styles.warning} role="alert">
          {trace.error}
        </p>
      )}
      {!comparing && (!runs.length || runId === runs[0]) && <AuxiliaryActivity page={trace.page} />}
      {report ? (
        <>
          <div className={styles.selectors}>
            <Select
              size="sm"
              aria-label={t('debug.eval.current')}
              value={runId}
              options={runs.map((value) => ({
                value,
                label: t('debug.eval.run', { number: runNumbers.get(value)! }),
              }))}
              onChange={(id) => {
                setSelected(id)
                setComparing(false)
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={comparing}
              onClick={() => setComparing(!comparing)}
            >
              <ChartBarIcon size={15} />
              {t(comparing ? 'debug.runView' : 'debug.compare')}
            </Button>
          </div>
          {comparing ? (
            <>
              <div className={styles.filters}>
                <Input
                  size="sm"
                  type="search"
                  value={model}
                  placeholder={t('debug.eval.modelFilter')}
                  aria-label={t('debug.eval.modelFilter')}
                  onChange={(event) => setModel(event.target.value)}
                />
                <IconButton
                  size="icon-sm"
                  label={t('debug.eval.exportCsv')}
                  disabled={isEmpty(filtered)}
                  onClick={exportCsv}
                >
                  <ExportIcon size={16} />
                </IconButton>
              </div>
              <label className={styles.issueFilter}>
                <input
                  type="checkbox"
                  checked={onlyIssues}
                  onChange={(event) => setOnlyIssues(event.target.checked)}
                />
                {t('debug.eval.onlyIssues')} · {filtered.length} / {reports.length}
              </label>
              <p className={styles.note}>{t('debug.eval.compareScope')}</p>
              {isEmpty(filtered) ? (
                <p className={styles.empty}>{t('debug.eval.noMatchingRuns')}</p>
              ) : (
                <EvaluationComparison
                  reports={filtered}
                  runNumbers={runNumbers}
                  onSelect={(id) => {
                    setSelected(id)
                    setComparing(false)
                  }}
                />
              )}
            </>
          ) : (
            <EvaluationRun
              key={report.runId}
              report={report}
              turnNumbers={turnNumbers}
              onInspect={onInspect}
            />
          )}
        </>
      ) : (
        <p className={styles.empty}>
          {trace.loading ? t('common.loading') : t('debug.turns.empty')}
        </p>
      )}
    </section>
  )
}
