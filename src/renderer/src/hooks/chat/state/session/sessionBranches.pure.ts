import type { WorkspaceCheckpointRef } from '@shared/types'

import type {
  ChatSession,
  ConversationBranch,
  ConversationBranchState,
} from '../../runtime/models/chatTypes'

import { forkAtCheckpoint } from './conversationCheckpoints.pure'

/**
 * 会话内分支（session 级「类 git」分支）的纯逻辑层。
 *
 * 模型：活动分支的状态 = session 的活动字段（messages / checkpoints / headSnapshot ...），其
 * `state` 为 null；归档（非活动）分支整份保存在 `branch.state` 里。切换 = 把活动状态写回归档、再把
 * 目标分支状态读出为活动（工作区文件由调用方按 tip 引用还原）。不做 merge。
 */

export const SessionBranchMaxRetained = 24
const BranchNameMaxChars = 40

export interface BranchWorkspaceCapture {
  ref: WorkspaceCheckpointRef
  checkpointId: Nullable<string>
}

const UnsupportedWorkspace: BranchWorkspaceCapture = {
  ref: { kind: 'unsupported' },
  checkpointId: null,
}

export function createMainBranch(now: number, name = 'main'): ConversationBranch {
  return {
    id: `branch-main-${now}`,
    name,
    parentBranchId: null,
    forkedFromCheckpointId: null,
    createdAt: now,
    updatedAt: now,
    // main 始终停留在用户真实源根原地，无独立 worktree。
    worktreePath: null,
    state: null,
  }
}

export function buildBranchName(summary: LooseOptional<string>, createdAt: number): string {
  const normalized = (summary ?? '').replace(/\s+/g, ' ').trim()
  if (normalized.isBlank) {
    return `分支 · ${new Date(createdAt).toLocaleTimeString()}`
  }
  return normalized.truncate(BranchNameMaxChars)
}

export function findBranch(
  session: ChatSession,
  branchId: string
): Nullable<ConversationBranch> {
  return toNullable(session.branches.find((branch) => branch.id === branchId))
}

export function getActiveBranch(session: ChatSession): Nullable<ConversationBranch> {
  return findBranch(session, session.activeBranchId)
}

/** main 分支（无父分支）停留在真实源根原地，没有独立 worktree。 */
export function isMainBranch(branch: { parentBranchId: Nullable<string> }): boolean {
  return !isPresent(branch.parentBranchId)
}

/** 由当前活动分支推导 agent 应使用的活动根（main→源根；非 main→worktree 或源根回退）。 */
export function resolveSessionBranchActiveRoot(session: ChatSession): Nullable<string> {
  const branch = getActiveBranch(session)
  if (!isPresent(branch) || isMainBranch(branch)) {
    return session.workspaceSourceRoot
  }
  return branch.worktreePath ?? session.workspaceSourceRoot
}

/** 活动根切换语义：main 走用户根；非 main 分支 worktree 走受管根（不污染 roots 列表）。 */
export function branchActiveRootScope(session: ChatSession): 'user' | 'branch-managed' {
  const branch = getActiveBranch(session)
  if (!isPresent(branch) || isMainBranch(branch)) {
    return 'user'
  }
  return 'branch-managed'
}

function liveBranchState(
  session: ChatSession,
  workspace: BranchWorkspaceCapture
): ConversationBranchState {
  return {
    messages: session.messages,
    messageRunMarkers: session.messageRunMarkers,
    trace: session.trace,
    turnContexts: session.turnContexts,
    checkpoints: session.checkpoints,
    headSnapshot: session.headSnapshot,
    workspaceRef: workspace.ref,
    workspaceCheckpointId: workspace.checkpointId,
  }
}

function withLiveFromState(session: ChatSession, state: ConversationBranchState): ChatSession {
  return {
    ...session,
    messages: state.messages,
    messageRunMarkers: state.messageRunMarkers,
    trace: state.trace,
    turnContexts: state.turnContexts,
    checkpoints: state.checkpoints,
    headSnapshot: state.headSnapshot,
  }
}

function archiveActive(
  branches: ConversationBranch[],
  activeBranchId: string,
  state: ConversationBranchState,
  now: number
): ConversationBranch[] {
  return branches.map((branch) =>
    branch.id === activeBranchId ? { ...branch, state, updatedAt: now } : branch
  )
}

/**
 * 切换到目标（归档）分支：归档当前活动分支、激活目标分支。
 *
 * 调用方负责在切换前后用目标分支的 `state.workspaceRef` 还原工作区文件。目标分支必须存在且已归档。
 */
export function switchToBranch(
  session: ChatSession,
  targetBranchId: string,
  currentWorkspace: BranchWorkspaceCapture,
  now: number = Date.now()
): Nullable<ChatSession> {
  if (targetBranchId === session.activeBranchId) {
    return null
  }
  const target = findBranch(session, targetBranchId)
  if (!isPresent(target) || !isPresent(target.state)) {
    return null
  }

  const archived = archiveActive(
    session.branches,
    session.activeBranchId,
    liveBranchState(session, currentWorkspace),
    now
  )
  const activated = archived.map((branch) =>
    branch.id === targetBranchId ? { ...branch, state: null, updatedAt: now } : branch
  )
  return {
    ...withLiveFromState(session, target.state),
    branches: activated,
    activeBranchId: targetBranchId,
  }
}

/**
 * 从当前 tip 新建分支并切入（类似 `git checkout -b`）。
 *
 * 归档当前活动分支为它「当前的样子」，新分支以相同状态继续；文件不变（同一 tip），调用方无需还原。
 */
export function createBranchFromCurrent(
  session: ChatSession,
  input: {
    id: string
    name: string
    currentWorkspace?: BranchWorkspaceCapture
    worktreePath?: LooseOptional<string>
    now?: number
  }
): ChatSession {
  const now = input.now ?? Date.now()
  const archived = archiveActive(
    session.branches,
    session.activeBranchId,
    liveBranchState(session, input.currentWorkspace ?? UnsupportedWorkspace),
    now
  )
  const branch: ConversationBranch = {
    id: input.id,
    name: input.name,
    parentBranchId: session.activeBranchId,
    forkedFromCheckpointId: session.checkpoints.activeCheckpointId,
    createdAt: now,
    updatedAt: now,
    worktreePath: toNullable(input.worktreePath),
    state: null,
  }
  return {
    ...session,
    branches: [...archived, branch],
    activeBranchId: branch.id,
  }
}

/** 设置某分支的隔离 worktree 路径（切入分支时按需懒建 worktree 后回写）。 */
export function setBranchWorktreePath(
  session: ChatSession,
  branchId: string,
  worktreePath: Nullable<string>
): ChatSession {
  return {
    ...session,
    branches: session.branches.map((branch) =>
      branch.id === branchId ? { ...branch, worktreePath, updatedAt: Date.now() } : branch
    ),
  }
}

/**
 * 在「过去某检查点」发新消息时：把被放弃的未来分支（headSnapshot + 之后的检查点）归档成一个新分支，
 * 当前活动分支的时间线裁到分叉点、清空 headSnapshot。不删除任何工作区快照（都归到新分支名下）。
 *
 * 未在时间旅行时原样返回（无新分支）。
 */
export function divergeIntoNewBranch(
  session: ChatSession,
  input: { id: string; name: string; now?: number }
): ChatSession {
  const head = session.headSnapshot
  const activeId = session.checkpoints.activeCheckpointId
  if (!isPresent(head) || !isPresent(activeId)) {
    return session
  }
  const now = input.now ?? Date.now()
  const fork = forkAtCheckpoint(session.checkpoints, activeId)
  const futureBranch: ConversationBranch = {
    id: input.id,
    name: input.name,
    parentBranchId: session.activeBranchId,
    forkedFromCheckpointId: activeId,
    createdAt: now,
    updatedAt: now,
    // 归档的未来分支文件停在 head.workspaceRef；其 worktree 在被切入时懒建。
    worktreePath: null,
    state: {
      messages: head.messages,
      messageRunMarkers: head.messageRunMarkers,
      trace: head.trace,
      turnContexts: head.turnContexts,
      checkpoints: { checkpoints: fork.evicted, activeCheckpointId: null },
      headSnapshot: null,
      workspaceRef: head.workspaceRef,
      workspaceCheckpointId: head.workspaceCheckpointId,
    },
  }
  return {
    ...session,
    branches: [...session.branches, futureBranch],
    checkpoints: fork.timeline,
    headSnapshot: null,
  }
}

export function renameBranch(session: ChatSession, branchId: string, name: string): ChatSession {
  const normalized = name.replace(/\s+/g, ' ').trim().truncate(BranchNameMaxChars)
  if (normalized.isBlank) {
    return session
  }
  return {
    ...session,
    branches: session.branches.map((branch) =>
      branch.id === branchId ? { ...branch, name: normalized, updatedAt: Date.now() } : branch
    ),
  }
}

export interface RemoveBranchResult {
  session: ChatSession
  /** 待清理的工作区快照（分支 tip / headSnapshot / 各检查点的 git ref）。 */
  evicted: Array<{ checkpointId: string; ref: WorkspaceCheckpointRef }>
}

function collectBranchWorkspaceRefs(
  state: ConversationBranchState
): Array<{ checkpointId: string; ref: WorkspaceCheckpointRef }> {
  const entries: Array<{ checkpointId: string; ref: WorkspaceCheckpointRef }> = []
  if (isPresent(state.workspaceCheckpointId)) {
    entries.push({ checkpointId: state.workspaceCheckpointId, ref: state.workspaceRef })
  }
  if (isPresent(state.headSnapshot?.workspaceCheckpointId)) {
    entries.push({
      checkpointId: state.headSnapshot.workspaceCheckpointId,
      ref: state.headSnapshot.workspaceRef,
    })
  }
  for (const checkpoint of state.checkpoints.checkpoints) {
    entries.push({ checkpointId: checkpoint.id, ref: checkpoint.workspaceRef })
  }
  return entries
}

/** 删除一个归档分支（不可删活动分支），并上报其工作区快照供清理。 */
export function removeBranch(session: ChatSession, branchId: string): RemoveBranchResult {
  if (branchId === session.activeBranchId) {
    return { session, evicted: [] }
  }
  const target = findBranch(session, branchId)
  if (!isPresent(target)) {
    return { session, evicted: [] }
  }
  const evicted = isPresent(target.state) ? collectBranchWorkspaceRefs(target.state) : []
  return {
    session: {
      ...session,
      branches: session.branches.filter((branch) => branch.id !== branchId),
    },
    evicted,
  }
}
