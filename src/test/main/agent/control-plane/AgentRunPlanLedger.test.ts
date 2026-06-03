/**
 * @test-meta
 * title: Agent runtime control-plane ledger
 * summary: 主进程 · 智能体：验证控制面 ledger 记录稳定 reason 和 details。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { createAgentRunPlanLedgerEntry } from '@velaros/agent-runtime'

test('createAgentRunPlanLedgerEntry builds stable entries', () => {
  const entry = createAgentRunPlanLedgerEntry({
    source: 'capability',
    action: 'force-discovery',
    reason: 'workspace request requires page-table lookup',
    details: { toolName: 'tool_find' },
  })

  assert.equal(entry.source, 'capability')
  assert.equal(entry.action, 'force-discovery')
  assert.equal(entry.reason, 'workspace request requires page-table lookup')
  assert.deepEqual(entry.details, { toolName: 'tool_find' })
  assert.match(entry.id, /^capability:force-discovery:/)
})
