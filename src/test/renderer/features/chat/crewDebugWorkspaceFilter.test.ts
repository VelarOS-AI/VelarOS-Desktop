/**
 * @test-meta
 * title: Crew debug workspace filtering
 * summary: Keeps crew debug snapshots scoped to the active project workspace before rendering/export.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { filterCrewDebugSnapshotForWorkspaceRoot } from '../../../../renderer/src/features/chat/crew-debug/filterCrewDebugSnapshotForWorkspace.pure'
import type {
  CrewDebugEnvelopeEntry,
  CrewDebugSnapshot,
} from '../../../../renderer/src/features/chat/crew-debug/crewDebugTypes'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ChatDebugPaneModelPath = resolve(
  TestDir,
  '../../../../renderer/src/features/chat/hooks/useChatDebugPaneModel.ts'
)

function envelope(
  envelopeId: string,
  fromInstanceId: string,
  toInstanceId: string
): CrewDebugEnvelopeEntry {
  return {
    envelopeId,
    fromInstanceId,
    toInstanceId,
    verb: 'delegate',
    priority: 'normal',
    correlationId: `corr-${envelopeId}`,
    causationChain: [fromInstanceId],
    deadlineMs: 5_000,
    idempotencyKey: envelopeId,
    status: 'running',
    executionTaskStatus: 'running',
    payloadSummary: {
      promptPreview: envelopeId,
      contextRefCount: 0,
      readonly: false,
    },
    future: null,
    result: null,
  }
}

function makeSnapshot(): CrewDebugSnapshot {
  return {
    parentCrewSessionId: 'session-crew',
    selectedScope: { kind: 'crew' },
    instances: [
      {
        instanceId: 'instance-a',
        spaceKind: WorkspaceSpaceKind.Project,
        root: '/repo/a',
        label: 'Project A',
        parentCrewSessionId: 'session-crew',
        laneSourceSessionId: 'lane-a',
        status: 'running',
        createdAt: 1,
        updatedAt: 2,
      },
      {
        instanceId: 'instance-b',
        spaceKind: WorkspaceSpaceKind.Project,
        root: '/repo/b',
        label: 'Project B',
        parentCrewSessionId: 'session-crew',
        laneSourceSessionId: 'lane-b',
        status: 'running',
        createdAt: 1,
        updatedAt: 2,
      },
    ],
    runs: [
      {
        runId: 'run-a',
        parentCrewSessionId: 'session-crew',
        instanceId: 'instance-a',
        laneSourceSessionId: 'lane-a',
        runKind: 'principal',
        spaceKind: WorkspaceSpaceKind.Project,
        workspaceRoot: '/repo/a',
        title: 'Project A',
        runStatus: 'running',
        lastEnvelopeStatus: 'running',
        createdAt: 1,
        updatedAt: 2,
        transcriptRef: 'transcript-a',
        debugRef: 'debug-a',
        artifactRefs: [],
      },
      {
        runId: 'run-b',
        parentCrewSessionId: 'session-crew',
        instanceId: 'instance-b',
        laneSourceSessionId: 'lane-b',
        runKind: 'background',
        spaceKind: WorkspaceSpaceKind.Project,
        workspaceRoot: '/repo/b',
        title: 'Project B',
        runStatus: 'running',
        lastEnvelopeStatus: 'running',
        createdAt: 1,
        updatedAt: 2,
        transcriptRef: 'transcript-b',
        debugRef: 'debug-b',
        artifactRefs: [],
      },
    ],
    envelopes: [
      envelope('env-a', 'instance-a', 'instance-a'),
      envelope('env-cross', 'instance-a', 'instance-b'),
      envelope('env-b', 'instance-b', 'instance-b'),
    ],
    waitForGraph: {
      edges: [
        {
          fromInstanceId: 'instance-a',
          toInstanceId: 'instance-a',
          envelopeId: 'env-a',
          correlationId: 'corr-env-a',
        },
        {
          fromInstanceId: 'instance-a',
          toInstanceId: 'instance-b',
          envelopeId: 'env-cross',
          correlationId: 'corr-env-cross',
        },
        {
          fromInstanceId: 'instance-b',
          toInstanceId: 'instance-b',
          envelopeId: 'env-b',
          correlationId: 'corr-env-b',
        },
      ],
    },
    deadlineSnapshot: {
      pendingCount: 2,
      nextDeadlineAt: 10,
      futures: [
        {
          envelopeId: 'env-a',
          correlationId: 'corr-env-a',
          fromInstanceId: 'instance-a',
          toInstanceId: 'instance-a',
          deadlineAt: 10,
          state: 'pending',
          resultStatus: null,
        },
        {
          envelopeId: 'env-b',
          correlationId: 'corr-env-b',
          fromInstanceId: 'instance-b',
          toInstanceId: 'instance-b',
          deadlineAt: 20,
          state: 'pending',
          resultStatus: null,
        },
      ],
    },
    reaperSnapshot: {
      deadlinePendingCount: 2,
      idleSuspendPendingCount: 0,
      pendingCleanupCount: 2,
      activeRunCount: 2,
      blockedRunCount: 0,
      suspendedRunCount: 0,
      interruptedRunCount: 0,
      cancellableEnvelopeCount: 3,
      terminalEnvelopeCount: 0,
    },
    leaseSnapshot: {
      leases: [
        { instanceId: 'instance-a', leaseId: 'lease-a' },
        { instanceId: 'instance-b', leaseId: 'lease-b' },
      ],
    },
    toolSpaceSnapshot: [
      {
        instanceId: 'instance-a',
        spaceKind: WorkspaceSpaceKind.Project,
        workspaceRoot: '/repo/a',
      },
      {
        instanceId: 'instance-b',
        spaceKind: WorkspaceSpaceKind.Project,
        workspaceRoot: '/repo/b',
      },
    ],
    events: [
      {
        eventId: 'event-a',
        parentCrewSessionId: 'session-crew',
        instanceId: 'instance-a',
        laneSourceSessionId: 'lane-a',
        runId: 'run-a',
        envelopeId: 'env-a',
        correlationId: 'corr-env-a',
        causationChain: ['instance-a'],
        sequence: 1,
        timestamp: 1,
        kind: 'run-updated',
        payload: {},
      },
      {
        eventId: 'event-cross',
        parentCrewSessionId: 'session-crew',
        instanceId: 'instance-a',
        laneSourceSessionId: 'lane-a',
        runId: 'run-a',
        envelopeId: 'env-cross',
        correlationId: 'corr-env-cross',
        causationChain: ['instance-a'],
        sequence: 2,
        timestamp: 2,
        kind: 'envelope-created',
        payload: {},
      },
      {
        eventId: 'event-b',
        parentCrewSessionId: 'session-crew',
        instanceId: 'instance-b',
        laneSourceSessionId: 'lane-b',
        runId: 'run-b',
        envelopeId: 'env-b',
        correlationId: 'corr-env-b',
        causationChain: ['instance-b'],
        sequence: 3,
        timestamp: 3,
        kind: 'run-updated',
        payload: {},
      },
    ],
  }
}

test('filters crew debug snapshot to the active project workspace root', () => {
  const filtered = filterCrewDebugSnapshotForWorkspaceRoot(makeSnapshot(), '/repo/a')

  assert.deepEqual(filtered.instances.map((instance) => instance.instanceId), ['instance-a'])
  assert.deepEqual(filtered.runs.map((run) => run.runId), ['run-a'])
  assert.deepEqual(filtered.envelopes.map((entry) => entry.envelopeId), ['env-a'])
  assert.deepEqual(filtered.waitForGraph.edges.map((entry) => entry.envelopeId), ['env-a'])
  assert.deepEqual(filtered.deadlineSnapshot.futures.map((future) => future.envelopeId), ['env-a'])
  assert.deepEqual(filtered.leaseSnapshot.leases.map((lease) => lease.instanceId), ['instance-a'])
  assert.deepEqual(filtered.toolSpaceSnapshot.map((toolSpace) => toolSpace.instanceId), [
    'instance-a',
  ])
  assert.deepEqual(filtered.events.map((event) => event.eventId), ['event-a'])
  assert.equal(filtered.reaperSnapshot.activeRunCount, 1)
  assert.equal(filtered.reaperSnapshot.cancellableEnvelopeCount, 1)
})

test('keeps crew debug snapshot unchanged when no project workspace root is available', () => {
  const snapshot = makeSnapshot()

  assert.equal(filterCrewDebugSnapshotForWorkspaceRoot(snapshot, null), snapshot)
})

test('chat debug pane model scopes crew debug snapshots before storing them', () => {
  const source = readFileSync(ChatDebugPaneModelPath, 'utf8')

  assert.match(source, /filterCrewDebugSnapshotForWorkspaceRoot\(/u)
  assert.match(source, /workspaceRoot/u)
  assert.match(source, /setWorkspaceCrewDebugSnapshot\(\s*scopeWorkspaceCrewDebugSnapshot/u)
})
