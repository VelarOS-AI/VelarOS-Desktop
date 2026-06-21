/**
 * @test-meta
 * title: 侧边栏会话区隔离
 * summary: 渲染层 · 侧边栏：验证不同导航页只暴露对应会话类型，非会话页隐藏会话区。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  isSidebarCrewAgentRunGroupCancellable,
  resolveActiveSidebarCrewAgentRunGroups,
  resolveCrewAgentRunSidebarGroups,
  resolveSidebarSessionPane,
  type SidebarCrewAgentRunGroup,
  type SidebarCrewAgentRunRecord,
} from '../../../renderer/src/utils/app/sidebarSessionPane.utils'

const sessions = [
  { id: 'chat-1', kind: 'chat' as const },
  { id: 'dev-1', kind: 'dev' as const },
  { id: 'chat-2', kind: 'chat' as const },
  { id: 'dev-2', kind: 'dev' as const },
]

test('sidebar session pane shows only chat sessions on a chat page', () => {
  const pane = resolveSidebarSessionPane({
    activePageDefinition: { sessionKind: 'chat' },
    pageGateContext: { debugFeaturesEnabled: true },
    sessions,
  })

  assert.equal(pane.visible, true)
  assert.equal(pane.mode, 'chat')
  assert.deepEqual(
    pane.sessions.map((session) => session.id),
    ['chat-1', 'chat-2']
  )
})

test('sidebar session pane shows only dev sessions on a dev page', () => {
  const pane = resolveSidebarSessionPane({
    activePageDefinition: { sessionKind: 'dev' },
    pageGateContext: { debugFeaturesEnabled: true },
    sessions,
  })

  assert.equal(pane.visible, true)
  assert.equal(pane.mode, 'dev')
  assert.deepEqual(
    pane.sessions.map((session) => session.id),
    ['dev-1', 'dev-2']
  )
})

test('sidebar session pane is hidden on a non-session page', () => {
  const pane = resolveSidebarSessionPane({
    activePageDefinition: {},
    pageGateContext: { debugFeaturesEnabled: true },
    sessions,
  })

  assert.equal(pane.visible, false)
  assert.equal(pane.mode, null)
  assert.deepEqual(pane.sessions, [])
})

test('sidebar crew agent runs are grouped by workspace instance outside ordinary sessions', () => {
  const runs: SidebarCrewAgentRunRecord[] = [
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
      createdAt: 2,
      updatedAt: 2,
      transcriptRef: 'chat-session:crew-session:lane:b',
      debugRef: 'chat-debug:crew-session:lane:b',
      artifactRefs: [],
    },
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
      updatedAt: 1,
      transcriptRef: 'chat-session:crew-session:lane:a',
      debugRef: 'chat-debug:crew-session:lane:a',
      artifactRefs: [],
    },
    {
      runId: 'run-other',
      parentCrewSessionId: 'other-crew',
      instanceId: 'instance-other',
      laneSourceSessionId: 'other-crew:lane',
      runKind: 'background',
      spaceKind: WorkspaceSpaceKind.System,
      workspaceRoot: null,
      title: 'Other',
      runStatus: 'idle',
      lastEnvelopeStatus: null,
      createdAt: 3,
      updatedAt: 3,
      transcriptRef: 'chat-session:other-crew:lane',
      debugRef: 'chat-debug:other-crew:lane',
      artifactRefs: [],
    },
  ]

  const groups = resolveCrewAgentRunSidebarGroups({
    parentCrewSessionId: 'crew-session',
    runs,
  })

  assert.deepEqual(groups.map((group) => ({
    instanceId: group.instanceId,
    workspaceRoot: group.workspaceRoot,
    runIds: group.runs.map((run) => run.runId),
  })), [
    {
      instanceId: 'instance-a',
      workspaceRoot: '/repo/a',
      runIds: ['run-a'],
    },
    {
      instanceId: 'instance-b',
      workspaceRoot: '/repo/b',
      runIds: ['run-b'],
    },
  ])
})

test('sidebar crew agent groups are selected from the active parent session', () => {
  const activeRun = {
    runId: 'run-active',
    parentCrewSessionId: 'active-session',
    instanceId: 'instance-active',
    laneSourceSessionId: 'active-session:lane',
    runKind: 'background',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/active',
    title: 'Active delegate',
    runStatus: 'running',
    lastEnvelopeStatus: 'running',
    createdAt: 1,
    updatedAt: 2,
    transcriptRef: 'chat-session:active-session:lane',
    debugRef: 'chat-debug:active-session:lane',
    artifactRefs: [],
  } satisfies SidebarCrewAgentRunRecord
  const inactiveRun = {
    ...activeRun,
    runId: 'run-inactive',
    parentCrewSessionId: 'inactive-session',
    instanceId: 'instance-inactive',
  } satisfies SidebarCrewAgentRunRecord

  const groups = resolveActiveSidebarCrewAgentRunGroups({
    activeSessionId: 'active-session',
    sessions: [
      { id: 'inactive-session', crewAgentRuns: [inactiveRun] },
      { id: 'active-session', crewAgentRuns: [activeRun] },
    ],
  })

  assert.deepEqual(
    groups.map((group) => ({
      parentCrewSessionId: group.parentCrewSessionId,
      instanceId: group.instanceId,
      runIds: group.runs.map((run) => run.runId),
    })),
    [
      {
        parentCrewSessionId: 'active-session',
        instanceId: 'instance-active',
        runIds: ['run-active'],
      },
    ]
  )
})

test('sidebar crew agent groups are cancellable only while work is active', () => {
  const makeGroup = (
    runStatus: SidebarCrewAgentRunRecord['runStatus'],
    lastEnvelopeStatus: SidebarCrewAgentRunRecord['lastEnvelopeStatus']
  ): SidebarCrewAgentRunGroup => ({
    parentCrewSessionId: 'crew-session',
    instanceId: 'instance-active',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/active',
    runs: [
      {
        runId: `run-${runStatus}`,
        parentCrewSessionId: 'crew-session',
        instanceId: 'instance-active',
        laneSourceSessionId: 'crew-session:lane',
        runKind: 'background',
        spaceKind: WorkspaceSpaceKind.Project,
        workspaceRoot: '/repo/active',
        title: 'Active delegate',
        runStatus,
        lastEnvelopeStatus,
        createdAt: 1,
        updatedAt: 2,
        transcriptRef: 'chat-session:crew-session:lane',
        debugRef: 'chat-debug:crew-session:lane',
        artifactRefs: [],
      },
    ],
  })

  assert.equal(isSidebarCrewAgentRunGroupCancellable(makeGroup('running', 'running')), true)
  assert.equal(isSidebarCrewAgentRunGroupCancellable(makeGroup('blocked', 'accepted')), true)
  assert.equal(isSidebarCrewAgentRunGroupCancellable(makeGroup('awaiting-input', null)), true)
  assert.equal(isSidebarCrewAgentRunGroupCancellable(makeGroup('suspended', null)), true)
  assert.equal(isSidebarCrewAgentRunGroupCancellable(makeGroup('completed', 'completed')), false)
  assert.equal(isSidebarCrewAgentRunGroupCancellable(makeGroup('failed', 'failed')), false)
  assert.equal(isSidebarCrewAgentRunGroupCancellable(makeGroup('interrupted', 'cancelled')), false)
})
