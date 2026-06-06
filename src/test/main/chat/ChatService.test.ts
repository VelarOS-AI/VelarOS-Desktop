/**
 * @test-meta
 * title: 聊天服务写入冲刷
 * summary: 主进程 · 聊天：验证退出冲刷会等待聊天服务已启动的异步写入。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ChatService } from '../../../main/chat/Service'
import type { ChatSessionWorkspacePayloadSnapshot } from '../../../shared/types'

type Deferred<T = void> = {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: Deferred<T>['resolve']
  let reject!: Deferred<T>['reject']
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, resolve, reject }
}

async function waitEventLoopTurns(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

async function observeFlushState(
  flushPromise: Promise<void>
): Promise<'pending' | 'resolved' | 'rejected'> {
  return Promise.race([
    flushPromise.then(
      () => 'resolved' as const,
      () => 'rejected' as const
    ),
    waitEventLoopTurns(3).then(() => 'pending' as const),
  ])
}

function createWorkspacePayloadSnapshot(
  sessionId: string
): ChatSessionWorkspacePayloadSnapshot {
  return {
    sessionId,
    userMessages: {},
    assistantMessages: {},
    toolResults: {},
  }
}

function createChatService(overrides: {
  workspacePayloadStore?: unknown
  sessionStateStore?: unknown
}): ChatService {
  return new ChatService(
    {} as any,
    {} as any,
    {
      saveSessionPayloads: async () => undefined,
      saveSessionPayloadsSync: () => undefined,
      loadSessionPayloads: async (sessionId: string) =>
        createWorkspacePayloadSnapshot(sessionId),
      ...((overrides.workspacePayloadStore ?? {}) as object),
    } as any,
    {
      saveSession: async () => undefined,
      saveSessionSync: () => undefined,
      loadAllSessions: async () => [],
      loadOlderMessages: async () => ({ messages: [], hasMore: false }),
      ...((overrides.sessionStateStore ?? {}) as object),
    } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  )
}

test('flushPendingWrites waits for an in-flight workspace payload save', async () => {
  const started = createDeferred()
  const release = createDeferred()
  const service = createChatService({
    workspacePayloadStore: {
      saveSessionPayloads: async () => {
        started.resolve()
        await release.promise
      },
    },
  })

  const savePromise = service.handlePersistSessionWorkspacePayloads({
    sessions: [createWorkspacePayloadSnapshot('session-payload')],
  })
  await started.promise

  const flushPromise = service.flushPendingWrites()
  const flushStateBeforeRelease = await observeFlushState(flushPromise)

  release.resolve()
  await Promise.all([savePromise, flushPromise])

  assert.equal(flushStateBeforeRelease, 'pending')
})

test('flushPendingWrites waits for an in-flight session state save', async () => {
  const started = createDeferred()
  const release = createDeferred()
  const service = createChatService({
    sessionStateStore: {
      saveSession: async () => {
        started.resolve()
        await release.promise
      },
    },
  })

  const savePromise = service.handleSaveSessionState({
    sessionId: 'session-state',
    data: '{"id":"session-state"}',
  })
  await started.promise

  const flushPromise = service.flushPendingWrites()
  const flushStateBeforeRelease = await observeFlushState(flushPromise)

  release.resolve()
  await Promise.all([savePromise, flushPromise])

  assert.equal(flushStateBeforeRelease, 'pending')
})

test('flushPendingWrites waits for writes registered while flushing', async () => {
  const firstStarted = createDeferred()
  const releaseFirst = createDeferred()
  const secondStarted = createDeferred()
  const releaseSecond = createDeferred()
  let service!: ChatService
  service = createChatService({
    workspacePayloadStore: {
      saveSessionPayloads: async () => {
        firstStarted.resolve()
        await releaseFirst.promise
        void service.handleSaveSessionState({
          sessionId: 'session-state-during-flush',
          data: '{"id":"session-state-during-flush"}',
        })
      },
    },
    sessionStateStore: {
      saveSession: async () => {
        secondStarted.resolve()
        await releaseSecond.promise
      },
    },
  })

  const savePromise = service.handlePersistSessionWorkspacePayloads({
    sessions: [createWorkspacePayloadSnapshot('session-payload-during-flush')],
  })
  await firstStarted.promise

  const flushPromise = service.flushPendingWrites()
  releaseFirst.resolve()
  await Promise.all([savePromise, secondStarted.promise])

  const flushStateBeforeSecondRelease = await observeFlushState(flushPromise)
  releaseSecond.resolve()
  await flushPromise

  assert.equal(flushStateBeforeSecondRelease, 'pending')
})

test('flushPendingWrites rejects when an in-flight async write rejects', async () => {
  const started = createDeferred()
  const failure = createDeferred()
  const expectedError = new Error('payload write failed')
  const service = createChatService({
    workspacePayloadStore: {
      saveSessionPayloads: async () => {
        started.resolve()
        await failure.promise
      },
    },
  })

  const savePromise = service.handlePersistSessionWorkspacePayloads({
    sessions: [createWorkspacePayloadSnapshot('session-reject')],
  })
  void savePromise.catch(() => undefined)
  await started.promise

  const flushPromise = service.flushPendingWrites()
  failure.reject(expectedError)

  await assert.rejects(flushPromise, /payload write failed/)
  await assert.rejects(savePromise, /payload write failed/)
})
