/** Desktop Project 空间 IPC contracts. */

import type { AppLocale } from '@velaros-ai/agent/protocol'
import type {
  ProjectGitBranch,
  ProjectGitCommitResult,
  ProjectGitDiffOptions,
  ProjectGitDiffResult,
  ProjectGitFileAction,
  ProjectGitFileActionResult,
  ProjectGitLineStats,
  ProjectGitLogEntry,
  ProjectGitLogOptions,
  ProjectGitRemoteAction,
  ProjectGitRemoteActionResult,
  ProjectGitRestoreResult,
  ProjectGitStatusResult,
} from '@velaros-ai/project/contracts'

import type { DesktopSessionRequest, DesktopSpaceOverview } from './desktopSpaceContracts'

export interface DesktopProjectRootsChangedEvent {
  sessionId: string
  overview: DesktopSpaceOverview
}

export interface DesktopProjectFilesChangedEvent {
  kind: 'velaros.projectFilesChanged'
  source?: 'filesystem-watch' | 'file-change-transaction'
  rootPath: string
  paths: string[]
  sessionIds: string[]
  changedAt: number
}

/** 活动根切换语义：`project` 写入项目 roots。 */
export type DesktopProjectRootScope = 'project'

export interface DesktopProjectRootAddOptions {
  /** 默认添加后激活；恢复持久化 roots 时可关闭，避免抢占当前活动工作区。 */
  activate?: boolean
}

export interface DesktopProjectRootMutationRequest extends DesktopSessionRequest {
  path: string
  scope?: DesktopProjectRootScope
  activate?: boolean
}

export interface DesktopProjectGitCommitRequest extends DesktopSessionRequest {
  locale?: AppLocale
  message?: string
  paths?: string[]
}

export interface DesktopProjectGitCommitMessageRequest extends DesktopSessionRequest {
  locale?: AppLocale
  paths?: string[]
}

export interface DesktopProjectGitDiffRequest
  extends DesktopSessionRequest, ProjectGitDiffOptions {
  rootPath?: string
}

export interface DesktopProjectGitFileAtCommitRequest extends DesktopSessionRequest {
  rootPath?: string
  commitSha: string
  path: string
}

export interface DesktopProjectGitSwitchBranchRequest extends DesktopSessionRequest {
  branch: string
  create?: boolean
  startPoint?: string
  locale?: AppLocale
}

export interface DesktopProjectGitCreateBranchRequest extends DesktopSessionRequest {
  branch: string
}

export interface DesktopProjectGitInitializeRepositoryRequest extends DesktopSessionRequest {}

export interface DesktopProjectGitLogRequest
  extends DesktopSessionRequest, ProjectGitLogOptions {}

export interface DesktopProjectGitFileActionRequest extends DesktopSessionRequest {
  action: ProjectGitFileAction
  path: string
}

export interface ProjectGitRemoteActionOptions {
  githubToken?: string
  privateKeyPath?: string
  sshKeyPath?: string
}

export interface DesktopProjectGitRemoteActionRequest extends DesktopSessionRequest {
  action: ProjectGitRemoteAction
  githubToken?: string
  privateKeyPath?: string
  sshKeyPath?: string
}

/** 在指定绝对路径（如开发工作台 worktree）下读取 Git 摘要。 */
export interface DesktopProjectGitSummaryAtPathRequest extends DesktopSessionRequest {
  rootPath: string
}

export interface DesktopProjectGitSummary {
  rootPath: Nullable<string>
  repository: boolean
  checkedAt: number
  status: Nullable<ProjectGitStatusResult>
  branches: ProjectGitBranch[]
  lineStats: ProjectGitLineStats
}

/** 当前会话内所有已注册 user root 的 Git 摘要列表。 */
export interface DesktopProjectGitSummariesResult {
  summaries: DesktopProjectGitSummary[]
  /** 当前活跃 user root 的摘要，从 summaries 中派生，不存在则为 null。 */
  activeSummary: Nullable<DesktopProjectGitSummary>
}

/** 顶栏 +/- 等轻量展示：只统计 lineStats，不拉完整 status / branches。 */
export interface DesktopProjectGitLineStatsSnapshot {
  rootPath: Nullable<string>
  repository: boolean
  checkedAt: number
  lineStats: ProjectGitLineStats
  branch: Nullable<string>
}

export interface DesktopProjectGitCommitResult {
  rootPath: string
  commit: ProjectGitCommitResult
  summary: DesktopProjectGitSummary
}

export interface DesktopProjectGitCommitMessageResult {
  rootPath: string
  message: Nullable<string>
}

export interface DesktopProjectGitDiffResult extends ProjectGitDiffResult {
  rootPath: string
}

export interface DesktopProjectGitFileAtCommitResult {
  rootPath: string
  content: string
}

export interface DesktopProjectGitSwitchBranchResult {
  rootPath: string
  previousBranch: Nullable<string>
  branch: string
  autoCommit: Nullable<ProjectGitCommitResult>
  restoredAutoCommit: Nullable<ProjectGitRestoreResult>
  summary: DesktopProjectGitSummary
}

export interface DesktopProjectGitCreateBranchResult {
  rootPath: string
  currentBranch: Nullable<string>
  branch: string
  summary: DesktopProjectGitSummary
}

export interface DesktopProjectGitInitializeRepositoryResult {
  rootPath: string
  summary: DesktopProjectGitSummary
}

export interface DesktopProjectGitLogResult {
  rootPath: string
  checkedAt: number
  commits: ProjectGitLogEntry[]
}

export interface DesktopProjectGitFileActionResult {
  rootPath: string
  fileAction: ProjectGitFileActionResult
  summary: DesktopProjectGitSummary
}

export interface DesktopProjectGitRemoteActionResult {
  rootPath: string
  action: ProjectGitRemoteActionResult
  summary: DesktopProjectGitSummary
}

export interface DesktopProjectFileChangeRequest extends DesktopSessionRequest {
  changeId: string
  path?: string
}

export interface DesktopProjectFileChangePreviewResult {
  changeId: string
  rootPath?: string
  path: string
  created: boolean
  /** true 表示该事务应用后删除了这个路径；持久化补偿回放需要区分删除与写成空文件。 */
  deleted?: boolean
  rolledBack: boolean
  /**
   * false 表示该 diff 快照只用于展示，不能通过实时事务或持久化补偿事务回退/恢复。
   */
  revertAvailable?: boolean
  beforeContent: string
  afterContent: string
}

export interface DesktopProjectFileRollbackResult {
  changeId: string
  path: string
  rolledBack: boolean
  alreadyRolledBack: boolean
}

export interface DesktopProjectFileRestoreResult {
  changeId: string
  path: string
  rolledBack: boolean
  alreadyRestored: boolean
}
