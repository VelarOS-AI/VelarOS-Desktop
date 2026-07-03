/**
 * @test-meta
 * title: IPC Endpoint 统一请求校验
 * summary: 主进程 · IPC：验证 IpcEndpoint 在调用业务 handler 前统一执行高危载荷校验。
 * area: main
 */
import assert from 'node:assert/strict'

import { mock, test } from 'bun:test'

import { IpcChannel } from '@velaros/ipc'

type HandleListener = (event: any, ...args: any[]) => unknown | Promise<unknown>
type OnListener = (event: any, ...args: any[]) => void | Promise<void>

const handleListeners = new Map<string, HandleListener>()
const onListeners = new Map<string, OnListener>()

void mock.module('../../../main/ipc/TypedIpc', () => ({
  typedIpc: {
    main: {
      handle: (channel: string, listener: HandleListener): void => {
        handleListeners.set(channel, listener)
      },
      on: (channel: string, listener: OnListener): void => {
        onListeners.set(channel, listener)
      },
    },
    renderer: {
      send: (): void => undefined,
    },
  },
}))

const { IpcEndpoint } = await import('../../../main/ipc/Base')

function trustedEvent(): any {
  const mainFrame: { url: string; top?: unknown } = { url: 'file:///app/index.html' }
  mainFrame.top = mainFrame
  return {
    senderFrame: mainFrame,
    sender: {
      getURL: () => mainFrame.url,
    },
  }
}

test('handleResult validates high risk payload before invoking handler', async () => {
  let handlerCalls = 0

  class TestEndpoint extends IpcEndpoint {
    protected registerHandlers(): void {
      this.handleResult(IpcChannel.Config_Set, (() => {
        handlerCalls += 1
      }) as any)
    }
  }

  new TestEndpoint().register()

  const listener = handleListeners.get(IpcChannel.Config_Set)
  assert.ok(listener)

  const result = (await listener(trustedEvent(), 'unknown-config-key', {})) as {
    ok: boolean
    error?: { message?: string }
  }

  assert.equal(result.ok, false)
  assert.match(result.error?.message ?? '', /Invalid IPC request payload/)
  assert.equal(handlerCalls, 0)
})

test('handleRaw rejects invalid high risk payload before invoking handler', async () => {
  let handlerCalls = 0

  class TestEndpoint extends IpcEndpoint {
    protected registerHandlers(): void {
      this.handleRaw(IpcChannel.Execution_ProvideInput, (async () => {
        handlerCalls += 1
      }) as any)
    }
  }

  new TestEndpoint().register()

  const listener = handleListeners.get(IpcChannel.Execution_ProvideInput)
  assert.ok(listener)

  assert.throws(
    () => listener(trustedEvent(), { sessionId: 'session-1' }),
    /Invalid IPC request payload/
  )
  assert.equal(handlerCalls, 0)
})
