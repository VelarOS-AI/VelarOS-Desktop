import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatDebugTracePage, ChatDebugTurn } from '@velaros/ipc'

import {
  buildStructuredDebugDownloadPackage,
  redactDebugExport,
} from '@/components/debug/panel/debugDownloadPackage'

import {
  buildDebugEvaluation,
  buildDebugEvaluationCsv,
  filterDebugEvaluationReports,
} from '../../../../../src/renderer/src/utils/debug/debugEvaluation'

function turn(sequence: number, overrides: Partial<ChatDebugTurn> = {}): ChatDebugTurn {
  return {
    turnId: `turn-${sequence}`,
    runId: 'run',
    turn: sequence,
    repair: 0,
    sequence,
    model: 'provider/model',
    admission: { inputTokens: null, precision: null, outputTokens: null },
    usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 0 },
    timing: {
      modelMs: sequence * 100,
      firstTextMs: sequence * 50,
      observationMs: null,
      contextMs: null,
    },
    response: 'accepted',
    finish: 'stop',
    error: null,
    message: '',
    done: false,
    executions: [],
    observe: null,
    agents: [],
    completions: [],
    states: [],
    gaps: [],
    detail: {
      request: null,
      instructionManifest: '',
      response: '',
      responseTruncated: true,
      decision: '',
      decisionTruncated: true,
    },
    ...overrides,
  }
}
function page(turns: ChatDebugTurn[]): ChatDebugTracePage {
  return { contextId: 'context', contexts: [], sessionId: 'root', branches: [], omitted: 0, turns }
}
function execution(
  executionId: string,
  status: ChatDebugTurn['executions'][number]['status']
): ChatDebugTurn['executions'][number] {
  return {
    executionId,
    kind: 'execute',
    status,
    failure: null,
    durationMs: null,
    source: 'same program',
    sourceTruncated: false,
    calls: [],
  }
}

void test('debug package and evaluation exports redact the same trace without changing live facts', () => {
  const trace = page([turn(1, { response: 'rejected', error: 'prefix sk-abcdefgh12345678' })])
  const report = buildDebugEvaluation(trace, 'run')
  const exported = redactDebugExport({ ...report, exportedAt: 'fixture' })
  const packaged = buildStructuredDebugDownloadPackage({
    locale: 'en-US',
    sessionId: trace.sessionId,
    activeModule: 'turns',
    turns: trace,
    ipcEvents: [],
    consoleEntries: [],
  })
  assert.equal(exported.findings[0]?.message, 'prefix [REDACTED_SECRET]')
  assert.equal(packaged.turns?.turns[0]?.error, 'prefix [REDACTED_SECRET]')
  assert.equal(report.findings[0]?.message, 'prefix sk-abcdefgh12345678')
  assert.equal(trace.turns[0]?.error, report.findings[0]?.message)
  assert.deepEqual(redactDebugExport({ password: 'short', message: 'Bearer abcdefgh12345678' }), {
    password: '[REDACTED_SECRET]',
    message: '[REDACTED_SECRET]',
  })
})

void test('replayed requests and late execution receipts do not inflate totals or leave pending work', () => {
  const first = turn(1, { executions: [execution('job', 'running')] })
  const report = buildDebugEvaluation(
    page([
      first,
      first,
      turn(2, { executions: [execution('job', 'succeeded')] }),
      turn(3, { runId: 'another-run' }),
    ]),
    'run'
  )
  assert.equal(report.metrics.requests, 2)
  assert.equal(report.metrics.inputTokens, 200)
  assert.equal(report.metrics.executions, 1)
  assert.equal(report.metrics.pendingExecutions, 0)
  assert.equal(report.metrics.repeatedPrograms, 0)
  assert.equal(report.metrics.executionSuccessRate, 1)
})

void test('missing usage and cancelled execution remain unknown after task completion', () => {
  const report = buildDebugEvaluation(
    page([
      turn(1, {
        usage: null,
        done: true,
        executions: [execution('job', 'cancelled')],
        completions: [{ completed: true, reason: null, recovery: null }],
      }),
    ]),
    'run'
  )
  assert.equal(report.coverage.usageComplete, false)
  assert.equal(report.coverage.cost, 'unknown')
  assert.equal(report.metrics.usageReported, 0)
  assert.equal(report.metrics.executionSuccessRate, null)
  assert.equal(report.metrics.completedRuns, 1)
  assert.equal(report.metrics.cancelledExecutions, 1)
})

void test('percentiles and review signals retain their request and execution identities', () => {
  const report = buildDebugEvaluation(
    page([
      turn(1, {
        response: 'rejected',
        error: 'contract mismatch',
        repair: 1,
        executions: [execution('first', 'failed')],
      }),
      turn(2, { executions: [execution('retry', 'succeeded')], gaps: ['missing receipt'] }),
      turn(10),
    ]),
    'run'
  )
  assert.equal(report.metrics.modelP50Ms, 200)
  assert.equal(report.metrics.modelP95Ms, 1000)
  assert.equal(report.metrics.firstTextP95Ms, 500)
  assert.equal(report.metrics.executionSuccessRate, 0.5)
  assert.equal(report.metrics.repeatedPrograms, 1)
  assert(
    report.findings.some(
      (entry) => entry.kind === 'repeat' && entry.reference === 'retry' && entry.message === 'first'
    )
  )
  assert(report.findings.some((entry) => entry.kind === 'response' && entry.sequence === 1))
})

void test('combined model and issue filters intersect, preserve order, and leave input unchanged', () => {
  const first = buildDebugEvaluation(
    page([turn(1, { model: 'OpenAI/GPT-5', gaps: ['gap'] })]),
    'run'
  )
  const second = buildDebugEvaluation(
    page([turn(2, { runId: 'two', model: 'openai/gpt-4' })]),
    'two'
  )
  const third = buildDebugEvaluation(
    page([turn(3, { runId: 'three', model: 'Anthropic/Claude', gaps: ['gap'] })]),
    'three'
  )
  const reports = [first, second, third]
  const before = structuredClone(reports)
  assert.deepEqual(
    filterDebugEvaluationReports(reports, { model: 'GPT', onlyIssues: true }).map(
      (report) => report.runId
    ),
    ['run']
  )
  assert.deepEqual(filterDebugEvaluationReports(reports, { model: '', onlyIssues: false }), reports)
  assert.deepEqual(
    filterDebugEvaluationReports(reports, { model: 'missing', onlyIssues: false }),
    []
  )
  assert.deepEqual(reports, before)
})

void test('CSV is BOM-prefixed CRLF data with stable columns, Unicode, quoting and formula protection', () => {
  const report = buildDebugEvaluation(
    {
      ...page([turn(1, { runId: '+run', model: '\t+模型,\n"一"' })]),
      sessionId: ' =SUM(A1:A2)',
    },
    '+run'
  )
  const csv = buildDebugEvaluationCsv([report])
  const lines = csv.split('\r\n')
  assert.equal(csv.charCodeAt(0), 0xfeff)
  assert.equal(
    lines[0],
    '\uFEFFsessionId,runId,models,requests,inputTokens,outputTokens,cacheReadTokens,usageReported,usageComplete,modelP50Ms,modelP95Ms,firstTextP95Ms,executionSuccessRate,failedExecutions,pendingExecutions,evidenceGaps,omittedTurns,cost,toolCalls,toolFailures,exec,nodeExecutions,pythonExecutions,observations,cacheRequestRate,cacheTokenRate,cacheUnknown,cacheWriteTokens,contextTimeMs,scriptTimeMs,repairTokens'
  )
  assert.match(csv, /' =SUM\(A1:A2\)/)
  assert.match(csv, /'\+run/)
  assert.match(csv, /"'\t\+模型,\n""一"""/)
  assert.equal(csv.endsWith('\r\n'), true)
  assert.equal(csv.replaceAll('\r\n', '').includes('\r'), false)
})

void test('CSV keeps numbers numeric and missing latency and success rate empty', () => {
  const report = buildDebugEvaluation(
    page([
      turn(1, {
        usage: null,
        timing: { modelMs: null, firstTextMs: null, observationMs: null, contextMs: null },
      }),
    ]),
    'run'
  )
  const csv = buildDebugEvaluationCsv([report])
  const row = csv.trimEnd().split('\r\n')[1]!.split(',')
  assert.equal(row[9], '')
  assert.equal(row[10], '')
  assert.equal(row[11], '')
  assert.equal(row[12], '')
  assert.equal(row[17], 'unknown')
  assert.equal(buildDebugEvaluationCsv([]).split('\r\n').length, 2)
})

void test('CSV preserves mixed newlines inside quoted fields exactly', () => {
  const report = buildDebugEvaluation(page([turn(1, { model: 'a\nb\r\nc\rd' })]), 'run')
  assert.ok(buildDebugEvaluationCsv([report]).includes(',"a\nb\r\nc\rd",'))
})

void test('local evaluation separates cache coverage, tools, runtime and reused observations', () => {
  const python = {
    ...execution('py', 'succeeded'),
    language: 'python' as const,
    calls: [
      {
        module: 'private',
        operation: 'private',
        status: 'failed' as const,
        effect: 'none' as const,
        input: 'PRIVATE',
        output: 'PRIVATE',
        truncated: false,
      },
    ],
  }
  const reused = {
    ...python,
    executionId: 'old',
    kind: 'observe' as const,
    collection: 'reused' as const,
  }
  const report = buildDebugEvaluation(
    page([turn(1, { executions: [python, reused] }), turn(2, { usage: null })]),
    'run'
  )
  assert.deepEqual(
    report.findings.filter((item) => item.kind === 'tool'),
    [{ kind: 'tool', sequence: 1, reference: 'py#1', message: 'private.private' }]
  )
  assert.equal(report.metrics.toolFailures, 1)
  assert.equal(report.metrics.toolCalls, 1)
  assert.equal(report.metrics.pythonExecutions, 1)
  assert.equal(report.metrics.observations, 0)
  assert.equal(report.metrics.cacheTokenRate, 0.5)
  assert.equal(report.metrics.cacheRequestRate, 1)
  assert.equal(report.metrics.cacheUnknown, 1)
  assert.ok(!JSON.stringify(report.metrics).includes('PRIVATE'))
})

void test('distinguishes truncated output from an unspecified rejection in old traces', () => {
  const report = buildDebugEvaluation(
    page([turn(1, { response: 'rejected', finish: 'length' })]),
    'run'
  )
  assert.equal(report.findings[0]?.kind, 'truncated')
  assert.match(report.findings[0]?.message ?? '', /token limit/u)
})

void test('exported findings keep error categories and HTTP status without private tool output', () => {
  const job = execution('read', 'succeeded')
  job.calls = [
    {
      module: 'example',
      operation: 'read',
      status: 'failed',
      effect: 'none',
      input: 'PRIVATE',
      output: JSON.stringify({ code: 'NOT_FOUND', message: 'Missing PRIVATE (HTTP 404).' }),
      truncated: false,
    },
  ]
  const report = buildDebugEvaluation(page([turn(1, { executions: [job] })]), 'run')
  assert.equal(report.findings[0]?.message, 'example.read · NOT_FOUND · HTTP 404')
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/u)
})

void test('Shell counts as execution without increasing Node.js or Python totals', () => {
  const shell = { ...execution('sh', 'succeeded'), language: 'shell' as const }
  const report = buildDebugEvaluation(page([turn(1, { executions: [shell] })]), 'run')
  assert.equal(report.metrics.exec, 1)
  assert.equal(report.metrics.nodeExecutions, 0)
  assert.equal(report.metrics.pythonExecutions, 0)
})
