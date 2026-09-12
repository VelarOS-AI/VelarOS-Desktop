/**
 * Desktop 会话的工作区检查点契约。
 *
 * 这些结构描述聊天回退/文件预览的产品持久化与 IPC 载荷，不属于 Kernel，
 * 也不属于可注入 Workspace 能力包的通用执行契约。
 */

export interface WorkspaceRootCheckpoint {
  /** Git 根的绝对路径。 */
  root: string
  /** Desktop 私有 checkpoint ref 指向的提交。 */
  commitId: string
}

export interface ProjectCheckpointSnapshot {
  roots: WorkspaceRootCheckpoint[]
}

export type ProjectCheckpointFileDiffStatus = 'added' | 'deleted' | 'modified'

/**
 * 一个文件改动的归属：`agent` 这一轮只有 Agent 动过它；`mixed` 这一轮里 AI 之外（用户、别的程序、
 * 别的会话）也动过它——差异里混着两边的改动，回溯时不回退它。
 */
export type ProjectRunFileAttribution = 'agent' | 'mixed'

/**
 * 一轮改动归属的认定依据：
 * - `observed`：这一轮的文件监听一直在线；
 * - `unwatched`：监听没起来或中途出错——写文件工具的路径与收尾时逐个文件的改动时刻仍然认得出，
 *   只是 AI 之外的改动可能漏记，混改认得不全；
 * - `unknown`：这一轮没有归属账本（应用中途重启等），认不出谁改的：差异里的文件一律按混改算。
 */
export type ProjectRunAttributionBasis = 'observed' | 'unwatched' | 'unknown'

export interface ProjectCheckpointFileDiff {
  root: string
  path: string
  patch: string
  additions: number
  deletions: number
  status: ProjectCheckpointFileDiffStatus
  binary: boolean
  /** 归属；早于改动归属的旧记录没有它（整个 diff 都算这一轮的）。 */
  attribution?: ProjectRunFileAttribution
}

/** 一个路径在某个快照里的样子：git 文件模式与对象 id。 */
export interface ProjectCheckpointTreeEntry {
  mode: string
  oid: string
}

/** 一轮里 Agent 改过的文件，连同它在这一轮开跑前 / 收尾时的样子（不存在为 null）：回溯按路径撤回靠它。 */
export interface ProjectRunChangeFile extends ProjectCheckpointFileDiff {
  attribution: ProjectRunFileAttribution
  before: Nullable<ProjectCheckpointTreeEntry>
  after: Nullable<ProjectCheckpointTreeEntry>
}

/** 一个根目录下的一个路径（相对根）。 */
export interface ProjectCheckpointPathRef {
  root: string
  path: string
}

/** 按路径撤回的一项：此刻应当是 `expected`（Agent 最后留下的样子），撤回成 `target`（null = 删掉）。 */
export interface ProjectCheckpointPathRestore extends ProjectCheckpointPathRef {
  expected: Nullable<ProjectCheckpointTreeEntry>
  target: Nullable<ProjectCheckpointTreeEntry>
}

export interface ProjectCheckpointDiffFailure {
  root: string
  fromCommitId: string
  toCommitId: string
  error: string
}

export interface ProjectCheckpointRestoreFailure {
  root: string
  commitId: string
  error: string
}

interface ProjectCheckpointSessionRequest {
  sessionId: string
}

export interface DesktopProjectCheckpointCaptureRequest extends ProjectCheckpointSessionRequest {
  checkpointId: string
  label?: string
  rootPath?: LooseOptional<string>
  /**
   * 这是一轮开跑前的检查点：同时为这一轮开改动归属账本（检查点 id 就是这一轮的记录 id），
   * 收尾时 `captureProjectRunChanges` 据此只认 Agent 的改动。
   */
  openRun?: boolean
}

export interface DesktopProjectCheckpointCaptureResult {
  checkpointId: string
  snapshot: ProjectCheckpointSnapshot
  supported: boolean
}

export interface DesktopProjectCheckpointRestoreRequest extends ProjectCheckpointSessionRequest {
  snapshot: ProjectCheckpointSnapshot
}

export interface DesktopProjectCheckpointRestoreResult {
  restored: boolean
  restoredRoots: number
  failedRoots?: ProjectCheckpointRestoreFailure[]
}

export interface DesktopProjectCheckpointDeleteRequest extends ProjectCheckpointSessionRequest {
  checkpointId: string
  snapshot: ProjectCheckpointSnapshot
}

export interface DesktopProjectCheckpointDiffRequest extends ProjectCheckpointSessionRequest {
  before: ProjectCheckpointSnapshot
  after: ProjectCheckpointSnapshot
}

export interface DesktopProjectCheckpointDiffResult {
  changes: ProjectCheckpointFileDiff[]
  failedRoots: ProjectCheckpointDiffFailure[]
}

/**
 * 一轮收尾的「本轮改动」：拿工作树与这一轮开跑前的检查点比，再按这一轮的改动归属只留 Agent 改过的
 * 文件。采完即关掉这一轮的归属账本。
 */
export interface DesktopProjectRunChangesCaptureRequest extends ProjectCheckpointSessionRequest {
  /** 这一轮开跑前的检查点 id（= 这一轮的记录 id）。 */
  checkpointId: string
  /** 这一轮开跑前的多根快照：diff 的起点。 */
  before: ProjectCheckpointSnapshot
}

export interface DesktopProjectRunChangesCaptureResult {
  basis: ProjectRunAttributionBasis
  changes: ProjectRunChangeFile[]
  failedRoots: ProjectCheckpointDiffFailure[]
}

/** 回溯时按路径撤回 Agent 的改动（只动给定的路径，工作树里别的文件一概不碰）。 */
export interface DesktopProjectCheckpointPathRestoreRequest extends ProjectCheckpointSessionRequest {
  paths: ProjectCheckpointPathRestore[]
}

export interface ProjectCheckpointPathRestoreFailure {
  root: string
  error: string
}

/** 按路径撤回的实际结果（失败也要能如实写进回溯说明，所以不抛错）。 */
export interface DesktopProjectCheckpointPathRestoreResult {
  /** 写回、重建或删掉了的路径。 */
  restoredPaths: ProjectCheckpointPathRef[]
  /** 此刻已经不是 Agent 留下的样子（回退前被 AI 之外改过），没有动它的路径。 */
  changedSince: ProjectCheckpointPathRef[]
  /** 撤回失败的根：这些根下的文件状态未知。 */
  failedRoots: ProjectCheckpointPathRestoreFailure[]
}
