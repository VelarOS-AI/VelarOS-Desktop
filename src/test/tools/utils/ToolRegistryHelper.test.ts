/**
 * @test-meta
 * title: 工具注册表辅助逻辑
 * summary: 工具 · 辅助：验证工具注册表辅助逻辑的核心行为与回归场景。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import { ToolRegistryHelper } from '@velaros/agent-runtime'
import type { AgentRoleId, ChatPromptFeatureId, ToolCategoryId } from '@velaros/core/types'

import { CodingSessionTracker } from '../../../main/agent/CodingSessionTracker'
import { DesktopPromptFeaturePolicy } from '../../../main/agent/PromptFeaturePolicy'
import type { ToolContext, VelaTool } from '../../../main/tools/ToolTypes'

function createContext(
  workspaceMode: 'none' | 'project',
  browserModeActive = false,
  roleId: AgentRoleId = 'coder',
  enabledPromptFeatures: ChatPromptFeatureId[] = ['office', 'browser', 'widget'],
  activeCategories?: ToolCategoryId[],
  hasWorkspaceRoot = true
): ToolContext {
  return {
    abortSignal: new AbortController().signal,
    log: {} as any,
    windowId: 1,
    sessionId: 'session-1',
    locale: 'zh-CN',
    grantedPermissions: new Set(['process:exec', 'fs:read']),
    selectedSkillIds: [],
    browserControlMode: 'code-first',
    hasWorkspaceRoot: () => hasWorkspaceRoot,
    isBrowserModeActive: () => browserModeActive,
    isToolSystemEnabled: () => true,
    codingSession: {
      hasToolCategoryAccess: () => true,
      isToolCategoryAllowed: () => true,
      hasActiveToolCategoryAccess: (categoryId: ToolCategoryId) =>
        activeCategories ? activeCategories.includes(categoryId) : true,
      hasPromptFeatureAccess: (feature: ChatPromptFeatureId) =>
        enabledPromptFeatures.includes(feature),
    } as any,
    memory: {} as any,
    knowledge: {} as any,
    workspace: {} as any,
    browser: {
      isActive: () => browserModeActive,
      getContext: () =>
        browserModeActive
          ? {
              url: 'https://docs.openai.com',
              workspaceRoot: '/tmp/browser/docs-openai',
            }
          : null,
    } as any,
    system: {
      listWorkspaceRoots: () =>
        workspaceMode === 'project'
          ? [
              {
                path: '/tmp/workspace',
                active: true,
                exists: true,
                removable: true,
                source: 'project',
              },
            ]
          : [],
    } as any,
    governance: {} as any,
    activeContext: {} as any,
    conversation: {} as any,
    role: {
      id: roleId,
      label: roleId,
      description: roleId,
      nextAllowedRoles: [],
    },
    execution: null,
    listTools: () => [],
    listToolCategories: () => [],
    getEnabledToolCategories: () => [],
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => undefined,
    getCurrentVisibleToolSurfaceProfile: () => null,
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
    query: async () => '',
  }
}

const visibleTool: VelaTool<Record<string, never>> = {
  description: 'visible tool',
  schema: z.object({}),
  permissions: ['fs:read'],
  execute: async () => null,
}

const controlTool: VelaTool<Record<string, never>> = {
  description: 'control tool',
  role: 'control',
  schema: z.object({}),
  permissions: [],
  execute: async () => null,
}

const sessionHiddenGitTool: VelaTool<Record<string, never>> = {
  description: 'git tool',
  schema: z.object({}),
  permissions: ['process:exec'],
  isAvailable: (ctx) =>
    ctx.system.listWorkspaceRoots().some((entry) => entry.active && entry.source === 'project'),
  execute: async () => null,
}

test('ToolRegistryHelper preserves tool role in available descriptors and category overviews', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new Map([
    ['workspace_roots', { categoryId: 'general' as const, tool: controlTool }],
  ])

  const context = createContext('project')
  const availableTools = helper.listAvailable(registry, context)
  const categories = helper.listCategories(registry, context)
  const categoryTool = categories
    .find((category) => category.category.id === 'general')
    ?.tools.find((tool) => tool.name === 'workspace_roots')

  assert.equal(availableTools[0]?.role, 'control')
  assert.equal(categoryTool?.role, 'control')
})

test('ToolRegistryHelper groups category descriptors without materializing listAvailable first', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new Map([
    ['tool_alpha', { categoryId: 'general' as const, tool: visibleTool }],
    ['tool_beta', { categoryId: 'general' as const, tool: controlTool }],
  ])
  const originalListAvailable = helper.listAvailable
  const helperOverride = helper as unknown as {
    listAvailable: typeof originalListAvailable
  }
  helperOverride.listAvailable = (() => {
    throw new Error('listCategories should not materialize listAvailable descriptors first')
  }) as typeof originalListAvailable

  try {
    const categories = helper.listCategories(registry, createContext('project'))
    const general = categories.find((entry) => entry.category.id === 'general')

    assert.deepEqual(
      general?.tools.map((tool) => tool.name),
      ['tool_alpha', 'tool_beta']
    )
    assert.equal(general?.tools.find((tool) => tool.name === 'tool_beta')?.role, 'control')
  } finally {
    helperOverride.listAvailable = originalListAvailable
  }
})

test('ToolRegistryHelper treats raw permissions as metadata when exposing enabled tools', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: visibleTool }],
  ])
  const context = createContext('project')
  context.grantedPermissions = new Set()

  const availableTools = helper.listAvailable(registry, context)

  assert.deepEqual(
    availableTools.map((tool) => tool.name),
    ['read_file']
  )
  assert.deepEqual(availableTools[0]?.permissions, ['fs:read'])
})

test('ToolRegistryHelper hides project git tools without an active project root', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new Map([
    ['git_diff', { categoryId: 'workspace-inspect' as const, tool: sessionHiddenGitTool }],
    ['velaros_workspace_apply_edit', { categoryId: 'workspace-edit' as const, tool: visibleTool }],
  ])

  const sessionTools = helper.listAvailable(registry, createContext('none'))
  assert.deepEqual(
    sessionTools.map((tool) => tool.name),
    ['velaros_workspace_apply_edit']
  )

  const userTools = helper.listAvailable(registry, createContext('project'))
  assert.deepEqual(
    userTools.map((tool) => tool.name),
    ['git_diff', 'velaros_workspace_apply_edit']
  )
})

test('ToolRegistryHelper hides restricted workspace tools in browser mode but keeps browser tools', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new Map([
    ['git_diff', { categoryId: 'workspace-inspect' as const, tool: visibleTool }],
    ['enter_browser_site', { categoryId: 'browser' as const, tool: visibleTool }],
    ['browser_read_file', { categoryId: 'browser' as const, tool: visibleTool }],
    ['inspect_system_environment', { categoryId: 'system-control' as const, tool: visibleTool }],
  ])

  const visibleTools = helper.listAvailable(registry, createContext('project', true))
  assert.deepEqual([...visibleTools.map((tool) => tool.name)].sort(), [
    'browser_read_file',
    'enter_browser_site',
  ])
})

test('ToolRegistryHelper isolates restricted tools for solo browser sessions', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new Map([
    ['git_diff', { categoryId: 'workspace-inspect' as const, tool: visibleTool }],
    ['velaros_workspace_apply_edit', { categoryId: 'workspace-edit' as const, tool: visibleTool }],
    ['enter_browser_site', { categoryId: 'browser' as const, tool: visibleTool }],
    ['inspect_system_environment', { categoryId: 'system-control' as const, tool: visibleTool }],
  ])

  const visibleTools = helper.listAvailable(registry, createContext('project', true, 'solo-agent'))

  assert.deepEqual([...visibleTools.map((tool) => tool.name)].sort(), ['enter_browser_site'])
})

test('ToolRegistryHelper injects only active categories for the current turn', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new Map([
    ['velaros_workspace_read', { categoryId: 'workspace-inspect' as const, tool: visibleTool }],
    ['velaros_workspace_apply_edit', { categoryId: 'workspace-edit' as const, tool: visibleTool }],
    [
      'velaros_workspace_run_command',
      { categoryId: 'workspace-execute' as const, tool: visibleTool },
    ],
  ])

  const visibleTools = helper.listAvailable(
    registry,
    createContext('project', false, 'coder', ['office', 'browser', 'widget'], ['workspace-inspect'])
  )

  assert.deepEqual(
    visibleTools.map((tool) => tool.name),
    ['velaros_workspace_read']
  )
})

test('CodingSessionTracker separates enabled categories from active turn categories', () => {
  const tracker = new CodingSessionTracker(
    ['general', 'workspace-inspect', 'workspace-edit'],
    [],
    [],
    [],
    {
      activeToolCategories: ['general', 'workspace-inspect'],
    }
  )

  assert.equal(tracker.hasToolCategoryAccess('workspace-edit'), true)
  assert.equal(tracker.hasActiveToolCategoryAccess('workspace-edit'), false)
  assert.deepEqual(tracker.getActiveToolCategories(), ['general', 'workspace-inspect'])

  tracker.enableToolCategories(['workspace-edit'], 'user requested editing')

  assert.equal(tracker.hasActiveToolCategoryAccess('workspace-edit'), true)
  assert.deepEqual(tracker.getActiveToolCategories(), [
    'general',
    'workspace-inspect',
    'workspace-edit',
  ])
})

test('CodingSessionTracker tracks exact tool schema load requests separately from categories', () => {
  const tracker = new CodingSessionTracker(['general', 'workspace-inspect'], [], [], [])

  assert.deepEqual(tracker.getBudgetOverrideToolNames(), [])

  tracker.enableToolNames(['velaros_workspace_build_evidence', 'velaros_workspace_read'])
  tracker.enableToolNames(['velaros_workspace_read'])

  assert.deepEqual(tracker.getBudgetOverrideToolNames(), [
    'velaros_workspace_build_evidence',
    'velaros_workspace_read',
  ])
})

test('ToolRegistryHelper exposes widget tools by default while gating inactive plugins', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new Map([
    ['show_widget', { categoryId: 'general' as const, tool: visibleTool }],
    ['create_word_document', { categoryId: 'office' as const, tool: visibleTool }],
    ['create_spreadsheet', { categoryId: 'office' as const, tool: visibleTool }],
    ['create_presentation', { categoryId: 'office' as const, tool: visibleTool }],
    ['convert_word_to_pdf', { categoryId: 'office' as const, tool: visibleTool }],
    ['convert_pdf_to_word', { categoryId: 'office' as const, tool: visibleTool }],
    ['create_latex_pdf', { categoryId: 'office' as const, tool: visibleTool }],
    ['edit_pdf_document', { categoryId: 'office' as const, tool: visibleTool }],
    ['enter_browser_site', { categoryId: 'browser' as const, tool: visibleTool }],
  ])

  const withoutPlugins = helper.listAvailable(registry, createContext('project', false, 'coder', []))
  assert.deepEqual(
    withoutPlugins.map((tool) => tool.name),
    ['show_widget']
  )

  const withProjectDocumentPrompt = helper.listAvailable(
    registry,
    createContext('project', false, 'coder', ['office-document'])
  )
  assert.deepEqual([...withProjectDocumentPrompt.map((tool) => tool.name)].sort(), [
    'show_widget',
  ])

  const withDocumentAndWidget = helper.listAvailable(
    registry,
    createContext('none', false, 'coder', ['office-document'], undefined, false)
  )
  assert.deepEqual([...withDocumentAndWidget.map((tool) => tool.name)].sort(), [
    'create_word_document',
    'show_widget',
  ])

  const withPdfConvert = helper.listAvailable(
    registry,
    createContext('none', false, 'coder', ['office-pdf-convert'], undefined, false)
  )
  assert.deepEqual([...withPdfConvert.map((tool) => tool.name)].sort(), [
    'convert_pdf_to_word',
    'convert_word_to_pdf',
    'show_widget',
  ])

  const withFullOffice = helper.listAvailable(
    registry,
    createContext('none', false, 'coder', ['office'], undefined, false)
  )
  assert.deepEqual([...withFullOffice.map((tool) => tool.name)].sort(), [
    'convert_pdf_to_word',
    'convert_word_to_pdf',
    'create_latex_pdf',
    'create_presentation',
    'create_spreadsheet',
    'create_word_document',
    'edit_pdf_document',
    'show_widget',
  ])

  const allScopeTools = helper.listAvailable(
    registry,
    createContext('project', false, 'coder', []),
    undefined,
    'all'
  )
  assert.deepEqual([...allScopeTools.map((tool) => tool.name)].sort(), ['show_widget'])
})

test('ToolRegistryHelper exposes widget tools without a prompt feature gate', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new Map([['show_widget', { categoryId: 'general' as const, tool: visibleTool }]])
  const context = createContext('project', false, 'coder', [])
  context.codingSession = new CodingSessionTracker(undefined, [])

  const visibleTools = helper.listAvailable(registry, context)

  assert.deepEqual(
    visibleTools.map((tool) => tool.name),
    ['show_widget']
  )
})
