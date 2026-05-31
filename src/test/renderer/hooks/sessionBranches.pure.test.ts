/**
 * @test-meta
 * title: 会话内分支（纯逻辑）
 * summary: 渲染层 · session 级类 git 分支：新建/切换(归档↔激活)/diverge 留支/删除清理/worktree 路径。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type {
  ChatSession,
  ConversationCheckpoint,
} from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  appendCheckpoint,
  createCheckpointTimeline,
} from '../../../renderer/src/hooks/chat/state/session/conversationCheckpoints.pure'
import {
  branchActiveRootScope,
  createBranchFromCurrent,
  createMainBranch,
  divergeIntoNewBranch,
  getActiveBranch,
  isMainBranch,
  removeBranch,
  resolveSessionBranchActiveRoot,
  setBranchWorktreePath,
  switchToBranch,
} from '../../../renderer/src/hooks/chat/state/session/sessionBranches.pure'

type Capture = { ref: { kind: 'git'; commitId: string }; checkpointId: string }

function gitCapture(id: string): Capture {
  return { ref: { kind: 'git', commitId: `commit-${id}` }, checkpointId: `cp-${id}` }
}

function makeCheckpoint(id: string, messageCount: number): ConversationCheckpoint {
  return {
    id,
    label: `cp-${id}`,
    createdAt: messageCount,
    messageCount,
    cutoffTimestamp: messageCount,
    workspaceRef: { kind: 'git', commitId: `commit-${id}` },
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

test('createBranchFromCurrent archives main and activates the new branch with worktree path', () => {
  const session = makeSession()
  const next = createBranchFromCurrent(session, {
    id: 'branch-a',
    name: 'feature a',
    currentWorkspace: gitCapture('a'),
    worktreePath: '/repo.worktrees/a',
    now: 100,
  })

  assert.equal(next.activeBranchId, 'branch-a')
  assert.equal(next.branches.length, 2)

  const active = getActiveBranch(next)
  assert.equal(active?.id, 'branch-a')
  assert.equal(active?.worktreePath, '/repo.worktrees/a')
  // 活动分支状态必为 null（状态即 session 活动字段）。
  assert.equal(active?.state, null)

  const archivedMain = next.branches.find((branch) => branch.id !== 'branch-a')
  assert.ok(archivedMain)
  // 归档的 main 整份保存了状态。
  assert.ok(archivedMain?.state)
})

test('switchToBranch round-trips active and archived state', () => {
  const session = createBranchFromCurrent(makeSession(), {
    id: 'branch-a',
    name: 'a',
    currentWorkspace: gitCapture('a'),
    worktreePath: '/wt/a',
    now: 100,
  })
  const mainId = session.branches.find((branch) => branch.id !== 'branch-a')!.id

  const back = switchToBranch(session, mainId, { ref: { kind: 'unsupported' }, checkpointId: null }, 200)
  assert.ok(back)
  assert.equal(back?.activeBranchId, mainId)
  // 切回后 main 状态变活动（null），branch-a 变归档（非 null）。
  assert.equal(back?.branches.find((b) => b.id === mainId)?.state, null)
  assert.ok(back?.branches.find((b) => b.id === 'branch-a')?.state)
})

test('switchToBranch is a no-op when target is already active or missing', () => {
  const session = makeSession()
  assert.equal(switchToBranch(session, session.activeBranchId, { ref: { kind: 'unsupported' }, checkpointId: null }), null)
  assert.equal(switchToBranch(session, 'nope', { ref: { kind: 'unsupported' }, checkpointId: null }), null)
})

test('divergeIntoNewBranch archives the abandoned future and forks the timeline', () => {
  let session = makeSession()
  // 构造两个检查点的时间线，并把游标停在第一个（模拟时间旅行回到过去）。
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
      workspaceRef: { kind: 'git', commitId: 'head-commit' },
      workspaceCheckpointId: 'head-cp',
    },
  } as unknown as ChatSession

  const diverged = divergeIntoNewBranch(session, { id: 'branch-future', name: 'old future', now: 300 })

  // 旧未来被归档成一个新分支；headSnapshot 清空；时间线裁到分叉点。
  assert.equal(diverged.headSnapshot, null)
  assert.equal(diverged.branches.length, 2)
  const future = diverged.branches.find((branch) => branch.id === 'branch-future')
  assert.ok(future?.state)
  assert.equal(future?.worktreePath, null)
  assert.equal(future?.state?.workspaceRef.kind, 'git')
})

test('divergeIntoNewBranch is a no-op when not time traveling', () => {
  const session = makeSession()
  assert.equal(divergeIntoNewBranch(session, { id: 'x', name: 'x' }), session)
})

test('removeBranch refuses the active branch and reports evicted workspace refs', () => {
  const session = createBranchFromCurrent(makeSession(), {
    id: 'branch-a',
    name: 'a',
    currentWorkspace: gitCapture('a'),
    worktreePath: '/wt/a',
    now: 100,
  })
  const mainId = session.branches.find((branch) => branch.id !== 'branch-a')!.id

  // 删除活动分支被拒绝。
  const refuse = removeBranch(session, 'branch-a')
  assert.equal(refuse.session.branches.length, 2)
  assert.equal(refuse.evicted.length, 0)

  // 删除归档分支（main 已归档），回收其工作区快照。
  const removed = removeBranch(session, mainId)
  assert.equal(removed.session.branches.length, 1)
  assert.ok(removed.evicted.length >= 1)
})

test('setBranchWorktreePath updates only the target branch', () => {
  const session = createBranchFromCurrent(makeSession(), {
    id: 'branch-a',
    name: 'a',
    currentWorkspace: gitCapture('a'),
    worktreePath: null,
    now: 100,
  })
  const next = setBranchWorktreePath(session, 'branch-a', '/wt/lazy')
  assert.equal(next.branches.find((b) => b.id === 'branch-a')?.worktreePath, '/wt/lazy')
})

test('resolveSessionBranchActiveRoot maps main to source root and branch to worktree', () => {
  const session = makeSession()
  assert.equal(resolveSessionBranchActiveRoot(session), '/repo')
  assert.equal(branchActiveRootScope(session), 'user')
  assert.ok(isMainBranch(session.branches[0]!))

  const branched = createBranchFromCurrent(session, {
    id: 'branch-a',
    name: 'a',
    currentWorkspace: gitCapture('a'),
    worktreePath: '/wt/a',
    now: 100,
  })
  assert.equal(resolveSessionBranchActiveRoot(branched), '/wt/a')
  assert.equal(branchActiveRootScope(branched), 'branch-managed')
})
