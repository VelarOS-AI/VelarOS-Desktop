/**
 * @test-meta
 * title: Workspace crew run projection
 * summary: 渲染层 · 多工作区：把主进程 crew debug snapshot 同步成 session 级薄投影。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { selectWorkspaceCrewProjectionSessionIds } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/useChatWorkspaceCrewRunProjectionSync'
import {
  applyWorkspaceCrewDebugSnapshotToSession,
  hasActiveWorkspaceCrewRun,
  projectWorkspaceCrewRunsFromDebugSnapshot,
} from '../../../renderer/src/hooks/chat/runtime/ipc/chatWorkspaceCrewProjection.pure'
import {
  createFreshSession,
  createWorkspaceContext,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

function createCrewRun(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    runId: 'run-b',
    parentCrewSessionId: 'session-crew',
    instanceId: 'project-b',
    laneSourceSessionId: 'session-crew:workspace-lane:project-b',
    runKind: 'background',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    title: 'Project B delegate',
    runStatus: 'running',
    lastEnvelopeStatus: 'running',
    createdAt: 100,
    updatedAt: 150,
    transcriptRef: 'chat-session:session-crew:workspace-lane:project-b',
    debugRef: 'chat-debug:session-crew:workspace-lane:project-b',
    artifactRefs: [
      {
        artifactId: 'artifact-1',
        kind: 'file-change',
        label: 'package.json',
        ref: 'workspace-file:/repo/b/package.json',
      },
    ],
    ...overrides,
  }
}

test('workspace crew debug snapshot projects valid runs into chat session crewAgentRuns', () => {
  const session = createFreshSession({ id: 'session-crew', createdAt: 50 })
  const snapshot = {
    parentCrewSessionId: 'session-crew',
    runs: [
      createCrewRun(),
      createCrewRun({ runId: 'invalid-run', debugRef: null }),
    ],
  }

  const projected = projectWorkspaceCrewRunsFromDebugSnapshot('session-crew', snapshot)
  const updated = applyWorkspaceCrewDebugSnapshotToSession(session, snapshot)

  assert.deepEqual(
    projected?.map((run) => ({
      runId: run.runId,
      runStatus: run.runStatus,
      lastEnvelopeStatus: run.lastEnvelopeStatus,
      artifactCount: run.artifactRefs.length,
    })),
    [{ runId: 'run-b', runStatus: 'running', lastEnvelopeStatus: 'running', artifactCount: 1 }]
  )
  assert.deepEqual(updated.crewAgentRuns, projected)
})

test('workspace crew debug snapshot routes runs to the matching target workspace context', () => {
  const session = {
    ...createFreshSession({ id: 'session-crew', createdAt: 50, projectRef: '/repo/a' }),
    activeWorkspaceContextId: 'ctx-a',
    workspaceContexts: [
      {
        ...createWorkspaceContext({
          id: 'ctx-a',
          createdAt: 50,
          rootPath: '/repo/a',
          title: 'Project A',
        }),
      },
      {
        ...createWorkspaceContext({
          id: 'ctx-b',
          createdAt: 60,
          rootPath: '/repo/b',
          title: 'Project B',
        }),
      },
    ],
    crewAgentRuns: [],
  }
  const snapshot = {
    parentCrewSessionId: 'session-crew',
    runs: [createCrewRun({ workspaceRoot: '/repo/b' })],
  }

  const updated = applyWorkspaceCrewDebugSnapshotToSession(session, snapshot)
  const projectA = updated.workspaceContexts.find((context) => context.id === 'ctx-a')
  const projectB = updated.workspaceContexts.find((context) => context.id === 'ctx-b')

  assert.equal(updated.crewAgentRuns[0]?.runId, 'run-b')
  assert.deepEqual(projectA?.crewAgentRuns, [])
  assert.equal(projectB?.crewAgentRuns[0]?.runId, 'run-b')
})

test('workspace crew debug snapshot stores runs on a single workspace context projection', () => {
  const session = {
    ...createFreshSession({ id: 'session-crew', createdAt: 50, projectRef: '/repo/b' }),
    activeWorkspaceContextId: 'ctx-b',
    workspaceContexts: [
      createWorkspaceContext({
        id: 'ctx-b',
        createdAt: 50,
        rootPath: '/repo/b',
        title: 'Project B',
      }),
    ],
    crewAgentRuns: [],
  }
  const snapshot = {
    parentCrewSessionId: 'session-crew',
    runs: [createCrewRun({ workspaceRoot: '/repo/b' })],
  }

  const updated = applyWorkspaceCrewDebugSnapshotToSession(session, snapshot)

  assert.equal(updated.crewAgentRuns[0]?.runId, 'run-b')
  assert.equal(updated.workspaceContexts[0]?.crewAgentRuns[0]?.runId, 'run-b')
})

test('workspace crew debug snapshot does not route unresolved runs to the active context', () => {
  const session = {
    ...createFreshSession({ id: 'session-crew', createdAt: 50, projectRef: '/repo/a' }),
    activeWorkspaceContextId: 'ctx-a',
    workspaceContexts: [
      createWorkspaceContext({
        id: 'ctx-a',
        createdAt: 50,
        rootPath: '/repo/a',
        title: 'Project A',
      }),
    ],
    crewAgentRuns: [],
  }
  const snapshot = {
    parentCrewSessionId: 'session-crew',
    runs: [createCrewRun({ workspaceRoot: '/repo/missing' })],
  }

  const updated = applyWorkspaceCrewDebugSnapshotToSession(session, snapshot)

  assert.equal(updated.crewAgentRuns[0]?.runId, 'run-b')
  assert.deepEqual(updated.workspaceContexts[0]?.crewAgentRuns, [])
})

test('workspace crew debug snapshot ignores mismatched parents and clears runs on a valid empty snapshot', () => {
  const session = {
    ...createFreshSession({ id: 'session-crew', createdAt: 50 }),
    crewAgentRuns: [createCrewRun()] as never,
  }

  assert.equal(
    projectWorkspaceCrewRunsFromDebugSnapshot('session-crew', {
      parentCrewSessionId: 'other-session',
      runs: [createCrewRun()],
    }),
    null
  )
  assert.equal(
    applyWorkspaceCrewDebugSnapshotToSession(session, {
      parentCrewSessionId: 'other-session',
      runs: [createCrewRun()],
    }),
    session
  )

  const cleared = applyWorkspaceCrewDebugSnapshotToSession(session, {
    parentCrewSessionId: 'session-crew',
    runs: [],
  })

  assert.deepEqual(cleared.crewAgentRuns, [])
})

test('workspace crew run activity detects context-visible active runs', () => {
  assert.equal(hasActiveWorkspaceCrewRun([createCrewRun({ runStatus: 'running' })] as never), true)
  assert.equal(hasActiveWorkspaceCrewRun([createCrewRun({ runStatus: 'blocked' })] as never), true)
  assert.equal(
    hasActiveWorkspaceCrewRun([createCrewRun({ runStatus: 'awaiting-input' })] as never),
    true
  )
  assert.equal(
    hasActiveWorkspaceCrewRun([createCrewRun({ runStatus: 'completed' })] as never),
    false
  )
})

test('workspace crew projection subscribes active sessions and sessions with existing crew runs', () => {
  const active = createFreshSession({ id: 'active-session', createdAt: 10 })
  const backgroundCrew = {
    ...createFreshSession({ id: 'background-session', createdAt: 20 }),
    crewAgentRuns: [createCrewRun({ parentCrewSessionId: 'background-session' })] as never,
  }
  const backgroundContextStreaming = {
    ...createFreshSession({ id: 'background-context-streaming', createdAt: 22 }),
    workspaceContexts: [
      {
        ...createWorkspaceContext({ id: 'ctx-streaming', rootPath: '/repo/streaming', createdAt: 22 }),
        isStreaming: true,
      },
    ],
  }
  const backgroundContextCrew = {
    ...createFreshSession({ id: 'background-context-session', createdAt: 25 }),
    workspaceContexts: [
      {
        ...createWorkspaceContext({ id: 'ctx-b', rootPath: '/repo/b', createdAt: 25 }),
        crewAgentRuns: [
          createCrewRun({ parentCrewSessionId: 'background-context-session' }),
        ] as never,
      },
    ],
  }
  const idle = createFreshSession({ id: 'idle-session', createdAt: 30 })

  assert.deepEqual(
    selectWorkspaceCrewProjectionSessionIds({
      activeSessionId: active.id,
      sessions: [idle, backgroundContextCrew, backgroundContextStreaming, backgroundCrew, active],
    }),
    [
      'background-context-session',
      'background-context-streaming',
      'background-session',
      'active-session',
    ]
  )
})
