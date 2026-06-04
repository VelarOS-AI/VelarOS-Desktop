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
  buildToolSpacePagesFromCapabilities,
  ToolCapabilityRegistry,
  ToolRegistryHelper,
} from '@velaros/agent-runtime'

import { DesktopPromptFeaturePolicy } from '../../../main/agent/PromptFeaturePolicy'
import type { ToolContext, VelaTool } from '../../../main/tools/ToolTypes'
import type { ChatPromptFeatureId, ToolCategoryId, ToolPermission } from '../../../shared/types'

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
  } = {}
): ToolContext {
  const permissions = input.permissions ?? ['fs:read']
  const activeCategories = input.activeCategories
  const enabledPromptFeatures = input.enabledPromptFeatures ?? ['office', 'browser', 'widget']

  return {
    abortSignal: new AbortController().signal,
    log: {} as any,
    windowId: 1,
    sessionId: 'session-1',
    locale: 'zh-CN',
    grantedPermissions: new Set(permissions),
    selectedSkillIds: [],
    browserControlMode: 'code-first',
    hasWorkspaceRoot: () => true,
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
    getCurrentVisibleToolNames: () => [],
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
