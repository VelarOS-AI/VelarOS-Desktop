/**
 * @test-meta
 * title: Provider Request Reclaim
 * summary: 主进程 · Agent：验证 compiler reclaim 阶梯可在超预算时继续回收直至 okToSend 或耗尽。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { ProviderRequestCompiler } from '@velaros/agent-runtime'

test('ProviderRequestCompiler.compileWithReclaim rewrites oversized history before send gate', () => {
  const compiler = new ProviderRequestCompiler()
  const messages: ModelMessage[] = [
    { role: 'user', content: 'x'.repeat(20_000) },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          input: { query: 'large' },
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
          output: { type: 'text', value: `{"rows":"${'y'.repeat(12_000)}"}` },
        },
      ],
    },
  ]

  const blocked = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages,
    contextWindow: 1_000,
    reservedOutputTokens: 0,
    safetyMarginPercent: 0,
  })
  assert.equal(blocked.decision.okToSend, false)

  const reclaimed = compiler.compileWithReclaim({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages,
    contextWindow: 1_000,
    reservedOutputTokens: 0,
    safetyMarginPercent: 0,
    toolPayloadReferenceBudgetChars: 8_000,
  })

  assert.ok((reclaimed.reclaimAttempts ?? 0) > 0)
  assert.ok(reclaimed.messages !== messages)
})

test('ProviderRequestCompiler.compileWithReclaim preserves okToSend requests unchanged', () => {
  const compiler = new ProviderRequestCompiler()
  const messages: ModelMessage[] = [{ role: 'user', content: 'hello' }]

  const result = compiler.compileWithReclaim({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages,
    contextWindow: 100_000,
  })

  assert.equal(result.decision.okToSend, true)
  assert.equal(result.reclaimAttempts ?? 0, 0)
  assert.deepEqual(result.messages, messages)
})
