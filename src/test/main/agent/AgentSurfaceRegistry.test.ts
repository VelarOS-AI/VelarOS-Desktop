/**
 * @test-meta
 * title: 智能体界面注册表
 * summary: 主进程 · 智能体：验证智能体界面注册表的核心行为与回归场景。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  activateToolCategoriesForTurnIntent,
  AgentSurfaceRegistry,
} from '../../../main/agent/AgentSurfaceProfile'

test('agent surface registry maps legacy developer contexts', () => {
  assert.equal(
    AgentSurfaceRegistry.resolve({ developerContext: 'memory-manager' }).id,
    'memory-manager'
  )
  assert.equal(
    AgentSurfaceRegistry.resolve({ developerContext: 'dev-workbench' }).id,
    'dev-workbench'
  )
  assert.equal(AgentSurfaceRegistry.resolve({}).id, 'chat')
})

test('memory manager surface exposes only memory tools and skips coding context', () => {
  const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'memory-manager' })
  const runPolicy = AgentSurfaceRegistry.deriveRunPolicy({
    profile,
    hasProjectWorkspace: true,
    promptFeatures: ['browser', 'office'],
    previousApprovedCategories: ['workspace-edit', 'browser', 'memory'],
    autoMemoryEnabled: true,
    thinkingDepth: 'fast',
  })

  assert.deepEqual(runPolicy.initialToolCategories, ['memory'])
  assert.deepEqual(runPolicy.initialPromptFeatures, [])
  assert.deepEqual(runPolicy.restoredApprovedCategories, [])
  assert.deepEqual(runPolicy.allowedToolCategories, ['memory'])
  assert.equal(runPolicy.memoryAutonomyEnabled, false)
  assert.equal(runPolicy.shouldCollectCodingContext, false)
})

test('chat surface preserves aggregate default behavior', () => {
  const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'chat' })
  const runPolicy = AgentSurfaceRegistry.deriveRunPolicy({
    profile,
    hasProjectWorkspace: true,
    promptFeatures: ['browser'],
    previousApprovedCategories: ['office'],
    autoMemoryEnabled: true,
    thinkingDepth: 'balanced',
  })

  assert.ok(runPolicy.initialToolCategories.includes('general'))
  assert.ok(runPolicy.initialToolCategories.includes('system-control'))
  assert.ok(runPolicy.initialToolCategories.includes('workspace-inspect'))
  assert.ok(runPolicy.initialToolCategories.includes('workspace-edit'))
  assert.ok(runPolicy.initialToolCategories.includes('workspace-execute'))
  assert.ok(runPolicy.initialToolCategories.includes('memory'))
  assert.ok(runPolicy.initialToolCategories.includes('browser'))
  assert.ok(runPolicy.initialToolCategories.includes('office'))
  assert.deepEqual(runPolicy.initialActiveToolCategories, [
    'general',
    'system-control',
    'workspace-inspect',
    'memory',
    'browser',
  ])
  assert.deepEqual(runPolicy.initialPromptFeatures, ['browser'])
  assert.deepEqual(runPolicy.restoredApprovedCategories, ['office'])
  assert.equal(runPolicy.memoryAutonomyEnabled, true)
  assert.equal(runPolicy.shouldCollectCodingContext, true)
})

test('chat and dev workbench surfaces derive identical initial tool policy', () => {
  const cases = [
    {
      hasProjectWorkspace: false,
      promptFeatures: [],
      previousApprovedCategories: [],
      autoMemoryEnabled: false,
      thinkingDepth: 'balanced',
    },
    {
      hasProjectWorkspace: true,
      promptFeatures: ['browser'],
      previousApprovedCategories: ['office'],
      autoMemoryEnabled: true,
      thinkingDepth: 'balanced',
    },
  ] as const

  for (const input of cases) {
    const chatRunPolicy = AgentSurfaceRegistry.deriveRunPolicy({
      profile: AgentSurfaceRegistry.resolve({ agentSurfaceId: 'chat' }),
      ...input,
    })
    const devRunPolicy = AgentSurfaceRegistry.deriveRunPolicy({
      profile: AgentSurfaceRegistry.resolve({ agentSurfaceId: 'dev-workbench' }),
      ...input,
    })

    assert.deepEqual(devRunPolicy.initialToolCategories, chatRunPolicy.initialToolCategories)
    assert.deepEqual(
      devRunPolicy.initialActiveToolCategories,
      chatRunPolicy.initialActiveToolCategories
    )
    assert.ok(devRunPolicy.initialToolCategories.includes('system-control'))
    assert.ok(devRunPolicy.initialActiveToolCategories.includes('system-control'))
  }
})

test('fast run strategy keeps memory autonomy when session auto memory is enabled', () => {
  const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'chat' })
  const runPolicy = AgentSurfaceRegistry.deriveRunPolicy({
    profile,
    hasProjectWorkspace: false,
    promptFeatures: [],
    previousApprovedCategories: [],
    autoMemoryEnabled: true,
    thinkingDepth: 'fast',
  })

  assert.ok(runPolicy.initialToolCategories.includes('memory'))
  assert.ok(runPolicy.initialActiveToolCategories.includes('memory'))
  assert.equal(runPolicy.memoryAutonomyEnabled, true)
})

test('turn intent activates workspace edit and execute categories only when enabled', () => {
  assert.deepEqual(
    activateToolCategoriesForTurnIntent({
      activeCategories: ['general', 'workspace-inspect'],
      enabledCategories: ['general', 'workspace-inspect', 'workspace-edit', 'workspace-execute'],
      userText: '请修复这个测试，然后运行验证',
    }),
    ['general', 'workspace-inspect', 'workspace-edit', 'workspace-execute']
  )

  assert.deepEqual(
    activateToolCategoriesForTurnIntent({
      activeCategories: ['general', 'workspace-inspect'],
      enabledCategories: ['general', 'workspace-inspect'],
      userText: '请修复这个测试，然后运行验证',
    }),
    ['general', 'workspace-inspect']
  )
})
