import type { WorkspaceCheckpointSnapshot } from '@velaros/core/types'

import type {
  ChatSession,
  ConversationBranch,
  ConversationBranchState,
} from '../../runtime/models/chatTypes'

import { forkAtCheckpoint } from './conversationCheckpoints.pure'
import { canCreateBranchFrom } from './sessionBranchTree.pure'

/**
 * 会话内分支（session 级「类 git」分支）的纯逻辑层。
 *
 * 模型：活动分支的状态 = session 的活动字段（messages / checkpoints / headSnapshot ...），其
 * `state` 为 null；归档（非活动）分支整份保存在 `branch.state` 里。切换 = 把活动状态写回归档、再把
 * 目标分支状态读出为活动（工作区文件由调用方按 tip 引用还原）。不做 merge。
 */

export { SessionBranchMaxDepth, SessionBranchMaxRetained } from './sessionBranchTree.pure'

const BranchNameMaxChars = 40
export const SessionRootBranchName = '会话主线'
const LegacyMainBranchName = 'main'

export interface BranchWorkspaceCapture {
  snapshot: WorkspaceCheckpointSnapshot
  checkpointId: Nullable<string>
}

const UnsupportedWorkspace: BranchWorkspaceCapture = {
  snapshot: { roots: [] },
  checkpointId: null,
}

export function createMainBranch(now: number, name = SessionRootBranchName): ConversationBranch {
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
  if (normalized.isBlank) return `分支 · ${new Date(createdAt).toLocaleTimeString()}`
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

/** main 分支（无父分支）。原地多根方案下所有分支都停留在真实源根，仅文件快照不同。 */
export function isMainBranch(branch: { parentBranchId: Nullable<string> }): boolean {
  return !isPresent(branch.parentBranchId)
}

export function getBranchDisplayName(
  branch: Pick<ConversationBranch, 'name' | 'parentBranchId'>
): string {
  const normalized = branch.name.replace(/\s+/g, ' ').trim()
  if (isMainBranch(branch) && (normalized === LegacyMainBranchName || normalized.isBlank)) return SessionRootBranchName
  return normalized.isBlank ? SessionRootBranchName : normalized
}

function liveBranchState(
  session: ChatSession,
  workspace: BranchWorkspaceCapture
): ConversationBranchState {
  return {
    messages: session.messages,
    messagePaging: session.messagePaging,
    messageRunMarkers: session.messageRunMarkers,
    trace: session.trace,
    turnContexts: session.turnContexts,
    checkpoints: session.checkpoints,
    headSnapshot: session.headSnapshot,
    workspaceSnapshot: workspace.snapshot,
    workspaceCheckpointId: workspace.checkpointId,
  }
}

function inactiveCheckpointTimeline(
  checkpoints: ChatSession['checkpoints']
): ChatSession['checkpoints'] {
  return {
    checkpoints: [...checkpoints.checkpoints],
    activeCheckpointId: null,
  }
}

function withLiveFromState(session: ChatSession, state: ConversationBranchState): ChatSession {
  return {
    ...session,
    messages: state.messages,
    messagePaging: toNullable(state.messagePaging),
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
 * 调用方负责：切换前捕获当前多根快照（传入 `currentWorkspace`），切换后用目标分支的
 * `state.workspaceSnapshot` 原地还原各仓库文件。目标分支必须存在且已归档。
 */
export function switchToBranch(
  session: ChatSession,
  targetBranchId: string,
  currentWorkspace: BranchWorkspaceCapture,
  now: number = Date.now()
): Nullable<ChatSession> {
  if (targetBranchId === session.activeBranchId) return null
  const target = findBranch(session, targetBranchId)
  if (!isPresent(target) || !isPresent(target.state)) return null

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
 */
export function createBranchFromCurrent(
  session: ChatSession,
  input: {
    id: string
    name: string
    currentWorkspace?: BranchWorkspaceCapture
    now?: number
  }
): Nullable<ChatSession> {
  return createBranchFromSource(session, session.activeBranchId, input)
}

function cloneBranchState(state: ConversationBranchState): ConversationBranchState {
  return structuredClone(state)
}

/**
 * 从指定分支 tip 新建分支并切入（类似 `git checkout -b newBranch sourceBranch`）。
 */
export function createBranchFromSource(
  session: ChatSession,
  sourceBranchId: string,
  input: {
    id: string
    name: string
    currentWorkspace?: BranchWorkspaceCapture
    now?: number
  }
): Nullable<ChatSession> {
  if (!canCreateBranchFrom(session, sourceBranchId).allowed) return null

  const source = findBranch(session, sourceBranchId)
  if (!isPresent(source)) return null

  const now = input.now ?? Date.now()

  if (sourceBranchId === session.activeBranchId) {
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
      worktreePath: null,
      state: null,
    }
    return {
      ...session,
      branches: [...archived, branch],
      activeBranchId: branch.id,
    }
  }

  if (!isPresent(source.state)) return null

  const archived = archiveActive(
    session.branches,
    session.activeBranchId,
    liveBranchState(session, input.currentWorkspace ?? UnsupportedWorkspace),
    now
  )
  const branch: ConversationBranch = {
    id: input.id,
    name: input.name,
    parentBranchId: sourceBranchId,
    forkedFromCheckpointId: source.state.checkpoints.activeCheckpointId,
    createdAt: now,
    updatedAt: now,
    worktreePath: null,
    state: null,
  }

  return {
    ...withLiveFromState(session, cloneBranchState(source.state)),
    branches: [...archived, branch],
    activeBranchId: branch.id,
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
  if (!isPresent(head) || !isPresent(activeId)) return session
  const now = input.now ?? Date.now()
  const fork = forkAtCheckpoint(session.checkpoints, activeId)
  const futureBranch: ConversationBranch = {
    id: input.id,
    name: input.name,
    parentBranchId: session.activeBranchId,
    forkedFromCheckpointId: activeId,
    createdAt: now,
    updatedAt: now,
    worktreePath: null,
    state: {
      messages: head.messages,
      messagePaging: toNullable(head.messagePaging),
      messageRunMarkers: head.messageRunMarkers,
      trace: head.trace,
      turnContexts: head.turnContexts,
      checkpoints: inactiveCheckpointTimeline(session.checkpoints),
      headSnapshot: null,
      workspaceSnapshot: head.workspaceSnapshot,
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

export interface ArchiveRewindFutureBranchInput {
  id: string
  name: string
  rewoundSession: ChatSession
  forkedFromCheckpointId?: LooseOptional<string>
  currentWorkspace?: BranchWorkspaceCapture
  now?: number
}

/**
 * destructive rewind 前，把将被裁掉的当前头部归档成一个可切回的会话分支。
 *
 * 这对应 opencode 的 revert/unrevert 安全性，但复用 VelarOS 现有分支模型：
 * active session 使用已经裁剪过的 `rewoundSession`，被放弃的未来作为归档分支保存完整头部。
 */
export function archiveRewindFutureIntoBranch(
  session: ChatSession,
  input: ArchiveRewindFutureBranchInput
): ChatSession {
  if (!isPresent(session.workspaceSourceRoot)) return input.rewoundSession
  if (session.messages.length <= input.rewoundSession.messages.length) return input.rewoundSession
  if (input.rewoundSession.branches.some((branch) => branch.id === input.id)) return input.rewoundSession

  const now = input.now ?? Date.now()
  const futureBranch: ConversationBranch = {
    id: input.id,
    name: input.name,
    parentBranchId: session.activeBranchId,
    forkedFromCheckpointId: toNullable(input.forkedFromCheckpointId),
    createdAt: now,
    updatedAt: now,
    worktreePath: null,
    state: liveBranchState(session, input.currentWorkspace ?? UnsupportedWorkspace),
  }

  return {
    ...input.rewoundSession,
    branches: [...input.rewoundSession.branches, futureBranch],
  }
}

export function renameBranch(session: ChatSession, branchId: string, name: string): ChatSession {
  const normalized = name.replace(/\s+/g, ' ').trim().truncate(BranchNameMaxChars)
  if (normalized.isBlank) return session
  return {
    ...session,
    branches: session.branches.map((branch) =>
      branch.id === branchId ? { ...branch, name: normalized, updatedAt: Date.now() } : branch
    ),
  }
}

/** 待清理的多根工作区快照（分支 tip / headSnapshot / 各检查点的影子 ref）。 */
export interface EvictedWorkspaceSnapshot {
  checkpointId: string
  snapshot: WorkspaceCheckpointSnapshot
}

export interface RemoveBranchResult {
  session: ChatSession
  evicted: EvictedWorkspaceSnapshot[]
}

export function collectBranchWorkspaceSnapshots(
  state: ConversationBranchState
): EvictedWorkspaceSnapshot[] {
  const entries: EvictedWorkspaceSnapshot[] = []
  if (isPresent(state.workspaceCheckpointId)) {
    entries.push({ checkpointId: state.workspaceCheckpointId, snapshot: state.workspaceSnapshot })
  }
  if (isPresent(state.headSnapshot?.workspaceCheckpointId)) {
    entries.push({
      checkpointId: state.headSnapshot.workspaceCheckpointId,
      snapshot: state.headSnapshot.workspaceSnapshot,
    })
  }
  for (const checkpoint of state.checkpoints.checkpoints) {
    entries.push({ checkpointId: checkpoint.id, snapshot: checkpoint.workspaceSnapshot })
  }
  return entries
}

/**
 * 收集整个会话的全部多根工作区快照（删除会话时清理底层影子 ref）。
 *
 * 含：活动分支的检查点 + headSnapshot（在 session 活动字段上），以及所有归档分支 `state` 里的快照。
 */
export function collectSessionWorkspaceSnapshots(session: ChatSession): EvictedWorkspaceSnapshot[] {
  const entries: EvictedWorkspaceSnapshot[] = []
  for (const checkpoint of session.checkpoints.checkpoints) {
    entries.push({ checkpointId: checkpoint.id, snapshot: checkpoint.workspaceSnapshot })
  }
  if (isPresent(session.headSnapshot?.workspaceCheckpointId)) {
    entries.push({
      checkpointId: session.headSnapshot.workspaceCheckpointId,
      snapshot: session.headSnapshot.workspaceSnapshot,
    })
  }
  for (const branch of session.branches) {
    if (isPresent(branch.state)) {
      entries.push(...collectBranchWorkspaceSnapshots(branch.state))
    }
  }
  return entries
}

function workspaceSnapshotRefKey(entry: EvictedWorkspaceSnapshot): string {
  const roots = entry.snapshot.roots
    .map((root) => `${root.root}\u0000${root.commitId}`)
    .sort()
    .join('\u0001')
  return `${entry.checkpointId}\u0002${roots}`
}

/** 删除一个归档分支（不可删活动分支），并上报其工作区快照供清理。 */
export function removeBranch(session: ChatSession, branchId: string): RemoveBranchResult {
  if (branchId === session.activeBranchId) return { session, evicted: [] }
  const target = findBranch(session, branchId)
  if (!isPresent(target)) return { session, evicted: [] }
  if (session.branches.some((branch) => branch.parentBranchId === branchId)) return { session, evicted: [] }
  const nextSession = {
    ...session,
    branches: session.branches.filter((branch) => branch.id !== branchId),
  }
  const retained = new Set(collectSessionWorkspaceSnapshots(nextSession).map(workspaceSnapshotRefKey))
  const evicted = isPresent(target.state)
    ? collectBranchWorkspaceSnapshots(target.state).filter(
        (entry) => !retained.has(workspaceSnapshotRefKey(entry))
      )
    : []
  return { session: nextSession, evicted }
}
