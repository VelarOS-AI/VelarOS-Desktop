import assert from 'node:assert/strict'
import test from 'node:test'
import { AppError } from '../../../shared/error'

function createEventsStub(onToolDone?: (event: { type: string; error?: string }) => void) {
  return {
    emitToolDone: (event: { error?: string }) => {
      onToolDone?.({ type: 'tool-done', error: event.error })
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

const passthroughSchema = {
  safeParse: (args: Record<string, unknown>) => ({
    success: true,
    data: args,
  }),
}

test('ToolExecutor preserves terminal tool results and surfaces the terminal error', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('../../../main/agent/ToolExecutor')
  const toolRegistry = createToolRegistryStub()
  const events: Array<{ type: string; error?: string }> = []

  toolRegistry.get = () =>
    ({
      schema: passthroughSchema,
      execute: async () => {
        throw new AppError('EXECUTION_DENIED', '用户拒绝了本次确认请求。')
      },
    }) as never
  toolRegistry.listAvailable = () =>
    [
      {
        name: 'request_confirmation',
      },
    ] as never

  const executor = new ToolExecutor(
    {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: {
        recordToolResult: () => undefined,
      },
    } as never,
    createEventsStub((event) => events.push(event)) as never,
    toolRegistry as never
  )

  executor.enqueue('tool-1', 'request_confirmation', {}, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 1)
  assert.equal(results[0]?.toolCallId, 'tool-1')
  assert.equal(results[0]?.error, '用户拒绝了本次确认请求。')
  assert.equal(executor.getTerminalError()?.code, 'EXECUTION_DENIED')
  assert.deepEqual(events, [{ type: 'tool-done', error: '用户拒绝了本次确认请求。' }])
})

test('ToolExecutor starts multiple concurrency-safe tools without waiting for earlier results', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('../../../main/agent/ToolExecutor')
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
    }) as never
  toolRegistry.listAvailable = (_ctx, allowList) => [{ name: allowList?.[0] ?? 'unknown' }] as never

  const executor = new ToolExecutor(
    {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: {
        recordToolResult: () => undefined,
      },
    } as never,
    createEventsStub() as never,
    toolRegistry as never
  )

  executor.enqueue('tool-1', 'safe_a', {}, true)
  executor.enqueue('tool-2', 'safe_b', {}, true)
  await Promise.resolve()

  assert.deepEqual(started, ['safe_a', 'safe_b'])

  resolvers.forEach((resolve) => resolve())
  const results = await executor.collectAll()

  assert.equal(results.length, 2)
  assert.equal(results[0]?.toolName, 'safe_a')
  assert.equal(results[1]?.toolName, 'safe_b')
})

test('ToolExecutor re-checks restricted role tool visibility after browser mode changes', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('../../../main/agent/ToolExecutor')
  const toolRegistry = createToolRegistryStub()
  let browserModeActive = false
  let writeToolExecuted = false

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'enter_browser_site') {
      return {
        schema: passthroughSchema,
        execute: async () => {
          browserModeActive = true
          return { active: true }
        },
      } as never
    }

    if (toolName === 'write_file') {
      return {
        schema: passthroughSchema,
        execute: async () => {
          writeToolExecuted = true
          return { ok: true }
        },
      } as never
    }

    return undefined
  }

  toolRegistry.listAvailable = (_ctx, allowList) => {
    const toolName = allowList?.[0]
    if (toolName === 'write_file' && browserModeActive) {
      return []
    }

    return [{ name: toolName ?? 'unknown' }] as never
  }

  const executor = new ToolExecutor(
    {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => browserModeActive,
      role: {
        id: 'coder',
      },
      codingSession: {
        recordToolResult: () => undefined,
      },
    } as never,
    createEventsStub() as never,
    toolRegistry as never
  )

  executor.enqueue('tool-1', 'enter_browser_site', { url: 'https://docs.openai.com' }, false)
  executor.enqueue('tool-2', 'write_file', { path: 'demo.txt', content: 'x' }, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 2)
  assert.equal(results[0]?.toolName, 'enter_browser_site')
  assert.match(results[1]?.error ?? '', /not available/i)
  assert.equal(writeToolExecuted, false)
})

test('ToolExecutor aborts pending sibling tools when a terminal error occurs', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('../../../main/agent/ToolExecutor')
  const toolRegistry = createToolRegistryStub()
  let siblingObservedAbort = false

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'failing_terminal') {
      return {
        schema: passthroughSchema,
        execute: async () => {
          throw new AppError('EXECUTION_DENIED', '用户拒绝了本次确认请求。')
        },
      } as never
    }
    if (toolName === 'long_running_sibling') {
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
      } as never
    }
    return undefined
  }
  toolRegistry.listAvailable = (_ctx, allowList) =>
    [{ name: allowList?.[0] ?? 'unknown' }] as never

  const executor = new ToolExecutor(
    {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => false,
      codingSession: {
        recordToolResult: () => undefined,
      },
    } as never,
    createEventsStub() as never,
    toolRegistry as never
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

test('ToolExecutor keeps solo workspace tools available after entering browser mode', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolExecutor } = await import('../../../main/agent/ToolExecutor')
  const toolRegistry = createToolRegistryStub()
  let browserModeActive = false
  let writeToolExecuted = false

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'enter_browser_site') {
      return {
        schema: passthroughSchema,
        execute: async () => {
          browserModeActive = true
          return { active: true }
        },
      } as never
    }

    if (toolName === 'write_file') {
      return {
        schema: passthroughSchema,
        execute: async () => {
          writeToolExecuted = true
          return { ok: true }
        },
      } as never
    }

    return undefined
  }

  toolRegistry.listAvailable = (ctx: { role: { id: string } }, allowList?: string[]) => {
    const toolName = allowList?.[0]
    if (toolName === 'write_file' && browserModeActive && ctx.role.id !== 'solo-agent') {
      return []
    }

    return [{ name: toolName ?? 'unknown' }] as never
  }

  const executor = new ToolExecutor(
    {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => browserModeActive,
      role: {
        id: 'solo-agent',
      },
      codingSession: {
        recordToolResult: () => undefined,
      },
    } as never,
    createEventsStub() as never,
    toolRegistry as never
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
