/**
 * @test-meta
 * title: Kernel Session Lane
 * summary: 主进程 · 智能体：验证内核输入准入、提升和单 session drain 协调。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  InMemoryKernelSessionInputStore,
  type KernelSessionDrainTarget,
  type KernelSessionInputSnapshot,
  KernelSessionRunCoordinator,
  PersistentKernelSessionInputStore,
} from '@velaros/agent-runtime'

type Deferred<T = void> = {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: Deferred<T>['resolve']
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

async function waitEventLoopTurns(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

test('KernelSessionInputStore admits steer and queued input then promotes them deterministically', () => {
  const store = new InMemoryKernelSessionInputStore()

  store.admit({
    id: 'queued-1',
    sessionId: 'session-1',
    role: 'user',
    content: 'first queued prompt',
    delivery: 'queue',
  })
  store.admit({
    id: 'steer-1',
    sessionId: 'session-1',
    role: 'user',
    content: 'mid-turn steering',
    delivery: 'steer',
  })
  store.admit({
    id: 'queued-2',
    sessionId: 'session-1',
    role: 'user',
    content: 'second queued prompt',
    delivery: 'queue',
  })

  assert.deepEqual(
    store.promoteSteers('session-1').map((input) => input.id),
    ['steer-1']
  )
  assert.equal(store.promoteNextQueued('session-1')?.id, 'queued-1')
  assert.equal(store.promoteNextQueued('session-1')?.id, 'queued-2')
  assert.equal(store.promoteNextQueued('session-1'), null)
})

test('KernelSessionInputStore rejects duplicate input ids within a session', () => {
  const store = new InMemoryKernelSessionInputStore()

  store.admit({
    id: 'input-1',
    sessionId: 'session-1',
    role: 'user',
    content: 'first',
    delivery: 'queue',
  })

  assert.throws(
    () =>
      store.admit({
        id: 'input-1',
        sessionId: 'session-1',
        role: 'user',
        content: 'duplicate',
        delivery: 'queue',
      }),
    /already admitted/
  )
})

test('KernelSessionInputStore treats caller input ids as idempotency keys', () => {
  const store = new InMemoryKernelSessionInputStore()

  const first = store.admit({
    id: 'caller-message-1',
    sessionId: 'session-1',
    role: 'user',
    content: 'first',
    delivery: 'queue',
    createdAt: 1,
  })
  const retry = store.admit({
    id: 'caller-message-1',
    sessionId: 'session-1',
    role: 'user',
    content: 'first',
    delivery: 'queue',
    createdAt: 2,
  })

  assert.deepEqual(retry, first)
  assert.deepEqual(
    store.list('session-1').map((input) => input.id),
    ['caller-message-1']
  )

  assert.throws(
    () =>
      store.admit({
        id: 'caller-message-1',
        sessionId: 'session-1',
        role: 'user',
        content: 'different prompt',
        delivery: 'queue',
      }),
    /already admitted/
  )
  assert.throws(
    () =>
      store.admit({
        id: 'caller-message-1',
        sessionId: 'session-2',
        role: 'user',
        content: 'first',
        delivery: 'queue',
      }),
    /already admitted/
  )
})

test('KernelSessionInputStore drops one session and resets its sequence state', () => {
  const store = new InMemoryKernelSessionInputStore()

  store.admit({
    sessionId: 'session-1',
    role: 'user',
    content: 'first',
    delivery: 'queue',
  })
  store.admit({
    sessionId: 'session-1',
    role: 'user',
    content: 'second',
    delivery: 'queue',
  })
  store.admit({
    sessionId: 'session-2',
    role: 'user',
    content: 'other',
    delivery: 'queue',
  })

  assert.equal(store.dropSession('session-1'), 2)
  assert.deepEqual(store.list('session-1'), [])
  assert.equal(store.countPending('session-1'), 0)
  assert.deepEqual(
    store.list('session-2').map((input) => input.content),
    ['other']
  )

  const next = store.admit({
    sessionId: 'session-1',
    role: 'user',
    content: 'fresh',
    delivery: 'queue',
  })
  assert.equal(next.seq, 1)
  assert.equal(next.id, 'session-1:input:1')
})

test('PersistentKernelSessionInputStore reloads admitted state and continues sequence numbers', async () => {
  let snapshot: KernelSessionInputSnapshot = { inputs: [] }
  const createStore = () =>
    new PersistentKernelSessionInputStore({
      loadSnapshot: async () => snapshot,
      saveSnapshot: async (next) => {
        snapshot = next
      },
    })

  const first = createStore()
  await first.admit({
    sessionId: 'session-1',
    role: 'user',
    content: 'first queued prompt',
    delivery: 'queue',
    createdAt: 1,
  })
  await first.admit({
    id: 'steer-1',
    sessionId: 'session-1',
    role: 'user',
    content: 'mid-turn steering',
    delivery: 'steer',
    createdAt: 2,
  })

  const reloaded = createStore()
  assert.deepEqual(
    (await reloaded.list('session-1')).map((input) => ({
      id: input.id,
      seq: input.seq,
      status: input.status,
      delivery: input.delivery,
    })),
    [
      { id: 'session-1:input:1', seq: 1, status: 'admitted', delivery: 'queue' },
      { id: 'steer-1', seq: 2, status: 'admitted', delivery: 'steer' },
    ]
  )

  assert.deepEqual(
    (await reloaded.promoteSteers('session-1')).map((input) => input.id),
    ['steer-1']
  )
  assert.equal((await reloaded.promoteNextQueued('session-1'))?.id, 'session-1:input:1')

  const resumed = createStore()
  assert.deepEqual(
    (await resumed.list('session-1')).map((input) => ({
      id: input.id,
      seq: input.seq,
      status: input.status,
    })),
    [
      { id: 'session-1:input:1', seq: 1, status: 'promoted' },
      { id: 'steer-1', seq: 2, status: 'promoted' },
    ]
  )
  const third = await resumed.admit({
    sessionId: 'session-1',
    role: 'user',
    content: 'third queued prompt',
    delivery: 'queue',
    createdAt: 3,
  })
  assert.equal(third.seq, 3)
  assert.equal(third.id, 'session-1:input:3')
})

test('PersistentKernelSessionInputStore persists dropped session state', async () => {
  let snapshot: KernelSessionInputSnapshot = { inputs: [] }
  const store = new PersistentKernelSessionInputStore({
    loadSnapshot: async () => snapshot,
    saveSnapshot: async (next) => {
      snapshot = next
    },
  })

  await store.admit({
    sessionId: 'session-1',
    role: 'user',
    content: 'first',
    delivery: 'queue',
  })
  await store.admit({
    sessionId: 'session-2',
    role: 'user',
    content: 'other',
    delivery: 'queue',
  })

  assert.equal(await store.dropSession('session-1'), 1)
  assert.deepEqual(snapshot.inputs.map((input) => input.sessionId), ['session-2'])

  const reloaded = new PersistentKernelSessionInputStore({
    loadSnapshot: async () => snapshot,
    saveSnapshot: async (next) => {
      snapshot = next
    },
  })
  assert.deepEqual(await reloaded.list('session-1'), [])

  const fresh = await reloaded.admit({
    sessionId: 'session-1',
    role: 'user',
    content: 'fresh',
    delivery: 'queue',
  })
  assert.equal(fresh.id, 'session-1:input:1')
})

test('KernelSessionRunCoordinator serializes and coalesces wakes per session', async () => {
  const coordinator = new KernelSessionRunCoordinator()
  const events: string[] = []

  const first = coordinator.wake('session-1', async () => {
    events.push('first-start')
    await Promise.resolve()
    events.push('first-end')
  })
  const second = coordinator.wake('session-1', async () => {
    events.push('second')
  })

  await Promise.all([first, second])

  assert.deepEqual(events, ['first-start', 'first-end', 'second'])
})

test('KernelSessionRunCoordinator collapses repeated wakes behind one active drain', async () => {
  const coordinator = new KernelSessionRunCoordinator()
  const releaseFirst = createDeferred()
  const events: string[] = []
  const drain = async (target: KernelSessionDrainTarget) => {
    events.push(`${target.mode}:${target.seq ?? 'none'}`)
    if (events.length === 1) {
      await releaseFirst.promise
    }
  }

  const first = coordinator.wake('session-1', drain, 1)
  await waitEventLoopTurns(1)
  const second = coordinator.wake('session-1', drain, 2)
  const third = coordinator.wake('session-1', drain, 3)

  releaseFirst.resolve()
  await Promise.all([first, second, third])

  assert.deepEqual(events, ['wake:1', 'wake:3'])
})

test('KernelSessionRunCoordinator lets explicit runs dominate pending wakes', async () => {
  const coordinator = new KernelSessionRunCoordinator()
  const releaseFirst = createDeferred()
  const events: string[] = []
  const drain = async (target: KernelSessionDrainTarget) => {
    events.push(`${target.mode}:${target.seq ?? 'none'}`)
    if (events.length === 1) {
      await releaseFirst.promise
    }
  }

  const first = coordinator.wake('session-1', drain, 1)
  await waitEventLoopTurns(1)
  const advisoryWake = coordinator.wake('session-1', drain, 2)
  const explicitRun = coordinator.run('session-1', drain)

  releaseFirst.resolve()
  await Promise.all([first, advisoryWake, explicitRun])

  assert.deepEqual(events, ['wake:1', 'run:none'])
})

test('KernelSessionRunCoordinator interrupt clears pending wakes without blocking later wakes', async () => {
  const coordinator = new KernelSessionRunCoordinator()
  const releaseFirst = createDeferred()
  const events: string[] = []
  const drain = async (target: KernelSessionDrainTarget) => {
    events.push(`${target.mode}:${target.seq ?? 'none'}`)
    if (events.length === 1) {
      await releaseFirst.promise
    }
  }

  const first = coordinator.wake('session-1', drain, 1)
  await waitEventLoopTurns(1)
  const staleWake = coordinator.wake('session-1', drain, 2)
  coordinator.interrupt('session-1')
  releaseFirst.resolve()
  await Promise.all([first, staleWake])
  await coordinator.awaitIdle('session-1')

  const freshWake = coordinator.wake('session-1', drain, 3)
  await freshWake

  assert.deepEqual(events, ['wake:1', 'wake:3'])
})

test('KernelSessionRunCoordinator suppresses stale wakes after an idle interrupt boundary', async () => {
  const coordinator = new KernelSessionRunCoordinator()
  const events: string[] = []
  const drain = async (target: KernelSessionDrainTarget) => {
    events.push(`${target.mode}:${target.seq ?? 'none'}`)
  }

  coordinator.interrupt('session-1', 2)
  await coordinator.wake('session-1', drain, 1)
  await coordinator.awaitIdle('session-1')

  await coordinator.wake('session-1', drain, 3)
  await coordinator.awaitIdle('session-1')

  assert.deepEqual(events, ['wake:3'])
})

test('KernelSessionRunCoordinator preserves a queued wake newer than the interrupt boundary', async () => {
  const coordinator = new KernelSessionRunCoordinator()
  const releaseFirst = createDeferred()
  const events: string[] = []
  const drain = async (target: KernelSessionDrainTarget) => {
    events.push(`${target.mode}:${target.seq ?? 'none'}`)
    if (events.length === 1) {
      await releaseFirst.promise
    }
  }

  const first = coordinator.wake('session-1', drain, 1)
  await waitEventLoopTurns(1)
  const newerWake = coordinator.wake('session-1', drain, 3)
  coordinator.interrupt('session-1', 2)

  releaseFirst.resolve()
  await Promise.all([first, newerWake])
  await coordinator.awaitIdle('session-1')

  assert.deepEqual(events, ['wake:1', 'wake:3'])
})

test('KernelSessionRunCoordinator moves the interrupt boundary forward for repeated interrupts', async () => {
  const coordinator = new KernelSessionRunCoordinator()
  const releaseFirst = createDeferred()
  const events: string[] = []
  const drain = async (target: KernelSessionDrainTarget) => {
    events.push(`${target.mode}:${target.seq ?? 'none'}`)
    if (events.length === 1) {
      await releaseFirst.promise
    }
  }

  const first = coordinator.wake('session-1', drain, 1)
  await waitEventLoopTurns(1)
  const staleAfterSecondInterrupt = coordinator.wake('session-1', drain, 3)
  coordinator.interrupt('session-1', 2)
  coordinator.interrupt('session-1', 4)

  releaseFirst.resolve()
  await Promise.all([first, staleAfterSecondInterrupt])
  await coordinator.awaitIdle('session-1')

  const freshWake = coordinator.wake('session-1', drain, 5)
  await freshWake

  assert.deepEqual(events, ['wake:1', 'wake:5'])
})

test('KernelSessionRunCoordinator rejects explicit runs queued before an interrupt while resolving advisory wakes', async () => {
  const coordinator = new KernelSessionRunCoordinator()
  const releaseFirst = createDeferred()
  const events: string[] = []
  const drain = async (target: KernelSessionDrainTarget) => {
    events.push(`${target.mode}:${target.seq ?? 'none'}`)
    if (events.length === 1) {
      await releaseFirst.promise
    }
  }

  const first = coordinator.wake('session-1', drain, 1)
  await waitEventLoopTurns(1)
  const advisoryWake = coordinator.wake('session-1', drain, 2)
  const explicitRun = coordinator.run('session-1', drain)
  coordinator.interrupt('session-1')

  releaseFirst.resolve()
  await first
  await advisoryWake
  await assert.rejects(explicitRun, /interrupted/u)
  await coordinator.awaitIdle('session-1')

  assert.deepEqual(events, ['wake:1'])
})
