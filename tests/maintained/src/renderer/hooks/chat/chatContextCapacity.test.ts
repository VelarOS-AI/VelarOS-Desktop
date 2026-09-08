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

void test('compiled request usage wins over a later debug receipt timestamp', () => {
  const usage = buildChatContextUsageSnapshot({
    messages: [],
    includeEmpty: true,
    selectedModel: 'test-model',
    turnContexts: [
      {
        timestamp: 200,
        systemPrompt: '',
        messages: [],
        allowedTools: [],
        enabledToolCategories: [],
      },
    ] as never,
    lastRuntimeEstimate: {
      timestamp: 100,
      model: 'test-model',
      estimatedTokens: 8000,
      estimatedChars: 32000,
      contextWindow: 12000,
      usableContextWindow: 10000,
      reservedOutputTokens: 1520,
      tokenPercent: 80,
      payloadPercent: 6.4,
      percent: 80,
      mediaTokenCoverage: 'none',
      mediaPartCount: 0,
    } as never,
  })
  assert.equal(usage?.estimatedTokens, 8000)
  assert.equal(usage?.usableContextWindow, 10000)
  assert.equal(usage?.reservedOutputTokens, 1520)
  assert.equal(usage?.percent, 80)
  assert.equal(usage?.isEarlyEstimate, false)
})

void test('debug-only context remains an early estimate', () => {
  const usage = buildChatContextUsageSnapshot({
    messages: [],
    includeEmpty: true,
    selectedModel: 'test-model',
    turnContexts: [
      {
        timestamp: 200,
        systemPrompt: '',
        messages: [],
        allowedTools: [],
        enabledToolCategories: [],
      },
    ] as never,
  })
  assert.equal(usage?.isEarlyEstimate, true)
})
