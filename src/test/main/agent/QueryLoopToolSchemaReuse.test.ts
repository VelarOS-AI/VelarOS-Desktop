/**
 * @test-meta
 * title: QueryLoop 工具 schema 测量复用
 * summary: 主进程 · 智能体：验证子 Agent QueryLoop 每轮只测量一次工具 schema 并传给 QueryTurn。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { AgentHistoryHelper, QueryLoop } from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'
import type { ToolCategoryId, ToolDescriptor } from '@velaros/core/types'

const tools = ['tool_alpha', 'tool_beta']

function descriptor(name: string): ToolDescriptor {
  return {
    name,
    description: `${name} description`,
    permissions: [],
    categoryId: 'general',
    systemEnabled: true,
  }
}

function createParentCtx() {
  let currentVisibleToolNames = [...tools]
  const controller = new AbortController()

  return {
    abortSignal: controller.signal,
    sessionId: 'query-loop-schema-reuse',
    locale: 'zh-CN',
    log: {},
    selectedSkillIds: [],
    role: {
      id: 'chat',
      label: 'Chat',
      description: 'Parent role',
      nextAllowedRoles: ['operator'],
    },
    isBrowserModeActive: () => false,
    hasWorkspaceRoot: () => true,
    listTools: () => tools.map(descriptor),
    listToolCategories: () => [
      {
        category: { id: 'general' as ToolCategoryId },
        enabled: true,
        tools: tools.map(descriptor),
      },
    ],
    getEnabledToolCategories: () => ['general' as ToolCategoryId],
    getCurrentVisibleToolNames: () => [...currentVisibleToolNames],
    setCurrentVisibleToolNames: (toolNames: string[]) => {
      currentVisibleToolNames = [...toolNames]
    },
    codingSession: {
      enableToolCategories: (categories: ToolCategoryId[]) => categories,
      getEnabledToolCategories: () => ['general' as ToolCategoryId],
      hasToolCategoryAccess: () => true,
      setUsableContextWindowTokens: () => undefined,
      getWorkspaceRevisionHints: () => ({}),
      getWorkspaceExternallyTouchedPaths: () => [],
      buildReminderInput: () => ({}),
      getReminderScheduler: () => ({ consume: () => null }),
      finalizeReminderConsumeResult: () => undefined,
    },
    query: async () => '',
  } as any
}

function createRuntimeHelper() {
  return {
    emitContextCompaction: () => undefined,
    createAgentProvider: () => (() => ({})),
    resolveRoleRuntime: async () => ({
      provider: (() => ({})) as any,
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 200_000,
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  } as any
}

function createRoleEngine() {
  return {
    resolve: () => ({
      id: 'operator',
      label: 'Operator',
      description: 'Operator role',
      workflowType: 'execute',
      systemPrompt: '',
      skillMarkdown: '',
      skillDescriptors: [],
      enabledToolCategories: ['general'],
      allowedTools: [...tools],
      usesCodingContext: false,
      nextAllowedRoles: [],
      routeNote: '',
      contract: {},
    }),
  } as any
}

test('QueryLoop reuses prepared tool schema chars for context planning and query turn', async () => {
  const queryTurnCalls: any[] = []
  const estimateByNameCalls: string[][] = []
  const estimateTotalCalls: string[][] = []
  const toolRegistry = {
    names: [...tools],
    listAvailable: (_toolContext: unknown, allowedTools: string[]) =>
      allowedTools.map(descriptor),
    estimateToolSerializedCharsByName: (_toolContext: unknown, allowedTools: string[]) => {
      estimateByNameCalls.push([...allowedTools])
      return {
        tool_alpha: 120,
        tool_beta: 180,
      }
    },
    estimateToolsSerializedChars: (_toolContext: unknown, allowedTools: string[]) => {
      estimateTotalCalls.push([...allowedTools])
      return 999
    },
    getDescriptor: (toolName: string) => ({
      categoryId: toolName === 'tool_alpha' || toolName === 'tool_beta' ? 'general' : undefined,
    }),
  } as any
  const turnHelper = {
    getAllowedSubAgentTools: (toolNames?: string[]) => [...(toolNames ?? tools)],
    executeQueryTurn: async (args: any) => {
      queryTurnCalls.push(args)
      return { hasToolUse: false, text: 'done' }
    },
  }
  const loop = new QueryLoop(
    createRuntimeHelper(),
    turnHelper as any,
    new AgentHistoryHelper(),
    {
      buildSystemPrompt: async () => ({ systemPrompt: 'system' }),
    } as any,
    createRoleEngine(),
    toolRegistry,
    () => [...tools]
  )

  const result = await loop.execute({
    task: 'inspect current implementation',
    opts: { contextEpochScope: 'subagent-thread-1' },
    parentCtx: createParentCtx(),
    chatConfig: {} as any,
    systemConfig: {
      providerRuntimeConfigs: {},
      openRouter: {},
      autoVerificationMode: 'off',
      advancedRuntime: {
        contextAttentionRouterEnabled: false,
        contextAttentionRouterMode: 'off',
      },
    } as any,
    collectCodingContextSignals: async () => null,
  })

  assert.equal(result, 'done')
  assert.equal(queryTurnCalls.length, 1)
  assert.deepEqual(estimateByNameCalls, [['tool_alpha', 'tool_beta']])
  assert.deepEqual(estimateTotalCalls, [])
  assert.deepEqual(queryTurnCalls[0]?.toolSchemaChars, {
    tool_alpha: 120,
    tool_beta: 180,
  })
  assert.equal(queryTurnCalls[0]?.contextEpochScope, 'subagent-thread-1')
  assert.equal(queryTurnCalls[0]?.contextUsageOptions?.extraEstimatedChars, 300)
})

test('QueryLoop retries reasoning-only final answers with a visible-answer follow-up', async () => {
  const queryTurnCalls: any[] = []
  let finalHistory: any[] = []
  const toolRegistry = {
    names: [],
    listAvailable: () => [],
    estimateToolSerializedCharsByName: () => ({}),
    getDescriptor: () => null,
  } as any
  const turnHelper = {
    getAllowedSubAgentTools: () => [],
    executeQueryTurn: async (args: any) => {
      queryTurnCalls.push({
        history: [...args.history],
        reasoningLanguage: args.reasoningLanguage,
      })
      if (queryTurnCalls.length === 1) {
        throw new AppError(
          'MODEL_EMPTY_RESPONSE',
          'reasoning only',
          undefined,
          {
            source: 'query-stream-empty-response',
            reasoningOnly: true,
          }
        )
      }
      return { hasToolUse: false, text: 'visible reply' }
    },
  }
  const loop = new QueryLoop(
    createRuntimeHelper(),
    turnHelper as any,
    new AgentHistoryHelper(),
    {
      buildSystemPrompt: async () => ({ systemPrompt: 'system' }),
    } as any,
    createRoleEngine(),
    toolRegistry,
    () => []
  )

  const result = await loop.execute({
    task: 'answer plainly',
    opts: {
      contextEpochScope: 'subagent-reasoning-only',
      onHistoryUpdate: (history: any[]) => {
        finalHistory = [...history]
      },
    },
    parentCtx: createParentCtx(),
    chatConfig: {} as any,
    systemConfig: {
      providerRuntimeConfigs: {},
      openRouter: {},
      reasoningLanguage: 'zh',
      autoVerificationMode: 'off',
      advancedRuntime: {
        contextAttentionRouterEnabled: false,
        contextAttentionRouterMode: 'off',
      },
    } as any,
    collectCodingContextSignals: async () => null,
  })

  assert.equal(result, 'visible reply')
  assert.equal(queryTurnCalls.length, 2)
  assert.deepEqual(
    queryTurnCalls.map((call) => call.reasoningLanguage),
    ['zh', 'zh']
  )
  assert.equal(finalHistory.length, 2)
  assert.equal(queryTurnCalls[1]?.history.length, 2)
  assert.equal(queryTurnCalls[1]?.history[1]?.role, 'system')
  assert.deepEqual(queryTurnCalls[1]?.history[1]?.velarosInternal, { kind: 'follow-up' })
  assert.match(String(queryTurnCalls[1]?.history[1]?.content), /reasoning-only/i)
  assert.match(String(queryTurnCalls[1]?.history[1]?.content), /visible answer/i)
})
