import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatStreamEvent, StreamStatePayload } from '@velaros-ai/agent/protocol'
import { ALL_STREAM_RUNTIME_STATE_KINDS } from '@velaros-ai/agent/protocol'

import {
  ChatStreamDeltaEnvelopeSchema,
  ChatStreamEventEnvelopeSchema,
  ChatStreamEventSchema,
  ChatStreamSnapshotSchema,
  StreamStateCheckedPayloadSchema,
  StreamStatePayloadSchema,
} from '../../../../packages/ipc/src/chatStreamEventSchemas'

/**
 * `ChatStreamEvent` wire 权威的契约测试（0003 规格裁决 2）。
 *
 * 裁决 2 承诺两件事：**TS 类型单源约束 zod 形状**，以及**生成器由此产出 11-case 判别联合**。
 * 前一件由 `z.ZodType<T>` 的标注在编译期兜住（schema 漂离协议就编译不过），后一件需要一条
 * 运行期断言——本文件就是那条。
 *
 * ## 两处闭集靠编译期而不是靠人抄
 *  - 事件 `type` 的 11 支：样本表声明成 `Record<ChatStreamEvent['type'], unknown>`。协议加一支
 *    case，这张表就少一个键，**当场编译失败**——而不是等到某天壳收到一个自己不认识的 type。
 *  - `state.kind` 的 12 支：直接遍历协议导出的 `ALL_STREAM_RUNTIME_STATE_KINDS`。
 *
 * 换句话说：这个文件不维护第二份清单，它只是把协议自己的清单跑一遍。
 *
 * ## P2a-1 之后多守一件事：12 = 9 + 3 这条划分
 * `state` 的十二支现在分住两处——九支在 `StreamStateCheckedPayloadSchema`（真判别联合，生成器
 * 由它产出壳侧的判别类型），三支在文件内部那支 kind-pinned union。**受理面必须逐值不变**，
 * 否则这次拆分就悄悄改了 wire 契约。下面三条测试分别守：划分是完备的、整支 union 的受理面
 * 没变、以及拆分换来的那件事（失败消息点名到支）真的兑现了。
 */

/** 每一支 case 的最小合法样本；键集由 TS 强制等于协议的 11 支。 */
const EventSamples: Record<ChatStreamEvent['type'], ChatStreamEvent> = {
  debug: { payload: { content: {}, kind: 'assistant-raw', turn: 1 }, type: 'debug' },
  end: { type: 'end' },
  error: { payload: { code: 'NETWORK', message: '断了' }, type: 'error' },
  notice: { kind: 'anything', payload: { whatever: true }, type: 'notice' },
  reasoning: { payload: { id: 'inline-think', text: '想一下' }, type: 'reasoning' },
  state: { payload: { kind: 'done' }, type: 'state' },
  'tool-call': {
    payload: { args: { path: 'a.ts' }, toolCallId: 'c1', toolName: 'read_file' },
    type: 'tool-call',
  },
  'tool-metadata': { payload: { title: '读文件', toolCallId: 'c1' }, type: 'tool-metadata' },
  'tool-progress': { payload: { chunk: '...', toolCallId: 'c1' }, type: 'tool-progress' },
  'tool-result': { payload: { result: { ok: true }, toolCallId: 'c1' }, type: 'tool-result' },
  'worker-thread': {
    payload: {
      event: 'started',
      kind: 'worker-thread',
      threadId: 't1',
      timestamp: 1,
      title: '子任务',
    },
    type: 'worker-thread',
  },
}

/** `state` 的 12 支 runtime kind 的最小合法样本；键集由协议的常量遍历核对。 */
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
    estimatedChars: 40,
    estimatedTokens: 10,
    kind: 'context-usage-estimate',
    ledger: [],
    model: 'm',
    payloadPercent: 0,
    percent: 1,
    pressureKind: 'none',
    reservedOutputTokens: 0,
    source: 'provider-request-compiler',
    timestamp: 1,
    tokenPercent: 1,
    turn: 1,
    usableContextWindow: 8192,
  },
  done: { kind: 'done' },
  error: { kind: 'error', message: '炸了' },
  phase: { kind: 'phase', teamPhase: 'planning' },
  reconnecting: { attempt: 1, kind: 'reconnecting' },
  'retrying-turn': { attempt: 1, kind: 'retrying-turn', turn: 2 },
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

test('11 支事件 case 各自可解析，且键集与协议联合逐支对齐', () => {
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

  // 11 是裁决 2 明写的数字（「生成器由此产出 Vel 侧 11-case 判别联合」）。
  // 这条断言与上面那张表的类型约束是两道门：表保证「不漏」，这里保证「数目没有悄悄变」。
  assert.equal(parsedTypes.size, 11, `事件联合应当恰好 11 支，实际 ${parsedTypes.size} 支`)
})

test('未登记的事件 type 被拒绝（闭集不是开放式透传）', () => {
  const parsed = ChatStreamEventSchema.safeParse({ payload: {}, type: 'not-a-real-case' })
  assert.equal(parsed.success, false, '不在闭集里的 type 必须被拒')
})

test('state 的 12 支 runtime kind 与协议常量逐支对齐', () => {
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

/**
 * 走第 2 档的三支 state kind（P2a-1）。
 *
 * 这张清单是本文件里**唯一**一份手写的 kind 名单，它的正确性不靠人盯：下面那条测试用它把
 * 协议的十二支切成两半，两半的数目、并集与「判别联合收不收」三件事互相咬合——名单错一个字，
 * 断言就红。
 */
const OpaqueStateKinds = [
  'usage-telemetry',
  'context-usage-estimate',
  'awaiting-confirmation',
] as const

test('state 的十二支按校验深度切成 9 + 3，两半合起来正好是协议的闭集', () => {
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

  // 9 是 P2a-1 裁决 a 明写的数字（「把能判别的九支拆成 z.discriminatedUnion」）。
  assert.equal(checked, 9, `判别联合应当恰好收九支，实际 ${checked} 支`)
  assert.equal(
    checked + opaque.size,
    ALL_STREAM_RUNTIME_STATE_KINDS.length,
    '两半的并集必须就是协议的十二支：漏掉的那一支在整支 union 上也无人受理'
  )
})

test('拆分不改受理面：整支 union 仍然一支不落地收下十二支', () => {
  for (const kind of ALL_STREAM_RUNTIME_STATE_KINDS) {
    const parsed = StreamStatePayloadSchema.safeParse(StateSamples[kind])
    assert.equal(parsed.success, true, `拆分后 ${kind} 被整支 union 拒了：不变量是受理面逐值不变`)
  }
})

test('判别联合让失败点名到支，而不是把九份错误堆在一起', () => {
  // 拆分前这一次 safeParse 会得到十二支各自的抱怨；现在按 kind 只挑中 done 那一支。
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

  // 判别不中时点名 kind 本身，并把九支的清单列给读者。
  const wrongKind = StreamStateCheckedPayloadSchema.safeParse({ kind: 'invented-kind' })
  assert.equal(wrongKind.success, false, '不在九支里的 kind 必须被判别联合拒')
  assert.deepEqual(wrongKind.error?.issues[0]?.path, ['kind'], '判别不中的错误落在判别字段上')
})

test('深层载荷停在判别字段：kind 对就收，kind 错就拒', () => {
  // 第 2 档校验（见 schema 文件头）：`debug` 的三支 kind 是闭集，载荷深处交回协议类型。
  for (const kind of ['turn-context', 'assistant-raw', 'execution-graph']) {
    assert.equal(
      ChatStreamEventSchema.safeParse({ payload: { kind }, type: 'debug' }).success,
      true,
      `debug 的 kind ${kind} 应当被接收`
    )
  }
  assert.equal(
    ChatStreamEventSchema.safeParse({ payload: { kind: 'not-a-debug-kind' }, type: 'debug' })
      .success,
    false,
    'debug 载荷的 kind 不在闭集里时必须被拒'
  )
  assert.equal(
    ChatStreamEventSchema.safeParse({ payload: 'not-an-object', type: 'debug' }).success,
    false,
    'debug 载荷不是对象时必须被拒'
  )
})

test('信封必须带会话 id：壳按它路由，缺了就无处可去', () => {
  assert.equal(
    ChatStreamDeltaEnvelopeSchema.safeParse({ sequence: 1, sourceSessionId: 's', text: 'hi' })
      .success,
    true
  )
  assert.equal(
    ChatStreamDeltaEnvelopeSchema.safeParse({ sourceSessionId: '', text: 'hi' }).success,
    false,
    '空会话 id 与缺席同样无法路由'
  )
  assert.equal(
    ChatStreamEventEnvelopeSchema.safeParse({
      event: { type: 'end' },
      sequence: 3,
      sourceSessionId: 's',
    }).success,
    true
  )
  assert.equal(
    ChatStreamEventEnvelopeSchema.safeParse({
      event: { type: 'end' },
      sequence: 3,
    }).success,
    false,
    '缺 sourceSessionId 的事件信封必须被拒'
  )
})

test('快照条目与推送同形：delta / event 两支，各自带 sequence', () => {
  const parsed = ChatStreamSnapshotSchema.safeParse({
    isStreaming: false,
    items: [
      { kind: 'delta', sequence: 1, text: 'Hello' },
      { event: { payload: { kind: 'done' }, type: 'state' }, kind: 'event', sequence: 2 },
    ],
    latestSequence: 2,
    sourceSessionId: 's',
  })
  assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues))

  const missingSequence = ChatStreamSnapshotSchema.safeParse({
    isStreaming: false,
    items: [{ kind: 'delta', text: 'Hello' }],
    latestSequence: 1,
    sourceSessionId: 's',
  })
  assert.equal(
    missingSequence.success,
    false,
    '快照条目的 sequence 是重放游标的依据，不能缺席'
  )
})
