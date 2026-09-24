import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RuntimeInspectionService } from '@main/platform/application/services/RuntimeInspectionService'
import type { SessionExecutionPort, SessionExecutionStatus } from '@main/platform/domain/types/ConversationTypes'

const idle: SessionExecutionStatus = {
  running: false,
  pendingPrompt: false,
  cancelRequested: false,
  cancellable: false,
  hasPendingConfirmation: false,
  hasPendingInput: false,
  queuedInputs: 0,
  backgroundJobs: 0,
}

function fixture() {
  const port: SessionExecutionPort = {
    kind: 'agent',
    capabilities: { guidance: true, contextGovernance: true },
    submit: () => {
      throw new Error('read-only inspection must not submit')
    },
    status: async () => idle,
    pending: async () => ({ available: false }),
    input: async () => {},
    guidance: async () => {},
    approve: async () => {},
    cancel: async () => ({ aborted: false }),
  }
  const sessions = {
    resolveHookMemberSessionId: async (_id: string) => ({ sessionId: 'member', found: true }),
  }
  let count = 0
  const options = {
    sessions,
    execution: { resolve: async (_id: string) => port },
    activity: (_id: string) => ({
      executionEventCount: count,
      lastExecutionEventAt: count ? 42 : null,
    }),
  }
  const service = new RuntimeInspectionService(options)
  return {
    port,
    sessions,
    service,
    options,
    setCount: (value: number) => {
      count = value
    },
  }
}

for (const [count, expected] of [
  [0, 'never-ran'],
  [4, 'already-idle'],
] as const) {
  test(`idle wait distinguishes ${expected}`, async () => {
    const f = fixture()
    f.setCount(count)
    const result = await f.service.wait({ sessionId: 'folder', startupGraceMs: 0 })
    assert.equal(result.sessionId, 'member')
    assert.equal(result.settleReason, expected)
    assert.equal(result.observedRunning, false)
    await f.service.close()
  })
}

test('short execution between polls is observed through activity', async () => {
  const f = fixture()
  f.port.status = async () => {
    f.setCount(1)
    return idle
  }
  const result = await f.service.wait({ sessionId: 'folder' })
  assert.equal(result.settleReason, 'completed')
  assert.equal(result.observedRunning, true)
  await f.service.close()
})

test('unwired event activity reports unknown, not never-ran', async () => {
  const f = fixture()
  const service = new RuntimeInspectionService({
    sessions: f.sessions,
    execution: f.options.execution,
  })
  assert.equal((await service.wait({ sessionId: 's', startupGraceMs: 0 })).settleReason, 'unknown')
  await service.close()
})

for (const flag of ['hasPendingConfirmation', 'hasPendingInput'] as const) {
  test(`${flag} ends waiting for a user decision`, async () => {
    const f = fixture()
    f.port.status = async () => ({ ...idle, [flag]: true })
    assert.equal((await f.service.wait({ sessionId: 's' })).settleReason, 'pending-user')
    await f.service.close()
  })
}

test('missing session is distinct from idle', async () => {
  const f = fixture()
  f.sessions.resolveHookMemberSessionId = async () => ({ sessionId: 'missing', found: false })
  assert.equal((await f.service.wait({ sessionId: 'missing' })).settleReason, 'session-not-found')
  await f.service.close()
})

test('timeout includes session lookup and drains it before close completes', async () => {
  const f = fixture()
  const lookup = Promise.withResolvers<{ sessionId: string; found: boolean }>()
  f.sessions.resolveHookMemberSessionId = () => lookup.promise
  let routed = false
  f.options.execution.resolve = async () => {
    routed = true
    return f.port
  }
  await assert.rejects(f.service.wait({ sessionId: 's', timeoutMs: 1_000 }), { code: 'TIMEOUT' })
  let closed = false
  const closing = f.service.close().then(() => {
    closed = true
  })
  await Promise.resolve()
  assert.equal(closed, false)
  lookup.resolve({ sessionId: 's', found: true })
  await closing
  assert.equal(routed, false)
})

test('busy polling returns a timeout conclusion within the requested budget', async () => {
  const f = fixture()
  f.port.status = async () => ({ ...idle, running: true })
  const result = await f.service.wait({ sessionId: 's', timeoutMs: 1_000 })
  assert.equal(result.settleReason, 'timeout')
  assert.equal(result.timedOut, true)
  assert.equal(result.observedRunning, true)
  assert.ok(result.waitedMs >= 1_000 && result.waitedMs < 2_500)
  await f.service.close()
})

test('interrupt wakes polling and permits requests after draining; close stays sealed', async () => {
  const f = fixture()
  const entered = Promise.withResolvers<void>()
  f.port.status = async () => {
    entered.resolve()
    return { ...idle, running: true }
  }
  const request = f.service.wait({ sessionId: 's' })
  const rejected = assert.rejects(request, { code: 'CANCELLED' })
  await entered.promise
  await f.service.interrupt()
  await rejected
  f.port.status = async () => idle
  assert.equal((await f.service.status({ sessionId: 's' })).running, false)
  const closing = f.service.close()
  assert.equal(f.service.close(), closing)
  await closing
  await assert.rejects(f.service.status({ sessionId: 's' }), { code: 'UNAVAILABLE' })
})

test('late status result cannot read confirmation after interruption', async () => {
  const f = fixture()
  const entered = Promise.withResolvers<void>()
  const read = Promise.withResolvers<SessionExecutionStatus>()
  f.port.status = () => {
    entered.resolve()
    return read.promise
  }
  let pendingReads = 0
  f.port.pending = async () => {
    pendingReads++
    return { available: false }
  }
  const request = f.service.status({ sessionId: 's' })
  const rejected = assert.rejects(request, { code: 'CANCELLED' })
  await entered.promise
  const stopping = f.service.interrupt()
  await rejected
  await assert.rejects(f.service.status({ sessionId: 's' }), { code: 'UNAVAILABLE' })
  read.resolve({ ...idle, hasPendingConfirmation: true })
  await stopping
  assert.equal(pendingReads, 0)
  await f.service.close()
})

test('authorization is rechecked after an asynchronous session lookup', async () => {
  const f = fixture()
  let authorized = true
  f.sessions.resolveHookMemberSessionId = async () => {
    authorized = false
    return { sessionId: 's', found: true }
  }
  let routed = false
  f.options.execution.resolve = async () => {
    routed = true
    return f.port
  }
  await assert.rejects(
    f.service.wait(
      { sessionId: 's' },
      {
        assertCurrent: () => {
          if (!authorized) throw new Error('revoked')
        },
      }
    ),
    /revoked/
  )
  assert.equal(routed, false)
  await f.service.close()
})
