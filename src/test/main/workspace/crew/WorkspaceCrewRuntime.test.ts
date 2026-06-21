/**
 * @test-meta
 * title: Workspace Crew runtime
 * summary: 主进程 · Crew Runtime：验证只读委托 MVP 的 lane root 绑定与目标 workspace 执行上下文。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  WorkspaceCrewBroker,
  WorkspaceEnvelopeStatus,
  WorkspaceInstanceRegistry,
} from '@velaros/agent-runtime'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { WorkspaceCrewRuntime } from '../../../../main/workspace/crew/WorkspaceCrewRuntime'

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

test('WorkspaceCrewRuntime registers project instances with independent lane roots', () => {
  const forks: unknown[] = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    workspaceRootService: {
      forkSessionContext: (...args: unknown[]) => {
        forks.push(args)
      },
    },
  })

  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-a',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-b',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
  })

  assert.deepEqual(forks, [
    [
      'crew-session',
      'crew-session:workspace-lane:instance-a',
      { activeRootOverride: '/repo/a' },
    ],
    [
      'crew-session',
      'crew-session:workspace-lane:instance-b',
      { activeRootOverride: '/repo/b' },
    ],
  ])
  assert.equal(
    runtime.registry.getInstance('instance-b')?.laneSourceSessionId,
    'crew-session:workspace-lane:instance-b'
  )
})

test('WorkspaceCrewRuntime delegates readonly work through the target instance lane context', async () => {
  const bridgeCalls: unknown[] = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-1',
    createCorrelationId: () => 'correlation-1',
    executionBridge: {
      runDelegate: async (input) => {
        bridgeCalls.push(input)
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: `read from ${input.targetInstance.root}`,
          artifacts: [],
        }
      },
    },
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-a',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-b',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
  })

  const result = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read package.json scripts.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'delegate-1',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Completed)
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'completed')
  assert.equal(runtime.registry.getAgentRun('run-b')?.transcriptRef, 'chat-session:crew-session:workspace-lane:instance-b')
  assert.equal(bridgeCalls.length, 1)
  const call = bridgeCalls[0] as any
  assert.equal(call.sourceInstance.instanceId, 'instance-a')
  assert.equal(call.targetInstance.instanceId, 'instance-b')
  assert.equal(call.targetInstance.root, '/repo/b')
  assert.equal(call.laneSourceSessionId, 'crew-session:workspace-lane:instance-b')
  assert.equal(call.envelope.prompt, 'Read package.json scripts.')
  assert.equal(Object.hasOwn(call, 'parentTranscript'), false)
})

test('WorkspaceCrewRuntime fails closed when a blocking delegate has no execution bridge', async () => {
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-no-bridge',
    createCorrelationId: () => 'correlation-no-bridge',
  })
  registerProjectPair(runtime)

  const result = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read package.json scripts.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'delegate-no-bridge',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Failed)
  assert.equal(result.error?.code, 'execution-bridge-unavailable')
  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'idle')
  assert.equal(runtime.broker.mailboxDepth('instance-b'), 0)
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'failed')
})

test('WorkspaceCrewRuntime fails closed when notify has no execution bridge', async () => {
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-notify-no-bridge',
    createCorrelationId: () => 'correlation-notify-no-bridge',
  })
  registerProjectPair(runtime)

  const result = await runtime.submitFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'notify',
    prompt: 'Refresh your local analysis cache.',
    readonly: true,
    priority: 'background',
    deadlineMs: 5_000,
    idempotencyKey: 'notify-no-bridge',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Failed)
  assert.equal(result.error?.code, 'execution-bridge-unavailable')
  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'idle')
  assert.equal(runtime.broker.mailboxDepth('instance-b'), 0)
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'failed')
})

test('WorkspaceCrewRuntime retries a terminal envelope as a new auditable envelope', async () => {
  let nextEnvelopeId = 1
  let nextCorrelationId = 1
  const seenEnvelopeIds: string[] = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => `env-retry-${nextEnvelopeId++}`,
    createCorrelationId: () => `corr-retry-${nextCorrelationId++}`,
    executionBridge: {
      runDelegate: async (input) => {
        seenEnvelopeIds.push(input.envelope.envelopeId)
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status:
            input.envelope.envelopeId === 'env-retry-1'
              ? WorkspaceEnvelopeStatus.Failed
              : WorkspaceEnvelopeStatus.Completed,
          summary:
            input.envelope.envelopeId === 'env-retry-1'
              ? 'first attempt failed'
              : 'retry completed',
          artifacts: [],
          error:
            input.envelope.envelopeId === 'env-retry-1'
              ? { code: 'FIRST_ATTEMPT_FAILED', message: 'first attempt failed' }
              : undefined,
        }
      },
    },
  })
  registerProjectPair(runtime)

  const firstResult = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read package.json scripts.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'delegate-retry',
    contextRefs: [],
  })
  assert.equal(firstResult.status, WorkspaceEnvelopeStatus.Failed)

  const retryEnvelope = (runtime as any).retryEnvelope
  assert.equal(typeof retryEnvelope, 'function')
  const retryResult = await retryEnvelope.call(runtime, 'env-retry-1', {
    reason: 'Retry from debug pane.',
  })

  assert.equal(retryResult.status, WorkspaceEnvelopeStatus.Completed)
  assert.equal(retryResult.envelopeId, 'env-retry-2')
  assert.equal(retryResult.correlationId, 'corr-retry-2')
  assert.deepEqual(seenEnvelopeIds, ['env-retry-1', 'env-retry-2'])
  assert.deepEqual(
    runtime.broker
      .buildDebugSnapshot('crew-session', { kind: 'crew' })
      .envelopes.map((envelope) => ({
        envelopeId: envelope.envelopeId,
        status: envelope.status,
        idempotencyKey: envelope.idempotencyKey,
        promptPreview: envelope.payloadSummary.promptPreview,
      })),
    [
      {
        envelopeId: 'env-retry-1',
        status: 'failed',
        idempotencyKey: 'delegate-retry',
        promptPreview: 'Read package.json scripts.',
      },
      {
        envelopeId: 'env-retry-2',
        status: 'completed',
        idempotencyKey: 'delegate-retry:retry:env-retry-2',
        promptPreview: 'Read package.json scripts.',
      },
    ]
  )
})

test('WorkspaceCrewRuntime rejects delegate submission when the crew running budget is exhausted', async () => {
  const bridgeCalls: unknown[] = []
  const registry = new WorkspaceInstanceRegistry({ now: () => 1_700_000_000_000 })
  const broker = new WorkspaceCrewBroker({
    registry,
    maxRunningInstancesPerSession: 1,
    now: () => 1_700_000_000_000,
  })
  const runtime = new WorkspaceCrewRuntime({
    registry,
    broker,
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-budget-source',
    createCorrelationId: () => 'correlation-budget-source',
    executionBridge: {
      runDelegate: async (input) => {
        bridgeCalls.push(input)
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'should not run',
          artifacts: [],
        }
      },
    },
  })

  for (const [instanceId, workspaceRoot] of [
    ['instance-a', '/repo/a'],
    ['instance-b', '/repo/b'],
    ['instance-c', '/repo/c'],
  ] as const) {
    runtime.registerInstance({
      parentCrewSessionId: 'crew-session',
      instanceId,
      label: instanceId,
      spaceKind: WorkspaceSpaceKind.Project,
      workspaceRoot,
      runId: `run-${instanceId}`,
      runKind: instanceId === 'instance-a' ? 'principal' : 'background',
    })
  }

  assert.equal(broker.markInstanceRunning('instance-c'), true)

  const result = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read package.json scripts.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'delegate-budget-source',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Rejected)
  assert.equal(result.error?.code, 'running-budget-exhausted')
  assert.equal(broker.mailboxDepth('instance-b'), 0)
  assert.equal(bridgeCalls.length, 0)
  assert.equal(registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(registry.getAgentRun('run-instance-b')?.lastEnvelopeStatus, null)
})

test('WorkspaceCrewRuntime keeps accepted work queued until its admission deadline when the target is busy', async () => {
  class TargetBudgetBroker extends WorkspaceCrewBroker {
    private markCount = 0

    public override markInstanceRunning(instanceId: string): boolean {
      this.markCount += 1
      if (this.markCount === 2) return false
      return super.markInstanceRunning(instanceId)
    }
  }

  const bridgeCalls: unknown[] = []
  const deadlineCallbacks: Array<() => void> = []
  const registry = new WorkspaceInstanceRegistry({ now: () => 1_700_000_000_000 })
  const broker = new TargetBudgetBroker({
    registry,
    maxRunningInstancesPerSession: 2,
    now: () => 1_700_000_000_000,
  })
  const runtime = new WorkspaceCrewRuntime({
    registry,
    broker,
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-budget-target',
    createCorrelationId: () => 'correlation-budget-target',
    scheduleDeadline: (callback) => {
      deadlineCallbacks.push(callback)
      return () => undefined
    },
    executionBridge: {
      runDelegate: async (input) => {
        bridgeCalls.push(input)
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'should not run',
          artifacts: [],
        }
      },
    },
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-a',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-b',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
  })

  const resultPromise = runtime.submitFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'query',
    prompt: 'Check target status.',
    readonly: true,
    priority: 'high',
    deadlineMs: 5_000,
    idempotencyKey: 'query-budget-target',
    contextRefs: [],
  })
  await flushMicrotasks()

  assert.equal(broker.mailboxDepth('instance-b'), 1)
  assert.equal(bridgeCalls.length, 0)
  assert.equal(registry.getInstance('instance-a')?.status, 'blocked')
  assert.equal(registry.getInstance('instance-b')?.status, 'idle')

  assert.equal(deadlineCallbacks.length, 1)
  deadlineCallbacks[0]!()
  const result = await resultPromise

  assert.equal(result.status, WorkspaceEnvelopeStatus.Timeout)
  assert.equal(result.error?.code, 'deadline-timeout')
  assert.equal(broker.mailboxDepth('instance-b'), 0)
  assert.equal(registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(registry.getInstance('instance-b')?.status, 'idle')
  assert.equal(registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'timeout')
})

test('WorkspaceCrewRuntime queues concurrent delegates and starts higher priority work first', async () => {
  let nextEnvelopeId = 1
  const startedPrompts: string[] = []
  const releaseByPrompt = new Map<string, () => void>()
  const waitersByPrompt = new Map<string, () => void>()
  const waitForPrompt = (prompt: string): Promise<void> => {
    if (startedPrompts.includes(prompt)) return Promise.resolve()
    return new Promise<void>((resolve) => {
      waitersByPrompt.set(prompt, resolve)
    })
  }
  const releasePrompt = (prompt: string): void => {
    const release = releaseByPrompt.get(prompt)
    assert.ok(release, `Expected "${prompt}" to have started.`)
    release()
  }
  const registry = new WorkspaceInstanceRegistry({ now: () => 1_700_000_000_000 })
  const broker = new WorkspaceCrewBroker({
    registry,
    maxRunningInstancesPerSession: 2,
    maxWorkersPerInstance: 1,
    now: () => 1_700_000_000_000,
  })
  const runtime = new WorkspaceCrewRuntime({
    registry,
    broker,
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => `env-worker-budget-${nextEnvelopeId++}`,
    createCorrelationId: () => `correlation-worker-budget-${nextEnvelopeId}`,
    executionBridge: {
      runDelegate: async (input) => {
        startedPrompts.push(input.envelope.prompt)
        waitersByPrompt.get(input.envelope.prompt)?.()
        await new Promise<void>((resolve) => {
          releaseByPrompt.set(input.envelope.prompt, resolve)
        })
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: `${input.envelope.prompt} completed`,
          artifacts: [],
        }
      },
    },
  })
  registerProjectPair(runtime)

  const firstResultPromise = runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'First read.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'worker-budget-1',
    contextRefs: [],
  })
  await waitForPrompt('First read.')

  const normalResultPromise = runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Normal read.',
    readonly: true,
    priority: 'normal',
    deadlineMs: 5_000,
    idempotencyKey: 'worker-budget-2',
    contextRefs: [],
  })
  await flushMicrotasks()

  const highResultPromise = runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'High read.',
    readonly: true,
    priority: 'high',
    deadlineMs: 5_000,
    idempotencyKey: 'worker-budget-3',
    contextRefs: [],
  })
  await flushMicrotasks()

  assert.deepEqual(startedPrompts, ['First read.'])
  assert.equal(broker.mailboxDepth('instance-b'), 2)

  releasePrompt('First read.')
  const firstResult = await firstResultPromise
  assert.equal(firstResult.status, WorkspaceEnvelopeStatus.Completed)
  await waitForPrompt('High read.')
  assert.deepEqual(startedPrompts, ['First read.', 'High read.'])
  assert.equal(broker.mailboxDepth('instance-b'), 1)

  releasePrompt('High read.')
  const highResult = await highResultPromise
  assert.equal(highResult.status, WorkspaceEnvelopeStatus.Completed)
  await waitForPrompt('Normal read.')
  assert.deepEqual(startedPrompts, ['First read.', 'High read.', 'Normal read.'])

  releasePrompt('Normal read.')
  const normalResult = await normalResultPromise
  assert.equal(normalResult.status, WorkspaceEnvelopeStatus.Completed)
  assert.equal(broker.mailboxDepth('instance-b'), 0)
})

test('WorkspaceCrewRuntime duplicate delegates share the original in-flight result', async () => {
  let bridgeCalls = 0
  let releaseDelegate!: () => void
  let firstDelegateStarted!: () => void
  const firstDelegateStartedPromise = new Promise<void>((resolve) => {
    firstDelegateStarted = resolve
  })
  const delegateRelease = new Promise<void>((resolve) => {
    releaseDelegate = resolve
  })
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: (() => {
      let next = 1
      return () => `env-duplicate-${next++}`
    })(),
    createCorrelationId: (() => {
      let next = 1
      return () => `correlation-duplicate-${next++}`
    })(),
    executionBridge: {
      runDelegate: async (input) => {
        bridgeCalls += 1
        firstDelegateStarted()
        await delegateRelease
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'shared delegate result',
          artifacts: [],
        }
      },
    },
  })
  registerProjectPair(runtime)

  const firstResultPromise = runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read package.json scripts.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'duplicate-delegate',
    contextRefs: [],
  })
  await firstDelegateStartedPromise

  let duplicateResolved = false
  const duplicateResultPromise = runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read package.json scripts.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'duplicate-delegate',
    contextRefs: [],
  }).then((result) => {
    duplicateResolved = true
    return result
  })

  await flushMicrotasks()
  assert.equal(duplicateResolved, false)
  assert.equal(bridgeCalls, 1)

  releaseDelegate()
  const [firstResult, duplicateResult] = await Promise.all([
    firstResultPromise,
    duplicateResultPromise,
  ])

  assert.equal(firstResult.status, WorkspaceEnvelopeStatus.Completed)
  assert.equal(duplicateResult.status, WorkspaceEnvelopeStatus.Completed)
  assert.equal(duplicateResult.summary, 'shared delegate result')
  assert.equal(bridgeCalls, 1)
  assert.equal(runtime.broker.mailboxDepth('instance-b'), 0)
  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'completed')
})

test('WorkspaceCrewRuntime submits notify envelopes without blocking the requester', async () => {
  const bridgeCalls: unknown[] = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'notify-env-1',
    createCorrelationId: () => 'notify-correlation-1',
    executionBridge: {
      runDelegate: async (input) => {
        bridgeCalls.push(input)
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'notify processed',
          artifacts: [],
        }
      },
    },
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-a',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-b',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
  })

  const result = await runtime.submitFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'notify',
    prompt: 'Heads up: package scripts changed in Project A.',
    readonly: true,
    priority: 'background',
    deadlineMs: 5_000,
    idempotencyKey: 'notify-1',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Accepted)
  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'idle')

  await flushMicrotasks()
  assert.equal(runtime.broker.mailboxDepth('instance-b'), 0)
  assert.equal(bridgeCalls.length, 1)
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'completed')
})

test('WorkspaceCrewRuntime times out a delegate that exceeds its envelope deadline and cascades abort', async () => {
  const deadlineCallbacks: Array<() => void> = []
  const abortObserved: boolean[] = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-timeout',
    createCorrelationId: () => 'correlation-timeout',
    scheduleDeadline: (callback) => {
      deadlineCallbacks.push(callback)
      return () => undefined
    },
    executionBridge: {
      runDelegate: (input) =>
        new Promise((resolve) => {
          input.abortSignal.addEventListener('abort', () => {
            abortObserved.push(true)
            resolve({
              envelopeId: input.envelope.envelopeId,
              correlationId: input.envelope.correlationId,
              status: WorkspaceEnvelopeStatus.Completed,
              summary: 'late result that must be ignored after timeout',
              artifacts: [],
            })
          })
        }),
    },
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-a',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-b',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
  })

  const pending = runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read package.json scripts.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'delegate-timeout',
    contextRefs: [],
  })

  assert.equal(deadlineCallbacks.length, 1)
  deadlineCallbacks[0]!()
  const result = await pending

  assert.equal(result.status, WorkspaceEnvelopeStatus.Timeout)
  assert.equal(result.error?.code, 'deadline-timeout')
  assert.deepEqual(abortObserved, [true])
  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'idle')
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'timeout')
})

test('WorkspaceCrewRuntime cancelInstance aborts in-flight delegates and resolves waiters immediately', async () => {
  let bridgeStarted!: () => void
  const bridgeStartedPromise = new Promise<void>((resolve) => {
    bridgeStarted = resolve
  })
  const abortObserved: string[] = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-cancel-instance',
    createCorrelationId: () => 'correlation-cancel-instance',
    scheduleDeadline: () => () => undefined,
    executionBridge: {
      runDelegate: (input) =>
        new Promise(() => {
          input.abortSignal.addEventListener('abort', () => {
            abortObserved.push(String(input.abortSignal.reason))
          })
          bridgeStarted()
        }),
    },
  })
  registerProjectPair(runtime)

  const pending = runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Long running work in Project B.',
    readonly: true,
    deadlineMs: 30_000,
    idempotencyKey: 'delegate-cancel-instance',
    contextRefs: [],
  })
  await bridgeStartedPromise

  const cancelled = runtime.cancelInstance('instance-b', 'User stopped the target workspace lane.')
  const result = await pending

  assert.equal(cancelled.length, 1)
  assert.equal(cancelled[0]?.status, WorkspaceEnvelopeStatus.Cancelled)
  assert.equal(result.status, WorkspaceEnvelopeStatus.Cancelled)
  assert.deepEqual(abortObserved, ['User stopped the target workspace lane.'])
  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'suspended')
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'cancelled')
})

test('WorkspaceCrewRuntime resolves a failed delegate instead of leaking a rejection', async () => {
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-fail',
    createCorrelationId: () => 'correlation-fail',
    executionBridge: {
      runDelegate: async () => {
        throw new Error('bridge boom')
      },
    },
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-a',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-b',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
  })

  const result = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read package.json scripts.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'delegate-fail',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Failed)
  assert.equal(result.error?.code, 'delegate-execution-error')
  assert.equal(result.error?.message, 'bridge boom')
  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'idle')
})

test('WorkspaceCrewRuntime is session-scoped: reused across turns with idempotent registration and a re-bound bridge', async () => {
  let envSeq = 0
  const bridgeLog: string[] = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => `env-${(envSeq += 1)}`,
    createCorrelationId: () => `corr-${envSeq}`,
  })

  const registerBothInstances = (): void => {
    runtime.registerInstance({
      parentCrewSessionId: 'crew-session',
      instanceId: 'instance-a',
      label: 'Project A',
      spaceKind: WorkspaceSpaceKind.Project,
      workspaceRoot: '/repo/a',
      runId: 'run-a',
      runKind: 'principal',
    })
    runtime.registerInstance({
      parentCrewSessionId: 'crew-session',
      instanceId: 'instance-b',
      label: 'Project B',
      spaceKind: WorkspaceSpaceKind.Project,
      workspaceRoot: '/repo/b',
      runId: 'run-b',
      runKind: 'background',
    })
  }

  const completed = (
    input: { envelope: { envelopeId: string; correlationId: string } },
    summary: string
  ) => ({
    envelopeId: input.envelope.envelopeId,
    correlationId: input.envelope.correlationId,
    status: WorkspaceEnvelopeStatus.Completed,
    summary,
    artifacts: [],
  })

  // Turn 1
  registerBothInstances()
  runtime.setExecutionBridge({
    runDelegate: async (input) => {
      bridgeLog.push('turn-1')
      return completed(input, 'result from turn 1')
    },
  })
  const firstResult = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read package.json scripts.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'delegate-turn-1',
    contextRefs: [],
  })
  assert.equal(firstResult.summary, 'result from turn 1')
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'completed')

  // Turn 2: the same session-scoped runtime is reused. Re-registration is idempotent and must
  // not reset the persisted run projection; the execution bridge is re-bound for the new turn.
  registerBothInstances()
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'completed')
  runtime.setExecutionBridge({
    runDelegate: async (input) => {
      bridgeLog.push('turn-2')
      return completed(input, 'result from turn 2')
    },
  })
  const secondResult = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read it again.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'delegate-turn-2',
    contextRefs: [],
  })
  assert.equal(secondResult.summary, 'result from turn 2')
  assert.deepEqual(bridgeLog, ['turn-1', 'turn-2'])
  assert.equal(runtime.registry.getAgentRunForInstance('instance-b')?.runId, 'run-b')
})

test('WorkspaceCrewRuntime reconciles orphan active lanes as interrupted records', () => {
  const runtime = new WorkspaceCrewRuntime()
  registerProjectPair(runtime)
  runtime.registry.setInstanceStatus('instance-a', 'blocked')
  runtime.registry.setInstanceStatus('instance-b', 'running')

  const reconciled = runtime.reconcileOrphanLanes('crew-session')

  assert.deepEqual(
    reconciled.map((run) => ({
      runId: run.runId,
      runStatus: run.runStatus,
    })),
    [
      { runId: 'run-a', runStatus: 'interrupted' },
      { runId: 'run-b', runStatus: 'interrupted' },
    ]
  )
  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'suspended')
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'suspended')
})

test('WorkspaceCrewRuntime idle-suspends background lanes without marking runs interrupted', () => {
  const idleCallbacks: Array<() => void> = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    idleSuspendMs: 25,
    scheduleIdleSuspend: (callback, delayMs) => {
      assert.equal(delayMs, 25)
      idleCallbacks.push(callback)
      return () => undefined
    },
  })
  registerProjectPair(runtime)

  assert.equal(idleCallbacks.length, 1)
  assert.equal(
    runtime.buildDebugSnapshot('crew-session').reaperSnapshot.idleSuspendPendingCount,
    1
  )
  idleCallbacks[0]?.()

  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'suspended')
  assert.equal(runtime.registry.getAgentRun('run-b')?.runStatus, 'suspended')
  assert.equal(
    runtime.buildDebugSnapshot('crew-session').reaperSnapshot.idleSuspendPendingCount,
    0
  )
})

test('WorkspaceCrewRuntime resumes an idle-suspended target before delegate execution', async () => {
  const idleCallbacks: Array<() => void> = []
  const bridgeStatuses: string[] = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    idleSuspendMs: 25,
    scheduleIdleSuspend: (callback) => {
      idleCallbacks.push(callback)
      return () => undefined
    },
    createEnvelopeId: () => 'env-resume-suspended',
    createCorrelationId: () => 'correlation-resume-suspended',
    executionBridge: {
      runDelegate: async (input) => {
        bridgeStatuses.push(input.targetInstance.status)
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'resumed target executed',
          artifacts: [],
        }
      },
    },
  })
  registerProjectPair(runtime)

  idleCallbacks[0]?.()
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'suspended')

  const result = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Read after idle suspend.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'delegate-resume-suspended',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Completed)
  assert.deepEqual(bridgeStatuses, ['running'])
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'idle')
  assert.equal(runtime.registry.getAgentRun('run-b')?.runStatus, 'idle')
})

test('WorkspaceCrewRuntime dispose cancels pending idle suspend timers', () => {
  let cancelledTimers = 0
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    idleSuspendMs: 25,
    scheduleIdleSuspend: () => () => {
      cancelledTimers += 1
    },
  })
  registerProjectPair(runtime)

  runtime.dispose()

  assert.equal(cancelledTimers, 1)
})

test('WorkspaceCrewRuntime notify returns accepted while target lane executes asynchronously', async () => {
  const bridgeInputs: Array<{ envelopeId: string; verb: string; targetStatus: string }> = []
  let releaseNotify!: () => void
  const notifyRelease = new Promise<void>((resolve) => {
    releaseNotify = resolve
  })
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-notify',
    createCorrelationId: () => 'corr-notify',
    executionBridge: {
      runDelegate: async (input) => {
        bridgeInputs.push({
          envelopeId: input.envelope.envelopeId,
          verb: input.envelope.verb,
          targetStatus: input.targetInstance.status,
        })
        await notifyRelease
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'notification processed',
          artifacts: [],
        }
      },
    },
  })
  registerProjectPair(runtime)

  const result = await runtime.submitFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'notify',
    prompt: 'Refresh your local analysis cache.',
    readonly: true,
    priority: 'background',
    deadlineMs: 5_000,
    idempotencyKey: 'notify-async',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Accepted)
  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'idle')

  await flushMicrotasks()
  assert.deepEqual(bridgeInputs, [
    { envelopeId: 'env-notify', verb: 'notify', targetStatus: 'running' },
  ])
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'running')

  releaseNotify()
  await flushMicrotasks()

  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'idle')
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'completed')
})

function registerProjectPair(runtime: WorkspaceCrewRuntime): void {
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-a',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-b',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
  })
}

test('WorkspaceCrewRuntime routes a write delegate to the target lane with readonly=false', async () => {
  const bridgeInputs: Array<{ readonly: boolean; root: Nullable<string> }> = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-write',
    createCorrelationId: () => 'corr-write',
    executionBridge: {
      runDelegate: async (input) => {
        bridgeInputs.push({
          readonly: input.envelope.constraints.readonly,
          root: input.workspaceRoot,
        })
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'applied the edit',
          artifacts: [],
        }
      },
    },
  })
  registerProjectPair(runtime)

  const result = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Apply the patch to package.json.',
    readonly: false,
    deadlineMs: 5_000,
    idempotencyKey: 'write-1',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Completed)
  // Write delegates carry readonly=false to the lane; the workspace-mutate lease is acquired by
  // SubAgentDispatcher for the write-scoped sub-agent, not re-acquired here.
  assert.deepEqual(bridgeInputs, [{ readonly: false, root: '/repo/b' }])
  assert.equal(runtime.registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(runtime.registry.getInstance('instance-b')?.status, 'idle')
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'completed')
})

test('WorkspaceCrewRuntime rejects a write delegate when the target is not a project workspace', async () => {
  let bridgeCalls = 0
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-write-sys',
    createCorrelationId: () => 'corr-write-sys',
    executionBridge: {
      runDelegate: async (input) => {
        bridgeCalls += 1
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'should not run',
          artifacts: [],
        }
      },
    },
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-a',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-sys',
    label: 'System',
    spaceKind: WorkspaceSpaceKind.System,
    runId: 'run-sys',
    runKind: 'background',
  })

  const result = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-sys',
    verb: 'delegate',
    prompt: 'Apply the patch.',
    readonly: false,
    deadlineMs: 5_000,
    idempotencyKey: 'write-sys',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Rejected)
  assert.equal(result.error?.code, 'write-target-not-project')
  assert.equal(bridgeCalls, 0)
})

test('WorkspaceCrewRuntime rejects a write delegate when the target project has no workspace root', async () => {
  let bridgeCalls = 0
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'env-write-noroot',
    createCorrelationId: () => 'corr-write-noroot',
    executionBridge: {
      runDelegate: async (input) => {
        bridgeCalls += 1
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'should not run',
          artifacts: [],
        }
      },
    },
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-a',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-b',
    label: 'Project B (no root)',
    spaceKind: WorkspaceSpaceKind.Project,
    runId: 'run-b',
    runKind: 'background',
  })

  const result = await runtime.delegateFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'delegate',
    prompt: 'Apply the patch.',
    readonly: false,
    deadlineMs: 5_000,
    idempotencyKey: 'write-noroot',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Rejected)
  assert.equal(result.error?.code, 'write-target-missing-root')
  assert.equal(bridgeCalls, 0)
})
