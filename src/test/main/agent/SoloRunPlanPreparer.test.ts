/**
 * @test-meta
 * title: Solo run plan preparer
 * summary: 主进程 · 智能体：验证 SoloLoop 运行侧 run plan 准备与工具空间副作用编排。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { prepareSoloRunPlanForTurn, SessionToolAllocator } from '@velaros/agent-runtime'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import type {
  ChatPromptFeatureId,
  RunProfileSelectionId,
  ThinkingDepth,
  ToolCategoryId,
  ToolDescriptor,
  ToolSurfaceProfileId,
} from '@velaros/core/types'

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

type CountedArrayMethod = 'map' | 'filter' | 'flatMap'

function countArrayHelperCalls<T>(
  array: T[],
  methods: readonly CountedArrayMethod[]
): Record<CountedArrayMethod, number> {
  const counters: Record<CountedArrayMethod, number> = {
    map: 0,
    filter: 0,
    flatMap: 0,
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

test('prepareSoloRunPlanForTurn applies run profile and capability page-in side effects', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_map', 'general'),
        descriptor('tool_find', 'general'),
        descriptor('visualize_read_me', 'general'),
        descriptor('show_widget', 'general'),
      ],
    },
    {
      category: { id: 'workspace-inspect' as ToolCategoryId },
      tools: [descriptor(WorkspaceKernelToolNames.read, 'workspace-inspect')],
    },
    {
      category: { id: 'web' as ToolCategoryId },
      tools: [descriptor('web_search', 'web')],
    },
    {
      category: { id: 'knowledge' as ToolCategoryId },
      tools: [descriptor('knowledge_search', 'knowledge')],
    },
  ]
  // 模糊意图触发强制发现（bootstrapToolChoice=tool_map），同时仍预载 workspace-inspect。
  const history = [user('我不确定用什么工具读代码，根据当前系统实现判断')] satisfies ModelMessage[]
  const enabledCategories: ToolCategoryId[] = ['general']
  const enableCalls: Array<{ categories: ToolCategoryId[]; reason: string | undefined }> = []
  const visibleToolSets: string[][] = []
  const thinkingDepths: ThinkingDepth[] = []
  const toolSurfaceProfiles: ToolSurfaceProfileId[] = []
  const logged: Array<{ message: string; payload: unknown }> = []
  const allowedCategoryIds = new Set<ToolCategoryId>([
    'general',
    'workspace-inspect',
    'web',
    'knowledge',
  ])
  let usableContextWindow: number | null = null
  let bootstrapState: unknown = null
  let toolSchemaCandidates: string[] = []

  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'auto',
    enableToolCategories: (categories: ToolCategoryId[], reason?: string): ToolCategoryId[] => {
      enableCalls.push({ categories: [...categories], reason })
      for (const category of categories) {
        if (!enabledCategories.includes(category)) {
          enabledCategories.push(category)
        }
      }
      return categories
    },
    getEnabledToolCategories: () => [...enabledCategories],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => {
      thinkingDepths.push(thinkingDepth)
      return thinkingDepth
    },
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => {
      toolSurfaceProfiles.push(profile)
      return profile
    },
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: (categoryId: ToolCategoryId) => allowedCategoryIds.has(categoryId),
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: (tokens: number | null) => {
      usableContextWindow = tokens
    },
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => true,
    getCurrentVisibleToolNames: () => ['tool_map', 'tool_find'],
    setCurrentVisibleToolNames: (toolNames: string[]) => {
      visibleToolSets.push([...toolNames])
    },
    listToolCategories: (scope?: 'enabled' | 'all' | 'system-enabled') => {
      if (scope === 'all') return runtimeToolCategories
      return runtimeToolCategories.filter((entry) =>
        enabledCategories.includes(entry.category.id)
      )
    },
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history,
    configuredTools: [
      'tool_map',
      'tool_find',
      'visualize_read_me',
      'show_widget',
      WorkspaceKernelToolNames.read,
      'web_search',
      'knowledge_search',
    ],
    roleAllowedTools: [
      'tool_map',
      'tool_find',
      'visualize_read_me',
      'show_widget',
      WorkspaceKernelToolNames.read,
      'web_search',
      'knowledge_search',
    ],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: (_context, tools) => {
        toolSchemaCandidates = [...tools]
        return Object.fromEntries(tools.map((toolName) => [toolName, 100]))
      },
    },
    bootstrapState: {},
    setBootstrapState: (state) => {
      bootstrapState = state
    },
    log: {
      info: (message: string, payload: unknown) => {
        logged.push({ message, payload })
      },
    },
  })

  assert.equal(result.runProfile, 'balanced')
  assert.equal(thinkingDepths.at(-1), 'balanced')
  assert.equal(toolSurfaceProfiles.at(-1), 'direct')
  assert.equal(
    enableCalls.some((entry) => entry.reason === 'run profile expanded'),
    false
  )
  assert.ok(
    enableCalls.some(
      (entry) =>
        entry.reason === 'agent run plan: capability request' &&
        entry.categories.includes('workspace-inspect')
    )
  )
  assert.ok(result.allowedTools.includes('tool_map'))
  assert.ok(result.allowedTools.includes('visualize_read_me'))
  assert.ok(result.allowedTools.includes('show_widget'))
  assert.ok(result.allowedTools.includes(WorkspaceKernelToolNames.read))
  assert.equal(result.bootstrapToolChoice?.toolName, 'tool_map')
  assert.deepEqual(visibleToolSets, [[]])
  assert.ok(
    history.some((message) => String(message.content).includes('ContextOS 工具空间启动'))
  )
  assert.ok(usableContextWindow !== null && usableContextWindow > 0)
  assert.ok(toolSchemaCandidates.includes(WorkspaceKernelToolNames.read))
  assert.deepEqual(
    result.enabledToolDescriptors.map((tool) => tool.name),
    ['tool_map', 'tool_find', 'visualize_read_me', 'show_widget', WorkspaceKernelToolNames.read]
  )
  assert.deepEqual(
    result.promptToolCategories.enabled.map((entry) => entry.category.id),
    ['general', 'workspace-inspect']
  )
  assert.deepEqual(
    result.promptToolCategories.all.map((entry) => entry.category.id),
    ['general', 'workspace-inspect', 'web', 'knowledge']
  )
  assert.ok(bootstrapState && typeof bootstrapState === 'object')
  assert.equal(logged.at(-1)?.message, 'tool-space bootstrap forced discovery')
})

test('prepareSoloRunPlanForTurn protects plan update and choice card tools when Plan prompt feature is selected', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_map', 'general'),
        descriptor('create_goal', 'general'),
        descriptor('update_plan', 'general'),
        descriptor('show_user_action_cards', 'general'),
      ],
    },
  ]
  const enabledCategories: ToolCategoryId[] = ['general']
  const visibleToolSets: string[][] = []
  const toolSchemaCandidates: string[][] = []
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'balanced',
    enableToolCategories: (categories: ToolCategoryId[]) => {
      for (const category of categories) {
        if (!enabledCategories.includes(category)) enabledCategories.push(category)
      }
      return categories
    },
    getEnabledToolCategories: () => [...enabledCategories],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: (categoryId: ToolCategoryId) => categoryId === 'general',
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: () => undefined,
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => false,
    getCurrentVisibleToolNames: () => ['tool_map'],
    setCurrentVisibleToolNames: (toolNames: string[]) => {
      visibleToolSets.push([...toolNames])
    },
    listToolCategories: () => runtimeToolCategories,
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('严格按 goal + plan 执行')],
    configuredTools: ['tool_map', 'create_goal', 'update_plan', 'show_user_action_cards'],
    roleAllowedTools: ['tool_map', 'create_goal', 'update_plan', 'show_user_action_cards'],
    promptFeatures: ['plan' as ChatPromptFeatureId],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: (_context, tools) => {
        toolSchemaCandidates.push([...tools])
        return Object.fromEntries(tools.map((toolName) => [toolName, 100]))
      },
    },
    bootstrapState: {},
    setBootstrapState: () => undefined,
    log: {
      info: () => undefined,
    },
  })

  assert.ok(visibleToolSets.some((tools) => tools.isEmpty))
  assert.ok(toolSchemaCandidates.at(-1)?.includes('update_plan'))
  assert.ok(toolSchemaCandidates.at(-1)?.includes('show_user_action_cards'))
  assert.ok(result.protectedTools.includes('update_plan'))
  assert.ok(result.protectedTools.includes('show_user_action_cards'))
  assert.ok(result.allowedTools.includes('update_plan'))
  assert.ok(result.allowedTools.includes('show_user_action_cards'))
})

test('prepareSoloRunPlanForTurn keeps goal lifecycle tools out of default non-goal turns', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_map', 'general'),
        descriptor('get_goal', 'general'),
        descriptor('create_goal', 'general'),
        descriptor('update_goal', 'general'),
      ],
    },
  ]
  const enabledCategories: ToolCategoryId[] = ['general']
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'balanced',
    enableToolCategories: (categories: ToolCategoryId[]) => {
      for (const category of categories) {
        if (!enabledCategories.includes(category)) enabledCategories.push(category)
      }
      return categories
    },
    getEnabledToolCategories: () => [...enabledCategories],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: (categoryId: ToolCategoryId) => categoryId === 'general',
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: () => undefined,
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => false,
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => undefined,
    listToolCategories: () => runtimeToolCategories,
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('你好')],
    configuredTools: ['tool_map', 'get_goal', 'create_goal', 'update_goal'],
    roleAllowedTools: ['tool_map', 'get_goal', 'create_goal', 'update_goal'],
    promptFeatures: [],
    goalMode: false,
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {},
    bootstrapState: {},
    setBootstrapState: () => undefined,
    log: {
      info: () => undefined,
    },
  })

  assert.ok(result.allowedTools.includes('tool_map'))
  assert.ok(!result.allowedTools.includes('get_goal'))
  assert.ok(!result.allowedTools.includes('create_goal'))
  assert.ok(!result.allowedTools.includes('update_goal'))
  assert.ok(!result.protectedTools.includes('create_goal'))
})

test('prepareSoloRunPlanForTurn protects goal lifecycle tools when goal mode is enabled', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_map', 'general'),
        descriptor('get_goal', 'general'),
        descriptor('create_goal', 'general'),
        descriptor('update_goal', 'general'),
      ],
    },
  ]
  const enabledCategories: ToolCategoryId[] = ['general']
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'balanced',
    enableToolCategories: (categories: ToolCategoryId[]) => {
      for (const category of categories) {
        if (!enabledCategories.includes(category)) enabledCategories.push(category)
      }
      return categories
    },
    getEnabledToolCategories: () => [...enabledCategories],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: (categoryId: ToolCategoryId) => categoryId === 'general',
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: () => undefined,
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => false,
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => undefined,
    listToolCategories: () => runtimeToolCategories,
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('持续推进直到修好这个问题')],
    configuredTools: ['tool_map', 'get_goal', 'create_goal', 'update_goal'],
    roleAllowedTools: ['tool_map', 'get_goal', 'create_goal', 'update_goal'],
    promptFeatures: [],
    goalMode: true,
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {},
    bootstrapState: {},
    setBootstrapState: () => undefined,
    log: {
      info: () => undefined,
    },
  })

  assert.ok(result.allowedTools.includes('get_goal'))
  assert.ok(result.allowedTools.includes('create_goal'))
  assert.ok(result.allowedTools.includes('update_goal'))
  assert.ok(result.protectedTools.includes('get_goal'))
  assert.ok(result.protectedTools.includes('create_goal'))
  assert.ok(result.protectedTools.includes('update_goal'))
})

test('prepareSoloRunPlanForTurn resolves auto profile from model catalog when runtime window is missing', async () => {
  const enabledCategories: ToolCategoryId[] = []
  const enabledByRunProfile: Array<{
    categories: ToolCategoryId[]
    reason: string | undefined
  }> = []
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'auto',
    enableToolCategories: (categories: ToolCategoryId[], reason?: string): ToolCategoryId[] => {
      enabledByRunProfile.push({ categories: [...categories], reason })
      return categories
    },
    getEnabledToolCategories: () => [...enabledCategories],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: () => true,
    getToolUsageScores: () => ({}),
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => false,
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => {},
    listToolCategories: () => [],
  }

  const compactResult = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('hello')],
    configuredTools: [],
    roleAllowedTools: [],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-5.3-codex-spark',
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: () => ({}),
    },
    bootstrapState: {},
    setBootstrapState: () => {},
    log: {
      info: () => {},
    },
  })

  assert.equal(compactResult.runProfile, 'compact')
  assert.equal(compactResult.resolvedRunProfile.reason, 'model-context-window<192000')

  const expandedResult = await prepareSoloRunPlanForTurn({
    turn: 2,
    history: [user('hello')],
    configuredTools: [],
    roleAllowedTools: [],
    roleRuntime: {
      providerId: 'anthropic',
      model: 'claude-sonnet-4-6',
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: () => ({}),
    },
    bootstrapState: {},
    setBootstrapState: () => {},
    log: {
      info: () => {},
    },
  })

  assert.equal(expandedResult.runProfile, 'expanded')
  assert.equal(expandedResult.resolvedRunProfile.reason, 'model-context-window>=1000000')
  assert.ok(
    enabledByRunProfile.some(
      (entry) =>
        entry.reason === 'run profile expanded' &&
        entry.categories.includes('web') &&
        entry.categories.includes('knowledge')
    )
  )
})

test('prepareSoloRunPlanForTurn applies tool allocator leases before exposure budgeting', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_request', 'general'),
        descriptor('tool_map', 'general'),
        descriptor('workspace_roots', 'general'),
        descriptor('show_user_action_cards', 'general'),
        descriptor('run_command', 'general'),
      ],
    },
    {
      category: { id: 'workspace-inspect' as ToolCategoryId },
      tools: [descriptor(WorkspaceKernelToolNames.read, 'workspace-inspect')],
    },
    {
      category: { id: 'workspace-edit' as ToolCategoryId },
      tools: [descriptor(WorkspaceKernelToolNames.applyEdit, 'workspace-edit')],
    },
  ]
  const enabledCategories: ToolCategoryId[] = ['general']
  const enableCalls: Array<{ categories: ToolCategoryId[]; reason: string | undefined }> = []
  const enabledToolNames: string[][] = []
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'balanced',
    enableToolCategories: (categories: ToolCategoryId[], reason?: string): ToolCategoryId[] => {
      enableCalls.push({ categories: [...categories], reason })
      for (const category of categories) {
        if (!enabledCategories.includes(category)) enabledCategories.push(category)
      }
      return [...enabledCategories]
    },
    enableToolNames: (toolNames: string[], _reason?: string) => {
      enabledToolNames.push([...toolNames])
      return toolNames
    },
    getEnabledToolCategories: () => [...enabledCategories],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: () => true,
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: () => undefined,
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => true,
    getCurrentVisibleToolNames: () => ['tool_request', 'tool_map'],
    setCurrentVisibleToolNames: () => undefined,
    listToolCategories: (scope?: 'enabled' | 'all' | 'system-enabled') => {
      if (scope === 'all') return runtimeToolCategories
      return runtimeToolCategories.filter((entry) =>
        enabledCategories.includes(entry.category.id)
      )
    },
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('你好')],
    configuredTools: runtimeToolCategories.flatMap((entry) =>
      entry.tools.map((tool) => tool.name)
    ),
    roleAllowedTools: runtimeToolCategories.flatMap((entry) =>
      entry.tools.map((tool) => tool.name)
    ),
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: (_context, tools) =>
        Object.fromEntries(tools.map((toolName) => [toolName, 100])),
    },
    bootstrapState: {},
    setBootstrapState: () => undefined,
    log: {
      info: () => undefined,
    },
    toolAllocator: new SessionToolAllocator(),
    toolAllocatorRequests: [
      {
        intent: 'Need workspace read and edit tools',
        operations: ['read', 'edit'],
        reason: 'User requested a code change',
      },
    ],
  } as Parameters<typeof prepareSoloRunPlanForTurn>[0] & {
    toolAllocator: SessionToolAllocator
    toolAllocatorRequests: Array<{
      intent: string
      operations: Array<'read' | 'edit'>
      reason: string
    }>
  })

  assert.ok(result.allowedTools.includes(WorkspaceKernelToolNames.read))
  assert.ok(result.allowedTools.includes(WorkspaceKernelToolNames.applyEdit))
  assert.ok(
    enableCalls.some(
      (entry) =>
        entry.reason === 'tool allocator lease' &&
        entry.categories.includes('workspace-inspect') &&
        entry.categories.includes('workspace-edit')
    )
  )
  assert.ok(
    enabledToolNames.some((toolNames) =>
      toolNames.includes(WorkspaceKernelToolNames.applyEdit)
    )
  )
})

test('prepareSoloRunPlanForTurn keeps unmapped allocator requests deterministic', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_map', 'general'),
        descriptor('tool_replace', 'general'),
        descriptor('tool_read', 'general'),
      ],
    },
    {
      category: { id: 'web' as ToolCategoryId },
      tools: [descriptor('web_search', 'web')],
    },
  ]
  const enabledCategories: ToolCategoryId[] = ['general']
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'balanced',
    enableToolCategories: (categories: ToolCategoryId[]): ToolCategoryId[] => {
      for (const category of categories) {
        if (!enabledCategories.includes(category)) enabledCategories.push(category)
      }
      return [...enabledCategories]
    },
    enableToolNames: (toolNames: string[]) => toolNames,
    getEnabledToolCategories: () => [...enabledCategories],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: () => true,
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: () => undefined,
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => true,
    getCurrentVisibleToolNames: () => ['tool_map', 'tool_replace'],
    setCurrentVisibleToolNames: () => undefined,
    listToolCategories: (scope?: 'enabled' | 'all' | 'system-enabled') => {
      if (scope === 'all') return runtimeToolCategories
      return runtimeToolCategories.filter((entry) =>
        enabledCategories.includes(entry.category.id)
      )
    },
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('查一下最新资料')],
    configuredTools: ['tool_map', 'tool_replace', 'web_search'],
    roleAllowedTools: ['tool_map', 'tool_replace', 'web_search'],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: (_context, tools) =>
        Object.fromEntries(tools.map((toolName) => [toolName, 100])),
    },
    bootstrapState: {},
    setBootstrapState: () => undefined,
    log: {
      info: () => undefined,
    },
    toolAllocatorRequests: [
      {
        intent: 'Need current external information',
        operations: [],
        reason: 'Deterministic allocator has no explicit operation mapping',
      },
    ],
    toolAllocator: new SessionToolAllocator(),
  })

  assert.equal(result.toolAllocatorPlan?.advisor.called, false)
  assert.deepEqual(result.toolAllocatorPlan?.grantedCategoryIds, [])
  assert.deepEqual(result.toolAllocatorPlan?.deniedRequests, [])
  assert.equal(enabledCategories.includes('web'), false)
})

test('prepareSoloRunPlanForTurn ignores catalog-only tools while leasing runtime tools only', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_map', 'general'),
        descriptor('tool_replace', 'general'),
      ],
    },
  ]
  const catalogToolCategories = [
    ...runtimeToolCategories,
    {
      category: { id: 'browser' as ToolCategoryId },
      tools: [descriptor('browser_screenshot', 'browser')],
    },
  ]
  const enabledCategories: ToolCategoryId[] = ['general']
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'balanced',
    enableToolCategories: (categories: ToolCategoryId[]): ToolCategoryId[] => {
      for (const category of categories) {
        if (!enabledCategories.includes(category)) enabledCategories.push(category)
      }
      return [...enabledCategories]
    },
    enableToolNames: (toolNames: string[]) => toolNames,
    getEnabledToolCategories: () => [...enabledCategories],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: () => true,
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: () => undefined,
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => true,
    getCurrentVisibleToolNames: () => ['tool_map', 'tool_replace'],
    setCurrentVisibleToolNames: () => undefined,
    listToolCategories: (scope?: 'enabled' | 'all' | 'system-enabled' | 'catalog') => {
      if (scope === 'catalog') return catalogToolCategories
      if (scope === 'all') return runtimeToolCategories
      return runtimeToolCategories.filter((entry) =>
        enabledCategories.includes(entry.category.id)
      )
    },
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('控制浏览器截图')],
    configuredTools: ['tool_map', 'tool_replace'],
    roleAllowedTools: ['tool_map', 'tool_replace'],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: (_context, tools) =>
        Object.fromEntries(tools.map((toolName) => [toolName, 100])),
    },
    bootstrapState: {},
    setBootstrapState: () => undefined,
    log: {
      info: () => undefined,
    },
    toolAllocatorRequests: [
      {
        intent: 'Need browser screenshot',
        operations: ['browser'],
        reason: 'Runtime category is not implemented',
      },
    ],
    toolAllocator: new SessionToolAllocator(),
  })

  assert.deepEqual(result.toolAllocatorPlan?.grantedCategoryIds, [])
  assert.deepEqual(result.toolAllocatorPlan?.deniedRequests, [
    {
      operation: 'browser',
      categoryId: 'browser',
      code: 'not_implemented',
      message: '当前运行态没有注册 browser 分类工具。',
    },
  ])
  assert.equal(result.toolAllocatorPlan?.advisor.called, false)
  assert.equal(enabledCategories.includes('browser'), false)
})

test('prepareSoloRunPlanForTurn does not log allocator fallback for unmapped requests', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_map', 'general'),
        descriptor('tool_replace', 'general'),
      ],
    },
  ]
  const logged: Array<{ message: string; payload: unknown }> = []
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'balanced',
    enableToolCategories: (categories: ToolCategoryId[]): ToolCategoryId[] => categories,
    enableToolNames: (toolNames: string[]) => toolNames,
    getEnabledToolCategories: () => ['general' as ToolCategoryId],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: () => true,
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: () => undefined,
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => true,
    getCurrentVisibleToolNames: () => ['tool_map', 'tool_replace'],
    setCurrentVisibleToolNames: () => undefined,
    listToolCategories: () => runtimeToolCategories,
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('查一下最新资料')],
    configuredTools: ['tool_map', 'tool_replace'],
    roleAllowedTools: ['tool_map', 'tool_replace'],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: (_context, tools) =>
        Object.fromEntries(tools.map((toolName) => [toolName, 100])),
    },
    bootstrapState: {},
    setBootstrapState: () => undefined,
    log: {
      info: (message: string, payload: unknown) => {
        logged.push({ message, payload })
      },
    },
    toolAllocatorRequests: [
      {
        intent: 'Need additional tools',
        operations: [],
        reason: 'Deterministic allocator has no explicit operation mapping',
      },
    ],
    toolAllocator: new SessionToolAllocator(),
  })

  assert.equal(result.toolAllocatorPlan?.advisor.called, false)
  assert.equal(result.toolAllocatorPlan?.advisor.error, undefined)
  assert.equal(
    logged.some((entry) => entry.message === 'tool allocator fallback'),
    false
  )
})

test('prepareSoloRunPlanForTurn skips allocator catalog and advisor for low-signal turns without requests', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_request', 'general'),
        descriptor('tool_map', 'general'),
      ],
    },
  ]
  let categoryListCalls = 0
  const telemetry: unknown[] = []
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'balanced',
    enableToolCategories: (categories: ToolCategoryId[]): ToolCategoryId[] => categories,
    enableToolNames: (toolNames: string[]) => toolNames,
    getEnabledToolCategories: () => ['general' as ToolCategoryId],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: () => true,
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: () => undefined,
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
    pruneExpiredToolNameLeases: () => [],
    recordTurnPlanningTelemetry: (entry: unknown) => {
      telemetry.push(entry)
    },
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => true,
    getCurrentVisibleToolNames: () => ['tool_request', 'tool_map'],
    setCurrentVisibleToolNames: () => undefined,
    listToolCategories: (scope?: 'enabled' | 'all' | 'system-enabled' | 'catalog') => {
      categoryListCalls += 1
      if (scope === 'catalog') {
        throw new Error('low-signal turns should not read allocator catalog')
      }
      return runtimeToolCategories
    },
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('继续')],
    configuredTools: ['tool_map', 'tool_replace'],
    roleAllowedTools: ['tool_map', 'tool_replace'],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: (_context, tools) =>
        Object.fromEntries(tools.map((toolName) => [toolName, 100])),
    },
    bootstrapState: {},
    setBootstrapState: () => undefined,
    log: {
      info: () => undefined,
    },
    toolAllocator: new SessionToolAllocator(),
  })

  assert.equal(result.toolAllocatorPlan, null)
  assert.equal(categoryListCalls, 2)
  assert.equal((telemetry[0] as { categoryListCalls?: number }).categoryListCalls, 2)
  assert.equal(
    (telemetry[0] as { allocatorCatalogCategoryCount?: number }).allocatorCatalogCategoryCount,
    1
  )
})

test('prepareSoloRunPlanForTurn derives runtime category artifacts without repeated array helpers', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_request', 'general'),
        descriptor('tool_map', 'general'),
      ],
    },
    {
      category: { id: 'web' as ToolCategoryId },
      tools: [descriptor('web_search', 'web')],
    },
  ]
  const visibleEnabledToolCategories = [
    {
      category: runtimeToolCategories[0].category,
      tools: [...runtimeToolCategories[0].tools],
    },
  ]
  const runtimeCategoryHelperCalls = countArrayHelperCalls(runtimeToolCategories, [
    'map',
    'filter',
    'flatMap',
  ])
  const runtimeToolHelperCalls: Array<Record<CountedArrayMethod, number>> = []
  for (const entry of runtimeToolCategories) {
    runtimeToolHelperCalls.push(countArrayHelperCalls(entry.tools, ['map']))
  }
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'balanced',
    enableToolCategories: (categories: ToolCategoryId[]): ToolCategoryId[] => categories,
    enableToolNames: (toolNames: string[]) => toolNames,
    getEnabledToolCategories: () => ['general' as ToolCategoryId],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: () => true,
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: () => undefined,
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => true,
    getCurrentVisibleToolNames: () => ['tool_request', 'tool_map'],
    setCurrentVisibleToolNames: () => undefined,
    listToolCategories: (scope?: 'enabled' | 'all' | 'system-enabled' | 'catalog') => {
      if (scope === 'enabled') return visibleEnabledToolCategories
      return runtimeToolCategories
    },
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('继续')],
    configuredTools: ['tool_request', 'tool_map', 'web_search'],
    roleAllowedTools: ['tool_request', 'tool_map', 'web_search'],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: (_context, tools) =>
        Object.fromEntries(tools.map((toolName) => [toolName, 100])),
    },
    bootstrapState: {},
    setBootstrapState: () => undefined,
    log: {
      info: () => undefined,
    },
  })

  assert.deepEqual(
    result.enabledToolDescriptors.map((tool) => tool.name),
    ['tool_request', 'tool_map']
  )
  assert.deepEqual(
    result.promptToolCategories.enabled.map((entry) => entry.category.id),
    ['general']
  )
  assert.deepEqual(runtimeCategoryHelperCalls, {
    map: 0,
    filter: 0,
    flatMap: 0,
  })
  assert.equal(
    runtimeToolHelperCalls.reduce((sum, counters) => sum + counters.map, 0),
    0
  )
})

test('prepareSoloRunPlanForTurn reuses stable planning snapshots across turns', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_request', 'general'),
        descriptor('tool_map', 'general'),
      ],
    },
  ]
  const snapshots = new Map<string, unknown>()
  const telemetry: unknown[] = []
  let listCalls = 0
  let schemaEstimateCalls = 0
  const codingSession = {
    getRunProfile: (): RunProfileSelectionId => 'balanced',
    enableToolCategories: (categories: ToolCategoryId[]): ToolCategoryId[] => categories,
    enableToolNames: (toolNames: string[]) => toolNames,
    getEnabledToolCategories: () => ['general' as ToolCategoryId],
    setThinkingDepth: (thinkingDepth: ThinkingDepth) => thinkingDepth,
    setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
    getBudgetOverrideToolCategories: () => [],
    getBudgetOverrideToolNames: () => [],
    isToolCategoryAllowed: () => true,
    getToolUsageScores: () => ({}),
    setUsableContextWindowTokens: () => undefined,
    collectNewlyEvictedPagedInTools: (evictedToolNames: readonly string[]) => [
      ...evictedToolNames,
    ],
    getSnapshot: () => ({ hasWorkspaceInspection: false, needsChangeInspection: false }),
    pruneExpiredToolNameLeases: () => [],
    getTurnPlanningSnapshot: <TSnapshot = unknown>(signature: string) =>
      (snapshots.get(signature) as TSnapshot | undefined) ?? null,
    setTurnPlanningSnapshot: (signature: string, snapshot: unknown) => {
      snapshots.set(signature, snapshot)
    },
    getToolSchemaBudgetScale: () => 0.5,
    recordTurnPlanningTelemetry: (entry: unknown) => {
      telemetry.push(entry)
    },
  }
  const toolContext = {
    codingSession,
    hasWorkspaceRoot: () => true,
    getCurrentVisibleToolNames: () => ['tool_request', 'tool_map'],
    setCurrentVisibleToolNames: () => undefined,
    listToolCategories: () => {
      listCalls += 1
      return runtimeToolCategories
    },
  }
  const input = {
    history: [user('继续')],
    configuredTools: ['tool_request', 'tool_map'],
    roleAllowedTools: ['tool_request', 'tool_map'],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 500_000,
    },
    toolContext,
    toolRegistry: {
      estimateToolSerializedCharsByName: (_context: unknown, tools: string[]) => {
        schemaEstimateCalls += 1
        return Object.fromEntries(tools.map((toolName) => [toolName, 100]))
      },
    },
    bootstrapState: {},
    setBootstrapState: () => undefined,
    log: {
      info: () => undefined,
    },
  } satisfies Omit<Parameters<typeof prepareSoloRunPlanForTurn>[0], 'turn'>

  const first = await prepareSoloRunPlanForTurn({
    ...input,
    turn: 1,
  })
  const firstListCalls = listCalls
  const firstSchemaEstimateCalls = schemaEstimateCalls

  const second = await prepareSoloRunPlanForTurn({
    ...input,
    turn: 2,
  })

  assert.deepEqual(second.allowedTools, first.allowedTools)
  assert.equal(first.runPlan.context.toolSchemaBudgetScale, 0.5)
  assert.equal(listCalls, firstListCalls)
  assert.equal(schemaEstimateCalls, firstSchemaEstimateCalls)
  const cachedTelemetry = telemetry.find(
    (entry) =>
      entry &&
      typeof entry === 'object' &&
      (entry as { cacheHit?: boolean }).cacheHit === true
  ) as { categorySummary?: Array<{ toolCount?: number; tools?: string[] }> } | undefined
  assert.equal(cachedTelemetry?.categorySummary?.[0]?.toolCount, 2)
  assert.equal(cachedTelemetry?.categorySummary?.[0]?.tools, undefined)
  const telemetrySignature = (cachedTelemetry as { signature?: string } | undefined)?.signature ?? ''
  assert.match(telemetrySignature, /^turn-plan:fnv1a32:[0-9a-f]{8}$/)
  assert.doesNotMatch(telemetrySignature, /tool_request|configuredTools|roleAllowedTools/)
  assert.ok(
    telemetry.some(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        (entry as { cacheHit?: boolean }).cacheHit === true
    )
  )
})
