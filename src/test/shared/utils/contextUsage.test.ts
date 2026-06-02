/**
 * @test-meta
 * title: 工具函数模块
 * summary: 共享 · 工具函数：验证本模块的核心行为与回归场景。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  ContextUsageCompactionPercent,
  estimateContextUsage,
} from '../../../shared/utils/contextUsage'

function estimateWithOldHeuristic(systemPrompt: string, history: unknown): number {
  return Math.ceil(
    JSON.stringify({
      systemPrompt,
      history,
    }).length / 4,
  )
}

test('estimateContextUsage counts Chinese text more conservatively than char-length heuristics', () => {
  const history = [
    {
      role: 'user',
      content:
        '这是一个中文上下文测试，用来验证新的 token 估算是否比旧的长度除以四更接近真实情况。'.repeat(8),
    },
  ]

  const usage = estimateContextUsage('gpt-5.4', '', history)
  const oldEstimate = estimateWithOldHeuristic('', history)

  assert.ok(usage.estimatedTokens > oldEstimate * 2)
})

test('estimateContextUsage treats JSON-heavy tool output more conservatively than char-length heuristics', () => {
  const jsonPayload = JSON.stringify({
    files: Array.from({ length: 12 }, (_, index) => ({
      path: `src/module-${index}.ts`,
      status: 'modified',
      lines: 120 + index,
    })),
    command: 'bun run scripts:run typecheck:node',
    ok: true,
  })

  const history = [
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'velaros_workspace_read',
          output: {
            type: 'text',
            value: jsonPayload,
          },
        },
      ],
    },
  ]

  const usage = estimateContextUsage('gpt-5.4', '', history)
  const oldEstimate = estimateWithOldHeuristic('', history)

  assert.ok(usage.estimatedTokens > oldEstimate)
})

test('estimateContextUsage keeps raw payload pressure separate from the overall token percent', () => {
  const history = [
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'velaros_workspace_read',
          output: {
            type: 'text',
            value: JSON.stringify({
              files: Array.from({ length: 80 }, (_, index) => ({
                path: `/tmp/generated-${index}.json`,
                content: 'x'.repeat(5_000),
              })),
            }),
          },
        },
      ],
    },
  ]

  const usage = estimateContextUsage('claude-sonnet-4-6', '', history, {
    contextWindow: 1_000_000,
  })

  assert.ok(usage.tokenPercent < 75)
  assert.ok(usage.payloadPercent >= 75)
  assert.equal(usage.percent, usage.tokenPercent)
})

test('context usage auto compaction threshold is 80 percent', () => {
  assert.equal(ContextUsageCompactionPercent, 80)
})

test('estimateContextUsage keeps usable window equal to context window when no budget tuning is given', () => {
  const history = [{ role: 'user', content: 'x'.repeat(2_000) }]
  const usage = estimateContextUsage('gpt-5.4', '', history, { contextWindow: 100_000 })

  assert.equal(usage.usableContextWindow, 100_000)
  assert.equal(usage.reservedOutputTokens, 0)
  assert.equal(usage.percent, usage.tokenPercent)
})

test('estimateContextUsage measures percent against the usable window when output is reserved', () => {
  const history = [{ role: 'user', content: 'x'.repeat(4_000) }]
  const base = estimateContextUsage('gpt-5.4', '', history, { contextWindow: 100_000 })
  const reserved = estimateContextUsage('gpt-5.4', '', history, {
    contextWindow: 100_000,
    reservedOutputTokens: 20_000,
    safetyMarginPercent: 10,
  })

  // floor(100000 * 0.9) - 20000 = 70000
  assert.equal(reserved.usableContextWindow, 70_000)
  assert.equal(reserved.reservedOutputTokens, 20_000)
  assert.equal(reserved.estimatedTokens, base.estimatedTokens)
  // 同样的内容、更小的可用窗口 → 占用百分比更高，会更早触发压缩。
  assert.ok(reserved.tokenPercent > base.tokenPercent)
})

test('estimateContextUsage applies the MMU calibration factor to estimated tokens', () => {
  const history = [{ role: 'user', content: 'x'.repeat(4_000) }]
  const base = estimateContextUsage('gpt-5.4', '', history, { contextWindow: 100_000 })
  const calibrated = estimateContextUsage('gpt-5.4', '', history, {
    contextWindow: 100_000,
    calibrationFactor: 2,
  })

  assert.ok(calibrated.estimatedTokens > base.estimatedTokens)
  assert.ok(calibrated.estimatedTokens >= base.estimatedTokens * 2 - 1)
})

test('estimateContextUsage adds multimodal overhead without counting raw base64 payload size', () => {
  const textOnlyHistory = [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: '看一下这张图里有没有编译错误',
        },
      ],
    },
  ]
  const imageHistory = [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: '看一下这张图里有没有编译错误',
        },
        {
          type: 'image',
          image: 'a'.repeat(120_000),
          mediaType: 'image/png',
        },
      ],
    },
  ]

  const textUsage = estimateContextUsage('gpt-5.4', '', textOnlyHistory)
  const imageUsage = estimateContextUsage('gpt-5.4', '', imageHistory)

  assert.ok(imageUsage.estimatedTokens > textUsage.estimatedTokens)
  assert.ok(imageUsage.estimatedTokens < 200)
})
