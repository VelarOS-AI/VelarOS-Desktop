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
  projectWorkspaceCrewRunsFromDebugSnapshot,
} from '../../../renderer/src/hooks/chat/runtime/ipc/chatWorkspaceCrewProjection.pure'
import { createFreshSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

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

test('workspace crew projection subscribes active sessions and sessions with existing crew runs', () => {
  const active = createFreshSession({ id: 'active-session', createdAt: 10 })
  const backgroundCrew = {
    ...createFreshSession({ id: 'background-session', createdAt: 20 }),
    crewAgentRuns: [createCrewRun({ parentCrewSessionId: 'background-session' })] as never,
  }
  const idle = createFreshSession({ id: 'idle-session', createdAt: 30 })

  assert.deepEqual(
    selectWorkspaceCrewProjectionSessionIds({
      activeSessionId: active.id,
      sessions: [idle, backgroundCrew, active],
    }),
    ['background-session', 'active-session']
  )
})
