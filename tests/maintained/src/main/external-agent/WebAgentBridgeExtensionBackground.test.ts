import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Script, createContext, runInContext } from 'node:vm'
import { describe, test } from 'node:test'

interface ChromeMessage {
  type: string
  requestId?: string
}

function within<T>(value: Promise<T> | T, label: string): Promise<T> {
  return Promise.race([
    Promise.resolve(value),
    new Promise<T>((_resolve, reject) =>
      setTimeout(() => reject(new Error(`timed out: ${label}`)), 1_000)
    ),
  ])
}

void describe('Web Agent Bridge extension background', () => {
  void test('WebSocket command processing remains responsive to cancellation', async () => {
    const source = await readFile(
      join(process.cwd(), 'extensions/velaros-web-agent/background.js'),
      'utf8'
    )
    const stored: Record<string, unknown> = {}
    const tabMessages: ChromeMessage[] = []
    const socketMessages: string[] = []
    let resolveGeneration: ((value: unknown) => void) | null = null
    const event = { addListener() {} }
    const chrome = {
      storage: {
        local: {
          async get(key: string) {
            return { [key]: stored[key] }
          },
          async set(value: Record<string, unknown>) {
            Object.assign(stored, value)
          },
        },
      },
      tabs: {
        async query() {
          return []
        },
        async get() {
          return null
        },
        async sendMessage(_tabId: number, message: ChromeMessage) {
          tabMessages.push(message)
          if (message.type === 'velaros:v4:get_identity') {
            return { ready: true, conversationKey: null, transportMode: 'temporary' }
          }
          if (message.type === 'velaros:v4:send_model_request') {
            return new Promise((resolve) => {
              resolveGeneration = resolve
            })
          }
          return { ok: true }
        },
        onRemoved: event,
        onUpdated: event,
      },
      runtime: {
        onMessage: event,
        onInstalled: event,
        onStartup: event,
      },
    }
    const context = createContext({
      AbortController,
      crypto,
      URL,
      chrome,
      clearInterval,
      clearTimeout,
      setInterval,
      setTimeout,
      WebSocket: class {
        static OPEN = 1
        static CLOSED = 3
      },
    })
    new Script(source, { filename: 'background.js' }).runInContext(context)

    await within(
      runInContext(
        `writeState('binding-1', {
        stateKey: 'binding-1', endpoint: 'ws://127.0.0.1:43137/v1/external-agent/ws', token: 'token-1',
        binding: { id: 'binding-1' }, tabId: 7, after: 0,
        pendingEvents: [], lastError: null
      })`,
        context
      ),
      'write state'
    )
    ;(context as Record<string, unknown>).testSocketMessages = socketMessages
    await within(
      runInContext(
        `connections.set('binding-1', {
          socket: { readyState: WebSocket.OPEN, send: (message) => testSocketMessages.push(message) },
          allowReconnect: false, heartbeat: null, processing: Promise.resolve()
        });
        readState('binding-1').then((state) => handleSocketMessage('binding-1', {
          type: 'command', command: {
            sequence: 1, type: 'model_request', payload: { request: {
              protocolVersion: 1, requestId: 'request-1', sessionId: 'binding-1',
              modelId: 'chatgpt-web', mode: 'stream', contextDigest: 'digest-1', prompt: []
            } }
          }
        }))`,
        context
      ),
      'send command acceptance'
    )
    for (let index = 0; index < 10 && tabMessages.length < 2; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    assert.equal(tabMessages[0]?.type, 'velaros:v4:get_identity')
    assert.equal(tabMessages[1]?.type, 'velaros:v4:send_model_request')

    await within(
      runInContext(
        `handleSocketMessage('binding-1', {
          type: 'command', command: {
            sequence: 2, type: 'cancel_model_request', payload: { requestId: 'request-1' }
          }
        })`,
        context
      ),
      'cancel command'
    )
    assert.equal(tabMessages.at(-1)?.type, 'velaros:v4:cancel_model_request')
    assert.equal(tabMessages.at(-1)?.requestId, 'request-1')
    assert.ok(resolveGeneration)
    ;(resolveGeneration as (value: unknown) => void)({ ok: false, cancelled: true })
    for (
      let index = 0;
      index < 100 && (await runInContext(`generationTurns.has('binding-1')`, context));
      index += 1
    )
      await new Promise((resolve) => setTimeout(resolve, 1))
    assert.equal(await runInContext(`generationTurns.has('binding-1')`, context), false)
    assert.deepEqual(
      socketMessages.map((message) => JSON.parse(message).sequence).filter(Boolean),
      [1, 2]
    )
  })

  void test('never opens an internal provider conversation in the user-visible tab', async () => {
    const [backgroundSource, popupHtml] = await Promise.all([
      readFile(join(process.cwd(), 'extensions/velaros-web-agent/background.js'), 'utf8'),
      readFile(join(process.cwd(), 'extensions/velaros-web-agent/popup.html'), 'utf8'),
    ])

    assert.doesNotMatch(backgroundSource, /chrome\.tabs\s*\.update/u)
    assert.doesNotMatch(backgroundSource, /chatgpt\.com\/c\//u)
    assert.match(popupHtml, /内容不会写入当前 ChatGPT 可见对话/u)
    assert.doesNotMatch(popupHtml, /连接当前 ChatGPT/u)
  })
})
