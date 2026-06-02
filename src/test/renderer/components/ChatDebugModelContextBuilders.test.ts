/**
 * @test-meta
 * title: 聊天调试模型上下文构建器
 * summary: 渲染层 · 调试面板：验证 provider 请求账本展示模型的聚合逻辑。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildProviderRequestLedgerDetails } from '../../../renderer/src/components/debug/builders/ChatDebugModelContextBuilders'

test('buildProviderRequestLedgerDetails groups compiler ledger entries by memory zone', () => {
  const details = buildProviderRequestLedgerDetails({
    turn: 2,
    model: 'ultra',
    estimatedTokens: 147_644,
    estimatedChars: 590_576,
    contextWindow: 200_000,
    usableContextWindow: 180_000,
    reservedOutputTokens: 20_000,
    tokenPercent: 82.02,
    payloadPercent: 0,
    percent: 82.02,
    source: 'provider-request-compiler',
    pressureKind: 'mixed',
    timestamp: 123,
    ledger: [
      {
        id: 'message:1',
        zone: 'recent-turns',
        chars: 400_000,
        estimatedTokens: 100_000,
        action: 'inline',
        reason: 'recent user message',
      },
      {
        id: 'tool:1',
        zone: 'tool-payloads',
        chars: 80_000,
        estimatedTokens: 20_000,
        action: 'reference',
        reason: 'tool result payload stored by content-addressed ref',
        ref: 'ctx-payload:session:h',
      },
      {
        id: 'message:2',
        zone: 'recent-turns',
        chars: 40_000,
        estimatedTokens: 10_000,
        action: 'inline',
        reason: 'recent assistant message',
      },
    ],
  })

  assert.ok(details)
  assert.equal(details.turn, 2)
  assert.equal(details.pressureKind, 'mixed')
  assert.equal(details.zoneTotals[0]?.zone, 'recent-turns')
  assert.equal(details.zoneTotals[0]?.estimatedTokens, 110_000)
  assert.equal(details.zoneTotals[0]?.entries, 2)
  assert.equal(details.zoneTotals[1]?.zone, 'tool-payloads')
  assert.equal(details.topLedgerEntries[0]?.id, 'message:1')
  assert.equal(details.topLedgerEntries[1]?.id, 'tool:1')
})
