import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test, type TestContext } from 'node:test'
import { BrowserPreviewService, type BrowserPreviewServiceOptions } from '@main/platform/application/services/BrowserPreviewService'
import { type BrowserPreviewClient } from '@main/platform/domain/types/BrowserPreviewTypes'
import type { BrowserPagePreviewStreamEvent, BrowserSiteContext } from '@velaros-ai/velaros/browser'

function fixture(t: TestContext) {
  const calls: string[] = []
  const events: BrowserPagePreviewStreamEvent[] = []
  let signal: AbortSignal | undefined
  let emit: ((event: BrowserPagePreviewStreamEvent) => void) | undefined
  let begin = async () => {}
  let end = async () => {}
  let authenticated = true
  const context = { url: 'https://example.com' } as BrowserSiteContext
  const options: BrowserPreviewServiceOptions = {
    createLease: () => ({
      assertCurrent: () => {
        if (!authenticated) throw new Error('revoked')
      },
    }),
    automationMode: () => 'external',
    context: () => context,
    source: {
      async startPreviewFrameStream(sessionId, _context, _options, onEvent, abortSignal) {
        assert.equal(this, options.source)
        calls.push(`start:${sessionId}`)
        signal = abortSignal
        emit = onEvent
        await begin()
      },
      async stopPreviewFrameStream(sessionId) {
        assert.equal(this, options.source)
        calls.push(`stop:${sessionId}`)
        await end()
      },
    },
  }
  const service = new BrowserPreviewService(options)
  t.after(() => service.close())
  function client(id = 1) {
    const emitter = new EventEmitter()
    let destroyed = false
    const owner: BrowserPreviewClient = {
      id,
      isDestroyed: () => destroyed,
      onDestroyed: (listener) => {
        emitter.once('destroyed', listener)
        return () => {
          emitter.off('destroyed', listener)
        }
      },
      send: (event) => {
        events.push(event)
      },
    }
    return {
      owner,
      emitter,
      destroy: () => {
        destroyed = true
        emitter.emit('destroyed')
      },
    }
  }
  return {
    service,
    calls,
    events,
    options,
    client,
    setBegin: (fn: typeof begin) => {
      begin = fn
    },
    setEnd: (fn: typeof end) => {
      end = fn
    },
    revoke: () => {
      authenticated = false
    },
    emit: (event: BrowserPagePreviewStreamEvent) => emit?.(event),
    signal: () => signal,
  }
}

const request = { sessionId: 'session' }
const frame: BrowserPagePreviewStreamEvent = {
  kind: 'frame',
  frame: {
    dataUrl: 'data:image/jpeg;base64,AA==',
    width: 1,
    height: 1,
    url: 'https://example.com',
    title: null,
    capturedAt: 1,
  },
}

test('preview forwards frames and releases the exact stream and listener once', async (t) => {
  const f = fixture(t),
    client = f.client()
  await f.service.start(client.owner, request)
  f.emit(frame)
  assert.deepEqual(f.events, [frame])
  const stopped = f.service.stop(1)
  assert.equal(f.service.stop(1), stopped)
  await stopped
  assert.deepEqual(f.calls, ['start:session', 'stop:session'])
  assert.equal(client.emitter.listenerCount('destroyed'), 0)
  f.emit(frame)
  assert.equal(f.events.length, 1)
})

test('window destruction during startup waits for the late stream and stops it', async (t) => {
  const f = fixture(t),
    client = f.client(),
    entered = Promise.withResolvers<void>(),
    delayed = Promise.withResolvers<void>()
  f.setBegin(async () => {
    entered.resolve()
    await delayed.promise
  })
  const start = f.service.start(client.owner, request)
  const rejected = assert.rejects(start, /stopped/)
  await entered.promise
  client.destroy()
  assert.equal(f.signal()?.aborted, true)
  const stopped = f.service.stop(1)
  let complete = false
  void stopped.then(() => {
    complete = true
  })
  await Promise.resolve()
  assert.equal(complete, false)
  f.emit(frame)
  assert.equal(f.events.length, 0)
  delayed.resolve()
  await Promise.all([stopped, rejected])
  assert.deepEqual(f.calls, ['start:session', 'stop:session'])
})

test('same-window replacement waits for both pending startup and old cleanup', async (t) => {
  const f = fixture(t),
    client = f.client(),
    entered = Promise.withResolvers<void>(),
    delayed = Promise.withResolvers<void>(),
    stopped = Promise.withResolvers<void>(),
    released = Promise.withResolvers<void>()
  f.setBegin(async () => {
    entered.resolve()
    await delayed.promise
  })
  f.setEnd(async () => {
    stopped.resolve()
    await released.promise
  })
  const first = assert.rejects(f.service.start(client.owner, request), /stopped/)
  await entered.promise
  const second = f.service.start(client.owner, { sessionId: 'next' })
  delayed.resolve()
  await stopped.promise
  assert.deepEqual(f.calls, ['start:session', 'stop:session'])
  released.resolve()
  await Promise.all([first, second])
  assert.deepEqual(f.calls, ['start:session', 'stop:session', 'start:next'])
  assert.equal(client.emitter.listenerCount('destroyed'), 1)
})

test('another window cannot replace or stop the current browser subscriber', async (t) => {
  const f = fixture(t)
  await f.service.start(f.client(1).owner, request)
  await assert.rejects(f.service.start(f.client(2).owner, request), /already has/)
  assert.deepEqual(f.calls, ['start:session'])
  f.emit(frame)
  assert.equal(f.events.length, 1)
})

test('failed startup releases ownership so another subscriber can retry', async (t) => {
  const f = fixture(t),
    client = f.client()
  f.setBegin(async () => {
    throw new Error('not ready')
  })
  await assert.rejects(f.service.start(client.owner, request), /not ready/)
  assert.equal(client.emitter.listenerCount('destroyed'), 0)
  f.setBegin(async () => {})
  await f.service.start(f.client(2).owner, request)
  assert.deepEqual(f.calls, ['start:session', 'start:session'])
})

test('revoked authorization after startup closes the late source', async (t) => {
  const f = fixture(t)
  f.setBegin(async () => {
    f.revoke()
  })
  await assert.rejects(f.service.start(f.client().owner, request), /revoked/)
  assert.deepEqual(f.calls, ['start:session', 'stop:session'])
})

test('interrupt drains pending startup, seals admission, and allows a later run', async (t) => {
  const f = fixture(t),
    entered = Promise.withResolvers<void>(),
    delayed = Promise.withResolvers<void>()
  f.setBegin(async () => {
    entered.resolve()
    await delayed.promise
  })
  const start = assert.rejects(f.service.start(f.client().owner, request), /stopped/)
  await entered.promise
  const interrupted = f.service.interrupt()
  assert.equal(f.service.interrupt(), interrupted)
  await assert.rejects(f.service.start(f.client(2).owner, request), /stopping/)
  delayed.resolve()
  await Promise.all([interrupted, start])
  await f.service.start(f.client(2).owner, request)
})

test('close is permanent and shares the pending interrupt receipt', async (t) => {
  const f = fixture(t),
    delayed = Promise.withResolvers<void>()
  await f.service.start(f.client().owner, request)
  f.setEnd(() => delayed.promise)
  const interrupted = f.service.interrupt(),
    closed = f.service.close()
  assert.equal(f.service.close(), closed)
  assert.equal(f.service.interrupt(), closed)
  delayed.resolve()
  await Promise.all([interrupted, closed])
  await assert.rejects(f.service.start(f.client(2).owner, request), /stopping/)
})

test('interrupt waits for every subscriber when one cleanup fails', async (t) => {
  const f = fixture(t),
    delayed = Promise.withResolvers<void>()
  await f.service.start(f.client().owner, request)
  await f.service.start(f.client(2).owner, { sessionId: 'other' })
  let count = 0
  f.setEnd(async () => {
    if (++count === 1) throw new Error('stop failed')
    await delayed.promise
  })
  const interrupted = f.service.interrupt()
  const rejected = assert.rejects(interrupted, AggregateError)
  await Promise.resolve()
  delayed.resolve()
  await rejected
  assert.deepEqual(f.calls.slice(2), ['stop:session', 'stop:other'])
})

test('availability distinguishes configuration failure from a page still opening', async (t) => {
  const f = fixture(t),
    client = f.client()
  f.options.automationMode = () => 'embedded'
  assert.equal(f.service.describe().reason, 'not-external-mode')
  await assert.rejects(f.service.start(client.owner, request), { code: 'UNAVAILABLE' })
  f.options.automationMode = () => 'external'
  f.options.context = () => null
  await assert.rejects(f.service.start(client.owner, request), { code: 'NOT_FOUND' })
  f.options.source = {}
  assert.equal(f.service.describe().reason, 'no-frame-port')
  await assert.rejects(f.service.start(client.owner, request), { code: 'UNAVAILABLE' })
  assert.deepEqual(f.calls, [])
  assert.equal(client.emitter.listenerCount('destroyed'), 0)
})
