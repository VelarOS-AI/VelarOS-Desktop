/** Desktop Project 空间 IPC contracts. */

import type { AppLocale } from './protocol'

import type { DesktopSessionRequest, DesktopSpaceOverview } from './desktopSpaceContracts'

/**
 * 项目命令、git 与文件读取的数据形状，原先借用旧 `@velaros-ai/project` 包的契约。
 *
 * 对应的主进程实现已随旧包断开（通道见 `scripts/checks/ipcDisconnectedChannels.json`）；按领域
 * 接回当前 Platform 时对照 `@velaros-ai/velaros/project`、`shell` 的契约重新定形。
 */

export interface ProjectBackgroundProcessInfo {
  taskId: Nullable<string>
  sessionId: Nullable<string>
  pid: Nullable<number>
  logPath: Nullable<string>
  ports: number[]
  reason: Nullable<string>
  terminateCommand: Nullable<string>
  forceTerminateCommand: Nullable<string>
  fallbackTerminateCommand: Nullable<string>
  requested: boolean
  autoStarted: boolean
}

export interface ProjectCommandResult {
  command: string
  cwd: string
  exitCode: Nullable<number>
  signal: Nullable<string>
  stdout: string
  stderr: string
  logPath?: LooseOptional<string>
  durationMs: number
  timedOut: boolean
  aborted: boolean
  truncated: boolean
  capture?: ProjectCommandOutputCapture
  cleanupIncomplete?: boolean
  ownership?: {
    backend: 'windows-job' | 'process-tree'
    parentDeathCleanup: boolean
    reason: string
  }
  success: boolean
  backgroundProcess?: LooseOptional<ProjectBackgroundProcessInfo>
  verification: ProjectVerificationSummary
  systemToolSuggestion?: LooseOptional<ProjectToolInstallSuggestion>
}

export interface ProjectCommandOutputCapture {
  status: 'complete' | 'truncated' | 'failed'
  encoding: 'utf-8'
  totalBytes: number
  storedBytes: number
  omittedBytes: number
  decodeErrors: number
  error?: string
}

export interface ProjectVerificationSummary {
  kind: ProjectVerificationKind
  status: ProjectVerificationStatus
  issues: string[]
}

export type ProjectVerificationKind = 'build' | 'lint' | 'test' | 'typecheck' | 'unknown'

export type ProjectVerificationStatus = 'aborted' | 'failed' | 'passed' | 'timed-out' | 'unknown'

export interface ProjectToolInstallSuggestion {
  id: string
  toolId: string
  label: string
  command: string
  packageName: string
  reason: string
  installCommand: Nullable<string>
  installAvailable: boolean
  detectedAt: number
  triggeredBy: {
    scope: 'project' | 'system'
    command: string
  }
  alternatives?: ProjectToolInstallAlternative[]
}

export interface ProjectToolInstallAlternative {
  id: string
  label: {
    'zh-CN': string
    'en-US': string
  }
  description: {
    'zh-CN': string
    'en-US': string
  }
  draft: {
    'zh-CN': string
    'en-US': string
  }
}

export interface ProjectGitBranch {
  name: string
  current: boolean
  upstream: Nullable<string>
  /** 本地分支或远程跟踪引用；旧调用方未提供时按本地分支处理。 */
  kind?: 'local' | 'remote'
  /** 最近一次提交时间，用于让分支菜单保持稳定、常用分支优先。 */
  lastCommitAt?: number
}

export interface ProjectGitCommitResult {
  commitSha: string
  message: string
  changedFiles: number
  lineStats: ProjectGitLineStats
}

export interface ProjectGitLineStats {
  additions: number
  deletions: number
  changedFiles: number
  binaryFiles: number
}

export interface ProjectGitDiffOptions {
  commitSha?: string
  staged?: boolean
  path?: string
  originalPath?: string
  maxChars?: number
}

export interface ProjectGitDiffResult {
  scope: 'commit' | 'working' | 'staged'
  path?: string
  diff: string
  truncated: boolean
}

export type ProjectGitFileAction = 'discard' | 'stage' | 'unstage'

export interface ProjectGitFileActionResult {
  action: ProjectGitFileAction
  path: string
  status: ProjectGitStatusResult
}

export interface ProjectGitStatusResult {
  branch: Nullable<string>
  upstream: Nullable<string>
  ahead: number
  behind: number
  isClean: boolean
  changedFiles: number
  stagedFiles: number
  unstagedFiles: number
  untrackedFiles: number
  entries: ProjectGitFileStatusEntry[]
}

export interface ProjectGitFileStatusEntry {
  path: string
  originalPath?: string
  indexStatus: string
  workTreeStatus: string
}

export interface ProjectGitLogEntry {
  sha: string
  shortSha: string
  subject: string
  authorName: string
  authorEmail: Nullable<string>
  authoredAt: number
  refs: string[]
}

export interface ProjectGitLogOptions {
  branch?: string
  limit?: number
  /** 限定为某个文件的历史（`git log --follow -- <path>`），用于「查看 Git 历史」。 */
  path?: string
}

export type ProjectGitRemoteAction = 'fetch' | 'update' | 'upload'

export interface ProjectGitRemoteActionResult {
  action: ProjectGitRemoteAction
  branch: string
  upstream: Nullable<string>
  output: string
}

export interface ProjectGitRestoreResult {
  commitSha: string
  changedFiles: number
}

export interface ProjectReadFileResult {
  path: string
  content: string
  totalLines: number
  startLine: number
  endLine: number
  totalChars: number
  returnedChars: number
  truncated: boolean
  hasMore?: boolean
  remainingLines?: number
  nextStartLine?: LooseOptional<number>
}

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

export interface DesktopProjectGitDiffRequest extends DesktopSessionRequest, ProjectGitDiffOptions {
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

export interface DesktopProjectGitLogRequest extends DesktopSessionRequest, ProjectGitLogOptions {}

export interface DesktopProjectGitFileActionRequest extends DesktopSessionRequest {
  action: ProjectGitFileAction
  path: string
}

export interface ProjectGitRemoteActionOptions {
  githubToken?: string
  privateKeyPath?: string
}

export interface DesktopProjectGitRemoteActionRequest extends DesktopSessionRequest {
  action: ProjectGitRemoteAction
  githubToken?: string
  privateKeyPath?: string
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
