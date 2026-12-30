// 评测台展示当前支线的运行比较、单次指标和可定位的问题证据。
import { useEffect, useMemo, useState } from 'react'
import type { ReactElement } from 'react'

import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'
import { Progress } from '@velaros-ai/ui/primitives/display/Progress'
import { Checkbox } from '@velaros-ai/ui/primitives/forms/Checkbox'
import { CpuIcon } from '@phosphor-icons/react/dist/csr/Cpu'
import { PackageIcon } from '@phosphor-icons/react/dist/csr/Package'
import { SlidersHorizontalIcon } from '@phosphor-icons/react/dist/csr/SlidersHorizontal'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight'
import { ExportIcon } from '@phosphor-icons/react/dist/csr/Export'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { isEmpty, isNumber, stringifyPretty } from '@velaros-ai/velaros/core'

import { rendererIpc } from '@/ipc'
import { useI18n } from '@/i18n/core/I18nContext'
import type { MessageKey } from '@/i18n/messages/index'
import {
  buildDebugEvaluation,
  buildDebugEvaluationCsv,
  type DebugEvaluationReport,
  filterDebugEvaluationReports,
} from '@/utils/debug/debugEvaluation'
import { formatDebugModel } from '@/utils/debug/debugTurns'
import { downloadTextFile } from '@/utils/dom/download.utils'

import type { ChatDebugTurnTrace } from './ChatDebugTurns'
import { redactDebugExport } from './debugDownloadPackage'

import styles from '@/styles/components/debug/panel/DebugEvaluationPanel.module.css'

const MetricLabels: Record<keyof DebugEvaluationReport['metrics'], MessageKey> = {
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
      'executionSuccessRate',
      'executions',
      'failedExecutions',
      'cancelledExecutions',
      'pendingExecutions',
      'workers',
      'failedWorkers',
    ],
  },
  {
    title: 'debug.eval.elapsed',
    metrics: ['firstTextP95Ms', 'modelP50Ms', 'modelP95Ms', 'contextTimeMs', 'scriptTimeMs'],
  },
  {
    title: 'debug.eval.cost',
    metrics: [
      'usageReported',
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

function TaskActivity({ sessionId, contextId }: { sessionId: string; contextId: string }) {
  const { t } = useI18n()
  const [page, setPage] = useState<ChatDebugTurnTrace['page']>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void rendererIpc.chat
      .getDebugTrace({ sessionId, contextId, auxiliaryOnly: true })
      .then((result) => {
        if (!active) return
        if (result.ok) setPage(result.data)
        else setError(result.error.message)
      })
      .catch((failure: unknown) => {
        if (active) setError(String(failure))
      })
    return () => {
      active = false
    }
  }, [sessionId, contextId])
  if (error) return <p className={styles.warning}>{error}</p>
  if (!page) return <p className={styles.empty}>{t('common.loading')}</p>
  return <AuxiliaryActivity page={page} />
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

function RunMetrics({ report }: { report: DebugEvaluationReport }) {
  const { t, locale } = useI18n()
  const { metrics } = report
  const cells: readonly Metric[] = ['requests', 'modelTimeMs', 'inputTokens', 'outputTokens']
  return (
    <dl className={styles.metrics}>
      {cells.map((key) => (
        <div key={key} className={styles.metric}>
          <dt>{t(MetricLabels[key])}</dt>
          <dd>
            {formatMetric(
              key,
              !metrics.usageReported && key.endsWith('Tokens') ? null : metrics[key],
              locale
            )}
          </dd>
        </div>
      ))}
      <div className={styles.cacheLine}>
        <dt>{t('debug.eval.cacheTokenRate')}</dt>
        <dd>
          {isNumber(metrics.cacheTokenRate) && (
            <Progress size="sm" aria-hidden="true" value={metrics.cacheTokenRate * 100} />
          )}
          {formatMetric('cacheTokenRate', metrics.cacheTokenRate, locale)}
        </dd>
      </div>
    </dl>
  )
}

function ModuleMethods({ modules }: { modules: DebugEvaluationReport['moduleCalls'] }) {
  const { t, locale } = useI18n()
  const peak = modules.reduce((max, group) => Math.max(max, group.methods[0]?.count ?? 0), 1)
  if (!modules.length) return null
  return (
    <section className={styles.methods}>
      <h3>{t('debug.eval.moduleCalls')}</h3>
      {modules.map(({ module, methods }) => (
        <details key={module} open>
          <summary>
            <PackageIcon size={16} />
            <span>{module}</span>
            <CaretRightIcon size={13} />
          </summary>
          <dl>
            {methods.map(({ operation, count }) => (
              <div key={operation}>
                <dt>{operation}</dt>
                <dd>
                  <span aria-hidden="true">
                    <i style={{ width: (count / peak) * 100 + '%' }} />
                  </span>
                  {count.toLocaleString(locale)}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
    </section>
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
  const { findings } = report
  const { t } = useI18n()
  const download = (): void =>
    downloadTextFile(
      `velaros-evaluation-${report.runId}.json`,
      stringifyPretty(redactDebugExport({ ...report, exportedAt: new Date().toISOString() })),
      { mimeType: 'application/json;charset=utf-8' }
    )
  return (
    <>
      <section className={styles.overview}>
        <div className={styles.modelLine}>
          <CpuIcon size={17} />
          <strong title={models(report)}>{models(report)}</strong>
          <IconButton size="icon-sm" label={t('debug.eval.export')} onClick={download}>
            <ExportIcon size={16} />
          </IconButton>
        </div>
        <RunMetrics report={report} />
      </section>
      {!report.coverage.usageComplete && (
        <p className={styles.warning}>{t('debug.eval.incompleteUsage')}</p>
      )}
      <ModuleMethods modules={report.moduleCalls} />
      {!!findings.length && (
        <section className={styles.evidence}>
          <h3>
            <WarningCircleIcon size={16} weight="fill" />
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
              {!!finding.message && finding.kind !== 'repeat' && finding.kind !== 'truncated' && (
                <span>{finding.message}</span>
              )}
            </button>
          ))}
        </section>
      )}
    </>
  )
}

const CompareMetrics = [
  'requests',
  'modelTimeMs',
  'inputTokens',
  'outputTokens',
  'cacheTokenRate',
  'failedExecutions',
] as const

function MoreStats({
  report,
  sessionId,
  contextId,
}: {
  report: DebugEvaluationReport
  sessionId: string
  contextId: LooseOptional<string>
}) {
  const { t, locale } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <section className={styles.groups}>
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>
          <SlidersHorizontalIcon size={16} />
          {t('debug.eval.moreStats')}
          <CaretRightIcon size={13} />
        </summary>
        {Dimensions.map(({ title, metrics: keys }) => (
          <div key={title} className={styles.methodGroup}>
            <strong>{t(title)}</strong>
            <dl>
              {keys.map((key) => (
                <div key={key}>
                  <dt>{t(MetricLabels[key])}</dt>
                  <dd>{formatMetric(key, report.metrics[key], locale)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        {open && contextId && (
          <TaskActivity key={contextId} sessionId={sessionId} contextId={contextId} />
        )}
      </details>
    </section>
  )
}

function EvaluationComparison({
  reports,
  owners,
  onSelect,
}: {
  reports: readonly DebugEvaluationReport[]
  owners: ReadonlyMap<DebugEvaluationReport, { key: string; number: number }>
  onSelect: (value: string) => void
}): ReactElement {
  const { t, locale } = useI18n()
  return (
    <div className={styles.comparisons}>
      {reports.map((report) => (
        <article key={owners.get(report)!.key}>
          <button
            type="button"
            onClick={() => onSelect(owners.get(report)!.key)}
            title={report.runId}
          >
            {t('debug.eval.run', { number: owners.get(report)!.number })}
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
  comparing,
  onInspect,
}: {
  trace: ChatDebugTurnTrace
  comparing: boolean
  selected: string
  setSelected: (value: string) => void
  onInspect: (sequence: number) => void
}): ReactElement {
  const { t } = useI18n()
  const [model, setModel] = useState('')
  const [onlyIssues, setOnlyIssues] = useState(false)
  const { groups } = trace
  const run = groups.get(selected)
  const turnNumbers = useMemo(
    () => new Map(run?.page.turns.map((turn) => [turn.sequence, turn.turn])),
    [run]
  )
  const { owners, reports, report } = useMemo(() => {
    const rows = comparing ? [...groups.values()].reverse() : run ? [run] : []
    const owners = new Map(rows.map((item) => [buildDebugEvaluation(item.page, item.runId), item]))
    const reports = [...owners.keys()]
    return { owners, reports, report: reports.find((item) => owners.get(item)?.key === selected) }
  }, [groups, comparing, run, selected])
  const filtered = useMemo(
    () => filterDebugEvaluationReports(reports, { model, onlyIssues }),
    [reports, model, onlyIssues]
  )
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
      {report ? (
        <>
          {comparing ? (
            <>
              <div className={styles.filters}>
                <SearchField
                  size="sm"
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
              <div className={styles.issueFilter}>
                <Checkbox
                  id="debug-evaluation-issues"
                  size="sm"
                  checked={onlyIssues}
                  onCheckedChange={setOnlyIssues}
                />
                <label htmlFor="debug-evaluation-issues">{t('debug.eval.onlyIssues')}</label>
                <span>
                  {filtered.length} / {reports.length}
                </span>
              </div>
              {isEmpty(filtered) ? (
                <p className={styles.empty}>{t('debug.eval.noMatchingRuns')}</p>
              ) : (
                <EvaluationComparison reports={filtered} owners={owners} onSelect={setSelected} />
              )}
            </>
          ) : (
            <>
              <EvaluationRun
                key={selected}
                report={report}
                turnNumbers={turnNumbers}
                onInspect={onInspect}
              />
              <MoreStats
                key={`stats-${selected}`}
                report={report}
                sessionId={trace.rootSessionId}
                contextId={run?.latestInContext ? trace.page?.contextId : null}
              />
            </>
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
