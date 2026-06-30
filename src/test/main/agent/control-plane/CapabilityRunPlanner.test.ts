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

type CountedArrayMethod = 'map' | 'filter' | 'flatMap' | 'some'

function countArrayHelperCalls<T>(
  array: T[],
  methods: readonly CountedArrayMethod[]
): Record<CountedArrayMethod, number> {
  const counters: Record<CountedArrayMethod, number> = {
    map: 0,
    filter: 0,
    flatMap: 0,
    some: 0,
  }

  for (const method of methods) {
    const original = Array.prototype[method] as unknown as (
      this: T[],
      ...args: unknown[]
    ) => unknown
    Object.defineProperty(array, method, {
      configurable: true,
      value: function countedArrayHelper(this: T[], ...args: unknown[]) {
        counters[method] += 1
        return original.apply(this, args)
      },
    })
  }

  return counters
}

test('planCapabilityRun preloads workspace inspection and forces tool_map', () => {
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
    // 模糊意图（capability-uncertainty）触发强制发现，同时仍预载 workspace-inspect。
    messages: [user('我不确定用什么工具读代码，根据当前系统实现判断')],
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
  assert.equal(plan.forcedToolChoice?.toolName, 'tool_map')
  assert.ok(plan.residentToolNames.includes(WorkspaceKernelToolNames.read))
})

test('planCapabilityRun exposes individually page-in tools even when their category is not enabled', () => {
  const runCommand = WorkspaceKernelToolNames.runCommand
  const categories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: ToolSpaceTools.map((name) => descriptor(name, 'general')),
    },
    {
      category: { id: 'workspace-execute' as ToolCategoryId },
      tools: [descriptor(runCommand, 'workspace-execute')],
    },
  ]

  const plan = capabilityRunPlanner.plan({
    messages: [user('继续')],
    runProfile: 'balanced',
    configuredTools: [...ToolSpaceTools, runCommand],
    roleAllowedTools: [...ToolSpaceTools, runCommand],
    currentVisibleToolNames: ToolSpaceTools,
    enabledToolCategoryIds: ['general'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: [runCommand],
    visibleEnabledToolCategories: [categories[0]],
    runtimeToolCategories: categories,
    allowedToolCategoryIds: ['general', 'workspace-execute'],
    hasWorkspaceRoot: true,
    turn: 2,
    toolSchemaChars: Object.fromEntries(
      [...ToolSpaceTools, runCommand].map((name) => [name, 100])
    ),
    toolSchemaCharBudget: 100_000,
    toolUsageScores: {},
  })

  assert.ok(plan.baseAllowedToolNames.includes(runCommand))
  assert.ok(plan.residentToolNames.includes(runCommand))
})

test('planCapabilityRun does not pass illegal forced toolChoice when discovery tool is dropped', () => {
  const plan = capabilityRunPlanner.plan({
    // 模糊意图请求强制发现，但 tool_map 不在可见集 → 不下发非法 toolChoice，记一条 role-boundary 缺页。
    messages: [user('我不确定用什么工具读代码')],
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
      toolName: 'tool_map',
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

test('resolveProtectedTools collects workspace and budget protection without repeated array helpers', () => {
  const enabledToolCategories = [
    {
      category: { id: 'workspace-inspect' as ToolCategoryId },
      tools: [
        descriptor(WorkspaceKernelToolNames.read, 'workspace-inspect'),
        descriptor('workspace_other', 'workspace-inspect'),
      ],
    },
    {
      category: { id: 'custom' as ToolCategoryId },
      tools: [descriptor('custom_budget_tool', 'custom' as ToolCategoryId)],
    },
  ]
  const categoryHelperCalls = countArrayHelperCalls(enabledToolCategories, [
    'flatMap',
    'some',
  ])
  const toolHelperCalls: Array<Record<CountedArrayMethod, number>> = []
  for (const entry of enabledToolCategories) {
    toolHelperCalls.push(countArrayHelperCalls(entry.tools, ['map']))
  }

  const protectedTools = capabilityRunPlanner.resolveProtectedTools({
    enabledToolCategories,
    budgetOverrideToolCategoryIds: ['custom' as ToolCategoryId],
    budgetOverrideToolNames: ['manual_budget_tool'],
  })

  assert.ok(protectedTools.includes(WorkspaceKernelToolNames.read))
  assert.ok(protectedTools.includes('custom_budget_tool'))
  assert.ok(protectedTools.includes('manual_budget_tool'))
  assert.deepEqual(categoryHelperCalls, {
    map: 0,
    filter: 0,
    flatMap: 0,
    some: 0,
  })
  assert.equal(
    toolHelperCalls.reduce((sum, counters) => sum + counters.map, 0),
    0
  )
})

test('planCapabilityRun derives enabled tool artifacts without repeated array helpers', () => {
  const enabledToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_request', 'general'),
        descriptor('tool_map', 'general'),
      ],
    },
    {
      category: { id: 'workspace-inspect' as ToolCategoryId },
      tools: [descriptor(WorkspaceKernelToolNames.read, 'workspace-inspect')],
    },
  ]
  const categoryHelperCalls = countArrayHelperCalls(enabledToolCategories, [
    'flatMap',
    'some',
  ])
  const toolHelperCalls: Array<Record<CountedArrayMethod, number>> = []
  for (const entry of enabledToolCategories) {
    toolHelperCalls.push(countArrayHelperCalls(entry.tools, ['map']))
  }
  const originalResolveToolCategoriesForExposure =
    capabilityRunPlanner.resolveToolCategoriesForExposure
  const plannerOverride = capabilityRunPlanner as unknown as {
    resolveToolCategoriesForExposure: typeof originalResolveToolCategoriesForExposure
  }
  plannerOverride.resolveToolCategoriesForExposure = (() =>
    enabledToolCategories) as typeof originalResolveToolCategoriesForExposure

  try {
    const plan = capabilityRunPlanner.plan({
      messages: [user('继续')],
      runProfile: 'balanced',
      configuredTools: [
        'tool_request',
        'tool_map',
        WorkspaceKernelToolNames.read,
      ],
      roleAllowedTools: [
        'tool_request',
        'tool_map',
        WorkspaceKernelToolNames.read,
      ],
      currentVisibleToolNames: ['tool_request', 'tool_map'],
      enabledToolCategoryIds: ['general', 'workspace-inspect'],
      budgetOverrideToolCategoryIds: [],
      budgetOverrideToolNames: [],
      visibleEnabledToolCategories: [],
      runtimeToolCategories: [],
      allowedToolCategoryIds: ['general', 'workspace-inspect'],
      hasWorkspaceRoot: true,
      turn: 1,
      toolSchemaChars: {
        tool_request: 100,
        tool_map: 100,
        [WorkspaceKernelToolNames.read]: 100,
      },
      toolSchemaCharBudget: 100_000,
      toolUsageScores: {},
    })

    assert.ok(plan.baseAllowedToolNames.includes(WorkspaceKernelToolNames.read))
  } finally {
    plannerOverride.resolveToolCategoriesForExposure =
      originalResolveToolCategoriesForExposure
  }

  assert.deepEqual(categoryHelperCalls, {
    map: 0,
    filter: 0,
    flatMap: 0,
    some: 0,
  })
  assert.equal(
    toolHelperCalls.reduce((sum, counters) => sum + counters.map, 0),
    0
  )
})
