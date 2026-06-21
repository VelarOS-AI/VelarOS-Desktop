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

test('WorkspaceCrewRuntime rejects accepted delegate work when the target cannot acquire a running slot', async () => {
  class TargetBudgetBroker extends WorkspaceCrewBroker {
    private markCount = 0

    public override markInstanceRunning(instanceId: string): boolean {
      this.markCount += 1
      if (this.markCount === 2) return false
      return super.markInstanceRunning(instanceId)
    }
  }

  const bridgeCalls: unknown[] = []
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

  const result = await runtime.submitFromInstance('instance-a', {
    targetInstanceId: 'instance-b',
    verb: 'query',
    prompt: 'Check target status.',
    readonly: true,
    priority: 'high',
    deadlineMs: 5_000,
    idempotencyKey: 'query-budget-target',
    contextRefs: [],
  })

  assert.equal(result.status, WorkspaceEnvelopeStatus.Rejected)
  assert.equal(result.error?.code, 'running-budget-exhausted')
  assert.equal(broker.mailboxDepth('instance-b'), 0)
  assert.equal(bridgeCalls.length, 0)
  assert.equal(registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(registry.getInstance('instance-b')?.status, 'idle')
  assert.equal(registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'rejected')
})

test('WorkspaceCrewRuntime submits notify envelopes without spawning a worker', async () => {
  const bridgeCalls: unknown[] = []
  const runtime = new WorkspaceCrewRuntime({
    now: () => 1_700_000_000_000,
    createEnvelopeId: () => 'notify-env-1',
    createCorrelationId: () => 'notify-correlation-1',
    executionBridge: {
      runDelegate: async (input) => {
        bridgeCalls.push(input)
        throw new Error('notify should not run a worker')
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
  assert.equal(runtime.broker.mailboxDepth('instance-b'), 1)
  assert.equal(bridgeCalls.length, 0)
  assert.equal(runtime.registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'accepted')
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
