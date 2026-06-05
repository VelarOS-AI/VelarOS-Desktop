/**
 * @test-meta
 * title: 子 Agent 工具边界
 * summary: 主进程 · Agent：验证子 Agent 不继承父上下文的 ToolOS 页表。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildToolSpacePages,
  createSubAgentContext,
  type ToolCapabilityPage,
} from '@velaros/agent-runtime'
import { ToolCategoryDefinitions } from '@velaros/core/constants/toolCategories'
import type {
  AgentRoleId,
  ChatPromptFeatureId,
  ToolCategoryId,
  ToolDescriptor,
} from '@velaros/core/types'

const childTool: ToolDescriptor = {
  name: 'child_visible_tool',
  description: 'Tool allowed inside child agent.',
  permissions: [],
  categoryId: 'workspace-inspect',
  systemEnabled: true,
}

const parentOnlyTool: ToolDescriptor = {
  name: 'parent_only_tool',
  description: 'Tool visible only in parent agent.',
  permissions: [],
  categoryId: 'workspace-inspect',
  systemEnabled: true,
}

const parentOnlyCapabilityPage: ToolCapabilityPage = {
  id: 'tool:parent_only_tool',
  kind: 'tool',
  name: 'parent_only_tool',
  categoryId: 'workspace-inspect',
  descriptor: parentOnlyTool,
  permissions: [],
  availability: 'visible',
  schemaState: 'visible',
  schemaPolicy: 'full',
  nextAction: 'call_tool',
  resident: true,
  reflectEligible: true,
  reasons: [
    {
      layer: 'resident',
      code: 'parent-visible',
      message: 'Parent runtime exposed this tool.',
    },
  ],
}

test('sub-agent ToolOS pages are rebuilt from scoped tool lists', () => {
  const parentCtx = {
    abortSignal: new AbortController().signal,
    log: {},
    role: {
      id: 'coder' as AgentRoleId,
      label: 'Coder',
      description: 'Parent role',
      nextAllowedRoles: [] as AgentRoleId[],
    },
    listTools: () => [childTool, parentOnlyTool],
    listToolCategories: () => [
      {
        category: ToolCategoryDefinitions['workspace-inspect'],
        enabled: true,
        tools: [childTool, parentOnlyTool],
      },
    ],
    listCapabilityPages: () => [parentOnlyCapabilityPage],
    getEnabledToolCategories: () => ['workspace-inspect' as ToolCategoryId],
    getCurrentVisibleToolNames: () => ['child_visible_tool', 'parent_only_tool'],
    setCurrentVisibleToolNames: () => undefined,
    codingSession: {
      enableToolCategories: () => ['workspace-inspect' as ToolCategoryId],
      getEnabledToolCategories: () => ['workspace-inspect' as ToolCategoryId],
      getEnabledPromptFeatures: () => [] as ChatPromptFeatureId[],
      hasToolCategoryAccess: () => true,
      isToolCategoryAllowed: () => true,
    },
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    query: async () => '',
  }

  const childCtx = createSubAgentContext({
    parentCtx,
    roleResolution: {
      id: 'coder' as AgentRoleId,
      label: 'Coder',
      description: 'Child role',
      nextAllowedRoles: [] as AgentRoleId[],
      allowedTools: ['child_visible_tool'],
    },
    allowedTools: ['child_visible_tool'],
    allowedCategories: ['workspace-inspect'],
    getAllowedSubAgentTools: (tools = []) =>
      tools.filter((toolName) => toolName === 'child_visible_tool'),
    getToolNamesForCategories: () => ['child_visible_tool', 'parent_only_tool'],
    log: {},
  })

  const pages = buildToolSpacePages(childCtx as Parameters<typeof buildToolSpacePages>[0])

  assert.equal(childCtx.listCapabilityPages, undefined)
  assert.ok(pages.some((page) => page.id === 'tool:child_visible_tool'))
  assert.equal(pages.some((page) => page.id === 'tool:parent_only_tool'), false)
})
