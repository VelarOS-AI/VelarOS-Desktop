/**
 * @test-meta
 * title: 会话内分支（纯逻辑）
 * summary: 渲染层 · session 级类 git 分支：新建/切换(归档↔激活)/diverge 留支/删除清理（原地多根影子快照）。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { WorkspaceCheckpointSnapshot } from '@velaros/core/types'

import type {
  ChatSession,
  ConversationCheckpoint,
} from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  appendCheckpoint,
  createCheckpointTimeline,
} from '../../../renderer/src/hooks/chat/state/session/conversationCheckpoints.pure'
import {
  archiveRewindFutureIntoBranch,
  collectSessionWorkspaceSnapshots,
  createBranchFromCurrent,
  createMainBranch,
  divergeIntoNewBranch,
  getActiveBranch,
  isMainBranch,
  removeBranch,
  switchToBranch,
} from '../../../renderer/src/hooks/chat/state/session/sessionBranches.pure'

type Capture = { snapshot: WorkspaceCheckpointSnapshot; checkpointId: string }

function snapshot(id: string): WorkspaceCheckpointSnapshot {
  return { roots: [{ root: '/repo', commitId: `commit-${id}` }] }
}

function gitCapture(id: string): Capture {
  return { snapshot: snapshot(id), checkpointId: `cp-${id}` }
}

const emptyCapture: Capture = { snapshot: { roots: [] }, checkpointId: null as unknown as string }

function makeCheckpoint(id: string, messageCount: number): ConversationCheckpoint {
  return {
    id,
    label: `cp-${id}`,
    createdAt: messageCount,
    messageCount,
    cutoffTimestamp: messageCount,
    workspaceSnapshot: snapshot(id),
    workspaceSupported: true,
  }
}

function makeSession(): ChatSession {
  const main = createMainBranch(1)
  return {
    messages: [],
    messageRunMarkers: [],
    trace: [],
    turnContexts: [],
    checkpoints: createCheckpointTimeline(),
    headSnapshot: null,
    branches: [main],
    activeBranchId: main.id,
    workspaceSourceRoot: '/repo',
  } as unknown as ChatSession
}

test('createBranchFromCurrent archives main and activates the new branch in place', () => {
  const session = makeSession()
  const nextResult = createBranchFromCurrent(session, {
    id: 'branch-a',
    name: 'feature a',
    currentWorkspace: gitCapture('a'),
    now: 100,
  })
  assert.ok(nextResult)
  const next = nextResult!

  assert.equal(next.activeBranchId, 'branch-a')
  assert.equal(next.branches.length, 2)

  const active = getActiveBranch(next)
  assert.equal(active?.id, 'branch-a')
  // 原地多根：分支不再持有 worktree 路径。
  assert.equal(active?.worktreePath, null)
  // 活动分支状态必为 null（状态即 session 活动字段）。
  assert.equal(active?.state, null)

  const archivedMain = next.branches.find((branch) => branch.id !== 'branch-a')
  assert.ok(archivedMain)
  assert.ok(archivedMain?.state)
  // 归档的 main 保存了多根快照。
  assert.equal(archivedMain?.state?.workspaceSnapshot.roots[0]?.commitId, 'commit-a')
})

test('switchToBranch round-trips active and archived state', () => {
  const created = createBranchFromCurrent(makeSession(), {
    id: 'branch-a',
    name: 'a',
    currentWorkspace: gitCapture('a'),
    now: 100,
  })
  assert.ok(created)
  const session = created!
  const mainId = session.branches.find((branch) => branch.id !== 'branch-a')!.id

  const back = switchToBranch(session, mainId, gitCapture('b'), 200)
  assert.ok(back)
  assert.equal(back?.activeBranchId, mainId)
  // 切回后 main 状态变活动（null），branch-a 变归档（非 null）。
  assert.equal(back?.branches.find((b) => b.id === mainId)?.state, null)
  const archivedA = back?.branches.find((b) => b.id === 'branch-a')
  assert.ok(archivedA?.state)
  // 离开 branch-a 时捕获的多根快照被写进它的归档状态。
  assert.equal(archivedA?.state?.workspaceSnapshot.roots[0]?.commitId, 'commit-b')
})

test('switchToBranch is a no-op when target is already active or missing', () => {
  const session = makeSession()
  assert.equal(switchToBranch(session, session.activeBranchId, emptyCapture), null)
  assert.equal(switchToBranch(session, 'nope', emptyCapture), null)
})

test('divergeIntoNewBranch archives the abandoned future and forks the timeline', () => {
  let session = makeSession()
  const append1 = appendCheckpoint(session.checkpoints, makeCheckpoint('c1', 0))
  const append2 = appendCheckpoint(append1.timeline, makeCheckpoint('c2', 2))
  session = {
    ...session,
    checkpoints: { ...append2.timeline, activeCheckpointId: 'c1' },
    headSnapshot: {
      messages: [],
      messageRunMarkers: [],
      trace: [],
      turnContexts: [],
      workspaceSnapshot: { roots: [{ root: '/repo', commitId: 'head-commit' }] },
      workspaceCheckpointId: 'head-cp',
    },
  } as unknown as ChatSession

  const diverged = divergeIntoNewBranch(session, { id: 'branch-future', name: 'old future', now: 300 })

  assert.equal(diverged.headSnapshot, null)
  assert.equal(diverged.branches.length, 2)
  const future = diverged.branches.find((branch) => branch.id === 'branch-future')
  assert.ok(future?.state)
  assert.equal(future?.worktreePath, null)
  assert.equal(future?.state?.workspaceSnapshot.roots[0]?.commitId, 'head-commit')
  assert.deepEqual(
    future?.state?.checkpoints.checkpoints.map((checkpoint) => checkpoint.id),
    ['c1', 'c2']
  )
  assert.deepEqual(
    diverged.checkpoints.checkpoints.map((checkpoint) => checkpoint.id),
    ['c1']
  )
})

test('divergeIntoNewBranch is a no-op when not time traveling', () => {
  const session = makeSession()
  assert.equal(divergeIntoNewBranch(session, { id: 'x', name: 'x' }), session)
})

test('archiveRewindFutureIntoBranch preserves the abandoned head as a restorable branch', () => {
  const session = {
    ...makeSession(),
    messages: [{ id: 'm0' }, { id: 'm1' }, { id: 'm2' }],
    checkpoints: appendCheckpoint(
      appendCheckpoint(createCheckpointTimeline(), makeCheckpoint('c1', 1)).timeline,
      makeCheckpoint('c2', 2)
    ).timeline,
    workspaceSourceRoot: '/repo',
  } as unknown as ChatSession
  const rewound = {
    ...session,
    messages: [{ id: 'm0' }],
    checkpoints: {
      checkpoints: [makeCheckpoint('c1', 1)],
      activeCheckpointId: null,
    },
  } as unknown as ChatSession

  const archived = archiveRewindFutureIntoBranch(session, {
    id: 'branch-rewind-future',
    name: 'before rewind',
    rewoundSession: rewound,
    forkedFromCheckpointId: 'c1',
    currentWorkspace: gitCapture('head'),
    now: 400,
  })

  assert.deepEqual(archived.messages.map((message) => message.id), ['m0'])
  assert.equal(archived.checkpoints.checkpoints.length, 1)
  const future = archived.branches.find((branch) => branch.id === 'branch-rewind-future')
  assert.ok(future?.state)
  assert.equal(future.parentBranchId, session.activeBranchId)
  assert.equal(future.forkedFromCheckpointId, 'c1')
  assert.deepEqual(
    future.state.messages.map((message) => message.id),
    ['m0', 'm1', 'm2']
  )
  assert.deepEqual(
    future.state.checkpoints.checkpoints.map((checkpoint) => checkpoint.id),
    ['c1', 'c2']
  )
  assert.equal(future.state.workspaceSnapshot.roots[0]?.commitId, 'commit-head')
})

test('removeBranch refuses the active branch and reports evicted multi-root snapshots', () => {
  const created = createBranchFromCurrent(makeSession(), {
    id: 'branch-a',
    name: 'a',
    currentWorkspace: gitCapture('a'),
    now: 100,
  })
  assert.ok(created)
  const session = created!
  const mainId = session.branches.find((branch) => branch.id !== 'branch-a')!.id

  const refuse = removeBranch(session, 'branch-a')
  assert.equal(refuse.session.branches.length, 2)
  assert.equal(refuse.evicted.length, 0)

  const onMain = switchToBranch(session, mainId, gitCapture('b'), 200)
  assert.ok(onMain)
  const removed = removeBranch(onMain!, 'branch-a')
  assert.equal(removed.session.branches.length, 1)
  assert.ok(removed.evicted.length >= 1)
  assert.ok(removed.evicted.every((entry) => isPresent(entry.snapshot)))
})

test('removeBranch keeps shared checkpoint snapshots referenced by remaining branches', () => {
  const c1 = makeCheckpoint('shared', 1)
  const c2 = makeCheckpoint('future', 2)
  const main = createMainBranch(1)
  const session = {
    ...makeSession(),
    branches: [
      main,
      {
        id: 'branch-future',
        name: 'old future',
        parentBranchId: main.id,
        forkedFromCheckpointId: c1.id,
        createdAt: 2,
        updatedAt: 2,
        worktreePath: null,
        state: {
          messages: [],
          messagePaging: null,
          messageRunMarkers: [],
          trace: [],
          turnContexts: [],
          checkpoints: { checkpoints: [c1, c2], activeCheckpointId: null },
          headSnapshot: null,
          workspaceSnapshot: snapshot('head'),
          workspaceCheckpointId: 'head-cp',
        },
      },
    ],
    activeBranchId: main.id,
    checkpoints: { checkpoints: [c1], activeCheckpointId: null },
  } as unknown as ChatSession

  const removed = removeBranch(session, 'branch-future')

  assert.deepEqual(
    removed.evicted.map((entry) => entry.checkpointId),
    ['head-cp', 'future']
  )
})

test('collectSessionWorkspaceSnapshots gathers active + archived snapshots', () => {
  let session = makeSession()
  session = {
    ...session,
    checkpoints: appendCheckpoint(session.checkpoints, makeCheckpoint('c1', 0)).timeline,
  }
  const branchedResult = createBranchFromCurrent(session, {
    id: 'branch-a',
    name: 'a',
    currentWorkspace: gitCapture('a'),
    now: 100,
  })
  assert.ok(branchedResult)
  const branched = branchedResult!
  const all = collectSessionWorkspaceSnapshots(branched)
  // 至少含活动分支的 c1 检查点 + 归档 main 的快照。
  assert.ok(all.length >= 2)
})

test('isMainBranch identifies the root branch', () => {
  const session = makeSession()
  assert.ok(isMainBranch(session.branches[0]!))
})
