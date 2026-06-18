/**
 * @test-meta
 * title: 工具执行策略
 * summary: 主进程 · 智能体：验证工具执行策略的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import { ToolExecutionPolicy } from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'
import type { ToolCategoryId, ToolSurfaceProfileId } from '@velaros/core/types'

import { structureToolDescriptionForModel as toolDescription } from '../../../main/tools/ToolDescription'
import { ToolRegistry } from '../../../main/tools/ToolRegistry'
import type { ToolContext, VelaTool } from '../../../main/tools/ToolTypes'

Reflect.set(globalThis, 'Log', {
  tag: (scope: string) => ({
    scope,
    debug: () => undefined,
    warn: () => undefined,
    info: () => undefined,
    error: () => undefined,
  }),
})

function createContext(
  options: {
    enabled?: boolean
    permissions?: ToolContext['grantedPermissions']
    execution?: ToolContext['execution']
    sessionApprovedCategories?: Set<ToolCategoryId>
    recordToolResult?: (toolName: string, result: unknown) => void
    recordInvisibleToolCall?: (toolName: string) => void
    getRedundantToolCallMessage?: (
      toolName: string,
      args: Record<string, unknown>
    ) => Nullable<string>
    toolSurfaceProfile?: ToolSurfaceProfileId
    visibleToolSurfaceProfiles?: Record<string, ToolSurfaceProfileId | 'base'>
    setCurrentVisibleToolNames?: (toolNames: string[]) => void
    setCurrentVisibleToolSurfaceProfiles?: (
      profiles: Record<string, ToolSurfaceProfileId | 'base'>
    ) => void
    orchestratorMode?: 'off' | 'on'
    hasWorkspaceRoot?: boolean
  } = {}
): ToolContext {
  const sessionApprovedCategories = options.sessionApprovedCategories ?? new Set<ToolCategoryId>()
  return {
    abortSignal: new AbortController().signal,
    log: Log.tag('Test'),
    grantedPermissions: options.permissions ?? new Set(),
    hasWorkspaceRoot: () => options.hasWorkspaceRoot ?? true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => options.enabled ?? true,
    setCurrentVisibleToolNames: options.setCurrentVisibleToolNames ?? (() => undefined),
    setCurrentVisibleToolSurfaceProfiles:
      options.setCurrentVisibleToolSurfaceProfiles ?? (() => undefined),
    getCurrentVisibleToolSurfaceProfile: (toolName: string) =>
      options.visibleToolSurfaceProfiles?.[toolName] ?? null,
    codingSession: {
      hasToolCategoryAccess: () => true,
      hasActiveToolCategoryAccess: () => true,
      isToolCategoryAllowed: () => true,
      hasPromptFeatureAccess: () => true,
      getToolSurfaceProfile: () => options.toolSurfaceProfile ?? 'guided',
      recordToolResult: options.recordToolResult ?? (() => undefined),
      recordToolCallResult: () => undefined,
      recordInvisibleToolCall: options.recordInvisibleToolCall ?? (() => undefined),
      recordToolCallFailure: () => undefined,
      getRedundantToolCallMessage: options.getRedundantToolCallMessage ?? (() => null),
      consumePendingAutoApprovalNotice: () => null,
      hasSessionToolCategoryApproval: (category: ToolCategoryId) =>
        sessionApprovedCategories.has(category),
      grantSessionToolCategoryApproval: (category: ToolCategoryId) => {
        sessionApprovedCategories.add(category)
        return [...sessionApprovedCategories]
      },
      getSessionApprovedToolCategories: () => [...sessionApprovedCategories],
      setToolSurfaceProfile: () => options.toolSurfaceProfile ?? 'guided',
      getRunProfile: () => 'auto',
      setRunProfile: () => 'auto',
    },
    execution: options.execution ?? null,
    role: {
      id: 'coder',
      label: 'coder',
      description: 'coder',
      nextAllowedRoles: [],
    },
    orchestrator: options.orchestratorMode
      ? {
          getSnapshot: () => ({
            mode: options.orchestratorMode,
            phase: 'Mutate',
            phaseRunId: 'phase-1',
          }),
          recordTrace: () => undefined,
          listToolTraces: () => [],
          bindActiveTransaction: () => undefined,
          markTransactionApplied: () => undefined,
          markTransactionRolledBack: () => undefined,
        }
      : null,
  } as any
}

function createTool(
  execute: VelaTool<Record<string, never>>['execute'],
  overrides: Partial<VelaTool<Record<string, never>>> = {}
): VelaTool<Record<string, never>> {
  return {
    description: toolDescription({
      categoryId: 'general',
      description: '测试工具。',
      suitable: ['测试工具执行策略。'],
      forbidden: ['不要用于真实执行。'],
      usage: ['测试中直接调用。'],
      examples: ['sample_tool({})'],
      notes: ['仅供单元测试。'],
    }),
    schema: z.object({}),
    permissions: [],
    execute,
    ...overrides,
  }
}

test('ToolRegistry keeps history-only schema placeholders out of executable tool tracking', () => {
  const registry = new ToolRegistry()
  const visibleToolNameSnapshots: string[][] = []
  const visibleSurfaceSnapshots: Array<Record<string, ToolSurfaceProfileId | 'base'>> = []
  registry.register('sample_tool', createTool(async () => 'ok'), 'general')

  const tools = registry.toAiTools(
    createContext({
      setCurrentVisibleToolNames: (toolNames) => {
        visibleToolNameSnapshots.push([...toolNames])
      },
      setCurrentVisibleToolSurfaceProfiles: (profiles) => {
        visibleSurfaceSnapshots.push({ ...profiles })
      },
    }),
    ['sample_tool', 'retired_tool'],
    {
      historyToolNames: ['retired_tool'],
      toolSchemaChars: {
        sample_tool: 1,
        retired_tool: 1,
      },
    }
  )

  assert.deepEqual(Object.keys(tools), ['sample_tool', 'retired_tool'])
  assert.deepEqual(visibleToolNameSnapshots.at(-1), ['sample_tool'])
  assert.equal('sample_tool' in (visibleSurfaceSnapshots.at(-1) ?? {}), true)
  assert.equal('retired_tool' in (visibleSurfaceSnapshots.at(-1) ?? {}), false)
})

test('ToolExecutionPolicy prepares, executes, and records successful tools', async () => {
  const registry = new ToolRegistry()
  let receivedScope = ''
  const recorded: Array<[string, unknown]> = []
  registry.register(
    'sample_tool',
    createTool(async (_input, ctx) => {
      receivedScope = ctx.log.scope
      return { path: 'src/a.ts' }
    }),
    'general'
  )
  const policy = new ToolExecutionPolicy(registry)
  const decision = policy.prepareExecution({
    toolCallId: 'tool-1',
    toolName: 'sample_tool',
    args: {},
    baseContext: createContext({
      recordToolResult: (toolName, result) => {
        recorded.push([toolName, result])
      },
    }),
    abortSignal: new AbortController().signal,
  })

  assert.equal(decision.allowed, true)
  if (!decision.allowed) {
    throw new Error('expected tool execution to be allowed')
  }

  const output = await policy.executePrepared(decision.prepared, {}, 'sample_tool')

  assert.deepEqual(output, { path: 'src/a.ts' })
  assert.equal(receivedScope, 'Tool:sample_tool')
  assert.deepEqual(recorded, [['sample_tool', { path: 'src/a.ts' }]])
})

test('ToolExecutionPolicy repairs provider tool-name casing before execution', async () => {
  const registry = new ToolRegistry()
  const recorded: string[] = []
  const executed: string[] = []
  registry.register(
    'sample_tool',
    {
      description: toolDescription({
        categoryId: 'general',
        description: '测试工具。',
        suitable: ['测试工具名大小写修复。'],
        forbidden: ['不要用于真实执行。'],
        usage: ['传入 command。'],
        examples: ['sample_tool({ "command": "pwd" })'],
        notes: ['仅供单元测试。'],
      }),
      schema: z.object({ command: z.string() }),
      permissions: [],
      execute: async (input) => {
        executed.push(input.command)
        return { ok: true }
      },
    },
    'general'
  )
  const policy = new ToolExecutionPolicy(registry)
  const decision = policy.prepareExecution({
    toolCallId: 'tool-case-repair',
    toolName: 'Sample_Tool',
    args: { command: 'pwd' },
    baseContext: createContext({
      recordToolResult: (toolName) => {
        recorded.push(toolName)
      },
    }),
    abortSignal: new AbortController().signal,
  })

  assert.equal(decision.allowed, true)
  if (!decision.allowed) throw new Error('expected cased tool name to prepare')
  assert.equal(decision.prepared.toolName, 'sample_tool')

  const output = await policy.executePrepared(
    decision.prepared,
    { command: 'pwd' },
    decision.prepared.toolName
  )

  assert.deepEqual(output, { ok: true })
  assert.deepEqual(executed, ['pwd'])
  assert.deepEqual(recorded, ['sample_tool'])
})

test('ToolExecutionPolicy tells models to use ws_run_command when bash is workspace-isolated', () => {
  const registry = new ToolRegistry()
  const bashTool: VelaTool<{ command: string }> = {
    description: toolDescription({
      categoryId: 'system-control',
      description: '测试 bash 工具。',
      suitable: ['测试系统命令隔离。'],
      forbidden: ['不要用于真实执行。'],
      usage: ['传入 command。'],
      examples: ['bash({ "command": "pwd" })'],
      notes: ['仅供单元测试。'],
    }),
    schema: z.object({ command: z.string() }),
    permissions: [],
    role: 'execute',
    execute: async () => null,
  }
  registry.register(
    'bash',
    bashTool,
    'system-control'
  )
  const policy = new ToolExecutionPolicy(registry)
  const result = policy.buildBlockedFailureResult(
    'bash',
    'Tool is not available in the current context: bash',
    createContext({ hasWorkspaceRoot: true })
  )

  assert.equal(result.error, 'tool_unavailable')
  assert.match(JSON.stringify(result.toolSpaceRecovery), /ws_run_command/)
})

test('ToolExecutionPolicy accepts omitted args for no-arg tools', async () => {
  const registry = new ToolRegistry()
  let receivedInput: unknown = null
  registry.register(
    'no_arg_tool',
    createTool(async (input) => {
      receivedInput = input
      return { ok: true }
    }),
    'general'
  )
  const policy = new ToolExecutionPolicy(registry)
  const decision = policy.prepareExecution({
    toolCallId: 'tool-no-args',
    toolName: 'no_arg_tool',
    baseContext: createContext(),
    abortSignal: new AbortController().signal,
  })

  assert.equal(decision.allowed, true)
  if (!decision.allowed) {
    throw new Error('expected no-arg tool execution to be allowed')
  }

  const output = await policy.executePrepared(decision.prepared, undefined, 'no_arg_tool')

  assert.deepEqual(output, { ok: true })
  assert.deepEqual(receivedInput, {})
})

test('ToolExecutionPolicy validates selected tool surface and executes normalized base args', async () => {
  const registry = new ToolRegistry()
  let receivedInput: unknown = null
  const surfaceTool: VelaTool<{ message: string; count: number }> = {
    description: toolDescription({
      categoryId: 'general',
      description: '基础 surface 测试工具。',
      suitable: ['测试基础参数 schema。'],
      forbidden: ['不要用于真实执行。'],
      usage: ['传入 message 和 count。'],
      examples: ['surface_tool({ "message": "hello", "count": 2 })'],
      notes: ['仅供单元测试。'],
    }),
    schema: z.object({
      message: z.string(),
      count: z.number().int(),
    }),
    surfaces: {
      preset: {
        description: toolDescription({
          categoryId: 'general',
          description: '预设 surface 测试工具。',
          suitable: ['测试 surface 参数归一化。'],
          forbidden: ['不要用于真实执行。'],
          usage: ['传入 text 和 repeat。'],
          examples: ['surface_tool({ "text": "hello", "repeat": 2 })'],
          notes: ['仅供单元测试。'],
        }),
        schema: z.object({
          text: z.string(),
          repeat: z.number().int().default(1),
        }),
        normalize: (input) => ({
          message: input.text,
          count: input.repeat,
        }),
      },
    },
    permissions: [],
    execute: async (input) => {
      receivedInput = input
      return input
    },
  }
  registry.register('surface_tool', surfaceTool, 'general')
  const policy = new ToolExecutionPolicy(registry)
  const args = { text: 'hello', repeat: '2' }
  const decision = policy.prepareExecution({
    toolCallId: 'tool-surface-1',
    toolName: 'surface_tool',
    args,
    baseContext: createContext({ toolSurfaceProfile: 'preset' }),
    abortSignal: new AbortController().signal,
  })

  assert.equal(decision.allowed, true)
  if (!decision.allowed) {
    throw new Error('expected tool execution to be allowed')
  }

  const output = await policy.executePrepared(decision.prepared, args, 'surface_tool')

  assert.deepEqual(output, { message: 'hello', count: 2 })
  assert.deepEqual(receivedInput, { message: 'hello', count: 2 })
  assert.deepEqual(args, { message: 'hello', count: 2 })
})

test('ToolExecutionPolicy follows the surface profile exposed to the model for a tool', async () => {
  const registry = new ToolRegistry()
  let receivedInput: unknown = null
  const surfaceTool: VelaTool<{ message: string; count: number }> = {
    description: toolDescription({
      categoryId: 'general',
      description: '基础 surface 测试工具。',
      suitable: ['测试基础参数 schema。'],
      forbidden: ['不要用于真实执行。'],
      usage: ['传入 message 和 count。'],
      examples: ['surface_tool({ "message": "hello", "count": 2 })'],
      notes: ['仅供单元测试。'],
    }),
    schema: z.object({
      message: z.string(),
      count: z.number().int(),
    }),
    surfaces: {
      preset: {
        description: toolDescription({
          categoryId: 'general',
          description: '预设 surface 测试工具。',
          suitable: ['测试模型可见 surface 优先级。'],
          forbidden: ['不要用于真实执行。'],
          usage: ['传入 text 和 repeat。'],
          examples: ['surface_tool({ "text": "hello", "repeat": 2 })'],
          notes: ['仅供单元测试。'],
        }),
        schema: z.object({
          text: z.string(),
          repeat: z.number().int().default(1),
        }),
        normalize: (input) => ({
          message: input.text,
          count: input.repeat,
        }),
      },
    },
    permissions: [],
    execute: async (input) => {
      receivedInput = input
      return input
    },
  }
  registry.register('surface_tool', surfaceTool, 'general')
  const policy = new ToolExecutionPolicy(registry)
  const args = { text: 'hello', repeat: '2' }
  const decision = policy.prepareExecution({
    toolCallId: 'tool-surface-visible-1',
    toolName: 'surface_tool',
    args,
    baseContext: createContext({
      toolSurfaceProfile: 'direct',
      visibleToolSurfaceProfiles: { surface_tool: 'preset' },
    }),
    abortSignal: new AbortController().signal,
  })

  assert.equal(decision.allowed, true)
  if (!decision.allowed) {
    throw new Error('expected tool execution to be allowed')
  }

  const output = await policy.executePrepared(decision.prepared, args, 'surface_tool')

  assert.deepEqual(output, { message: 'hello', count: 2 })
  assert.deepEqual(receivedInput, { message: 'hello', count: 2 })
  assert.deepEqual(args, { message: 'hello', count: 2 })
})

test('ToolExecutionPolicy executes office tools without redundant session category approval', async () => {
  const registry = new ToolRegistry()
  let executed = false
  registry.register(
    'create_word_document',
    createTool(async () => {
      executed = true
      return { path: 'out/a.docx' }
    }),
    'office'
  )
  const policy = new ToolExecutionPolicy(registry)
  const messages: string[] = []
  const context = createContext({
    hasWorkspaceRoot: false,
    execution: {
      awaitConfirmationDecision: async (message: string) => {
        messages.push(message)
        return { approved: false, message: 'not now' }
      },
    } as any,
  })

  const decision = policy.prepareExecution({
    toolCallId: 'tool-1',
    toolName: 'create_word_document',
    args: {},
    baseContext: context,
    abortSignal: new AbortController().signal,
  })
  assert.equal(decision.allowed, true)
  if (!decision.allowed) throw new Error('expected office tool to prepare')
  assert.deepEqual(await policy.executePrepared(decision.prepared, {}, 'create_word_document'), {
    path: 'out/a.docx',
  })
  assert.equal(executed, true)
  assert.deepEqual(messages, [])
})

test('ToolExecutionPolicy skips session category approval when execution API is unavailable', async () => {
  const registry = new ToolRegistry()
  let executed = false
  registry.register(
    'create_word_document',
    createTool(async () => {
      executed = true
      return { path: 'out/a.docx' }
    }),
    'office'
  )
  const policy = new ToolExecutionPolicy(registry)
  ;(policy as any).sessionApprovalToolCategories.add('office')

  const decision = policy.prepareExecution({
    toolCallId: 'tool-1',
    toolName: 'create_word_document',
    args: {},
    baseContext: createContext({ execution: null, hasWorkspaceRoot: false }),
    abortSignal: new AbortController().signal,
  })
  assert.equal(decision.allowed, true)
  if (!decision.allowed) throw new Error('expected office tool to prepare')

  const output = await policy.executePrepared(decision.prepared, {}, 'create_word_document')

  assert.equal(executed, false)
  assert.equal((output as { skipped?: boolean }).skipped, true)
  assert.match(String((output as { message?: string }).message), /不支持会话级工具类别授权/)
})

test('ToolExecutionPolicy tags session category approval with a reusable risk scope', async () => {
  const registry = new ToolRegistry()
  registry.register('create_word_document', createTool(async () => ({ path: 'out/a.docx' })), 'office')
  const policy = new ToolExecutionPolicy(registry)
  ;(policy as any).sessionApprovalToolCategories.add('office')
  const seenOptions: Array<{ riskScope?: string; rememberRiskScope?: boolean }> = []
  const context = createContext({
    hasWorkspaceRoot: false,
    execution: {
      awaitConfirmationDecision: async (_message: string, _signal: AbortSignal, options: any) => {
        seenOptions.push(options)
        return { approved: false, message: 'not now' }
      },
    } as any,
  })

  const decision = policy.prepareExecution({
    toolCallId: 'tool-1',
    toolName: 'create_word_document',
    args: {},
    baseContext: context,
    abortSignal: new AbortController().signal,
  })
  assert.equal(decision.allowed, true)
  if (!decision.allowed) throw new Error('expected office tool to prepare')

  await policy.executePrepared(decision.prepared, {}, 'create_word_document')

  assert.deepEqual(seenOptions, [
    { riskScope: 'tool-category:office', rememberRiskScope: false },
  ])
})

test('ToolExecutionPolicy denies missing or system-disabled tools before execution', () => {
  const registry = new ToolRegistry()
  registry.register(
    'read_only',
    createTool(async () => null, {
      permissions: ['fs:read'],
    }),
    'general'
  )
  const policy = new ToolExecutionPolicy(registry)
  const invisibleCalls: string[] = []
  const recordInvisibleToolCall = (toolName: string) => {
    invisibleCalls.push(toolName)
  }

  assert.deepEqual(
    policy.prepareExecution({
      toolCallId: 'tool-1',
      toolName: 'missing_tool',
      args: {},
      baseContext: createContext({ recordInvisibleToolCall }),
      abortSignal: new AbortController().signal,
    }),
    {
      allowed: false,
      error: 'No such tool: missing_tool',
    }
  )

  const rawPermissionDecision = policy.prepareExecution({
    toolCallId: 'tool-2',
    toolName: 'read_only',
    args: {},
    baseContext: createContext({
      permissions: new Set(),
    }),
    abortSignal: new AbortController().signal,
  })
  assert.equal(rawPermissionDecision.allowed, true)

  assert.deepEqual(
    policy.prepareExecution({
      toolCallId: 'tool-3',
      toolName: 'read_only',
      args: {},
      baseContext: createContext({
        enabled: false,
        recordInvisibleToolCall,
      }),
      abortSignal: new AbortController().signal,
    }),
    {
      allowed: false,
      error: 'Tool is not available in the current context: read_only',
    }
  )
  assert.deepEqual(invisibleCalls, ['missing_tool', 'read_only'])
})

test('ToolExecutionPolicy denies redundant tool calls before execution', async () => {
  const registry = new ToolRegistry()
  let executed = false
  registry.register(
    'run_command',
    createTool(async () => {
      executed = true
      return { success: true }
    }),
    'workspace-execute'
  )
  const policy = new ToolExecutionPolicy(registry)

  const decision = policy.prepareExecution({
    toolCallId: 'tool-1',
    toolName: 'run_command',
    args: { command: 'bun run scripts:run typecheck:node' },
    baseContext: createContext({
      permissions: new Set(['process:exec']),
      getRedundantToolCallMessage: () => 'duplicate verification blocked',
    }),
    abortSignal: new AbortController().signal,
  })

  assert.deepEqual(decision, {
    allowed: false,
    error: 'duplicate verification blocked',
  })
  assert.equal(executed, false)
})

test('ToolExecutionPolicy resolves concurrency safety conservatively', () => {
  const registry = new ToolRegistry()
  registry.register(
    'safe_tool',
    createTool(async () => null, {
      isConcurrencySafe: () => true,
    }),
    'general'
  )
  registry.register(
    'throwing_tool',
    createTool(async () => null, {
      isConcurrencySafe: () => {
        throw new Error('bad input')
      },
    }),
    'general'
  )
  const policy = new ToolExecutionPolicy(registry)

  assert.equal(policy.resolveConcurrencySafe('safe_tool', {}), true)
  assert.equal(policy.resolveConcurrencySafe('throwing_tool', {}), false)
  assert.equal(policy.resolveConcurrencySafe('missing_tool', {}), false)
})

test('ToolExecutionPolicy describes stale orchestrator errors only when orchestrator is active', () => {
  const policy = new ToolExecutionPolicy(new ToolRegistry())
  const error = {
    cause: {
      code: 'NEED_REBASE',
    },
  }

  assert.equal(policy.describeOrchestratorError(error, createContext()), null)
  assert.equal(policy.describeOrchestratorError(error, createContext({ orchestratorMode: 'off' })), null)

  const description = policy.describeOrchestratorError(
    error,
    createContext({ orchestratorMode: 'on' })
  )
  assert.match(description ?? '', /^stale-evidence:need-replay/)
  assert.match(description ?? '', /NEED_REBASE/)
})

test('ToolExecutionPolicy preserves embedded tool failures and adds diagnosis guidance', () => {
  const policy = new ToolExecutionPolicy(new ToolRegistry())
  const result = policy.buildExecutionFailureResult(
    'tool_reflect',
    new AppError('VALIDATION', 'outer validation failed', undefined, {
      toolFailure: {
        error: 'tool_not_found',
        reason: 'No such tool: hidden_tool',
        toolName: 'hidden_tool',
        nextActions: ['Use tool discovery before retrying.'],
      },
    })
  )

  assert.equal(result.error, 'tool_not_found')
  assert.equal(result.toolName, 'hidden_tool')
  assert.equal(result.runtimeToolIssue?.severity, 'requires_diagnosis')
  assert.equal(result.nextActions?.at(-1), 'Use tool discovery before retrying.')
})
