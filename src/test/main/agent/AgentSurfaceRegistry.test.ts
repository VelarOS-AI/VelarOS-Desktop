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
    browserModeActive: false,
    promptFeatures: ['browser'],
    previousApprovedCategories: ['office', 'code-intelligence', 'web'],
    autoMemoryEnabled: true,
  })

  assert.ok(runPolicy.initialToolCategories.includes('general'))
  assert.equal(runPolicy.initialToolCategories.includes('system-control'), false)
  assert.ok(runPolicy.initialToolCategories.includes('workspace-inspect'))
  assert.ok(runPolicy.initialToolCategories.includes('workspace-edit'))
  assert.ok(runPolicy.initialToolCategories.includes('workspace-execute'))
  assert.ok(runPolicy.initialToolCategories.includes('memory'))
  assert.equal(runPolicy.initialToolCategories.includes('browser'), false)
  assert.equal(runPolicy.initialToolCategories.includes('office'), false)
  assert.ok(runPolicy.initialToolCategories.includes('code-intelligence'))
  assert.ok(runPolicy.initialToolCategories.includes('web'))
  assert.deepEqual(runPolicy.initialActiveToolCategories, [
    'general',
    'workspace-inspect',
    'memory',
  ])
  assert.deepEqual(runPolicy.initialPromptFeatures, ['browser'])
  assert.deepEqual(runPolicy.restoredApprovedCategories, ['code-intelligence', 'web'])
  assert.equal(runPolicy.memoryAutonomyEnabled, true)
  assert.equal(runPolicy.shouldCollectCodingContext, true)
})

test('chat surface restores office only in the system workspace', () => {
  const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'chat' })
  const runPolicy = AgentSurfaceRegistry.deriveRunPolicy({
    profile,
    hasProjectWorkspace: false,
    browserModeActive: false,
    promptFeatures: [],
    previousApprovedCategories: ['office', 'code-intelligence'],
    autoMemoryEnabled: false,
  })

  assert.ok(runPolicy.initialToolCategories.includes('system-control'))
  assert.ok(runPolicy.initialToolCategories.includes('office'))
  assert.equal(runPolicy.initialToolCategories.includes('code-intelligence'), false)
  assert.deepEqual(runPolicy.restoredApprovedCategories, ['office'])
})

test('chat surface defaults to the system workspace when no project workspace is active', () => {
  const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'chat' })
  const runPolicy = AgentSurfaceRegistry.deriveRunPolicy({
    profile,
    hasProjectWorkspace: false,
    browserModeActive: false,
    promptFeatures: ['browser'],
    previousApprovedCategories: [],
    autoMemoryEnabled: false,
  })

  assert.deepEqual(runPolicy.initialToolCategories, ['general', 'system-control'])
  assert.deepEqual(runPolicy.initialActiveToolCategories, ['general', 'system-control'])
  assert.equal(runPolicy.shouldCollectCodingContext, false)
})

test('chat surface opens browser tools only while browser workspace is active', () => {
  const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'chat' })
  const runPolicy = AgentSurfaceRegistry.deriveRunPolicy({
    profile,
    hasProjectWorkspace: false,
    browserModeActive: true,
    promptFeatures: ['browser'],
    previousApprovedCategories: ['web', 'office'],
    autoMemoryEnabled: false,
  })

  assert.deepEqual(runPolicy.initialToolCategories, ['general', 'browser'])
  assert.deepEqual(runPolicy.initialActiveToolCategories, ['general', 'browser'])
  assert.equal(runPolicy.shouldCollectCodingContext, false)
})

test('chat and dev workbench surfaces derive identical initial tool policy', () => {
  const cases = [
    {
      hasProjectWorkspace: false,
      browserModeActive: false,
      promptFeatures: [],
      previousApprovedCategories: [],
      autoMemoryEnabled: false,
    },
    {
      hasProjectWorkspace: true,
      browserModeActive: false,
      promptFeatures: ['browser'],
      previousApprovedCategories: ['office'],
      autoMemoryEnabled: true,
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
    assert.equal(
      devRunPolicy.initialToolCategories.includes('system-control'),
      !input.hasProjectWorkspace && !input.browserModeActive
    )
    assert.equal(
      devRunPolicy.initialActiveToolCategories.includes('system-control'),
      !input.hasProjectWorkspace && !input.browserModeActive
    )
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
