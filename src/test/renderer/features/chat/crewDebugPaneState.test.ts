/**
 * @test-meta
 * title: Crew debug pane state
 * summary: 渲染层 · Crew Debug：验证 crew/instance/run/envelope scope 和 raw transcript 隔离。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  buildCrewDebugDownloadPackage,
} from '../../../../renderer/src/features/chat/crew-debug/buildCrewDebugDownloadPackage.pure'
import {
  buildCrewDebugPaneState,
} from '../../../../renderer/src/features/chat/crew-debug/buildCrewDebugPaneState.pure'
import {
  crewDebugScopeKey,
  parseCrewDebugScopeKey,
} from '../../../../renderer/src/features/chat/crew-debug/crewDebugScope.utils'
import type { CrewDebugSnapshot } from '../../../../renderer/src/features/chat/crew-debug/crewDebugTypes'

const snapshot: CrewDebugSnapshot = {
  parentCrewSessionId: 'crew-session',
  selectedScope: { kind: 'crew' },
  instances: [
    {
      instanceId: 'instance-a',
      parentCrewSessionId: 'crew-session',
      laneSourceSessionId: 'crew-session:lane:a',
      label: 'Project A',
      spaceKind: WorkspaceSpaceKind.Project,
      root: '/repo/a',
      status: 'blocked',
      createdAt: 1,
      updatedAt: 2,
    },
    {
      instanceId: 'instance-b',
      parentCrewSessionId: 'crew-session',
      laneSourceSessionId: 'crew-session:lane:b',
      label: 'Project B',
      spaceKind: WorkspaceSpaceKind.Project,
      root: '/repo/b',
      status: 'running',
      createdAt: 1,
      updatedAt: 2,
    },
  ],
  runs: [
    {
      runId: 'run-a',
      parentCrewSessionId: 'crew-session',
      instanceId: 'instance-a',
      laneSourceSessionId: 'crew-session:lane:a',
      runKind: 'principal',
      spaceKind: WorkspaceSpaceKind.Project,
      workspaceRoot: '/repo/a',
      title: 'Project A',
      runStatus: 'blocked',
      lastEnvelopeStatus: 'accepted',
      createdAt: 1,
      updatedAt: 2,
      transcriptRef: 'chat-session:crew-session:lane:a',
      debugRef: 'chat-debug:crew-session:lane:a',
      artifactRefs: [],
    },
    {
      runId: 'run-b',
      parentCrewSessionId: 'crew-session',
      instanceId: 'instance-b',
      laneSourceSessionId: 'crew-session:lane:b',
      runKind: 'background',
      spaceKind: WorkspaceSpaceKind.Project,
      workspaceRoot: '/repo/b',
      title: 'Project B delegate',
      runStatus: 'running',
      lastEnvelopeStatus: 'running',
      createdAt: 1,
      updatedAt: 2,
      transcriptRef: 'chat-session:crew-session:lane:b',
      debugRef: 'chat-debug:crew-session:lane:b',
      artifactRefs: [],
    },
  ],
  envelopes: [
    {
      envelopeId: 'env-1',
      fromInstanceId: 'instance-a',
      toInstanceId: 'instance-b',
      verb: 'delegate',
      priority: 'normal',
      correlationId: 'correlation-1',
      causationChain: ['instance-a'],
      deadlineMs: 5_000,
      idempotencyKey: 'delegate-1',
      status: 'running',
      executionTaskStatus: 'running',
      payloadSummary: {
        promptPreview: 'Read package.json scripts.',
        contextRefCount: 0,
        readonly: true,
      },
      result: null,
    },
  ],
  waitForGraph: {
    edges: [
      {
        fromInstanceId: 'instance-a',
        toInstanceId: 'instance-b',
        envelopeId: 'env-1',
        correlationId: 'correlation-1',
      },
    ],
  },
  leaseSnapshot: { leases: [] },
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
      eventId: 'event-1',
      parentCrewSessionId: 'crew-session',
      instanceId: 'instance-b',
      laneSourceSessionId: 'crew-session:lane:b',
      runId: 'run-b',
      envelopeId: 'env-1',
      correlationId: 'correlation-1',
      causationChain: ['instance-a'],
      sequence: 1,
      timestamp: 10,
      kind: 'worker-trace',
      payload: {
        summary: 'started',
        rawTranscript: 'SECRET_TRANSCRIPT',
        messageHistory: ['SECRET_HISTORY'],
      },
    },
  ],
}

test('crew debug pane state summarizes crew without raw transcript payloads', () => {
  const state = buildCrewDebugPaneState(snapshot)

  assert.deepEqual(state.summary, {
    instanceCount: 2,
    runCount: 2,
    envelopeCount: 1,
    runningRunCount: 1,
    blockedInstanceCount: 1,
    waitForEdgeCount: 1,
  })
  assert.deepEqual(state.topologyEdges, [
    {
      fromInstanceId: 'instance-a',
      toInstanceId: 'instance-b',
      envelopeId: 'env-1',
      correlationId: 'correlation-1',
    },
  ])
  const serialized = JSON.stringify(state)
  assert.doesNotMatch(serialized, /SECRET_TRANSCRIPT/u)
  assert.doesNotMatch(serialized, /SECRET_HISTORY/u)
  assert.doesNotMatch(serialized, /rawTranscript/u)
})

test('crew debug pane run scope returns a single-lane debug handoff', () => {
  const state = buildCrewDebugPaneState({
    ...snapshot,
    selectedScope: { kind: 'run', runId: 'run-b' },
  })

  assert.deepEqual(state.selectedRunDetail, {
    runId: 'run-b',
    laneSourceSessionId: 'crew-session:lane:b',
    transcriptRef: 'chat-session:crew-session:lane:b',
    debugRef: 'chat-debug:crew-session:lane:b',
  })
  assert.deepEqual(state.runs.map((run) => run.runId), ['run-b'])
  assert.deepEqual(state.envelopes.map((envelope) => envelope.envelopeId), ['env-1'])
})

test('crew debug scope keys round-trip four scope kinds', () => {
  assert.deepEqual(parseCrewDebugScopeKey(crewDebugScopeKey({ kind: 'crew' })), { kind: 'crew' })
  assert.deepEqual(parseCrewDebugScopeKey(crewDebugScopeKey({ kind: 'instance', instanceId: 'i' })), {
    kind: 'instance',
    instanceId: 'i',
  })
  assert.deepEqual(parseCrewDebugScopeKey(crewDebugScopeKey({ kind: 'run', runId: 'r' })), {
    kind: 'run',
    runId: 'r',
  })
  assert.deepEqual(parseCrewDebugScopeKey(crewDebugScopeKey({ kind: 'envelope', envelopeId: 'e' })), {
    kind: 'envelope',
    envelopeId: 'e',
  })
  assert.equal(parseCrewDebugScopeKey('run:'), null)
})

test('crew debug download package scopes transcript refs to selected run details', () => {
  const crewPackage = buildCrewDebugDownloadPackage(snapshot)
  const crewSerialized = JSON.stringify(crewPackage)
  assert.equal(crewPackage.scope.kind, 'crew')
  assert.equal(crewPackage.selectedRunDetail, null)
  assert.doesNotMatch(crewSerialized, /chat-session:crew-session:lane:a/u)
  assert.doesNotMatch(crewSerialized, /chat-session:crew-session:lane:b/u)
  assert.doesNotMatch(crewSerialized, /SECRET_TRANSCRIPT/u)

  const runPackage = buildCrewDebugDownloadPackage({
    ...snapshot,
    selectedScope: { kind: 'run', runId: 'run-b' },
  })
  assert.deepEqual(runPackage.selectedRunDetail, {
    runId: 'run-b',
    laneSourceSessionId: 'crew-session:lane:b',
    transcriptRef: 'chat-session:crew-session:lane:b',
    debugRef: 'chat-debug:crew-session:lane:b',
  })
  assert.doesNotMatch(JSON.stringify(runPackage), /chat-session:crew-session:lane:a/u)
})
