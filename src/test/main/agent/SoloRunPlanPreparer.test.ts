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

test('prepareSoloRunPlanForTurn applies run profile and capability page-in side effects', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [descriptor('tool_map', 'general'), descriptor('tool_find', 'general')],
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
  const history = [user('去读代码，根据当前系统实现判断')] satisfies ModelMessage[]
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
      WorkspaceKernelToolNames.read,
      'web_search',
      'knowledge_search',
    ],
    roleAllowedTools: [
      'tool_map',
      'tool_find',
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
  assert.ok(result.allowedTools.includes('tool_find'))
  assert.ok(result.allowedTools.includes(WorkspaceKernelToolNames.read))
  assert.equal(result.bootstrapToolChoice?.toolName, 'tool_find')
  assert.deepEqual(visibleToolSets.at(-1), result.allowedTools)
  assert.ok(
    history.some((message) => String(message.content).includes('ContextOS 工具空间启动'))
  )
  assert.ok(usableContextWindow !== null && usableContextWindow > 0)
  assert.ok(toolSchemaCandidates.includes(WorkspaceKernelToolNames.read))
  assert.deepEqual(
    result.enabledToolDescriptors.map((tool) => tool.name),
    ['tool_map', 'tool_find', WorkspaceKernelToolNames.read]
  )
  assert.ok(bootstrapState && typeof bootstrapState === 'object')
  assert.equal(logged.at(-1)?.message, 'tool-space bootstrap forced discovery')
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
        descriptor('tool_list_names', 'general'),
        descriptor('workspace_roots', 'general'),
        descriptor('show_user_action_cards', 'general'),
        descriptor('switch_run_profile', 'general'),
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
    getCurrentVisibleToolNames: () => ['tool_request', 'tool_list_names'],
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

test('prepareSoloRunPlanForTurn passes full tool input schemas to tool allocator advisor', async () => {
  const webSchema = {
    type: 'object',
    properties: {
      query: { type: 'string' },
    },
  }
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_request', 'general'),
        descriptor('tool_list_names', 'general'),
      ],
    },
    {
      category: { id: 'web' as ToolCategoryId },
      tools: [descriptor('web_search', 'web')],
    },
  ]
  const enabledCategories: ToolCategoryId[] = ['general']
  const describedToolNames: string[] = []
  let advisorWebSchema: unknown = null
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
    getCurrentVisibleToolNames: () => ['tool_request', 'tool_list_names'],
    setCurrentVisibleToolNames: () => undefined,
    describeToolInputSchema: (toolName: string) => {
      describedToolNames.push(toolName)
      return {
        profileId: 'base' as const,
        description: `${toolName} input schema`,
        schema: toolName === 'web_search' ? webSchema : { type: 'object' },
      }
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
    history: [user('查一下最新资料')],
    configuredTools: ['tool_request', 'tool_list_names', 'web_search'],
    roleAllowedTools: ['tool_request', 'tool_list_names', 'web_search'],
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
    toolAllocator: new SessionToolAllocator({
      advisor: (input) => {
        advisorWebSchema = input.catalog.tools.find(
          (tool) => tool.name === 'web_search'
        )?.inputSchema
        return {
          grantedCategoryIds: ['web'],
          message: 'advisor granted web',
        }
      },
    }),
  })

  assert.ok(describedToolNames.includes('web_search'))
  assert.deepEqual(advisorWebSchema, webSchema)
  assert.equal(result.toolAllocatorPlan?.advisor.called, true)
  assert.equal(result.toolAllocatorPlan?.advisor.message, 'advisor granted web')
  assert.deepEqual(result.toolAllocatorPlan?.grantedCategoryIds, ['web'])
  assert.ok(enabledCategories.includes('web'))
})

test('prepareSoloRunPlanForTurn gives tool allocator advisor catalog tools while leasing runtime tools only', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_request', 'general'),
        descriptor('tool_list_names', 'general'),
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
  let advisorSawBrowserCatalogTool = false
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
    getCurrentVisibleToolNames: () => ['tool_request', 'tool_list_names'],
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
    configuredTools: ['tool_request', 'tool_list_names'],
    roleAllowedTools: ['tool_request', 'tool_list_names'],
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
    toolAllocator: new SessionToolAllocator({
      advisor: (input) => {
        advisorSawBrowserCatalogTool = input.catalog.tools.some(
          (tool) => tool.name === 'browser_screenshot'
        )
        return {
          grantedCategoryIds: ['browser'],
          grantedToolNames: ['browser_screenshot'],
          message: 'advisor requested browser',
        }
      },
    }),
  })

  assert.equal(advisorSawBrowserCatalogTool, true)
  assert.deepEqual(result.toolAllocatorPlan?.grantedCategoryIds, [])
  assert.deepEqual(result.toolAllocatorPlan?.deniedRequests, [
    {
      operation: 'browser',
      categoryId: 'browser',
      code: 'not_implemented',
      message: '当前运行态没有注册 browser 分类工具。',
    },
  ])
})

test('prepareSoloRunPlanForTurn logs tool allocator advisor fallback errors', async () => {
  const runtimeToolCategories = [
    {
      category: { id: 'general' as ToolCategoryId },
      tools: [
        descriptor('tool_request', 'general'),
        descriptor('tool_list_names', 'general'),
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
    getCurrentVisibleToolNames: () => ['tool_request', 'tool_list_names'],
    setCurrentVisibleToolNames: () => undefined,
    listToolCategories: () => runtimeToolCategories,
  }

  const result = await prepareSoloRunPlanForTurn({
    turn: 1,
    history: [user('继续')],
    configuredTools: ['tool_request', 'tool_list_names'],
    roleAllowedTools: ['tool_request', 'tool_list_names'],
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
    toolAllocator: new SessionToolAllocator({
      advisor: () => {
        throw new Error('advisor unavailable')
      },
    }),
  })

  assert.equal(result.toolAllocatorPlan?.advisor.called, true)
  assert.equal(result.toolAllocatorPlan?.advisor.error, 'advisor unavailable')
  assert.ok(
    logged.some((entry) => entry.message === 'tool allocator advisor fallback')
  )
})
