import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ActTracePage, ActTraceQuery, ActTurnTrace } from '@velaros-ai/velaros'

import {
  readDebugTrace,
  readAuxiliaryEvaluation,
} from '@main/application/runtime/ConversationDebugTrace'

const record = (sequence: number, title: string, body: unknown, truncated = false) => ({
  ref: { sessionId: 'root', id: `${title}-${sequence}` },
  sequence,
  title,
  chars: JSON.stringify(body).length,
  body: typeof body === 'string' ? body : JSON.stringify(body),
  truncated,
  sources: [],
})

/** 一个回合的追踪：只填调试面板读的那些字段。 */
function turn(index: number, overrides: Partial<ActTurnTrace> = {}): ActTurnTrace {
  const sequence = index * 10
  return {
    sessionId: 'root',
    turnId: `turn-${index}`,
    runId: 'run-1',
    turn: index,
    repair: 0,
    timing: { observationMs: 5, contextMs: 12, modelMs: 8_000, firstTextMs: 3_000 },
    modelAccounting: {
      status: 'settled',
      outcome: 'accepted',
      finishReason: 'stop',
      error: null,
      usage: {
        coverage: 'known',
        inputTokens: 14_710,
        outputTokens: 896,
        cacheReadTokens: 12_000,
        cacheWriteTokens: 0,
      },
    },
    request: record(sequence, 'model-request', 'sealed'),
    requestSummary: {
      model: 'gpt-5.5',
      modelTruncated: false,
      fingerprint: index.toString(16).padStart(16, '0'),
      inputTokens: 14_000,
      precision: 'estimate',
      basis: 'estimate',
      basisTruncated: false,
      outputTokens: 4_096,
      messageCount: 3,
      toolCount: 0,
    },
    response: record(sequence + 2, 'assistant', 'raw reply'),
    decision: record(sequence + 3, 'model-response', {
      status: 'accepted',
      finish: { type: 'finish', reason: 'stop' },
      usage: { inputTokens: 1, outputTokens: 1 },
      decoded: { message: '已查完', done: true },
    }),
    records: [
      record(sequence + 4, 'act:event', { type: 'state', status: 'thinking' }),
      record(sequence + 5, 'act:event', {
        type: 'usage',
        inputTokens: 14_710,
        outputTokens: 896,
        cacheReadTokens: 12_000,
        cacheWriteTokens: 0,
      }),
      record(sequence + 6, 'act:event', { type: 'state', status: 'executing' }),
      record(sequence + 7, 'act:event', {
        type: 'completion',
        completed: false,
        reason: 'STALE_OBSERVATION',
        recovery: 'refresh',
      }),
      // 截断了的事件读不出来，只少这一项
      record(sequence + 8, 'act:event', '{"type":"verif', true),
      record(sequence + 9, 'act:state', { status: 'idle' }),
    ],
    executions: [
      {
        executionId: `exec-${index}`,
        position: 0,
        status: 'failed',
        failure: { code: 'OUTPUT_SCHEMA', message: '返回值不符合 schema', line: 3 },
        durationMs: 120,
        source: 'x'.repeat(5_000),
        sourceTruncated: false,
      },
    ],
    observation: { registration: null, run: null },
    agents: [],
    invocations: [
      {
        id: 'call-1',
        executionId: `exec-${index}`,
        chars: 10,
        body: '{}',
        truncated: false,
        summary: {
          moduleId: 'velaros:code',
          operation: 'query',
          status: 'failed',
          effect: 'none',
          input: '{"intent":"definition"}',
          output: '{"code":"OUTPUT_SCHEMA"}',
          inputTruncated: false,
          outputTruncated: false,
        },
      },
    ],
    nextTurnId: null,
    snapshotVersion: 1,
    gaps: [],
    ...overrides,
  }
}

/** 假的追踪读取：按 after 与 limit 从回合表里切页，记下每次查询。 */
function pages(turns: ActTurnTrace[], branches: ActTracePage['branches'] = []) {
  const queries: ActTraceQuery[] = []
  const read = async (query: ActTraceQuery): Promise<ActTracePage> => {
    queries.push(query)
    const after = query.after ?? 0
    const rest = turns.filter((item) => item.request.sequence > after)
    const page = rest.slice(0, query.limit ?? 8)
    return {
      rootSessionId: 'root',
      sessionId: query.sessionId ?? 'root',
      branches,
      turns: page,
      sessionActivity: {
        scope: 'session',
        sessionId: query.sessionId ?? 'root',
        entries: [],
        nextAfter: null,
        snapshotVersion: 1,
      },
      accounting: {
        programs: {
          initial: 0,
          syntaxErrors: 0,
          initialSyntaxErrorRate: null,
          automatic: 0,
          retries: 0,
          localRepairSuccessRate: null,
          repairTokens: 0,
          visible: 0,
          failures: 0,
          visibleFailureRate: null,
        },
        modelRequests: {
          known: page.filter((item) => item.modelAccounting.usage.coverage === 'known').length,
          unknown: page.filter((item) => item.modelAccounting.usage.coverage === 'unknown').length,
          inflight: page.filter((item) => item.modelAccounting.usage.coverage === 'inflight')
            .length,
        },
      },
      nextAfter: rest.length > page.length ? page.at(-1)!.request.sequence : null,
      snapshotVersion: 1,
    }
  }
  return { read, queries }
}

void test('调试追踪在子任务派发时保留独立标题和完整任务说明', async () => {
  const agent = {
    id: 'job-1',
    sessionId: 'child',
    executionId: 'exec-1',
    profile: 'worker',
    title: '核验销售数据',
    task: '请核对退货和订单口径。',
    status: 'running' as const,
    answer: '',
    answerTruncated: false,
    error: null,
    durationMs: null,
  }
  const { read } = pages([turn(1, { agents: [agent] })])
  const child = (await readDebugTrace(read, 'root')).turns[0]!.agents[0]!
  assert.equal(child.title, agent.title)
  assert.equal(child.task, agent.task)
})

void test('queued executions retain their status and absent runtime duration in debug traces', async () => {
  const trace = turn(1)
  const { read } = pages([
    {
      ...trace,
      executions: [{ ...trace.executions[0]!, status: 'queued', durationMs: null, failure: null }],
    },
  ])
  const execution = (await readDebugTrace(read, 'root')).turns[0]!.executions[0]!
  assert.equal(execution.status, 'queued')
  assert.equal(execution.durationMs, null)
  assert.equal(execution.failure, null)
})

void test('each turn becomes one summary row: usage with cache reads, decision, programs with their calls, wrap-up checks and states', async () => {
  const { read } = pages([turn(1)])
  const page = await readDebugTrace(read, 'root')
  assert.equal(page.turns.length, 1)
  const [row] = page.turns
  assert.equal(row!.turn, 2)
  assert.equal(row!.sequence, 10)
  assert.equal(row!.model, 'gpt-5.5')
  // 供应方的用量取 usage 事件（带缓存），不取回复判定里只有输入输出的那份
  assert.deepEqual(row!.usage, {
    inputTokens: 14_710,
    outputTokens: 896,
    cacheReadTokens: 12_000,
    cacheWriteTokens: 0,
  })
  assert.equal(row!.response, 'accepted')
  assert.equal(row!.finish, 'stop')
  assert.equal(row!.message, '已查完')
  assert.equal(row!.done, true)
  assert.deepEqual(row!.states, ['thinking', 'executing'])
  assert.deepEqual(row!.completions, [
    { completed: false, reason: 'STALE_OBSERVATION', recovery: 'refresh' },
  ])
  const [execution] = row!.executions
  assert.equal(execution!.status, 'failed')
  assert.equal(execution!.failure?.code, 'OUTPUT_SCHEMA')
  // 摘要只带有界源码预览，完整正文由单回合详情读取。
  assert.equal(execution!.sourceTruncated, true)
  assert.equal(execution!.source.length, 2_000)
  assert.deepEqual(
    execution!.calls.map((call) => `${call.module}.${call.operation}:${call.status}`),
    ['velaros:code.query:failed']
  )
  // 完整的入参与返回按两格缩进排开
  assert.equal(execution!.calls[0]!.input, '{\n  "intent": "definition"\n}')
})

void test('panel queries keep method names without transferring call payloads or process output', async () => {
  for (const detailSequence of [undefined, 10]) {
    const { read } = pages([turn(1)])
    const page = await readDebugTrace(read, 'root', { methodsOnly: true, detailSequence })
    const execution = page.turns[0]!.executions[0]!
    assert.equal(execution.processOutput, undefined)
    assert.deepEqual(
      execution.calls.map((call) => [call.module, call.operation, call.input, call.output]),
      [['velaros:code', 'query', '', '']]
    )
  }
})

void test('a call payload cut short by the page budget is passed through as it is', async () => {
  const cut = turn(1)
  const invocation = cut.invocations[0]!
  const trace = turn(1, {
    invocations: [
      {
        ...invocation,
        summary: { ...invocation.summary, output: '{"code":"OUT', outputTruncated: true },
      },
    ],
  })
  const { read } = pages([trace])
  const [call] = (await readDebugTrace(read, 'root')).turns[0]!.executions[0]!.calls
  assert.equal(call!.output, '{"code":"OUT')
  assert.equal(call!.truncated, true)
})

void test('pages are read until the end, projected as they arrive, and all turns are kept', async () => {
  const turns = Array.from({ length: 205 }, (_, index) => turn(index + 1))
  const { read, queries } = pages(turns, [
    {
      rootTaskId: 'fixture-root-task',
      sessionId: 'agent:root:job-1',
      parentSessionId: 'root',
      rootSessionId: 'root',
      kind: 'agent',
      depth: 1,
      activationId: 'a',
      deadline: 0,
      status: 'closed',
    },
  ])
  const page = await readDebugTrace(read, 'root', { after: 0 })
  assert.equal(page.turns.length, 205)
  assert.equal(page.omitted, 0)
  assert.equal(page.turns[0]!.turnId, 'turn-1')
  assert.equal(page.turns.at(-1)!.turnId, 'turn-205')
  assert.deepEqual(page.branches, [
    { sessionId: 'agent:root:job-1', kind: 'agent', status: 'closed' },
  ])
  assert.ok(queries.every((query) => query.limit === 32 && query.fullContent === false))
  assert.equal(queries.length, 7)
})

void test('a branch is read with its own session id, and an incremental read starts after the given request', async () => {
  const { read, queries } = pages([turn(1), turn(2), turn(3)])
  const page = await readDebugTrace(read, 'root', { branch: 'agent:root:job-1', after: 20 })
  assert.equal(page.sessionId, 'agent:root:job-1')
  assert.deepEqual(
    page.turns.map((item) => item.turnId),
    ['turn-3']
  )
  assert.equal(queries[0]!.sessionId, 'agent:root:job-1')
  assert.equal(queries[0]!.after, 20)
})

void test('request metadata stays bounded while turn details preserve actual response and decision originals', async () => {
  const base = turn(1)
  const response = `${'r'.repeat(450_000)}RESPONSE_END`
  const { read, queries } = pages([
    turn(1, {
      requestSummary: base.requestSummary,
      response: record(12, 'assistant', response),
    }),
  ])
  const summary = await readDebugTrace(read, 'root')
  assert.equal(summary.fullContent, false)
  assert.deepEqual(summary.turns[0]!.detail.request, base.requestSummary)
  assert.equal(summary.turns[0]!.detail.response, '')
  assert.equal(summary.turns[0]!.detail.responseTruncated, true)
  assert(JSON.stringify(summary).length < 10_000)
  const full = await readDebugTrace(read, 'root', { detailSequence: 10 })
  assert.equal(full.fullContent, true)
  const detail = full.turns[0]!.detail
  assert.deepEqual(detail.request, base.requestSummary)
  assert(!Object.hasOwn(detail, 'system'))
  assert(!Object.hasOwn(detail, 'messages'))
  assert.equal(detail.response, response)
  assert.equal(detail.responseTruncated, false)
  assert.match(detail.decision, /\n {2}"status": "accepted",\n/)
  assert.equal(queries[0]!.fullContent, false)
  assert.equal(queries[1]!.fullContent, true)
  assert.equal(queries[1]!.limit, 1)
})

void test('detail lookup reads only the specified request and never substitutes another turn', async () => {
  const { read, queries } = pages([turn(1), turn(2), turn(3)])
  assert.deepEqual(
    (await readDebugTrace(read, 'root', { detailSequence: 20 })).turns.map(
      (entry) => entry.sequence
    ),
    [20]
  )
  assert.equal(queries.length, 1)
  assert.equal(queries[0]!.after, 19)
  assert.deepEqual((await readDebugTrace(read, 'root', { detailSequence: 21 })).turns, [])
})

void test('instruction manifests follow request references rather than latest records', async () => {
  const old = record(8, 'runtime:instruction-manifest', {
    blocks: [{ id: 'host', revision: 'old' }],
  })
  const latest = record(9, 'runtime:instruction-manifest', {
    blocks: [{ id: 'host', revision: 'new' }],
  })
  const trace = turn(1)
  const { read } = pages([
    { ...trace, request: { ...trace.request, sources: [old.ref] }, records: [old, latest] },
  ])
  const detail = (await readDebugTrace(read, 'root', { detailSequence: 10 })).turns[0]!.detail
  assert.match(detail.instructionManifest!, /old/)
  assert.doesNotMatch(detail.instructionManifest!, /new/)
})

void test('instruction sources omit only a verbatim duplicate of the enabled blocks', async () => {
  const blocks = [
    { id: 'environment', enabled: true, text: 'Node.js ESM' },
    { id: 'worker', enabled: false, text: 'worker only' },
    { id: 'host', enabled: true, text: '\n宿主要求', revision: 'historical' },
  ]
  const manifest = { language: 'zh', text: 'Node.js ESM\n宿主要求', blocks }
  const display = async (value: unknown) => {
    const linked = record(8, 'runtime:instruction-manifest', value)
    const trace = turn(1)
    const { read } = pages([
      { ...trace, request: { ...trace.request, sources: [linked.ref] }, records: [linked] },
    ])
    const result = await readDebugTrace(read, 'root', { detailSequence: 10 })
    return JSON.parse(result.turns[0]!.detail.instructionManifest)
  }
  assert.deepEqual(await display(manifest), { language: 'zh', blocks })
  for (const different of [
    { ...manifest, text: manifest.text + ' ' },
    { ...manifest, blocks: [...blocks, { enabled: true }] },
    { ...manifest, blocks: [] },
  ]) {
    assert.deepEqual(await display(different), different)
  }
})

void test('missing, truncated and unlinked manifests never reconstruct history', async () => {
  const manifest = record(8, 'runtime:instruction-manifest', { blocks: [] })
  for (const variant of ['missing', 'truncated', 'unlinked', 'wrong-session'] as const) {
    const trace = turn(1)
    const sources =
      variant === 'unlinked'
        ? []
        : [
            {
              ...manifest.ref,
              sessionId: variant === 'wrong-session' ? 'other' : manifest.ref.sessionId,
            },
          ]
    const records =
      variant === 'missing' ? [] : [{ ...manifest, truncated: variant === 'truncated' }]
    const { read } = pages([{ ...trace, request: { ...trace.request, sources }, records }])
    assert.equal(
      (await readDebugTrace(read, 'root', { detailSequence: 10 })).turns[0]!.detail
        .instructionManifest,
      '',
      variant
    )
  }
})

void test('auxiliary evaluation counts dispatched requests even when usage is unknown and omits raw material', async () => {
  const row = {
    model: 'example',
    durationMs: 40,
    adopted: null,
    usage: turn(1).modelAccounting.usage,
    requestId: 'private',
  }
  const taskLedger = async () => ({
    skippedPreflight: 'continuation',
    requests: [
      { ...row, role: 'work' },
      { ...row, role: 'agent' },
      { ...row, role: 'history', finishReason: 'length', outcome: 'rejected' },
      { ...row, role: 'brief', suggestions: 2, memoryResult: 'saved', skillResult: 'declined' },
      {
        ...row,
        role: 'auxiliary',
        purpose: 'skill-capture',
        usage: { inputTokens: null, outputTokens: null, cacheReadTokens: null },
      },
    ],
  })
  const data = await readAuxiliaryEvaluation({ taskLedger } as unknown as Parameters<
    typeof readAuxiliaryEvaluation
  >[0])
  assert.deepEqual(
    data?.requests.map((r) => r.purpose),
    ['history', 'brief', 'skill-capture']
  )
  assert.equal(data?.skippedPreflight, 'continuation')
  assert.equal(data?.requests[0]?.truncated, true)
  assert.equal(data?.requests[1]?.suggestions, 2)
  assert.equal(data?.requests[1]?.memoryResult, 'saved')
  assert.equal(data?.requests[1]?.skillResult, 'declined')
  assert.equal(data?.requests[2]?.inputTokens, null)
  assert.doesNotMatch(JSON.stringify(data), /private/u)
  assert.equal(await readAuxiliaryEvaluation({}), null)
  assert.equal(
    await readAuxiliaryEvaluation({
      taskLedger: async () => {
        throw new Error('conflict')
      },
    }),
    null
  )
})

void test('a live 195-turn session returns the newest eight before paging backward without duplicates', async () => {
  const turns = Array.from({ length: 195 }, (_, i) => turn(i + 1))
  const { read, queries } = pages(turns)
  const requestSequences = async () => turns.map((t) => t.request.sequence)
  let page = await readDebugTrace(read, 'root', { recentBefore: 0, requestSequences })
  assert.equal(queries.length, 1)
  assert.equal(queries[0]!.after, 1870)
  assert.equal(queries[0]!.limit, 8)
  assert.equal(page.omitted, 187)
  assert.equal(page.turns.at(-1)?.sequence, 1950)
  const all = [...page.turns]
  while (page.omitted) {
    page = await readDebugTrace(read, 'root', {
      recentBefore: page.turns[0]!.sequence,
      requestSequences,
    })
    all.unshift(...page.turns)
  }
  assert.equal(queries.length, 7)
  assert.deepEqual(
    all.map((t) => t.sequence),
    turns.map((t) => t.request.sequence)
  )
})

void test('inflight turns have no temporary gap warning and request lookup runs only for detail', async () => {
  const base = turn(1)
  const { read } = pages([
    turn(1, {
      request: record(10, 'model-request', { budgetRequest: { requestId: 'dispatch' } }),
      response: null,
      decision: null,
      modelAccounting: { ...base.modelAccounting, status: 'inflight', outcome: null },
      gaps: ['waiting'],
    }),
  ])
  const ids: string[] = []
  const requestBody = (id: string) => {
    ids.push(id)
    return 'raw'
  }
  const summary = await readDebugTrace(read, 'root', { requestBody })
  assert.deepEqual(summary.turns[0]!.gaps, [])
  assert.deepEqual(ids, [])
  const detail = await readDebugTrace(read, 'root', { detailSequence: 10, requestBody })
  assert.deepEqual(ids, ['dispatch'])
  assert.equal(detail.turns[0]!.detail.rawRequest, 'raw')
})
