/**
 * @test-meta
 * title: Workspace Crew envelope ledger
 * summary: 领域 · Crew 信封台账：验证协议校验、幂等去重、终态生命周期、presence/debug 投影边界。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  createWorkspaceEnvelopeResult,
  groupAgentRunsByWorkspace,
  mapWorkspaceEnvelopeStatusToExecutionTaskStatus,
  type WorkspaceEnvelope,
  WorkspaceEnvelopeLedger,
  WorkspaceInstanceRegistry,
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

test('WorkspaceEnvelopeLedger rejects invalid envelopes before admission', () => {
  const registry = createRegistry()
  const ledger = new WorkspaceEnvelopeLedger({ registry, now: () => StartedAt })

  const missingSource = ledger.submit(createEnvelope({ fromInstanceId: 'instance-x' }))
  assert.equal(missingSource.kind, 'rejected')
  assert.equal(missingSource.result.error?.code, 'source-instance-missing')

  const missingTarget = ledger.submit(createEnvelope({ toInstanceId: 'instance-x' }))
  assert.equal(missingTarget.kind, 'rejected')
  assert.equal(missingTarget.result.error?.code, 'target-instance-missing')

  const missingDeadline = ledger.submit(
    createEnvelope({
      constraints: { readonly: true, deadlineMs: 0, idempotencyKey: 'idem-deadline' },
    })
  )
  assert.equal(missingDeadline.result.error?.code, 'deadline-invalid')

  const missingIdempotency = ledger.submit(
    createEnvelope({
      constraints: { readonly: true, deadlineMs: 1_000, idempotencyKey: '  ' },
    })
  )
  assert.equal(missingIdempotency.result.error?.code, 'idempotency-key-missing')

  const causationLoop = ledger.submit(
    createEnvelope({
      causationChain: ['instance-b'],
      constraints: { readonly: true, deadlineMs: 1_000, idempotencyKey: 'idem-loop' },
    })
  )
  assert.equal(causationLoop.result.error?.code, 'causation-loop')

  const repeatedChain = ledger.submit(
    createEnvelope({
      causationChain: ['instance-a', 'instance-a'],
      constraints: { readonly: true, deadlineMs: 1_000, idempotencyKey: 'idem-repeat' },
    })
  )
  assert.equal(repeatedChain.result.error?.code, 'causation-loop')
})

test('WorkspaceEnvelopeLedger forces query envelopes to be readonly with short deadlines', () => {
  const registry = createRegistry()
  const ledger = new WorkspaceEnvelopeLedger({ registry, now: () => StartedAt })

  const writableQuery = ledger.submit(
    createEnvelope({
      verb: 'query',
      constraints: { readonly: false, deadlineMs: 1_000, idempotencyKey: 'query-write' },
    })
  )
  assert.equal(writableQuery.kind, 'rejected')
  assert.equal(writableQuery.result.error?.code, 'query-readonly-required')

  const slowQuery = ledger.submit(
    createEnvelope({
      verb: 'query',
      constraints: { readonly: true, deadlineMs: 120_000, idempotencyKey: 'query-slow' },
    })
  )
  assert.equal(slowQuery.kind, 'rejected')
  assert.equal(slowQuery.result.error?.code, 'query-deadline-too-long')

  const query = ledger.submit(
    createEnvelope({
      verb: 'query',
      constraints: { readonly: true, deadlineMs: 5_000, idempotencyKey: 'query-ok' },
    })
  )
  assert.equal(query.kind, 'accepted')
})

test('WorkspaceEnvelopeLedger deduplicates idempotent envelopes and returns the recorded result', () => {
  const registry = createRegistry()
  const ledger = new WorkspaceEnvelopeLedger({ registry, now: () => StartedAt })

  const accepted = ledger.submit(createEnvelope())
  assert.equal(accepted.kind, 'accepted')
  assert.equal(accepted.result.status, 'accepted')
  assert.equal(ledger.pendingEnvelopeCountFor('instance-b'), 1)

  const duplicate = ledger.submit(createEnvelope({ envelopeId: 'env-dup', correlationId: 'corr-dup' }))
  assert.equal(duplicate.kind, 'duplicate')
  assert.equal(duplicate.kind === 'duplicate' && duplicate.existingEnvelopeId, 'env-1')
  assert.equal(ledger.pendingEnvelopeCountFor('instance-b'), 1)

  ledger.resolveEnvelope('env-1', {
    envelopeId: 'env-1',
    correlationId: 'correlation-1',
    status: 'completed',
    summary: 'Project B has a test script.',
    artifacts: [],
  })
  const duplicateAfterResolve = ledger.submit(
    createEnvelope({ envelopeId: 'env-dup-2', correlationId: 'corr-dup-2' })
  )
  assert.equal(duplicateAfterResolve.kind, 'duplicate')
  assert.equal(duplicateAfterResolve.result.status, 'completed')
})

test('WorkspaceEnvelopeLedger lifecycle projects running and terminal statuses onto instances and runs', () => {
  const registry = createRegistry()
  const ledger = new WorkspaceEnvelopeLedger({ registry, now: () => StartedAt })

  ledger.submit(createEnvelope())
  ledger.blockRequesterOnEnvelope('instance-a', 'env-1')
  assert.equal(registry.getInstance('instance-a')?.status, 'blocked')

  ledger.markEnvelopeRunning('env-1')
  assert.equal(registry.getInstance('instance-b')?.status, 'running')
  assert.equal(registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'running')

  const completed = ledger.resolveEnvelope('env-1', {
    envelopeId: 'env-1',
    correlationId: 'correlation-1',
    status: 'completed',
    summary: 'Project B has a test script.',
    artifacts: [],
  })
  assert.equal(completed.status, 'completed')
  assert.equal(registry.getInstance('instance-a')?.status, 'idle')
  assert.equal(registry.getInstance('instance-b')?.status, 'idle')
  assert.equal(registry.getAgentRun('run-b')?.lastEnvelopeStatus, 'completed')

  // 终态幂等：后到的结果被忽略，原结果原样返回。
  const late = ledger.resolveEnvelope('env-1', {
    envelopeId: 'env-1',
    correlationId: 'correlation-1',
    status: 'failed',
    summary: 'late failure must be ignored',
    artifacts: [],
  })
  assert.equal(late.status, 'completed')
  assert.equal(mapWorkspaceEnvelopeStatusToExecutionTaskStatus('completed'), 'completed')
  assert.equal(mapWorkspaceEnvelopeStatusToExecutionTaskStatus('timeout'), 'failed')
  assert.equal(mapWorkspaceEnvelopeStatusToExecutionTaskStatus('cancelled'), 'aborted')
})

test('WorkspaceEnvelopeLedger keeps a busy target running until its last envelope settles', () => {
  const registry = createRegistry()
  const ledger = new WorkspaceEnvelopeLedger({ registry, now: () => StartedAt })

  ledger.submit(createEnvelope({ envelopeId: 'env-one', constraints: { readonly: true, deadlineMs: 1_000, idempotencyKey: 'one' } }))
  ledger.submit(createEnvelope({ envelopeId: 'env-two', constraints: { readonly: true, deadlineMs: 1_000, idempotencyKey: 'two' } }))
  ledger.markEnvelopeRunning('env-one')
  ledger.markEnvelopeRunning('env-two')
  assert.equal(registry.getInstance('instance-b')?.status, 'running')

  ledger.resolveEnvelope(
    'env-one',
    createWorkspaceEnvelopeResult({
      envelope: ledger.getEnvelope('env-one')!,
      status: 'completed',
      summary: 'first done',
    })
  )
  assert.equal(registry.getInstance('instance-b')?.status, 'running')

  ledger.resolveEnvelope(
    'env-two',
    createWorkspaceEnvelopeResult({
      envelope: ledger.getEnvelope('env-two')!,
      status: 'completed',
      summary: 'second done',
    })
  )
  assert.equal(registry.getInstance('instance-b')?.status, 'idle')
})

test('WorkspaceEnvelopeLedger presence summarizes status and pending depth without transcript refs', () => {
  const registry = createRegistry()
  const ledger = new WorkspaceEnvelopeLedger({ registry, now: () => StartedAt })
  ledger.submit(createEnvelope())

  const presence = ledger.buildPresenceSnapshot('crew-session')

  assert.equal(presence.parentCrewSessionId, 'crew-session')
  assert.deepEqual(
    presence.instances.map((instance) => ({
      instanceId: instance.instanceId,
      status: instance.status,
      mailboxDepth: instance.mailboxDepth,
      runId: instance.runId,
      runKind: instance.runKind,
      lastEnvelopeStatus: instance.lastEnvelopeStatus,
    })),
    [
      {
        instanceId: 'instance-a',
        status: 'idle',
        mailboxDepth: 0,
        runId: 'run-a',
        runKind: 'principal',
        lastEnvelopeStatus: null,
      },
      {
        instanceId: 'instance-b',
        status: 'idle',
        mailboxDepth: 1,
        runId: 'run-b',
        runKind: 'background',
        lastEnvelopeStatus: 'accepted',
      },
    ]
  )
  const serialized = JSON.stringify(presence)
  assert.doesNotMatch(serialized, /transcriptRef/u)
  assert.doesNotMatch(serialized, /debugRef/u)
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
  const ledger = new WorkspaceEnvelopeLedger({ registry, now: () => StartedAt })
  ledger.submit(createEnvelope({ prompt: 'safe delegated prompt' }))
  ledger.recordDebugEvent({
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

  const events = ledger.listDebugEvents('crew-session')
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

  const runSnapshot = ledger.buildDebugSnapshot('crew-session', {
    kind: 'run',
    runId: 'run-a',
  })
  const serialized = JSON.stringify(runSnapshot)
  assert.doesNotMatch(serialized, /SECRET_B_TRANSCRIPT/u)
  assert.doesNotMatch(serialized, /SECRET_HISTORY/u)
  assert.doesNotMatch(serialized, /rawTranscript/u)
  assert.equal(runSnapshot.selectedScope.kind, 'run')
  assert.deepEqual(runSnapshot.runs.map((run) => run.runId), ['run-a'])

  const crewSnapshot = ledger.buildDebugSnapshot('crew-session', { kind: 'crew' })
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

test('cancelled envelopes keep a requester blocked while it still awaits other delegates', () => {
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
  const ledger = new WorkspaceEnvelopeLedger({ registry, now: () => StartedAt })

  ledger.submit(
    createEnvelope({
      envelopeId: 'env-ab',
      correlationId: 'corr-ab',
      toInstanceId: 'instance-b',
      constraints: { readonly: true, deadlineMs: 5_000, idempotencyKey: 'idem-ab' },
    })
  )
  ledger.submit(
    createEnvelope({
      envelopeId: 'env-ac',
      correlationId: 'corr-ac',
      toInstanceId: 'instance-c',
      constraints: { readonly: true, deadlineMs: 5_000, idempotencyKey: 'idem-ac' },
    })
  )
  ledger.blockRequesterOnEnvelope('instance-a', 'env-ab')
  ledger.blockRequesterOnEnvelope('instance-a', 'env-ac')
  assert.equal(registry.getInstance('instance-a')?.status, 'blocked')

  // Cancelling one target must not prematurely idle the requester: it still awaits env-ac.
  ledger.resolveEnvelope(
    'env-ab',
    createWorkspaceEnvelopeResult({
      envelope: ledger.getEnvelope('env-ab')!,
      status: 'cancelled',
      summary: 'user stopped Project B lane',
      code: 'cancelled',
      message: 'user stopped Project B lane',
    })
  )
  ledger.suspendInstanceAsInterrupted('instance-b')
  assert.equal(registry.getInstance('instance-a')?.status, 'blocked')
  assert.equal(registry.getInstance('instance-b')?.status, 'suspended')
  assert.equal(registry.getAgentRun('run-b')?.runStatus, 'interrupted')

  // Cancelled envelope debug events map status -> execution task status (cancelled -> aborted).
  const cancelledEvents = ledger
    .listDebugEvents('crew-session')
    .filter((event) => event.envelopeId === 'env-ab' && event.kind === 'envelope-cancelled')
  assert.ok(cancelledEvents.length >= 1)
  assert.equal(cancelledEvents.at(-1)?.payload.executionTaskStatus, 'aborted')

  // Once the last awaited delegate is cancelled the requester is released to idle.
  ledger.resolveEnvelope(
    'env-ac',
    createWorkspaceEnvelopeResult({
      envelope: ledger.getEnvelope('env-ac')!,
      status: 'cancelled',
      summary: 'user stopped Project C lane',
      code: 'cancelled',
      message: 'user stopped Project C lane',
    })
  )
  assert.equal(registry.getInstance('instance-a')?.status, 'idle')
})
