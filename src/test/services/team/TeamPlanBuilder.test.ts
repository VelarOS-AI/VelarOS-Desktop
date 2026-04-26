import assert from 'node:assert/strict'
import test from 'node:test'
import type { IntentEnvelope } from '../../../shared/types'
import { TeamPlanBuilder } from '../../../main/services/team/TeamPlanBuilder'

function createIntent(overrides: Partial<IntentEnvelope> = {}): IntentEnvelope {
  return {
    workflowType: 'coding-task',
    riskLevel: 'medium',
    needsWorkspace: true,
    needsBrowser: false,
    expectedArtifact: 'code-change',
    requiresApproval: false,
    confidence: 0.9,
    ...overrides,
  }
}

test('TeamPlanBuilder inserts isolated browser worker before coding mutation', () => {
  const plan = new TeamPlanBuilder().buildPlan(
    createIntent({ needsBrowser: true }),
    '对比当前项目和 https://example.com 的工程差异',
    'balanced'
  )
  const browserNode = plan.taskNodes.find((node) => node.id === 'browser-discover')
  const mutateNode = plan.taskNodes.find((node) => node.id === 'mutate')

  assert.equal(browserNode?.workerType, 'browser')
  assert.deepEqual(browserNode?.allowedCapabilities, ['general', 'browser', 'memory', 'knowledge'])
  assert.deepEqual(browserNode?.readScopes, ['conversation', 'browser', 'memory'])
  assert.equal(browserNode?.writeScope, 'browser')
  assert.deepEqual(mutateNode?.dependsOn, ['discover', 'browser-discover'])
  assert.ok(plan.readScopes.includes('browser'))
})

test('TeamPlanBuilder keeps non-browser coding plan unchanged', () => {
  const plan = new TeamPlanBuilder().buildPlan(
    createIntent(),
    '修改当前项目代码',
    'balanced'
  )

  assert.equal(plan.taskNodes.some((node) => node.workerType === 'browser'), false)
  assert.deepEqual(plan.taskNodes.find((node) => node.id === 'mutate')?.dependsOn, ['discover'])
})
