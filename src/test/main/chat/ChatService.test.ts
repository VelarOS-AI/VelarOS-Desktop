/**
 * @test-meta
 * title: 聊天服务写入冲刷
 * summary: 主进程 · 聊天：验证退出冲刷会等待聊天服务已启动的异步写入。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { DefaultChatConfig } from '@velaros/core/constants/chat'
import { DefaultSystemConfig } from '@velaros/core/constants/config'
import type { ChatSessionWorkspacePayloadSnapshot } from '@velaros/core/types'

import { ChatService } from '../../../main/chat/Service'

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
  executionCoordinator?: unknown
  workspacePayloadStore?: unknown
  sessionStateStore?: unknown
  configService?: unknown
  serviceOptions?: unknown
}): ChatService {
  return new ChatService(
    {} as any,
    (overrides.executionCoordinator ?? {}) as any,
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
    (overrides.configService ?? {}) as any,
    (overrides.serviceOptions ?? {}) as any
  )
}

test('handleSend starts chat execution without waiting for model stream completion', async () => {
  const coordinatorStarted = createDeferred()
  const releaseCoordinator = createDeferred()
  const service = createChatService({
    executionCoordinator: {
      run: async () => {
        coordinatorStarted.resolve()
        await releaseCoordinator.promise
      },
    },
  })

  const sendPromise = service.handleSend({} as any, {} as any)
  await coordinatorStarted.promise

  const sendStateBeforeCoordinatorRelease = await observeFlushState(sendPromise)
  releaseCoordinator.resolve()
  await sendPromise

  assert.equal(sendStateBeforeCoordinatorRelease, 'resolved')
})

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
  const serviceRef: { current: Nullable<ChatService> } = { current: null }
  const service = createChatService({
    workspacePayloadStore: {
      saveSessionPayloads: async () => {
        firstStarted.resolve()
        await releaseFirst.promise
        void serviceRef.current?.handleSaveSessionState({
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
  serviceRef.current = service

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

test('flushPendingWrites waits for all in-flight writes before rejecting', async () => {
  const failingStarted = createDeferred()
  const slowStarted = createDeferred()
  const failingRelease = createDeferred()
  const slowRelease = createDeferred()
  const expectedError = new Error('first write failed')
  const service = createChatService({
    workspacePayloadStore: {
      saveSessionPayloads: async (session: ChatSessionWorkspacePayloadSnapshot) => {
        if (session.sessionId === 'session-failing-write') {
          failingStarted.resolve()
          await failingRelease.promise
          throw expectedError
        }

        slowStarted.resolve()
        await slowRelease.promise
      },
    },
  })

  const failingSavePromise = service.handlePersistSessionWorkspacePayloads({
    sessions: [createWorkspacePayloadSnapshot('session-failing-write')],
  })
  void failingSavePromise.catch(() => undefined)
  const slowSavePromise = service.handlePersistSessionWorkspacePayloads({
    sessions: [createWorkspacePayloadSnapshot('session-slow-write')],
  })
  await Promise.all([failingStarted.promise, slowStarted.promise])

  const flushPromise = service.flushPendingWrites()
  failingRelease.resolve()
  const flushStateAfterFailure = await observeFlushState(flushPromise)

  slowRelease.resolve()
  await assert.rejects(flushPromise, /first write failed/)
  await assert.rejects(failingSavePromise, /first write failed/)
  await slowSavePromise

  assert.equal(flushStateAfterFailure, 'pending')
})

test('handleTranslateThinking aborts the model stream when translation timeout elapses', async () => {
  let observedAbortSignal: AbortSignal | undefined
  const service = createChatService({
    configService: {
      chatConfig: DefaultChatConfig,
      systemConfig: DefaultSystemConfig,
    },
    serviceOptions: {
      thinkingTranslationTimeoutMs: 5,
      streamText: (args: { abortSignal?: AbortSignal }) => {
        observedAbortSignal = args.abortSignal
        return {
          textStream: (async function* () {
            yield* []
            await new Promise<void>((_resolve, reject) => {
              observedAbortSignal?.addEventListener(
                'abort',
                () => reject(observedAbortSignal?.reason ?? new Error('aborted')),
                { once: true }
              )
            })
          })(),
        }
      },
    },
  })
  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => 'fake-model',
      model: 'fake-model',
      modelRequestOptions: undefined,
    }),
  }

  await assert.rejects(
    () =>
      service.handleTranslateThinking({
        sessionId: 'session-translate-timeout',
        messageId: 'message-translate-timeout',
        blockIndex: 0,
        text: 'thinking text',
        locale: 'zh-CN',
      }),
    /翻译.*超时|timeout/i
  )
  assert.equal(observedAbortSignal?.aborted, true)
})
