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

export interface ProjectCheckpointFileDiff {
  root: string
  path: string
  patch: string
  additions: number
  deletions: number
  status: ProjectCheckpointFileDiffStatus
  binary: boolean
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
