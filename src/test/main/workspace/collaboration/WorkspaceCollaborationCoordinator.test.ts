/**
 * @test-meta
 * title: 工作区协作协调器
 * summary: 主进程 · 工作区协作：验证多智能体和 Git/文件操作的中心租约仲裁。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

const {
  WorkspaceCollaborationCoordinator,
} = await import('../../../../main/workspace/collaboration')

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

test('WorkspaceCollaborationCoordinator plans multi-lease acquisition in deterministic resource order', () => {
  const coordinator = new WorkspaceCollaborationCoordinator()

  const ordered = coordinator.planLeaseOrder([
    {
      actorId: 'agent-a',
      rootPath: '/repo-b',
      resourceKind: 'git-history',
      operation: 'push force',
    },
    {
      actorId: 'agent-a',
      rootPath: '/repo-a',
      resourceKind: 'path-write',
      operation: 'edit source',
      paths: ['/repo-a/src/index.ts'],
    },
    {
      actorId: 'agent-a',
      rootPath: '/repo-a',
      resourceKind: 'git-head',
      operation: 'switch branch',
    },
  ])

  assert.deepEqual(
    ordered.map((request) => `${request.rootPath}:${request.resourceKind}:${request.operation}`),
    [
      '/repo-a:git-head:switch branch',
      '/repo-b:git-history:push force',
      '/repo-a:path-write:edit source',
    ]
  )
})

test('WorkspaceCollaborationCoordinator acquireLeaseBatch rolls back earlier leases on conflict', () => {
  const coordinator = new WorkspaceCollaborationCoordinator()
  const existing = coordinator.tryAcquireLease({
    actorId: 'agent-b',
    rootPath: '/repo',
    resourceKind: 'path-write',
    operation: 'edit b',
    paths: ['/repo/src/b.ts'],
  })
  assert.equal(existing.ok, true)

  const batch = coordinator.acquireLeaseBatch([
    {
      actorId: 'agent-a',
      rootPath: '/repo',
      resourceKind: 'path-write',
      operation: 'edit a',
      paths: ['/repo/src/a.ts'],
    },
    {
      actorId: 'agent-a',
      rootPath: '/repo',
      resourceKind: 'path-write',
      operation: 'edit b',
      paths: ['/repo/src/b.ts'],
    },
  ])

  assert.equal(batch.ok, false)
  assert.equal(batch.blockingLeases.length, 1)
  assert.equal(batch.blockingLeases[0]?.actorId, 'agent-b')
  assert.deepEqual(
    coordinator.getSnapshot('/repo').leases.map((lease) => lease.actorId),
    ['agent-b']
  )

  existing.lease.release()
})

test('WorkspaceCollaborationCoordinator acquireLeaseBatch releases all acquired handles together', () => {
  const coordinator = new WorkspaceCollaborationCoordinator()

  const batch = coordinator.acquireLeaseBatch([
    {
      actorId: 'agent-a',
      rootPath: '/repo',
      resourceKind: 'path-write',
      operation: 'edit a',
      paths: ['/repo/src/a.ts'],
    },
    {
      actorId: 'agent-a',
      rootPath: '/repo',
      resourceKind: 'git-index',
      operation: 'stage changes',
    },
  ])

  assert.equal(batch.ok, true)
  assert.equal(batch.leases.length, 2)
  assert.deepEqual(
    coordinator.getSnapshot('/repo').leases.map((lease) => lease.actorId),
    ['agent-a', 'agent-a']
  )

  batch.release()

  assert.deepEqual(coordinator.getSnapshot('/repo').leases, [])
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
