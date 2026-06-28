/**
 * @test-meta
 * title: 聊天上下文用量提示
 * summary: 渲染层 · 组件：上下文用量 tooltip 只展示标题和 Token 估算。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const IndicatorPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/ChatContextUsageIndicator.tsx'
)
const ChatContextPath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChat/chatContext.tsx'
)

test('context usage tooltip keeps only title and token estimate rows', () => {
  const source = readFileSync(IndicatorPath, 'utf8')

  assert.match(source, /topBar\.contextUsageEstimate/u)
  assert.match(source, /topBar\.contextTokenEstimate/u)
  assert.doesNotMatch(source, /topBar\.contextUsageThresholds/u)
  assert.doesNotMatch(source, /tooltipZoneList|tooltipZoneRow|zoneBreakdownLabel/u)
  assert.doesNotMatch(source, /sessionCostLabel|sessionCostTitle/u)
})

test('renderer chat actions do not expose manual context compaction', () => {
  const source = readFileSync(ChatContextPath, 'utf8')

  assert.doesNotMatch(source, /requestContextCompaction/u)
})
