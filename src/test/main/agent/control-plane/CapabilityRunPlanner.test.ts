/**
 * @test-meta
 * title: Agent runtime capability planner
 * summary: 主进程 · 智能体：验证控制面保留当前工具预加载、保护工具和预算行为。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { capabilityRunPlanner } from '@velaros/agent-runtime'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import type { ToolCategoryId, ToolDescriptor } from '@velaros/core/types'

const ToolSpaceTools = [
  'tool_reflect',
  'tool_map',
  'tool_find',
  'tool_page',
  'tool_read',
  'tool_replace',
]

function descriptor(name: string, categoryId: ToolCategoryId): ToolDescriptor {
  return {
    name,
    description: `${name} description`,
    permissions: [],
    categoryId,
    systemEnabled: true,
  }
}

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

test('planCapabilityRun preloads workspace inspection and forces tool_find', () => {
  const categories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: ToolSpaceTools.map((name) => descriptor(name, 'general')),
    },
    {
      category: { id: 'workspace-inspect' as ToolCategoryId },
      tools: [
        descriptor(WorkspaceKernelToolNames.status, 'workspace-inspect'),
        descriptor(WorkspaceKernelToolNames.read, 'workspace-inspect'),
        descriptor(WorkspaceKernelToolNames.search, 'workspace-inspect'),
      ],
    },
  ]

  const plan = capabilityRunPlanner.plan({
    messages: [user('去读代码，根据当前系统实现判断')],
    runProfile: 'balanced',
    configuredTools: [
      ...ToolSpaceTools,
      WorkspaceKernelToolNames.status,
      WorkspaceKernelToolNames.read,
      WorkspaceKernelToolNames.search,
    ],
    roleAllowedTools: [
      ...ToolSpaceTools,
      WorkspaceKernelToolNames.status,
      WorkspaceKernelToolNames.read,
      WorkspaceKernelToolNames.search,
    ],
    currentVisibleToolNames: ToolSpaceTools,
    enabledToolCategoryIds: ['general'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: [],
    visibleEnabledToolCategories: [categories[0]],
    runtimeToolCategories: categories,
    allowedToolCategoryIds: ['general', 'workspace-inspect'],
    hasWorkspaceRoot: true,
    turn: 1,
    toolSchemaChars: Object.fromEntries(
      [
        ...ToolSpaceTools,
        WorkspaceKernelToolNames.status,
        WorkspaceKernelToolNames.read,
        WorkspaceKernelToolNames.search,
      ].map((name) => [name, 100])
    ),
    toolSchemaCharBudget: 100_000,
    toolUsageScores: {},
  })

  assert.deepEqual(plan.requestedCategories, ['workspace-inspect'])
  assert.equal(plan.forcedToolChoice?.toolName, 'tool_find')
  assert.ok(plan.residentToolNames.includes(WorkspaceKernelToolNames.read))
})

test('planCapabilityRun does not pass illegal forced toolChoice when discovery tool is dropped', () => {
  const plan = capabilityRunPlanner.plan({
    messages: [user('去读代码')],
    runProfile: 'balanced',
    configuredTools: [],
    roleAllowedTools: [],
    currentVisibleToolNames: [],
    enabledToolCategoryIds: ['general'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: [],
    visibleEnabledToolCategories: [],
    runtimeToolCategories: [],
    allowedToolCategoryIds: ['general', 'workspace-inspect'],
    hasWorkspaceRoot: true,
    turn: 1,
    toolSchemaChars: {},
    toolSchemaCharBudget: 100_000,
    toolUsageScores: {},
  })

  assert.equal(plan.forcedToolChoice, undefined)
  assert.deepEqual(plan.pageFaults, [
    {
      toolName: 'tool_find',
      reason: 'role-boundary',
      recoveryHint: 'stop',
    },
  ])
})

test('planCapabilityRun reports newly evicted page-in tools as schema budget page faults', () => {
  const largeToolNames = ['large_a', 'large_b']
  const collectorInputs: string[][] = []
  const plan = capabilityRunPlanner.plan({
    messages: [user('你好')],
    runProfile: 'balanced',
    configuredTools: largeToolNames,
    roleAllowedTools: largeToolNames,
    currentVisibleToolNames: largeToolNames,
    enabledToolCategoryIds: ['general'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: largeToolNames,
    visibleEnabledToolCategories: [
      {
        category: { id: 'general' as ToolCategoryId },
        tools: largeToolNames.map((name) => descriptor(name, 'general')),
      },
    ],
    runtimeToolCategories: [
      {
        category: { id: 'general' as ToolCategoryId },
        tools: largeToolNames.map((name) => descriptor(name, 'general')),
      },
    ],
    allowedToolCategoryIds: ['general'],
    hasWorkspaceRoot: true,
    turn: 1,
    toolSchemaChars: Object.fromEntries(largeToolNames.map((name) => [name, 100])),
    toolSchemaCharBudget: 150,
    toolUsageScores: {},
    collectNewlyEvictedPagedInTools: (toolNames) => {
      collectorInputs.push([...toolNames])
      return toolNames
    },
  })

  assert.deepEqual(collectorInputs, [['large_b']])
  assert.deepEqual(plan.pageFaults, [
    {
      toolName: 'large_b',
      categoryId: 'general',
      reason: 'schema-budget',
      recoveryHint: 'page-out-other-tools',
    },
  ])
})

test('planCapabilityRun clears page-in eviction reports when no page-in tools are dropped', () => {
  const largeToolNames = ['large_a', 'large_b']
  const collectorInputs: string[][] = []
  const plan = capabilityRunPlanner.plan({
    messages: [user('你好')],
    runProfile: 'balanced',
    configuredTools: largeToolNames,
    roleAllowedTools: largeToolNames,
    currentVisibleToolNames: largeToolNames,
    enabledToolCategoryIds: ['general'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: largeToolNames,
    visibleEnabledToolCategories: [
      {
        category: { id: 'general' as ToolCategoryId },
        tools: largeToolNames.map((name) => descriptor(name, 'general')),
      },
    ],
    runtimeToolCategories: [
      {
        category: { id: 'general' as ToolCategoryId },
        tools: largeToolNames.map((name) => descriptor(name, 'general')),
      },
    ],
    allowedToolCategoryIds: ['general'],
    hasWorkspaceRoot: true,
    turn: 1,
    toolSchemaChars: Object.fromEntries(largeToolNames.map((name) => [name, 100])),
    toolSchemaCharBudget: 500,
    toolUsageScores: {},
    collectNewlyEvictedPagedInTools: (toolNames) => {
      collectorInputs.push([...toolNames])
      return toolNames
    },
  })

  assert.deepEqual(collectorInputs, [[]])
  assert.deepEqual(plan.pageFaults, [])
})
