/**
 * @test-meta
 * title: 聊天调试模型上下文构建器
 * summary: 渲染层 · 调试面板：验证 provider 请求账本展示模型的聚合逻辑。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildModelContextDownloadText,
  buildModelContextItems,
  buildProviderRequestLedgerDetails,
} from '../../../renderer/src/components/debug/builders/ChatDebugModelContextBuilders'
import type { ChatTurnContextSnapshot } from '../../../renderer/src/hooks/chat'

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
        zoneReservedTokens: 25_200,
        zoneLimitTokens: 57_600,
        zoneEffectiveLimitTokens: 160_000,
        zoneUsedTokens: 110_000,
        zoneOverBudgetTokens: 0,
        action: 'inline',
        reason: 'recent user message',
      },
      {
        id: 'tool:1',
        zone: 'tool-payloads',
        chars: 80_000,
        estimatedTokens: 20_000,
        zoneReservedTokens: 3_600,
        zoneLimitTokens: 32_400,
        zoneEffectiveLimitTokens: 140_000,
        zoneUsedTokens: 20_000,
        zoneOverBudgetTokens: 0,
        action: 'reference',
        reason: 'tool result payload stored by content-addressed ref',
        ref: 'ctx-payload:session:h',
      },
      {
        id: 'message:2',
        zone: 'recent-turns',
        chars: 40_000,
        estimatedTokens: 10_000,
        zoneReservedTokens: 25_200,
        zoneLimitTokens: 57_600,
        zoneEffectiveLimitTokens: 160_000,
        zoneUsedTokens: 110_000,
        zoneOverBudgetTokens: 0,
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
  assert.equal(details.zoneTotals[0]?.reservedTokens, 25_200)
  assert.equal(details.zoneTotals[0]?.limitTokens, 57_600)
  assert.equal(details.zoneTotals[0]?.effectiveLimitTokens, 160_000)
  assert.equal(details.zoneTotals[0]?.overBudgetTokens, 0)
  assert.equal(details.zoneTotals[0]?.entries, 2)
  assert.equal(details.zoneTotals[1]?.zone, 'tool-payloads')
  assert.equal(details.topLedgerEntries[0]?.id, 'message:1')
  assert.equal(details.topLedgerEntries[1]?.id, 'tool:1')
})

function createSnapshot(turn: number, timestamp: number): ChatTurnContextSnapshot {
  return {
    id: `turn-${turn}`,
    timestamp,
    turn,
    roleId: 'coder',
    roleLabel: 'Coder',
    roleDescription: '',
    workflowType: 'coding-task',
    roleExpectedOutput: 'implementation',
    roleSkillMarkdown: '',
    roleRouteNote: '',
    roleRuntimeModel: null,
    systemPrompt: `system ${turn}`,
    devEnvironmentContext: null,
    stableCutoff: 0,
    promptSegments: [],
    skippedPromptSegments: [],
    recalledMemories: [],
    messages: [{ role: 'user', content: `turn ${turn}` }],
    allowedTools: [],
    enabledToolCategories: [],
    clientRequest: null,
    assistantResponse: null,
  }
}

test('model context builders order snapshots by turn before timestamp', () => {
  const snapshots = [createSnapshot(9, 100), createSnapshot(1, 200)]
  const items = buildModelContextItems(snapshots, 'zh-CN')
  const download = buildModelContextDownloadText(snapshots, 'zh-CN')

  assert.deepEqual(
    items.map((item) => item.id),
    ['turn-1', 'turn-9']
  )
  assert.ok(download.indexOf('# 第 1 轮') < download.indexOf('# 第 9 轮'))
})
