/**
 * @test-meta
 * title: Context Memory Budget Governor
 * summary: 主进程 · Agent：验证 ContextOS 细分内存区按模型窗口动态分配预算并允许空闲区借用。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ContextMemoryBudgetGovernor } from '@velaros/agent-runtime'

test('ContextMemoryBudgetGovernor scales zone budgets with usable model context window', () => {
  const compact = ContextMemoryBudgetGovernor.allocate({
    contextWindow: 200_000,
    usableContextWindow: 100_000,
    ledger: [],
  })
  const expanded = ContextMemoryBudgetGovernor.allocate({
    contextWindow: 1_000_000,
    usableContextWindow: 500_000,
    ledger: [],
  })

  assert.equal(compact.zones['recent-turns'].reservedTokens, 14_000)
  assert.equal(compact.zones['recent-turns'].limitTokens, 32_000)
  assert.equal(expanded.zones['recent-turns'].reservedTokens, 70_000)
  assert.equal(expanded.zones['recent-turns'].limitTokens, 160_000)
  assert.equal(expanded.zones['recent-turns'].limitTokens / compact.zones['recent-turns'].limitTokens, 5)
})

test('ContextMemoryBudgetGovernor lends unused zone capacity without hard caps', () => {
  const allocation = ContextMemoryBudgetGovernor.allocate({
    contextWindow: 1_000_000,
    usableContextWindow: 500_000,
    ledger: [
      {
        zone: 'tool-payloads',
        estimatedTokens: 110_000,
      },
      {
        zone: 'recent-turns',
        estimatedTokens: 4_000,
      },
    ],
  })

  const toolPayloads = allocation.zones['tool-payloads']

  assert.equal(toolPayloads.limitTokens, 90_000)
  assert.ok(toolPayloads.effectiveLimitTokens > toolPayloads.limitTokens)
  assert.equal(toolPayloads.overBudgetTokens, 0)
})
