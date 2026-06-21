/**
 * @test-meta
 * title: Crew debug pane state
 * summary: 渲染层 · Crew Debug：验证 crew/instance/run/envelope scope 和 raw transcript 隔离。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  buildCrewDebugDownloadPackage,
} from '../../../../renderer/src/features/chat/crew-debug/buildCrewDebugDownloadPackage.pure'
import {
  buildCrewDebugPaneState,
} from '../../../../renderer/src/features/chat/crew-debug/buildCrewDebugPaneState.pure'
import {
  CrewDebugPaneSurface,
} from '../../../../renderer/src/features/chat/crew-debug/CrewDebugPaneSurface'
import {
  crewDebugScopeKey,
  parseCrewDebugScopeKey,
} from '../../../../renderer/src/features/chat/crew-debug/crewDebugScope.utils'
import type { CrewDebugSnapshot } from '../../../../renderer/src/features/chat/crew-debug/crewDebugTypes'

const browserLease = {
  kind: 'browser',
  leaseId: 'browser-lease-1',
  parentCrewSessionId: 'crew-session',
  instanceId: 'instance-b',
  laneSourceSessionId: 'crew-session:lane:b',
  driverKind: 'external',
  background: true,
  acquiredAt: 7_000,
  capabilityHandle: 'browser-capability:browser-lease-1',
}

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
      future: {
        envelopeId: 'env-1',
        correlationId: 'correlation-1',
        fromInstanceId: 'instance-a',
        toInstanceId: 'instance-b',
        deadlineAt: 6_000,
        state: 'pending',
        resultStatus: null,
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
  deadlineSnapshot: {
    pendingCount: 1,
    nextDeadlineAt: 6_000,
    futures: [
      {
        envelopeId: 'env-1',
        correlationId: 'correlation-1',
        fromInstanceId: 'instance-a',
        toInstanceId: 'instance-b',
        deadlineAt: 6_000,
        state: 'pending',
        resultStatus: null,
      },
    ],
  },
  reaperSnapshot: {
    deadlinePendingCount: 1,
    idleSuspendPendingCount: 1,
    pendingCleanupCount: 2,
    activeRunCount: 2,
    blockedRunCount: 1,
    suspendedRunCount: 0,
    interruptedRunCount: 0,
    cancellableEnvelopeCount: 1,
    terminalEnvelopeCount: 0,
  },
  leaseSnapshot: { leases: [browserLease] },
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
    deadlinePendingCount: 1,
    reaperPendingCount: 2,
    leaseCount: 1,
  })
  assert.deepEqual(state.topologyEdges, [
    {
      fromInstanceId: 'instance-a',
      toInstanceId: 'instance-b',
      envelopeId: 'env-1',
      correlationId: 'correlation-1',
    },
  ])
  assert.deepEqual(state.eventBuckets.byInstanceId['instance-b']?.map((event) => event.eventId), [
    'event-1',
  ])
  assert.deepEqual(state.eventBuckets.byRunId['run-b']?.map((event) => event.eventId), [
    'event-1',
  ])
  assert.deepEqual(state.eventBuckets.byEnvelopeId['env-1']?.map((event) => event.eventId), [
    'event-1',
  ])
  const serialized = JSON.stringify(state)
  assert.doesNotMatch(serialized, /SECRET_TRANSCRIPT/u)
  assert.doesNotMatch(serialized, /SECRET_HISTORY/u)
  assert.doesNotMatch(serialized, /rawTranscript/u)
})

test('crew debug pane state exposes only active instances as stoppable', () => {
  const state = buildCrewDebugPaneState({
    ...snapshot,
    instances: [
      ...snapshot.instances,
      {
        instanceId: 'instance-idle',
        parentCrewSessionId: 'crew-session',
        laneSourceSessionId: 'crew-session:lane:idle',
        label: 'Idle Project',
        spaceKind: WorkspaceSpaceKind.Project,
        root: '/repo/idle',
        status: 'idle',
        createdAt: 1,
        updatedAt: 2,
      },
      {
        instanceId: 'instance-suspended',
        parentCrewSessionId: 'crew-session',
        laneSourceSessionId: 'crew-session:lane:suspended',
        label: 'Suspended Project',
        spaceKind: WorkspaceSpaceKind.Project,
        root: '/repo/suspended',
        status: 'suspended',
        createdAt: 1,
        updatedAt: 2,
      },
    ],
  })

  assert.deepEqual(
    state.stoppableInstances.map((instance) => ({
      instanceId: instance.instanceId,
      status: instance.status,
    })),
    [
      { instanceId: 'instance-a', status: 'blocked' },
      { instanceId: 'instance-b', status: 'running' },
    ]
  )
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
    envelopeIds: ['env-1'],
    workerThreadIds: [],
  })
  assert.deepEqual(state.runs.map((run) => run.runId), ['run-b'])
  assert.deepEqual(state.envelopes.map((envelope) => envelope.envelopeId), ['env-1'])
})

test('crew debug pane instance scope exposes mailbox, toolspace, runs, and delegation detail', () => {
  const state = buildCrewDebugPaneState({
    ...snapshot,
    selectedScope: { kind: 'instance', instanceId: 'instance-b' },
  })

  assert.deepEqual(state.selectedInstanceDetail, {
    instanceId: 'instance-b',
    label: 'Project B',
    status: 'running',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    laneSourceSessionId: 'crew-session:lane:b',
    runIds: ['run-b'],
    inboundEnvelopeIds: ['env-1'],
    outboundEnvelopeIds: [],
    mailboxDepth: 1,
    blockedByEnvelopeIds: [],
    delegatedFromInstanceIds: ['instance-a'],
    delegatedToInstanceIds: [],
    leases: [browserLease],
    toolSpace: {
      instanceId: 'instance-b',
      spaceKind: WorkspaceSpaceKind.Project,
      workspaceRoot: '/repo/b',
    },
  })
  assert.deepEqual(state.runs.map((run) => run.runId), ['run-b'])
  assert.deepEqual(state.envelopes.map((envelope) => envelope.envelopeId), ['env-1'])
  assert.doesNotMatch(JSON.stringify(state.selectedInstanceDetail), /SECRET_TRANSCRIPT/u)
})

test('crew debug pane envelope scope exposes future and execution detail without raw transcript', () => {
  const state = buildCrewDebugPaneState({
    ...snapshot,
    selectedScope: { kind: 'envelope', envelopeId: 'env-1' },
  })

  assert.deepEqual(state.selectedEnvelopeDetail, {
    envelopeId: 'env-1',
    fromInstanceId: 'instance-a',
    toInstanceId: 'instance-b',
    correlationId: 'correlation-1',
    causationChain: ['instance-a'],
    status: 'running',
    executionTaskStatus: 'running',
    deadlineMs: 5_000,
    idempotencyKey: 'delegate-1',
    payloadSummary: {
      promptPreview: 'Read package.json scripts.',
      contextRefCount: 0,
      readonly: true,
    },
    future: {
      envelopeId: 'env-1',
      correlationId: 'correlation-1',
      fromInstanceId: 'instance-a',
      toInstanceId: 'instance-b',
      deadlineAt: 6_000,
      state: 'pending',
      resultStatus: null,
    },
    result: null,
    error: null,
  })
  assert.deepEqual(state.instances.map((instance) => instance.instanceId), [
    'instance-a',
    'instance-b',
  ])
  assert.deepEqual(state.envelopes.map((envelope) => envelope.envelopeId), ['env-1'])
  assert.doesNotMatch(JSON.stringify(state.selectedEnvelopeDetail), /SECRET_TRANSCRIPT/u)
})

test('crew debug pane surface renders selected envelope future and result detail', () => {
  const html = renderToStaticMarkup(
    createElement(CrewDebugPaneSurface, {
      snapshot: {
        ...snapshot,
        selectedScope: { kind: 'envelope', envelopeId: 'env-1' },
      },
    })
  )

  assert.match(html, /data-crew-debug-envelope-detail="env-1"/u)
  assert.match(html, /data-kind="execution-task-status"/u)
  assert.match(html, /data-kind="causation-chain"/u)
  assert.match(html, /data-kind="idempotency-key"/u)
  assert.match(html, /data-kind="prompt-preview"/u)
  assert.match(html, /data-kind="context-ref-count"/u)
  assert.match(html, /data-kind="readonly"/u)
  assert.match(html, /data-kind="future-state"/u)
  assert.match(html, /data-kind="result-status"/u)
  assert.doesNotMatch(html, /SECRET_TRANSCRIPT/u)
})

test('crew debug pane surface exposes retry only for terminal failed envelopes', () => {
  const failedSnapshot: CrewDebugSnapshot = {
    ...snapshot,
    selectedScope: { kind: 'envelope', envelopeId: 'env-failed' },
    envelopes: [
      ...snapshot.envelopes,
      {
        ...snapshot.envelopes[0]!,
        envelopeId: 'env-failed',
        correlationId: 'correlation-failed',
        status: 'failed',
        executionTaskStatus: 'failed',
        future: {
          ...snapshot.envelopes[0]!.future!,
          envelopeId: 'env-failed',
          correlationId: 'correlation-failed',
          state: 'resolved',
          resultStatus: 'failed',
        },
        result: {
          envelopeId: 'env-failed',
          correlationId: 'correlation-failed',
          status: 'failed',
          summary: 'delegate failed',
          artifacts: [],
          error: { code: 'SUB_AGENT_FAILED', message: 'delegate failed' },
        },
      },
    ],
  }

  const failedHtml = renderToStaticMarkup(
    createElement(CrewDebugPaneSurface, {
      snapshot: failedSnapshot,
      onRetryEnvelope: () => undefined,
    })
  )
  assert.match(failedHtml, /data-crew-debug-retry-envelope="env-failed"/u)

  const runningHtml = renderToStaticMarkup(
    createElement(CrewDebugPaneSurface, {
      snapshot: {
        ...snapshot,
        selectedScope: { kind: 'envelope', envelopeId: 'env-1' },
      },
      onRetryEnvelope: () => undefined,
    })
  )
  assert.doesNotMatch(runningHtml, /data-crew-debug-retry-envelope/u)
})

test('crew debug pane surface renders crew overview lists and topology without raw transcript', () => {
  const html = renderToStaticMarkup(createElement(CrewDebugPaneSurface, { snapshot }))

  assert.match(html, /data-crew-debug-instance-row="instance-a"/u)
  assert.match(html, /data-crew-debug-instance-row="instance-b"/u)
  assert.match(html, /data-crew-debug-run-row="run-b"/u)
  assert.match(html, /data-crew-debug-envelope-row="env-1"/u)
  assert.match(html, /data-crew-debug-topology-edge="env-1"/u)
  assert.match(html, /data-crew-debug-lease-row="browser-lease-1"/u)
  assert.match(html, /data-kind="reaper"/u)
  assert.doesNotMatch(html, /SECRET_TRANSCRIPT/u)
  assert.doesNotMatch(html, /chat-session:crew-session:lane:b/u)
})

test('crew debug pane surface exposes selectable scope controls from overview rows', () => {
  const html = renderToStaticMarkup(
    createElement(CrewDebugPaneSurface, {
      snapshot,
      onSelectScope: () => undefined,
      onDownloadPackage: () => undefined,
      onRecoverSession: () => undefined,
      onClearSession: () => undefined,
    })
  )

  assert.match(html, /data-crew-debug-select-crew="true"/u)
  assert.match(html, /data-crew-debug-select-instance="instance-b"/u)
  assert.match(html, /data-crew-debug-select-run="run-b"/u)
  assert.match(html, /data-crew-debug-select-envelope="env-1"/u)
  assert.match(html, /data-crew-debug-download="true"/u)
  assert.match(html, /data-crew-debug-recover-session="true"/u)
  assert.match(html, /data-crew-debug-clear-session="true"/u)
  assert.doesNotMatch(html, /SECRET_TRANSCRIPT/u)
})

test('crew debug pane surface renders selected instance mailbox and toolspace detail', () => {
  const html = renderToStaticMarkup(
    createElement(CrewDebugPaneSurface, {
      snapshot: {
        ...snapshot,
        selectedScope: { kind: 'instance', instanceId: 'instance-b' },
      },
    })
  )

  assert.match(html, /data-crew-debug-instance-detail="instance-b"/u)
  assert.match(html, /data-kind="mailbox-depth"/u)
  assert.match(html, /data-kind="workspace-root"/u)
  assert.match(html, /data-kind="delegated-from"/u)
  assert.match(html, /data-kind="lease-count"/u)
  assert.doesNotMatch(html, /SECRET_TRANSCRIPT/u)
})

test('crew debug pane surface renders selected run handoff without raw transcript', () => {
  const state = buildCrewDebugPaneState({
    ...snapshot,
    selectedScope: { kind: 'run', runId: 'run-b' },
  })

  assert.deepEqual(state.selectedRunDetail?.envelopeIds, ['env-1'])

  const html = renderToStaticMarkup(
    createElement(CrewDebugPaneSurface, {
      snapshot: {
        ...snapshot,
        selectedScope: { kind: 'run', runId: 'run-b' },
      },
    })
  )

  assert.match(html, /data-crew-debug-run-detail="run-b"/u)
  assert.match(html, /data-kind="lane-source-session-id"/u)
  assert.match(html, /crew-session:lane:b/u)
  assert.match(html, /chat-debug:crew-session:lane:b/u)
  assert.match(html, /chat-session:crew-session:lane:b/u)
  assert.doesNotMatch(html, /SECRET_TRANSCRIPT/u)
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
  assert.deepEqual(
    crewPackage.eventBuckets.byEnvelopeId['env-1']?.map((event) => event.eventId),
    ['event-1']
  )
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
    envelopeIds: ['env-1'],
    workerThreadIds: [],
  })
  assert.doesNotMatch(JSON.stringify(runPackage), /chat-session:crew-session:lane:a/u)

  const instancePackage = buildCrewDebugDownloadPackage({
    ...snapshot,
    selectedScope: { kind: 'instance', instanceId: 'instance-b' },
  })
  assert.deepEqual(instancePackage.selectedInstanceDetail?.inboundEnvelopeIds, ['env-1'])
  assert.equal(instancePackage.selectedInstanceDetail?.mailboxDepth, 1)
  assert.equal(instancePackage.selectedInstanceDetail?.leases[0]?.leaseId, 'browser-lease-1')
  assert.doesNotMatch(JSON.stringify(instancePackage), /SECRET_TRANSCRIPT/u)

  const envelopePackage = buildCrewDebugDownloadPackage({
    ...snapshot,
    selectedScope: { kind: 'envelope', envelopeId: 'env-1' },
  })
  assert.deepEqual(envelopePackage.selectedEnvelopeDetail?.future, {
    envelopeId: 'env-1',
    correlationId: 'correlation-1',
    fromInstanceId: 'instance-a',
    toInstanceId: 'instance-b',
    deadlineAt: 6_000,
    state: 'pending',
    resultStatus: null,
  })
  assert.doesNotMatch(JSON.stringify(envelopePackage), /SECRET_TRANSCRIPT/u)
})
