import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createAccountRuntime } from '../../../../../src/main/platform/application/runtime/AccountRuntime'
import { createSessionAccess } from '../../../../../src/main/platform/application/runtime/SessionAccess'
import type { AccountRuntimeOptions } from '../../../../../src/main/platform/application/runtime/AccountRuntime'

void test('interrupts authenticated work synchronously before completing session lock cleanup', async (t) => {
  const calls: string[] = []
  let finishCleanup!: () => void
  const cleanup = new Promise<void>((resolve) => {
    finishCleanup = resolve
  })
  let deferCleanup = false
  const access = createSessionAccess()
  const controller = createAccountRuntime({
    access,
    ingress: {
      start: async () => ({
        url: 'http://127.0.0.1:43119',
        host: '127.0.0.1',
        port: 43119,
      }),
      revokeAuthenticatedConnections: () => calls.push('hooks:revoke'),
      stop: async () => {
        calls.push('hooks:stop')
      },
    },
    interrupt: [
      () => {
        calls.push('execution:abort')
      },
      () => {
        calls.push('session:locked')
        return deferCleanup ? cleanup : undefined
      },
    ],
    refreshSession: async () => undefined,
    onAccountReady: () => undefined,
  })
  t.after(() => controller.disposeAsync())

  await controller.start()
  access.setAuthenticated(true)
  await controller.waitForIdle()
  calls.length = 0
  deferCleanup = true

  access.setAuthenticated(false)

  assert.deepEqual(calls, ['hooks:revoke', 'execution:abort', 'session:locked'])

  let lockCompleted = false
  const lockTransition = access.waitForTransition().then(() => {
    lockCompleted = true
  })
  await Promise.resolve()
  assert.equal(lockCompleted, false)
  finishCleanup()
  await lockTransition
  assert.equal(lockCompleted, true)

  await controller.disposeAsync()
})

function fixture(overrides: Partial<AccountRuntimeOptions> = {}) {
  const calls: string[] = []
  const errors: unknown[] = []
  const access = createSessionAccess()
  const runtime = createAccountRuntime({
    access,
    ingress: {
      start: async () => {
        calls.push('ingress:start')
      },
      revokeAuthenticatedConnections: () => {
        calls.push('revoke')
      },
      stop: async () => {
        calls.push('ingress:stop')
      },
    },
    interrupt: [
      () => {
        calls.push('interrupt')
      },
    ],
    refreshSession: async () => {
      calls.push('refresh')
    },
    onAccountReady: () => {
      calls.push('ready')
    },
    onError: (error) => {
      errors.push(error)
    },
    ...overrides,
  })
  return { access, runtime, calls, errors }
}

test('only the latest login can announce readiness after delayed ingress startup', async (t) => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let stopped = 0
  const f = fixture({
    ingress: {
      start: () => {
        entered.resolve()
        return release.promise
      },
      revokeAuthenticatedConnections: () => undefined,
      stop: async () => {
        stopped++
      },
    },
  })
  t.after(async () => {
    release.resolve()
    await f.runtime.disposeAsync()
  })
  const started = f.runtime.start()
  assert.equal(f.runtime.start(), started)
  await entered.promise
  f.access.setAuthenticated(true)
  f.access.setAuthenticated(false)
  f.access.setAuthenticated(true)
  assert.equal(f.calls.filter((call) => call === 'interrupt').length, 2)
  release.resolve()
  await started
  await f.access.waitForTransition()
  // 当前登录转换与首次账号刷新各通知一次；过期转换不会通知。
  assert.equal(f.calls.filter((call) => call === 'ready').length, 2)
  await f.runtime.disposeAsync()
  assert.equal(stopped, 1)
})

test('shutdown waits for ingress startup and prevents every later restart', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let stopped = 0
  const f = fixture({
    ingress: {
      start: () => {
        entered.resolve()
        return release.promise
      },
      revokeAuthenticatedConnections: () => undefined,
      stop: async () => {
        stopped++
      },
    },
  })
  const started = f.runtime.start()
  await entered.promise
  const closed = f.runtime.disposeAsync()
  assert.equal(f.runtime.disposeAsync(), closed)
  f.access.setAuthenticated(true)
  assert.equal(stopped, 0)
  release.resolve()
  await Promise.all([started, closed])
  await f.runtime.start()
  assert.equal(stopped, 1)
  assert.equal(f.calls.includes('ready'), false)
  assert.equal(f.calls.includes('refresh'), false)
})

test('one broken cancellation does not block other resources or ingress shutdown', async () => {
  const failure = new Error('cancel failed')
  let interrupted = 0
  const f = fixture({
    interrupt: [
      () => {
        throw failure
      },
      async () => {
        interrupted++
      },
    ],
  })
  await f.runtime.start()
  assert.equal(interrupted, 1)
  assert.equal(f.errors.length, 1)
  const closed = f.runtime.disposeAsync()
  await assert.rejects(closed, (error: AggregateError) => {
    assert.equal(error.errors[0].errors[0], failure)
    return true
  })
  assert.equal(interrupted, 2)
  assert.equal(f.calls.filter((call) => call === 'ingress:stop').length, 1)
  assert.equal(f.runtime.disposeAsync(), closed)
})

test('shutdown includes pending account refresh without notifying readiness afterward', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const f = fixture({
    refreshSession: () => {
      entered.resolve()
      return release.promise
    },
  })
  await f.runtime.start()
  await entered.promise
  const closed = f.runtime.disposeAsync()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(f.calls.includes('ingress:stop'), false)
  release.resolve()
  await closed
  assert.equal(f.calls.includes('ready'), false)
  assert.equal(f.calls.includes('ingress:stop'), true)
})

test('heartbeat is owned once, avoids overlapping refreshes and stays stopped after disposal', async (t) => {
  const nativeInterval = globalThis.setInterval
  let tick: (() => void) | undefined
  let registrations = 0
  globalThis.setInterval = Object.assign(
    (callback: Parameters<typeof nativeInterval>[0], delay?: number) => {
      registrations++
      tick = () => callback()
      return nativeInterval(callback, delay)
    },
    nativeInterval
  )
  const release = Promise.withResolvers<void>()
  let refreshes = 0
  const f = fixture({
    refreshSession: () => {
      refreshes++
      return release.promise
    },
  })
  t.after(async () => {
    release.resolve()
    await f.runtime.disposeAsync()
    globalThis.setInterval = nativeInterval
  })
  await f.runtime.start()
  await f.runtime.start()
  assert.equal(registrations, 1)
  assert.equal(refreshes, 1)
  tick?.()
  tick?.()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(refreshes, 1)
  release.resolve()
  await new Promise<void>((resolve) => setImmediate(resolve))
  tick?.()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(refreshes, 2)
  await f.runtime.disposeAsync()
  tick?.()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(refreshes, 2)
})
