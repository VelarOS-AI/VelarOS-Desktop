import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { McpToolDescriptor } from '@velaros-ai/agent/mcp'

import { McpServerManager } from '@main/tools/mcp/McpServerManager'
import type { ToolProvider } from '@main/tools/Provider'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function fixture(
  options: {
    connectGate?: ReturnType<typeof deferred>
    listGate?: ReturnType<typeof deferred>
    fail?: boolean
    maxReconnectAttempts?: number
  } = {}
) {
  const providers = new Map<string, string[]>()
  const registrations: string[][] = []
  const connected = deferred()
  const registrationWaiters = new Map<number, ReturnType<typeof deferred>>()
  const clock = { now: 0 }
  const connections: Array<{
    isConnected: boolean
    closeCount: number
    disconnect: () => void
    listStarted: ReturnType<typeof deferred>
  }> = []
  const manager = new McpServerManager(
    {
      registerProvider: (provider: ToolProvider) => {
        const names = [...provider.listTools()].map((tool) => tool.name)
        registrations.push(names)
        providers.set(provider.id, names)
        if (registrations.length === 2) connected.resolve()
        registrationWaiters.get(registrations.length)?.resolve()
      },
      unregisterProvider: (id: string) => {
        providers.delete(id)
      },
    } as never,
    () => [
      {
        name: 'fixture',
        command: 'unused',
        args: [],
        env: {},
        cwd: null,
        enabled: true,
        autoApprove: true,
      },
    ],
    {
      reconnectDelayMs: 5,
      maxReconnectAttempts: options.maxReconnectAttempts ?? 2,
      now: () => clock.now,
      createConnection: (_name, _spec, onClose) => {
        const number = connections.length + 1
        const listStarted = deferred()
        const connection = {
          isConnected: false,
          closeCount: 0,
          listStarted,
          connect: async () => {
            if (options.connectGate) await options.connectGate.promise
            if (options.fail) throw new Error('server unavailable')
            connection.isConnected = true
          },
          listTools: async (): Promise<McpToolDescriptor[]> => {
            listStarted.resolve()
            if (options.listGate) await options.listGate.promise
            return [
              {
                name: `read_${number}`,
                description: 'Read values',
                inputSchema: { type: 'object' },
                annotations: {
                  title: null,
                  readOnlyHint: true,
                  destructiveHint: false,
                  idempotentHint: true,
                },
              },
            ]
          },
          callTool: async () => ({ content: [{ type: 'text', text: `server-${number}` }] }),
          close: async () => {
            connection.closeCount += 1
            connection.isConnected = false
          },
          disconnect: () => {
            connection.isConnected = false
            onClose()
          },
        }
        connections.push(connection)
        return connection
      },
    }
  )
  return {
    manager,
    providers,
    registrations,
    connections,
    clock,
    reconnected: connected.promise,
    waitForRegistration: (count: number) => {
      if (registrations.length >= count) return Promise.resolve()
      const gate = deferred()
      registrationWaiters.set(count, gate)
      return gate.promise
    },
  }
}

void test('stop owns pending initialize and blocks its late provider registration', async () => {
  const gate = deferred()
  const h = fixture({ connectGate: gate })
  const starting = h.manager.start()
  const stopping = h.manager.stop()
  assert.equal(h.connections[0]?.closeCount, 1)
  gate.resolve()
  await Promise.all([starting, stopping])
  assert.equal(h.providers.size, 0)
  assert.equal(h.registrations.length, 0)
  assert.equal(h.connections[0]?.isConnected, false)
})

void test('stop owns a pending tool list and blocks its late schema registration', async () => {
  const gate = deferred()
  const h = fixture({ listGate: gate })
  const starting = h.manager.start()
  await h.connections[0]!.listStarted.promise
  const stopping = h.manager.stop()
  gate.resolve()
  await Promise.all([starting, stopping])
  assert.equal(h.providers.size, 0)
  assert.equal(h.registrations.length, 0)
  assert.equal(h.connections[0]?.isConnected, false)
})

void test('disconnect withdraws old tools before re-listing and an old close cannot remove the replacement', async () => {
  const h = fixture()
  try {
    await h.manager.start()
    assert.deepEqual(h.providers.get('mcp:fixture'), ['mcp.fixture:read_1'])
    h.connections[0]!.disconnect()
    assert.equal(h.providers.size, 0)
    await h.reconnected
    assert.deepEqual(h.providers.get('mcp:fixture'), ['mcp.fixture:read_2'])
    h.connections[0]!.disconnect()
    assert.deepEqual(h.providers.get('mcp:fixture'), ['mcp.fixture:read_2'])
  } finally {
    await h.manager.stop()
  }
  assert.equal(h.providers.size, 0)
})

void test('stop cancels queued reconnects and a later explicit start has a fresh lifetime', async () => {
  const h = fixture()
  await h.manager.start()
  h.connections[0]!.disconnect()
  await h.manager.stop()
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(h.connections.length, 1)
  await h.manager.start()
  assert.deepEqual(h.providers.get('mcp:fixture'), ['mcp.fixture:read_2'])
  await h.manager.stop()
})

void test('reconnect attempts are bounded when a server stays unavailable', async () => {
  const h = fixture({ fail: true })
  try {
    await h.manager.start()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(h.connections.length, 3)
    assert.equal(h.providers.size, 0)
  } finally {
    await h.manager.stop()
  }
})

void test('a connection stable for 60 seconds restores an exhausted reconnect budget', async () => {
  const h = fixture()
  try {
    await h.manager.start()
    for (let index = 0; index < 2; index += 1) {
      h.connections[index]!.disconnect()
      await h.waitForRegistration(index + 2)
    }
    h.clock.now = 60_000
    h.connections[2]!.disconnect()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(h.registrations.length, 4)
    assert.deepEqual(h.providers.get('mcp:fixture'), ['mcp.fixture:read_4'])

    h.clock.now = 120_000
    h.connections[3]!.disconnect()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(h.registrations.length, 5)
    assert.deepEqual(h.providers.get('mcp:fixture'), ['mcp.fixture:read_5'])
  } finally {
    await h.manager.stop()
  }
})

void test('successive connections shorter than 60 seconds retain the three-retry limit', async () => {
  const h = fixture({ maxReconnectAttempts: 3 })
  try {
    await h.manager.start()
    for (let index = 0; index < 3; index += 1) {
      h.clock.now += 59_999
      h.connections[index]!.disconnect()
      await h.waitForRegistration(index + 2)
    }
    h.clock.now += 59_999
    h.connections[3]!.disconnect()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(h.connections.length, 4)
    assert.equal(h.providers.size, 0)
  } finally {
    await h.manager.stop()
  }
})

void test('stop cancels retries restored by a stable connection and ignores its late close', async () => {
  const h = fixture()
  await h.manager.start()
  h.connections[0]!.disconnect()
  await h.reconnected
  h.clock.now = 60_000
  h.connections[1]!.disconnect()
  await h.manager.stop()
  h.connections[1]!.disconnect()
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(h.connections.length, 2)
  assert.equal(h.providers.size, 0)

  try {
    await h.manager.start()
    h.connections[1]!.disconnect()
    assert.deepEqual(h.providers.get('mcp:fixture'), ['mcp.fixture:read_3'])
    h.connections[2]!.disconnect()
    await h.waitForRegistration(4)
    assert.deepEqual(h.providers.get('mcp:fixture'), ['mcp.fixture:read_4'])
  } finally {
    await h.manager.stop()
  }
})
