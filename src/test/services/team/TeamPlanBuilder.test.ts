/**
 * @test-meta
 * title: 团队计划构建器
 * summary: 服务 · 团队：验证团队计划构建器的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { TeamPlanBuilder } from '@velaros/agent-runtime'

import type { IntentEnvelope, WorkspaceRootEntry } from '../../../shared/types'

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

function createRoot(path: string, active = false): WorkspaceRootEntry {
  return {
    path,
    active,
    exists: true,
    removable: true,
    source: 'user',
  }
}

test('TeamPlanBuilder inserts isolated browser worker before coding mutation', () => {
  const plan = new TeamPlanBuilder().buildPlan(
    createIntent({ needsBrowser: true }),
    '对比当前项目和 https://example.com 的工程差异',
    'balanced',
    {
      activeWorkspaceRoot: '/repo/frontend',
      browserSiteContext: {
        url: 'https://example.com',
        workspaceRoot: '/session/browser/example',
      },
    }
  )
  const browserNode = plan.taskNodes.find((node) => node.id === 'browser-discover')
  const mutateNode = plan.taskNodes.find((node) => node.id === 'mutate')
  const browserVerifyNode = plan.taskNodes.find((node) => node.id === 'browser-verify')
  const synthNode = plan.taskNodes.find((node) => node.id === 'synthesize')

  assert.equal(browserNode?.workerType, 'browser')
  assert.deepEqual(browserNode?.allowedCapabilities, ['general', 'browser', 'memory', 'knowledge'])
  assert.deepEqual(browserNode?.readScopes, ['conversation', 'browser', 'memory'])
  assert.equal(browserNode?.writeScope, 'browser')
  assert.deepEqual(browserNode?.workspaceTarget, {
    kind: 'browser-site',
    rootPath: '/session/browser/example',
    browserUrl: 'https://example.com',
  })
  assert.deepEqual(mutateNode?.dependsOn, ['discover', 'browser-discover'])
  assert.deepEqual(mutateNode?.workspaceTarget, {
    kind: 'project',
    rootPath: '/repo/frontend',
  })
  assert.equal(browserVerifyNode?.workerType, 'browser')
  assert.deepEqual(browserVerifyNode?.dependsOn, ['verify'])
  assert.deepEqual(browserVerifyNode?.repairWorkspaceTarget, {
    kind: 'project',
    rootPath: '/repo/frontend',
  })
  assert.deepEqual(synthNode?.dependsOn, ['browser-verify'])
  assert.ok(plan.readScopes.includes('browser'))
})

test('TeamPlanBuilder keeps non-browser coding plan unchanged', () => {
  const plan = new TeamPlanBuilder().buildPlan(createIntent(), '修改当前项目代码', 'balanced')

  assert.equal(
    plan.taskNodes.some((node) => node.workerType === 'browser'),
    false
  )
  assert.deepEqual(plan.taskNodes.find((node) => node.id === 'mutate')?.dependsOn, ['discover'])
})

test('TeamPlanBuilder splits coding work across mentioned workspace roots', () => {
  const plan = new TeamPlanBuilder().buildPlan(
    createIntent(),
    '同时修改 frontend 和 backend 的登录协议',
    'balanced',
    {
      activeWorkspaceRoot: '/repo/frontend',
      workspaceRoots: [
        createRoot('/repo/frontend', true),
        createRoot('/repo/backend'),
        createRoot('/repo/docs'),
      ],
    }
  )
  const frontendMutate = plan.taskNodes.find((node) => node.id === 'mutate-frontend')
  const backendMutate = plan.taskNodes.find((node) => node.id === 'mutate-backend')
  const synthNode = plan.taskNodes.find((node) => node.id === 'synthesize')

  assert.deepEqual(frontendMutate?.workspaceTarget, {
    kind: 'project',
    rootPath: '/repo/frontend',
  })
  assert.deepEqual(backendMutate?.workspaceTarget, {
    kind: 'project',
    rootPath: '/repo/backend',
  })
  assert.deepEqual(frontendMutate?.dependsOn, ['discover-frontend'])
  assert.deepEqual(backendMutate?.dependsOn, ['discover-backend'])
  assert.deepEqual(synthNode?.dependsOn.sort(), ['verify-backend', 'verify-frontend'])
  assert.equal(
    plan.taskNodes.some((node) => node.id.includes('docs')),
    false
  )
})

test('TeamPlanBuilder includes active workspace when current project is mentioned with another root', () => {
  const plan = new TeamPlanBuilder().buildPlan(
    createIntent(),
    '修改当前项目和 backend 的登录协议',
    'balanced',
    {
      activeWorkspaceRoot: '/repo/frontend',
      workspaceRoots: [createRoot('/repo/frontend', true), createRoot('/repo/backend')],
    }
  )

  assert.ok(plan.taskNodes.some((node) => node.id === 'mutate-frontend'))
  assert.ok(plan.taskNodes.some((node) => node.id === 'mutate-backend'))
})

test('TeamPlanBuilder creates per-project browser verification for browser-backed multi-project coding', () => {
  const plan = new TeamPlanBuilder().buildPlan(
    createIntent({ needsBrowser: true }),
    '同时修改 frontend 和 backend 并在页面检查登录流程',
    'balanced',
    {
      activeWorkspaceRoot: '/repo/frontend',
      browserSiteContext: {
        url: 'https://example.com/login',
        workspaceRoot: '/session/browser/example',
      },
      workspaceRoots: [createRoot('/repo/frontend', true), createRoot('/repo/backend')],
    }
  )
  const frontendBrowserVerify = plan.taskNodes.find((node) => node.id === 'browser-verify-frontend')
  const backendBrowserVerify = plan.taskNodes.find((node) => node.id === 'browser-verify-backend')
  const synthNode = plan.taskNodes.find((node) => node.id === 'synthesize')

  assert.deepEqual(frontendBrowserVerify?.dependsOn, ['verify-frontend'])
  assert.deepEqual(backendBrowserVerify?.dependsOn, ['verify-backend'])
  assert.deepEqual(frontendBrowserVerify?.repairWorkspaceTarget, {
    kind: 'project',
    rootPath: '/repo/frontend',
  })
  assert.deepEqual(backendBrowserVerify?.repairWorkspaceTarget, {
    kind: 'project',
    rootPath: '/repo/backend',
  })
  assert.deepEqual(synthNode?.dependsOn.sort(), [
    'browser-verify-backend',
    'browser-verify-frontend',
  ])
})
