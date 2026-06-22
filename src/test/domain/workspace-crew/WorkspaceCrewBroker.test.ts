/**
 * @test-meta
 * title: Workspace Crew broker
 * summary: 领域 · 多工作区 Crew Runtime：验证 Phase 0 协议、调度、future、debug 与 run 投影边界。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  groupAgentRunsByWorkspace,
  mapWorkspaceEnvelopeStatusToExecutionTaskStatus,
  PriorityMailbox,
  WorkspaceCrewBroker,
  type WorkspaceEnvelope,
  WorkspaceInstanceRegistry,
  WorkspaceRunStatus,
} from '@velaros/agent-runtime'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

const StartedAt = 1_700_000_000_000

function createRegistry(): WorkspaceInstanceRegistry {
  const registry = new WorkspaceInstanceRegistry({ now: () => StartedAt })
  registry.registerInstance({
    instanceId: 'instance-a',
    parentCrewSessionId: 'crew-session',
    laneSourceSessionId: 'crew-session:lane:a',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    root: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
    title: 'Project A principal',
  })
  registry.registerInstance({
    instanceId: 'instance-b',
    parentCrewSessionId: 'crew-session',
    laneSourceSessionId: 'crew-session:lane:b',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    root: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
    title: 'Project B delegate',
  })
  return registry
}

function createEnvelope(patch: Partial<WorkspaceEnvelope> = {}): WorkspaceEnvelope {
  return {
    envelopeId: 'env-1',
    fromInstanceId: 'instance-a',
    toInstanceId: 'instance-b',
    verb: 'delegate',
    priority: 'normal',
    correlationId: 'correlation-1',
    causationChain: ['instance-a'],
    prompt: 'Read the target workspace package.json and summarize scripts.',
    contextRefs: [
      {
        artifactId: 'artifact-1',
        kind: 'file',
        label: 'request.md',
        ref: 'sha256:abc',
      },
    ],
    constraints: {
      readonly: true,
      deadlineMs: 1_000,
      idempotencyKey: 'idem-1',
    },
    ...patch,
  }
}

test('WorkspaceCrewBroker rejects invalid envelopes before mailbox admission', () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({
    registry,
    minDeadlineMs: 50,
    now: () => StartedAt,
  })

  const missingTarget = broker.submitEnvelope(createEnvelope({
    envelopeId: 'missing-target',
    toInstanceId: 'missing-instance',
    constraints: {
      readonly: true,
      deadlineMs: 1_000,
      idempotencyKey: 'missing-target',
    },
  }))
  assert.equal(missingTarget.kind, 'rejected')
  assert.equal(missingTarget.result.status, 'rejected')
  assert.match(missingTarget.result.error?.message ?? '', /target instance/i)

  const missingDeadline = broker.submitEnvelope(createEnvelope({
    envelopeId: 'missing-deadline',
    constraints: {
      readonly: true,
      idempotencyKey: 'missing-deadline',
    },
  }))
  assert.equal(missingDeadline.kind, 'rejected')
  assert.equal(missingDeadline.result.status, 'rejected')
  assert.match(missingDeadline.result.error?.message ?? '', /deadline/i)

  const loop = broker.submitEnvelope(createEnvelope({
    envelopeId: 'loop',
    causationChain: ['instance-a', 'instance-b'],
    constraints: {
      readonly: true,
      deadlineMs: 1_000,
      idempotencyKey: 'loop',
    },
  }))
  assert.equal(loop.kind, 'rejected')
  assert.equal(loop.result.status, 'rejected')
  assert.match(loop.result.error?.message ?? '', /causation/i)
  assert.equal(broker.mailboxDepth('instance-b'), 0)
})

test('PriorityMailbox orders interrupts before high, normal, and background envelopes', () => {
  const mailbox = new PriorityMailbox()
  mailbox.enqueue(createEnvelope({
    envelopeId: 'normal',
    priority: 'normal',
    constraints: { readonly: true, deadlineMs: 1_000, idempotencyKey: 'normal' },
  }), StartedAt)
  mailbox.enqueue(createEnvelope({
    envelopeId: 'background',
    priority: 'background',
    constraints: { readonly: true, deadlineMs: 1_000, idempotencyKey: 'background' },
  }), StartedAt + 1)
  mailbox.enqueue(createEnvelope({
    envelopeId: 'interrupt',
    priority: 'interrupt',
    constraints: { readonly: true, deadlineMs: 1_000, idempotencyKey: 'interrupt' },
  }), StartedAt + 2)
  mailbox.enqueue(createEnvelope({
    envelopeId: 'high',
    priority: 'high',
    constraints: { readonly: true, deadlineMs: 1_000, idempotencyKey: 'high' },
  }), StartedAt + 3)

  assert.deepEqual(
    mailbox.drain('instance-b').map((entry) => entry.envelope.envelopeId),
    ['interrupt', 'high', 'normal', 'background']
  )
})

test('WorkspaceCrewBroker admits notify envelopes without creating blocking futures', () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({ registry, now: () => StartedAt })

  const notify = broker.submitEnvelope(createEnvelope({
    envelopeId: 'notify-1',
    verb: 'notify',
    priority: 'background',
    constraints: {
      readonly: true,
      deadlineMs: 1_000,
      idempotencyKey: 'notify-1',
    },
  }))

  assert.equal(notify.kind, 'accepted')
  assert.equal(notify.future, null)
  assert.equal(broker.mailboxDepth('instance-b'), 1)
  assert.equal(registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'accepted')
  assert.deepEqual(
    broker.drainMailbox('instance-b').map((entry) => entry.envelope.envelopeId),
    ['notify-1']
  )
})

test('WorkspaceCrewBroker forces query envelopes to be readonly with short deadlines', () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({
    registry,
    maxQueryDeadlineMs: 250,
    now: () => StartedAt,
  })

  const writeQuery = broker.submitEnvelope(createEnvelope({
    envelopeId: 'query-write',
    verb: 'query',
    constraints: {
      readonly: false,
      deadlineMs: 100,
      idempotencyKey: 'query-write',
    },
  }))
  assert.equal(writeQuery.kind, 'rejected')
  assert.equal(writeQuery.result.status, 'rejected')
  assert.match(writeQuery.result.error?.message ?? '', /readonly/i)

  const slowQuery = broker.submitEnvelope(createEnvelope({
    envelopeId: 'query-slow',
    verb: 'query',
    constraints: {
      readonly: true,
      deadlineMs: 500,
      idempotencyKey: 'query-slow',
    },
  }))
  assert.equal(slowQuery.kind, 'rejected')
  assert.match(slowQuery.result.error?.message ?? '', /deadline/i)

  const acceptedQuery = broker.submitEnvelope(createEnvelope({
    envelopeId: 'query-ok',
    verb: 'query',
    constraints: {
      readonly: true,
      deadlineMs: 200,
      idempotencyKey: 'query-ok',
    },
  }))
  assert.equal(acceptedQuery.kind, 'accepted')
  assert.notEqual(acceptedQuery.future, null)
})

test('WorkspaceCrewBroker presence summarizes status and mailbox depth without transcript refs', () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({ registry, now: () => StartedAt })
  broker.submitEnvelope(createEnvelope({
    envelopeId: 'presence-notify',
    verb: 'notify',
    priority: 'background',
    constraints: {
      readonly: true,
      deadlineMs: 1_000,
      idempotencyKey: 'presence-notify',
    },
  }))
  broker.markInstanceRunning('instance-a')

  const presence = broker.buildPresenceSnapshot('crew-session')

  assert.deepEqual(presence.instances.map((instance) => ({
    instanceId: instance.instanceId,
    status: instance.status,
    mailboxDepth: instance.mailboxDepth,
    runStatus: instance.runStatus,
    lastEnvelopeStatus: instance.lastEnvelopeStatus,
  })), [
    {
      instanceId: 'instance-a',
      status: 'running',
      mailboxDepth: 0,
      runStatus: 'running',
      lastEnvelopeStatus: null,
    },
    {
      instanceId: 'instance-b',
      status: 'idle',
      mailboxDepth: 1,
      runStatus: 'idle',
      lastEnvelopeStatus: 'accepted',
    },
  ])
  const serialized = JSON.stringify(presence)
  assert.doesNotMatch(serialized, /transcriptRef|debugRef|chat-session:/u)
})

test('WorkspaceCrewBroker deduplicates idempotent envelopes without duplicating mailbox work', () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({ registry, now: () => StartedAt })

  const first = broker.submitEnvelope(createEnvelope())
  const duplicate = broker.submitEnvelope(createEnvelope({
    envelopeId: 'env-duplicate',
    constraints: {
      readonly: true,
      deadlineMs: 1_000,
      idempotencyKey: 'idem-1',
    },
  }))

  assert.equal(first.kind, 'accepted')
  assert.equal(duplicate.kind, 'duplicate')
  assert.equal(duplicate.existingEnvelopeId, 'env-1')
  assert.equal(broker.mailboxDepth('instance-b'), 1)
})

test('waiting on a future blocks the requester and releases the broker running slot', () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({
    registry,
    maxRunningInstancesPerSession: 1,
    now: () => StartedAt,
  })

  broker.markInstanceRunning('instance-a')
  assert.equal(broker.getRunningInstanceCount('crew-session'), 1)
  const accepted = broker.submitEnvelope(createEnvelope())
  assert.equal(accepted.kind, 'accepted')

  broker.blockInstanceOnFuture('instance-a', 'env-1')

  assert.equal(registry.getInstance('instance-a')?.status, 'blocked')
  assert.equal(registry.getAgentRun('run-a')?.runStatus, WorkspaceRunStatus.Blocked)
  assert.equal(broker.getRunningInstanceCount('crew-session'), 0)
})

test('WorkspaceCrewBroker defaults allow higher readonly concurrency per target instance', () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({ registry, now: () => StartedAt })

  for (let index = 1; index <= 3; index += 1) {
    broker.submitEnvelope(createEnvelope({
      envelopeId: `readonly-${index}`,
      correlationId: `correlation-readonly-${index}`,
      constraints: {
        readonly: true,
        deadlineMs: 1_000,
        idempotencyKey: `readonly-${index}`,
      },
    }))
  }

  assert.equal(broker.startNextEnvelopeForInstance('instance-b').kind, 'started')
  assert.equal(broker.startNextEnvelopeForInstance('instance-b').kind, 'started')
  assert.equal(broker.startNextEnvelopeForInstance('instance-b').kind, 'started')
})

test('WorkspaceCrewBroker caps write workers without head-of-line blocking readonly workers', () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({
    registry,
    maxReadonlyWorkersPerInstance: 3,
    maxWriteWorkersPerInstance: 1,
    now: () => StartedAt,
  })

  broker.submitEnvelope(createEnvelope({
    envelopeId: 'write-1',
    correlationId: 'correlation-write-1',
    constraints: {
      readonly: false,
      deadlineMs: 1_000,
      idempotencyKey: 'write-1',
    },
  }))
  broker.submitEnvelope(createEnvelope({
    envelopeId: 'write-2',
    correlationId: 'correlation-write-2',
    constraints: {
      readonly: false,
      deadlineMs: 1_000,
      idempotencyKey: 'write-2',
    },
  }))
  broker.submitEnvelope(createEnvelope({
    envelopeId: 'readonly-after-write-1',
    correlationId: 'correlation-readonly-after-write-1',
    constraints: {
      readonly: true,
      deadlineMs: 1_000,
      idempotencyKey: 'readonly-after-write-1',
    },
  }))
  broker.submitEnvelope(createEnvelope({
    envelopeId: 'readonly-after-write-2',
    correlationId: 'correlation-readonly-after-write-2',
    constraints: {
      readonly: true,
      deadlineMs: 1_000,
      idempotencyKey: 'readonly-after-write-2',
    },
  }))

  const firstWrite = broker.startNextEnvelopeForInstance('instance-b')
  assert.equal(firstWrite.kind, 'started')
  assert.equal(firstWrite.kind === 'started' ? firstWrite.envelope.envelopeId : null, 'write-1')

  const firstRead = broker.startNextEnvelopeForInstance('instance-b')
  assert.equal(firstRead.kind, 'started')
  assert.equal(
    firstRead.kind === 'started' ? firstRead.envelope.envelopeId : null,
    'readonly-after-write-1'
  )

  const secondRead = broker.startNextEnvelopeForInstance('instance-b')
  assert.equal(secondRead.kind, 'started')
  assert.equal(
    secondRead.kind === 'started' ? secondRead.envelope.envelopeId : null,
    'readonly-after-write-2'
  )

  assert.equal(broker.startNextEnvelopeForInstance('instance-b').kind, 'busy')

  broker.resolveEnvelope('write-1', {
    envelopeId: 'write-1',
    correlationId: 'correlation-write-1',
    status: 'completed',
    summary: 'write one complete',
    artifacts: [],
  })

  const secondWrite = broker.startNextEnvelopeForInstance('instance-b')
  assert.equal(secondWrite.kind, 'started')
  assert.equal(secondWrite.kind === 'started' ? secondWrite.envelope.envelopeId : null, 'write-2')
})

test('deadline reaper resolves waiters and releases target running slots', async () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({
    registry,
    maxRunningInstancesPerSession: 1,
    now: () => StartedAt,
  })

  assert.equal(broker.markInstanceRunning('instance-a'), true)
  const accepted = broker.submitEnvelope(createEnvelope({
    constraints: {
      readonly: true,
      deadlineMs: 100,
      idempotencyKey: 'deadline-reaper-cleanup',
    },
  }))
  assert.equal(accepted.kind, 'accepted')
  assert.notEqual(accepted.future, null)
  assert.equal(broker.blockInstanceOnFuture('instance-a', 'env-1'), true)
  const started = broker.startNextEnvelopeForInstance('instance-b')
  assert.equal(started.kind, 'started')
  assert.equal(broker.getRunningInstanceCount('crew-session'), 1)

  const timedOut = broker.expireDeadlines(StartedAt + 101)
  const futureResult = await accepted.future!.promise

  assert.equal(timedOut[0]?.status, 'timeout')
  assert.equal(futureResult.status, 'timeout')
  assert.equal(registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(registry.getInstance('instance-b')?.status, 'idle')
  assert.equal(broker.getRunningInstanceCount('crew-session'), 0)
  assert.equal(registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'timeout')
})

test('WorkspaceCrewBroker cancelInstance resolves pending futures and unblocks waiters', async () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({ registry, now: () => StartedAt })
  broker.markInstanceRunning('instance-a')
  const accepted = broker.submitEnvelope(createEnvelope())
  assert.equal(accepted.kind, 'accepted')
  assert.notEqual(accepted.future, null)
  broker.blockInstanceOnFuture('instance-a', 'env-1')

  const cancelled = broker.cancelInstance('instance-b', 'user stopped Project B lane')
  const futureResult = await accepted.future!.promise

  assert.equal(cancelled[0]?.status, 'cancelled')
  assert.equal(futureResult.status, 'cancelled')
  assert.equal(broker.mailboxDepth('instance-b'), 0)
  assert.equal(registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(registry.getInstance('instance-b')?.status, 'suspended')
  assert.equal(registry.getAgentRun('run-b')?.runStatus, 'interrupted')
})

test('WorkspaceInstanceRegistry reconciles restart orphan lanes as interrupted records', () => {
  const registry = createRegistry()
  registry.setInstanceStatus('instance-a', 'running')
  registry.setInstanceStatus('instance-b', 'blocked')

  const reconciled = registry.reconcileOrphanLanes('crew-session')

  assert.deepEqual(reconciled.map((run) => ({
    runId: run.runId,
    runStatus: run.runStatus,
  })), [
    { runId: 'run-a', runStatus: 'interrupted' },
    { runId: 'run-b', runStatus: 'interrupted' },
  ])
  assert.equal(registry.getInstance('instance-a')?.status, 'suspended')
  assert.equal(registry.getInstance('instance-b')?.status, 'suspended')
})

test('Correlation futures map result, timeout, and cancel statuses without extending ExecutionStatus', () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({ registry, now: () => StartedAt })
  const accepted = broker.submitEnvelope(createEnvelope())
  assert.equal(accepted.kind, 'accepted')

  const completed = broker.resolveEnvelope('env-1', {
    envelopeId: 'env-1',
    correlationId: 'correlation-1',
    status: 'completed',
    summary: 'Project B has a test script.',
    artifacts: [],
  })
  assert.equal(completed.status, 'completed')
  assert.equal(mapWorkspaceEnvelopeStatusToExecutionTaskStatus('completed'), 'completed')
  assert.equal(mapWorkspaceEnvelopeStatusToExecutionTaskStatus('timeout'), 'failed')
  assert.equal(mapWorkspaceEnvelopeStatusToExecutionTaskStatus('cancelled'), 'aborted')

  broker.submitEnvelope(createEnvelope({
    envelopeId: 'env-timeout',
    correlationId: 'correlation-timeout',
    constraints: {
      readonly: true,
      deadlineMs: 100,
      idempotencyKey: 'timeout',
    },
  }))
  const timedOut = broker.expireDeadlines(StartedAt + 101)
  assert.equal(timedOut[0]?.status, 'timeout')

  broker.submitEnvelope(createEnvelope({
    envelopeId: 'env-cancel',
    correlationId: 'correlation-cancel',
    constraints: {
      readonly: true,
      deadlineMs: 1_000,
      idempotencyKey: 'cancel',
    },
  }))
  const cancelled = broker.cancelEnvelope('env-cancel', 'user stopped lane')
  assert.equal(cancelled.status, 'cancelled')
})

test('WorkspaceInstanceRegistry separates lane source sessions and creates thin visible agent runs', () => {
  const registry = createRegistry()

  assert.throws(
    () =>
      registry.registerInstance({
        instanceId: 'instance-c',
        parentCrewSessionId: 'crew-session',
        laneSourceSessionId: 'crew-session',
        label: 'Bad lane',
        spaceKind: WorkspaceSpaceKind.Project,
        root: '/repo/c',
        runId: 'run-c',
        runKind: 'background',
        title: 'Invalid',
      }),
    /laneSourceSessionId/
  )
  assert.throws(
    () =>
      registry.registerInstance({
        instanceId: 'instance-c',
        parentCrewSessionId: 'crew-session',
        laneSourceSessionId: 'crew-session:lane:b',
        label: 'Duplicate lane',
        spaceKind: WorkspaceSpaceKind.Project,
        root: '/repo/c',
        runId: 'run-c',
        runKind: 'background',
        title: 'Invalid',
      }),
    /unique/
  )

  const run = registry.getAgentRun('run-b')
  assert.equal(run?.parentCrewSessionId, 'crew-session')
  assert.equal(run?.instanceId, 'instance-b')
  assert.equal(run?.laneSourceSessionId, 'crew-session:lane:b')
  assert.equal(run?.transcriptRef, 'chat-session:crew-session:lane:b')
  assert.equal(run?.debugRef, 'chat-debug:crew-session:lane:b')
  assert.equal(run?.lastEnvelopeStatus, null)
})

test('AgentRunRecord grouping keeps crew workspace runs out of ordinary flat session lists', () => {
  const registry = createRegistry()
  const grouped = groupAgentRunsByWorkspace(registry.listAgentRunsByCrew('crew-session'))

  assert.deepEqual(grouped.map((group) => ({
    instanceId: group.instanceId,
    parentCrewSessionId: group.parentCrewSessionId,
    spaceKind: group.spaceKind,
    workspaceRoot: group.workspaceRoot,
    runIds: group.runs.map((run) => run.runId),
  })), [
    {
      instanceId: 'instance-a',
      parentCrewSessionId: 'crew-session',
      spaceKind: WorkspaceSpaceKind.Project,
      workspaceRoot: '/repo/a',
      runIds: ['run-a'],
    },
    {
      instanceId: 'instance-b',
      parentCrewSessionId: 'crew-session',
      spaceKind: WorkspaceSpaceKind.Project,
      workspaceRoot: '/repo/b',
      runIds: ['run-b'],
    },
  ])
})

test('crew debug events carry identity fields and scoped snapshots do not leak raw transcript payloads', () => {
  const registry = createRegistry()
  const broker = new WorkspaceCrewBroker({ registry, now: () => StartedAt })
  broker.submitEnvelope(createEnvelope({ prompt: 'safe delegated prompt' }))
  broker.recordDebugEvent({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-b',
    laneSourceSessionId: 'crew-session:lane:b',
    runId: 'run-b',
    envelopeId: 'env-1',
    correlationId: 'correlation-1',
    causationChain: ['instance-a'],
    kind: 'worker-trace',
    payload: {
      summary: 'B run finished',
      rawTranscript: 'SECRET_B_TRANSCRIPT',
      messageHistory: ['SECRET_HISTORY'],
    },
  })

  const events = broker.listDebugEvents('crew-session')
  assert.ok(events.length >= 2)
  for (const event of events) {
    assert.equal(event.parentCrewSessionId, 'crew-session')
    assert.ok(event.instanceId)
    assert.ok(Object.hasOwn(event, 'laneSourceSessionId'))
    assert.ok(Object.hasOwn(event, 'runId'))
    assert.ok(Object.hasOwn(event, 'envelopeId'))
    assert.ok(Object.hasOwn(event, 'correlationId'))
    assert.equal(typeof event.sequence, 'number')
  }

  const runSnapshot = broker.buildDebugSnapshot('crew-session', {
    kind: 'run',
    runId: 'run-a',
  })
  const serialized = JSON.stringify(runSnapshot)
  assert.doesNotMatch(serialized, /SECRET_B_TRANSCRIPT/u)
  assert.doesNotMatch(serialized, /SECRET_HISTORY/u)
  assert.doesNotMatch(serialized, /rawTranscript/u)
  assert.equal(runSnapshot.selectedScope.kind, 'run')
  assert.deepEqual(runSnapshot.runs.map((run) => run.runId), ['run-a'])

  const crewSnapshot = broker.buildDebugSnapshot('crew-session', { kind: 'crew' })
  assert.deepEqual(crewSnapshot.deadlineSnapshot, {
    pendingCount: 1,
    nextDeadlineAt: StartedAt + 1_000,
    futures: [
      {
        envelopeId: 'env-1',
        correlationId: 'correlation-1',
        fromInstanceId: 'instance-a',
        toInstanceId: 'instance-b',
        deadlineAt: StartedAt + 1_000,
        state: 'pending',
        resultStatus: null,
      },
    ],
  })
  assert.deepEqual(crewSnapshot.reaperSnapshot, {
    deadlinePendingCount: 1,
    idleSuspendPendingCount: 0,
    pendingCleanupCount: 1,
    activeRunCount: 0,
    blockedRunCount: 0,
    suspendedRunCount: 0,
    interruptedRunCount: 0,
    cancellableEnvelopeCount: 1,
    terminalEnvelopeCount: 0,
  })
  assert.deepEqual(crewSnapshot.envelopes[0]?.future, {
    envelopeId: 'env-1',
    correlationId: 'correlation-1',
    fromInstanceId: 'instance-a',
    toInstanceId: 'instance-b',
    deadlineAt: StartedAt + 1_000,
    state: 'pending',
    resultStatus: null,
  })
})

test('cancelInstance keeps a requester blocked while it still awaits other delegates', () => {
  const registry = createRegistry()
  registry.registerInstance({
    instanceId: 'instance-c',
    parentCrewSessionId: 'crew-session',
    laneSourceSessionId: 'crew-session:lane:c',
    label: 'Project C',
    spaceKind: WorkspaceSpaceKind.Project,
    root: '/repo/c',
    runId: 'run-c',
    runKind: 'background',
    title: 'Project C delegate',
  })
  const broker = new WorkspaceCrewBroker({ registry, now: () => StartedAt })

  broker.submitEnvelope(
    createEnvelope({
      envelopeId: 'env-ab',
      correlationId: 'corr-ab',
      toInstanceId: 'instance-b',
      constraints: { readonly: true, deadlineMs: 5_000, idempotencyKey: 'idem-ab' },
    })
  )
  broker.submitEnvelope(
    createEnvelope({
      envelopeId: 'env-ac',
      correlationId: 'corr-ac',
      toInstanceId: 'instance-c',
      constraints: { readonly: true, deadlineMs: 5_000, idempotencyKey: 'idem-ac' },
    })
  )
  broker.blockInstanceOnFuture('instance-a', 'env-ab')
  broker.blockInstanceOnFuture('instance-a', 'env-ac')
  assert.equal(registry.getInstance('instance-a')?.status, 'blocked')

  // Cancelling one target must not prematurely idle the requester: it still awaits env-ac.
  broker.cancelInstance('instance-b')
  assert.equal(registry.getInstance('instance-a')?.status, 'blocked')

  // Cancelled envelope debug events map status -> execution task status (cancelled -> aborted).
  const cancelledEvents = broker
    .listDebugEvents('crew-session')
    .filter((event) => event.envelopeId === 'env-ab' && event.kind === 'envelope-cancelled')
  assert.ok(cancelledEvents.length >= 1)
  assert.equal(cancelledEvents.at(-1)?.payload.executionTaskStatus, 'aborted')

  // Once the last awaited delegate is cancelled the requester is released to idle.
  broker.cancelInstance('instance-c')
  assert.equal(registry.getInstance('instance-a')?.status, 'idle')
})
