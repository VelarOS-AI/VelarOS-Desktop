import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Script, createContext, runInContext } from 'node:vm'
import { describe, test } from 'node:test'

interface ChromeMessage {
  type: string
  requestId?: string
  request?: { requestId?: string; sessionId?: string }
}

function within<T>(value: Promise<T> | T, label: string): Promise<T> {
  return Promise.race([
    Promise.resolve(value),
    new Promise<T>((_resolve, reject) =>
      setTimeout(() => reject(new Error(`timed out: ${label}`)), 1_000)
    ),
  ])
}

async function createBackgroundHarness(
  sendMessage: (tabId: number, message: ChromeMessage) => Promise<unknown>,
  options: {
    tabs?: Array<{
      id: number
      url: string
      title?: string
      active?: boolean
      lastAccessed?: number
    }>
    executeScript?: (input: { target: { tabId: number }; files: string[] }) => Promise<void>
    devGenerations?: string[]
  } = {}
) {
  const source = await readFile(
    join(process.cwd(), 'extensions/velaros-web-agent/background.js'),
    'utf8'
  )
  const stored: Record<string, unknown> = {}
  const socketMessages: string[] = []
  const injectedFiles: string[][] = []
  const alarms = new Map<string, { when: number }>()
  const event = { addListener() {} }
  const runtimeReloads = { count: 0 }
  const devGenerations = [...(options.devGenerations ?? [])]
  let lastDevGeneration = devGenerations[0] ?? null
  const chrome = {
    alarms: {
      create(name: string, info: { when: number }) {
        alarms.set(name, info)
      },
      async clear(name: string) {
        return alarms.delete(name)
      },
      onAlarm: event,
    },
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
      async query(input?: { url?: string[] }) {
        return input?.url
          ? (options.tabs ?? [{ id: 7, url: 'https://chatgpt.com/', active: true }])
          : []
      },
      async get(tabId: number) {
        return (
          options.tabs?.find((tab) => tab.id === tabId) ?? {
            id: tabId,
            url: 'https://chatgpt.com/',
          }
        )
      },
      sendMessage,
      onRemoved: event,
      onUpdated: event,
    },
    scripting: {
      async executeScript(input: { target: { tabId: number }; files: string[] }) {
        await options.executeScript?.(input)
        injectedFiles.push(input.files)
      },
    },
    runtime: {
      onMessage: event,
      onInstalled: event,
      onStartup: event,
      ...(options.devGenerations
        ? {
            getURL: (path: string) => `chrome-extension://test/${path}`,
            reload: () => {
              runtimeReloads.count += 1
            },
          }
        : {}),
    },
  }
  const context = createContext({
    AbortController,
    crypto,
    URL,
    chrome,
    importScripts() {},
    ...(options.devGenerations
      ? {
          fetch: async () => {
            lastDevGeneration = devGenerations.shift() ?? lastDevGeneration
            return {
              ok: true,
              json: async () => ({ generation: lastDevGeneration }),
            }
          },
        }
      : {}),
    VelarOSWebAgentProviderAdapters: [
      {
        id: 'chatgpt',
        origin: 'https://chatgpt.com/',
        mainScript: 'content/chatgpt-network-main.js',
        relayScript: 'content/chatgpt-network.js',
        surfaceScript: 'content/provider-surface-ui.js',
        capabilities: [
          {
            kind: 'language.generate',
            execution: 'provider',
            optional: false,
            streaming: true,
          },
        ],
      },
    ],
    clearInterval,
    clearTimeout,
    setInterval,
    setTimeout,
    WebSocket: class {
      static OPEN = 1
    },
  })
  new Script(source, { filename: 'background.js' }).runInContext(context)
  Object.assign(context, { testSocketMessages: socketMessages })
  await within(
    runInContext(
      `writeState('device-1', {
        deviceId: 'device-1',
        token: 'token-1',
        endpoint: 'ws://127.0.0.1:43137/v1/external-agent/ws',
        device: {
          id: 'device-1',
          provider: 'chatgpt',
          providerSnapshot: { revision: 'snapshot-1' }
        },
        tabId: 7,
        after: 0,
        pendingEvents: [],
        lastError: null
      }).then(() => {
        connections.set('device-1', {
          socket: {
            readyState: WebSocket.OPEN,
            send: message => testSocketMessages.push(message)
          }
        })
      })`,
      context
    ) as Promise<unknown>,
    'initialize direct conversation harness'
  )
  return { alarms, context, injectedFiles, runtimeReloads, socketMessages, source }
}

void describe('Web Agent Bridge extension background', () => {
  void test('routes provider-owned surface requests to exactly one headless Kernel connection', async () => {
    const harness = await createBackgroundHarness(async () => ({ ok: true }))
    const pending = runInContext(
      `requestProviderSurface(
        { tab: { id: 7, url: 'https://chatgpt.com/' } },
        {
          requestId: 'provider-correlation-1',
          eventType: 'provider_surface_prepare',
          payload: { surfaceId: 'chatgpt:conversation-1' }
        }
      )`,
      harness.context
    ) as Promise<Record<string, unknown>>

    for (let index = 0; index < 100 && harness.socketMessages.length === 0; index += 1)
      await new Promise((resolve) => setTimeout(resolve, 1))
    const eventFrames = harness.socketMessages.map((frame) => JSON.parse(frame))
    assert.equal(
      eventFrames.some(
        (frame) =>
          frame.type === 'event' &&
          frame.event.type === 'provider_surface_prepare' &&
          frame.event.surfaceId === 'chatgpt:conversation-1'
      ),
      true
    )

    await within(
      runInContext(
        `readState('device-1').then(state => processCommand('device-1', state, {
          type: 'provider_surface_contract',
          payload: {
            correlationId: 'provider-correlation-1',
            surfaceId: 'chatgpt:conversation-1',
            binding: { provider: 'chatgpt', surfaceOwner: 'provider' },
            toolCatalog: { revision: 'catalog-1', tools: [] }
          }
        }))`,
        harness.context
      ) as Promise<unknown>,
      'settle provider surface contract'
    )
    const response = await within(pending, 'provider surface response')
    assert.equal((response.binding as { surfaceOwner?: string }).surfaceOwner, 'provider')
    assert.equal((response.toolCatalog as { revision?: string }).revision, 'catalog-1')
  })

  void test('resumes the paired Kernel on demand before resolving a provider surface', async () => {
    const harness = await createBackgroundHarness(async () => ({ ok: true }))
    await within(
      runInContext(
        `Promise.resolve().then(() => {
          connections.delete('device-1')
          globalThis.testResumeCalls = 0
          resumeConnection = async deviceId => {
            globalThis.testResumeCalls += 1
            connections.set(deviceId, {
              socket: {
                readyState: WebSocket.OPEN,
                send: message => testSocketMessages.push(message)
              }
            })
          }
        })`,
        harness.context
      ) as Promise<unknown>,
      'disconnect paired Kernel'
    )

    const state = await within(
      runInContext(
        `resolveProviderSurfaceDevice({ tab: { id: 7, url: 'https://chatgpt.com/' } })`,
        harness.context
      ) as Promise<{ deviceId: string }>,
      'resume paired Kernel for provider surface'
    )
    const resumeCalls = runInContext('globalThis.testResumeCalls', harness.context) as number

    assert.equal(state.deviceId, 'device-1')
    assert.equal(resumeCalls, 1)
  })

  void test('returns the workspace catalog through the provider-surface request channel', async () => {
    const harness = await createBackgroundHarness(async () => ({ ok: true }))
    const pending = runInContext(
      `requestProviderSurface(
        { tab: { id: 7, url: 'https://chatgpt.com/' } },
        {
          requestId: 'workspace-catalog-correlation-1',
          eventType: 'provider_workspace_catalog',
          payload: {}
        }
      )`,
      harness.context
    ) as Promise<Record<string, unknown>>

    for (let index = 0; index < 100 && harness.socketMessages.length === 0; index += 1)
      await new Promise((resolve) => setTimeout(resolve, 1))

    await within(
      runInContext(
        `readState('device-1').then(state => processCommand('device-1', state, {
          type: 'provider_workspace_catalog',
          payload: {
            correlationId: 'workspace-catalog-correlation-1',
            catalog: {
              revision: 'workspace-revision-1',
              workspaces: [{ id: 'workspace-1', space: 'system', label: 'System' }]
            }
          }
        }))`,
        harness.context
      ) as Promise<unknown>,
      'settle provider workspace catalog'
    )

    const response = await within(pending, 'provider workspace catalog response')
    assert.equal((response.catalog as { revision?: string }).revision, 'workspace-revision-1')
    assert.deepEqual(harness.injectedFiles, [
      ['content/chatgpt-network-main.js'],
      ['content/chatgpt-network.js', 'content/provider-surface-ui.js'],
    ])
  })

  void test('forwards direct conversation events without the old model queue', async () => {
    const sent: ChromeMessage[] = []
    const harness = await createBackgroundHarness(async (_tabId, message) => {
      sent.push(message)
      if (message.type === 'velaros:v10:get_identity')
        return { ready: true, providerSnapshot: { revision: 'snapshot-1' } }
      if (message.type === 'velaros:v10:send_conversation_message')
        return {
          ok: true,
          events: [
            {
              type: 'conversation.bound',
              sessionId: message.request?.sessionId,
              requestId: message.request?.requestId,
              binding: { providerConversationId: 'conversation-1' },
              timestamp: Date.now(),
            },
            {
              type: 'assistant.completed',
              sessionId: message.request?.sessionId,
              requestId: message.request?.requestId,
              messageId: 'assistant-1',
              text: 'DIRECT_OK',
              timestamp: Date.now(),
            },
          ],
        }
      return { ok: true }
    })

    await within(
      runInContext(
        `runConversationMessage('device-1', {
          payload: {
            request: {
              protocolVersion: 1,
              requestId: 'request-1',
              sessionId: 'session-1',
              messageId: 'message-1',
              text: 'hello',
              attachments: [],
              binding: { provider: 'chatgpt', workspaceSpace: 'project' }
            }
          }
        })`,
        harness.context
      ) as Promise<unknown>,
      'direct conversation'
    )

    assert.equal(
      sent.some((message) => message.type === 'velaros:v10:send_conversation_message'),
      true
    )
    const events = harness.socketMessages
      .map((frame) => JSON.parse(frame))
      .filter((frame) => frame.type === 'event')
      .map((frame) => frame.event.event)
    assert.deepEqual(
      events.map((event) => event.type),
      ['conversation.bound', 'assistant.completed']
    )
    assert.equal(events[1].text, 'DIRECT_OK')
    assert.doesNotMatch(harness.source, /model_request|generationQueue|nextAllowedAt/u)
  })

  void test('keeps different website conversations independent and cancellable', async () => {
    const sent: ChromeMessage[] = []
    const pending = new Map<string, (value: unknown) => void>()
    const harness = await createBackgroundHarness(async (_tabId, message) => {
      sent.push(message)
      if (message.type === 'velaros:v10:get_identity')
        return { ready: true, providerSnapshot: { revision: 'snapshot-1' } }
      if (message.type === 'velaros:v10:send_conversation_message')
        return new Promise((resolve) => pending.set(String(message.request?.requestId), resolve))
      if (message.type === 'velaros:v10:cancel_conversation_message') return { ok: true }
      return { ok: true }
    })

    const first = runInContext(
      `runConversationMessage('device-1', {
        payload: { request: {
          protocolVersion: 1, requestId: 'request-a', sessionId: 'session-a',
          messageId: 'message-a', text: 'A', attachments: [],
          binding: { provider: 'chatgpt', workspaceSpace: 'project' }
        } }
      })`,
      harness.context
    ) as Promise<unknown>
    const second = runInContext(
      `runConversationMessage('device-1', {
        payload: { request: {
          protocolVersion: 1, requestId: 'request-b', sessionId: 'session-b',
          messageId: 'message-b', text: 'B', attachments: [],
          binding: { provider: 'chatgpt', workspaceSpace: 'project' }
        } }
      })`,
      harness.context
    ) as Promise<unknown>

    for (let index = 0; index < 100 && pending.size < 2; index += 1)
      await new Promise((resolve) => setTimeout(resolve, 1))
    assert.deepEqual([...pending.keys()].sort(), ['request-a', 'request-b'])

    await within(
      runInContext(
        `readState('device-1').then(state => processCommand('device-1', state, {
          type: 'cancel_conversation_message',
          payload: { sessionId: 'session-a', requestId: 'request-a' }
        }))`,
        harness.context
      ) as Promise<unknown>,
      'cancel independent conversation'
    )
    assert.equal(
      sent.some(
        (message) =>
          message.type === 'velaros:v10:cancel_conversation_message' &&
          message.requestId === 'request-a'
      ),
      true
    )

    pending.get('request-a')?.({ ok: false, cancelled: true, error: 'cancelled' })
    pending.get('request-b')?.({ ok: true, events: [] })
    await Promise.all([first, second])
  })

  void test('reinjects the current direct adapter when a stale content script returns no response', async () => {
    let sendCount = 0
    const harness = await createBackgroundHarness(async () => {
      sendCount += 1
      return sendCount === 1 ? undefined : { ok: true, ready: true }
    })

    const response = await within(
      runInContext(
        `sendToTab(7, { type: 'velaros:v10:get_identity' })`,
        harness.context
      ) as Promise<{ ok: boolean }>,
      'stale adapter reinjection'
    )

    assert.equal(response.ok, true)
    assert.equal(sendCount, 2)
    assert.deepEqual(harness.injectedFiles, [
      ['content/chatgpt-network-main.js'],
      ['content/chatgpt-network.js', 'content/provider-surface-ui.js'],
    ])
  })

  void test('moves a paired device away from an error page to an available ChatGPT tab', async () => {
    const sentTo: number[] = []
    const harness = await createBackgroundHarness(
      async (tabId) => {
        sentTo.push(tabId)
        if (tabId === 7)
          throw new Error('Could not establish connection. Receiving end does not exist.')
        return { ready: true, providerSnapshot: { revision: 'snapshot-1' } }
      },
      {
        tabs: [
          { id: 7, url: 'https://chatgpt.com/', title: 'chatgpt.com', lastAccessed: 1 },
          {
            id: 8,
            url: 'https://chatgpt.com/',
            title: 'ChatGPT',
            active: true,
            lastAccessed: 2,
          },
        ],
        async executeScript(input) {
          if (input.target.tabId === 7) throw new Error('Frame with ID 0 is showing error page')
        },
      }
    )

    const result = await within(
      runInContext(
        `readState('device-1').then(state => assertProviderReady(state))`,
        harness.context
      ) as Promise<{ tab: { id: number } }>,
      'error page fallback'
    )
    const reboundTabId = await within(
      runInContext(
        `readState('device-1').then(state => state.tabId)`,
        harness.context
      ) as Promise<number>,
      'read rebound tab'
    )

    assert.equal(result.tab.id, 8)
    assert.equal(reboundTabId, 8)
    assert.deepEqual(sentTo, [7, 8])
  })

  void test('never navigates or opens an internal provider conversation in the visible tab', async () => {
    const background = await readFile(
      join(process.cwd(), 'extensions/velaros-web-agent/background.js'),
      'utf8'
    )
    const adapter = await readFile(
      join(process.cwd(), 'extensions/velaros-web-agent/content/chatgpt-network-main.js'),
      'utf8'
    )

    assert.doesNotMatch(background, /chrome\.tabs\.(?:create|update)\s*\(/u)
    assert.doesNotMatch(adapter, /location\.(?:assign|replace)\s*\(/u)
    assert.doesNotMatch(adapter, /querySelector|\.click\s*\(|dispatchEvent/u)
  })

  void test('keeps a persistent reconnect wake-up when the service worker sleeps', async () => {
    const harness = await createBackgroundHarness(async () => ({ ok: true }))

    runInContext(`scheduleReconnect('sleeping-device')`, harness.context)
    const alarm = harness.alarms.get('velaros-web-agent-reconnect:sleeping-device')
    assert.equal(typeof alarm?.when, 'number')
    assert.equal(alarm!.when > Date.now(), true)

    runInContext(`closeConnection('sleeping-device', false)`, harness.context)
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(harness.alarms.has('velaros-web-agent-reconnect:sleeping-device'), false)
  })

  void test('reloads an unpacked development extension when its synced generation changes', async () => {
    const harness = await createBackgroundHarness(async () => ({ ok: true }), {
      devGenerations: ['dev-1', 'dev-2'],
    })

    for (
      let index = 0;
      index < 100 && runInContext('devGeneration', harness.context) !== 'dev-1';
      index += 1
    )
      await new Promise((resolve) => setTimeout(resolve, 1))

    await within(
      runInContext('pollDevGeneration()', harness.context) as Promise<unknown>,
      'development extension reload'
    )
    runInContext('if (devReloadTimer) clearInterval(devReloadTimer)', harness.context)

    assert.equal(harness.runtimeReloads.count, 1)
  })
})
