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

import { structureToolDescriptionForModel as toolDescription } from '../../../main/tools/ToolDescription'
import { ToolRegistry } from '../../../main/tools/ToolRegistry'
import type { ToolContext, VelaTool } from '../../../main/tools/ToolTypes'
import type { ToolCategoryId, ToolSurfaceProfileId } from '../../../shared/types'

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
    getRedundantToolCallMessage?: (
      toolName: string,
      args: Record<string, unknown>
    ) => Nullable<string>
    toolSurfaceProfile?: ToolSurfaceProfileId
    visibleToolSurfaceProfiles?: Record<string, ToolSurfaceProfileId | 'base'>
  } = {}
): ToolContext {
  const sessionApprovedCategories = options.sessionApprovedCategories ?? new Set<ToolCategoryId>()
  return {
    abortSignal: new AbortController().signal,
    log: Log.tag('Test'),
    grantedPermissions: options.permissions ?? new Set(),
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => options.enabled ?? true,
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

test('ToolExecutionPolicy asks once per session before executing office tools', async () => {
  const registry = new ToolRegistry()
  let wordExecuted = 0
  let sheetExecuted = 0
  registry.register(
    'create_word_document',
    createTool(async () => {
      wordExecuted += 1
      return { path: 'out/a.docx' }
    }),
    'office'
  )
  registry.register(
    'create_spreadsheet',
    createTool(async () => {
      sheetExecuted += 1
      return { path: 'out/a.xlsx' }
    }),
    'office'
  )
  const policy = new ToolExecutionPolicy(registry)
  const messages: string[] = []
  const context = createContext({
    sessionApprovedCategories: new Set<ToolCategoryId>(),
    execution: {
      awaitConfirmationDecision: async (message: string) => {
        messages.push(message)
        return { approved: true, message: null }
      },
    } as any,
  })

  const first = policy.prepareExecution({
    toolCallId: 'tool-1',
    toolName: 'create_word_document',
    args: {},
    baseContext: context,
    abortSignal: new AbortController().signal,
  })
  assert.equal(first.allowed, true)
  if (!first.allowed) throw new Error('expected first office tool to be allowed')
  assert.deepEqual(await policy.executePrepared(first.prepared, {}, 'create_word_document'), {
    path: 'out/a.docx',
  })

  const second = policy.prepareExecution({
    toolCallId: 'tool-2',
    toolName: 'create_spreadsheet',
    args: {},
    baseContext: context,
    abortSignal: new AbortController().signal,
  })
  assert.equal(second.allowed, true)
  if (!second.allowed) throw new Error('expected second office tool to be allowed')
  assert.deepEqual(await policy.executePrepared(second.prepared, {}, 'create_spreadsheet'), {
    path: 'out/a.xlsx',
  })

  assert.equal(wordExecuted, 1)
  assert.equal(sheetExecuted, 1)
  assert.equal(messages.length, 1)
  assert.match(messages[0] ?? '', /当前会话内的全部 办公文档 工具/)
})

test('ToolExecutionPolicy skips an office tool when session approval is denied', async () => {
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
  const context = createContext({
    execution: {
      awaitConfirmationDecision: async () => ({ approved: false, message: 'not now' }),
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

  const output = await policy.executePrepared(decision.prepared, {}, 'create_word_document')

  assert.equal(executed, false)
  assert.deepEqual(output, {
    approved: false,
    skipped: true,
    changed: false,
    categoryId: 'office',
    toolName: 'create_word_document',
    rejectionMessage: 'not now',
    message: '用户拒绝授权 办公文档 工具，并说明：not now',
  })
})

test('ToolExecutionPolicy denies missing or unavailable tools before execution', () => {
  const registry = new ToolRegistry()
  registry.register(
    'read_only',
    createTool(async () => null, {
      permissions: ['fs:read'],
    }),
    'general'
  )
  const policy = new ToolExecutionPolicy(registry)

  assert.deepEqual(
    policy.prepareExecution({
      toolCallId: 'tool-1',
      toolName: 'missing_tool',
      args: {},
      baseContext: createContext(),
      abortSignal: new AbortController().signal,
    }),
    {
      allowed: false,
      error: 'No such tool: missing_tool',
    }
  )

  assert.deepEqual(
    policy.prepareExecution({
      toolCallId: 'tool-2',
      toolName: 'read_only',
      args: {},
      baseContext: createContext({
        permissions: new Set(),
      }),
      abortSignal: new AbortController().signal,
    }),
    {
      allowed: false,
      error: 'Tool is not available in the current context: read_only',
    }
  )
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
