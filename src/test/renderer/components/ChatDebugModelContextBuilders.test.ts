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
    attentionTrace: [
      {
        stage: 'context-attention',
        action: 'handle',
        target: 'message:2',
        reason: 'old tool payload is recoverable and below the inline attention threshold',
        score: 0.42,
      },
      {
        stage: 'context-attention',
        action: 'retain',
        target: 'message:3',
        reason: 'latest user request is hard retained',
        score: 1,
      },
    ],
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
  assert.equal(details.attentionActionTotals[0]?.action, 'handle')
  assert.equal(details.attentionActionTotals[1]?.action, 'retain')
  assert.equal(details.topAttentionEntries[0]?.target, 'message:3')
  assert.equal(details.topAttentionEntries[1]?.target, 'message:2')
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

test('model context download includes full provider request attention trace metadata', () => {
  const attentionTrace = Array.from({ length: 13 }, (_, index) => ({
    stage: 'context-attention',
    action: index === 0 ? ('handle' as const) : ('inline' as const),
    target: `message:${index}`,
    reason: index === 0 ? 'old payload selected for handle' : 'inline context',
    score: index,
    metadata:
      index === 0
        ? {
            actionCandidates: [
              {
                action: 'handle',
                estimatedTokens: 180,
                expectedValue: 0.42,
              },
            ],
            routeValidation: {
              passed: true,
              checked: ['handles-recoverable'],
            },
          }
        : undefined,
  }))

  const download = buildModelContextDownloadText([], 'zh-CN', {
    turn: 7,
    model: 'ultra',
    estimatedTokens: 1024,
    estimatedChars: 4096,
    contextWindow: 200_000,
    usableContextWindow: 180_000,
    reservedOutputTokens: 20_000,
    tokenPercent: 1,
    payloadPercent: 0,
    percent: 1,
    source: 'provider-request-compiler',
    pressureKind: 'none',
    timestamp: 123,
    attentionTrace,
    ledger: [
      {
        id: 'message:0',
        zone: 'tool-payloads',
        chars: 2400,
        estimatedTokens: 600,
        action: 'reference',
        reason: 'old payload handled',
      },
    ],
  })

  assert.match(download, /完整 Provider 请求快照/u)
  assert.match(download, /"attentionTrace"/u)
  assert.match(download, /"target": "message:0"/u)
  assert.match(download, /"actionCandidates"/u)
  assert.match(download, /"routeValidation"/u)
})

test('model context download redacts secrets from raw provider request snapshots', () => {
  const snapshot = createSnapshot(8, 123)
  snapshot.systemPrompt = 'system uses api_key=sk-system-secret'
  snapshot.messages = [
    { role: 'user', content: 'my password is correct-horse-battery-staple' },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_secret',
          toolName: 'read_file',
          output: { type: 'text', value: 'Authorization: Bearer tool.secret.value' },
        },
      ],
    } as any,
  ]

  const download = buildModelContextDownloadText([snapshot], 'zh-CN', {
    turn: 8,
    model: 'ultra',
    estimatedTokens: 128,
    estimatedChars: 512,
    contextWindow: 200_000,
    usableContextWindow: 180_000,
    reservedOutputTokens: 20_000,
    tokenPercent: 1,
    payloadPercent: 0,
    percent: 1,
    source: 'provider-request-compiler',
    pressureKind: 'none',
    timestamp: 123,
    requestFingerprint: {
      apiKey: 'sk-test-secret-value',
      authorization: 'Bearer abc.def.secret',
      nested: {
        password: 'correct-horse-battery-staple',
      },
    },
    attentionTrace: [
      {
        stage: 'context-attention',
        action: 'inline',
        target: 'message:0',
        reason: 'token=ghp_secret1234567890 leaked in debug input',
        score: 1,
      },
    ],
    ledger: [],
  })

  assert.doesNotMatch(download, /sk-test-secret-value/u)
  assert.doesNotMatch(download, /Bearer abc\.def\.secret/u)
  assert.doesNotMatch(download, /sk-system-secret/u)
  assert.doesNotMatch(download, /correct-horse-battery-staple/u)
  assert.doesNotMatch(download, /Bearer tool\.secret\.value/u)
  assert.doesNotMatch(download, /ghp_secret1234567890/u)
  assert.match(download, /\[REDACTED_SECRET\]/u)
})
