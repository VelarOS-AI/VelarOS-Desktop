import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ProductAnalyticsConsent, type ProductAnalyticsConsentOptions } from '@main/platform/application/state/ProductAnalyticsConsent'
import { type ProductAnalyticsConsentState } from '@main/platform/domain/types/AnalyticsTypes'

function harness(
  record: ProductAnalyticsConsentOptions['recordConsent'] = async () => {},
  releaseSubscription: () => void = () => {}
) {
  let state: ProductAnalyticsConsentState = {
    productAnalyticsEnabled: true,
    productAnalyticsNoticeRequired: false,
    productAnalyticsNoticeResolved: false,
    productAnalyticsConsentDecision: 'unresolved',
    productAnalyticsConsentReceiptRecorded: false,
  }
  const listeners = new Set<() => void>()
  const ticks = new Set<() => void>()
  const decisions: string[] = []
  let writes = 0
  let flushes = 0
  const change = (patch: Partial<ProductAnalyticsConsentState>): void => {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener()
  }
  const service = new ProductAnalyticsConsent({
    readState: () => state,
    updateState: (patch) => {
      writes++
      change(patch)
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        releaseSubscription()
      }
    },
    recordConsent: (decision, signal) => {
      decisions.push(decision)
      return record(decision, signal)
    },
    flushAnalytics: async () => {
      flushes++
    },
    timerHost: {
      setInterval: (callback, delay) => {
        assert.equal(delay, 600_000)
        ticks.add(callback)
        return callback
      },
      clearInterval: (handle) => {
        ticks.delete(handle as () => void)
      },
    },
  })
  return {
    service,
    change,
    listeners,
    ticks,
    decisions,
    get state() {
      return state
    },
    get writes() {
      return writes
    },
    get flushes() {
      return flushes
    },
    choose: (decision: 'allowed' | 'declined') =>
      change({
        productAnalyticsNoticeResolved: true,
        productAnalyticsConsentDecision: decision,
        productAnalyticsConsentReceiptRecorded: false,
      }),
  }
}

void test('starts once, records the current decision and keeps notice and readiness reactive', async () => {
  const h = harness()
  assert.equal(h.listeners.size, 0)
  assert.equal(h.ticks.size, 0)
  h.service.start()
  h.service.start()
  await h.service.synchronize()
  assert.equal(h.listeners.size, 1)
  assert.equal(h.ticks.size, 1)
  assert.deepEqual(h.decisions, [])
  h.service.requireNotice()
  h.service.requireNotice()
  assert.equal(h.writes, 1)
  h.choose('allowed')
  await h.service.synchronize()
  assert.deepEqual(h.decisions, ['allowed'])
  assert.equal(h.state.productAnalyticsConsentReceiptRecorded, true)
  assert.equal(h.flushes, 1)
  assert.equal(h.service.isReady(), true)
  h.change({ productAnalyticsEnabled: false })
  assert.equal(h.service.isReady(), false)
  assert.equal(h.service.isEnabled(), false)
  await h.service.dispose()
})

void test('concurrent calls share the receipt before the Cloud port is invoked', async () => {
  const pending = Promise.withResolvers<void>()
  const h = harness(() => pending.promise)
  h.choose('declined')
  h.service.start()
  const first = h.service.synchronize()
  assert.equal(h.service.synchronize(), first)
  assert.deepEqual(h.decisions, [])
  await Promise.resolve()
  assert.deepEqual(h.decisions, ['declined'])
  pending.resolve()
  await first
  assert.equal(h.flushes, 0)
  assert.equal(h.state.productAnalyticsConsentReceiptRecorded, true)
  await h.service.dispose()
})

void test('a failed request stays pending until the next retry without a tight retry loop', async () => {
  let failing = true
  const h = harness(async () => {
    if (failing) throw new Error('offline')
  })
  h.choose('allowed')
  h.service.start()
  await h.service.synchronize()
  assert.deepEqual(h.decisions, ['allowed'])
  assert.equal(h.state.productAnalyticsConsentReceiptRecorded, false)
  failing = false
  for (const tick of h.ticks) tick()
  await h.service.synchronize()
  assert.deepEqual(h.decisions, ['allowed', 'allowed'])
  assert.equal(h.flushes, 1)
  await h.service.dispose()
  assert.equal(h.ticks.size, 0)
})

void test('allow, decline, allow changes cannot accept a receipt from the previous generation', async () => {
  const pending = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let calls = 0
  const h = harness(() => pending[calls++]!.promise)
  h.choose('allowed')
  h.service.start()
  const completed = h.service.synchronize()
  await Promise.resolve()
  h.choose('declined')
  h.choose('allowed')
  pending[0]!.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(h.decisions, ['allowed', 'allowed'])
  assert.equal(h.state.productAnalyticsConsentReceiptRecorded, false)
  assert.equal(h.writes, 0)
  pending[1]!.resolve()
  await completed
  assert.equal(h.flushes, 1)
  assert.equal(h.state.productAnalyticsConsentReceiptRecorded, true)
  await h.service.dispose()
})

void test('a choice changed during receipt notification is recorded before any analytics flush', async () => {
  const h = harness()
  h.listeners.add(() => {
    if (
      h.state.productAnalyticsConsentDecision === 'allowed' &&
      h.state.productAnalyticsConsentReceiptRecorded
    ) {
      h.choose('declined')
    }
  })
  h.choose('allowed')
  h.service.start()
  await h.service.synchronize()
  assert.deepEqual(h.decisions, ['allowed', 'declined'])
  assert.equal(h.flushes, 0)
  assert.equal(h.state.productAnalyticsConsentReceiptRecorded, true)
  await h.service.dispose()
})

void test('shutdown unsubscribes, cancels and waits for the real request without accepting late results', async () => {
  const pending = Promise.withResolvers<void>()
  let signal: AbortSignal | undefined
  let reentered: Promise<void> | undefined
  const h = harness((_decision, current) => {
    signal = current
    current.addEventListener(
      'abort',
      () => {
        reentered = h.service.dispose()
      },
      { once: true }
    )
    return pending.promise
  })
  h.choose('allowed')
  h.service.start()
  await Promise.resolve()
  const completion = h.service.dispose()
  assert.equal(reentered, completion)
  assert.equal(h.service.dispose(), completion)
  assert.equal(signal?.aborted, true)
  assert.equal(h.listeners.size, 0)
  assert.equal(h.ticks.size, 0)
  let settled = false
  void completion.then(() => {
    settled = true
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(settled, false)
  h.choose('declined')
  h.service.start()
  h.service.requireNotice()
  await h.service.synchronize()
  pending.resolve()
  await completion
  assert.equal(h.writes, 0)
  assert.equal(h.flushes, 0)
  assert.deepEqual(h.decisions, ['allowed'])
})

void test('closing an unstarted service prevents later subscriptions and requests', async () => {
  const h = harness()
  await h.service.dispose()
  h.choose('allowed')
  h.service.start()
  await h.service.synchronize()
  assert.equal(h.listeners.size, 0)
  assert.equal(h.ticks.size, 0)
  assert.deepEqual(h.decisions, [])
})

void test('a subscription cleanup failure still cancels and waits for the in-flight request', async () => {
  const pending = Promise.withResolvers<void>()
  const failure = new Error('subscription cleanup failed')
  let signal: AbortSignal | undefined
  const h = harness(
    (_decision, current) => {
      signal = current
      return pending.promise
    },
    () => {
      throw failure
    }
  )
  h.choose('allowed')
  h.service.start()
  await Promise.resolve()
  const closed = h.service.dispose()
  const rejected = assert.rejects(
    closed,
    (error) => error instanceof AggregateError && error.errors[0] === failure
  )
  assert.equal(signal?.aborted, true)
  assert.equal(h.listeners.size, 0)
  assert.equal(h.ticks.size, 0)
  pending.resolve()
  await rejected
  assert.equal(h.writes, 0)
})
