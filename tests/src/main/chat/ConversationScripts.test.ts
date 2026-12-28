import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ActExecutionSummary, ActTurnTrace } from '@velaros-ai/velaros/contracts'

import type { ConversationScriptProjection } from '@velaros-ai/host-runtime/ConversationContracts'
import { ConversationScriptBoard } from '@velaros-ai/host-runtime/ConversationScripts'

const ExecutionA = '11111111-1111-4111-8111-111111111111'
const ExecutionB = '22222222-2222-4222-8222-222222222222'
const Source = '// 查系统版本\nconst r = await shell.run({ command: "sw_vers" })'

void test('running timestamps belong to the execution and survive trace replay, not view mounts', () => {
  let now = 1_000
  const emitted: ConversationScriptProjection[] = []
  const target = new ConversationScriptBoard((item) => emitted.push(item), { now: () => now })
  writeProgram(target, 0, Source)
  assert.equal(emitted.at(-1)?.startedAt, undefined)
  target.trace(trace([execution(ExecutionA, 0, { status: 'queued', durationMs: null })]))
  assert.equal(emitted.at(-1)?.startedAt, undefined)
  now = 10_000
  target.trace(trace([execution(ExecutionA, 0, { status: 'running', durationMs: null })]))
  assert.equal(emitted.at(-1)?.startedAt, 10_000)
  now = 70_000
  const count = emitted.length
  target.trace(trace([execution(ExecutionA, 0, { status: 'running', durationMs: null })]))
  assert.equal(emitted.length, count)
  assert.equal(emitted.at(-1)?.startedAt, 10_000)
  target.trace(trace([execution(ExecutionA, 0, { durationMs: 60_000 })]))
  assert.equal(emitted.at(-1)?.startedAt, 10_000)
  assert.equal(emitted.at(-1)?.durationMs, 60_000)
})

void test('adopted traces start clocks only when running was actually observed', () => {
  const emitted: ConversationScriptProjection[] = []
  const target = new ConversationScriptBoard((item) => emitted.push(item), { now: () => 50_000 })
  target.trace(trace([execution(ExecutionA, 0)]))
  assert.equal(emitted.at(-1)?.startedAt, undefined)
  target.trace(
    trace([execution(ExecutionB, 0, { status: 'running', durationMs: null })], [], 'turn-2')
  )
  assert.equal(emitted.at(-1)?.startedAt, 50_000)
})

void test('late program events adopt early execution cards without duplicates or terminal regression', () => {
  const emitted: ConversationScriptProjection[] = []
  const target = new ConversationScriptBoard((item) => emitted.push(item))
  target.trace(
    trace([
      execution(ExecutionA, 0, { status: 'running', durationMs: null }),
      execution(ExecutionB, 1, { processOutput: 'already done' }),
    ])
  )
  const firstId = target.cardOf(ExecutionA)
  const secondId = target.cardOf(ExecutionB)
  assert(firstId)
  assert(secondId)
  writeProgram(target, 0, 'bound source', 'blobs')
  writeProgram(target, 1, Source)
  writeProgram(target, 2, Source)
  target.accept('turn-1')
  const latest = new Map(emitted.map((item) => [item.id, item]))
  assert.equal(latest.get(firstId)?.status, 'running')
  assert.equal(latest.get(secondId)?.status, 'succeeded')
  assert.equal(latest.get(secondId)?.processOutput, 'already done')
  assert.equal([...latest.values()].filter((item) => item.kind === 'execute').length, 2)
  target.trace(trace([execution(ExecutionA, 0), execution(ExecutionB, 1)]))
  target.settle()
  assert.deepEqual(target.pendingTurns(), [])
  assert(!emitted.some((item) => item.status === 'cancelled'))
  assert.equal(target.cardOf(ExecutionA), firstId)
  assert.equal(target.cardOf(ExecutionB), secondId)
})

function execution(
  executionId: string,
  position: number,
  changes: Partial<ActExecutionSummary> = {}
): ActExecutionSummary {
  return {
    executionId,
    position,
    status: 'succeeded',
    failure: null,
    durationMs: 40,
    source: Source,
    sourceTruncated: false,
    ...changes,
  }
}

void test('only an explicit draft retry replaces a rejected card, even on trace replay', () => {
  const sent: ConversationScriptProjection[] = []
  const board = new ConversationScriptBoard((item) => sent.push(item))
  const rejected = {
    ...execution(ExecutionA, 0, {
      status: 'failed',
      failure: { code: 'SCRIPT_CHECK', message: 'expected', line: 1 },
    }),
    preflight: { syntaxError: true, draftRef: 'draft' },
  }
  const retry = {
    ...execution(ExecutionB, 0, { source: '// fixed\nconsole.log(1)', sourceTruncated: true }),
    preflight: { syntaxError: false, retryOf: 'draft' },
  }
  board.trace(trace([rejected]))
  board.trace(trace([retry], [], 'turn-2'))
  board.trace(trace([rejected]))
  const visible = [...new Map(sent.map((item) => [item.id, item])).values()].filter(
    (item) => item.status !== 'discarded'
  )
  assert.equal(visible.length, 1)
  assert.equal(visible[0].status, 'succeeded')
  assert.equal(visible[0].source, retry.source)
  assert(visible[0].sourceTruncated)
  assert.match(visible[0].repairNote ?? '', /局部/)
})

void test('automatic repair shows checked source instead of streamed draft', () => {
  const sent: ConversationScriptProjection[] = []
  const board = new ConversationScriptBoard((item) => sent.push(item))
  writeProgram(board, 0, 'console.log(42))')
  const repaired = {
    ...execution(ExecutionA, 0, { source: 'console.log(42)' }),
    preflight: {
      syntaxError: true,
      applied: { line: 1, column: 16, originalRef: 'old', inserted: '', removed: ')' },
    },
  }
  board.trace(trace([repaired]))
  assert.equal(sent.at(-1)?.source, 'console.log(42)')
  assert.match(sent.at(-1)?.repairNote ?? '', /1:16/)
  assert.equal(new Set(sent.map((item) => item.id)).size, 1)
})

function invocation(executionId: string) {
  return {
    id: `call-${executionId}`,
    executionId,
    chars: 0,
    body: '',
    truncated: false,
    summary: {
      moduleId: 'velaros:shell',
      operation: 'run',
      status: 'succeeded' as const,
      effect: 'none' as const,
      input: '{"command":"sw_vers"}',
      output: '{"stdout":"26.3.1"}',
      inputTruncated: false,
      outputTruncated: false,
    },
  }
}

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

function board() {
  const emitted: ConversationScriptProjection[] = []
  return { emitted, board: new ConversationScriptBoard((payload) => emitted.push(payload)) }
}

function writeProgram(
  target: ConversationScriptBoard,
  index: number,
  source: string,
  kind = 'execute',
  turnId = 'turn-1'
) {
  target.program(turnId, {
    type: 'program',
    runId: 'run-1',
    index,
    kind,
    phase: 'start',
    text: '',
  })
  for (const char of source)
    target.program(turnId, {
      type: 'program',
      runId: 'run-1',
      index,
      kind,
      phase: 'delta',
      text: char,
    })
  target.program(turnId, { type: 'program', runId: 'run-1', index, kind, phase: 'end', text: '' })
}

void test('blobs settle only after acceptance and never shift execution positions', () => {
  const { emitted, board: target } = board()
  const original = 'const html = `literal ${value} \\n`;'
  writeProgram(target, 0, original, 'blobs')
  assert.equal(emitted.at(-1)?.kind, 'blobs')
  assert.equal(emitted.at(-1)?.status, 'queued')
  assert.equal(emitted.at(-1)?.source, original)
  writeProgram(target, 1, Source)
  target.accept('another-turn')
  assert.equal(emitted.filter((item) => item.kind === 'blobs').at(-1)?.status, 'queued')
  target.accept('turn-1')
  target.trace(trace([execution(ExecutionA, 0)]))
  assert.equal(target.cardOf(ExecutionA), 'conversation:script:run-1:turn-1:1')
  assert.equal(emitted.filter((item) => item.kind === 'blobs').at(-1)?.status, 'succeeded')
  target.settle()
  assert.equal(emitted.filter((item) => item.kind === 'blobs').at(-1)?.status, 'succeeded')
})

void test('rejected or interrupted blobs are not shown as successfully bound', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, 'rejected text', 'blobs')
  target.reject('turn-1')
  target.accept('turn-1')
  assert.equal(emitted.at(-1)?.status, 'discarded')
  writeProgram(target, 0, 'partial response', 'blobs', 'turn-2')
  target.settle()
  assert.equal(emitted.at(-1)?.status, 'cancelled')
  assert.deepEqual(target.pendingTurns(), [])
})

void test('Node previews retain source and real process results through execution trace updates', () => {
  const { emitted, board: target } = board()
  const source = "// 查看目录\nconsole.log('$literal')"
  writeProgram(target, 0, source, 'execute')
  assert.equal(emitted.at(-1)?.source, source)
  const processOutput = '{"exitCode":0,"stdout":"$literal","logPath":"/logs/actual.log"}'
  target.trace(trace([execution(ExecutionA, 0, { source, processOutput })]))
  assert.equal(emitted.at(-1)?.processOutput, processOutput)
  assert(!Object.hasOwn(emitted.at(-1)!, 'language'))
  assert.equal(emitted.at(-1)?.status, 'succeeded')
  assert.equal(target.cardOf(ExecutionA), 'conversation:script:run-1:turn-1:0')
})

void test('program events open a writing card and hand over the full source when the declaration ends', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, Source)
  assert.deepEqual(
    emitted.map((item) => item.status),
    ['writing', 'queued']
  )
  assert.equal(emitted[1]?.source, Source)
  assert.equal(emitted[1]?.id, 'conversation:script:run-1:turn-1:0')
})

void test('async scripts stay scheduled for trace refresh after a later turn starts', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, Source)
  target.trace(trace([execution(ExecutionA, 0, { status: 'running', durationMs: null })]))
  writeProgram(target, 0, 'later()', 'execute', 'turn-2')
  assert.deepEqual(target.pendingTurns(), ['turn-1', 'turn-2'])
  target.trace(trace([execution(ExecutionA, 0)]))
  assert.deepEqual(target.pendingTurns(), ['turn-2'])
  assert.equal(emitted.at(-1)?.status, 'succeeded')
  assert.equal(emitted.at(-1)?.durationMs, 40)
  target.settle()
  assert.deepEqual(target.pendingTurns(), [])
})

void test('execution summaries land on the card at the same position of their turn', () => {
  const { emitted, board: target } = board()
  // 一段 observe 夹在两段 execute 中间：position 只数 execute
  writeProgram(target, 0, Source)
  writeProgram(target, 1, 'observe()', 'observe')
  writeProgram(target, 2, 'await project.read()')
  target.trace(
    trace(
      [execution(ExecutionA, 0), execution(ExecutionB, 1, { source: 'await project.read()' })],
      [invocation(ExecutionA)]
    )
  )
  const byId = new Map(emitted.map((item) => [item.id, item]))
  assert.equal(byId.get('conversation:script:run-1:turn-1:0')?.status, 'succeeded')
  // 子 Agent 线程靠它找到派发自己的那张卡
  assert.equal(target.cardOf(ExecutionA), 'conversation:script:run-1:turn-1:0')
  assert.equal(target.cardOf(ExecutionB), 'conversation:script:run-1:turn-1:2')
  assert.equal(target.cardOf('unknown'), null)
  assert.equal(byId.get('conversation:script:run-1:turn-1:0')?.durationMs, 40)
  assert.equal(byId.get('conversation:script:run-1:turn-1:0')?.calls[0]?.moduleId, 'velaros:shell')
  assert.equal(byId.get('conversation:script:run-1:turn-1:2')?.status, 'succeeded')
  assert.deepEqual(byId.get('conversation:script:run-1:turn-1:2')?.calls, [])
  // 同一执行再次出现在收尾追踪里时更新同一张卡，内容不变就不重复发
  const count = emitted.length
  target.trace(
    trace([execution(ExecutionA, 0), execution(ExecutionB, 1)], [invocation(ExecutionA)])
  )
  assert.equal(emitted.length, count)
})

void test('failures carry the failing line; unknown effects are not shown, only a real script failure is', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, Source)
  writeProgram(target, 1, Source)
  target.trace(
    trace([
      execution(ExecutionA, 0, {
        status: 'failed',
        failure: { code: 'SCRIPT_CHECK', message: '拼写错误', line: 3 },
      }),
      execution(ExecutionB, 1, { status: 'unknown' }),
    ])
  )
  const quiet = emitted.findLast((item) => item.id === 'conversation:script:run-1:turn-1:1')
  assert.equal(quiet?.status, 'succeeded')
  assert.equal(quiet?.error, null)
  const last = (id: string) => emitted.findLast((item) => item.id === id)
  assert.equal(last('conversation:script:run-1:turn-1:0')?.status, 'failed')
  assert.match(last('conversation:script:run-1:turn-1:0')?.error ?? '', /^\D*3\D+?拼写错误$/u)
  target.trace(
    trace([
      execution(ExecutionA, 0, {
        status: 'failed',
        failure: {
          code: 'PERMISSION',
          message: '用户拒绝了此操作：先别删',
          line: 5,
        },
      }),
    ])
  )
  assert.match(
    last('conversation:script:run-1:turn-1:0')?.error ?? '',
    /^\D*5\D+?用户拒绝了此操作：先别删$/u
  )
  // 脚本自己也出错时照常算失败，原因行不提外部效果
  target.trace(
    trace([
      execution(ExecutionA, 0),
      execution(ExecutionB, 1, {
        status: 'unknown',
        failure: { code: 'UNSETTLED', message: '调用没有落定', line: null },
      }),
    ])
  )
  assert.equal(last('conversation:script:run-1:turn-1:1')?.status, 'failed')
  assert.equal(last('conversation:script:run-1:turn-1:1')?.error, '调用没有落定')
  // 调用被取消、效果未知：这一步没做完，按取消收
  const cancelled = invocation(ExecutionB)
  target.trace(
    trace(
      [execution(ExecutionA, 0), execution(ExecutionB, 1, { status: 'unknown' })],
      [{ ...cancelled, summary: { ...cancelled.summary, status: 'cancelled', effect: 'unknown' } }]
    )
  )
  assert.equal(last('conversation:script:run-1:turn-1:1')?.status, 'cancelled')
  assert.equal(last('conversation:script:run-1:turn-1:1')?.error, null)
})

void test('a summary without a program card gets its own card; other turns are left alone', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, Source, 'execute', 'turn-1')
  target.trace(trace([execution(ExecutionB, 0, { source: 'await project.read()' })], [], 'turn-2'))
  const adopted = emitted.at(-1)
  assert.equal(adopted?.id, `conversation:script:run-1:turn-2:${ExecutionB}`)
  assert.equal(adopted?.source, 'await project.read()')
  assert.equal(
    emitted.findLast((item) => item.id === 'conversation:script:run-1:turn-1:0')?.status,
    'queued'
  )
})

void test('a rejected turn withdraws the cards it wrote', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, Source)
  target.reject('turn-1')
  assert.equal(emitted.at(-1)?.status, 'discarded')
  target.settle()
  assert.equal(emitted.at(-1)?.status, 'discarded')
})

void test('cards still writing or running when the run ends are settled as cancelled', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, Source)
  target.program('turn-1', {
    type: 'program',
    runId: 'run-1',
    index: 1,
    kind: 'execute',
    phase: 'start',
    text: '',
  })
  target.settle()
  assert.deepEqual(
    emitted.slice(-2).map((item) => [item.id, item.status]),
    [
      ['conversation:script:run-1:turn-1:0', 'cancelled'],
      ['conversation:script:run-1:turn-1:1', 'cancelled'],
    ]
  )
})

const Watch = '// 盯着构建日志\nconst log = await shell.output({ task: "build" })'
const RunA = '33333333-3333-4333-8333-333333333333'
const RunB = '44444444-4444-4444-8444-444444444444'

function registration(
  status: 'updated' | 'rejected',
  source = Watch
): NonNullable<ActTurnTrace['observation']['registration']> {
  return {
    status,
    failure:
      status === 'rejected'
        ? { code: 'OBSERVATION_CHECK', message: "Cannot find name 'missingName'.", line: 2 }
        : null,
    source,
    sourceTruncated: false,
  }
}

function observationRun(
  executionId: string,
  changes: Partial<NonNullable<ActTurnTrace['observation']['run']>> = {}
): NonNullable<ActTurnTrace['observation']['run']> {
  return {
    executionId,
    status: 'succeeded',
    failure: null,
    durationMs: 12,
    source: Watch,
    sourceTruncated: false,
    ...changes,
  }
}

void test('an observe declaration opens its own card; the registration settles it and later runs fill it in', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, Watch, 'observe')
  const id = 'conversation:script:run-1:turn-1:0'
  const last = () => emitted.findLast((item) => item.id === id)
  assert.equal(last()?.kind, 'observe')
  assert.equal(last()?.status, 'running')
  target.trace(trace([], [], 'turn-1', { registration: registration('updated'), run: null }))
  assert.equal(last()?.status, 'succeeded')
  assert.equal(last()?.source, Watch)
  target.trace(
    trace([], [invocation(RunA)], 'turn-2', { registration: null, run: observationRun(RunA) })
  )
  assert.equal(last()?.calls[0]?.operation, 'run')
  assert.equal(last()?.durationMs, 12)
  target.trace(
    trace([], [], 'turn-3', {
      registration: null,
      run: observationRun(RunB, {
        status: 'failed',
        failure: { code: 'PROGRAM_ERROR', message: 'boom', line: 2 },
      }),
    })
  )
  assert.equal(last()?.status, 'failed')
  assert.match(last()?.error ?? '', /^\D*2\D+?boom$/u)
  assert.deepEqual(last()?.calls, [])
  // 登记那一回合的追踪再读一次：卡上已经有运行结果了，登记结果不把它盖回去
  const count = emitted.length
  target.trace(trace([], [], 'turn-1', { registration: registration('updated'), run: null }))
  assert.equal(emitted.length, count)
})

void test('a rejected registration only fails its own card; runs keep landing on the registered one', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, Watch, 'observe', 'turn-1')
  target.trace(trace([], [], 'turn-1', { registration: registration('updated'), run: null }))
  writeProgram(target, 0, 'output(missingName)', 'observe', 'turn-2')
  target.trace(
    trace([], [invocation(RunA)], 'turn-2', {
      registration: registration('rejected', 'output(missingName)'),
      run: observationRun(RunA),
    })
  )
  const last = (id: string) => emitted.findLast((item) => item.id === id)
  assert.equal(last('conversation:script:run-1:turn-2:0')?.status, 'failed')
  assert.match(
    last('conversation:script:run-1:turn-2:0')?.error ?? '',
    /^\D*2\D+?Cannot find name 'missingName'\.$/u
  )
  assert.equal(last('conversation:script:run-1:turn-1:0')?.status, 'succeeded')
  assert.equal(last('conversation:script:run-1:turn-1:0')?.calls.length, 1)
})

void test('re-reading a turn that registered a new observation keeps its run on the card that fed it', () => {
  const { emitted, board: target } = board()
  const last = (id: string) => emitted.findLast((item) => item.id === id)
  const first = 'conversation:script:run-1:turn-1:0'
  const second = 'conversation:script:run-1:turn-2:0'
  writeProgram(target, 0, Watch, 'observe', 'turn-1')
  target.trace(trace([], [], 'turn-1', { registration: registration('updated'), run: null }))
  // 第二回合开始时读一次：喂进这一帧的是第一张卡的观察运行
  target.trace(
    trace([], [invocation(RunA)], 'turn-2', { registration: null, run: observationRun(RunA) })
  )
  writeProgram(target, 0, 'output(2)', 'observe', 'turn-2')
  // 这一回合的响应登记了新的观察，之后这一回合又被重读两次（执行期间与收尾）
  for (let read = 0; read < 2; read++)
    target.trace(
      trace([], [invocation(RunA)], 'turn-2', {
        registration: registration('updated', 'output(2)'),
        run: observationRun(RunA),
      })
    )
  assert.equal(last(first)?.calls.length, 1)
  assert.equal(last(second)?.status, 'succeeded')
  assert.deepEqual(last(second)?.calls, [])
  target.trace(
    trace([], [invocation(RunB)], 'turn-3', { registration: null, run: observationRun(RunB) })
  )
  assert.equal(last(second)?.calls.length, 1)
})

void test('runs of an observation registered before this run touch no card; a rejected turn withdraws its observe card', () => {
  const { emitted, board: target } = board()
  target.trace(
    trace([], [invocation(RunA)], 'turn-1', { registration: null, run: observationRun(RunA) })
  )
  assert.equal(emitted.length, 0)
  writeProgram(target, 0, Watch, 'observe', 'turn-2')
  target.reject('turn-2')
  assert.equal(emitted.at(-1)?.status, 'discarded')
})

void test('queued scripts remain tracked across turns until running and terminal, or cancel on settle', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, Source)
  target.trace(trace([execution(ExecutionA, 0, { status: 'queued', durationMs: null })]))
  assert.equal(emitted.at(-1)?.status, 'queued')
  assert.deepEqual(target.pendingTurns(), ['turn-1'])
  target.trace(trace([execution(ExecutionA, 0, { status: 'running', durationMs: null })]))
  assert.equal(emitted.at(-1)?.status, 'running')
  target.trace(trace([execution(ExecutionA, 0)]))
  assert.equal(emitted.at(-1)?.status, 'succeeded')
  assert.deepEqual(target.pendingTurns(), [])
  writeProgram(target, 0, Source, 'execute', 'turn-2')
  target.settle()
  assert.equal(emitted.at(-1)?.status, 'cancelled')
  assert.deepEqual(target.pendingTurns(), [])
})

void test('full child traces produce bounded cards without mutating their evidence or losing truncation flags', () => {
  const { emitted, board: target } = board()
  const original = invocation(ExecutionA)
  original.summary.input = 'i'.repeat(2_001)
  original.summary.output = 'o'.repeat(18_549)
  const result = execution(ExecutionA, 0, {
    processOutput: 'p'.repeat(12_000),
    processOutputTruncated: false,
  })
  const full = trace([result], [original])
  target.trace(full)
  const card = emitted.at(-1)!
  assert.equal(card.status, 'succeeded')
  assert.equal(card.calls[0]!.input.length, 2_000)
  assert.equal(card.calls[0]!.output.length, 6_000)
  assert.equal(card.processOutput?.length, 6_000)
  assert.equal(card.calls[0]!.inputTruncated, true)
  assert.equal(card.calls[0]!.outputTruncated, true)
  assert.equal(card.processOutputTruncated, true)
  assert.equal(original.summary.output.length, 18_549)
  assert.equal(result.processOutput?.length, 12_000)
  const count = emitted.length
  target.trace(full)
  assert.equal(emitted.length, count)

  target.trace(
    trace(
      [execution(ExecutionA, 0, { processOutput: '', processOutputTruncated: true })],
      [
        {
          ...original,
          summary: {
            ...original.summary,
            input: '',
            output: '',
            inputTruncated: true,
            outputTruncated: true,
          },
        },
      ]
    )
  )
  assert.equal(emitted.at(-1)!.calls[0]!.outputTruncated, true)
  assert.equal(emitted.at(-1)!.processOutputTruncated, true)
})

void test('superseded previews settle without cancelling dispatched asynchronous executions', () => {
  const emitted: ConversationScriptProjection[] = []
  const target = new ConversationScriptBoard((item) => emitted.push(item))
  writeProgram(target, 0, Source)
  target.trace(trace([]))
  assert.equal(emitted.at(-1)?.status, 'queued')
  target.trace({ ...trace([]), nextTurnId: 'turn-2' })
  assert.equal(emitted.at(-1)?.status, 'cancelled')
  const active = new ConversationScriptBoard((item) => emitted.push(item))
  writeProgram(active, 0, Source)
  active.trace({ ...trace([execution(ExecutionA, 0, { status: 'queued' })]), nextTurnId: 'turn-2' })
  assert.equal(emitted.at(-1)?.status, 'queued')
})

void test('large streamed source retains only bounded preview across trace replay', () => {
  const { emitted, board: target } = board()
  const event = { type: 'program' as const, runId: 'run-1', index: 0, kind: 'execute' }
  target.program('turn-1', { ...event, phase: 'start', text: '' })
  for (let i = 0; i < 100; i++)
    target.program('turn-1', { ...event, phase: 'delta', text: 'x'.repeat(100_000) })
  target.program('turn-1', { ...event, phase: 'end', text: '' })
  assert.equal(emitted.at(-1)?.source.length, 20_000)
  assert.equal(emitted.at(-1)?.sourceTruncated, true)
  // 核对展示账本没有暗中保留完整的千万字符副本。
  const cards = Reflect.get(target, 'cards') as Map<string, { body: string }>
  assert.equal([...cards.values()][0].body.length, 20_001)
  target.trace(trace([execution(ExecutionA, 0)]))
  assert.equal(emitted.at(-1)?.source, 'x'.repeat(20_000))
  assert.equal(emitted.at(-1)?.sourceTruncated, true)
})
