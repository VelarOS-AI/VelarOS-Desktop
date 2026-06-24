/**
 * @test-meta
 * title: 聊天服务写入冲刷
 * summary: 主进程 · 聊天：验证退出冲刷会等待聊天服务已启动的异步写入。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  InMemoryKernelSessionInputStore,
  KernelBackgroundJobManager,
} from '@velaros/agent-runtime'
import { DefaultChatConfig } from '@velaros/core/constants/chat'
import { DefaultSystemConfig } from '@velaros/core/constants/config'
import type { ChatSessionWorkspacePayloadSnapshot } from '@velaros/core/types'

import { ChatKernelSessionBridge } from '../../../main/chat/KernelSessionBridge'
import { ChatService } from '../../../main/chat/Service'
import { VelarHookRuntime } from '../../../main/hooks/VelarHookRuntime'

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
  executionService?: unknown
  executionCoordinator?: unknown
  workspacePayloadStore?: unknown
  sessionStateStore?: unknown
  configService?: unknown
  serviceOptions?: unknown
}): ChatService {
  return new ChatService(
    (overrides.executionService ?? {}) as any,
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

function createKernelSessionBridge(overrides: {
  inputStore?: InMemoryKernelSessionInputStore
  executionService?: unknown
  executionCoordinator?: unknown
}): ChatKernelSessionBridge {
  return new ChatKernelSessionBridge({
    inputStore: overrides.inputStore,
    executionService: (overrides.executionService ?? {
      abortSourceSession: () => false,
    }) as any,
    executionCoordinator: (overrides.executionCoordinator ?? {
      run: async () => undefined,
    }) as any,
  })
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

test('handleSend admits the latest user message into the kernel input store', async () => {
  const kernelInputStore = new InMemoryKernelSessionInputStore()
  const executionCoordinator = {
    run: async () => undefined,
  }
  const service = createChatService({
    executionCoordinator,
    serviceOptions: {
      kernelSessionBridge: createKernelSessionBridge({
        inputStore: kernelInputStore,
        executionCoordinator,
      }),
    },
  })

  await service.handleSend({} as any, {
    sessionId: 'session-kernel-input',
    messages: [
      { role: 'assistant', textBlocks: ['old'], toolCalls: [] },
      {
        messageId: 'message-1',
        role: 'user',
        textBlocks: ['hello', 'world'],
        toolCalls: [],
      },
    ],
  } as any)

  const admitted = kernelInputStore.list('session-kernel-input')

  assert.equal(admitted.length, 1)
  assert.equal(admitted[0]?.id, 'message-1')
  assert.equal(admitted[0]?.content, 'hello\nworld')
  assert.equal(admitted[0]?.delivery, 'queue')
})

test('handleSend injects notes from the shared background job manager', async () => {
  const backgroundJobManager = new KernelBackgroundJobManager()
  const job = backgroundJobManager.start({
    sessionId: 'session-service-background',
    kind: 'sub-agent',
    label: 'Background scan',
  })
  backgroundJobManager.complete(job.id, { result: 'scan done' })
  const executionStarted = createDeferred()
  const followUps: unknown[] = []
  const service = createChatService({
    executionCoordinator: {
      run: async (_window: unknown, _payload: unknown, options: any) => {
        followUps.push(...(options?.internalFollowUps ?? []))
        executionStarted.resolve()
      },
    },
    serviceOptions: {
      backgroundJobManager,
    },
  })

  await service.handleSend({} as any, {
    sessionId: 'session-service-background',
    messages: [
      {
        messageId: 'message-background',
        role: 'user',
        textBlocks: ['continue'],
        toolCalls: [],
      },
    ],
  } as any)
  await executionStarted.promise

  assert.equal(followUps.length, 1)
  assert.match(JSON.stringify(followUps[0]), /Background scan/)
  assert.match(JSON.stringify(followUps[0]), /scan done/)
  assert.equal(backgroundJobManager.drainCompletedNote('session-service-background'), null)
})

test('handleSend drains sends for the same session through the kernel lane', async () => {
  const firstStarted = createDeferred()
  const firstRelease = createDeferred()
  const secondStarted = createDeferred()
  const starts: string[] = []
  const service = createChatService({
    executionCoordinator: {
      run: async (_window: unknown, payload: { sessionId: string; messages: Array<{ messageId?: string }> }) => {
        starts.push(payload.messages[0]?.messageId ?? 'unknown')
        if (starts.length === 1) {
          firstStarted.resolve()
          await firstRelease.promise
          return
        }
        secondStarted.resolve()
      },
    },
  })

  await service.handleSend({} as any, {
    sessionId: 'session-lane',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['first'], toolCalls: [] }],
  } as any)
  await service.handleSend({} as any, {
    sessionId: 'session-lane',
    messages: [{ messageId: 'message-2', role: 'user', textBlocks: ['second'], toolCalls: [] }],
  } as any)
  await firstStarted.promise

  assert.deepEqual(starts, ['message-1'])

  firstRelease.resolve()
  await secondStarted.promise

  assert.deepEqual(starts, ['message-1', 'message-2'])
})

test('handleAbort clears queued kernel lane sends for the session', async () => {
  const firstStarted = createDeferred()
  const firstRelease = createDeferred()
  const secondStarted = createDeferred()
  const aborts: string[] = []
  const starts: string[] = []
  const service = createChatService({
    executionService: {
      abortSourceSession: (sessionId: string) => {
        aborts.push(sessionId)
        return true
      },
    },
    executionCoordinator: {
      run: async (_window: unknown, payload: { messages: Array<{ messageId?: string }> }) => {
        starts.push(payload.messages[0]?.messageId ?? 'unknown')
        if (starts.length === 1) {
          firstStarted.resolve()
          await firstRelease.promise
          return
        }
        secondStarted.resolve()
      },
    },
  })

  await service.handleSend({} as any, {
    sessionId: 'session-abort-lane',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['first'], toolCalls: [] }],
  } as any)
  await service.handleSend({} as any, {
    sessionId: 'session-abort-lane',
    messages: [{ messageId: 'message-2', role: 'user', textBlocks: ['second'], toolCalls: [] }],
  } as any)
  await firstStarted.promise

  service.handleAbort(null, { sessionId: 'session-abort-lane' })
  firstRelease.resolve()

  const secondState = await observeFlushState(secondStarted.promise)

  assert.deepEqual(aborts, ['session-abort-lane'])
  assert.deepEqual(starts, ['message-1'])
  assert.equal(secondState, 'pending')
})

test('handleSend and handleAbort publish Velar hook events without bypassing the kernel bridge', async () => {
  const hookRuntime = new VelarHookRuntime({ now: () => 500 })
  const calls: string[] = []
  const service = createChatService({
    serviceOptions: {
      velarHookRuntime: hookRuntime,
      kernelSessionBridge: {
        send: async (_window: unknown, payload: { sessionId: string }) => {
          calls.push(`send:${payload.sessionId}`)
        },
        cancel: async (payload: { sessionId: string }) => {
          calls.push(`abort:${payload.sessionId}`)
          return { aborted: true }
        },
      },
    },
  })

  await service.handleSend({} as any, {
    sessionId: 'session-hooks-chat',
    workspaceContextId: 'workspace-hooks-chat',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['hello'], toolCalls: [] }],
  } as any)
  service.handleAbort(null, {
    sessionId: 'session-hooks-chat',
    workspaceContextId: 'workspace-hooks-chat',
  })
  await waitEventLoopTurns(2)

  assert.deepEqual(calls, ['send:session-hooks-chat', 'abort:session-hooks-chat'])
  assert.deepEqual(
    hookRuntime.listEvents().events.map((event) => [
      event.kind,
      event.sessionId,
      event.workspaceContextId,
    ]),
    [
      ['chat.send.accepted', 'session-hooks-chat', 'workspace-hooks-chat'],
      ['chat.abort.requested', 'session-hooks-chat', 'workspace-hooks-chat'],
    ]
  )
})

test('session state save and load publish Velar hook lifecycle events', async () => {
  const hookRuntime = new VelarHookRuntime({ now: () => 600 })
  const snapshot = {
    version: 4,
    session: {
      id: 'session-hooks-life',
      title: 'Hooks lifecycle',
      kind: 'chat',
      activeWorkspaceContextId: 'workspace-hooks-life',
      workspaceContexts: [{ id: 'workspace-hooks-life', title: 'Hooks lifecycle' }],
    },
    timelines: [
      {
        key: 'branch:branch-main',
        messages: [],
        messagePaging: null,
      },
    ],
  }
  const service = createChatService({
    serviceOptions: {
      velarHookRuntime: hookRuntime,
    },
    sessionStateStore: {
      saveSession: async () => undefined,
      loadAllSessions: async () => [
        {
          sessionId: 'session-loaded',
          data: JSON.stringify({
            title: 'Loaded session',
            kind: 'chat',
            activeWorkspaceContextId: 'workspace-loaded',
          }),
        },
      ],
      loadStartupSessionState: async () => ({
        activeEntry: {
          sessionId: 'session-startup',
          data: JSON.stringify({
            title: 'Startup session',
            kind: 'chat',
            activeWorkspaceContextId: 'workspace-startup',
          }),
        },
        sessionCount: 1,
      }),
    },
  })

  await service.handleSaveSessionState({
    sessionId: 'session-hooks-life',
    snapshot,
  } as any)
  await service.handleSaveSessionState({
    sessionId: 'session-hooks-life',
    snapshot,
  } as any)
  await service.handleLoadAllSessionStates()
  await service.handleLoadStartupSessionState()

  assert.deepEqual(
    hookRuntime.listEvents().events.map((event) => [
      event.kind,
      event.sessionId,
      event.workspaceContextId,
      event.payload.title,
    ]),
    [
      ['session.created', 'session-hooks-life', 'workspace-hooks-life', 'Hooks lifecycle'],
      ['session.saved', 'session-hooks-life', 'workspace-hooks-life', 'Hooks lifecycle'],
      ['session.loaded', 'session-loaded', 'workspace-loaded', 'Loaded session'],
      ['session.loaded', 'session-startup', 'workspace-startup', 'Startup session'],
    ]
  )
})

test('handleSend removes queued kernel payload when admission fails', async () => {
  const kernelInputStore = new InMemoryKernelSessionInputStore()
  const firstStarted = createDeferred()
  const firstRelease = createDeferred()
  const secondStarted = createDeferred()
  const starts: string[] = []
  const executionCoordinator = {
    run: async (_window: unknown, payload: { messages: Array<{ messageId?: string }> }) => {
      const messageId = payload.messages[0]?.messageId ?? 'unknown'
      starts.push(messageId)
      if (messageId === 'message-1') {
        firstStarted.resolve()
        await firstRelease.promise
        return
      }
      secondStarted.resolve()
    },
  }
  const service = createChatService({
    executionCoordinator,
    serviceOptions: {
      kernelSessionBridge: createKernelSessionBridge({
        inputStore: kernelInputStore,
        executionCoordinator,
      }),
    },
  })

  await service.handleSend({} as any, {
    sessionId: 'session-admission-failure',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['first'], toolCalls: [] }],
  } as any)
  await firstStarted.promise

  await assert.rejects(
    service.handleSend({} as any, {
      sessionId: 'session-admission-failure',
      messages: [
        { messageId: 'message-1', role: 'user', textBlocks: ['duplicate'], toolCalls: [] },
      ],
    } as any),
    /already admitted/
  )

  await service.handleSend({} as any, {
    sessionId: 'session-admission-failure',
    messages: [{ messageId: 'message-2', role: 'user', textBlocks: ['second'], toolCalls: [] }],
  } as any)
  await waitEventLoopTurns(2)
  assert.deepEqual(starts, ['message-1'])

  firstRelease.resolve()
  await secondStarted.promise
  await waitEventLoopTurns(3)

  assert.deepEqual(starts, ['message-1', 'message-2'])
})

test('pending interaction handlers route through the kernel session bridge', async () => {
  const calls: string[] = []
  const interaction = {
    kind: 'confirmation' as const,
    executionId: 'exec-current',
    message: 'Approve current action?',
    userActionCards: [
      {
        id: 'card-current',
        title: 'Current card',
        description: 'Current card description',
        tone: 'warning',
        icon: 'warning',
        blocking: true,
        actions: [{ kind: 'acknowledge', label: 'Approve' }],
        createdAt: 10,
      },
    ],
  }
  const service = createChatService({
    serviceOptions: {
      kernelSessionBridge: {
        answer: async (payload: { sessionId: string; answer: string }) => {
          calls.push(`answer:${payload.sessionId}:${payload.answer}`)
        },
        approve: async (payload: { sessionId: string; approved: boolean }) => {
          calls.push(`approve:${payload.sessionId}:${payload.approved}`)
        },
        pendingInteraction: async (sessionId: string, kind: string) => {
          calls.push(`pending:${sessionId}:${kind}`)
          return interaction
        },
      },
    },
  })

  await service.handleProvideInput({ sessionId: 'session-kernel-pending', answer: 'answer' })
  await service.handleResolveConfirmation({
    sessionId: 'session-kernel-pending',
    approved: true,
  })
  const status = await service.handleHasPendingInteraction({
    sessionId: 'session-kernel-pending',
    kind: 'confirmation',
  })

  assert.deepEqual(calls, [
    'answer:session-kernel-pending:answer',
    'approve:session-kernel-pending:true',
    'pending:session-kernel-pending:confirmation',
  ])
  assert.deepEqual(status, { available: true, interaction })
})

test('handleProvideGuidance admits guidance through the kernel bridge', async () => {
  const calls: string[] = []
  const service = createChatService({
    executionCoordinator: {
      toModelMessages: () => [{ role: 'user', content: 'extra guidance' }],
    },
    serviceOptions: {
      kernelSessionBridge: {
        provideGuidance: async (
          payload: { sessionId: string },
          message: { role: string; content: string }
        ) => {
          calls.push(`guidance:${payload.sessionId}:${message.content}`)
        },
      },
    },
  })

  await service.handleProvideGuidance({
    sessionId: 'session-guidance',
    message: {
      role: 'user',
      textBlocks: ['extra guidance'],
      toolCalls: [],
    },
  } as any)

  assert.deepEqual(calls, ['guidance:session-guidance:extra guidance'])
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
    snapshot: { id: 'session-state' },
  } as any)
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
          snapshot: { id: 'session-state-during-flush' },
        } as any)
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
