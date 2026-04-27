import assert from 'node:assert/strict'
import test from 'node:test'
import { AppError } from '../../../shared/error'

test('ToolExecutor preserves terminal tool results and surfaces the terminal error', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolRegistry } = await import('../../../main/tools/ToolRegistry')
  const { ToolExecutor } = await import('../../../main/agent/ToolExecutor')
  const { ExecutionEventBus } = await import('../../../main/events/ExecutionEventBus')
  const toolRegistry = new ToolRegistry()
  const events: Array<{ type: string; error?: string }> = []

  toolRegistry.get = () =>
    ({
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
    new ExecutionEventBus({
      agent: (event) => {
        if (event.type === 'tool-done') {
          events.push({ type: event.type, error: event.error })
        }
      },
    }),
    toolRegistry
  )

  executor.enqueue('tool-1', 'request_confirmation', {}, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 1)
  assert.equal(results[0]?.toolCallId, 'tool-1')
  assert.equal(results[0]?.error, '用户拒绝了本次确认请求。')
  assert.equal(executor.getTerminalError()?.code, 'EXECUTION_DENIED')
  assert.deepEqual(events, [{ type: 'tool-done', error: '用户拒绝了本次确认请求。' }])
})

test('ToolExecutor re-checks restricted role tool visibility after browser mode changes', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolRegistry } = await import('../../../main/tools/ToolRegistry')
  const { ToolExecutor } = await import('../../../main/agent/ToolExecutor')
  const { ExecutionEventBus } = await import('../../../main/events/ExecutionEventBus')
  const toolRegistry = new ToolRegistry()
  let browserModeActive = false
  let writeToolExecuted = false

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'enter_browser_site') {
      return {
        execute: async () => {
          browserModeActive = true
          return { active: true }
        },
      } as never
    }

    if (toolName === 'write_file') {
      return {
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
    ExecutionEventBus.noop(),
    toolRegistry
  )

  executor.enqueue('tool-1', 'enter_browser_site', { url: 'https://docs.openai.com' }, false)
  executor.enqueue('tool-2', 'write_file', { path: 'demo.txt', content: 'x' }, false)
  const results = await executor.collectAll()

  assert.equal(results.length, 2)
  assert.equal(results[0]?.toolName, 'enter_browser_site')
  assert.match(results[1]?.error ?? '', /not available/i)
  assert.equal(writeToolExecuted, false)
})

test('ToolExecutor allows single-model workspace tools after entering browser mode', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      warn: () => undefined,
    }),
  })

  const { ToolRegistry } = await import('../../../main/tools/ToolRegistry')
  const { ToolExecutor } = await import('../../../main/agent/ToolExecutor')
  const { ExecutionEventBus } = await import('../../../main/events/ExecutionEventBus')
  const toolRegistry = new ToolRegistry()
  let browserModeActive = false
  let writeToolExecuted = false

  toolRegistry.get = (toolName: string) => {
    if (toolName === 'enter_browser_site') {
      return {
        execute: async () => {
          browserModeActive = true
          return { active: true }
        },
      } as never
    }

    if (toolName === 'write_file') {
      return {
        execute: async () => {
          writeToolExecuted = true
          return { ok: true }
        },
      } as never
    }

    return undefined
  }

  toolRegistry.listAvailable = (ctx, allowList) => {
    const toolName = allowList?.[0]
    if (toolName === 'write_file' && browserModeActive && ctx.role.id !== 'single-model-agent') {
      return []
    }

    return [{ name: toolName ?? 'unknown' }] as never
  }

  const executor = new ToolExecutor(
    {
      abortSignal: new AbortController().signal,
      isBrowserModeActive: () => browserModeActive,
      role: {
        id: 'single-model-agent',
      },
      codingSession: {
        recordToolResult: () => undefined,
      },
    } as never,
    ExecutionEventBus.noop(),
    toolRegistry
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
