import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { type IncomingMessage, request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { AppError } from '@velaros-ai/velaros/core/error'

import { VelarHookEndpointStore } from '@main/adapters/hooks/VelarHookEndpointStore'
import {
  VelarHookHttpServer,
  type VelarHookHttpServerOptions,
} from '@main/adapters/hooks/VelarHookHttpServer'
import { VelarHookRuntime } from '@main/adapters/hooks/VelarHookRuntime'
import { type VelarHookEndpointRecord } from '@main/domain/types/HooksTypes'

const Token = 'test-hook-token'

const sessionAccess = { createLease: () => ({ assertCurrent: () => {} }) }

function createServer(options: Partial<VelarHookHttpServerOptions> = {}): VelarHookHttpServer {
  return new VelarHookHttpServer({
    runtime: new VelarHookRuntime(),
    executeCommand: async (_command) => ({
      ok: true,
      kind: 'bridge_ping',
      commandId: 'test',
      status: 'completed',
    }),
    resolveSessionId: async (sessionId) => ({ sessionId, found: true }),
    endpointStore: { write: async () => {}, remove: async () => {} },
    token: Token,
    sessionAccess,
    ...options,
  })
}

const server = createServer()
let port = 0

/** 用裸 socket 发请求：fetch 不允许伪造 Host 头，而 Host 校验正是这里要覆盖的点。 */
function requestStatus(headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => {
      const lines = Object.entries(headers).map(([key, value]) => `${key}: ${value}`)
      socket.write(
        `GET /v1/hooks/health HTTP/1.1\r\n${lines.join('\r\n')}\r\nConnection: close\r\n\r\n`
      )
    })
    let raw = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      raw += chunk
    })
    socket.on('error', reject)
    socket.on('close', () => {
      const status = Number(raw.split(' ')[1])
      if (Number.isFinite(status)) resolve(status)
      else reject(new Error(`unexpected response: ${raw.slice(0, 80)}`))
    })
  })
}

void describe('velar hook http server request gates', () => {
  void before(async () => {
    port = (await server.start()).port
  })

  void after(async () => {
    await server.stop()
  })

  void test('health requires a token', async () => {
    assert.equal(await requestStatus({ Host: `127.0.0.1:${port}` }), 401)
    assert.equal(
      await requestStatus({ Host: `127.0.0.1:${port}`, Authorization: 'Bearer wrong' }),
      401
    )
    assert.equal(
      await requestStatus({ Host: `127.0.0.1:${port}`, Authorization: `Bearer ${Token}` }),
      200
    )
    assert.equal(
      await requestStatus({ Host: `localhost:${port}`, 'x-velar-hook-token': Token }),
      200
    )
  })

  void test('rejects rebound hosts and browser-issued requests', async () => {
    assert.equal(
      await requestStatus({ Host: `evil.example.com:${port}`, Authorization: `Bearer ${Token}` }),
      403
    )
    // 缺 Host 的 HTTP/1.1 请求被 Node 的解析器直接判 400，同样到不了业务分支。
    assert.ok([400, 403].includes(await requestStatus({ Authorization: `Bearer ${Token}` })))
    assert.equal(
      await requestStatus({
        Host: `127.0.0.1:${port}`,
        Origin: 'https://evil.example.com',
        Authorization: `Bearer ${Token}`,
      }),
      403
    )
    assert.equal(
      await requestStatus({
        Host: `127.0.0.1:${port}`,
        'Sec-Fetch-Site': 'same-origin',
        Authorization: `Bearer ${Token}`,
      }),
      403
    )
  })
})

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) return
    await delay(5)
  }
  assert.ok(predicate(), 'condition did not settle')
}

function openStream(url: string): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      `${url}/v1/hooks/stream?sessionId=folder`,
      {
        headers: { Authorization: `Bearer ${Token}` },
      },
      resolve
    )
    request.on('error', reject)
    request.end()
  })
}

function observeRuntime() {
  const runtime = new VelarHookRuntime()
  let subscriptions = 0
  return {
    subscriptions: () => subscriptions,
    record: runtime.recordEvent.bind(runtime),
    runtime: {
      listEvents: runtime.listEvents.bind(runtime),
      subscribe: (listener: Parameters<VelarHookRuntime['subscribe']>[0]) => {
        subscriptions += 1
        const unsubscribe = runtime.subscribe(listener)
        return () => {
          subscriptions -= 1
          unsubscribe()
        }
      },
    },
  }
}

void test('concurrent starts share one listener and publish one endpoint', async (t) => {
  let writes = 0
  const instance = createServer({
    endpointStore: {
      write: async () => {
        writes += 1
      },
      remove: async () => {},
    },
  })
  t.after(() => instance.stop())
  const first = instance.start()
  assert.equal(instance.start(), first)
  const endpoint = await first
  assert.equal(writes, 1)
  assert.deepEqual(await instance.start(), endpoint)
  endpoint.port = -1
  assert.notEqual((await instance.start()).port, -1)
})

void test('stop during endpoint publication drains the write and removes the late credential', async (t) => {
  const entered = deferred()
  const release = deferred()
  let published: VelarHookEndpointRecord | null = null
  const instance = createServer({
    endpointStore: {
      write: async (record) => {
        entered.resolve()
        await release.promise
        published = record
      },
      remove: async () => {
        published = null
      },
    },
  })
  t.after(async () => {
    release.resolve()
    await instance.stop()
  })
  const starting = instance.start()
  const rejected = assert.rejects(starting, /stopped/)
  await entered.promise
  let stopped = false
  const stop = instance.stop()
  assert.equal(instance.stop(), stop)
  void stop.then(() => {
    stopped = true
  })
  await delay(10)
  assert.equal(stopped, false)
  release.resolve()
  await Promise.all([stop, rejected])
  assert.equal(published, null)
  const restarted = await instance.start()
  assert.ok(restarted.port > 0)
  assert.equal((published as VelarHookEndpointRecord | null)?.port, restarted.port)
})

void test('stop immediately after start closes the listener and permits an explicit restart', async (t) => {
  const instance = createServer()
  t.after(() => instance.stop())
  const pending = instance.start()
  const rejected = assert.rejects(pending, /stopped/)
  const stopping = instance.stop()
  const restart = instance.start()
  await Promise.all([rejected, stopping])
  assert.ok((await restart).port > 0)
})

void test('failed endpoint publication releases the bound port before retry', async (t) => {
  let first = true
  let failedPort = 0
  const instance = createServer({
    endpointStore: {
      write: async (record) => {
        failedPort = record.port
        if (first) {
          first = false
          throw new Error('disk unavailable')
        }
      },
      remove: async () => {},
    },
  })
  t.after(() => instance.stop())
  await assert.rejects(instance.start(), /disk unavailable/)
  const probe = createServer({ port: failedPort })
  t.after(() => probe.stop())
  assert.equal((await probe.start()).port, failedPort)
  assert.ok((await instance.start()).port > 0)
})

void test('SSE survives completed request input, filters noise, and releases on response close', async (t) => {
  const observed = observeRuntime()
  const instance = createServer({
    runtime: observed.runtime,
    resolveSessionId: async () => ({ sessionId: 'member', found: true }),
  })
  t.after(() => instance.stop())
  const endpoint = await instance.start()
  const socket = connect(endpoint.port, endpoint.host)
  t.after(() => socket.destroy())
  let text = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    text += chunk
  })
  socket.write(
    `GET /v1/hooks/stream?sessionId=folder HTTP/1.1\r\nHost: ${endpoint.host}:${endpoint.port}\r\nAuthorization: Bearer ${Token}\r\n\r\n`
  )
  await waitFor(() => text.includes('connected'))
  assert.equal(observed.subscriptions(), 1)
  observed.record({
    kind: 'execution.agent',
    source: 'test',
    sessionId: 'member',
    payload: { type: 'notice', kind: 'conversation-text', id: 'noise' },
  })
  observed.record({
    kind: 'execution.state',
    source: 'test',
    sessionId: 'other',
    payload: { phase: 'other' },
  })
  observed.record({
    kind: 'execution.state',
    source: 'test',
    sessionId: 'member',
    payload: { phase: 'done' },
  })
  await waitFor(() => text.includes('done'))
  assert.ok(!text.includes('noise'))
  assert.ok(!text.includes('other'))
  socket.destroy()
  await waitFor(() => observed.subscriptions() === 0)
})

void test('account revocation releases streams immediately while the listener stays available', async (t) => {
  const observed = observeRuntime()
  const instance = createServer({ runtime: observed.runtime })
  t.after(() => instance.stop())
  const endpoint = await instance.start()
  const response = await openStream(endpoint.url)
  let streamText = ''
  response.setEncoding('utf8')
  response.on('data', (chunk: string) => {
    streamText += chunk
  })
  t.after(() => response.destroy())
  assert.equal(observed.subscriptions(), 1)
  instance.revokeAuthenticatedConnections()
  assert.equal(observed.subscriptions(), 0)
  await waitFor(() => streamText.includes('auth_required'))
  const health = await fetch(`${endpoint.url}/v1/hooks/health`, {
    headers: { Authorization: `Bearer ${Token}` },
  })
  assert.equal(health.status, 200)
  await health.text()
})

void test('late session resolution after transport stop cannot create a subscription', async (t) => {
  const entered = deferred()
  const release = deferred()
  const observed = observeRuntime()
  const instance = createServer({
    runtime: observed.runtime,
    resolveSessionId: async () => {
      entered.resolve()
      await release.promise
      return { sessionId: 'member', found: true }
    },
  })
  t.after(async () => {
    release.resolve()
    await instance.stop()
  })
  const endpoint = await instance.start()
  const pending = openStream(endpoint.url)
  const disconnected = assert.rejects(pending)
  await entered.promise
  await instance.stop()
  await disconnected
  release.resolve()
  await delay(10)
  assert.equal(observed.subscriptions(), 0)
})

void test('events rechecks account authorization after asynchronous member resolution', async (t) => {
  const entered = deferred()
  const release = deferred()
  let valid = true
  const instance = createServer({
    sessionAccess: {
      createLease: () => ({
        assertCurrent: () => {
          if (!valid) throw new AppError('AUTH', 'logged out')
        },
      }),
    },
    resolveSessionId: async () => {
      entered.resolve()
      await release.promise
      return { sessionId: 'member', found: true }
    },
  })
  t.after(async () => {
    release.resolve()
    await instance.stop()
  })
  const endpoint = await instance.start()
  const pending = fetch(`${endpoint.url}/v1/hooks/events?sessionId=folder`, {
    headers: { Authorization: `Bearer ${Token}` },
  })
  await entered.promise
  valid = false
  release.resolve()
  const response = await pending
  assert.equal(response.status, 423)
  assert.equal(
    ((await response.json()) as { error: { code: string } }).error.code,
    'LOGIN_REQUIRED'
  )
})

void test('command transport delegates command authorization to the gateway', async (t) => {
  let executions = 0
  const instance = createServer({
    sessionAccess: {
      createLease: () => {
        throw new AppError('AUTH', 'logged out')
      },
    },
    executeCommand: async (_command) => {
      executions += 1
      return { ok: true, kind: 'bridge_ping', commandId: 'peer', status: 'completed' }
    },
  })
  t.after(() => instance.stop())
  const endpoint = await instance.start()
  const response = await fetch(`${endpoint.url}/v1/hooks/commands`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${Token}` },
    body: JSON.stringify({ kind: 'list_peers', sessionId: 'member' }),
  })
  assert.equal(response.status, 200)
  await response.text()
  assert.equal(executions, 1)
})

void test('endpoint publication atomically replaces stale credentials with private permissions', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'hook-endpoint-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'endpoint.json')
  await writeFile(path, 'old', { mode: 0o644 })
  const store = new VelarHookEndpointStore(path)
  const record = {
    host: '127.0.0.1',
    port: 1234,
    url: 'http://127.0.0.1:1234',
    token: Token,
    updatedAt: 1,
  }
  await store.write(record)
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), record)
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600)
  await store.remove()
  await store.remove()
  await assert.rejects(readFile(path), { code: 'ENOENT' })
})

void test('endpoint removal failure still closes the listener and reports the failure', async (t) => {
  let failRemoval = true
  const instance = createServer({
    endpointStore: {
      write: async () => {},
      remove: async () => {
        if (failRemoval) throw new Error('cannot remove endpoint')
      },
    },
  })
  t.after(async () => {
    failRemoval = false
    await instance.stop()
  })
  const endpoint = await instance.start()
  await assert.rejects(instance.stop(), (error: unknown) => {
    assert.ok(error instanceof AggregateError)
    assert.match(String(error.errors[0]), /cannot remove endpoint/)
    return true
  })
  const probe = createServer({ port: endpoint.port })
  t.after(() => probe.stop())
  assert.equal((await probe.start()).port, endpoint.port)
})
