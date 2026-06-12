/**
 * @test-meta
 * title: 工作区协作协调器
 * summary: 主进程 · 工作区协作：验证多智能体和 Git/文件操作的中心租约仲裁。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  WorkspaceCollaborationCoordinator,
} from '../../../../main/workspace/collaboration'

test('WorkspaceCollaborationCoordinator blocks git HEAD changes while an agent holds a path write lease', () => {
  const coordinator = new WorkspaceCollaborationCoordinator()
  const actor = coordinator.registerActor({
    actorId: 'agent-edit-1',
    kind: 'sub-agent',
    rootPath: '/repo',
    sessionId: 'sess-1',
    summary: 'editing src/main/agent/SubAgentDispatcher.ts',
  })

  const writeLease = coordinator.tryAcquireLease({
    actorId: actor.actorId,
    rootPath: '/repo',
    resourceKind: 'path-write',
    operation: 'workspace edit',
    paths: ['/repo/src/main/agent/SubAgentDispatcher.ts'],
  })
  assert.equal(writeLease.ok, true)

  const gitLease = coordinator.tryAcquireLease({
    actorId: 'git-ui',
    rootPath: '/repo',
    resourceKind: 'git-head',
    operation: 'git switch main',
  })

  assert.equal(gitLease.ok, false)
  assert.equal(gitLease.code, 'COLLABORATION_CONFLICT')
  assert.match(gitLease.reason, /agent-edit-1/)
  assert.match(gitLease.reason, /git switch main/)
  assert.match(gitLease.reason, /SubAgentDispatcher/)

  writeLease.lease.release()
  actor.complete()
})

test('WorkspaceCollaborationCoordinator allows non-overlapping path writes and blocks overlapping writes', () => {
  const coordinator = new WorkspaceCollaborationCoordinator()
  const first = coordinator.tryAcquireLease({
    actorId: 'agent-a',
    rootPath: '/repo',
    resourceKind: 'path-write',
    operation: 'edit a',
    paths: ['/repo/src/a.ts'],
  })
  assert.equal(first.ok, true)

  const nonOverlapping = coordinator.tryAcquireLease({
    actorId: 'agent-b',
    rootPath: '/repo',
    resourceKind: 'path-write',
    operation: 'edit b',
    paths: ['/repo/src/b.ts'],
  })
  assert.equal(nonOverlapping.ok, true)

  const overlapping = coordinator.tryAcquireLease({
    actorId: 'agent-c',
    rootPath: '/repo',
    resourceKind: 'path-write',
    operation: 'edit a again',
    paths: ['/repo/src/a.ts'],
  })
  assert.equal(overlapping.ok, false)
  assert.equal(overlapping.blockingLeases.length, 1)
  assert.equal(overlapping.blockingLeases[0]?.actorId, 'agent-a')

  nonOverlapping.lease.release()
  first.lease.release()
})

test('WorkspaceCollaborationCoordinator builds scoped model prompt hints for active actors and leases', () => {
  const coordinator = new WorkspaceCollaborationCoordinator()
  coordinator.registerActor({
    actorId: 'agent-edit-1',
    kind: 'sub-agent',
    rootPath: '/repo',
    sessionId: 'sess-1',
    model: 'coder-model',
    summary: 'editing workspace collaboration coordinator',
  })
  coordinator.registerActor({
    actorId: 'other-root-agent',
    kind: 'main-agent',
    rootPath: '/other',
    sessionId: 'sess-2',
    summary: 'editing another project',
  })
  const lease = coordinator.tryAcquireLease({
    actorId: 'agent-edit-1',
    rootPath: '/repo',
    resourceKind: 'path-write',
    operation: 'edit collaboration files',
    paths: ['/repo/src/main/workspace/collaboration/Coordinator.ts'],
  })
  assert.equal(lease.ok, true)

  const hint = coordinator.buildPromptHint({ rootPath: '/repo', requesterActorId: 'main-agent' })

  assert.match(hint ?? '', /协作状态/)
  assert.match(hint ?? '', /agent-edit-1/)
  assert.match(hint ?? '', /coder-model/)
  assert.match(hint ?? '', /path-write/)
  assert.match(hint ?? '', /不要执行 git switch\/checkout\/reset/)
  assert.equal(hint?.includes('other-root-agent'), false)

  lease.lease.release()
})
