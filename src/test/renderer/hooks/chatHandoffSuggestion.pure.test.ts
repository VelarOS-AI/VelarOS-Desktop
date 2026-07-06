/**
 * @test-meta
 * title: 会话转交降级判定
 * summary: 渲染层 · hooks：压缩收益衰减（压不下去 + 压缩变频繁）才判定转交，并覆盖冷却重播。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  appendHandoffRunwaySample,
  buildHandoffTranscript,
  isHandoffRunwayShrinking,
  resolveHandoffDegradationSignal,
  shouldArmHandoffSuggestion,
} from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/handoffSuggestion.pure'
import type { ChatSessionHandoffSuggestionState } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'

function handoff(
  overrides: Partial<ChatSessionHandoffSuggestionState> = {}
): ChatSessionHandoffSuggestionState {
  return {
    status: 'idle',
    compactionGenerations: 0,
    lastCompactionSourceCount: null,
    runwaySamples: [],
    snoozedAtGenerations: null,
    snoozedAtMessageCount: null,
    armedCardId: null,
    handedOffToFolderId: null,
    updatedAt: 0,
    ...overrides,
  }
}

test('runway 样本：首次压缩只记基线，后续记两代之间新增消息数', () => {
  assert.deepEqual(appendHandoffRunwaySample([], null, 40), [])
  assert.deepEqual(appendHandoffRunwaySample([], 40, 100), [60])
  assert.deepEqual(appendHandoffRunwaySample([60], 100, 130), [60, 30])
})

test('runway 收缩：最新明显小于此前最大才算收缩', () => {
  assert.equal(isHandoffRunwayShrinking([60, 30]), true)
  assert.equal(isHandoffRunwayShrinking([60, 55]), false) // 未跌破 0.75 阈值
  assert.equal(isHandoffRunwayShrinking([30]), false) // 样本不足
})

test('降级判定：压不下去 + 压缩变频繁 同时成立才 degraded', () => {
  const shrinking = handoff({ compactionGenerations: 3, runwaySamples: [80, 30] })
  assert.equal(resolveHandoffDegradationSignal(shrinking, 74).degraded, true)

  // 压回去了（用量低于阈值）→ 不降级
  assert.equal(resolveHandoffDegradationSignal(shrinking, 55).degraded, false)

  // runway 稳定 → 不降级
  const stable = handoff({ compactionGenerations: 3, runwaySamples: [80, 78] })
  assert.equal(resolveHandoffDegradationSignal(stable, 90).degraded, false)

  // 代数不足 → 不降级
  const few = handoff({ compactionGenerations: 1, runwaySamples: [] })
  assert.equal(resolveHandoffDegradationSignal(few, 95).degraded, false)
})

test('布防：idle 降级即布防；armed/handed-off 不重复布防', () => {
  const degraded = resolveHandoffDegradationSignal(
    handoff({ compactionGenerations: 3, runwaySamples: [80, 30] }),
    80
  )
  assert.equal(shouldArmHandoffSuggestion(handoff(), degraded), true)
  assert.equal(shouldArmHandoffSuggestion(handoff({ status: 'armed' }), degraded), false)
  assert.equal(shouldArmHandoffSuggestion(handoff({ status: 'handed-off' }), degraded), false)
  // 未降级不布防
  const ok = resolveHandoffDegradationSignal(handoff(), 20)
  assert.equal(shouldArmHandoffSuggestion(handoff(), ok), false)
})

test('冷却重播：snoozed 需再累积一代压缩且仍降级才重弹', () => {
  const snoozed = handoff({
    status: 'snoozed',
    compactionGenerations: 3,
    runwaySamples: [80, 30],
    snoozedAtGenerations: 3,
  })
  // 同一代：不重弹
  assert.equal(
    shouldArmHandoffSuggestion(snoozed, resolveHandoffDegradationSignal(snoozed, 80)),
    false
  )
  // 又压了一代：重弹
  const advanced = { ...snoozed, compactionGenerations: 4, runwaySamples: [80, 30, 12] }
  assert.equal(
    shouldArmHandoffSuggestion(advanced, resolveHandoffDegradationSignal(advanced, 80)),
    true
  )
})

test('转交对话稿：只取可见文本、丢弃 thinking，超长保留尾部', () => {
  const messages = [
    { id: 'u1', role: 'user' as const, blocks: [{ type: 'text' as const, text: '开头' }], timestamp: 1 },
    {
      id: 'a1',
      role: 'assistant' as const,
      blocks: [
        { type: 'thinking' as const, text: '内部推理不要' },
        { type: 'text' as const, text: '回复' },
      ],
      timestamp: 2,
    },
  ]
  const transcript = buildHandoffTranscript(messages, 10_000)
  assert.equal(transcript.includes('内部推理不要'), false)
  assert.equal(transcript.includes('User: 开头'), true)
  assert.equal(transcript.includes('Assistant: 回复'), true)

  const long = buildHandoffTranscript(messages, 5)
  assert.equal(long.length, 5)
})
