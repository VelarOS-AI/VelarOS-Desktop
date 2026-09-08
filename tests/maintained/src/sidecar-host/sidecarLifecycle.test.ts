import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'

import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import { SidecarChannelRouter } from '../../../../src/sidecar-host/SidecarChannelRouter'
import { SidecarTransport } from '../../../../src/sidecar-host/transport'
import { createSidecarShutdown } from '../../../../src/sidecar-host/SidecarShutdown'
import { FakeToken, reserveLoopbackPort } from './sidecarProcessHarness'

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function createRouterFixture() {
  const accepted = deferred()
  const completed = deferred()
  const disposed = deferred()
  const flushed = deferred()
  const saved = deferred()
  const calls: string[] = []
  const router = new SidecarChannelRouter({
    chatExecution: {
      authGate: { assertAuthenticated() {} }, streamTarget: {},
      executionCoordinator: { run: () => completed.promise },
      sessionBridge: {
        submit: () => ({ accepted: accepted.promise, completed: completed.promise }),
        cancel: async () => { calls.push('cancel'); accepted.reject(new Error('cancelled')); return { aborted: true } },
      },
      executionService: { disposeAsync: () => { calls.push('dispose'); return disposed.promise } },
      snapshotStore: { flush: () => { calls.push('flush'); return flushed.promise } },
    },
    configService: { getConfigByKeyPublic: () => ({}) },
    chatStateStore: { saveSession: async () => { calls.push('save'); await saved.promise; return { status: 'committed' } } },
    projectRead: {},
  } as unknown as ConstructorParameters<typeof SidecarChannelRouter>[0])
  return { router, accepted, completed, disposed, flushed, saved, calls }
}

test('sidecar send acknowledges admission rather than launch or execution completion', async () => {
  const fixture = createRouterFixture()
  let settled = false
  const send = fixture.router.dispatch('chat:send', { sessionId: 's', messages: [] }).then(() => { settled = true })
  await TimerScope.sleep(5, { label: 'sidecar.admission' })
  const premature = settled
  fixture.accepted.resolve()
  await send
  fixture.completed.resolve()
  assert.equal(premature, false)
  assert.equal(settled, true)
})

test('transport close waits for an admitted dispatch before closing its response socket', async () => {
  const operation = deferred()
  const entered = deferred()
  const transport = new SidecarTransport({
    environment: { dataRoot: '/unused', host: '127.0.0.1', port: await reserveLoopbackPort(), token: FakeToken },
    router: { dispatch: async () => { entered.resolve(); await operation.promise; return null } } as unknown as ConstructorParameters<typeof SidecarTransport>[0]['router'],
  })
  await transport.listen()
  const responses: string[] = []
  const socket = Object.assign(new EventEmitter(), {
    readyState: 1,
    close() {},
    send(text: string, callback?: () => void) { responses.push(text); callback?.() },
  })
  ;(transport as unknown as { acceptConnection(socket: unknown): void }).acceptConnection(socket)
  socket.emit('message', Buffer.from(JSON.stringify({ velar: 'service-hello', token: FakeToken })))
  let premature = false
  try {
    socket.emit('message', Buffer.from(JSON.stringify({ id: 'pending', channel: 'config:get', payload: 'chat' })))
    await entered.promise
    let closed = false
    const closing = transport.close().then(() => { closed = true })
    await TimerScope.sleep(5, { label: 'sidecar.close' })
    premature = closed
    operation.resolve()
    await closing
    assert.ok(responses.some((text) => JSON.parse(text).id === 'pending'))
  } finally { operation.resolve(); await transport.close() }
  assert.equal(premature, false)
})

test('failed admission rejects the send receipt and shutdown waits for execution and recovery flush', async () => {
  const fixture = createRouterFixture()
  const send = fixture.router.dispatch('chat:send', { sessionId: 's', messages: [] })
  fixture.accepted.reject(new Error('admission refused'))
  await assert.rejects(send, /admission refused/u)
  const shutdown = fixture.router.shutdown()
  assert.equal(fixture.router.shutdown(), shutdown)
  await assert.rejects(fixture.router.dispatch('config:get', 'chat'), /shutting down/u)
  await TimerScope.sleep(5, { label: 'sidecar.shutdown' })
  assert.deepEqual(fixture.calls, ['dispose', 'cancel'])
  fixture.disposed.resolve()
  await TimerScope.sleep(5, { label: 'sidecar.execution-settlement' })
  assert.equal(fixture.calls.includes('flush'), false)
  fixture.completed.resolve()
  await TimerScope.sleep(5, { label: 'sidecar.recovery-flush' })
  assert.equal(fixture.calls.includes('flush'), true)
  let finished = false
  void shutdown.then(() => { finished = true })
  assert.equal(finished, false)
  fixture.flushed.resolve()
  await shutdown
})

test('host shutdown keeps the stream outlet until domain settlement and reports cleanup failure', async () => {
  const domains = deferred()
  const order: string[] = []
  const shutdown = createSidecarShutdown({
    transport: { stopAccepting: () => { order.push('stop') }, close: async () => { order.push('close') } },
    domains: { shutdown: () => { order.push('domains'); return domains.promise } },
    detachPushSink: () => { order.push('detach') },
  })
  const closed = shutdown()
  assert.deepEqual(order, ['stop'])
  await TimerScope.sleep(5, { label: 'sidecar.host-shutdown' })
  assert.deepEqual(order, ['stop', 'domains'])
  domains.reject(new Error('flush failed'))
  await assert.rejects(closed, AggregateError)
  assert.deepEqual(order, ['stop', 'domains', 'detach', 'close'])
})

test('shutdown drains an in-flight session write before the final recovery flush', async () => {
  const fixture = createRouterFixture()
  const save = fixture.router.dispatch('chat:save-session-state', {
    sessionId: 's', snapshot: { version: 1, session: { id: 's', title: 's', activeBranchId: 'main' }, timelines: [] },
  })
  const shutdown = fixture.router.shutdown()
  fixture.disposed.resolve()
  await TimerScope.sleep(5, { label: 'sidecar.storage-drain' })
  assert.deepEqual(fixture.calls, ['save', 'dispose'])
  fixture.saved.resolve()
  await save
  await TimerScope.sleep(5, { label: 'sidecar.storage-committed' })
  assert.equal(fixture.calls.includes('flush'), true)
  fixture.flushed.resolve()
  await shutdown
})
