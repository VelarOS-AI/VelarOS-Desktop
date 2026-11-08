import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'

import type { VelarHookEventInput, VelarHookGuideBubbleResult } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { HookBridge } from '@main/adapters/hooks/HookBridge'
import { VelarHookGuideRelay } from '@main/adapters/hooks/VelarHookGuideRelay'
import { VelarHookRuntime } from '@main/adapters/hooks/VelarHookRuntime'

class Renderer extends EventEmitter {
  private destroyed = false
  constructor(public readonly id: number) {
    super()
  }
  public isDestroyed(): boolean {
    return this.destroyed
  }
  public destroy(): void {
    this.destroyed = true
    this.emit('destroyed')
  }
}

void test('ready waiters share window readiness and release destroyed listeners', async () => {
  const bridge = new HookBridge()
  const renderer = new Renderer(1)
  const first = bridge.waitFor(renderer, 30_000)
  const second = bridge.waitFor(renderer, 30_000)
  bridge.markReady(renderer)
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  bridge.markReady(renderer)
  assert.equal(renderer.listenerCount('destroyed'), 1)
  renderer.destroy()
  assert.equal(await bridge.waitFor(renderer, 1), false)
  assert.equal(renderer.listenerCount('destroyed'), 0)
  bridge.close()
})

void test('readiness cannot be inherited by a different renderer reusing an ID', async () => {
  const bridge = new HookBridge()
  const old = new Renderer(1)
  const replacement = new Renderer(1)
  bridge.markReady(old)
  assert.equal(await bridge.waitFor(replacement, 1), false)
  bridge.markReady(replacement)
  old.destroy()
  assert.equal(await bridge.waitFor(replacement, 1), true)
  bridge.close()
})

void test('cancelling a readiness wait releases its document listeners and preserves other waiters', async () => {
  const bridge = new HookBridge()
  const renderer = new Renderer(1)
  const controller = new AbortController()
  const cancelled = assert.rejects(bridge.waitFor(renderer, 30_000, controller.signal), {
    code: 'CANCELLED',
  })
  const waiting = bridge.waitFor(renderer, 30_000)
  controller.abort(new AppError('CANCELLED', 'source stopped'))
  await cancelled
  assert.equal(renderer.listenerCount('destroyed'), 1)
  bridge.markReady(renderer)
  assert.equal(await waiting, true)
  bridge.close()
  assert.equal(renderer.eventNames().length, 0)
})

void test('an already cancelled signal rejects even when the bridge is already ready', async () => {
  const bridge = new HookBridge()
  const renderer = new Renderer(1)
  const controller = new AbortController()
  bridge.markReady(renderer)
  controller.abort(new AppError('CANCELLED', 'source stopped'))
  await assert.rejects(bridge.waitFor(renderer, 30_000, controller.signal), { code: 'CANCELLED' })
  bridge.close()
  assert.equal(renderer.eventNames().length, 0)
})

for (const replacement of ['navigation', 'crash'] as const) {
  void test(`${replacement} invalidates the document handshake and pending pings`, async () => {
    const bridge = new HookBridge()
    const renderer = new Renderer(1)
    bridge.markReady(renderer)
    renderer.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    renderer.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    assert.equal(await bridge.waitFor(renderer, 1), true)
    const pong = bridge.waitForPong(renderer, 'old-document', 30_000)
    if (replacement === 'navigation')
      renderer.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    else renderer.emit('render-process-gone')
    assert.equal(await pong, false)
    for (const event of ['destroyed', 'render-process-gone', 'did-start-navigation'])
      assert.equal(renderer.listenerCount(event), 0)
    let ready = false
    const waiting = bridge.waitFor(renderer, 30_000).then((value) => {
      ready = value
      return value
    })
    await Promise.resolve()
    assert.equal(ready, false)
    bridge.markReady(renderer)
    assert.equal(await waiting, true)
    bridge.close()
    assert.equal(renderer.eventNames().length, 0)
  })
}

void test('ping response must come from the probed window and nonce cannot replace a waiter', async () => {
  const bridge = new HookBridge()
  const renderer = new Renderer(1)
  let settled = false
  const waiting = bridge.waitForPong(renderer, 'nonce', 30_000).then((value) => {
    settled = true
    return value
  })
  bridge.resolvePong(2, 'nonce')
  await Promise.resolve()
  assert.equal(settled, false)
  assert.throws(() => bridge.waitForPong(renderer, 'nonce', 30_000), { code: 'CONFLICT' })
  bridge.resolvePong(1, 'nonce')
  assert.equal(await waiting, true)
  assert.equal(renderer.listenerCount('destroyed'), 0)
  bridge.close()
})

for (const action of ['reset', 'close', 'destroy'] as const) {
  void test(`${action} settles readiness and ping immediately`, async () => {
    const bridge = new HookBridge()
    const renderer = new Renderer(1)
    const ready = bridge.waitFor(renderer, 30_000)
    const pong = bridge.waitForPong(renderer, 'nonce', 30_000)
    if (action === 'destroy') renderer.destroy()
    else bridge[action]()
    assert.deepEqual(await Promise.all([ready, pong]), [false, false])
    assert.equal(renderer.listenerCount('destroyed'), 0)
    if (action === 'reset') {
      bridge.markReady(renderer)
      assert.equal(await bridge.waitFor(renderer, 1), true)
    }
    bridge.close()
    assert.equal(await bridge.waitForPong(new Renderer(2), 'next', 30_000), false)
    assert.throws(() => bridge.markReady(new Renderer(3)), { code: 'UNAVAILABLE' })
  })
}

void test('timeout releases bridge listeners and can reuse the completed ping nonce', async () => {
  const bridge = new HookBridge()
  const renderer = new Renderer(1)
  assert.equal(await bridge.waitForPong(renderer, 'nonce', 1), false)
  assert.equal(renderer.listenerCount('destroyed'), 0)
  const next = bridge.waitForPong(renderer, 'nonce', 30_000)
  bridge.resolvePong(1, 'nonce')
  assert.equal(await next, true)
  bridge.close()
})

function result(id: string): VelarHookGuideBubbleResult {
  return { bubbleId: id, kind: 'input', text: 'answer' }
}

for (const buffered of [true, false]) {
  void test(`guide result is consumed once (${buffered ? 'buffered' : 'waiting'})`, async () => {
    const guide = new VelarHookGuideRelay()
    guide.register('bubble')
    const waiting = buffered ? undefined : guide.waitForResult('bubble', 30_000)
    assert.equal(guide.submitResult(result('bubble')), true)
    assert.deepEqual(await (waiting ?? guide.waitForResult('bubble', 30_000)), result('bubble'))
    assert.equal(guide.submitResult(result('bubble')), false)
    assert.equal(await guide.waitForResult('bubble', 30_000), null)
    guide.dispose()
  })
}

void test('new guide cancels the old waiter; disposal rejects new work', async () => {
  const guide = new VelarHookGuideRelay()
  guide.register('old')
  const waiting = guide.waitForResult('old', 30_000)
  guide.register('new')
  assert.equal(await waiting, null)
  assert.equal(await guide.waitForResult('old', 30_000), null)
  assert.equal(guide.submitResult(result('old')), false)
  const next = guide.waitForResult('new', 30_000)
  guide.dispose()
  assert.equal(await next, null)
  assert.throws(() => guide.register('later'), { code: 'UNAVAILABLE' })
  await assert.rejects(guide.waitForResult('new', 30_000), { code: 'UNAVAILABLE' })
  assert.equal(guide.submitResult(result('new')), false)
})

void test('event payloads are isolated across caller, listeners and query results', () => {
  const runtime = new VelarHookRuntime({ now: () => 42, createId: () => 'event' })
  const input: VelarHookEventInput = {
    kind: 'execution.state',
    source: 'velar',
    sessionId: 's',
    payload: { nested: { text: 'original' } },
  }
  runtime.subscribe((event) => {
    ;(event.payload.nested as { text: string }).text = 'listener'
  })
  let observed: unknown
  runtime.subscribe((event) => {
    observed = event.payload
  })
  const saved = runtime.recordEvent(input)
  ;(input.payload.nested as { text: string }).text = 'caller'
  ;(saved.payload.nested as { text: string }).text = 'returned'
  assert.deepEqual(observed, { nested: { text: 'original' } })
  const events = runtime.listEvents().events
  assert.deepEqual(events[0]?.payload, { nested: { text: 'original' } })
  ;(events[0]!.payload.nested as { text: string }).text = 'queried'
  assert.deepEqual(runtime.listEvents().events[0]?.payload, { nested: { text: 'original' } })
  const activity = runtime.sessionExecutionActivity('s')
  activity.executionEventCount = 99
  assert.equal(runtime.sessionExecutionActivity('s').executionEventCount, 1)
})

void test('event retention preserves session activity and reports the first available sequence', () => {
  const runtime = new VelarHookRuntime({ retentionLimit: 1 })
  runtime.recordEvent({ kind: 'execution.state', source: 'velar', sessionId: 's', payload: {} })
  runtime.recordEvent({ kind: 'session.saved', source: 'velar', sessionId: 'other', payload: {} })
  assert.equal(runtime.listEvents().droppedBeforeSequence, 2)
  assert.equal(runtime.sessionExecutionActivity('s').executionEventCount, 1)
  const empty = runtime.sessionExecutionActivity('missing')
  empty.executionEventCount = 999
  assert.equal(runtime.sessionExecutionActivity('another').executionEventCount, 0)
})
