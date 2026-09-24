import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createMainServiceShutdown } from '../../../../../src/main/platform/bootstrap/runtime/Lifecycle'

test('an early service error still drains execution, closes storage, and reports every failure', async () => {
  const calls: string[] = []
  const transport = new Error('transport disconnected')
  const database = new Error('flush rejected')
  const shutdown = createMainServiceShutdown([
    {
      name: 'ingress',
      dispose: () => {
        calls.push('ingress')
        throw transport
      },
    },
    {
      name: 'execution',
      dispose: async () => {
        calls.push('execution')
      },
    },
    {
      name: 'flush',
      dispose: async () => {
        calls.push('flush')
        throw database
      },
    },
    {
      name: 'storage',
      dispose: () => {
        calls.push('storage')
      },
    },
  ])
  await assert.rejects(shutdown(), (error: unknown) => {
    assert.ok(error instanceof AggregateError)
    assert.deepEqual(
      error.errors.map((failure) => failure.cause),
      [transport, database]
    )
    return true
  })
  assert.deepEqual(calls, ['ingress', 'execution', 'flush', 'storage'])
})

test('concurrent and reentrant shutdowns share the real cleanup receipt', async () => {
  let release!: () => void
  const blocked = new Promise<void>((resolve) => {
    release = resolve
  })
  let stopped = 0
  let closed = 0
  let nested: Promise<void> | undefined
  const shutdown = createMainServiceShutdown([
    {
      name: 'execution',
      dispose: async () => {
        stopped++
        nested = shutdown()
        await blocked
      },
    },
    {
      name: 'storage',
      dispose: () => {
        closed++
      },
    },
  ])
  const first = shutdown()
  const second = shutdown()
  assert.equal(first, second)
  await Promise.resolve()
  assert.equal(first, nested)
  assert.equal(stopped, 1)
  assert.equal(closed, 0)
  release()
  await first
  assert.equal(closed, 1)
  assert.equal(shutdown(), first)
})
