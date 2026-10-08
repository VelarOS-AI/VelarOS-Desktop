import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatStreamEvent, StreamStatePayload } from '@velaros/ipc/protocol'
import {
  ALL_STREAM_RUNTIME_STATE_KINDS,
  TERMINAL_STREAM_RUNTIME_STATE_KINDS,
} from '@velaros/ipc/protocol'

import {
  ChatStreamEventSchema,
  isTerminalStreamEvent,
  readRecoveryItem,
  StreamStateCheckedPayloadSchema,
  StreamStatePayloadSchema,
} from '../../../../src/main/domain/rules/StreamingRules'

/**
 * ChatStreamEvent 恢复日志契约：样本表的键由协议类型约束，测试逐支验证 schema。
 * z.ZodType<T> 只检查输出可赋值，union 子集也可通过；完整覆盖必须由这里验证。
 * state 的逐字段分支与三支 kind-pinned 分支共同覆盖协议导出的全部 runtime kind。
 */

/** 每一支 case 的最小合法样本；键集由 TS 强制等于协议的 4 支。 */
const EventSamples: Record<ChatStreamEvent['type'], ChatStreamEvent> = {
  end: { type: 'end' },
  error: { payload: { code: 'NETWORK', message: '断了' }, type: 'error' },
  notice: { kind: 'anything', payload: { whatever: true }, type: 'notice' },
  state: { payload: { kind: 'done' }, type: 'state' },
}

/** 每个 runtime kind 的最小合法样本；键集由协议类型约束并由协议常量遍历核对。 */
const StateSamples: Record<StreamStatePayload['kind'], StreamStatePayload> = {
  aborted: { kind: 'aborted', message: '用户停止' },
  'awaiting-confirmation': {
    confirmationMessage: '要执行吗？',
    executionId: 'e1',
    kind: 'awaiting-confirmation',
  },
  'awaiting-input': { executionId: 'e1', kind: 'awaiting-input', question: '叫什么？' },
  'context-usage-estimate': {
    contextWindow: 8192,
    estimatedTokens: 10,
    kind: 'context-usage-estimate',
    model: 'm',
    percent: 1,
    reservedOutputTokens: 0,
    timestamp: 1,
    turn: 1,
    usableContextWindow: 8192,
  },
  done: { kind: 'done' },
  verification: { kind: 'verification', completed: true, verified: false, checks: [] },
  error: { kind: 'error', message: '炸了' },
  'input-applied': { inputId: 'input-1', kind: 'input-applied' },
  phase: { kind: 'phase', teamPhase: 'planning' },
  reconnecting: { attempt: 1, kind: 'reconnecting' },
  'turn-end': { kind: 'turn-end', turn: 1 },
  'turn-start': { kind: 'turn-start', turn: 1 },
  'usage-telemetry': {
    confidence: 'high',
    inputTokens: 1,
    kind: 'usage-telemetry',
    model: 'm',
    outputTokens: 1,
    reasoningTokens: null,
    source: 'provider',
    timestamp: 1,
    totalTokens: 2,
    turn: 1,
  },
}

void test('恢复日志的终态判断覆盖当前产品协议全部事件与状态', () => {
  for (const [type, event] of Object.entries(EventSamples)) {
    assert.equal(isTerminalStreamEvent(event), ['end', 'error', 'state'].includes(type), type)
  }
  for (const [kind, payload] of Object.entries(StateSamples)) {
    assert.equal(
      isTerminalStreamEvent({ type: 'state', payload }),
      (TERMINAL_STREAM_RUNTIME_STATE_KINDS as readonly string[]).includes(kind),
      kind
    )
  }
})

void test('4 支事件 case 各自可解析，且键集与协议联合逐支对齐', () => {
  const parsedTypes = new Set<string>()
  for (const [type, sample] of Object.entries(EventSamples)) {
    const parsed = ChatStreamEventSchema.safeParse(sample)
    assert.equal(
      parsed.success,
      true,
      `case ${type} 的样本被 wire schema 拒绝：${JSON.stringify(parsed.error?.issues)}`
    )
    parsedTypes.add(type)
  }

  // 样本表的类型约束与运行期分支数同时验证当前产品事件协议。
  assert.equal(parsedTypes.size, 4, `事件联合应当恰好 4 支，实际 ${parsedTypes.size} 支`)
})

void test('未登记的事件 type 被拒绝（闭集不是开放式透传）', () => {
  const parsed = ChatStreamEventSchema.safeParse({ payload: {}, type: 'not-a-real-case' })
  assert.equal(parsed.success, false, '不在闭集里的 type 必须被拒')
})

void test('state runtime kind 与协议常量逐支对齐', () => {
  for (const kind of ALL_STREAM_RUNTIME_STATE_KINDS) {
    const sample = StateSamples[kind]
    assert.ok(sample, `协议登记了 runtime kind ${kind}，但样本表里没有它`)
    const parsed = StreamStatePayloadSchema.safeParse(sample)
    assert.equal(
      parsed.success,
      true,
      `runtime kind ${kind} 的样本被拒绝：${JSON.stringify(parsed.error?.issues)}`
    )
  }

  assert.equal(
    Object.keys(StateSamples).length,
    ALL_STREAM_RUNTIME_STATE_KINDS.length,
    '样本表与协议常量的 kind 数目必须一致（多出来的说明协议删过一支）'
  )

  const rejected = StreamStatePayloadSchema.safeParse({ kind: 'invented-kind' })
  assert.equal(rejected.success, false, '未登记的 runtime kind 必须被拒')
})

/** 仅校验判别字段的三支状态；其余分支必须由逐字段 schema 受理。 */
const OpaqueStateKinds = [
  'usage-telemetry',
  'context-usage-estimate',
  'awaiting-confirmation',
] as const

void test('两种校验深度的状态分支合起来完整覆盖协议闭集', () => {
  const opaque = new Set<string>(OpaqueStateKinds)
  let checked = 0
  for (const kind of ALL_STREAM_RUNTIME_STATE_KINDS) {
    const sample = StateSamples[kind]
    const byChecked = StreamStateCheckedPayloadSchema.safeParse(sample)
    if (opaque.has(kind)) {
      assert.equal(
        byChecked.success,
        false,
        `${kind} 走第 2 档（z.custom），判别联合不该收它——收了说明那一支被悄悄深写过`
      )
      continue
    }
    assert.equal(
      byChecked.success,
      true,
      `第 1 档的 ${kind} 必须由判别联合直接受理：${JSON.stringify(byChecked.error?.issues)}`
    )
    checked += 1
  }

  assert.equal(
    checked + opaque.size,
    ALL_STREAM_RUNTIME_STATE_KINDS.length,
    '两类分支的并集必须完整覆盖协议状态'
  )
})

void test('完整 union 接收每一个协议状态', () => {
  for (const kind of ALL_STREAM_RUNTIME_STATE_KINDS) {
    const parsed = StreamStatePayloadSchema.safeParse(StateSamples[kind])
    assert.equal(parsed.success, true, `协议状态 ${kind} 被完整 union 拒绝`)
  }
})

void test('判别联合将校验错误定位到对应分支字段', () => {
  // 按 kind 只校验 done 分支。
  const wrongField = StreamStateCheckedPayloadSchema.safeParse({ kind: 'done', message: 42 })
  assert.equal(wrongField.success, false, 'done 的 message 不是字符串，必须被拒')
  assert.equal(
    wrongField.error?.issues.length,
    1,
    `判别联合按 kind 挑中唯一一支，只该有一条抱怨：${JSON.stringify(wrongField.error?.issues)}`
  )
  assert.deepEqual(
    wrongField.error?.issues[0]?.path,
    ['message'],
    '错误要落在那一支的那一格上，这正是 union 给不出来的东西'
  )

  // 未登记的判别值直接定位到 kind 字段。
  const wrongKind = StreamStateCheckedPayloadSchema.safeParse({ kind: 'invented-kind' })
  assert.equal(wrongKind.success, false, '未登记的 kind 必须被判别联合拒')
  assert.deepEqual(wrongKind.error?.issues[0]?.path, ['kind'], '判别不中的错误落在判别字段上')
})

void test('完成状态带上的目标状态逐字段校验', () => {
  const done = { kind: 'done', goalStatus: 'complete' }
  assert.equal(StreamStateCheckedPayloadSchema.safeParse(done).success, true)
  assert.equal(
    StreamStateCheckedPayloadSchema.safeParse({ ...done, goalStatus: 'finished' }).success,
    false
  )
})

void test('delivery records preserve requirement, artifact and proof identities through recovery validation', () => {
  const payload: StreamStatePayload = {
    kind: 'verification',
    completed: true,
    verified: true,
    scope: 'release',
    checkedAt: '2026-10-07T12:00:00.000Z',
    checks: [
      {
        id: 'example',
        label: 'Runnable example',
        status: 'passed',
        complete: true,
        requirement: {
          id: 'example',
          label: 'Runnable example',
          artifacts: ['examples/demo.mjs'],
          sourceRefs: [{ sessionId: 'session', id: 'user-request' }],
        },
        artifacts: [
          { identity: 'examples/demo.mjs', contentHash: 'actual-digest', revision: 'v2' },
        ],
        evidenceRefs: [{ sessionId: 'session', id: 'test-output' }],
        proofRef: { sessionId: 'session', id: 'verification-proof' },
        applicability: 'current',
        scope: 'example behavior',
        checkedAt: '2026-10-07T12:00:00.000Z',
        verifierId: 'example-runner',
        verifierVersion: '2',
      },
    ],
  }
  const item = { kind: 'event', sequence: 10, event: { type: 'state', payload } }
  assert.deepEqual(readRecoveryItem(item), item)
  const badArtifact = structuredClone(payload)
  Object.assign(badArtifact.checks[0].artifacts![0], { contentHash: 17 })
  assert.equal(StreamStateCheckedPayloadSchema.safeParse(badArtifact).success, false)
  const missingSource = structuredClone(payload)
  Object.assign(missingSource.checks[0].requirement!, { sourceRefs: [] })
  assert.equal(StreamStateCheckedPayloadSchema.safeParse(missingSource).success, false)
})

void test('输入消费回执保留输入身份，并拒绝缺失或错误的身份字段', () => {
  const event = { payload: StateSamples['input-applied'], type: 'state' }
  assert.deepEqual(ChatStreamEventSchema.parse(event), event)
  for (const payload of [{ kind: 'input-applied' }, { inputId: 42, kind: 'input-applied' }]) {
    assert.equal(ChatStreamEventSchema.safeParse({ payload, type: 'state' }).success, false)
  }
})

void test('读回恢复日志：旧版本的条目只占序号，这一版的事件照闭集校验', () => {
  const end = { kind: 'event', sequence: 3, event: { type: 'end' } }
  assert.deepEqual(readRecoveryItem(end), end)
  // 旧版本的正文增量、这一版不再产生的事件类型与运行状态，一律读成 retired。
  for (const raw of [
    { kind: 'delta', sequence: 1, text: 'Hello' },
    { kind: 'retired', sequence: 1 },
    { kind: 'event', sequence: 1, event: { type: 'reasoning', payload: { id: 'r', text: '想' } } },
    { kind: 'event', sequence: 1, event: { type: 'debug', payload: { kind: 'assistant-raw' } } },
    {
      kind: 'event',
      sequence: 1,
      event: { type: 'state', payload: { kind: 'retrying-turn', turn: 1, attempt: 1 } },
    },
  ])
    assert.deepEqual(readRecoveryItem(raw), { kind: 'retired', sequence: 1 }, JSON.stringify(raw))
  // 这一版认得的事件校验不过、缺序号或形状不对，都是损坏。
  for (const raw of [
    {
      kind: 'event',
      sequence: 1,
      event: { type: 'state', payload: { kind: 'done', message: 42 } },
    },
    { kind: 'event', sequence: 1, event: { type: 'error', payload: {} } },
    { kind: 'event', sequence: 1, event: { payload: {} } },
    { kind: 'delta', text: 'Hello' },
    { kind: 'event', sequence: 1.5, event: { type: 'end' } },
    { kind: 'unknown', sequence: 1 },
    'not-an-object',
  ])
    assert.equal(readRecoveryItem(raw), null, JSON.stringify(raw))
})
