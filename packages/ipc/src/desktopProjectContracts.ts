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

/** `git status --porcelain` 的一条：两个状态字符（暂存区、工作区）与相对项目根的路径。 */
export interface ProjectGitFileStatusEntry {
  path: string
  indexStatus: string
  workTreeStatus: string
}

export interface DesktopProjectGitStatusRequest {
  sessionId: string
  projectRoot: string
}

/**
 * 项目根里有改动的条目，给文件树画 Git 状态装饰。路径相对项目根、分隔符为 `/`；不在 git
 * 工作区里时 `repository` 为 false、没有条目。改动太多、输出被截断时 `truncated` 为 true，
 * `entries` 只是其中一部分。
 */
export interface DesktopProjectGitStatus {
  projectRoot: string
  repository: boolean
  entries: ProjectGitFileStatusEntry[]
  truncated: boolean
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

export interface ProjectGitRemoteActionOptions {
  githubToken?: string
  privateKeyPath?: string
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
