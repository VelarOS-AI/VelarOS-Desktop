/**
 * @test-meta
 * title: SoloLoop 工具空间启动调度
 * summary: 主进程 · 智能体：验证 SoloLoop 将 ContextOS bootstrap 决策落实为类别预加载和 toolChoice。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { AgentHistoryHelper, SoloStreamLoop } from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import type { StreamTurnContextPayload, ToolCategoryId, ToolDescriptor } from '@velaros/core/types'

const ToolSpaceTools = [
  'tool_reflect',
  'tool_batch',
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

function createToolContext() {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const budgetOverrideCategories = new Set<ToolCategoryId>()
  const budgetOverrideToolNames = new Set<string>()
  let currentVisibleToolNames: string[] = []
  let lastTurnPlanningTelemetry: any = null
  const allCategories = [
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
    {
      category: { id: 'workspace-edit' as ToolCategoryId },
      tools: [descriptor(WorkspaceKernelToolNames.applyEdit, 'workspace-edit')],
    },
    {
      category: { id: 'workspace-execute' as ToolCategoryId },
      tools: [descriptor('ws_run_command', 'workspace-execute')],
    },
  ]

  return {
    abortSignal: new AbortController().signal,
    sessionId: `test-session-${Math.random()}`,
    locale: 'zh-CN',
    hasWorkspaceRoot: () => true,
    getCurrentVisibleToolNames: () => [...currentVisibleToolNames],
    setCurrentVisibleToolNames: (toolNames: string[]) => {
      currentVisibleToolNames = [...toolNames]
    },
    listToolCategories: (scope?: 'enabled' | 'all' | 'system-enabled') => {
      if (scope === 'enabled') return allCategories.filter((entry) => enabledCategories.has(entry.category.id))

      return allCategories
    },
    codingSession: {
      enableToolCategories: (categories: ToolCategoryId[]) => {
        categories.forEach((categoryId) => {
          enabledCategories.add(categoryId)
          budgetOverrideCategories.add(categoryId)
        })
        return [...enabledCategories]
      },
      enableToolNames: (toolNames: string[]) => {
        toolNames.forEach((toolName) => budgetOverrideToolNames.add(toolName))
        return [...budgetOverrideToolNames]
      },
      getEnabledToolCategories: () => [...enabledCategories],
      getBudgetOverrideToolCategories: () => [...budgetOverrideCategories],
      getBudgetOverrideToolNames: () => [...budgetOverrideToolNames],
      isToolCategoryAllowed: () => true,
      getToolUsageScores: () => ({}),
      getRunProfile: () => 'balanced',
      getWorkspaceRevisionHints: () => ({}),
      getWorkspaceExternallyTouchedPaths: () => [],
      setUsableContextWindowTokens: () => undefined,
      collectNewlyEvictedPagedInTools: () => [],
      pruneExpiredToolNameLeases: () => [],
      recordTurnPlanningTelemetry: (entry: any) => {
        lastTurnPlanningTelemetry = entry
      },
      getLastTurnPlanningTelemetry: () => lastTurnPlanningTelemetry,
      recordToolResult: () => undefined,
      recordToolCallResult: () => undefined,
      recordToolCallFailure: () => undefined,
      getSnapshot: () => ({
        modifiedPaths: [],
        hasWorkspaceEdits: false,
        hasWorkspaceInspection: false,
        needsChangeInspection: false,
        needsVerificationCommand: false,
        reminderIssuedForCurrentEdits: false,
        verificationReminderIssuedForCurrentEdits: false,
        latestVerificationStatus: null,
        activeVerificationFailure: null,
        consecutiveVerificationFailures: 0,
      }),
      buildReminderInput: () => ({}),
      getReminderScheduler: () => ({ consume: () => null }),
      finalizeReminderConsumeResult: () => undefined,
    },
  } as any
}

function createRuntimeHelper() {
  return {
    emitContextCompaction: () => undefined,
    resolveRoleRuntime: async () => ({
      provider: (() => ({})) as any,
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 200_000,
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
    handleStreamError: () => undefined,
    emitAbort: () => undefined,
  } as any
}

function createRunContextHelper() {
  return {
    buildPrimaryAgentSystemPrompt: async () => ({
      systemPrompt: 'system',
      devEnvironmentContext: null,
      stableCutoff: 0,
      promptSegments: [],
      skippedPromptSegments: [],
      recalledMemories: [],
    }),
    buildTurnContextPayload: (args: any) => ({
      kind: 'turn-context',
      turn: args.turn,
      roleResolution: args.roleResolution,
      allowedTools: args.allowedTools,
      toolAllocatorTelemetry: args.toolAllocatorTelemetry,
      turnPlanningTelemetry: args.turnPlanningTelemetry,
    }),
  } as any
}

function createToolRegistry(counters: {
  estimateTotalCalls?: string[][]
  estimateByNameCalls?: string[][]
} = {}) {
  return {
    listAvailable: (_toolContext: any, allowedTools: string[]) =>
      allowedTools.map((name) => ({
        name,
        description: `${name} description`,
        categoryId: name.startsWith('velaros_workspace') ? 'workspace-inspect' : 'general',
      })),
    estimateToolsSerializedChars: (_toolContext: any, allowedTools: string[]) => {
      counters.estimateTotalCalls?.push([...allowedTools])
      return allowedTools.length * 100
    },
    estimateToolSerializedCharsByName: (_toolContext: any, allowedTools: string[]) => {
      counters.estimateByNameCalls?.push([...allowedTools])
      return Object.fromEntries(allowedTools.map((name) => [name, 100]))
    },
    getDescriptor: (toolName: string) => ({
      categoryId: toolName.startsWith('velaros_workspace') ? 'workspace-inspect' : 'general',
    }),
    get: () => undefined,
  } as any
}

function createEvents(turnContexts: StreamTurnContextPayload[] = [], runtimeEvents: any[] = []) {
  return {
    emitRuntime: (payload: any) => {
      runtimeEvents.push(payload)
    },
    emitTurnContext: (payload: StreamTurnContextPayload) => {
      turnContexts.push(payload)
    },
    emitAssistantRaw: () => undefined,
    emitToolResult: () => undefined,
    emitToolError: () => undefined,
    emitToolCallStart: () => undefined,
    emitToolCallEnd: () => undefined,
  } as any
}

function createLoop(
  turnRunner: any,
  toolRegistry: any = createToolRegistry()
) {
  return new SoloStreamLoop(
    createRuntimeHelper(),
    turnRunner,
    new AgentHistoryHelper(),
    createRunContextHelper(),
    toolRegistry
  )
}

function createLoopWithProductionDefaults(turnRunner: any, toolRegistry: any = createToolRegistry()) {
  return new SoloStreamLoop(
    createRuntimeHelper(),
    turnRunner,
    new AgentHistoryHelper(),
    createRunContextHelper(),
    toolRegistry
  )
}

function createExecuteArgs(
  history: ModelMessage[],
  toolContext = createToolContext(),
  events = createEvents()
) {
  return {
    history,
    config: {
      provider: 'openai',
      model: 'gpt-test',
      tools: [
        ...ToolSpaceTools,
        WorkspaceKernelToolNames.status,
        WorkspaceKernelToolNames.read,
        WorkspaceKernelToolNames.search,
        WorkspaceKernelToolNames.applyEdit,
        'ws_run_command',
      ],
    },
    chatConfig: {},
    systemConfig: {
      providerRuntimeConfigs: {},
      openRouter: {},
      advancedRuntime: {
        contextAttentionRouterEnabled: false,
        contextAttentionRouterMode: 'off',
      },
    },
    abortController: new AbortController(),
    toolContext,
    resolution: {
      id: 'assistant',
      label: 'Assistant',
      description: 'Assistant',
      nextAllowedRoles: [],
      allowedTools: [
        ...ToolSpaceTools,
        WorkspaceKernelToolNames.status,
        WorkspaceKernelToolNames.read,
        WorkspaceKernelToolNames.search,
        WorkspaceKernelToolNames.applyEdit,
        'ws_run_command',
      ],
      enabledToolCategories: ['general'],
    },
    events,
  } as any
}

test('SoloStreamLoop preloads workspace inspection and forces tool_map discovery', async () => {
  const streamTurnCalls: any[] = []
  const turnRunner = {
    executeStreamTurn: async (args: any) => {
      streamTurnCalls.push(args)
      return { hasToolUse: streamTurnCalls.length === 1 }
    },
    appendToolResultsToHistory: async () => undefined,
  }
  const loop = createLoop(turnRunner)
  const toolContext = createToolContext()
  const turnContexts: StreamTurnContextPayload[] = []
  const events = createEvents(turnContexts)

  const result = await loop.execute(
    createExecuteArgs(
      [{ role: 'user', content: '我不确定，去读代码，根据当前系统实现判断' }],
      toolContext,
      events
    )
  )

  assert.deepEqual(result, { status: 'completed' })
  assert.equal(streamTurnCalls[0]?.toolChoice?.toolName, 'tool_map')
  assert.equal(streamTurnCalls[1]?.toolChoice, undefined)
  assert.ok(toolContext.codingSession.getEnabledToolCategories().includes('workspace-inspect'))
  assert.ok(streamTurnCalls[0]?.allowTools.includes(WorkspaceKernelToolNames.read))
  assert.ok(
    turnContexts.some((payload) =>
      payload.controlPlaneLedger?.some((entry) => entry.action === 'force-discovery')
    )
  )
})

test('SoloStreamLoop reuses prepared tool schema chars after run planning', async () => {
  const streamTurnCalls: any[] = []
  const estimateByNameCalls: string[][] = []
  const estimateTotalCalls: string[][] = []
  const turnRunner = {
    executeStreamTurn: async (args: any) => {
      streamTurnCalls.push(args)
      return { hasToolUse: false }
    },
    appendToolResultsToHistory: async () => undefined,
  }
  const loop = createLoop(
    turnRunner,
    createToolRegistry({ estimateByNameCalls, estimateTotalCalls })
  )

  const result = await loop.execute(
    createExecuteArgs([{ role: 'user', content: '继续' }])
  )

  assert.deepEqual(result, { status: 'completed' })
  assert.equal(streamTurnCalls.length, 1)
  assert.equal(estimateByNameCalls.length, 1)
  assert.equal(estimateTotalCalls.length, 0)
  assert.equal(streamTurnCalls[0]?.toolSchemaChars?.tool_map, 100)
})

test('SoloStreamLoop resets repeated finishing gate blocks after tool progress', async () => {
  const streamTurnCalls: any[] = []
  const turnRunner = {
    executeStreamTurn: async (args: any) => {
      streamTurnCalls.push(args)
      return { hasToolUse: streamTurnCalls.length === 3 }
    },
    appendToolResultsToHistory: async () => undefined,
  }
  const loop = createLoop(turnRunner)
  const toolContext = createToolContext()
  toolContext.codingSession.getSnapshot = () => {
    const shouldBlockFinalReadiness = streamTurnCalls.length < 5
    return {
      modifiedPaths: shouldBlockFinalReadiness ? ['src/main/chat/Service.ts'] : [],
      hasWorkspaceEdits: shouldBlockFinalReadiness,
      hasWorkspaceInspection: true,
      needsChangeInspection: false,
      needsVerificationCommand: shouldBlockFinalReadiness,
      reminderIssuedForCurrentEdits: false,
      verificationReminderIssuedForCurrentEdits: true,
      latestVerificationStatus: null,
      activeVerificationFailure: null,
      consecutiveVerificationFailures: 0,
    }
  }
  const args = createExecuteArgs([{ role: 'user', content: '继续修内核' }], toolContext)

  const result = await loop.execute(args)

  assert.deepEqual(result, { status: 'completed' })
  assert.equal(streamTurnCalls.length, 5)
})

test('SoloStreamLoop retries forced discovery once when the model ignores toolChoice', async () => {
  const streamTurnCalls: any[] = []
  const turnRunner = {
    executeStreamTurn: async (args: any) => {
      streamTurnCalls.push(args)
      return { hasToolUse: false }
    },
    appendToolResultsToHistory: async () => undefined,
  }
  const loop = createLoop(turnRunner)

  const result = await loop.execute(
    createExecuteArgs([{ role: 'user', content: '我不确定，去读代码，根据当前系统实现判断' }])
  )

  assert.deepEqual(result, { status: 'completed' })
  assert.equal(streamTurnCalls.length, 2)
  assert.equal(streamTurnCalls[0]?.toolChoice?.toolName, 'tool_map')
  assert.equal(streamTurnCalls[1]?.toolChoice?.toolName, 'tool_map')
})

test('SoloStreamLoop reactively self-corrects an oversized-tool-call truncation instead of failing the message', async () => {
  // 超大工具调用被上游截断(MODEL_STREAM_INTERRUPTED):不判死整条消息,注入纠正提示引导
  // 模型改用定点/分批编辑并重试;超过 2 次兜底才降级为 error,避免上游持续抽风时死循环。
  const history: ModelMessage[] = [{ role: 'user', content: '把整个大文件写出来' }]
  let calls = 0
  const turnRunner = {
    executeStreamTurn: async () => {
      calls += 1
      throw new AppError('MODEL_STREAM_INTERRUPTED', '模型流在工具参数生成完成后、工具调用可执行前结束，已中止本轮请求。', undefined, {
        source: 'stream-tool-input',
      })
    },
    appendToolResultsToHistory: async () => undefined,
  }
  const loop = createLoop(turnRunner)
  const result = await loop.execute(createExecuteArgs(history))

  // 2 次自纠重试 + 第 3 次降级 → 共 3 次调用,最终 error。
  assert.equal(calls, 3)
  assert.deepEqual(result, { status: 'error' })
  // 历史里注入了「拆成更小的多次调用」的纠正提示(内部 system follow-up),2 次自纠各一条。
  const guidanceCount = history.filter(
    (message) => typeof message.content === 'string' && message.content.includes('拆成更小的多次')
  ).length
  assert.equal(guidanceCount, 2)
})

test('SoloStreamLoop keeps tool allocation deterministic when bootstrap is satisfied', async () => {
  const streamTurnCalls: any[] = []
  const runtimeEvents: any[] = []
  const turnContexts: StreamTurnContextPayload[] = []
  const turnRunner = {
    executeStreamTurn: async (args: any) => {
      streamTurnCalls.push(args)
      return { hasToolUse: false }
    },
    appendToolResultsToHistory: async () => undefined,
  }
  const loop = createLoop(turnRunner)

  const result = await loop.execute(
    createExecuteArgs(
      [{ role: 'user', content: '修改文件' }],
      createToolContext(),
      createEvents(turnContexts, runtimeEvents)
    )
  )

  assert.deepEqual(result, { status: 'completed' })
  assert.ok(
    streamTurnCalls[0]?.allowTools.includes(WorkspaceKernelToolNames.applyEdit)
  )
  assert.equal(turnContexts[0]?.toolAllocatorTelemetry?.advisorCalled, false)
  assert.equal(turnContexts[0]?.toolAllocatorTelemetry?.advisorMessage, null)
  assert.equal(turnContexts[0]?.toolAllocatorTelemetry?.advisorError, null)
  assert.equal(turnContexts[0]?.toolAllocatorTelemetry?.fuseTripped, false)
  assert.equal(
    Object.prototype.hasOwnProperty.call(turnContexts[0]?.toolAllocatorTelemetry ?? {}, 'catalog'),
    false
  )
  assert.equal(turnContexts[0]?.turnPlanningTelemetry?.cacheHit, false)
  assert.equal(
    turnContexts[0]?.turnPlanningTelemetry?.schemaEstimateCalls,
    1
  )
  assert.ok(
    (turnContexts[0]?.turnPlanningTelemetry?.estimatedToolSchemaChars ?? 0) > 0
  )
  const emittedPhases = runtimeEvents
    .filter((event) => event.kind === 'phase')
    .map((event) => event.teamPhase)
  assert.ok(emittedPhases.includes('preparing-tools'))
  assert.ok(emittedPhases.indexOf('preparing-tools') < emittedPhases.indexOf('building-prompt'))
})

test('SoloStreamLoop uses deterministic tool allocation by default', async () => {
  const streamTurnCalls: any[] = []
  const runtimeEvents: any[] = []
  const turnContexts: StreamTurnContextPayload[] = []
  const turnRunner = {
    executeStreamTurn: async (args: any) => {
      streamTurnCalls.push(args)
      return { hasToolUse: false }
    },
    appendToolResultsToHistory: async () => undefined,
  }
  const loop = createLoopWithProductionDefaults(turnRunner)

  const result = await loop.execute(
    createExecuteArgs(
      [{ role: 'user', content: '我不确定，修改文件' }],
      createToolContext(),
      createEvents(turnContexts, runtimeEvents)
    )
  )

  assert.deepEqual(result, { status: 'completed' })
  assert.equal(streamTurnCalls.length, 2)
  assert.deepEqual(turnContexts[0]?.toolAllocatorTelemetry?.advisorCalled, false)
  assert.equal(turnContexts[0]?.toolAllocatorTelemetry?.advisorMessage, null)
})

test('SoloStreamLoop clearSession removes bootstrap state and allocator for one session', async () => {
  const sessionId = 'cleanup-session'
  const streamTurnCalls: any[] = []
  const turnRunner = {
    executeStreamTurn: async (args: any) => {
      streamTurnCalls.push(args)
      return { hasToolUse: false }
    },
    appendToolResultsToHistory: async () => undefined,
  }
  const loop = createLoop(turnRunner)
  const toolContext = createToolContext()
  toolContext.sessionId = sessionId
  const executeDiscovery = () =>
    loop.execute(
      createExecuteArgs(
        [{ role: 'user', content: '我不确定，去读代码，根据当前系统实现判断' }],
        toolContext
      )
    )

  await executeDiscovery()
  assert.equal(streamTurnCalls[0]?.toolChoice?.toolName, 'tool_map')
  assert.equal(streamTurnCalls[1]?.toolChoice?.toolName, 'tool_map')

  streamTurnCalls.length = 0

  ;(loop as any).clearSession(sessionId)

  await executeDiscovery()

  assert.equal(streamTurnCalls[0]?.toolChoice?.toolName, 'tool_map')
  assert.equal(streamTurnCalls[1]?.toolChoice?.toolName, 'tool_map')
})
