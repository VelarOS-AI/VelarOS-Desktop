/**
 * @test-meta
 * title: CDP WebSocket transport
 * summary: 主进程 · 基础设施浏览器基础设施：CDP WebSocket transport 匹配 JSON-RPC 响应和错误。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { type CdpWebSocketLike,CdpWebSocketTransport } from '@velaros/browser-runtime'

class FakeCdpSocket implements CdpWebSocketLike {
  public sentMessages: string[] = []
  private readonly listeners = new Map<string, Set<(event: Event) => void>>()

  public send(data: string): void {
    this.sentMessages.push(data)
  }

  public close(): void {}

  public addEventListener(type: string, listener: (event: Event) => void): void {
    const listeners = this.listeners.get(type) ?? new Set()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  public removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener)
  }

  public emitMessage(payload: unknown): void {
    this.emitRawMessage(JSON.stringify(payload))
  }

  public emitRawMessage(data: unknown): void {
    const event = { data } as MessageEvent
    for (const listener of this.listeners.get('message') ?? []) {
      listener(event)
    }
  }

  public emitArrayBufferMessage(payload: unknown): void {
    const encoded = new TextEncoder().encode(JSON.stringify(payload))
    this.emitRawMessage(encoded.buffer)
  }

  public emitTypedArrayMessage(payload: unknown): void {
    this.emitRawMessage(new TextEncoder().encode(JSON.stringify(payload)))
  }

  public emitOpen(): void {
    for (const listener of this.listeners.get('open') ?? []) {
      listener(new Event('open'))
    }
  }
}

test('CdpWebSocketTransport sends JSON-RPC requests and resolves matching responses', async () => {
  const socket = new FakeCdpSocket()
  const transport = new CdpWebSocketTransport({ socket, timeoutMs: 1000 })

  const pending = transport.send('Runtime.evaluate', { expression: '1 + 1' })
  const request = JSON.parse(socket.sentMessages[0] ?? '{}')

  assert.equal(request.id, 1)
  assert.equal(request.method, 'Runtime.evaluate')
  assert.deepEqual(request.params, { expression: '1 + 1' })

  socket.emitMessage({
    id: 1,
    result: {
      result: {
        type: 'number',
        value: 2,
      },
    },
  })

  assert.deepEqual(await pending, {
    result: {
      type: 'number',
      value: 2,
    },
  })
})

test('CdpWebSocketTransport decodes binary CDP responses', async () => {
  const socket = new FakeCdpSocket()
  const transport = new CdpWebSocketTransport({ socket, timeoutMs: 50 })

  const pending = transport.send('Browser.getVersion')
  socket.emitArrayBufferMessage({
    id: 1,
    result: {
      product: 'Chrome',
    },
  })

  assert.deepEqual(await pending, { product: 'Chrome' })
})

test('CdpWebSocketTransport decodes typed-array CDP events', () => {
  const socket = new FakeCdpSocket()
  const transport = new CdpWebSocketTransport({ socket, timeoutMs: 50 })
  const events: unknown[] = []

  transport.onEvent('Runtime.consoleAPICalled', (params) => {
    events.push(params)
  })
  socket.emitTypedArrayMessage({
    method: 'Runtime.consoleAPICalled',
    params: {
      type: 'log',
    },
  })

  assert.deepEqual(events, [
    {
      type: 'log',
    },
  ])
})

test('CdpWebSocketTransport rejects matching CDP errors', async () => {
  const socket = new FakeCdpSocket()
  const transport = new CdpWebSocketTransport({ socket, timeoutMs: 1000 })

  const pending = transport.send('Page.navigate', { url: 'https://example.com/' })
  socket.emitMessage({
    id: 1,
    error: {
      message: 'navigation failed',
    },
  })

  await assert.rejects(pending, /CDP command failed: navigation failed/)
})

test('CdpWebSocketTransport dispatches CDP events by method name', () => {
  const socket = new FakeCdpSocket()
  const transport = new CdpWebSocketTransport({ socket, timeoutMs: 1000 })
  const events: unknown[] = []

  const unsubscribe = transport.onEvent('Page.downloadWillBegin', (params) => {
    events.push(params)
  })

  socket.emitMessage({
    method: 'Page.downloadWillBegin',
    params: {
      guid: 'download-1',
      url: 'https://example.com/report.pdf',
    },
  })
  unsubscribe()
  socket.emitMessage({
    method: 'Page.downloadWillBegin',
    params: {
      guid: 'download-2',
      url: 'https://example.com/ignored.pdf',
    },
  })

  assert.deepEqual(events, [
    {
      guid: 'download-1',
      url: 'https://example.com/report.pdf',
    },
  ])
})

test('CdpWebSocketTransport connects from a CDP WebSocket URL', async () => {
  const socket = new FakeCdpSocket()
  const pending = CdpWebSocketTransport.connect('ws://127.0.0.1:9222/devtools/page/1', {
    createSocket: (url) => {
      assert.equal(url, 'ws://127.0.0.1:9222/devtools/page/1')
      return socket
    },
    timeoutMs: 1000,
  })

  socket.emitOpen()
  const transport = await pending
  const response = transport.send('Browser.getVersion')
  socket.emitMessage({ id: 1, result: { product: 'Chrome' } })

  assert.deepEqual(await response, { product: 'Chrome' })
})
