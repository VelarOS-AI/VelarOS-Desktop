import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { ToolExecutionPolicy } from '../../../main/agent/ToolExecutionPolicy'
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

function createContext(options: {
  enabled?: boolean
  permissions?: ToolContext['grantedPermissions']
  recordToolResult?: (toolName: string, result: unknown) => void
  getRedundantToolCallMessage?: (toolName: string, args: Record<string, unknown>) => string | null
} = {}): ToolContext {
  return {
    abortSignal: new AbortController().signal,
    log: Log.tag('Test'),
    grantedPermissions: options.permissions ?? new Set(),
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => options.enabled ?? true,
    codingSession: {
      hasToolCategoryAccess: () => true,
      recordToolResult: options.recordToolResult ?? (() => undefined),
      getRedundantToolCallMessage: options.getRedundantToolCallMessage,
    },
    role: {
      id: 'coder',
      label: 'coder',
      description: 'coder',
      nextAllowedRoles: [],
    },
  } as never
}

function createTool(
  execute: VelaTool<Record<string, never>>['execute'],
  overrides: Partial<VelaTool<Record<string, never>>> = {}
): VelaTool<Record<string, never>> {
  return {
    description: 'test tool',
    schema: z.object({}),
    permissions: [],
    execute,
    ...overrides,
  }
}

test('ToolExecutionPolicy prepares, executes, and records successful tools', async () => {
  const registry = new ToolRegistry()
  let receivedScope = ''
  let recorded: Array<[string, unknown]> = []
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
    args: { command: 'bun run typecheck:node' },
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
