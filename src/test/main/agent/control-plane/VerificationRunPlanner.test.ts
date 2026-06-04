/**
 * @test-meta
 * title: Agent runtime verification planner
 * summary: 主进程 · 智能体：验证控制面 verification planner 将 intent 信号映射为最低证据动作。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { agentRunPlanComposer } from '@velaros/agent-runtime'

test('buildVerificationRunPlan maps read mutate and verification intent to minimum actions', () => {
  const verification = agentRunPlanComposer.buildVerification({
    requiresEvidence: true,
    requiresWorkspaceRead: true,
    requiresMutation: true,
    requiresVerification: true,
  })

  assert.equal(verification.evidenceRequired, true)
  assert.deepEqual(verification.minimumActions, [
    'read-workspace',
    'inspect-diff',
    'run-targeted-tests',
  ])
  assert.equal(verification.finishingGate, 'auto-verify')
})

test('buildVerificationRunPlan does not require a finishing gate without verification intent', () => {
  const verification = agentRunPlanComposer.buildVerification({
    requiresEvidence: false,
    requiresWorkspaceRead: false,
    requiresMutation: false,
    requiresVerification: false,
  })

  assert.equal(verification.evidenceRequired, false)
  assert.deepEqual(verification.minimumActions, [])
  assert.equal(verification.finishingGate, 'none')
})
