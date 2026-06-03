/**
 * @test-meta
 * title: Agent runtime context and recovery planners
 * summary: 主进程 · 智能体：验证控制面统一 ContextOS 预算和恢复策略。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  planContextRun,
  planRecoveryRun,
  resolveRecoveryContextOverflowAction,
} from '@velaros/agent-runtime'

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

test('planContextRun accounts tool schema chars as ContextOS pressure', () => {
  const context = planContextRun({
    model: 'gpt-test',
    contextWindow: 10_000,
    toolSchemaChars: {
      huge_tool: 1_000_000,
    },
  })

  assert.equal(context.pressure, 'tool-schema')
  assert.ok(context.zoneAllocation.zones['tool-schemas'].usedTokens > 0)
  assert.ok(context.zoneAllocation.zones['tool-schemas'].overBudgetTokens > 0)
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

test('planRecoveryRun stops when a missing capability is blocked by role boundary', () => {
  const recovery = planRecoveryRun({
    forcedToolChoice: undefined,
    pageFaults: [
      {
        toolName: 'tool_find',
        reason: 'role-boundary',
        recoveryHint: 'stop',
      },
    ],
  })

  assert.equal(recovery.missingCapability.action, 'stop')
})

test('planRecoveryRun rereads workspace when required evidence is stale', () => {
  const recovery = planRecoveryRun({
    forcedToolChoice: undefined,
    requiresWorkspaceEvidence: true,
    workspaceEvidenceSnapshot: {
      hasWorkspaceInspection: true,
      needsChangeInspection: true,
    },
  })

  assert.equal(recovery.staleEvidence.action, 'reread-workspace')
})

test('resolveRecoveryContextOverflowAction reads the action from the run plan ladder', () => {
  const recovery = planRecoveryRun({ forcedToolChoice: undefined })
  recovery.contextOverflow.ladder = [{ kind: 'surrender', level: 99 }]

  assert.deepEqual(resolveRecoveryContextOverflowAction(recovery, 0), {
    kind: 'surrender',
    level: 99,
  })
  assert.deepEqual(resolveRecoveryContextOverflowAction(recovery, 99), {
    kind: 'surrender',
    level: 99,
  })
})
