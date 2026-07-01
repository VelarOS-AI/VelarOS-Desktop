/**
 * @test-meta
 * title: Velar Hooks HTTP server
 * summary: 主进程 · Hooks：验证 loopback 调试入口的鉴权、事件查询和命令转发。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { afterEach, test } from 'bun:test'

import { VelarHookCommandGateway } from '../../../main/hooks/VelarHookCommandGateway'
import { VelarHookHttpServer } from '../../../main/hooks/VelarHookHttpServer'
import { VelarHookRuntime } from '../../../main/hooks/VelarHookRuntime'

const servers: VelarHookHttpServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop()))
})

test('VelarHookHttpServer requires a token and exposes events plus command execution', async () => {
  const runtime = new VelarHookRuntime({ now: () => 200 })
  const commands: unknown[] = []
  const gateway = new VelarHookCommandGateway(runtime, {
    sendTask: async (command) => {
      commands.push(command)
      return { executionId: 'execution-http' }
    },
    abortSession: async () => ({ aborted: true }),
    provideGuidance: async () => ({ delivered: true }),
    getStatus: async () => ({ running: false }),
    getTranscript: async () => ({ found: false }),
    getDebug: async () => ({ found: false }),
    resolveConfirmation: async () => ({ resolved: true, approved: true }),
    getRuntimeStatus: async () => ({ running: false }),
    waitForIdle: async () => ({ running: false, waited: true, timedOut: false }),
    listSessions: async () => ({ folders: [] }),
    resolveSessionId: async (rawSessionId) => ({ sessionId: rawSessionId, found: true }),
  })
  const server = new VelarHookHttpServer({
    runtime,
    gateway,
    host: '127.0.0.1',
    port: 0,
    token: 'test-token',
  })
  servers.push(server)
  const endpoint = await server.start()

  const rejected = await fetch(`${endpoint.url}/v1/hooks/events`)
  assert.equal(rejected.status, 401)

  runtime.recordEvent({
    kind: 'chat.send.accepted',
    source: 'test',
    sessionId: 'session-http',
    payload: { ok: true },
  })
  const listed = await fetch(`${endpoint.url}/v1/hooks/events?sessionId=session-http`, {
    headers: { Authorization: 'Bearer test-token' },
  })
  assert.equal(listed.status, 200)
  const listedBody = (await listed.json()) as { events: Array<{ kind: string }> }
  assert.deepEqual(
    listedBody.events.map((event) => event.kind),
    ['chat.send.accepted']
  )

  const executed = await fetch(`${endpoint.url}/v1/hooks/commands`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer test-token',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      kind: 'send_task',
      source: 'codex',
      sessionId: 'session-http',
      message: 'run a smoke task',
    }),
  })
  assert.equal(executed.status, 200)
  const executedBody = (await executed.json()) as { ok: boolean; status: string }
  assert.equal(executedBody.ok, true)
  assert.equal(executedBody.status, 'completed')
  assert.equal(commands.length, 1)
})
