// 从真实回合计算可追溯指标；任务完成、执行成败和证据缺失按各自事实记录。
import type { ChatDebugExecution, ChatDebugTracePage, ChatDebugTurn } from '@velaros/ipc'

import { isEmpty, isNotNull, isNull, isString } from '@velaros-ai/velaros/core'

import { evaluateRequests } from './debugTurns'

interface DebugEvaluationFinding {
  kind: 'truncated' | 'response' | 'execution' | 'completion' | 'gap' | 'repeat'
  sequence: number
  reference: string
  message: string
}

export interface DebugEvaluationReport {
  schemaVersion: 3
  sessionId: string
  runId: string
  models: string[]
  moduleCalls: Array<{ module: string; methods: Array<{ operation: string; count: number }> }>
  metrics: {
    cacheTokenRate: Nullable<number>
    cacheUnknown: number
    cacheWriteTokens: number
    contextTimeMs: number
    scriptTimeMs: number
    repairTokens: number
    requests: number
    rejected: number
    repairs: number
    pendingResponses: number
    usageReported: number
    inputTokens: number
    outputTokens: number
    cacheReadTokens: number
    modelTimeMs: number
    modelP50Ms: Nullable<number>
    modelP95Ms: Nullable<number>
    firstTextP95Ms: Nullable<number>
    executions: number
    failedExecutions: number
    cancelledExecutions: number
    pendingExecutions: number
    executionSuccessRate: Nullable<number>
    workers: number
    failedWorkers: number
    blockedCompletions: number
    completedRuns: number
    evidenceGaps: number
    repeatedPrograms: number
  }
  coverage: {
    omittedTurns: number
    usageComplete: boolean
    scope: 'selected-session'
    cost: 'unknown'
  }
  findings: DebugEvaluationFinding[]
}

function percentile(values: number[], quantile: number): Nullable<number> {
  if (isEmpty(values)) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(sorted.length * quantile) - 1)]!
}

export function buildDebugEvaluation(
  page: ChatDebugTracePage,
  runId: string
): DebugEvaluationReport {
  // 同一请求重读不重复计量；同一执行跨回合回报时取最后状态。
  const turns = [
    ...new Map(
      page.turns.filter((turn) => turn.runId === runId).map((turn) => [turn.sequence, turn])
    ).values(),
  ].sort((a, b) => a.sequence - b.sequence)
  const executions = new Map<string, ChatDebugExecution>()
  const workers = new Map<string, ChatDebugTurn['agents'][number]>()
  const findings: DebugEvaluationFinding[] = []
  const programs = new Map<string, string>()
  let repeatedPrograms = 0
  for (const turn of turns) {
    if (turn.response === 'rejected')
      findings.push({
        kind: turn.finish === 'length' ? 'truncated' : 'response',
        sequence: turn.sequence,
        reference: turn.turnId,
        message:
          turn.error ??
          (turn.finish === 'length' ? 'Model output truncated at the token limit.' : ''),
      })
    for (const execution of turn.executions) {
      if (execution.collection === 'paused' || execution.collection === 'reused') continue
      const firstSeen = !executions.has(execution.executionId)
      executions.set(execution.executionId, execution)
      if (execution.status === 'failed')
        findings.push({
          kind: 'execution',
          sequence: turn.sequence,
          reference: execution.executionId,
          message: execution.failure?.message ?? '',
        })
      // 仅比较完整相同源码；重复是待审线索，不能据此判定决策错误。
      if (firstSeen && !execution.sourceTruncated && execution.source.trim()) {
        const previous = programs.get(execution.source)
        if (previous) {
          repeatedPrograms++
          findings.push({
            kind: 'repeat',
            sequence: turn.sequence,
            reference: execution.executionId,
            message: previous,
          })
        }
        programs.set(execution.source, execution.executionId)
      }
    }
    for (const agent of turn.agents) workers.set(`${agent.sessionId}:${agent.id}`, agent)
    for (const completion of turn.completions)
      if (!completion.completed)
        findings.push({
          kind: 'completion',
          sequence: turn.sequence,
          reference: turn.turnId,
          message: completion.reason ?? '',
        })
    for (const gap of turn.gaps)
      findings.push({ kind: 'gap', sequence: turn.sequence, reference: turn.turnId, message: gap })
  }
  const jobs = [...executions.values()]
  const evaluation = evaluateRequests(turns)
  const modules = new Map<string, Map<string, number>>()
  for (const job of jobs) {
    for (const call of job.calls) {
      const methods = modules.get(call.module) ?? new Map<string, number>()
      methods.set(call.operation, (methods.get(call.operation) ?? 0) + 1)
      modules.set(call.module, methods)
    }
  }
  const succeeded = jobs.filter((job) => job.status === 'succeeded').length
  const failed = jobs.filter((job) => job.status === 'failed').length
  const timings = turns.map((turn) => turn.timing.modelMs).filter(isNotNull)
  const usages = turns.map((turn) => turn.usage).filter(isNotNull)
  const completions = turns.flatMap((turn) => turn.completions)
  return {
    schemaVersion: 3,
    moduleCalls: Array.from(modules, ([module, counts]) => ({
      module,
      methods: Array.from(counts, ([operation, count]) => ({ operation, count })).sort(
        (a, b) => b.count - a.count || a.operation.localeCompare(b.operation)
      ),
    })).sort((a, b) => a.module.localeCompare(b.module)),
    sessionId: page.sessionId,
    runId,
    models: [...new Set(turns.map((turn) => turn.model).filter(isNotNull))],
    metrics: {
      requests: turns.filter((turn) => turn.dispatched !== false).length,
      rejected: turns.filter((turn) => turn.response === 'rejected').length,
      repairs: turns.filter((turn) => turn.repair > 0).length,
      pendingResponses: turns.filter((turn) => !turn.response).length,
      usageReported: usages.length,
      inputTokens: evaluation.inputTokens,
      outputTokens: evaluation.outputTokens,
      cacheReadTokens: evaluation.cacheReadTokens,
      contextTimeMs: turns.reduce((sum, turn) => sum + (turn.timing.contextMs ?? 0), 0),
      scriptTimeMs: jobs.reduce((sum, job) => sum + (job.durationMs ?? 0), 0),
      repairTokens: turns.reduce(
        (sum, turn) =>
          sum +
          (turn.repair > 0 && turn.usage ? turn.usage.inputTokens + turn.usage.outputTokens : 0),
        0
      ),
      cacheTokenRate: evaluation.cacheTokenRate,
      cacheUnknown: evaluation.cacheUnknown,
      cacheWriteTokens: evaluation.cacheWriteTokens,
      modelTimeMs: timings.reduce((sum, value) => sum + value, 0),
      modelP50Ms: percentile(timings, 0.5),
      modelP95Ms: percentile(timings, 0.95),
      firstTextP95Ms: percentile(
        turns.map((turn) => turn.timing.firstTextMs).filter(isNotNull),
        0.95
      ),
      executions: jobs.length,
      failedExecutions: failed,
      cancelledExecutions: jobs.filter((job) => job.status === 'cancelled').length,
      pendingExecutions: jobs.filter((job) => job.status === 'queued' || job.status === 'running')
        .length,
      executionSuccessRate: succeeded + failed ? succeeded / (succeeded + failed) : null,
      workers: workers.size,
      failedWorkers: [...workers.values()].filter((worker) => worker.status === 'failed').length,
      blockedCompletions: completions.filter((completion) => !completion.completed).length,
      completedRuns: completions.filter((completion) => completion.completed).length,
      evidenceGaps: turns.reduce((sum, turn) => sum + turn.gaps.length, 0),
      repeatedPrograms,
    },
    coverage: {
      omittedTurns: page.omitted,
      usageComplete: !isEmpty(turns) && usages.length === turns.length && page.omitted === 0,
      scope: 'selected-session',
      cost: 'unknown',
    },
    findings: [
      ...new Map(
        findings.map((finding) => [
          `${finding.kind}:${finding.reference}:${finding.message}`,
          finding,
        ])
      ).values(),
    ],
  }
}

const CsvColumns = [
  'sessionId',
  'runId',
  'models',
  'requests',
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'usageReported',
  'usageComplete',
  'modelP50Ms',
  'modelP95Ms',
  'firstTextP95Ms',
  'executionSuccessRate',
  'failedExecutions',
  'pendingExecutions',
  'evidenceGaps',
  'omittedTurns',
  'cost',
  'moduleCalls',
  'cacheTokenRate',
  'cacheUnknown',
  'cacheWriteTokens',
  'contextTimeMs',
  'scriptTimeMs',
  'repairTokens',
] as const

/** 评测界面只展示模型回复与交付问题，原始诊断保留在导出报告内。 */
export function visibleEvaluationIssues(report: DebugEvaluationReport) {
  return report.findings.filter(
    (entry) =>
      entry.kind === 'truncated' || entry.kind === 'response' || entry.kind === 'completion'
  )
}

/** 以模型名称和问题证据筛选已生成的运行报告；返回新数组且不修改报告。 */
export function filterDebugEvaluationReports(
  reports: readonly DebugEvaluationReport[],
  filter: { model: string; onlyIssues: boolean }
): DebugEvaluationReport[] {
  const model = filter.model.trim().toLocaleLowerCase()
  return reports.filter(
    (report) =>
      (!model || report.models.some((name) => name.toLocaleLowerCase().includes(model))) &&
      (!filter.onlyIssues || !isEmpty(visibleEvaluationIssues(report)))
  )
}

function protectCsvFormula(value: string): string {
  return /^[\t ]*[=+\-@]/.test(value) ? `'${value}` : value
}

function csvCell(value: Nullable<string | number | boolean>): string {
  if (isNull(value)) return ''
  const text = isString(value) ? protectCsvFormula(value) : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** 构建供表格软件安全打开的指标 CSV；不包含提示词、源码或完整工具回执。 */
export function buildDebugEvaluationCsv(reports: readonly DebugEvaluationReport[]): string {
  const rows: Array<Array<Nullable<string | number | boolean>>> = reports.map((report) => [
    report.sessionId,
    report.runId,
    report.models.join(' | '),
    report.metrics.requests,
    report.metrics.inputTokens,
    report.metrics.outputTokens,
    report.metrics.cacheReadTokens,
    report.metrics.usageReported,
    report.coverage.usageComplete,
    report.metrics.modelP50Ms,
    report.metrics.modelP95Ms,
    report.metrics.firstTextP95Ms,
    report.metrics.executionSuccessRate,
    report.metrics.failedExecutions,
    report.metrics.pendingExecutions,
    report.metrics.evidenceGaps,
    report.coverage.omittedTurns,
    report.coverage.cost,
    JSON.stringify(report.moduleCalls),
    report.metrics.cacheTokenRate,
    report.metrics.cacheUnknown,
    report.metrics.cacheWriteTokens,
    report.metrics.contextTimeMs,
    report.metrics.scriptTimeMs,
    report.metrics.repairTokens,
  ])
  return `\uFEFF${[CsvColumns, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}
