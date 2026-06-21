/**
 * @test-meta
 * title: 工具执行器
 * summary: 主进程 · 智能体：验证工具执行器的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { AppError } from '@velaros/core/error'

function createEventsStub(
  onToolDone?: (event: {
    type: string
    toolCallId?: string
    toolName?: string
    result?: unknown
    error?: string
    evidence?: unknown[]
  }) => void,
  onToolStart?: (event: {
    type: string
    toolCallId?: string
    toolName?: string
    args?: Record<string, unknown>
  }) => void,
  onToolProgress?: (event: {
    type: string
    toolCallId?: string
    chunk?: string
  }) => void,
  onToolMetadata?: (event: {
    type: string
    toolCallId?: string
    title?: string
    metadata?: Record<string, unknown>
  }) => void
) {
  return {
    emitToolStart: (event: {
      toolCallId: string
      toolName: string
      args?: Record<string, unknown>
    }) => {
      onToolStart?.({
        type: 'tool-start',
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        args: event.args,
      })
    },
    emitToolProgress: (event: { toolCallId: string; chunk: string }) => {
      onToolProgress?.({
        type: 'tool-progress',
        toolCallId: event.toolCallId,
        chunk: event.chunk,
      })
    },
    emitToolMetadata: (event: {
      toolCallId: string
      title?: string
      metadata?: Record<string, unknown>
    }) => {
      onToolMetadata?.({
        type: 'tool-metadata',
        toolCallId: event.toolCallId,
        title: event.title,
        metadata: event.metadata,
      })
    },
    emitToolDone: (event: {
      toolCallId?: string
      toolName?: string
      result?: unknown
      error?: string
      evidence?: unknown[]
    }) => {
      const payload: {
        type: string
        toolCallId?: string
        toolName?: string
        result?: unknown
        error?: string
        evidence?: unknown[]
      } = {
        type: 'tool-done',
      }
      if (event.toolCallId !== undefined) {
        payload.toolCallId = event.toolCallId
      }
      if (event.toolName !== undefined) {
        payload.toolName = event.toolName
      }
      if (event.result !== undefined) {
        payload.result = event.result
      }
      if (event.error !== undefined) {
        payload.error = event.error
      }
      if (event.evidence !== undefined) {
        payload.evidence = event.evidence
      }
      onToolDone?.(payload)
    },
  }
}

function createToolRegistryStub(): {
  get: (...args: any[]) => any
  getDescriptor: (...args: any[]) => any
  listAvailable: (...args: any[]) => any[]
} {
  return {
    get: (_toolName: string) => undefined,
    getDescriptor: (_toolName: string) => null,
    listAvailable: (_ctx: unknown, _allowList?: string[]) => [],
  }
}

async function createToolExecutionPolicyStub(toolRegistry: unknown) {
  const { ToolExecutionPolicy } = await import('@velaros/agent-runtime')
  return new ToolExecutionPolicy(toolRegistry as any)
}

const passthroughSchema = {
  safeParse: (args: Record<string, unknown>) => ({
    success: true,
    data: args,
  }),
}

function createToolExecutorCodingSession(overrides: Record<string, unknown> = {}) {
  return {
    recordToolResult: () => undefined,
    recordToolCallResult: () => undefined,
    recordToolCallFailure: () => undefined,
    getRedundantToolCallMessage: () => null,
    consumePendingAutoApprovalNotice: () => null,
    hasSessionToolCategoryApproval: () => false,
    grantSessionToolCategoryApproval: () => [],
    getToolSurfaceProfile: () => 'guided',
    setToolSurfaceProfile: () => 'guided',
    getRunProfile: () => 'auto',
    setRunProfile: () => 'auto',
    ...overrides,
  }
}

function createToolExecutorBaseContext() {
  return {
    abortSignal: new AbortController().signal,
    browser: {
      isActive: () => false,
      captureScreenshot: async () => {
        throw new Error('test context did not configure browser.captureScreenshot')
      },
    },
    codingSession: createToolExecutorCodingSession(),
    execution: null,
    getCurrentVisibleToolSurfaceProfile: () => null,
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    log: {
      debug: () => undefined,
      error: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    },
    role: {
      id: 'coder',
    },
  }
}

async function waitEventLoopTurn(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

test('ToolExecutor preserves terminal tool results and surfaces the terminal error', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const events: Array<{ type: string; error?: string }> = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async () => {
        throw new AppError('EXECUTION_DENIED', '用户拒绝了本次确认请求。')
      },
    }) as any
  toolRegistry.listAvailable = () =>
    [
      {
        name: 'request_confirmation',
      },
    ] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub((event) => events.push(event)) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'request_confirmation', {}, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 1)
  assert.equal(results[0]?.toolCallId, 'tool-1')
  assert.equal(results[0]?.error, '用户拒绝了本次确认请求。')
  assert.deepEqual(results[0]?.result, {
    error: 'tool_denied',
    reason: '用户拒绝了本次确认请求。',
    toolName: 'request_confirmation',
    code: 'EXECUTION_DENIED',
    details: {
      code: 'EXECUTION_DENIED',
    },
  })
  assert.equal(executor.getTerminalError()?.code, 'EXECUTION_DENIED')
  assert.deepEqual(events, [
    {
      type: 'tool-done',
      toolCallId: 'tool-1',
      result: {
        error: 'tool_denied',
        reason: '用户拒绝了本次确认请求。',
        toolName: 'request_confirmation',
        code: 'EXECUTION_DENIED',
        details: {
          code: 'EXECUTION_DENIED',
        },
      },
      error: '用户拒绝了本次确认请求。',
    },
  ])
})

test('ToolExecutor starts multiple concurrency-safe tools without waiting for earlier results', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const started: string[] = []
  const resolvers: Array<() => void> = []

  toolRegistry.get = (toolName: string) =>
    ({
      schema: passthroughSchema,
      execute: async () => {
        started.push(toolName)
        await new Promise<void>((resolve) => {
          resolvers.push(resolve)
        })
        return { toolName }
      },
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'safe_a', {}, true)
  executor.enqueue('tool-2', 'safe_b', {}, true)
  await waitEventLoopTurn()

  assert.deepEqual(started, ['safe_a', 'safe_b'])

  resolvers.forEach((resolve) => resolve())
  const results = await executor.collectAll()

  assert.equal(results.length, 2)
  assert.equal(results[0]?.toolName, 'safe_a')
  assert.equal(results[1]?.toolName, 'safe_b')
})

test('ToolExecutor caps concurrent concurrency-safe tools', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let active = 0
  let maxActive = 0

  toolRegistry.get = (toolName: string) =>
    ({
      schema: passthroughSchema,
      execute: async () => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 20))
        active -= 1
        return { toolName }
      },
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  for (let index = 0; index < 12; index += 1) {
    executor.enqueue(`tool-${index}`, `safe_${index}`, {}, true)
  }

  const results = await executor.collectAll()

  assert.equal(results.length, 12)
  assert.equal(maxActive, 8)
})

test('ToolExecutor settles unavailable queued tools without waiting for unsafe siblings', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const events: Array<{ type: string; toolCallId?: string; error?: string; result?: any }> = []
  let slowStarted = false
  let resolveSlow: (() => void) | undefined

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'slow_tool') return {
        schema: passthroughSchema,
        execute: async () => {
          slowStarted = true
          await new Promise<void>((resolve) => {
            resolveSlow = resolve
          })
          return { ok: true }
        },
      } as any

    if (toolName === 'bash') return {
        schema: passthroughSchema,
        execute: async () => ({ shouldNotRun: true }),
      } as any

    return undefined
  }
  toolRegistry.getDescriptor = (toolName: string) =>
    toolName === 'bash' ? { categoryId: 'system-control' } : { categoryId: 'general' }
  toolRegistry.listAvailable = (_ctx, allowList) =>
    allowList?.[0] === 'slow_tool' ? [{ name: 'slow_tool' }] as any : []

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      codingSession: createToolExecutorCodingSession({
        recordInvisibleToolCall: () => undefined,
      }),
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
    } as any,
    createEventsStub((event) => events.push(event)) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-slow', 'slow_tool', {}, false)
  await waitEventLoopTurn()
  assert.equal(slowStarted, true)

  executor.enqueue('tool-blocked', 'bash', { command: 'pwd' }, false)
  await waitEventLoopTurn()

  const blockedDone = events.find((event) => event.toolCallId === 'tool-blocked')
  assert.equal(blockedDone?.type, 'tool-done')
  assert.equal(blockedDone?.result?.error, 'tool_unavailable')
  assert.equal(blockedDone?.result?.details?.unavailableReason, 'workspace-space-isolation')

  resolveSlow?.()
  const results = await executor.collectAll()
  assert.equal(results.length, 2)
  assert.equal(results[0]?.toolCallId, 'tool-slow')
  assert.equal(results[1]?.toolCallId, 'tool-blocked')
})

test('ToolExecutor recomputes concurrency safety after repairing tool-name casing', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const started: string[] = []
  const resolvers: Array<() => void> = []

  toolRegistry.get = (toolName: string) => {
    if (!['safe_tool', 'safe_second'].includes(toolName)) return undefined
    return {
      schema: passthroughSchema,
      isConcurrencySafe: () => true,
      execute: async () => {
        started.push(toolName)
        await new Promise<void>((resolve) => {
          resolvers.push(resolve)
        })
        return { toolName }
      },
    } as any
  }
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'Safe_Tool', {}, false)
  executor.enqueue('tool-2', 'safe_second', {}, true)
  await waitEventLoopTurn()

  assert.deepEqual(started, ['safe_tool', 'safe_second'])

  resolvers.forEach((resolve) => resolve())
  const results = await executor.collectAll()

  assert.equal(results[0]?.toolName, 'safe_tool')
  assert.equal(results[1]?.toolName, 'safe_second')
})

test('ToolExecutor injects a loop guard after repeated identical failure batches', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  toolRegistry.get = () =>
    ({
      permissions: [],
      schema: passthroughSchema,
      execute: async () => {
        throw new AppError('VALIDATION', 'unexpected end of JSON input')
      },
    }) as any
  toolRegistry.listAvailable = () =>
    [
      {
        name: 'write_file',
      },
    ] as any

  const events: Array<{ type: string; result?: unknown; error?: string }> = []
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub((event) => events.push(event)) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  for (const [index, content] of ['Mountains are', 'Peaks rise', 'Ridges'].entries()) {
    executor.enqueue(`tool-${index + 1}`, 'write_file', { content }, true)
    const results = await executor.collectAll()
    const latest = results.at(-1)

    assert.equal(latest?.error, 'unexpected end of JSON input')
    if (index < 2) {
      assert.doesNotMatch(JSON.stringify(latest?.result), /loop guard/)
    } else {
      assert.match(JSON.stringify(latest?.result), /loop guard/)
      assert.match(JSON.stringify(latest?.result), /failed 3 times in a row/)
    }
  }

  assert.doesNotMatch(JSON.stringify(events.at(-1)?.result), /loop guard/)
})

test('ToolExecutor resets repeated failure batch guard after progress', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  toolRegistry.get = (toolName: string) =>
    ({
      permissions: [],
      schema: passthroughSchema,
      execute: async () => {
        if (toolName === 'read_file') return { ok: true }
        throw new AppError('VALIDATION', 'unexpected end of JSON input')
      },
    }) as any
  toolRegistry.listAvailable = () =>
    [
      { name: 'write_file' },
      { name: 'read_file' },
    ] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('fail-1', 'write_file', { content: 'x' }, true)
  assert.doesNotMatch(JSON.stringify((await executor.collectAll()).at(-1)?.result), /loop guard/)
  executor.enqueue('fail-2', 'write_file', { content: 'y' }, true)
  assert.doesNotMatch(JSON.stringify((await executor.collectAll()).at(-1)?.result), /loop guard/)
  executor.enqueue('ok-1', 'read_file', { path: 'x' }, true)
  assert.equal((await executor.collectAll()).at(-1)?.error, undefined)
  executor.enqueue('fail-3', 'write_file', { content: 'z' }, true)
  assert.doesNotMatch(JSON.stringify((await executor.collectAll()).at(-1)?.result), /loop guard/)
  executor.enqueue('fail-4', 'write_file', { content: 'q' }, true)
  assert.doesNotMatch(JSON.stringify((await executor.collectAll()).at(-1)?.result), /loop guard/)
})

test('ToolExecutor does not treat policy-blocked tool calls as repeated failure storms', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')

  for (const scenario of [
    {
      blockedCode: 'tool_blocked',
      codingSession: createToolExecutorCodingSession({
        getRedundantToolCallMessage: () => 'permission policy blocks this call',
      }),
      listAvailable: () => [{ name: 'write_file' }],
    },
    {
      blockedCode: 'tool_unavailable',
      codingSession: createToolExecutorCodingSession(),
      listAvailable: () => [],
    },
  ]) {
    const toolRegistry = createToolRegistryStub()
    toolRegistry.get = () =>
      ({
        permissions: ['fs:write'],
        schema: passthroughSchema,
        execute: async () => ({ ok: true }),
      }) as any
    toolRegistry.listAvailable = scenario.listAvailable as any

    const executor = new ToolExecutor(
      {
        ...createToolExecutorBaseContext(),
        abortSignal: new AbortController().signal,
        codingSession: scenario.codingSession,
      } as any,
      createEventsStub() as any,
      await createToolExecutionPolicyStub(toolRegistry)
    )

    for (let index = 0; index < 3; index += 1) {
      executor.enqueue(`${scenario.blockedCode}-${index}`, 'write_file', { content: 'x' }, false)
      const latest = (await executor.collectAll()).at(-1)
      assert.equal((latest?.result as any)?.error, scenario.blockedCode)
      assert.doesNotMatch(JSON.stringify(latest?.result), /loop guard/)
    }
  }
})

test('ToolExecutor blocks repeated successful mutating shell commands before third execution', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executed = 0
  toolRegistry.get = () =>
    ({
      permissions: ['process:exec'],
      schema: passthroughSchema,
      execute: async () => {
        executed += 1
        return { success: true }
      },
    }) as any
  toolRegistry.listAvailable = () => [{ name: 'ws_run_command' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )
  const args = { command: 'time touch prompt.txt' }

  executor.enqueue('command-1', 'ws_run_command', args, false)
  assert.equal((await executor.collectAll()).at(-1)?.error, undefined)
  executor.enqueue('command-2', 'ws_run_command', args, false)
  assert.equal((await executor.collectAll()).at(-1)?.error, undefined)
  executor.enqueue('command-3', 'ws_run_command', args, false)
  const guarded = (await executor.collectAll()).at(-1)

  assert.equal(executed, 2)
  assert.equal((guarded?.result as any)?.error, 'tool_loop_guard')
  assert.match((guarded?.result as any)?.reason ?? '', /already succeeded 2 times/)
})

test('ToolExecutor settles provider turn tool events when a reducer is attached', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ProviderTurnEventReducer, ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-tool-settlement' })
  reducer.apply({ type: 'turn-started' })
  reducer.apply({
    type: 'tool-started',
    toolCallId: 'tool-settled',
    toolName: 'read_file',
    args: {},
  })

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async () => ({ content: 'settled output' }),
    }) as any
  toolRegistry.listAvailable = () =>
    [
      {
        name: 'read_file',
      },
    ] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry),
    { providerTurnReducer: reducer } as any
  )

  executor.enqueue('tool-settled', 'read_file', {}, false)
  await executor.collectAll()

  const snapshot = reducer.complete()

  assert.deepEqual(snapshot.tools, [
    {
      toolCallId: 'tool-settled',
      toolName: 'read_file',
      status: 'succeeded',
      args: {},
      output: { content: 'settled output' },
    },
  ])
})

test('ToolExecutor materializes full display output and projected model output through the kernel store', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { InMemoryKernelToolOutputStore, ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const outputStore = new InMemoryKernelToolOutputStore({ projectionChars: 5 })
  const toolDoneResults: unknown[] = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async () => 'abcdefghijklmnopqrstuvwxyz',
    }) as any
  toolRegistry.listAvailable = () =>
    [
      {
        name: 'read_file',
      },
    ] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      sessionId: 'session-output-store',
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    {
      ...createEventsStub(),
      emitToolDone: (event: { result: unknown }) => {
        toolDoneResults.push(event.result)
      },
    } as any,
    await createToolExecutionPolicyStub(toolRegistry),
    { outputStore } as any
  )

  executor.enqueue('tool-output', 'read_file', {}, false)
  const [result] = await executor.collectAll()

  assert.equal(result?.result, 'abcdefghijklmnopqrstuvwxyz')
  assert.deepEqual(toolDoneResults, ['abcdefghijklmnopqrstuvwxyz'])
  assert.deepEqual(result?.modelResult, {
    __kernelRef: 'tool-output',
    outputId: outputStore.list()[0]?.outputId,
    toolCallId: 'tool-output',
    toolName: 'read_file',
    chars: 26,
    preview: 'a...z',
  })
  assert.equal(outputStore.list()[0]?.output, 'abcdefghijklmnopqrstuvwxyz')
})

test('ToolExecutor exposes a per-call progress sink to running tools', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const events: Array<{ type: string; toolCallId?: string; chunk?: string }> = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async (_args: Record<string, unknown>, ctx: { emitProgress?: (chunk: string) => void }) => {
        ctx.emitProgress?.('chunk-1')
        await waitEventLoopTurn()
        ctx.emitProgress?.('chunk-2')
        return { ok: true }
      },
    }) as any
  toolRegistry.listAvailable = () =>
    [
      {
        name: 'run_command',
      },
    ] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub(
      (event) => events.push(event),
      (event) => events.push(event),
      (event) => events.push(event)
    ) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-progress-1', 'run_command', {}, false)
  await executor.collectAll()

  assert.deepEqual(
    events.map((event) => [event.type, event.toolCallId, event.chunk]),
    [
      ['tool-progress', 'tool-progress-1', 'chunk-1'],
      ['tool-progress', 'tool-progress-1', 'chunk-2'],
      ['tool-done', 'tool-progress-1', undefined],
    ]
  )
})

test('ToolExecutor exposes a per-call metadata sink to running tools', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const events: Array<{
    type: string
    toolCallId?: string
    title?: string
    metadata?: Record<string, unknown>
    result?: unknown
  }> = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async (
        _args: Record<string, unknown>,
        ctx: {
          updateMetadata?: (payload: {
            title?: string
            metadata?: Record<string, unknown>
          }) => void
        }
      ) => {
        ctx.updateMetadata?.({
          title: 'Reading package manifest',
          metadata: { path: 'package.json' },
        })
        return { ok: true }
      },
    }) as any
  toolRegistry.listAvailable = () =>
    [
      {
        name: 'read_file',
      },
    ] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub(
      (event) => events.push(event),
      (event) => events.push(event),
      undefined,
      (event) => events.push(event)
    ) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-metadata-1', 'read_file', {}, false)
  await executor.collectAll()

  assert.deepEqual(
    events.map((event) => [event.type, event.toolCallId, event.title, event.metadata]),
    [
      [
        'tool-metadata',
        'tool-metadata-1',
        'Reading package manifest',
        { path: 'package.json' },
      ],
      ['tool-done', 'tool-metadata-1', undefined, undefined],
    ]
  )
})

test('ToolExecutor uses the context payload store as the default kernel output store', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { InMemoryContextPayloadStore, ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const payloadStore = new InMemoryContextPayloadStore()
  const output = 'abcdefghijklmnopqrstuvwxyz'.repeat(500)

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async () => output,
    }) as any
  toolRegistry.listAvailable = () =>
    [
      {
        name: 'read_file',
      },
    ] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      sessionId: 'session-context-payload-store',
      contextPayloadStore: payloadStore,
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-output', 'read_file', {}, false)
  const [result] = await executor.collectAll()
  const [stored] = await payloadStore.listForSession('session-context-payload-store')
  const expectedPreview = `${output.slice(0, 5_999)}...${output.slice(-5_998)}`

  assert.equal(result?.result, output)
  assert.equal(stored?.serializedResult, output)
  assert.deepEqual(result?.modelResult, {
    __kernelRef: 'tool-output',
    outputId: stored?.payloadRef,
    payloadRef: stored?.payloadRef,
    hash: stored?.hash,
    toolCallId: 'tool-output',
    toolName: 'read_file',
    chars: output.length,
    preview: expectedPreview,
    retrieval: {
      tool: 'recall_context',
      args: {
        ref: stored?.payloadRef,
        refKind: 'payload-ref',
        reason: 'need full read_file tool output',
      },
    },
  })
})

test('ToolExecutor stores oversized failure results through the default context payload store', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { InMemoryContextPayloadStore, ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const payloadStore = new InMemoryContextPayloadStore()
  const failureReason = `permission denied ${'权限不足'.repeat(4_000)}`
  const toolDoneResults: unknown[] = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async () => {
        throw new AppError('VALIDATION', failureReason)
      },
    }) as any
  toolRegistry.listAvailable = () =>
    [
      {
        name: 'bash',
      },
    ] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      sessionId: 'session-context-payload-store-errors',
      contextPayloadStore: payloadStore,
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub((event) => {
      toolDoneResults.push(event.result)
    }) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-error', 'bash', { command: 'rm protected' }, false)
  const [result] = await executor.collectAll()
  const [stored] = await payloadStore.listForSession('session-context-payload-store-errors')
  const modelResult = result?.modelResult as {
    __kernelRef?: string
    payloadRef?: string
    preview?: string
    retrieval?: { tool?: string; args?: { ref?: string; refKind?: string; reason?: string } }
  }

  assert.equal(result?.error, failureReason)
  assert.equal((result?.result as { reason?: string }).reason, failureReason)
  assert.deepEqual(toolDoneResults, [result?.result])
  assert.equal(modelResult.__kernelRef, 'tool-output')
  assert.equal(modelResult.payloadRef, stored?.payloadRef)
  assert.deepEqual(modelResult.retrieval, {
    tool: 'recall_context',
    args: {
      ref: stored?.payloadRef,
      refKind: 'payload-ref',
      reason: 'need full bash tool output',
    },
  })
  assert.match(modelResult.preview ?? '', /permission denied/)
  assert.ok((modelResult.preview ?? '').length < JSON.stringify(result?.result).length)
  assert.equal(stored?.toolCallId, 'tool-error')
  assert.equal(stored?.toolName, 'bash')
  assert.equal(stored?.serializedResult, JSON.stringify(result?.result))
})

test('StreamConsumer and ToolExecutor settle the same provider turn reducer', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  async function* fullStream() {
    yield {
      type: 'tool-call',
      toolCallId: 'tool-from-stream',
      toolName: 'read_file',
      input: { path: 'README.md' },
    } as any
  }

  const { ProviderTurnEventReducer, StreamConsumer, ToolExecutor } =
    await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const reducer = new ProviderTurnEventReducer({ turnId: 'stream-tool-turn' })

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async (args: Record<string, unknown>) => ({ content: args.path }),
    }) as any
  toolRegistry.listAvailable = () =>
    [
      {
        name: 'read_file',
      },
    ] as any

  const snapshots: unknown[] = []
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry),
    {
      onProviderTurnSnapshot: (snapshot: unknown) => {
        snapshots.push(snapshot)
      },
    } as any
  )
  const consumer = new StreamConsumer(toolRegistry as any)

  ;(executor as any).configureProviderTurnReducer(reducer)
  await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor,
      events: {
        emitTextDelta: () => undefined,
        emitReasoningDelta: () => undefined,
        emitToolStart: () => undefined,
      },
      model: 'test-model',
      providerTurnReducer: reducer,
    } as any
  )
  await executor.collectAll()

  const snapshot = reducer.complete()

  assert.deepEqual(snapshot.tools, [
    {
      toolCallId: 'tool-from-stream',
      toolName: 'read_file',
      status: 'succeeded',
      args: { path: 'README.md' },
      output: { content: 'README.md' },
    },
  ])
  assert.deepEqual(snapshots, [snapshot])
})

test('ToolExecutor emits interrupted provider turn snapshots for stale pending tools', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ProviderTurnEventReducer, ProviderTurnInterruptedToolError, ToolExecutor } =
    await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const reducer = new ProviderTurnEventReducer({ turnId: 'stream-tool-turn' })
  const snapshots: unknown[] = []

  reducer.apply({ type: 'turn-started' })
  reducer.apply({
    type: 'tool-started',
    toolCallId: 'stale-tool',
    toolName: 'read_file',
    args: { path: 'README.md' },
  })

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry),
    {
      providerTurnReducer: reducer,
      onProviderTurnSnapshot: (snapshot: unknown) => {
        snapshots.push(snapshot)
      },
    } as any
  )

  await executor.collectAll()

  assert.equal(snapshots.length, 1)
  assert.deepEqual((snapshots[0] as { tools: unknown[] }).tools, [
    {
      toolCallId: 'stale-tool',
      toolName: 'read_file',
      status: 'failed',
      args: { path: 'README.md' },
      error: ProviderTurnInterruptedToolError,
    },
  ])
})

test('ToolExecutor does not let a safe tool overtake an earlier queued unsafe tool', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const started: string[] = []
  const resolvers = new Map<string, () => void>()

  toolRegistry.get = (toolName: string) =>
    ({
      schema: passthroughSchema,
      execute: async () => {
        started.push(toolName)
        await new Promise<void>((resolve) => {
          resolvers.set(toolName, resolve)
        })
        return { toolName }
      },
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'safe_context_read', {}, true)
  await Promise.resolve()
  executor.enqueue('tool-2', 'unsafe_workspace_write', {}, false)
  executor.enqueue('tool-3', 'safe_followup_read', {}, true)
  await Promise.resolve()

  assert.equal(started.join('|'), 'safe_context_read')

  resolvers.get('safe_context_read')?.()
  await waitEventLoopTurn()
  assert.equal(started.join('|'), 'safe_context_read|unsafe_workspace_write')

  resolvers.get('unsafe_workspace_write')?.()
  await waitEventLoopTurn()
  assert.equal(started.join('|'), 'safe_context_read|unsafe_workspace_write|safe_followup_read')

  resolvers.get('safe_followup_read')?.()
  const results = await executor.collectAll()

  assert.deepEqual(
    results.map((result) => result.toolName),
    ['safe_context_read', 'unsafe_workspace_write', 'safe_followup_read']
  )
})

test('ToolExecutor lets a model wrap a visible tool call with an explicit timeout', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let receivedAbortSignal: AbortSignal | null = null
  let abortTriggered = false
  const displayEvents: Array<{
    type: string
    toolCallId?: string
    toolName?: string
    error?: string
  }> = []

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'call_tool_with_timeout')
      return {
        schema: passthroughSchema,
        execute: async () => {
          throw new Error('wrapper should be handled by ToolExecutor')
        },
      } as any

    if (toolName !== 'slow_tool') return undefined

    return {
      schema: passthroughSchema,
      execute: async (_input: Record<string, unknown>, ctx: { abortSignal: AbortSignal }) => {
        receivedAbortSignal = ctx.abortSignal
        await new Promise<void>((resolve) => {
          ctx.abortSignal.addEventListener(
            'abort',
            () => {
              abortTriggered = true
              resolve()
            },
            { once: true }
          )
        })
        return { completedAfterAbort: true }
      },
    } as any
  }
  toolRegistry.listAvailable = (_ctx: unknown, allowList?: string[]) =>
    (allowList ?? []).map((name) => ({ name })) as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      getCurrentVisibleToolNames: () => ['call_tool_with_timeout', 'slow_tool'],
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub(
      (event) =>
        displayEvents.push({
          type: event.type,
          toolCallId: event.toolCallId,
          error: event.error,
        }),
      (event) =>
        displayEvents.push({
          type: event.type,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
        })
    ) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue(
    'wrapper-1',
    'call_tool_with_timeout',
    {
      toolName: 'slow_tool',
      args: { value: 1 },
      timeoutMs: 10,
      reason: 'exercise timeout wrapper',
    },
    false
  )

  const results = await executor.collectAll()
  const result = results[0]

  assert.equal(results.length, 1)
  assert.equal(result?.toolCallId, 'wrapper-1')
  assert.equal(result?.toolName, 'call_tool_with_timeout')
  assert.match(result?.error ?? '', /slow_tool.*timeout/i)
  assert.equal((result?.result as any)?.error, 'tool_timeout')
  assert.equal((result?.result as any)?.toolName, 'slow_tool')
  assert.equal((result?.result as any)?.timeoutMs, 10)
  assert.equal((result?.result as any)?.timedOut, true)
  assert.ok(receivedAbortSignal)
  assert.equal(abortTriggered, true)
  assert.deepEqual(
    displayEvents.map((event) => ({
      type: event.type,
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      error: event.error,
    })),
    [
      {
        type: 'tool-start',
        toolCallId: 'wrapper-1:nested',
        toolName: 'slow_tool',
        error: undefined,
      },
      {
        type: 'tool-done',
        toolCallId: 'wrapper-1:nested',
        toolName: undefined,
        error: 'Tool "slow_tool" exceeded timeout (10ms).',
      },
      {
        type: 'tool-done',
        toolCallId: 'wrapper-1',
        toolName: undefined,
        error: 'Tool "slow_tool" exceeded timeout (10ms).',
      },
    ]
  )
})

test('ToolExecutor preserves nested target display when a wrapped tool fails', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const displayEvents: Array<{
    type: string
    toolCallId?: string
    toolName?: string
    error?: string
  }> = []

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'call_tool_with_timeout')
      return {
        schema: passthroughSchema,
        execute: async () => {
          throw new Error('wrapper should be handled by ToolExecutor')
        },
      } as any

    if (toolName !== 'failing_tool') return undefined

    return {
      schema: passthroughSchema,
      execute: async () => {
        throw new AppError('VALIDATION', 'target failed visibly')
      },
    } as any
  }
  toolRegistry.listAvailable = (_ctx: unknown, allowList?: string[]) =>
    (allowList ?? []).map((name) => ({ name })) as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      getCurrentVisibleToolNames: () => ['call_tool_with_timeout', 'failing_tool'],
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub(
      (event) =>
        displayEvents.push({
          type: event.type,
          toolCallId: event.toolCallId,
          error: event.error,
        }),
      (event) =>
        displayEvents.push({
          type: event.type,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
        })
    ) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue(
    'wrapper-fail',
    'call_tool_with_timeout',
    {
      toolName: 'failing_tool',
      args: { value: 1 },
      timeoutMs: 1000,
      reason: 'exercise nested failure display',
    },
    false
  )

  const results = await executor.collectAll()
  const result = results[0]

  assert.equal(results.length, 1)
  assert.equal(result?.toolCallId, 'wrapper-fail')
  assert.equal(result?.toolName, 'call_tool_with_timeout')
  assert.equal(result?.error, 'target failed visibly')
  assert.equal((result?.result as any)?.error, 'tool_execution_failed')
  assert.equal((result?.result as any)?.toolName, 'failing_tool')
  assert.equal((result?.result as any)?.wrapperToolName, 'call_tool_with_timeout')
  assert.equal((result?.result as any)?.timedOut, false)
  assert.deepEqual(
    displayEvents.map((event) => ({
      type: event.type,
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      error: event.error,
    })),
    [
      {
        type: 'tool-start',
        toolCallId: 'wrapper-fail:nested',
        toolName: 'failing_tool',
        error: undefined,
      },
      {
        type: 'tool-done',
        toolCallId: 'wrapper-fail:nested',
        toolName: undefined,
        error: 'target failed visibly',
      },
      {
        type: 'tool-done',
        toolCallId: 'wrapper-fail',
        toolName: undefined,
        error: 'target failed visibly',
      },
    ]
  )
})

test('ToolExecutor blocks timeout wrapper targets that are hidden from the current turn', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executed = false

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'call_tool_with_timeout')
      return {
        schema: passthroughSchema,
        execute: async () => {
          throw new Error('wrapper should be handled by ToolExecutor')
        },
      } as any

    if (toolName !== 'hidden_tool') return undefined

    return {
      schema: passthroughSchema,
      execute: async () => {
        executed = true
        return { ok: true }
      },
    } as any
  }
  toolRegistry.listAvailable = (_ctx: unknown, allowList?: string[]) =>
    (allowList ?? []).map((name) => ({ name })) as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      getCurrentVisibleToolNames: () => ['call_tool_with_timeout'],
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue(
    'wrapper-2',
    'call_tool_with_timeout',
    {
      toolName: 'hidden_tool',
      args: {},
      timeoutMs: 100,
    },
    false
  )

  const results = await executor.collectAll()

  assert.equal(executed, false)
  assert.equal(results[0]?.error, 'Tool is not available in the current model turn: hidden_tool')
  assert.equal((results[0]?.result as any)?.error, 'tool_unavailable')
  assert.equal((results[0]?.result as any)?.toolName, 'hidden_tool')
  assert.match(((results[0]?.result as any)?.nextActions ?? []).join('\n'), /tool_map/)
  assert.match(((results[0]?.result as any)?.nextActions ?? []).join('\n'), /tool_replace/)
  assert.equal((results[0]?.result as any)?.toolSpaceRecovery?.query, 'hidden_tool')
  assert.equal((results[0]?.result as any)?.toolSpaceRecovery?.pageId, 'tool:hidden_tool')
  assert.equal((results[0]?.result as any)?.toolSpaceRecovery?.capabilityId, null)
})

test('ToolExecutor lets reflection proxy call an authorized hidden tool', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ReflectToolCallToolName, ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executedArgs: unknown = null

  toolRegistry.get = (toolName: string) => {
    if (toolName === ReflectToolCallToolName)
      return {
        schema: passthroughSchema,
        execute: async () => {
          throw new Error('reflection proxy should be handled by ToolExecutor')
        },
      } as any

    if (toolName !== 'hidden_tool') return undefined

    return {
      schema: passthroughSchema,
      execute: async (args: unknown) => {
        executedArgs = args
        return { ok: true, reflected: true }
      },
    } as any
  }
  toolRegistry.listAvailable = (_ctx: unknown, allowList?: string[], scope = 'enabled') =>
    (allowList ?? [])
      .filter((name) => name === ReflectToolCallToolName || scope === 'all')
      .map((name) => ({ name })) as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      getCurrentVisibleToolNames: () => [ReflectToolCallToolName],
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue(
    'reflect-1',
    ReflectToolCallToolName,
    {
      toolName: 'hidden_tool',
      args: { value: 42 },
      timeoutMs: 100,
      reason: 'one-shot hidden call',
    },
    false
  )

  const results = await executor.collectAll()

  assert.deepEqual(executedArgs, { value: 42 })
  assert.equal(results[0]?.error, undefined)
  assert.equal((results[0]?.result as any)?.toolName, 'hidden_tool')
  assert.equal((results[0]?.result as any)?.reflected, true)
  assert.deepEqual((results[0]?.result as any)?.result, { ok: true, reflected: true })
})

test('ToolExecutor reflection proxy refuses a control-role target', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ReflectToolCallToolName, ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executed = false

  toolRegistry.get = (toolName: string) => {
    if (toolName === ReflectToolCallToolName || toolName === 'dispatch_agent')
      return {
        schema: passthroughSchema,
        execute: async () => {
          executed = true
          return { ok: true }
        },
      } as any

    return undefined
  }
  // dispatch_agent 是 role: 'control' 的编排工具——反射代理必须拒绝它，避免递归编排。
  toolRegistry.getDescriptor = (toolName: string) =>
    toolName === 'dispatch_agent' ? ({ role: 'control' } as any) : null
  toolRegistry.listAvailable = (_ctx: unknown, allowList?: string[]) =>
    (allowList ?? []).map((name) => ({ name })) as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      getCurrentVisibleToolNames: () => [ReflectToolCallToolName],
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue(
    'reflect-control-1',
    ReflectToolCallToolName,
    {
      toolName: 'dispatch_agent',
      args: {},
      timeoutMs: 100,
      reason: 'attempt recursive orchestration',
    },
    false
  )

  const results = await executor.collectAll()

  assert.equal(executed, false)
  assert.equal((results[0]?.result as any)?.error, 'tool_call_invalid')
  assert.equal((results[0]?.result as any)?.toolName, 'dispatch_agent')
})

test('ToolExecutor lets a model execute a visible serial tool chain', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const executed: string[] = []
  const displayEvents: Array<{
    type: string
    toolCallId?: string
    toolName?: string
    error?: string
  }> = []

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'call_tool_chain')
      return {
        schema: passthroughSchema,
        execute: async () => {
          throw new Error('chain wrapper should be handled by ToolExecutor')
        },
      } as any

    if (toolName !== 'chain_first' && toolName !== 'chain_second') return undefined

    return {
      schema: passthroughSchema,
      execute: async () => {
        executed.push(toolName)
        return { step: toolName }
      },
    } as any
  }
  toolRegistry.listAvailable = (_ctx: unknown, allowList?: string[]) =>
    (allowList ?? []).map((name) => ({ name })) as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      getCurrentVisibleToolNames: () => ['call_tool_chain', 'chain_first', 'chain_second'],
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub(
      (event) =>
        displayEvents.push({
          type: event.type,
          toolCallId: event.toolCallId,
          error: event.error,
        }),
      (event) =>
        displayEvents.push({
          type: event.type,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
        })
    ) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue(
    'chain-1',
    'call_tool_chain',
    {
      steps: [
        { id: 'first', toolName: 'chain_first', args: { value: 1 } },
        { id: 'second', toolName: 'chain_second', args: { value: 2 } },
      ],
      defaultTimeoutMs: 1000,
      reason: 'exercise serial control wrapper',
    },
    false
  )

  const results = await executor.collectAll()
  const chainResult = results[0]?.result as any

  assert.deepEqual(executed, ['chain_first', 'chain_second'])
  assert.equal(results[0]?.toolCallId, 'chain-1')
  assert.equal(results[0]?.toolName, 'call_tool_chain')
  assert.equal(results[0]?.error, undefined)
  assert.equal(chainResult.ok, true)
  assert.equal(chainResult.totalSteps, 2)
  assert.equal(chainResult.completedSteps, 2)
  assert.equal(chainResult.steps[0]?.toolName, 'chain_first')
  assert.equal(chainResult.steps[1]?.toolName, 'chain_second')
  assert.deepEqual(
    displayEvents.map((event) => ({
      type: event.type,
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      error: event.error,
    })),
    [
      {
        type: 'tool-start',
        toolCallId: 'chain-1:step-1',
        toolName: 'chain_first',
        error: undefined,
      },
      {
        type: 'tool-done',
        toolCallId: 'chain-1:step-1',
        toolName: undefined,
        error: undefined,
      },
      {
        type: 'tool-start',
        toolCallId: 'chain-1:step-2',
        toolName: 'chain_second',
        error: undefined,
      },
      {
        type: 'tool-done',
        toolCallId: 'chain-1:step-2',
        toolName: undefined,
        error: undefined,
      },
      {
        type: 'tool-done',
        toolCallId: 'chain-1',
        toolName: undefined,
        error: undefined,
      },
    ]
  )
})

test('ToolExecutor stops a serial tool chain on the first failed step by default', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const executed: string[] = []

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'call_tool_chain')
      return {
        schema: passthroughSchema,
        execute: async () => {
          throw new Error('chain wrapper should be handled by ToolExecutor')
        },
      } as any

    if (!['chain_ok', 'chain_fail', 'chain_after_fail'].includes(toolName)) return undefined

    return {
      schema: passthroughSchema,
      execute: async () => {
        executed.push(toolName)
        if (toolName === 'chain_fail') {
          throw new AppError('VALIDATION', 'chain step failed')
        }
        return { step: toolName }
      },
    } as any
  }
  toolRegistry.listAvailable = (_ctx: unknown, allowList?: string[]) =>
    (allowList ?? []).map((name) => ({ name })) as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      getCurrentVisibleToolNames: () => [
        'call_tool_chain',
        'chain_ok',
        'chain_fail',
        'chain_after_fail',
      ],
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue(
    'chain-fail',
    'call_tool_chain',
    {
      steps: [
        { toolName: 'chain_ok', args: {} },
        { toolName: 'chain_fail', args: {} },
        { toolName: 'chain_after_fail', args: {} },
      ],
      defaultTimeoutMs: 1000,
    },
    false
  )

  const results = await executor.collectAll()
  const chainResult = results[0]?.result as any

  assert.deepEqual(executed, ['chain_ok', 'chain_fail'])
  assert.equal(results[0]?.error, 'Tool chain stopped at step 2 (chain_fail): chain step failed')
  assert.equal(chainResult.ok, false)
  assert.equal(chainResult.error, 'tool_chain_failed')
  assert.equal(chainResult.completedSteps, 1)
  assert.equal(chainResult.failedSteps, 1)
  assert.equal(chainResult.failedStepIndex, 1)
  assert.equal(chainResult.steps.length, 2)
  assert.equal(chainResult.steps[1]?.toolName, 'chain_fail')
  assert.equal(chainResult.steps[1]?.error, 'chain step failed')
})

test('ToolExecutor extracts pinned evidence from workspace read results', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const events: Array<{ type: string; evidence?: unknown[] }> = []
  const runtimeEvidence: unknown[] = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async () => ({
        snapshot: {
          path: '/repo/src/app.ts',
          revision: 'rev-1',
        },
        content: 'export const answer = 42',
        totalChars: 24,
        returnedChars: 24,
        truncated: false,
      }),
    }) as any
  toolRegistry.listAvailable = () => [{ name: 'ws_read' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      runtimeEvidence: {
        record: (records: readonly unknown[]) => runtimeEvidence.push(...records),
        list: () => [...runtimeEvidence],
      },
    } as any,
    createEventsStub((event) => events.push(event)) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('read-1', 'ws_read', { path: '/repo/src/app.ts', maxChars: 2000 }, true)
  const results = await executor.collectAll()
  const evidence = results[0]?.evidence ?? []

  assert.equal(results[0]?.error, undefined)
  assert.equal(evidence.length, 1)
  assert.equal(evidence[0]?.kind, 'file-read')
  assert.equal(evidence[0]?.importance, 'pinned')
  assert.equal(evidence[0]?.path, '/repo/src/app.ts')
  assert.match(evidence[0]?.excerpt ?? '', /answer = 42/)
  assert.deepEqual(events[0]?.evidence, evidence)
  assert.deepEqual(runtimeEvidence, evidence)
})

test('ToolExecutor blocks workspace edits from pruned code handles until recall_context runs', async () => {
  const { ToolExecutor } = await import('@velaros/agent-runtime')
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      error: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    }),
  })
  const events: any[] = []
  const executed: string[] = []
  const toolRegistry = createToolRegistryStub()
  toolRegistry.get = (toolName: string) =>
    ({
      name: toolName,
      schema: passthroughSchema,
      isConcurrencySafe: () => true,
      execute: async (input: Record<string, unknown>) => {
        executed.push(toolName)
        return { ok: true, input }
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      permissions: toolName === 'ws_apply_edit' ? ['fs:write'] : [],
    }) as any
  toolRegistry.listAvailable = () => [{ name: 'recall_context' }, { name: 'ws_apply_edit' }] as any

  const executor = new ToolExecutor(
    createToolExecutorBaseContext() as any,
    createEventsStub((event) => events.push(event)) as any,
    await createToolExecutionPolicyStub(toolRegistry),
    {
      contextAttentionGuard: {
        providerMessages: [
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: 'call_read_config',
                toolName: 'read_file',
                output: {
                  type: 'text',
                  value: JSON.stringify({
                    __contextRef: 'attention-code-pruned-context-handle',
                    recall: {
                      tool: 'recall_context',
                      args: { ref: 'call_read_config', refKind: 'tool-payload' },
                    },
                  }),
                },
              },
            ],
          } as any,
        ],
      },
    }
  )

  executor.enqueue('edit-1', 'ws_apply_edit', { transactionId: 'tx-1' }, true)
  let results = await executor.collectAll()
  assert.equal(results[0]?.error?.includes('recall_context'), true)
  assert.deepEqual(executed, [])

  executor.enqueue(
    'recall-1',
    'recall_context',
    { ref: 'call_read_config', refKind: 'tool-payload', reason: 'need full code' },
    true
  )
  results = await executor.collectAll()
  assert.equal(results.at(-1)?.error, undefined)

  executor.enqueue('edit-2', 'ws_apply_edit', { transactionId: 'tx-2' }, true)
  results = await executor.collectAll()
  assert.equal(results.at(-1)?.error, undefined)
  assert.deepEqual(executed, ['recall_context', 'ws_apply_edit'])
})

test('ToolExecutor re-checks restricted role tool visibility after browser mode changes', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let browserModeActive = false
  let writeToolExecuted = false

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'enter_browser_site')
      return {
        schema: passthroughSchema,
        execute: async () => {
          browserModeActive = true
          return { active: true }
        },
      } as any

    if (toolName === 'write_file')
      return {
        schema: passthroughSchema,
        execute: async () => {
          writeToolExecuted = true
          return { ok: true }
        },
      } as any

    return undefined
  }

  toolRegistry.listAvailable = (_ctx, allowList) => {
    const toolName = allowList?.[0]
    if (toolName === 'write_file' && browserModeActive) return []

    return [{ name: toolName ?? 'unknown' }] as any
  }
  toolRegistry.getDescriptor = (toolName: string) =>
    toolName === 'write_file'
      ? ({
          categoryId: 'workspace-edit',
        } as any)
      : null

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => browserModeActive,
      role: {
        id: 'coder',
      },
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'enter_browser_site', { url: 'https://docs.openai.com' }, false)
  executor.enqueue('tool-2', 'write_file', { path: 'demo.txt', content: 'x' }, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 2)
  assert.equal(results[0]?.toolName, 'enter_browser_site')
  assert.match(results[1]?.error ?? '', /not available/i)
  assert.equal((results[1]?.result as any)?.error, 'tool_unavailable')
  assert.equal((results[1]?.result as any)?.runtimeToolIssue?.severity, 'requires_diagnosis')
  assert.equal(
    (results[1]?.result as any)?.reason,
    '当前处于 browser mode，工作区修改未激活；请先退出浏览器会话或切换到项目工作区。'
  )
  assert.equal((results[1]?.result as any)?.toolName, 'write_file')
  assert.deepEqual((results[1]?.result as any)?.details, {
    categoryId: 'workspace-edit',
    unavailableReason: 'browser-mode-isolation',
  })
  assert.match(((results[1]?.result as any)?.nextActions ?? []).join('\n'), /tool_map/)
  assert.match(((results[1]?.result as any)?.nextActions ?? []).join('\n'), /激活|启用|进入/)
  assert.equal((results[1]?.result as any)?.toolSpaceRecovery?.query, 'write_file')
  assert.equal((results[1]?.result as any)?.toolSpaceRecovery?.pageId, 'tool:write_file')
  assert.equal(
    (results[1]?.result as any)?.toolSpaceRecovery?.capabilityId,
    'capability:workspace-edit'
  )
  assert.equal(writeToolExecuted, false)
})

test('ToolExecutor marks unavailable tools for diagnosis consistently', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let writeToolExecuted = false

  toolRegistry.get = (toolName: string) =>
    toolName === 'write_file'
      ? ({
          schema: passthroughSchema,
          execute: async () => {
            writeToolExecuted = true
            return { ok: true }
          },
        } as any)
      : undefined
  toolRegistry.listAvailable = () => []
  toolRegistry.getDescriptor = (toolName: string) =>
    toolName === 'write_file'
      ? ({
          categoryId: 'workspace-edit',
        } as any)
      : null

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      agentSurfaceId: 'dev-workbench',
      developerContext: 'dev-workbench',
      abortSignal: new AbortController().signal,
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => true,
      role: {
        id: 'coder',
      },
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'write_file', { path: 'demo.txt', content: 'x' }, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 1)
  const failure = results[0]?.result as any
  assert.equal(failure.error, 'tool_unavailable')
  assert.equal(failure.runtimeToolIssue?.severity, 'requires_diagnosis')
  assert.equal(executor.getTerminalError(), null)
  assert.equal(writeToolExecuted, false)

  const nextActions = (failure.nextActions ?? []).join('\n')
  assert.match(nextActions, /先归因/)
  assert.match(nextActions, /system_or_runtime_bug/)
  assert.match(nextActions, /model_decision_issue/)
  assert.match(nextActions, /tool_map/)
})

test('ToolExecutor returns structured output for schema validation failures', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()

  toolRegistry.get = () =>
    ({
      schema: {
        safeParse: () => ({
          success: false,
          error: {
            issues: [{ path: ['operations'], message: 'Expected array, received string' }],
          },
        }),
      },
      execute: async () => ({ ok: true }),
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'ws_prepare_edit', { operations: '[]' }, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 1)
  assert.match(results[0]?.error ?? '', /Tool arguments validation failed/)
  const failure = results[0]?.result as {
    nextActions?: string[]
    [key: string]: unknown
  }
  assert.deepEqual(
    {
      ...failure,
      nextActions: undefined,
      runtimeToolIssue: undefined,
    },
    {
      error: 'schema_validation_failed',
      reason:
        '参数结构不符合 ws_prepare_edit 的 schema：operations: Expected array, received string',
      toolName: 'ws_prepare_edit',
      code: 'VALIDATION',
      details: {
        schemaIssues: [{ path: 'operations', message: 'Expected array, received string' }],
      },
      nextActions: undefined,
      runtimeToolIssue: undefined,
    }
  )
  assert.equal((failure.runtimeToolIssue as any)?.severity, 'requires_diagnosis')
  assert.match(failure.nextActions?.join('\n') ?? '', /真实 schema/)
  assert.match(failure.nextActions?.join('\n') ?? '', /tool_replace/)
  assert.match(failure.nextActions?.join('\n') ?? '', /不要根据工具名/)
})

test('ToolExecutor rejects non-object provider tool args before execution', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executed = false

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async () => {
        executed = true
        return { ok: true }
      },
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'write_file', 'not-an-object' as any, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 1)
  assert.equal(executed, false)
  assert.match(results[0]?.error ?? '', /must be a JSON object/)
  const failure = results[0]?.result as any
  assert.equal(failure.error, 'schema_validation_failed')
  assert.equal(failure.code, 'VALIDATION')
  assert.equal(failure.toolName, 'write_file')
  assert.equal(failure.runtimeToolIssue?.severity, 'requires_diagnosis')
  assert.match(failure.details?.schemaIssues?.[0]?.message ?? '', /must be a JSON object/)
  assert.match((failure.nextActions ?? []).join('\n'), /重建 args/)
})

test('ToolExecutor gives schema recovery instructions for reflected validation failures', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'tool_reflect')
      return {
        schema: passthroughSchema,
        execute: async () => ({ ok: true }),
      } as any
    if (toolName === 'ws_read')
      return {
        schema: {
          safeParse: () => ({
            success: false,
            error: {
              issues: [{ path: [], message: 'Unrecognized key: "maxDepth"' }],
            },
          }),
        },
        execute: async () => ({ ok: true }),
      } as any
    return undefined
  }
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue(
    'reflect-1',
    'tool_reflect',
    {
      toolName: 'ws_read',
      args: { paths: ['.'], maxDepth: 2, maxChars: 8000 },
      timeoutMs: 15000,
      reason: '读取目录结构',
    },
    true
  )
  const results = await executor.collectAll()

  assert.equal(results.length, 1)
  assert.equal((results[0]?.result as any)?.error, 'schema_validation_failed')
  assert.equal((results[0]?.result as any)?.toolName, 'ws_read')
  assert.equal((results[0]?.result as any)?.runtimeToolIssue?.severity, 'requires_diagnosis')
  const nextActions = ((results[0]?.result as any)?.nextActions ?? []).join('\n')
  assert.match(nextActions, /ws_read 不支持 maxDepth/)
  assert.match(nextActions, /ws_list_files/)
  assert.match(nextActions, /tool_replace\(pageIn:\["tool:ws_read"\]\)/)
})

test('ToolExecutor marks reflected schema failures for model diagnosis without terminating', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'tool_reflect')
      return {
        schema: passthroughSchema,
        execute: async () => ({ ok: true }),
      } as any
    if (toolName === 'ws_read')
      return {
        schema: {
          safeParse: () => ({
            success: false,
            error: {
              issues: [{ path: [], message: 'Unrecognized key: "maxDepth"' }],
            },
          }),
        },
        execute: async () => ({ ok: true }),
      } as any
    return undefined
  }
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      agentSurfaceId: 'dev-workbench',
      developerContext: 'dev-workbench',
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue(
    'reflect-1',
    'tool_reflect',
    {
      toolName: 'ws_read',
      args: { paths: ['.'], maxDepth: 2, maxChars: 8000 },
      timeoutMs: 15000,
      reason: '读取目录结构',
    },
    true
  )
  const results = await executor.collectAll()

  assert.equal(results.length, 1)
  const failure = results[0]?.result as any
  assert.equal(failure.error, 'schema_validation_failed')
  assert.equal(failure.toolName, 'ws_read')
  assert.equal(failure.runtimeToolIssue?.severity, 'requires_diagnosis')
  assert.equal(failure.runtimeToolIssue?.action, 'model_report_diagnosis_then_continue_or_stop')
  assert.equal(executor.getTerminalError(), null)

  const nextActions = (failure.nextActions ?? []).join('\n')
  assert.match(nextActions, /先归因/)
  assert.match(nextActions, /system_or_runtime_bug/)
  assert.match(nextActions, /model_decision_issue/)
  assert.match(nextActions, /说明自己为什么/)
  assert.match(nextActions, /继续执行/)
  assert.match(nextActions, /tool_replace\(pageIn:\["tool:ws_read"\]\)/)
})

test('ToolExecutor gives workspace field-specific schema recovery instructions', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'ws_list_files')
      return {
        schema: {
          safeParse: () => ({
            success: false,
            error: {
              issues: [{ path: ['limit'], message: 'Invalid input: expected number' }],
            },
          }),
        },
        execute: async () => ({ ok: true }),
      } as any
    if (toolName === 'ws_read')
      return {
        schema: {
          safeParse: () => ({
            success: false,
            error: {
              issues: [{ path: [], message: 'Unrecognized key: "ranges"' }],
            },
          }),
        },
        execute: async () => ({ ok: true }),
      } as any
    return undefined
  }
  toolRegistry.listAvailable = () => [{ name: 'ws_list_files' }, { name: 'ws_read' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('list-1', 'ws_list_files', { path: '.', depth: 2 }, false)
  executor.enqueue(
    'read-1',
    'ws_read',
    {
      paths: ['docs/a.md'],
      ranges: [{ path: 'docs/a.md', startLine: 1, endLine: 20 }],
      maxChars: 4000,
    },
    false
  )
  const results = await executor.collectAll()

  assert.equal(results.length, 2)
  const listActions = ((results[0]?.result as any)?.nextActions ?? []).join('\n')
  assert.match(listActions, /limit/)
  assert.match(listActions, /必传|必填/)
  assert.match(listActions, /maxDepth[\s\S]*不是 depth/)

  const readActions = ((results[1]?.result as any)?.nextActions ?? []).join('\n')
  assert.match(readActions, /range:\{startLine,endLine\}/)
  assert.match(readActions, /不支持 ranges/)
  assert.doesNotMatch(readActions, /不支持 maxDepth/)
})

test('ToolExecutor aborts pending sibling tools when a terminal error occurs', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let siblingObservedAbort = false

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'failing_terminal')
      return {
        schema: passthroughSchema,
        execute: async () => {
          throw new AppError('EXECUTION_DENIED', '用户拒绝了本次确认请求。')
        },
      } as any
    if (toolName === 'long_running_sibling')
      return {
        schema: passthroughSchema,
        execute: async (_input: unknown, ctx: { abortSignal: AbortSignal }) =>
          new Promise((resolve) => {
            const onAbort = (): void => {
              siblingObservedAbort = true
              ctx.abortSignal.removeEventListener('abort', onAbort)
              resolve({ aborted: true })
            }
            ctx.abortSignal.addEventListener('abort', onAbort, { once: true })
          }),
      } as any
    return undefined
  }
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  // 两个 concurrency-safe 工具先并行执行；其中一个抛出终止类错误后，
  // 第二个必须收到 siblingAbort 信号并尽快收敛。
  executor.enqueue('tool-1', 'long_running_sibling', {}, true)
  executor.enqueue('tool-2', 'failing_terminal', {}, true)
  const results = await executor.collectAll()

  assert.equal(results.length, 2)
  assert.equal(executor.getTerminalError()?.code, 'EXECUTION_DENIED')
  assert.equal(siblingObservedAbort, true, '兄弟工具必须观察到 sibling abort')
})

test('ToolExecutor settles an executing tool that ignores parent abort', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const abortController = new AbortController()
  let toolStarted = false
  const events: Array<{ type: string; toolCallId?: string; error?: string }> = []

  toolRegistry.get = (toolName: string) => {
    if (toolName !== 'abort_ignoring_tool') return undefined

    return {
      schema: passthroughSchema,
      execute: async () => {
        toolStarted = true
        return new Promise(() => undefined)
      },
    } as any
  }
  toolRegistry.listAvailable = () => [{ name: 'abort_ignoring_tool' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: abortController.signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub((event) => events.push(event)) as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'abort_ignoring_tool', {}, false)
  await waitEventLoopTurn()
  assert.equal(toolStarted, true)

  const collected = executor.collectAll()
  abortController.abort('stop')

  const outcome = await Promise.race([
    collected.then((results) => ({ type: 'results' as const, results })),
    new Promise<{ type: 'timeout' }>((resolve) =>
      setTimeout(() => resolve({ type: 'timeout' }), 800)
    ),
  ])

  assert.equal(outcome.type, 'results')
  if (outcome.type !== 'results') return

  assert.equal(outcome.results.length, 1)
  assert.equal(outcome.results[0]?.toolCallId, 'tool-1')
  assert.equal(outcome.results[0]?.toolName, 'abort_ignoring_tool')
  assert.match(outcome.results[0]?.error ?? '', /cancelled by user/i)
  assert.deepEqual(
    events.map((event) => ({
      type: event.type,
      toolCallId: event.toolCallId,
      error: event.error,
    })),
    [
      {
        type: 'tool-done',
        toolCallId: 'tool-1',
        error: 'Cancelled by user',
      },
    ]
  )
})

test('ToolExecutor keeps solo workspace tools available after entering browser mode', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let browserModeActive = false
  let writeToolExecuted = false

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'enter_browser_site')
      return {
        schema: passthroughSchema,
        execute: async () => {
          browserModeActive = true
          return { active: true }
        },
      } as any

    if (toolName === 'write_file')
      return {
        schema: passthroughSchema,
        execute: async () => {
          writeToolExecuted = true
          return { ok: true }
        },
      } as any

    return undefined
  }

  toolRegistry.listAvailable = (ctx: { role: { id: string } }, allowList?: string[]) => {
    const toolName = allowList?.[0]
    if (toolName === 'write_file' && browserModeActive && ctx.role.id !== 'solo-agent') return []

    return [{ name: toolName ?? 'unknown' }] as any
  }

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => browserModeActive,
      role: {
        id: 'solo-agent',
      },
      codingSession: createToolExecutorCodingSession(),
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'enter_browser_site', { url: 'https://docs.openai.com' }, false)
  executor.enqueue('tool-2', 'write_file', { path: 'demo.txt', content: 'x' }, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 2)
  assert.equal(results[0]?.toolName, 'enter_browser_site')
  assert.equal(results[1]?.toolName, 'write_file')
  assert.equal(results[1]?.error, undefined)
  assert.equal(writeToolExecuted, true)
})

test('ToolExecutor does not apply orchestrator phase gates when mode is off', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executed = false

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read'],
      execute: async () => {
        executed = true
        return { ok: true }
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read'],
      categoryId: 'workspace-inspect',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'off',
    phase: 'Mutate',
    phaseRunId: 'phase-off',
  })
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'ws_search', { query: 'needle' }, true)
  const results = await executor.collectAll()

  assert.equal(results[0]?.error, undefined)
  assert.equal(executed, true)
  assert.equal(orchestrator.listToolTraces().length, 0)
})

test('ToolExecutor blocks arbitrary workspace reads during orchestrator mutate phase', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executed = false

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read'],
      execute: async () => {
        executed = true
        return { ok: true }
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read'],
      categoryId: 'workspace-inspect',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-mutate',
  })
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'ws_search', { query: 'needle' }, true)
  const results = await executor.collectAll()

  assert.match(results[0]?.error ?? '', /Orchestrator policy denied/)
  assert.equal(executed, false)
  const traces = orchestrator.listToolTraces()
  assert.equal(traces.length, 1)
  assert.equal(traces[0]?.allowed, false)
  assert.equal(traces[0]?.phase, 'Mutate')
})

test('ToolExecutor tracks orchestrator workspace transaction lifecycle', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const recorded: Array<{ toolName: string; output: unknown }> = []

  toolRegistry.get = (toolName: string) =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read', 'fs:write'],
      execute: async () => ({ transactionId: 'tx-1', toolName }),
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read', 'fs:write'],
      categoryId: 'workspace-edit',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-mutate',
  })
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession({
        recordToolResult: (toolName: string, output: unknown) =>
          recorded.push({ toolName, output }),
      }),
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'ws_prepare_edit', { operations: [] }, false)
  executor.enqueue('tool-2', 'ws_apply_edit', { transactionId: 'tx-1' }, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 2)
  assert.equal(
    results.every((result) => !result.error),
    true
  )
  assert.deepEqual(
    recorded.map((entry) => entry.toolName),
    ['ws_prepare_edit', 'ws_apply_edit']
  )
  assert.equal(orchestrator.getSnapshot().activeTransactionId, null)
  assert.deepEqual(orchestrator.getSnapshot().sessionTransactionIds, ['tx-1'])
})

test('ToolExecutor allows only scoped workspace diff during orchestrator mutate phase', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const executedArgs: Array<Record<string, unknown>> = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read'],
      execute: async (args: Record<string, unknown>) => {
        executedArgs.push(args)
        return { diff: '', changedFiles: [], changedLines: 0 }
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read'],
      categoryId: 'workspace-inspect',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-mutate',
  })
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'ws_diff', {}, true)
  executor.enqueue('tool-2', 'ws_diff', { transactionId: 'tx-1' }, true)
  const results = await executor.collectAll()

  assert.match(results[0]?.error ?? '', /unscoped workspace diff/i)
  assert.equal(results[1]?.error, undefined)
  assert.deepEqual(executedArgs, [{ transactionId: 'tx-1' }])
})

test('ToolExecutor freezes orchestrator phase snapshot when enqueueing tools', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let releasePlan!: () => void
  const executed: string[] = []

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'update_plan')
      return {
        schema: passthroughSchema,
        permissions: [],
        execute: async () => {
          executed.push(toolName)
          await new Promise<void>((resolve) => {
            releasePlan = resolve
          })
          return { ok: true }
        },
      } as any
    return {
      schema: passthroughSchema,
      permissions: ['fs:read'],
      execute: async () => {
        executed.push(toolName)
        return { hits: [] }
      },
    } as any
  }
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: toolName === 'update_plan' ? [] : ['fs:read'],
      categoryId: toolName === 'update_plan' ? 'general' : 'workspace-inspect',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Discovery',
    phaseRunId: 'phase-discovery',
  })
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'update_plan', {}, false)
  await waitEventLoopTurn()
  executor.enqueue('tool-2', 'ws_search', { query: 'needle' }, true)
  orchestrator.setPhase('Mutate', 'phase-mutate')
  releasePlan()
  const results = await executor.collectAll()

  assert.deepEqual(
    results.map((result) => result.error),
    [undefined, undefined]
  )
  assert.deepEqual(executed, ['update_plan', 'ws_search'])
  const traces = orchestrator.listToolTraces()
  assert.equal(traces[1]?.phase, 'Discovery')
  assert.equal(traces[1]?.phaseRunId, 'phase-discovery')
})

test('ToolExecutor restricts memory writes to orchestrator synthesis phase', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const approvalOptions: unknown[] = []
  let writes = 0

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['memory:write'],
      execute: async () => {
        writes += 1
        return { saved: true }
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['memory:write'],
      categoryId: 'memory',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Discovery',
    phaseRunId: 'phase-discovery',
  })
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      execution: {
        awaitConfirmationDecision: async (_message: string, _signal: AbortSignal, options: any) => {
          approvalOptions.push(options)
          return { approved: true, message: null }
        },
      },
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'save_memory', { content: 'early' }, false)
  orchestrator.setPhase('Synthesis', 'phase-synthesis')
  executor.enqueue('tool-2', 'save_memory', { content: 'done' }, false)
  const results = await executor.collectAll()

  assert.match(results[0]?.error ?? '', /Discovery/)
  assert.equal(results[1]?.error, undefined)
  assert.equal(writes, 1)
  assert.deepEqual(approvalOptions, [
    {
      approvalRisk: 'high',
      rememberRiskScope: false,
      requireManualApproval: true,
      riskScope: 'memory-write:save_memory',
    },
  ])
})

test('ToolExecutor rejects batch and non-transactional workspace writes in orchestrator mode', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executions = 0

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read', 'fs:write'],
      execute: async () => {
        executions += 1
        return { ok: true }
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read', 'fs:write'],
      categoryId: 'workspace-edit',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-mutate',
  })
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'ws_run_batch', { tasks: [] }, false)
  executor.enqueue('tool-2', 'search_replace_in_files', { query: 'a', replace: 'b' }, false)
  const results = await executor.collectAll()

  assert.match(results[0]?.error ?? '', /batch/i)
  assert.match(results[1]?.error ?? '', /workspace writes must go through workspace transactions/i)
  assert.equal(executions, 0)
})

test('ToolExecutor classifies validate args for mutate phase', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const executedArgs: Array<Record<string, unknown>> = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read'],
      execute: async (args: Record<string, unknown>) => {
        executedArgs.push(args)
        return { ok: true }
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read'],
      categoryId: 'workspace-edit',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-mutate',
  })
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'ws_validate', { paths: ['src/a.ts'] }, true)
  executor.enqueue('tool-2', 'ws_validate', { transactionId: 'tx-1' }, true)
  const results = await executor.collectAll()

  assert.match(results[0]?.error ?? '', /not allowed during Mutate/i)
  assert.equal(results[1]?.error, undefined)
  assert.deepEqual(executedArgs, [{ transactionId: 'tx-1' }])
})

test('ToolExecutor records rollback lifecycle in orchestrator runtime state', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read', 'fs:write'],
      execute: async (args: Record<string, unknown>) => ({
        status: 'rolled_back',
        transactionId: args.transactionId,
      }),
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read', 'fs:write'],
      categoryId: 'workspace-edit',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-mutate',
    activeTransactionId: 'tx-1',
    sessionTransactionIds: ['tx-1'],
  })
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'ws_rollback', { transactionId: 'tx-1' }, false)
  const results = await executor.collectAll()

  assert.equal(results[0]?.error, undefined)
  assert.equal(orchestrator.getSnapshot().activeTransactionId, null)
  assert.deepEqual(orchestrator.getSnapshot().sessionTransactionIds, ['tx-1'])
  assert.deepEqual(orchestrator.getSnapshot().rolledBackTransactionIds, ['tx-1'])
})

test('ToolExecutor appends orchestrator stable error mapping for revision mismatch', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read', 'fs:write'],
      execute: async () => {
        throw Object.assign(new Error('Base revision mismatch'), {
          reason: 'BASE_REVISION_MISMATCH',
        })
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read', 'fs:write'],
      categoryId: 'workspace-edit',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Mutate',
    phaseRunId: 'phase-mutate',
  })
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'ws_prepare_edit', { operations: [] }, false)
  const results = await executor.collectAll()

  assert.match(results[0]?.error ?? '', /stale-evidence:need-replay/)
  assert.match(results[0]?.error ?? '', /BASE_REVISION_MISMATCH/)
})

test('OrchestratorRuntimeState lifecycle status gates tool execution', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let executed = false

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: ['fs:read'],
      execute: async () => {
        executed = true
        return { ok: true }
      },
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: ['fs:read'],
      categoryId: 'workspace-inspect',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const orchestrator = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Discovery',
    phaseRunId: 'phase-discovery',
  })
  orchestrator.pause('awaiting user resume')
  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: createToolExecutorCodingSession(),
      orchestrator,
    } as any,
    createEventsStub() as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'ws_read', { paths: ['a.ts'], maxChars: 1000 }, true)
  const results = await executor.collectAll()

  assert.match(results[0]?.error ?? '', /orchestrator status is paused/)
  assert.equal(executed, false)
  assert.equal(orchestrator.getSnapshot().lastStablePhase, 'Discovery')
  assert.equal(orchestrator.getSnapshot().pendingUserAction, 'awaiting user resume')
})

test('ToolExecutor only emits non-blocking user action card notices', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')

  const runSuggestion = async (
    blocking: boolean
  ): Promise<{
    notices: Array<{ kind: string; payload: unknown }>
  }> => {
    const toolRegistry = createToolRegistryStub()
    const notices: Array<{ kind: string; payload: unknown }> = []

    toolRegistry.get = () =>
      ({
        schema: passthroughSchema,
        permissions: [],
        execute: async () => ({
          message: 'user action card created',
          userActionCards: [
            {
              id: `user-action-card:browser:${blocking ? 'wait' : 'continue'}`,
              title: 'Enable Browser Use',
              description: 'Need browser',
              tone: 'warning',
              icon: 'plugin',
              blocking,
              actions: [
                {
                  kind: 'enable_prompt_features',
                  label: 'Enable plugin',
                  icon: 'plugin',
                  promptFeatures: ['browser'],
                  disableAfterClick: false,
                },
              ],
              createdAt: 1,
            },
          ],
        }),
      }) as any
    toolRegistry.getDescriptor = (toolName: string) =>
      ({
        name: toolName,
        description: '',
        permissions: [],
        categoryId: 'general',
        systemEnabled: true,
      }) as any
    toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

    const executor = new ToolExecutor(
      {
        ...createToolExecutorBaseContext(),
        abortSignal: new AbortController().signal,
        isBrowserModeActive: () => false,
        codingSession: createToolExecutorCodingSession({
          consumePendingAutoApprovalNotice: () => null,
        }),
      } as any,
      {
        emitNotice: (event: { kind: string; payload: unknown }) => notices.push(event),
        emitToolDone: () => undefined,
      } as any,
      await createToolExecutionPolicyStub(toolRegistry)
    )

    executor.enqueue('tool-1', 'show_user_action_cards', {}, false)
    await executor.collectAll()

    return { notices }
  }

  const nonBlocking = await runSuggestion(false)
  const blocking = await runSuggestion(true)

  assert.equal(nonBlocking.notices[0]?.kind, 'user-action-card')
  assert.equal(blocking.notices.length, 0)
})

test('ToolExecutor attaches a stable browser screenshot for screen-first browser tools', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
      info: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const screenshotDir = await mkdtemp(join(tmpdir(), 'velaros-browser-shot-'))

  try {
    const screenshotPath = join(screenshotDir, 'screen.png')
    let capturedOptions: Nullable<Record<string, unknown>> = null
    const phases: string[] = []
    const toolDoneResults: unknown[] = []

    toolRegistry.get = () =>
      ({
        schema: passthroughSchema,
        permissions: [],
        execute: async () => ({ ok: true }),
      }) as any
    toolRegistry.getDescriptor = (toolName: string) =>
      ({
        name: toolName,
        description: '',
        permissions: [],
        categoryId: 'browser',
        systemEnabled: true,
      }) as any
    toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

    const executor = new ToolExecutor(
      {
        ...createToolExecutorBaseContext(),
        abortSignal: new AbortController().signal,
        browserControlMode: 'screen-first',
        browser: {
          isActive: () => true,
          captureScreenshot: async (options: Record<string, unknown>) => {
            capturedOptions = options
            return {
              url: 'https://example.com/',
              path: screenshotPath,
              relativePath: 'artifacts/screenshots/auto/screen.png',
              width: 1200,
              height: 800,
              bytes: 4,
              capturedAt: 123,
              metadata: {
                viewportWidth: 1200,
                viewportHeight: 800,
                scrollX: 0,
                scrollY: 20,
                documentWidth: 1200,
                documentHeight: 1600,
                deviceScaleFactor: 2,
                zoomFactor: 1,
                cursor: { x: 40, y: 60, pressed: false },
                elementLabels: [],
                stability: {
                  stable: true,
                  reason: 'stable',
                  durationMs: 160,
                  frames: 5,
                },
                recentEvents: [],
                login: {
                  requiresLogin: false,
                  confidence: 0,
                  reason: '未检测到明确登录墙。',
                  signals: [],
                  passwordInputs: 0,
                  usernameInputs: 0,
                  loginButtons: 0,
                  loginLinks: 0,
                  forms: 0,
                },
              },
              diff: {
                changed: true,
                reason: 'first-capture',
                fingerprint: 'abc123',
                previousFingerprint: null,
              },
              modelImage: {
                data: Buffer.from([0xff, 0xd8, 0xff]).toString('base64'),
                mediaType: 'image/jpeg',
                width: 900,
                height: 600,
                bytes: 3,
                sourceWidth: 1200,
                sourceHeight: 800,
                scale: 0.75,
                quality: 72,
              },
            }
          },
        },
        isBrowserModeActive: () => true,
        codingSession: createToolExecutorCodingSession(),
      } as any,
      {
        emitRuntime: (event: { kind: string; teamPhase?: string }) => {
          if (event.kind === 'phase' && event.teamPhase) {
            phases.push(event.teamPhase)
          }
        },
        emitNotice: () => undefined,
        emitToolDone: (event: { result: unknown }) => {
          toolDoneResults.push(event.result)
        },
      } as any,
      await createToolExecutionPolicyStub(toolRegistry)
    )

    executor.enqueue('tool-1', 'browser_scroll_page', { direction: 'down' }, false)
    const results = await executor.collectAll()

    const options = capturedOptions as any
    assert.equal(options?.waitForNetworkIdle, 700)
    assert.deepEqual(options?.includeModelImage, {
      maxWidth: 1280,
      maxHeight: 900,
      quality: 72,
      highlightViewport: true,
    })
    assert.equal(options?.fullPage, true)
    assert.deepEqual(options?.waitForDomStable, {
      stableFrames: 5,
      sampleIntervalMs: 80,
      maxWaitMs: 2500,
    })
    assert.equal(options?.annotateElements, undefined)
    assert.equal(options?.compareWithPrevious, true)
    assert.equal(phases[0], 'capturing-browser-screenshot')
    assert.equal(results[0]?.modelImage?.mediaType, 'image/jpeg')
    assert.equal(results[0]?.modelImage?.data, Buffer.from([0xff, 0xd8, 0xff]).toString('base64'))
    assert.deepEqual((results[0]?.result as { automaticScreenshot?: any }).automaticScreenshot, {
      ok: true,
      source: 'screen-first-browser-control',
      url: 'https://example.com/',
      path: screenshotPath,
      relativePath: 'artifacts/screenshots/auto/screen.png',
      width: 1200,
      height: 800,
      bytes: 4,
      capture: undefined,
      capturedAt: 123,
      metadata: {
        viewportWidth: 1200,
        viewportHeight: 800,
        scrollX: 0,
        scrollY: 20,
        documentWidth: 1200,
        documentHeight: 1600,
        deviceScaleFactor: 2,
        zoomFactor: 1,
        cursor: { x: 40, y: 60, pressed: false },
        elementLabels: [],
        stability: {
          stable: true,
          reason: 'stable',
          durationMs: 160,
          frames: 5,
        },
        recentEvents: [],
        login: {
          requiresLogin: false,
          confidence: 0,
          reason: '未检测到明确登录墙。',
          signals: [],
          passwordInputs: 0,
          usernameInputs: 0,
          loginButtons: 0,
          loginLinks: 0,
          forms: 0,
        },
      },
      diff: {
        changed: true,
        reason: 'first-capture',
        fingerprint: 'abc123',
        previousFingerprint: null,
      },
      loginGate: null,
      modelImage: {
        mediaType: 'image/jpeg',
        path: undefined,
        relativePath: undefined,
        width: 900,
        height: 600,
        bytes: 3,
        sourceWidth: 1200,
        sourceHeight: 800,
        scale: 0.75,
        quality: 72,
        coordinateMap: undefined,
      },
    })
    assert.deepEqual(toolDoneResults[0], results[0]?.result)
  } finally {
    await rm(screenshotDir, { recursive: true, force: true })
  }
})

test('ToolExecutor does not auto screenshot browser tools in code-first mode', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
      info: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let captureCount = 0
  const phases: string[] = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: [],
      execute: async () => ({ ok: true }),
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: [],
      categoryId: 'browser',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      browserControlMode: 'code-first',
      browser: {
        isActive: () => true,
        captureScreenshot: async () => {
          captureCount += 1
          throw new Error('code-first should not capture screenshots automatically')
        },
      },
      isBrowserModeActive: () => true,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    {
      emitRuntime: (event: { kind: string; teamPhase?: string }) => {
        if (event.kind === 'phase' && event.teamPhase) {
          phases.push(event.teamPhase)
        }
      },
      emitNotice: () => undefined,
      emitToolDone: () => undefined,
    } as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'browser_scroll_page', { direction: 'down' }, false)
  const results = await executor.collectAll()

  assert.equal(captureCount, 0)
  assert.deepEqual(phases, [])
  assert.equal(results[0]?.modelImage, undefined)
  assert.equal((results[0]?.result as { automaticScreenshot?: any }).automaticScreenshot, undefined)
})

test('ToolExecutor probes read-only browser tools in screen-first mode but skips unchanged screenshots', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
      info: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let captureCount = 0
  const phases: string[] = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: [],
      execute: async () => ({ ok: true }),
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: [],
      categoryId: 'browser',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      browserControlMode: 'screen-first',
      browser: {
        isActive: () => true,
        captureScreenshot: async () => {
          captureCount += 1
          return {
            url: 'https://example.com/',
            path: '/tmp/unchanged-inspect.png',
            relativePath: 'artifacts/screenshots/auto/unchanged-inspect.png',
            width: 1200,
            height: 800,
            bytes: 4,
            capturedAt: 123,
            metadata: {
              viewportWidth: 1200,
              viewportHeight: 800,
              scrollX: 0,
              scrollY: 0,
              documentWidth: 1200,
              documentHeight: 800,
              deviceScaleFactor: 2,
              zoomFactor: 1,
              cursor: null,
              elementLabels: [],
              stability: null,
              recentEvents: [],
              login: {
                requiresLogin: false,
                confidence: 0,
                reason: '未检测到明确登录墙。',
                signals: [],
                passwordInputs: 0,
                usernameInputs: 0,
                loginButtons: 0,
                loginLinks: 0,
                forms: 0,
              },
            },
            diff: {
              changed: false,
              reason: 'unchanged',
              fingerprint: 'same',
              previousFingerprint: 'same',
              changedRatio: 0,
            },
            modelImage: {
              data: 'unchanged-inspect-image',
              mediaType: 'image/jpeg',
              width: 900,
              height: 600,
              bytes: 3,
              sourceWidth: 1200,
              sourceHeight: 800,
              scale: 0.75,
              quality: 72,
            },
          }
        },
      },
      isBrowserModeActive: () => true,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    {
      emitRuntime: (event: { kind: string; teamPhase?: string }) => {
        if (event.kind === 'phase' && event.teamPhase) {
          phases.push(event.teamPhase)
        }
      },
      emitNotice: () => undefined,
      emitToolDone: () => undefined,
    } as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'browser_inspect_page', {}, false)
  const results = await executor.collectAll()

  assert.equal(captureCount, 1)
  assert.equal(phases[0], 'capturing-browser-screenshot')
  assert.equal(results[0]?.modelImage, undefined)
  assert.equal((results[0]?.result as { automaticScreenshot?: any }).automaticScreenshot, undefined)
})

test('ToolExecutor sends a read-only screen-first screenshot when the browser page changed', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
      info: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let captureCount = 0

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: [],
      execute: async () => ({ ok: true }),
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: [],
      categoryId: 'browser',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      browserControlMode: 'screen-first',
      browser: {
        isActive: () => true,
        captureScreenshot: async () => {
          captureCount += 1
          return {
            url: 'https://example.com/',
            path: '/tmp/changed-inspect.png',
            relativePath: 'artifacts/screenshots/auto/changed-inspect.png',
            width: 1200,
            height: 800,
            bytes: 4,
            capturedAt: 123,
            metadata: {
              viewportWidth: 1200,
              viewportHeight: 800,
              scrollX: 0,
              scrollY: 0,
              documentWidth: 1200,
              documentHeight: 800,
              deviceScaleFactor: 2,
              zoomFactor: 1,
              cursor: null,
              elementLabels: [],
              stability: null,
              recentEvents: [],
              login: {
                requiresLogin: false,
                confidence: 0,
                reason: '未检测到明确登录墙。',
                signals: [],
                passwordInputs: 0,
                usernameInputs: 0,
                loginButtons: 0,
                loginLinks: 0,
                forms: 0,
              },
            },
            diff: {
              changed: true,
              reason: 'changed',
              fingerprint: 'new',
              previousFingerprint: 'old',
              changedRatio: 0.12,
            },
            modelImage: {
              data: 'changed-inspect-image',
              mediaType: 'image/jpeg',
              width: 900,
              height: 600,
              bytes: 3,
              sourceWidth: 1200,
              sourceHeight: 800,
              scale: 0.75,
              quality: 72,
            },
          }
        },
      },
      isBrowserModeActive: () => true,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    {
      emitRuntime: () => undefined,
      emitNotice: () => undefined,
      emitToolDone: () => undefined,
    } as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'browser_inspect_page', {}, false)
  const results = await executor.collectAll()
  const automaticScreenshot = (results[0]?.result as { automaticScreenshot?: any })
    .automaticScreenshot

  assert.equal(captureCount, 1)
  assert.equal(results[0]?.modelImage?.data, 'changed-inspect-image')
  assert.equal(automaticScreenshot?.source, 'screen-first-browser-control')
  assert.equal(automaticScreenshot?.diff?.changed, true)
})

test('ToolExecutor skips unchanged automatic browser screenshots', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
      info: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  let captureCount = 0
  const toolDoneResults: unknown[] = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      permissions: [],
      execute: async () => ({ ok: true }),
    }) as any
  toolRegistry.getDescriptor = (toolName: string) =>
    ({
      name: toolName,
      description: '',
      permissions: [],
      categoryId: 'browser',
      systemEnabled: true,
    }) as any
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

  const executor = new ToolExecutor(
    {
      ...createToolExecutorBaseContext(),
      abortSignal: new AbortController().signal,
      browserControlMode: 'screen-first',
      browser: {
        isActive: () => true,
        captureScreenshot: async () => {
          captureCount += 1
          return {
            url: 'https://example.com/',
            path: '/tmp/unchanged.png',
            relativePath: 'artifacts/screenshots/auto/unchanged.png',
            width: 1200,
            height: 800,
            bytes: 4,
            capturedAt: 123,
            metadata: {
              viewportWidth: 1200,
              viewportHeight: 800,
              scrollX: 0,
              scrollY: 0,
              documentWidth: 1200,
              documentHeight: 800,
              deviceScaleFactor: 2,
              zoomFactor: 1,
              cursor: null,
              elementLabels: [],
              stability: null,
              recentEvents: [],
              login: {
                requiresLogin: false,
                confidence: 0,
                reason: '未检测到明确登录墙。',
                signals: [],
                passwordInputs: 0,
                usernameInputs: 0,
                loginButtons: 0,
                loginLinks: 0,
                forms: 0,
              },
            },
            diff: {
              changed: false,
              reason: 'unchanged',
              fingerprint: 'same',
              previousFingerprint: 'same',
              changedRatio: 0,
            },
            modelImage: {
              data: 'unchanged-image',
              mediaType: 'image/jpeg',
              width: 900,
              height: 600,
              bytes: 3,
              sourceWidth: 1200,
              sourceHeight: 800,
              scale: 0.75,
              quality: 72,
            },
          }
        },
      },
      isBrowserModeActive: () => true,
      codingSession: createToolExecutorCodingSession(),
    } as any,
    {
      emitRuntime: () => undefined,
      emitNotice: () => undefined,
      emitToolDone: (event: { result: unknown }) => {
        toolDoneResults.push(event.result)
      },
    } as any,
    await createToolExecutionPolicyStub(toolRegistry)
  )

  executor.enqueue('tool-1', 'browser_move_mouse', { x: 10, y: 20 }, false)
  const results = await executor.collectAll()

  assert.equal(captureCount, 1)
  assert.equal(results[0]?.modelImage, undefined)
  assert.deepEqual(results[0]?.result, { ok: true })
  assert.deepEqual(toolDoneResults[0], { ok: true })
})

test('ToolExecutor pauses screen-first browser flow for detected login and recaptures after approval', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
      info: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const screenshotDir = await mkdtemp(join(tmpdir(), 'velaros-browser-login-shot-'))

  try {
    const beforePath = join(screenshotDir, 'before.png')
    const afterPath = join(screenshotDir, 'after.png')
    const phases: string[] = []
    const cards: Array<{ title: string; blocking: boolean }> = []
    const modelImages = [
      Buffer.from([0xff, 0xd8, 0x01]).toString('base64'),
      Buffer.from([0xff, 0xd8, 0x02]).toString('base64'),
    ]
    let captureCount = 0

    const createMetadata = (requiresLogin: boolean) => ({
      viewportWidth: 1200,
      viewportHeight: 800,
      scrollX: 0,
      scrollY: 0,
      documentWidth: 1200,
      documentHeight: 800,
      deviceScaleFactor: 2,
      zoomFactor: 1,
      cursor: null,
      elementLabels: [],
      stability: {
        stable: true,
        reason: 'stable',
        durationMs: 160,
        frames: 5,
      },
      recentEvents: [],
      login: requiresLogin
        ? {
            requiresLogin: true,
            confidence: 0.91,
            reason: '检测到密码输入框和登录按钮。',
            signals: ['password-input', 'login-button'],
            passwordInputs: 1,
            usernameInputs: 1,
            loginButtons: 1,
            loginLinks: 0,
            forms: 1,
          }
        : {
            requiresLogin: false,
            confidence: 0,
            reason: '未检测到明确登录墙。',
            signals: [],
            passwordInputs: 0,
            usernameInputs: 0,
            loginButtons: 0,
            loginLinks: 0,
            forms: 0,
          },
    })

    toolRegistry.get = () =>
      ({
        schema: passthroughSchema,
        permissions: [],
        execute: async () => ({ ok: true }),
      }) as any
    toolRegistry.getDescriptor = (toolName: string) =>
      ({
        name: toolName,
        description: '',
        permissions: [],
        categoryId: 'browser',
        systemEnabled: true,
      }) as any
    toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

    const executor = new ToolExecutor(
      {
        ...createToolExecutorBaseContext(),
        abortSignal: new AbortController().signal,
        browserControlMode: 'screen-first',
        browser: {
          isActive: () => true,
          captureScreenshot: async () => {
            const isBefore = captureCount === 0
            captureCount += 1

            return {
              url: isBefore ? 'https://example.com/login' : 'https://example.com/app',
              path: isBefore ? beforePath : afterPath,
              relativePath: isBefore
                ? 'artifacts/screenshots/auto/before.png'
                : 'artifacts/screenshots/auto/after.png',
              width: 1200,
              height: 800,
              bytes: isBefore ? 10 : 12,
              capturedAt: isBefore ? 100 : 200,
              metadata: createMetadata(isBefore),
              diff: {
                changed: true,
                reason: isBefore ? 'first-capture' : 'changed',
                fingerprint: isBefore ? 'before' : 'after',
                previousFingerprint: isBefore ? null : 'before',
                changedRatio: isBefore ? undefined : 0.4,
              },
              modelImage: {
                data: modelImages[isBefore ? 0 : 1],
                mediaType: 'image/jpeg',
                width: 900,
                height: 600,
                bytes: 3,
                sourceWidth: 1200,
                sourceHeight: 800,
                scale: 0.75,
                quality: 72,
              },
            }
          },
        },
        execution: {
          awaitConfirmationDecision: async (
            _message: string,
            _signal: AbortSignal,
            options?: { userActionCards?: Array<{ id: string; title: string; blocking: boolean }> }
          ) => {
            const card = options?.userActionCards?.[0]
            if (card) {
              cards.push({
                title: card.title,
                blocking: card.blocking,
              })
            }

            return {
              approved: true,
              message: JSON.stringify({
                userActionCardResults: [
                  {
                    cardId: card?.id ?? 'missing',
                    actionKind: 'acknowledge',
                    approved: true,
                  },
                ],
              }),
            }
          },
        },
        isBrowserModeActive: () => true,
        codingSession: createToolExecutorCodingSession(),
      } as any,
      {
        emitRuntime: (event: { kind: string; teamPhase?: string }) => {
          if (event.kind === 'phase' && event.teamPhase) {
            phases.push(event.teamPhase)
          }
        },
        emitNotice: () => undefined,
        emitToolDone: () => undefined,
      } as any,
      await createToolExecutionPolicyStub(toolRegistry)
    )

    executor.enqueue('tool-1', 'browser_click_coordinates', { x: 10, y: 20 }, false)
    const results = await executor.collectAll()
    const automaticScreenshot = (results[0]?.result as { automaticScreenshot?: any })
      .automaticScreenshot

    assert.equal(captureCount, 2)
    assert.equal(cards.length, 1)
    assert.equal(cards[0]?.title, '需要登录后继续')
    assert.equal(cards[0]?.blocking, true)
    assert.deepEqual(phases, [
      'capturing-browser-screenshot',
      'waiting-confirmation',
      'capturing-browser-screenshot',
    ])
    assert.equal(automaticScreenshot.path, afterPath)
    assert.equal(automaticScreenshot.loginGate.prompted, true)
    assert.equal(automaticScreenshot.loginGate.approved, true)
    assert.equal(automaticScreenshot.loginGate.reason, 'user-completed-login')
    assert.equal(automaticScreenshot.loginGate.beforePath, beforePath)
    assert.equal(automaticScreenshot.loginGate.afterPath, afterPath)
    assert.equal(results[0]?.modelImage?.data, modelImages[1])
  } finally {
    await rm(screenshotDir, { recursive: true, force: true })
  }
})

test('ToolExecutor reports missing confirmation channel for screen-first login gate without dropping screenshot', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
      info: () => undefined,
      error: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('@velaros/agent-runtime')
  const toolRegistry = createToolRegistryStub()
  const screenshotDir = await mkdtemp(join(tmpdir(), 'velaros-browser-login-no-exec-shot-'))

  try {
    const screenshotPath = join(screenshotDir, 'login.png')
    const modelImage = Buffer.from([0xff, 0xd8, 0x03]).toString('base64')

    toolRegistry.get = () =>
      ({
        schema: passthroughSchema,
        permissions: [],
        execute: async () => ({ ok: true }),
      }) as any
    toolRegistry.getDescriptor = (toolName: string) =>
      ({
        name: toolName,
        description: '',
        permissions: [],
        categoryId: 'browser',
        systemEnabled: true,
      }) as any
    toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as any

    const executor = new ToolExecutor(
      {
        ...createToolExecutorBaseContext(),
        abortSignal: new AbortController().signal,
        browserControlMode: 'screen-first',
        browser: {
          isActive: () => true,
          captureScreenshot: async () => ({
            url: 'https://example.com/login',
            path: screenshotPath,
            relativePath: 'artifacts/screenshots/auto/login.png',
            width: 1200,
            height: 800,
            bytes: 10,
            capturedAt: 100,
            metadata: {
              viewportWidth: 1200,
              viewportHeight: 800,
              scrollX: 0,
              scrollY: 0,
              documentWidth: 1200,
              documentHeight: 800,
              deviceScaleFactor: 2,
              zoomFactor: 1,
              cursor: null,
              elementLabels: [],
              stability: {
                stable: true,
                reason: 'stable',
                durationMs: 160,
                frames: 5,
              },
              recentEvents: [],
              login: {
                requiresLogin: true,
                confidence: 0.91,
                reason: '检测到密码输入框和登录按钮。',
                signals: ['password-input', 'login-button'],
                passwordInputs: 1,
                usernameInputs: 1,
                loginButtons: 1,
                loginLinks: 0,
                forms: 1,
              },
            },
            diff: {
              changed: true,
              reason: 'first-capture',
              fingerprint: 'login',
              previousFingerprint: null,
            },
            modelImage: {
              data: modelImage,
              mediaType: 'image/jpeg',
              width: 900,
              height: 600,
              bytes: 3,
              sourceWidth: 1200,
              sourceHeight: 800,
              scale: 0.75,
              quality: 72,
            },
          }),
        },
        execution: null,
        isBrowserModeActive: () => true,
        codingSession: createToolExecutorCodingSession(),
      } as any,
      {
        emitRuntime: () => undefined,
        emitNotice: () => undefined,
        emitToolDone: () => undefined,
      } as any,
      await createToolExecutionPolicyStub(toolRegistry)
    )

    executor.enqueue('tool-1', 'browser_click_coordinates', { x: 10, y: 20 }, false)
    const results = await executor.collectAll()
    const automaticScreenshot = (results[0]?.result as { automaticScreenshot?: any })
      .automaticScreenshot

    assert.equal(automaticScreenshot.ok, true)
    assert.equal(automaticScreenshot.path, screenshotPath)
    assert.equal(automaticScreenshot.loginGate.prompted, false)
    assert.equal(automaticScreenshot.loginGate.approved, false)
    assert.equal(automaticScreenshot.loginGate.reason, 'missing-confirmation-channel')
    assert.equal(results[0]?.modelImage?.data, modelImage)
  } finally {
    await rm(screenshotDir, { recursive: true, force: true })
  }
})
