/**
 * @test-meta
 * title: 工具能力注册表
 * summary: 工具 · 辅助：验证能力注册表镜像当前工具可见性策略。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import {
  buildToolSpacePages,
  buildToolSpacePagesFromCapabilities,
  type ToolCapabilityPage,
  ToolCapabilityRegistry,
  ToolRegistryHelper,
  type ToolSpaceResolverContext,
} from '@velaros/agent-runtime'
import { ToolCategoryDefinitions } from '@velaros/core/constants/toolCategories'
import type { ChatPromptFeatureId, ToolCategoryId, ToolPermission } from '@velaros/core/types'

import { DesktopPromptFeaturePolicy } from '../../../main/agent/PromptFeaturePolicy'
import type { ToolContext, VelaTool } from '../../../main/tools/ToolTypes'

const readableTool: VelaTool<Record<string, never>> = {
  description: 'readable test tool',
  schema: z.object({}),
  permissions: ['fs:read'],
  execute: async () => null,
}

const writeTool: VelaTool<Record<string, never>> = {
  description: 'write test tool',
  schema: z.object({}),
  permissions: ['fs:write'],
  execute: async () => null,
}

function createContext(
  input: {
    permissions?: ToolPermission[]
    activeCategories?: ToolCategoryId[]
    enabledPromptFeatures?: ChatPromptFeatureId[]
    systemEnabled?: boolean
    visibleToolNames?: string[]
    hasWorkspaceRoot?: boolean
  } = {}
): ToolContext {
  const permissions = input.permissions ?? ['fs:read']
  const activeCategories = input.activeCategories
  const enabledPromptFeatures = input.enabledPromptFeatures ?? ['office', 'widget']
  const visibleToolNames = input.visibleToolNames ?? []

  return {
    abortSignal: new AbortController().signal,
    log: {} as any,
    windowId: 1,
    sessionId: 'session-1',
    locale: 'zh-CN',
    grantedPermissions: new Set(permissions),
    selectedSkillIds: [],
    browserControlMode: 'code-first',
    hasWorkspaceRoot: () => input.hasWorkspaceRoot ?? true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => input.systemEnabled ?? true,
    codingSession: {
      hasToolCategoryAccess: () => true,
      isToolCategoryAllowed: () => true,
      hasActiveToolCategoryAccess: (categoryId: ToolCategoryId) =>
        activeCategories ? activeCategories.includes(categoryId) : true,
      hasPromptFeatureAccess: (feature: ChatPromptFeatureId) =>
        enabledPromptFeatures.includes(feature),
      getToolSurfaceProfile: () => 'guided',
    } as any,
    memory: {} as any,
    knowledge: {} as any,
    workspace: {} as any,
    browser: {} as any,
    system: {} as any,
    governance: {} as any,
    activeContext: {} as any,
    conversation: {} as any,
    role: {
      id: 'coder',
      label: 'coder',
      description: 'coder',
      nextAllowedRoles: [],
    },
    execution: null,
    listTools: () => [],
    listToolCategories: () => [],
    getEnabledToolCategories: () => [],
    getCurrentVisibleToolNames: () => [...visibleToolNames],
    setCurrentVisibleToolNames: () => undefined,
    getCurrentVisibleToolSurfaceProfile: () => null,
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
    query: async () => '',
  } as any
}

test('ToolCapabilityRegistry mirrors ToolRegistryHelper enabled tool filtering', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  const entries = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
    ['write_file', { categoryId: 'workspace-edit' as const, tool: writeTool }],
  ])
  const ctx = createContext({
    permissions: ['fs:read'],
    activeCategories: ['workspace-inspect'],
  })

  assert.deepEqual(
    registry.listTools(entries, ctx).map((tool) => tool.name),
    helper.listAvailable(entries, ctx).map((tool) => tool.name)
  )
})

test('ToolCapabilityRegistry treats raw permissions as metadata only', () => {
  const registry = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  const entries = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
  ])
  const ctx = createContext({
    permissions: [],
    activeCategories: ['workspace-inspect'],
    visibleToolNames: ['read_file'],
  })

  assert.deepEqual(
    registry.listTools(entries, ctx).map((tool) => tool.name),
    ['read_file']
  )

  const [page] = registry.listCapabilityPages(entries, ctx)

  assert.equal(page?.availability, 'visible')
  assert.deepEqual(page?.permissions, ['fs:read'])
  assert.deepEqual(
    page?.reasons.map((reason) => reason.layer),
    ['resident']
  )
})

test('ToolCapabilityRegistry returns loadable reasons for non-resident tools', () => {
  const registry = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  const entries = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
    ['write_file', { categoryId: 'workspace-edit' as const, tool: writeTool }],
  ])
  const ctx = createContext({
    permissions: ['fs:read', 'fs:write'],
    activeCategories: ['workspace-inspect'],
    visibleToolNames: ['read_file'],
  })

  const pages = registry.listCapabilityPages(entries, ctx)
  const writePage = pages.find((page) => page.id === 'tool:write_file')

  assert.equal(writePage?.availability, 'loadable')
  assert.equal(writePage?.schemaState, 'visible')
  assert.equal(writePage?.schemaPolicy, 'preview')
  assert.equal(writePage?.nextAction, 'replace_page')
  assert.equal(writePage?.resident, false)
  assert.ok(writePage?.reasons.some((reason) => reason.layer === 'resident'))
})

test('ToolCapabilityRegistry marks enabled but non-visible tools as loadable', () => {
  const registry = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  const entries = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
    ['read_more', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
  ])
  const ctx = createContext({
    permissions: ['fs:read'],
    activeCategories: ['workspace-inspect'],
    visibleToolNames: ['read_file'],
  })

  const pages = registry.listCapabilityPages(entries, ctx)
  const residentPage = pages.find((page) => page.id === 'tool:read_file')
  const nonResidentPage = pages.find((page) => page.id === 'tool:read_more')

  assert.equal(residentPage?.availability, 'visible')
  assert.equal(residentPage?.resident, true)
  assert.equal(residentPage?.nextAction, 'call_tool')
  assert.equal(nonResidentPage?.availability, 'loadable')
  assert.equal(nonResidentPage?.resident, false)
  assert.equal(nonResidentPage?.nextAction, 'replace_page')
})

test('ToolCapabilityRegistry capability pages expose stable Tool Space page ids', () => {
  const registry = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  const entries = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
    ['write_file', { categoryId: 'workspace-edit' as const, tool: writeTool }],
  ])
  const pages = registry.listCapabilityPages(
    entries,
    createContext({
      permissions: ['fs:read'],
      activeCategories: ['workspace-inspect'],
      visibleToolNames: ['read_file'],
    })
  )

  assert.deepEqual(
    pages.map((page) => page.id).sort(),
    ['tool:read_file', 'tool:write_file']
  )
  assert.equal(pages.find((page) => page.id === 'tool:read_file')?.resident, true)
  assert.equal(pages.find((page) => page.id === 'tool:write_file')?.resident, false)
})

test('ToolCapabilityRegistry pages adapt into Tool Space pages', () => {
  const registry = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  const entries = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
    ['write_file', { categoryId: 'workspace-edit' as const, tool: writeTool }],
  ])
  const capabilityPages = registry.listCapabilityPages(
    entries,
    createContext({
      permissions: ['fs:read', 'fs:write'],
      activeCategories: ['workspace-inspect'],
      visibleToolNames: ['read_file'],
    })
  )

  const toolSpacePages = buildToolSpacePagesFromCapabilities(capabilityPages)
  const writePage = toolSpacePages.find((page) => page.id === 'tool:write_file')

  assert.equal(writePage?.kind, 'tool')
  assert.equal(writePage?.availability, 'loadable')
  assert.equal(writePage?.schemaPolicy, 'preview')
  assert.equal(writePage?.nextAction, 'replace_page')
  assert.equal(writePage?.risk, 'write')
  assert.equal(writePage?.resident, false)
  assert.ok(writePage?.aliases.includes('write_file'))
  assert.ok(writePage?.reasons.some((reason) => reason.layer === 'resident'))
})

test('ToolCapabilityRegistry uses Tool Space reason codes for missing workspace roots', () => {
  const registry = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  const entries = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
  ])
  const capabilityPages = registry.listCapabilityPages(
    entries,
    createContext({
      permissions: ['fs:read'],
      activeCategories: ['workspace-inspect'],
      hasWorkspaceRoot: false,
    })
  )
  const capabilityPage = capabilityPages.find((page) => page.id === 'tool:read_file')
  const toolSpacePage = buildToolSpacePagesFromCapabilities(capabilityPages).find(
    (page) => page.id === 'tool:read_file'
  )

  assert.equal(
    capabilityPage?.reasons.some(
      (reason) => reason.layer === 'workspace' && reason.code === 'missing_root'
    ),
    true
  )
  assert.equal(
    toolSpacePage?.access.reasons.some(
      (reason) => reason.layer === 'workspace' && reason.code === 'missing_root'
    ),
    true
  )
})

test('ToolSpace resolver uses capability pages instead of rebuilding tool pages from catalog', () => {
  const legacyCatalogTool = {
    name: 'legacy_rebuilt_tool',
    description: 'legacy fallback tool',
    permissions: [] as ToolPermission[],
    categoryId: 'workspace-inspect' as const,
    systemEnabled: true,
  }
  const capabilityPage: ToolCapabilityPage = {
    id: 'tool:capability_only_tool',
    kind: 'tool',
    name: 'capability_only_tool',
    categoryId: 'workspace-inspect',
    descriptor: {
      name: 'capability_only_tool',
      description: 'capability registry tool page',
      permissions: ['fs:write'],
      categoryId: 'workspace-inspect',
      systemEnabled: true,
    },
    permissions: ['fs:write'],
    availability: 'requires_user_action',
    schemaState: 'hidden',
    schemaPolicy: 'none',
    nextAction: 'request_user_action',
    resident: false,
    reflectEligible: true,
    reasons: [
      {
        layer: 'capability',
        code: 'capability-registry-source',
        message: 'Tool page came from capability registry.',
      },
    ],
  }
  let listToolsCalled = false
  const ctx: ToolSpaceResolverContext = {
    role: { id: 'coder' },
    codingSession: {
      hasToolCategoryAccess: () => true,
      isToolCategoryAllowed: () => true,
      getEnabledPromptFeatures: () => ['office'],
    },
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    requiresToolCategoryApproval: () => false,
    getCurrentVisibleToolNames: () => [],
    listTools: () => {
      listToolsCalled = true
      return [legacyCatalogTool]
    },
    listToolCategories: () => [
      {
        category: ToolCategoryDefinitions['workspace-inspect'],
        enabled: true,
        tools: [legacyCatalogTool],
      },
    ],
    listCapabilityPages: () => [capabilityPage],
  }

  const pages = buildToolSpacePages(ctx)
  const toolPage = pages.find((page) => page.id === 'tool:capability_only_tool')

  assert.ok(pages.some((page) => page.id === 'capability:workspace-inspect'))
  // office 插件归系统工作区，在项目工作区被隔离，不再追加为插件页。
  assert.equal(pages.some((page) => page.kind === 'plugin'), false)
  assert.equal(pages.some((page) => page.id === 'tool:legacy_rebuilt_tool'), false)
  assert.equal(listToolsCalled, false)
  assert.equal(toolPage?.availability, 'requires_user_action')
  assert.equal(toolPage?.schemaPolicy, 'none')
  assert.equal(toolPage?.schemaState, 'hidden')
  assert.equal(toolPage?.nextAction, 'request_user_action')
  assert.deepEqual(
    toolPage?.reasons.map((reason) => reason.code),
    ['capability-registry-source']
  )
})
