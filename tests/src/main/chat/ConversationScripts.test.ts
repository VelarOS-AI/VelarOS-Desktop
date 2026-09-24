import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ActExecutionSummary, ActTurnTrace } from '@velaros-ai/velaros/contracts'

import { ConversationScriptBoard } from '@main/application/runtime/ConversationScripts'
import type { ConversationScriptProjection } from '@shared/conversation/ConversationScript'

const ExecutionA = '11111111-1111-4111-8111-111111111111'
const ExecutionB = '22222222-2222-4222-8222-222222222222'
const Source = '// 查系统版本\nconst r = await shell.run({ command: "sw_vers" })'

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
    source: Source,
    sourceTruncated: false,
    ...changes,
  }
}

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
  turnId = 'turn-1'
): ActTurnTrace {
  return {
    sessionId: 's',
    turnId,
    runId: 'run-1',
    turn: 0,
    repair: 0,
    timing: { observationMs: null, contextMs: null, modelMs: null, firstTextMs: null },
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

void test('program events open a writing card and hand over the full source when the declaration ends', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, Source)
  assert.deepEqual(
    emitted.map((item) => item.status),
    ['writing', 'running']
  )
  assert.equal(emitted[1]?.source, Source)
  assert.equal(emitted[1]?.id, 'conversation:script:run-1:turn-1:0')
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

void test('failures carry the failing line, and unknown effects are shown as failures to verify', () => {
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
  const last = (id: string) => emitted.findLast((item) => item.id === id)
  assert.equal(last('conversation:script:run-1:turn-1:0')?.status, 'failed')
  assert.equal(last('conversation:script:run-1:turn-1:0')?.error, '第 3 行：拼写错误')
  target.trace(
    trace([
      execution(ExecutionA, 0, {
        status: 'failed',
        failure: {
          code: 'PERMISSION',
          message: '用户拒绝了此操作：先别删（调用 7299-d55d:1，效果 none）',
          line: 5,
        },
      }),
    ])
  )
  assert.equal(
    last('conversation:script:run-1:turn-1:0')?.error,
    '第 5 行：用户拒绝了此操作：先别删'
  )
  assert.equal(last('conversation:script:run-1:turn-1:1')?.status, 'failed')
  assert.match(last('conversation:script:run-1:turn-1:1')?.error ?? '', /外部效果未知/)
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
    'running'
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

void test('observe declarations never open a card', () => {
  const { emitted, board: target } = board()
  writeProgram(target, 0, 'observe()', 'observe')
  target.settle()
  assert.equal(emitted.length, 0)
})
