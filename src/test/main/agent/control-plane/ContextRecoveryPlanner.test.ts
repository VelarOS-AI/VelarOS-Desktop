/**
 * @test-meta
 * title: Agent runtime context and recovery planners
 * summary: 主进程 · 智能体：验证控制面统一 ContextOS 预算和恢复策略。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { planContextRun, planRecoveryRun } from '@velaros/agent-runtime'

test('planContextRun exposes tool-schemas char budget from ContextOS allocation', () => {
  const context = planContextRun({
    model: 'gpt-test',
    contextWindow: 200_000,
    toolSchemaChars: {},
  })

  assert.equal(context.contextWindow, 200_000)
  assert.ok(context.usableContextWindow > 0)
  assert.ok(context.toolSchemaCharBudget > 0)
  assert.equal(context.payloadPolicy, 'dedupe-and-reference')
  assert.equal(context.pressure, 'none')
})

test('planRecoveryRun gives solo context overflow a deterministic ladder', () => {
  const recovery = planRecoveryRun({ forcedToolChoice: { type: 'tool', toolName: 'tool_find' } })

  assert.equal(recovery.ignoredToolChoice.enabled, true)
  assert.equal(recovery.ignoredToolChoice.maxRetries, 1)
  assert.deepEqual(
    recovery.contextOverflow.ladder.map((entry) => entry.kind),
    ['semantic-compact', 'compact-soft', 'compact-hard', 'narrow-tools', 'drop-history', 'surrender']
  )
})

test('planRecoveryRun disables ignored-tool retry without a forced tool', () => {
  const recovery = planRecoveryRun({ forcedToolChoice: undefined })

  assert.equal(recovery.ignoredToolChoice.enabled, false)
  assert.equal(recovery.ignoredToolChoice.maxRetries, 0)
})
