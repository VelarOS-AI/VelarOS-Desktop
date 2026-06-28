/**
 * @test-meta
 * title: 聊天 Kernel 会话桥
 * summary: 主进程 · 聊天：验证 kernel session lane 与聊天执行器之间的桥接职责。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  InMemoryKernelSessionInputStore,
  KernelBackgroundJobManager,
} from '@velaros/agent-runtime'
import type {
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
} from '@velaros/core/types'

import { ChatKernelSessionBridge } from '../../../main/chat/KernelSessionBridge'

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

test('ChatKernelSessionBridge serializes sends and stores admitted chat input', async () => {
  const inputStore = new InMemoryKernelSessionInputStore()
  const firstStarted = createDeferred()
  const firstRelease = createDeferred()
  const secondStarted = createDeferred()
  const starts: string[] = []
  const bridge = new ChatKernelSessionBridge({
    inputStore,
    executionService: {
      abortSourceSession: () => false,
      provideGuidanceForSourceSession: async () => undefined,
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      isRunningForSourceSession: () => false,
    } as any,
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

  await bridge.send({} as any, {
    sessionId: 'session-bridge',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['first'], toolCalls: [] }],
  } as any)
  await bridge.send({} as any, {
    sessionId: 'session-bridge',
    messages: [{ messageId: 'message-2', role: 'user', textBlocks: ['second'], toolCalls: [] }],
  } as any)
  await firstStarted.promise

  assert.deepEqual(
    inputStore.list('session-bridge').map((input) => input.content),
    ['first', 'second']
  )
  assert.deepEqual(starts, ['message-1'])

  firstRelease.resolve()
  await secondStarted.promise

  assert.deepEqual(starts, ['message-1', 'message-2'])
})

test('ChatKernelSessionBridge runs different workspace contexts independently', async () => {
  const firstStarted = createDeferred()
  const firstRelease = createDeferred()
  const secondStarted = createDeferred()
  const starts: string[] = []
  const bridge = new ChatKernelSessionBridge({
    executionService: {
      abortSourceSession: () => false,
      provideGuidanceForSourceSession: async () => undefined,
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      getPendingInteractionForSourceSession: () => null,
      isRunningForSourceSession: () => false,
    } as any,
    executionCoordinator: {
      run: async (_window: unknown, payload: { workspaceContextId?: LooseOptional<string> }) => {
        starts.push(payload.workspaceContextId ?? 'none')
        if (payload.workspaceContextId === 'ctx-a') {
          firstStarted.resolve()
          await firstRelease.promise
          return
        }
        secondStarted.resolve()
      },
    },
  })

  await bridge.send({} as any, {
    sessionId: 'session-context-kernel',
    workspaceContextId: 'ctx-a',
    messages: [{ messageId: 'message-a', role: 'user', textBlocks: ['first'], toolCalls: [] }],
  } as any)
  await firstStarted.promise

  await bridge.send({} as any, {
    sessionId: 'session-context-kernel',
    workspaceContextId: 'ctx-b',
    messages: [{ messageId: 'message-b', role: 'user', textBlocks: ['second'], toolCalls: [] }],
  } as any)
  const secondStartedBeforeFirstRelease = await Promise.race([
    secondStarted.promise.then(() => true),
    waitEventLoopTurns(5).then(() => false),
  ])

  assert.equal(secondStartedBeforeFirstRelease, true)
  assert.deepEqual(starts, ['ctx-a', 'ctx-b'])

  firstRelease.resolve()
})

test('ChatKernelSessionBridge removes queued payload when admission fails', async () => {
  const inputStore = new InMemoryKernelSessionInputStore()
  const firstStarted = createDeferred()
  const firstRelease = createDeferred()
  const secondStarted = createDeferred()
  const starts: string[] = []
  const bridge = new ChatKernelSessionBridge({
    inputStore,
    executionService: {
      abortSourceSession: () => false,
      provideGuidanceForSourceSession: async () => undefined,
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      isRunningForSourceSession: () => false,
    } as any,
    executionCoordinator: {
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
    },
  })

  await bridge.send({} as any, {
    sessionId: 'session-bridge-admission-failure',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['first'], toolCalls: [] }],
  } as any)
  await firstStarted.promise

  await assert.rejects(
    bridge.send({} as any, {
      sessionId: 'session-bridge-admission-failure',
      messages: [
        { messageId: 'message-1', role: 'user', textBlocks: ['duplicate'], toolCalls: [] },
      ],
    } as any),
    /already admitted/
  )

  await bridge.send({} as any, {
    sessionId: 'session-bridge-admission-failure',
    messages: [{ messageId: 'message-2', role: 'user', textBlocks: ['second'], toolCalls: [] }],
  } as any)
  await waitEventLoopTurns(2)
  assert.deepEqual(starts, ['message-1'])

  firstRelease.resolve()
  await secondStarted.promise
  assert.deepEqual(starts, ['message-1', 'message-2'])
})

test('ChatKernelSessionBridge drops promoted input lane state after drain completes', async () => {
  const inputStore = new InMemoryKernelSessionInputStore()
  const bridge = new ChatKernelSessionBridge({
    inputStore,
    executionService: {
      abortSourceSession: () => false,
      provideGuidanceForSourceSession: async () => undefined,
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      isRunningForSourceSession: () => false,
    } as any,
    executionCoordinator: {
      run: async () => undefined,
    },
  })

  await bridge.send({} as any, {
    sessionId: 'session-drain-drop',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['first'], toolCalls: [] }],
  } as any)
  await waitEventLoopTurns(3)

  assert.deepEqual(inputStore.list('session-drain-drop'), [])
})

test('ChatKernelSessionBridge steers guidance through the active execution and stores it as steer input', async () => {
  const inputStore = new InMemoryKernelSessionInputStore()
  const guided: Array<{ sessionId: string; message: ModelMessage }> = []
  const bridge = new ChatKernelSessionBridge({
    inputStore,
    executionService: {
      abortSourceSession: () => false,
      provideGuidanceForSourceSession: async (request: {
        sessionId: string
        message: ModelMessage
      }) => {
        guided.push(request)
      },
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      isRunningForSourceSession: () => false,
    } as any,
    executionCoordinator: {
      run: async () => undefined,
    },
  })

  await bridge.provideGuidance(
    {
      sessionId: 'session-guidance',
      message: {
        messageId: 'guidance-message',
        role: 'user',
        textBlocks: ['prefer smaller patches'],
        toolCalls: [],
      },
    } as ExecutionProvideGuidanceRequest,
    { role: 'user', content: 'prefer smaller patches' }
  )

  assert.deepEqual(guided, [
    {
      sessionId: 'session-guidance',
      message: { role: 'user', content: 'prefer smaller patches' },
    },
  ])
  assert.deepEqual(
    inputStore.list('session-guidance').map((input) => ({
      id: input.id,
      content: input.content,
      delivery: input.delivery,
      status: input.status,
    })),
    [
      {
        id: 'guidance-message',
        content: 'prefer smaller patches',
        delivery: 'steer',
        status: 'promoted',
      },
    ]
  )
})

test('ChatKernelSessionBridge routes input, approval, and pending status through the kernel controller', async () => {
  const calls: string[] = []
  const interrupted: string[] = []
  const backgroundJobManager = new KernelBackgroundJobManager()
  backgroundJobManager.start({
    sessionId: 'session-pending',
    kind: 'task',
    label: 'review core',
  })
  const bridge = new ChatKernelSessionBridge({
    backgroundJobManager,
    executionService: {
      abortSourceSession: () => false,
      provideInputForSourceSession: (request: ExecutionProvideInputRequest) => {
        calls.push(`answer:${request.sessionId}:${request.answer}`)
      },
      resolveConfirmationForSourceSession: (request: ExecutionResolveConfirmationRequest) => {
        calls.push(`approve:${request.sessionId}:${request.approved}`)
      },
      hasPendingInteractionForSourceSession: (sessionId: string, kind: string) => {
        calls.push(`pending:${sessionId}:${kind}`)
        return kind === 'confirmation'
      },
      isRunningForSourceSession: () => false,
      provideGuidanceForSourceSession: async () => undefined,
    } as any,
    executionCoordinator: {
      run: async () => undefined,
    },
    runCoordinator: {
      wake: async () => undefined,
      interrupt: (sessionId: string) => {
        interrupted.push(sessionId)
      },
      awaitIdle: async () => undefined,
      isRunning: () => false,
    } as any,
  })

  await bridge.answer({ sessionId: 'session-pending', answer: 'provided answer' })
  await bridge.approve({ sessionId: 'session-pending', approved: true })
  const status = await bridge.runtimeStatus('session-pending')

  assert.deepEqual(calls, [
    'answer:session-pending:provided answer',
    'approve:session-pending:true',
    'pending:session-pending:confirmation',
    'pending:session-pending:input',
  ])
  assert.deepEqual(status, {
    hasPendingConfirmation: true,
    hasPendingInput: false,
    running: false,
    pendingPrompt: true,
    cancelRequested: false,
    cancellable: true,
    queuedInputs: 0,
    backgroundJobs: 1,
  })

  await bridge.cancel('session-pending')
  assert.deepEqual(interrupted, ['session-pending'])
  assert.equal(backgroundJobManager.runningForSession('session-pending').length, 0)
})

test('ChatKernelSessionBridge cancel aborts immediately and waits for lane cleanup', async () => {
  const firstStarted = createDeferred()
  const firstRelease = createDeferred()
  const aborts: string[] = []
  let cancelSettled = false
  const bridge = new ChatKernelSessionBridge({
    executionService: {
      abortSourceSession: (sessionId: string) => {
        aborts.push(sessionId)
        return true
      },
      provideGuidanceForSourceSession: async () => undefined,
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      isRunningForSourceSession: () => false,
    } as any,
    executionCoordinator: {
      run: async () => {
        firstStarted.resolve()
        await firstRelease.promise
      },
    },
  })

  await bridge.send({} as any, {
    sessionId: 'session-cancel-cleanup',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['first'], toolCalls: [] }],
  } as any)
  await firstStarted.promise

  const cancelPromise = bridge.cancel('session-cancel-cleanup').then((result) => {
    cancelSettled = true
    return result
  })
  await waitEventLoopTurns(2)

  assert.deepEqual(aborts, ['session-cancel-cleanup'])
  assert.equal(cancelSettled, false)

  firstRelease.resolve()
  assert.deepEqual(await cancelPromise, { aborted: true })
  assert.equal(cancelSettled, true)
})

test('ChatKernelSessionBridge session cancel aborts known workspace context scopes', async () => {
  const firstStarted = createDeferred()
  const firstRelease = createDeferred()
  const aborts: string[] = []
  const bridge = new ChatKernelSessionBridge({
    executionService: {
      abortSourceSession: (sessionId: string, workspaceContextId?: string | null) => {
        aborts.push(`${sessionId}:${workspaceContextId ?? 'none'}`)
        return true
      },
      provideGuidanceForSourceSession: async () => undefined,
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      isRunningForSourceSession: () => false,
    } as any,
    executionCoordinator: {
      run: async () => {
        firstStarted.resolve()
        await firstRelease.promise
      },
    },
  })

  await bridge.send({} as any, {
    sessionId: 'session-cancel-context',
    workspaceContextId: 'ctx-a',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['first'], toolCalls: [] }],
  } as any)
  await firstStarted.promise

  const cancelPromise = bridge.cancel('session-cancel-context')
  await waitEventLoopTurns(2)

  assert.deepEqual(aborts, ['session-cancel-context:ctx-a'])
  firstRelease.resolve()
  assert.deepEqual(await cancelPromise, { aborted: true })
})

test('ChatKernelSessionBridge preserves sends admitted after the cancel boundary', async () => {
  const inputStore = new InMemoryKernelSessionInputStore()
  const firstStarted = createDeferred()
  const firstRelease = createDeferred()
  const secondStarted = createDeferred()
  const starts: string[] = []
  const bridge = new ChatKernelSessionBridge({
    inputStore,
    executionService: {
      abortSourceSession: () => true,
      provideGuidanceForSourceSession: async () => undefined,
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      isRunningForSourceSession: () => false,
    } as any,
    executionCoordinator: {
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
    },
  })

  await bridge.send({} as any, {
    sessionId: 'session-cancel-boundary',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['first'], toolCalls: [] }],
  } as any)
  await firstStarted.promise

  const cancelPromise = bridge.cancel('session-cancel-boundary')
  await waitEventLoopTurns(2)

  await bridge.send({} as any, {
    sessionId: 'session-cancel-boundary',
    messages: [{ messageId: 'message-2', role: 'user', textBlocks: ['second'], toolCalls: [] }],
  } as any)
  await waitEventLoopTurns(2)
  assert.deepEqual(starts, ['message-1'])

  firstRelease.resolve()
  await secondStarted.promise
  assert.deepEqual(await cancelPromise, { aborted: true })

  assert.deepEqual(starts, ['message-1', 'message-2'])
  assert.deepEqual(inputStore.list('session-cancel-boundary'), [])
})

test('ChatKernelSessionBridge injects drained background updates into the next execution run', async () => {
  const backgroundJobManager = new KernelBackgroundJobManager()
  const job = backgroundJobManager.start({
    sessionId: 'session-background-note',
    kind: 'task',
    label: 'review core',
  })
  backgroundJobManager.complete(job.id, { result: 'sub-agent finished' })

  const followUps: ModelMessage[][] = []
  const bridge = new ChatKernelSessionBridge({
    backgroundJobManager,
    executionService: {
      abortSourceSession: () => false,
      provideGuidanceForSourceSession: async () => undefined,
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      isRunningForSourceSession: () => false,
    } as any,
    executionCoordinator: {
      run: async (...args: any[]) => {
        followUps.push(args[2]?.internalFollowUps ?? [])
      },
    } as any,
  })

  await bridge.send({} as any, {
    sessionId: 'session-background-note',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['continue'], toolCalls: [] }],
  } as any)
  await waitEventLoopTurns(3)

  assert.equal(followUps.length, 1)
  assert.equal(followUps[0]?.length, 1)
  assert.equal(followUps[0]?.[0]?.role, 'user')
  assert.match(
    String(followUps[0]?.[0]?.content ?? ''),
    new RegExp(
      `Background job updates since your last message: Background task "review core" \\[${job.id.replace(
        /[.*+?^${}()|[\]\\]/gu,
        '\\$&'
      )}\\] completed: sub-agent finished\\.`,
      'u'
    )
  )
  assert.match(String(followUps[0]?.[0]?.content ?? ''), /<sys_note role="system" hidden="1"/u)
  assert.equal(backgroundJobManager.drainCompletedNote('session-background-note'), null)
})

test('ChatKernelSessionBridge exposes session background job output to execution options', async () => {
  const backgroundJobManager = new KernelBackgroundJobManager()
  const job = backgroundJobManager.start({
    sessionId: 'session-background-output',
    kind: 'sub-agent',
    label: 'scan auth',
  })
  backgroundJobManager.appendOutput(job.id, 'first chunk\n')
  backgroundJobManager.appendOutput(job.id, 'second chunk\n')

  const reads: string[] = []
  const bridge = new ChatKernelSessionBridge({
    backgroundJobManager,
    executionService: {
      abortSourceSession: () => false,
      provideGuidanceForSourceSession: async () => undefined,
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      isRunningForSourceSession: () => false,
    } as any,
    executionCoordinator: {
      run: async (...args: any[]) => {
        const reader = args[2]?.readBackgroundJobOutput
        reads.push((await reader?.({ jobId: job.id, mode: 'incremental' }))?.output ?? '')
        reads.push((await reader?.({ jobId: job.id, mode: 'incremental' }))?.output ?? '')
        reads.push((await reader?.({ jobId: job.id, mode: 'snapshot' }))?.output ?? '')
      },
    } as any,
  })

  await bridge.send({} as any, {
    sessionId: 'session-background-output',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['continue'], toolCalls: [] }],
  } as any)
  await waitEventLoopTurns(3)

  assert.deepEqual(reads, [
    'first chunk\nsecond chunk\n',
    '',
    'first chunk\nsecond chunk\n',
  ])
})

test('ChatKernelSessionBridge scans stalled background jobs before executing the next run', async () => {
  let now = 10_000
  const backgroundJobManager = new KernelBackgroundJobManager({
    now: () => now,
    stalledAfterMs: 1_000,
  })
  backgroundJobManager.start({
    sessionId: 'session-stalled-note',
    kind: 'bash',
    label: 'dev server',
  })
  now = 11_000

  const followUps: ModelMessage[][] = []
  const bridge = new ChatKernelSessionBridge({
    backgroundJobManager,
    executionService: {
      abortSourceSession: () => false,
      provideGuidanceForSourceSession: async () => undefined,
      provideInputForSourceSession: () => undefined,
      resolveConfirmationForSourceSession: () => undefined,
      hasPendingInteractionForSourceSession: () => false,
      isRunningForSourceSession: () => false,
    } as any,
    executionCoordinator: {
      run: async (...args: any[]) => {
        followUps.push(args[2]?.internalFollowUps ?? [])
      },
    } as any,
  })

  await bridge.send({} as any, {
    sessionId: 'session-stalled-note',
    messages: [{ messageId: 'message-1', role: 'user', textBlocks: ['continue'], toolCalls: [] }],
  } as any)
  await waitEventLoopTurns(3)

  assert.equal(followUps.length, 1)
  assert.equal(followUps[0]?.length, 1)
  assert.match(
    String(followUps[0]?.[0]?.content ?? ''),
    /Background task "dev server" \[[^\]]+\] may be stalled: no visible output for 1s/u
  )
})
