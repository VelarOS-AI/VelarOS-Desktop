/**
 * @test-meta
 * title: 智能体界面注册表
 * summary: 主进程 · 智能体：验证智能体界面注册表的核心行为与回归场景。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { AgentSurfaceRegistry } from '../../../main/agent/AgentSurfaceProfile'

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
    promptFeatures: ['office'],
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
    promptFeatures: [],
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
  // 项目空间（hasProjectWorkspace → activeSpace=Project）：三类工作区工具全部默认激活+常驻，
  // 不再把 edit/execute 压到「按意图临时开」。
  assert.deepEqual(runPolicy.initialActiveToolCategories, [
    'general',
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
    'memory',
  ])
  assert.deepEqual(runPolicy.initialPromptFeatures, [])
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
    promptFeatures: [],
    previousApprovedCategories: [],
    autoMemoryEnabled: false,
  })

  assert.deepEqual(runPolicy.initialToolCategories, ['general', 'system-control'])
  assert.deepEqual(runPolicy.initialActiveToolCategories, ['general', 'system-control'])
  assert.equal(runPolicy.shouldCollectCodingContext, false)
})

test('declared project space exposes workspace tools even when the inferred root flag is false', () => {
  // 回归：hook/队列执行会丢失 runWithRootOverride 的 AsyncLocalStorage 作用域，
  // 令 hasActiveProjectRoot 在策略推导期误报 false。但成员会话已声明 space=project，
  // 声明式即事实——三类工作区工具必须照常启用+激活，模型无需再 tool_map/tool_replace 换入。
  const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'chat' })
  const runPolicy = AgentSurfaceRegistry.deriveRunPolicy({
    profile,
    hasProjectWorkspace: false,
    declaredSpace: WorkspaceSpaceKind.Project,
    browserModeActive: false,
    promptFeatures: [],
    previousApprovedCategories: [],
    autoMemoryEnabled: true,
  })

  assert.ok(runPolicy.initialToolCategories.includes('workspace-inspect'))
  assert.ok(runPolicy.initialToolCategories.includes('workspace-edit'))
  assert.ok(runPolicy.initialToolCategories.includes('workspace-execute'))
  assert.equal(runPolicy.initialToolCategories.includes('system-control'), false)
  assert.deepEqual(runPolicy.initialActiveToolCategories, [
    'general',
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
    'memory',
  ])
})

test('chat surface opens browser tools only while browser workspace is active', () => {
  const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'chat' })
  const runPolicy = AgentSurfaceRegistry.deriveRunPolicy({
    profile,
    hasProjectWorkspace: false,
    browserModeActive: true,
    promptFeatures: [],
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
      promptFeatures: [],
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

test('workspace edit/execute are active by default in a project space without per-turn intent', () => {
  // 统一理念：项目空间自己的读/写/执行工具默认全部激活，不再依赖用户话术意图触发。
  // 纯聊天式的话术（无「修复/运行」等动词）同样把三类工作区工具默认激活。
  const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'chat' })
  const runPolicy = AgentSurfaceRegistry.deriveRunPolicy({
    profile,
    hasProjectWorkspace: true,
    browserModeActive: false,
    promptFeatures: [],
    previousApprovedCategories: [],
    autoMemoryEnabled: true,
  })

  for (const categoryId of ['workspace-inspect', 'workspace-edit', 'workspace-execute'] as const) {
    assert.ok(runPolicy.initialActiveToolCategories.includes(categoryId), categoryId)
  }
})
