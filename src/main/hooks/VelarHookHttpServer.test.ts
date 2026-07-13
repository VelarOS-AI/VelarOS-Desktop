import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { VelarHookCommandResult } from '@velaros/core/types'

import { CloudSessionAccess } from '../account/CloudSessionAccess'

import type { VelarHookCommandGateway } from './VelarHookCommandGateway'
import { VelarHookHttpServer } from './VelarHookHttpServer'
import type { VelarHookRuntime } from './VelarHookRuntime'

const HookToken = 'test-hook-token'

interface HookServerHarness {
  readonly access: CloudSessionAccess
  readonly gatewayCalls: { count: number }
  readonly runtimeReads: { count: number }
  readonly server: VelarHookHttpServer
}

function createHarness(): HookServerHarness {
  const access = new CloudSessionAccess()
  const gatewayCalls = { count: 0 }
  const runtimeReads = { count: 0 }
  const runtime = {
    listEvents: () => {
      runtimeReads.count += 1
      return { events: [], latestSequence: 0 }
    },
    subscribe: () => () => undefined,
  } as unknown as VelarHookRuntime
  const gateway = {
    execute: async (): Promise<VelarHookCommandResult> => {
      gatewayCalls.count += 1
      return {
        ok: true,
        commandId: 'command-1',
        kind: 'list_sessions',
        status: 'completed',
        data: { folders: [] },
      }
    },
  } as unknown as VelarHookCommandGateway
  const server = new VelarHookHttpServer({
    runtime,
    gateway,
    host: '127.0.0.1',
    port: 0,
    token: HookToken,
    sessionAccess: access,
  })
  return { access, gatewayCalls, runtimeReads, server }
}

async function authenticatedFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${HookToken}`,
      ...(init?.headers ?? {}),
    },
  })
}

void describe('Velar Hook HTTP authentication boundary', () => {
  void test('rejects before reading commands, events, or stream parameters when logged out', async () => {
    const harness = createHarness()
    const endpoint = await harness.server.start()
    try {
      const commandResponse = await authenticatedFetch(`${endpoint.url}/v1/hooks/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // 故意使用非法 JSON：登录门禁应先命中，证明操作码尚未被解析。
        body: '{"kind":"send_task"',
      })
      assert.equal(commandResponse.status, 423)
      assert.deepEqual(await commandResponse.json(), {
        ok: false,
        error: {
          code: 'LOGIN_REQUIRED',
          message: '请先登录 VelarOS 后再使用 Hooks。',
        },
      })

      const eventsResponse = await authenticatedFetch(`${endpoint.url}/v1/hooks/events`)
      assert.equal(eventsResponse.status, 423)
      const streamResponse = await authenticatedFetch(`${endpoint.url}/v1/hooks/stream`)
      assert.equal(streamResponse.status, 423)
      assert.equal(harness.gatewayCalls.count, 0)
      assert.equal(harness.runtimeReads.count, 0)
    } finally {
      await harness.server.stop()
    }
  })

  void test('does not disclose login state to callers with the wrong Hook token', async () => {
    const harness = createHarness()
    const endpoint = await harness.server.start()
    try {
      const response = await fetch(`${endpoint.url}/v1/hooks/events`, {
        headers: { Authorization: 'Bearer wrong-token' },
      })
      assert.equal(response.status, 401)
      assert.deepEqual(await response.json(), { ok: false, error: 'unauthorized' })
    } finally {
      await harness.server.stop()
    }
  })

  void test('keeps the locked ingress reachable after revoking an authenticated connection', async () => {
    const harness = createHarness()
    harness.access.setAuthenticated(true)
    const endpoint = await harness.server.start()
    try {
      const accepted = await authenticatedFetch(`${endpoint.url}/v1/hooks/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'list_sessions' }),
      })
      assert.equal(accepted.status, 200)
      assert.equal(harness.gatewayCalls.count, 1)

      harness.access.setAuthenticated(false)
      harness.server.revokeAuthenticatedConnections()

      const locked = await authenticatedFetch(`${endpoint.url}/v1/hooks/events`)
      assert.equal(locked.status, 423)
      const body = (await locked.json()) as { error?: { code?: string } }
      assert.equal(body.error?.code, 'LOGIN_REQUIRED')
      assert.equal(harness.runtimeReads.count, 0)
    } finally {
      await harness.server.stop()
    }
  })

  void test('ends an existing event stream with an auth-required notice on logout', async () => {
    const harness = createHarness()
    harness.access.setAuthenticated(true)
    const endpoint = await harness.server.start()
    try {
      const response = await authenticatedFetch(
        `${endpoint.url}/v1/hooks/stream?session=session-1`
      )
      assert.equal(response.status, 200)
      assert.ok(response.body)
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let received = decoder.decode((await reader.read()).value)

      harness.access.setAuthenticated(false)
      harness.server.revokeAuthenticatedConnections()

      const deadline = Date.now() + 1_000
      while (!received.includes('auth_required') && Date.now() < deadline) {
        const next = await reader.read()
        if (next.value) received += decoder.decode(next.value)
        if (next.done) break
      }
      assert.match(received, /"type":"auth_required"/)
      assert.match(received, /"code":"LOGIN_REQUIRED"/)
    } finally {
      await harness.server.stop()
    }
  })
})
