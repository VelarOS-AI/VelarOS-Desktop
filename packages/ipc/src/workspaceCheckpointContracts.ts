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

export interface WorkspaceCheckpointSnapshot {
  roots: WorkspaceRootCheckpoint[]
}

export type WorkspaceCheckpointFileDiffStatus = 'added' | 'deleted' | 'modified'

export interface WorkspaceCheckpointFileDiff {
  root: string
  path: string
  patch: string
  additions: number
  deletions: number
  status: WorkspaceCheckpointFileDiffStatus
  binary: boolean
}

export interface WorkspaceCheckpointDiffFailure {
  root: string
  fromCommitId: string
  toCommitId: string
  error: string
}

export interface WorkspaceCheckpointRestoreFailure {
  root: string
  commitId: string
  error: string
}

interface WorkspaceCheckpointSessionRequest {
  sessionId: string
}

export interface SystemCaptureWorkspaceCheckpointRequest extends WorkspaceCheckpointSessionRequest {
  checkpointId: string
  label?: string
  rootPath?: LooseOptional<string>
}

export interface SystemCaptureWorkspaceCheckpointResult {
  checkpointId: string
  snapshot: WorkspaceCheckpointSnapshot
  supported: boolean
}

export interface SystemRestoreWorkspaceCheckpointRequest extends WorkspaceCheckpointSessionRequest {
  snapshot: WorkspaceCheckpointSnapshot
}

export interface SystemRestoreWorkspaceCheckpointResult {
  restored: boolean
  restoredRoots: number
  failedRoots?: WorkspaceCheckpointRestoreFailure[]
}

export interface SystemDeleteWorkspaceCheckpointRequest extends WorkspaceCheckpointSessionRequest {
  checkpointId: string
  snapshot: WorkspaceCheckpointSnapshot
}

export interface SystemDiffWorkspaceCheckpointRequest extends WorkspaceCheckpointSessionRequest {
  before: WorkspaceCheckpointSnapshot
  after: WorkspaceCheckpointSnapshot
}

export interface SystemDiffWorkspaceCheckpointResult {
  changes: WorkspaceCheckpointFileDiff[]
  failedRoots: WorkspaceCheckpointDiffFailure[]
}
