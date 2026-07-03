/**
 * @test-meta
 * title: Context attention sticky routing
 * summary: 主进程 · Agent：验证注意力路由默认 active、跨回合粘滞保持降级、显式提及解除粘滞、会话级回放落盘。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { afterEach, test } from 'bun:test'

import {
  type ContextAttentionBlockOutcome,
  type ContextAttentionReplayRecord,
  ContextAttentionRouter,
  ContextMemoryOS,
  ProviderRequestCompiler,
  readContextAttentionSessionActions,
  readContextAttentionSessionOutcomes,
  recordContextAttentionRecallOutcome,
  resetContextAttentionSessionRuntimeForTests,
  setContextAttentionReplayRecorderFactory,
} from '@velaros/agent-runtime'

afterEach(() => {
  resetContextAttentionSessionRuntimeForTests()
})

function buildOldToolPayloadMessages(payload: string, query: string): ModelMessage[] {
  return [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          input: { query: 'older evidence' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          output: { type: 'text', value: payload },
        },
      ],
    },
    { role: 'assistant', content: 'I inspected older evidence.' },
    { role: 'user', content: query },
  ]
}

function routeMessages(
  messages: ModelMessage[],
  previousActionsByBlockId?: ReadonlyMap<string, 'handle' | 'summarize'>,
  blockOutcomes?: ReadonlyMap<string, ContextAttentionBlockOutcome>
) {
  const classified = new ContextMemoryOS().classify({ systemPrompt: 'system', messages })
  return new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    previousActionsByBlockId,
    blockOutcomes,
  })
}

function buildBlockOutcome(
  blockId: string,
  patch: Partial<ContextAttentionBlockOutcome>
): ContextAttentionBlockOutcome {
  return {
    blockId,
    lastAction: 'handle',
    recallCount: 0,
    missingContextCount: 0,
    verificationPasses: 0,
    verificationFailures: 0,
    manualPins: 0,
    manualUnpins: 0,
    retainedUtility: 0,
    lastUpdatedAt: Date.now(),
    ...patch,
  }
}

test('ContextAttentionRouter keeps previously handled payloads folded across turns', () => {
  // 短 payload（低于 handle 长度阈值），本轮策略会 inline；粘滞应保持上一轮的 handle。
  const messages = buildOldToolPayloadMessages(
    'short older evidence\n'.repeat(30),
    'continue with the current fix'
  )

  const freshRoute = routeMessages(messages)
  const freshDecision = freshRoute.trace.find((entry) => entry.target === 'message:1')
  assert.ok(freshDecision)
  assert.equal(freshDecision.action, 'inline')

  const stickyRoute = routeMessages(messages, new Map([['message:1', 'handle']]))
  const stickyDecision = stickyRoute.trace.find((entry) => entry.target === 'message:1')
  assert.ok(stickyDecision)
  assert.equal(stickyDecision.action, 'handle')
  assert.match(stickyDecision.reason, /sticky downgrade/u)

  const toolMessage = stickyRoute.messages[1]
  assert.equal(toolMessage?.role, 'tool')
  const toolResult = (toolMessage?.content as any[])[0]
  assert.ok(String(toolResult.output.value).includes('"__contextRef"'))
})

test('ContextAttentionRouter releases sticky downgrade when the block is explicitly mentioned', () => {
  const messages = buildOldToolPayloadMessages(
    'velarindexmap older evidence\n'.repeat(30),
    'now inspect velarindexmap details again'
  )

  const stickyRoute = routeMessages(messages, new Map([['message:1', 'handle']]))
  const decision = stickyRoute.trace.find((entry) => entry.target === 'message:1')
  assert.ok(decision)
  assert.equal(decision.action, 'inline')
})

test('ContextAttentionRouter keeps recall-thrashed and unrecoverable blocks inline', () => {
  // 长旧 payload：默认路由会 handle。
  const messages = buildOldToolPayloadMessages(
    'x'.repeat(2_400),
    'continue with the current fix'
  )

  const freshRoute = routeMessages(messages)
  assert.equal(freshRoute.trace.find((entry) => entry.target === 'message:1')?.action, 'handle')

  const thrashRoute = routeMessages(
    messages,
    undefined,
    new Map([['message:1', buildBlockOutcome('message:1', { recallCount: 2 })]])
  )
  const thrashDecision = thrashRoute.trace.find((entry) => entry.target === 'message:1')
  assert.equal(thrashDecision?.action, 'inline')
  assert.match(thrashDecision!.reason, /recall thrash/u)

  const missingRoute = routeMessages(
    messages,
    undefined,
    new Map([['message:1', buildBlockOutcome('message:1', { missingContextCount: 1 })]])
  )
  const missingDecision = missingRoute.trace.find((entry) => entry.target === 'message:1')
  assert.equal(missingDecision?.action, 'inline')
  assert.match(missingDecision!.reason, /missing-context/u)

  // 单次召回不改变路由：召回结果已在历史里，旧块保持折叠。
  const singleRecallRoute = routeMessages(
    messages,
    undefined,
    new Map([['message:1', buildBlockOutcome('message:1', { recallCount: 1 })]])
  )
  assert.equal(
    singleRecallRoute.trace.find((entry) => entry.target === 'message:1')?.action,
    'handle'
  )
})

test('recall outcome signals feed back into the next compile for the same session', () => {
  const compiler = new ProviderRequestCompiler()
  const messages = buildOldToolPayloadMessages(
    'x'.repeat(2_400),
    'continue with the current request'
  )
  const compileOnce = () =>
    compiler.compile({
      model: 'unknown-model',
      systemPrompt: 'system',
      sessionId: 'outcome-session',
      messages,
      contextWindow: 100_000,
    })

  // 第一轮：折叠 message:1，同时登记 toolCallId → blockId 归因。
  const first = compileOnce()
  assert.equal(
    (first as any).attentionTrace?.find((entry: any) => entry.target === 'message:1')?.action,
    'handle'
  )

  // 折叠句柄指引模型 ref=call_1(tool-payload)；readToolPayload 归一成 tool:call_1。
  assert.ok(
    recordContextAttentionRecallOutcome('outcome-session', { ref: 'tool:call_1', found: true })
  )
  assert.ok(recordContextAttentionRecallOutcome('outcome-session', { ref: 'call_1', found: true }))
  assert.equal(
    readContextAttentionSessionOutcomes('outcome-session')?.get('message:1')?.recallCount,
    2
  )
  // 无法归因的引用（payload-planner 等其它折叠机制）被忽略。
  assert.equal(
    recordContextAttentionRecallOutcome('outcome-session', {
      ref: 'ctx-payload:other:abc',
      found: true,
    }),
    null
  )

  // 第二轮：召回抖动信号让该块回到 inline，粘滞也被覆盖。
  const second = compileOnce()
  const secondDecision = (second as any).attentionTrace?.find(
    (entry: any) => entry.target === 'message:1'
  )
  assert.equal(secondDecision?.action, 'inline')
  assert.match(secondDecision.reason, /recall thrash/u)
})

test('ProviderRequestCompiler routes by default, remembers session actions, and persists replay records', () => {
  const replayRecordsBySession = new Map<string, ContextAttentionReplayRecord[]>()
  setContextAttentionReplayRecorderFactory((sessionId) => ({
    record: (record) => {
      const records = replayRecordsBySession.get(sessionId) ?? []
      records.push(record)
      replayRecordsBySession.set(sessionId, records)
    },
  }))

  const compiler = new ProviderRequestCompiler()
  const messages = buildOldToolPayloadMessages(
    'x'.repeat(2_400),
    'continue with the current request'
  )

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    sessionId: 'sticky-session',
    messages,
    contextWindow: 100_000,
  })

  const handleTrace = (result as any).attentionTrace?.find(
    (entry: any) => entry.target === 'message:1' && entry.action === 'handle'
  )
  assert.ok(handleTrace)

  const sessionActions = readContextAttentionSessionActions('sticky-session')
  assert.equal(sessionActions?.get('message:1'), 'handle')

  const records = replayRecordsBySession.get('sticky-session') ?? []
  assert.ok(records.length > 0)
  assert.equal(records[0]?.mode, 'active')
  assert.ok(records[0]?.decisions.some((decision) => decision.blockId === 'message:1'))
})
