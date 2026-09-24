import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  buildChatContextUsageSnapshot,
  resolveChatContextUsageTone,
} from '../../../../../../src/renderer/src/utils/chat/chatContextUsage.utils'

void test('context indicator reflects available capacity without an early compaction state', () => {
  assert.equal(resolveChatContextUsageTone(50), 'safe')
  assert.equal(resolveChatContextUsageTone(80), 'safe')
  assert.equal(resolveChatContextUsageTone(89.9), 'safe')
  assert.equal(resolveChatContextUsageTone(99), 'warning')
  assert.equal(resolveChatContextUsageTone(100), 'warning')
  assert.equal(resolveChatContextUsageTone(100.1), 'danger')
})

void test('the indicator reads the latest runtime estimate', () => {
  const usage = buildChatContextUsageSnapshot({
    timestamp: 100,
    turn: 3,
    model: 'test-model',
    estimatedTokens: 8000,
    estimatedChars: 0,
    contextWindow: 12000,
    usableContextWindow: 10000,
    reservedOutputTokens: 2000,
    tokenPercent: 80,
    payloadPercent: 0,
    percent: 80,
    source: 'provider-usage',
    pressureKind: 'none',
    ledger: [],
  })
  assert.equal(usage?.estimatedTokens, 8000)
  assert.equal(usage?.usableContextWindow, 10000)
  assert.equal(usage?.reservedOutputTokens, 2000)
  assert.equal(usage?.percent, 80)
  assert.equal(usage?.model, 'test-model')
})

void test('no runtime estimate hides the indicator', () => {
  assert.equal(buildChatContextUsageSnapshot(null), null)
})
