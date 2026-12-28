// 从真实回合计算可追溯指标；任务完成、执行成败和证据缺失按各自事实记录。
import type { ChatDebugExecution, ChatDebugTracePage, ChatDebugTurn } from '@velaros/ipc'

import { isEmpty, isNotNull, isNull, isString } from '@velaros-ai/velaros/core'

import { evaluateRequests } from './debugTurns'

interface DebugEvaluationFinding {
  kind: 'truncated' | 'response' | 'tool' | 'execution' | 'completion' | 'gap' | 'repeat'
  sequence: number
  reference: string
  message: string
}

export interface DebugEvaluationReport {
  schemaVersion: 2
  sessionId: string
  runId: string
  models: string[]
  metrics: {
    toolCalls: number
    toolFailures: number
    exec: number
    nodeExecutions: number
    pythonExecutions: number
    observations: number
    cacheRequestRate: Nullable<number>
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

/** 评测可导出。只提取已知错误分类和 HTTP 状态，原始输出留在本地回合详情。 */
function toolFailure(call: ChatDebugExecution['calls'][number]): string {
  const operation = `${call.module}.${call.operation}`
  if (!call.output || call.truncated) return operation
  const code =
    /^\s*\{\s*"code"\s*:\s*"(NOT_FOUND|NETWORK|PERMISSION|TIMEOUT|LIMIT|UNAVAILABLE|VALIDATION|PROTOCOL|CANCELLED)"/u.exec(
      call.output
    )?.[1]
  if (!code) return operation
  const status = /\bHTTP [45]\d{2}\b/u.exec(call.output)?.[0]
  return [operation, code, status].filter(Boolean).join(' · ')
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
  const sequences = new Map<string, number>()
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
          (turn.finish === 'length'
            ? 'Model output truncated at the token limit.'
            : 'Response was not accepted. No reason was recorded.'),
      })
    for (const execution of turn.executions) {
      if (execution.collection === 'paused' || execution.collection === 'reused') continue
      const firstSeen = !executions.has(execution.executionId)
      executions.set(execution.executionId, execution)
      sequences.set(execution.executionId, turn.sequence)
      if (execution.status === 'failed')
        findings.push({
          kind: 'execution',
          sequence: turn.sequence,
          reference: execution.executionId,
          message: execution.failure?.message ?? execution.status,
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
          message: completion.reason ?? 'completion blocked',
        })
    for (const gap of turn.gaps)
      findings.push({ kind: 'gap', sequence: turn.sequence, reference: turn.turnId, message: gap })
  }
  const jobs = [...executions.values()]
  const evaluation = evaluateRequests(turns)
  for (const job of jobs) {
    evaluation.script(job.kind === 'observe' ? 'observe' : (job.language ?? 'node'))
    for (const [index, call] of job.calls.entries()) {
      evaluation.tool(call.status)
      if (call.status === 'failed')
        findings.push({
          kind: 'tool',
          sequence: sequences.get(job.executionId)!,
          reference: `${job.executionId}#${index + 1}`,
          message: toolFailure(call),
        })
    }
  }
  const succeeded = jobs.filter((job) => job.status === 'succeeded').length
  const failed = jobs.filter((job) => job.status === 'failed').length
  const timings = turns.map((turn) => turn.timing.modelMs).filter(isNotNull)
  const usages = turns.map((turn) => turn.usage).filter(isNotNull)
  const completions = turns.flatMap((turn) => turn.completions)
  return {
    schemaVersion: 2,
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
      toolCalls: evaluation.toolCalls,
      toolFailures: evaluation.toolFailures,
      exec: evaluation.exec,
      nodeExecutions: evaluation.nodeExecutions,
      pythonExecutions: evaluation.pythonExecutions,
      observations: evaluation.observations,
      cacheRequestRate: evaluation.cacheRequestRate,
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
  'toolCalls',
  'toolFailures',
  'exec',
  'nodeExecutions',
  'pythonExecutions',
  'observations',
  'cacheRequestRate',
  'cacheTokenRate',
  'cacheUnknown',
  'cacheWriteTokens',
  'contextTimeMs',
  'scriptTimeMs',
  'repairTokens',
] as const

/** 以模型名称和问题证据筛选已生成的运行报告；返回新数组且不修改报告。 */
export function filterDebugEvaluationReports(
  reports: readonly DebugEvaluationReport[],
  filter: { model: string; onlyIssues: boolean }
): DebugEvaluationReport[] {
  const model = filter.model.trim().toLocaleLowerCase()
  return reports.filter(
    (report) =>
      (!model || report.models.some((name) => name.toLocaleLowerCase().includes(model))) &&
      (!filter.onlyIssues || !isEmpty(report.findings))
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
    report.metrics.toolCalls,
    report.metrics.toolFailures,
    report.metrics.exec,
    report.metrics.nodeExecutions,
    report.metrics.pythonExecutions,
    report.metrics.observations,
    report.metrics.cacheRequestRate,
    report.metrics.cacheTokenRate,
    report.metrics.cacheUnknown,
    report.metrics.cacheWriteTokens,
    report.metrics.contextTimeMs,
    report.metrics.scriptTimeMs,
    report.metrics.repairTokens,
  ])
  return `\uFEFF${[CsvColumns, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}
