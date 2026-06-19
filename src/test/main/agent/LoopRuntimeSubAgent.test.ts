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
  ToolAvailabilityScope,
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

function controlTool(name: string): ToolDescriptor {
  return {
    name,
    description: `${name} parent control.`,
    permissions: [],
    categoryId: 'general',
    role: 'control',
    systemEnabled: true,
  }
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

test('sub-agent context never exposes parent orchestration resident controls', () => {
  const blockedControls = [
    'create_goal',
    'update_goal',
    'workspace_add_root',
    'workspace_switch_root',
    'request_confirmation',
    'show_user_action_cards',
    'switch_run_profile',
  ]
  const safeResidentControls = ['tool_map', 'tool_replace', 'workspace_roots', 'get_goal']
  const parentTools = [
    childTool,
    ...blockedControls.map(controlTool),
    ...safeResidentControls.map(controlTool),
  ]
  const parentCtx = {
    abortSignal: new AbortController().signal,
    log: {},
    role: {
      id: 'coder' as AgentRoleId,
      label: 'Coder',
      description: 'Parent role',
      nextAllowedRoles: [] as AgentRoleId[],
    },
    listTools: (_scope?: ToolAvailabilityScope) => parentTools,
    listToolCategories: () => [
      {
        category: ToolCategoryDefinitions.general,
        enabled: true,
        tools: parentTools,
      },
    ],
    getEnabledToolCategories: () => ['general' as ToolCategoryId],
    getCurrentVisibleToolNames: () => parentTools.map((tool) => tool.name),
    setCurrentVisibleToolNames: () => undefined,
    codingSession: {
      enableToolCategories: () => ['general' as ToolCategoryId],
      getEnabledToolCategories: () => ['general' as ToolCategoryId],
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
    allowedCategories: ['general'],
    getAllowedSubAgentTools: (tools = []) => tools,
    getToolNamesForCategories: () => parentTools.map((tool) => tool.name),
    log: {},
  })

  const allToolNames = childCtx.listTools('all').map((tool) => tool.name)
  const enabledToolNames = childCtx.listTools().map((tool) => tool.name)

  assert.ok(enabledToolNames.includes('child_visible_tool'))
  for (const toolName of safeResidentControls) {
    assert.ok(allToolNames.includes(toolName), `${toolName} should remain available`)
  }
  for (const toolName of blockedControls) {
    assert.equal(allToolNames.includes(toolName), false, `${toolName} should stay parent-only`)
    assert.equal(enabledToolNames.includes(toolName), false, `${toolName} should stay disabled`)
  }
})

test('sub-agent context disables inherited background command startup', () => {
  const parentCtx = {
    abortSignal: new AbortController().signal,
    log: {},
    role: {
      id: 'coder' as AgentRoleId,
      label: 'Coder',
      description: 'Parent role',
      nextAllowedRoles: [] as AgentRoleId[],
    },
    listTools: () => [childTool],
    listToolCategories: () => [
      {
        category: ToolCategoryDefinitions['workspace-execute'],
        enabled: true,
        tools: [childTool],
      },
    ],
    getEnabledToolCategories: () => ['workspace-execute' as ToolCategoryId],
    getCurrentVisibleToolNames: () => ['child_visible_tool'],
    setCurrentVisibleToolNames: () => undefined,
    codingSession: {
      enableToolCategories: () => ['workspace-execute' as ToolCategoryId],
      getEnabledToolCategories: () => ['workspace-execute' as ToolCategoryId],
      getEnabledPromptFeatures: () => [] as ChatPromptFeatureId[],
      hasToolCategoryAccess: () => true,
      isToolCategoryAllowed: () => true,
    },
    system: {
      canStartBackgroundCommands: () => true,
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
    allowedCategories: ['workspace-execute'],
    getAllowedSubAgentTools: (tools = []) => tools,
    getToolNamesForCategories: () => ['child_visible_tool'],
    log: {},
  })

  assert.equal(parentCtx.system.canStartBackgroundCommands(), true)
  assert.equal(childCtx.system.canStartBackgroundCommands(), false)
})
