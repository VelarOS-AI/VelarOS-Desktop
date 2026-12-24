import { expect, test } from 'bun:test'

import { VelarFeaturesModule } from '@velaros-ai/capabilities/features'
import { VelarCodeModule } from '@velaros-ai/capabilities/project/contracts'
import type { ActExecutionSummary, ActTurnTrace } from '@velaros-ai/velaros/contracts'

import { ConversationAnalytics } from '@main/application/runtime/ConversationAnalytics'
import { AgentConsoleCapability } from '@velaros-ai/host-runtime/ConsoleCapability'

function trace(
  executions: ActExecutionSummary[],
  invocations: ActTurnTrace['invocations'] = [],
  turnId = 'turn-1',
  observation: ActTurnTrace['observation'] = { registration: null, run: null }
): ActTurnTrace {
  return {
    sessionId: 's',
    turnId,
    runId: 'run-1',
    turn: 0,
    repair: 0,
    timing: { observationMs: null, contextMs: null, modelMs: null, firstTextMs: null },
    modelAccounting: {
      status: 'unknown',
      outcome: null,
      finishReason: null,
      error: null,
      usage: {
        coverage: 'unknown',
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
      },
    },
    request: {
      ref: { sessionId: 's', id: 'r0' },
      sequence: 0,
      title: 'model-request',
      chars: 2,
      body: '{}',
      truncated: false,
      sources: [],
    },
    requestSummary: null,
    response: null,
    decision: null,
    records: [],
    executions,
    observation,
    agents: [],
    invocations,
    nextTurnId: null,
    snapshotVersion: 1,
    gaps: [],
  }
}

test('current capability specifiers are counted once without retired product aliases', () => {
  const collector = new ConversationAnalytics()
  const calls: ActTurnTrace['invocations'] = [
    AgentConsoleCapability.specifier,
    VelarFeaturesModule.specifier,
    VelarCodeModule.specifier,
    'velaros:shell',
    'velaros:skills',
    'feature:diagram',
    'skill:spreadsheet',
  ].map((moduleId, index): ActTurnTrace['invocations'][number] => ({
    id: `call-${index}`,
    executionId: 'execution',
    chars: 0,
    body: '',
    truncated: false,
    summary: {
      moduleId,
      operation: 'read',
      status: 'succeeded',
      effect: 'none',
      input: '',
      output: '',
      inputTruncated: false,
      outputTruncated: false,
    },
  }))
  collector.record(trace([], calls))
  collector.record(trace([], calls))
  const result = collector.finish('completed', 0)
  expect(result.counters.get('features.terminal')).toBe(1)
  expect(result.counters.get('features.skills')).toBe(3)
  expect(result.counters.get('features.project')).toBe(1)
})

test('ScriptAct polling deduplicates executions and late capability receipts without retaining private data', () => {
  const collector = new ConversationAnalytics()
  const execution: ActExecutionSummary = {
    executionId: 'execution-1',
    position: 0,
    status: 'running',
    failure: null,
    durationMs: null,
    source: 'SECRET-SOURCE',
    sourceTruncated: false,
  }
  const call: ActTurnTrace['invocations'][number] = {
    id: 'call-1',
    executionId: 'execution-1',
    chars: 1,
    body: 'SECRET-BODY',
    truncated: false,
    summary: {
      moduleId: 'velaros:browser',
      operation: 'SECRET-OPERATION',
      status: 'pending',
      effect: 'unknown',
      input: 'SECRET-INPUT',
      output: 'SECRET-OUTPUT',
      inputTruncated: false,
      outputTruncated: false,
    },
  }
  collector.record(trace([{ ...execution, status: 'queued' }], [call]))
  collector.record(trace([execution], [call]))
  let settled = trace(
    [{ ...execution, status: 'succeeded', durationMs: 123 }],
    [{ ...call, summary: { ...call.summary, status: 'failed' } }]
  )
  settled = {
    ...settled,
    modelAccounting: {
      ...settled.modelAccounting,
      error: { code: 'PRIVATE', message: 'SECRET-ERROR' },
      usage: {
        ...settled.modelAccounting.usage,
        coverage: 'known',
        inputTokens: 120,
        outputTokens: 30,
      },
    },
  }
  collector.record(settled)
  collector.record(settled)
  const result = collector.finish('waiting', 456)
  expect(result.inputTokens).toBe(120)
  expect(result.outputTokens).toBe(30)
  expect(result.models.get('configured')).toMatchObject({
    calls: 1,
    failures: 1,
    inputTokens: 120,
    outputTokens: 30,
  })
  expect(result.toolCallCount).toBe(1)
  expect(result.toolFailureCount).toBe(1)
  expect(result.toolSuccessCount).toBe(0)
  expect(result.counters.get('script.node')).toBe(1)
  expect(result.counters.get('script.succeeded')).toBe(1)
  expect(result.counters.get('features.browser')).toBe(1)
  expect(result.counters.get('runs.waiting')).toBe(1)
  expect(result.measurements.get('script.ms')).toEqual({ count: 1, total: 123, maximum: 123 })
  expect(
    JSON.stringify(result, (_key, value) => (value instanceof Map ? [...value] : value))
  ).not.toContain('SECRET')
})

test('unsettled execution remains unknown and reused observations are not new execution', () => {
  const collector = new ConversationAnalytics()
  collector.record(
    trace(
      [
        {
          executionId: 'pending',
          position: 0,
          status: 'queued',
          durationMs: null,
          failure: null,
          source: '',
          sourceTruncated: false,
        },
      ],
      [],
      'turn',
      {
        registration: null,
        run: {
          executionId: 'old',
          status: 'succeeded',
          durationMs: 10,
          failure: null,
          source: '',
          sourceTruncated: false,
          collection: {
            status: 'reused',
            reason: '',
            sourceRef: '',
            resultRef: '',
            executionId: 'old',
            observedAt: '',
            ageMs: 1,
            probeMs: 1,
          },
        },
      }
    )
  )
  const result = collector.finish('cancelled', 50)
  expect(result.counters.get('script.unknown')).toBe(1)
  expect(result.counters.has('script.observe')).toBe(false)
  expect(result.counters.has('script.succeeded')).toBe(false)
})

test('Python executions are counted once independently of Node', () => {
  const collector = new ConversationAnalytics()
  const program = {
    executionId: 'py',
    language: 'python',
    position: 0,
    status: 'succeeded',
    failure: null,
    durationMs: 2,
    source: 'print(1)',
    sourceTruncated: false,
  } as const
  collector.record(trace([program]))
  collector.record(trace([program]))
  const metrics = collector.finish('completed', 2)
  expect(metrics.counters.get('script.python')).toBe(1)
  expect(metrics.counters.has('script.node')).toBe(false)
})
