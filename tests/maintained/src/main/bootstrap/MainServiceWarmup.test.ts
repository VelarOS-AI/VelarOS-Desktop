import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createMainServiceShutdown } from '../../../../../src/main/platform/bootstrap/runtime/Lifecycle'
import {
  MainServiceWarmup,
  settleMainServiceWarmups,
} from '../../../../../src/main/platform/bootstrap/runtime/Lifecycle'

function deferred() {
  let resolve!: () => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

test('quit during warmup waits for the current owner before disposal and never starts later steps', async () => {
  const startup = new MainServiceWarmup()
  const current = deferred()
  const entered = deferred()
  const calls: string[] = []
  const warmup = startup.run([
    async () => {
      entered.resolve()
      await current.promise
      calls.push('initialized')
    },
    () => {
      calls.push('late-subscribe')
    },
    () => {
      calls.push('late-window')
    },
  ])
  assert.equal(startup.run([]), warmup)
  await entered.promise
  const stopped = startup.stop()
  assert.equal(startup.isStopping, true)
  assert.equal(startup.stop(), stopped)
  const shutdown = createMainServiceShutdown([
    { name: 'warmup', dispose: () => stopped },
    {
      name: 'resources',
      dispose: () => {
        calls.push('disposed')
      },
    },
  ])
  const closing = shutdown()
  await Promise.resolve()
  assert.deepEqual(calls, [])
  current.resolve()
  await closing
  assert.deepEqual(calls, ['initialized', 'disposed'])
})

test('a failed initialization still releases previously created resources without a self wait', async () => {
  const startup = new MainServiceWarmup()
  const current = deferred()
  let disposed = false
  const run = startup.run([() => current.promise])
  const failed = assert.rejects(run, /initialization failed/u)
  current.reject(new Error('initialization failed'))
  await failed
  const shutdown = createMainServiceShutdown([
    { name: 'warmup', dispose: () => startup.stop() },
    {
      name: 'resources',
      dispose: () => {
        disposed = true
      },
    },
  ])
  await shutdown()
  assert.equal(disposed, true)
})

test('quit before ready prevents subsequent warmup admission', async () => {
  const startup = new MainServiceWarmup()
  await startup.stop()
  let started = false
  await startup.run([
    () => {
      started = true
    },
  ])
  assert.equal(started, false)
})

test('one failed parallel warmup cannot release storage while its sibling is still initializing', async () => {
  const startup = new MainServiceWarmup()
  const sibling = deferred()
  const entered = deferred()
  let released = false
  const warmup = startup.run([
    () =>
      settleMainServiceWarmups([
        () => {
          throw new Error('index failed')
        },
        async () => {
          entered.resolve()
          await sibling.promise
        },
      ]),
  ])
  const failed = assert.rejects(warmup, AggregateError)
  await entered.promise
  const closing = startup.stop().then(() => {
    released = true
  })
  await Promise.resolve()
  assert.equal(released, false)
  sibling.resolve()
  await failed
  await closing
  assert.equal(released, true)
})
