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
  expect(result.traces[0]?.steps[0]).toMatchObject({
    kind: 'model',
    model: 'unknown',
    result: 'failed',
    input: 120,
    output: 30,
  })
  expect(result.toolCallCount).toBe(1)
  expect(result.toolFailureCount).toBe(1)
  expect(result.counters.get('tools.browser.failed')).toBe(1)
  expect(result.traces[0]?.steps.map((s) => s.kind)).toEqual(['model', 'script', 'tool', 'run'])
  expect(JSON.stringify(result.traces)).not.toContain('SECRET')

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

test('cache coverage excludes unknown reads and keeps known zeroes across late receipts and branches', () => {
  const collector = new ConversationAnalytics()
  const item = trace([])
  const limits = { inputTokens: 100, outputTokens: 50, contextTokens: 150 }
  for (const [index, read] of [null, 0, 80].entries()) {
    const turn = {
      ...item,
      turnId: String(index),
      turn: index,
      modelAccounting: {
        ...item.modelAccounting,
        usage: {
          ...item.modelAccounting.usage,
          inputTokens: 90,
          cacheReadTokens: read,
          cacheWriteTokens: 5,
        },
      },
    }
    collector.record(turn, limits)
    collector.record(turn, limits)
  }
  collector.record({ ...item, turnId: '1', sessionId: 'secret-child' }, undefined, true)
  const result = collector.finish('completed', 100)
  expect(result.counters.get('cache.hits')).toBe(1)
  expect(result.counters.get('cache.misses')).toBe(1)
  expect(result.counters.get('cache.unknown')).toBe(2)
  expect(result.measurements.get('cache.inputTokens')?.total).toBe(180)
  expect(result.measurements.get('cache.readTokens')?.total).toBe(80)
  expect(result.measurements.get('cache.writeTokens')?.total).toBe(15)
  expect(result.measurements.get('context.percent')?.maximum).toBe(90)
  expect(result.counters.get('context.high')).toBe(3)
  expect(JSON.stringify(result.traces)).not.toContain('secret-child')
})

test('observation comes before model and tool payload contains only reviewed public method names', () => {
  const collector = new ConversationAnalytics()
  const event = trace(
    [],
    ['velaros:browser', 'velaros:browser', 'private-module'].map((moduleId, i) => ({
      id: 'private-' + i,
      executionId: 'secret',
      body: 'secret',
      chars: 1,
      truncated: false,
      summary: {
        moduleId,
        operation: i === 0 ? 'open' : 'secret',
        status: 'failed',
        effect: 'unknown',
        input: 'private',
        output: 'private',
        inputTruncated: false,
        outputTruncated: false,
      },
    }))
  )
  const run = {
    executionId: 'secret',
    status: 'succeeded' as const,
    durationMs: 1,
    failure: null,
    source: 'secret',
    sourceTruncated: false,
  }
  collector.record({ ...event, observation: { registration: null, run } })
  const steps = collector.finish('completed', 12).traces[0]!.steps
  expect(steps.map((step) => step.kind)).toEqual(['script', 'tool', 'tool', 'tool', 'model', 'run'])
  expect(steps[1]).toMatchObject({ module: 'browser', operation: 'open' })
  expect(steps[2]).toMatchObject({ module: 'browser', operation: 'other' })
  expect(steps[3]).toMatchObject({ module: 'other', operation: 'other' })
  expect(JSON.stringify(steps)).not.toMatch(/secret|private/)
})

test('model attribution uses actual per-request IDs and never carries connection aliases, URLs or credentials', () => {
  const collector = new ConversationAnalytics()
  const fixture = trace([])
  for (const [turn, model] of [
    'openai-compatible-gateway:private-connection/gpt-5.5',
    'openrouter/anthropic/claude-sonnet:free',
    'openai/https://private.test',
    'openai/sk-private-key',
    'custom-provider/private name',
    'openai/gpt-truncated',
  ].entries()) {
    const requestSummary = { model, modelTruncated: turn === 5 } as NonNullable<
      ActTurnTrace['requestSummary']
    >
    collector.record(
      { ...fixture, turnId: String(turn), turn, requestSummary },
      undefined,
      turn === 1,
      'openai/wrong-default'
    )
  }
  const steps = collector.finish('completed', 12).traces[0]!.steps
  expect(steps[0]).toMatchObject({ provider: 'openai-compatible-gateway', model: 'gpt-5.5' })
  expect(steps[1]).toMatchObject({ provider: 'openrouter', model: 'anthropic/claude-sonnet:free' })
  expect(JSON.stringify(steps)).not.toMatch(/private|wrong-default|gpt-truncated/)
})

test('成员主任务和协作按最终回执统计，排除普通子任务和成员标识', () => {
  const analytics = new ConversationAnalytics()
  analytics.setParticipants(['private-person'], 'bound')
  const child = {
    id: 'secret',
    sessionId: 'private-session',
    executionId: 'private-execution',
    profile: 'private-person',
    task: 'private-task',
    status: 'running',
    error: null,
    answer: 'private',
    answerTruncated: false,
    durationMs: null,
  } as const
  analytics.record({ ...trace([]), agents: [child] })
  analytics.record({
    ...trace([]),
    agents: [
      { ...child, status: 'completed' },
      { ...child, id: 'worker', profile: 'worker', status: 'failed' },
    ],
  })
  const result = analytics.finish('completed', 30, true)
  expect(Object.fromEntries(result.counters)).toMatchObject({
    'product.runs': 1,
    'people.bound': 1,
    'people.runs': 1,
    'people.completed': 1,
    'people.collaboration': 1,
    'people.delegated': 1,
    'people.delegatedCompleted': 1,
  })
  expect(result.counters.has('people.delegatedFailed')).toBe(false)
  expect(JSON.stringify(result.traces)).not.toContain('private')
})

test('并行要求兄弟任务实际重叠，续跑不多算人数，单独标记缺失时间', () => {
  const run = (start?: number) => {
    const analytics = new ConversationAnalytics()
    const child = {
      id: 'a',
      sessionId: 'a',
      executionId: 'exec',
      profile: 'worker',
      task: '',
      status: 'completed',
      error: null,
      answer: '',
      answerTruncated: false,
      startedAt: 100,
      durationMs: 10,
    } as const
    const frame = {
      ...trace([]),
      agents: [
        child,
        { ...child, startedAt: 110 },
        { ...child, id: 'b', sessionId: 'b', startedAt: start, status: 'failed' as const },
        { ...child, profile: 'search', id: 'c', sessionId: 'c' },
      ],
    }
    analytics.record(frame)
    analytics.record(frame)
    return analytics.finish('completed', 50)
  }
  const result = run(108)
  expect(Object.fromEntries(result.counters)).toMatchObject({
    'team.parallel': 1,
    'team.runs': 1,
    'team.childFailed': 1,
    'team.phases': 3,
    'team.childFailureRecovered': 1,
    'team.multiple': 1,
  })
  expect(result.measurements.get('team.peak')?.maximum).toBe(2)
  expect(result.measurements.get('team.children')?.total).toBe(2)
  expect(run(120).counters.has('team.parallel')).toBe(false)
  expect(run().counters.get('team.incompleteTiming')).toBe(1)
  expect(run().measurements.has('team.peak')).toBe(false)
})

test('协作和独立运行按实际用量分别抽样，未知用量不作为零消耗', () => {
  const solo = new ConversationAnalytics()
  solo.record(trace([]))
  const unknown = solo.finish('failed', 91)
  expect(unknown.counters.get('solo.runs')).toBe(1)
  expect(unknown.measurements.get('solo.runMs')?.total).toBe(91)
  expect(unknown.measurements.has('solo.tokens')).toBe(false)
  expect(unknown.counters.has('team.runs')).toBe(false)
  const request = trace([])
  const team = new ConversationAnalytics()
  team.record({
    ...request,
    modelAccounting: {
      ...request.modelAccounting,
      usage: { ...request.modelAccounting.usage, inputTokens: 12, outputTokens: 5 },
    },
    agents: [
      {
        id: 'worker',
        profile: 'worker',
        sessionId: 'other',
        task: '',
        executionId: 'e',
        status: 'completed',
        error: null,
        answer: '',
        answerTruncated: false,
        durationMs: 33,
      },
    ],
  })
  const result = team.finish('completed', 112)
  expect(result.measurements.get('team.tokens')?.total).toBe(17)
  expect(result.measurements.has('solo.tokens')).toBe(false)
})

test('环境成功与任务失败分别记录', () => {
  const state = new ConversationAnalytics()
  state.environment({ counter: 'task.delegate' })
  state.environment({ measure: 'task.decisionMs', value: 125 })
  state.environment({ counter: 'cache.hits' })
  state.environment({ measure: 'cache.inputTokens', value: 640 })
  state.environment({ measure: 'cache.readTokens', value: 320 })
  state.environment({ tool: 'rg', status: 'installed', stage: 'verification', durationMs: 46 })
  state.environment({ tool: 'python', status: 'failed', stage: 'download', durationMs: 12 })
  const result = state.finish('failed', 100)
  expect(result.counters.get('task.delegate')).toBe(1)
  expect(result.measurements.get('task.decisionMs')?.total).toBe(125)
  expect(result.counters.get('cache.hits')).toBe(1)
  expect(result.measurements.get('cache.readTokens')?.total).toBe(320)
  expect(result.measurements.get('cache.inputTokens')?.total).toBe(640)
  expect(result.counters.get('environment.rg.installed')).toBe(1)
  expect(result.counters.get('environment.stage.download')).toBe(1)
  expect(result.counters.get('runs.failed')).toBe(1)
  expect(result.measurements.get('environment.ms')).toEqual({ count: 2, total: 58, maximum: 46 })
})
