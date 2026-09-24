/** Desktop System IPC contracts. */

import type {
  ShellBackgroundTaskRecord,
  ShellTaskTerminateReport,
} from '@velaros-ai/velaros/shell/contracts'

import type { DesktopSessionRequest } from './desktopSpaceContracts'

/**
 * 后台任务就是当前 Platform 本机宿主任务表里的记录（`@velaros-ai/velaros/shell/contracts`），
 * 列表里不带 `recentOutput`：那段输出最长五百万字，界面用不着。
 *
 * 命令输出、路径打开与工具安装的形状原先借用旧 `@velaros-ai/system` 包的契约；还没接回的通道见
 * `scripts/checks/ipcDisconnectedChannels.json`，接回时对照 Platform 的 Shell* 类型重新定形。
 */
export type SystemBackgroundTaskRecord = Omit<ShellBackgroundTaskRecord, 'recentOutput'>

export interface SystemBackgroundTaskTerminateRequest {
  taskId: string
  sessionId?: string
  /** 直接强杀（SIGKILL），不先发普通的终止信号。 */
  force?: boolean
}

export interface SystemCommandOutputCapture {
  status: 'complete' | 'truncated' | 'failed'
  encoding: 'utf-8'
  totalBytes: number
  storedBytes: number
  omittedBytes: number
  decodeErrors: number
  error?: string
}

/** 系统默认应用打开路径的回执；`path` 是按会话解析后的绝对路径。 */
export interface SystemOpenPathResult {
  path: string
  opened: boolean
}

export interface SystemProcessConfinementEvidence {
  mode: SystemProcessConfinementMode
  enforcement: SystemProcessConfinementEnforcement
  backend: SystemProcessConfinementBackend
  reason: string
  /** 受约束模式下真实批准的写根；`danger-full-access` 为空表示不采用 allowlist。 */
  writableRoots: string[]
}

export type SystemProcessConfinementMode = 'read-only' | 'workspace-write' | 'danger-full-access'

export type SystemProcessConfinementEnforcement = 'none' | 'partial' | 'full'

export type SystemProcessConfinementBackend = 'none' | 'bubblewrap' | 'seatbelt' | 'host'

/** 在文件管理器中定位路径的回执；`path` 是按会话解析后的绝对路径。 */
export interface SystemRevealPathResult {
  path: string
  revealed: boolean
}

export interface SystemShellDescriptor {
  kind: SystemShellKind
  name: string
  shellPath: string
  args: string[]
  readiness: 'detected' | 'ready'
  version: Nullable<string>
  recommendation: Nullable<SystemShellRecommendation>
}

export type SystemShellKind = 'git-bash' | 'pwsh' | 'powershell' | 'cmd' | 'posix'

export interface SystemShellRecommendation {
  code: 'INSTALL_GIT_BASH'
  message: string
  url: string
}

export interface SystemToolInstallSuggestion {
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
  alternatives?: SystemToolInstallAlternative[]
}

export interface SystemToolInstallAlternative {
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

export interface SystemCommandResult {
  command: string
  cwd: string
  exitCode: Nullable<number>
  signal: Nullable<string>
  stdout: string
  stderr: string
  logPath?: string
  durationMs: number
  timedOut: boolean
  aborted: boolean
  truncated: boolean
  capture?: SystemCommandOutputCapture
  shell?: SystemShellDescriptor
  cleanupIncomplete?: boolean
  ownership?: {
    backend: 'windows-job' | 'process-tree'
    parentDeathCleanup: boolean
    reason: string
  }
  outputWindow?: SystemCommandOutputWindow
  outputContinuation?: SystemCommandOutputContinuation
  success: boolean
  /** 缺席仅用于兼容旧宿主；新执行器必须报告真实的进程约束事实。 */
  confinement?: SystemProcessConfinementEvidence
  backgroundProcess?: SystemBackgroundProcessInfo
  verification: SystemVerificationSummary
  systemToolSuggestion?: LooseOptional<SystemToolInstallSuggestion>
}

export interface SystemCommandOutputWindow {
  /** 返回窗口保留完整输出的末尾，而不是开头。 */
  retained: 'tail'
  /** false 表示整体输出更长；不影响已返回末尾窗口的真实性。 */
  complete: boolean
  /** 进程结束后窗口的末端与完整输出末端一致。 */
  endPreserved: true
}

export interface SystemCommandOutputContinuation {
  /** 完整输出由会话内部终端日志管理，不是普通工作区文件。 */
  kind: 'session-terminal-log'
  /** 交给会话终端输出召回能力的稳定查询词。 */
  query: string
  /** 可直接执行的召回工具，避免把系统命令误交给 job:*。 */
  tool: 'context:recall'
  args: {
    query: string
    kind: 'terminal'
  }
}

export interface SystemBackgroundProcessInfo {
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
  /** 精确查询该系统后台任务状态；不能交给内核 job:* 工具。 */
  statusContinuation?: {
    tool: 'system:list-tasks'
    args: {
      taskId: string
    }
  }
}

export interface SystemVerificationSummary {
  kind: 'build' | 'lint' | 'test' | 'typecheck' | 'unknown'
  status: 'aborted' | 'failed' | 'passed' | 'timed-out' | 'unknown'
  issues: string[]
}

/** 任务起来了、被停下了、自己退出了。 */
export type SystemBackgroundTasksChangedKind = 'recorded' | 'terminated' | 'exited'

export interface SystemBackgroundTasksChangedEvent {
  kind: 'velaros.systemBackgroundTasksChanged'
  changeKind: SystemBackgroundTasksChangedKind
  sessionId: Nullable<string>
  taskIds: string[]
  changedAt: number
}

export interface SystemWindowScreenshotResult {
  dataUrl: string
  width: number
  height: number
  capturedAt: number
}

export interface SystemRelaunchAppRequest {
  reason?: LooseOptional<string>
}

export interface SystemPathActionRequest extends DesktopSessionRequest {
  path: string
}

export interface SystemLocalAttachmentFileRequest extends DesktopSessionRequest {
  path: string
  name?: string
  mediaType?: string
  expectedSize?: number
  expectedLastModified?: number
}

export interface SystemLocalAttachmentFileResult {
  path: string
  name: string
  mediaType: string
  size: number
  lastModified: number
  data: Uint8Array
}

export interface SystemLocalAttachmentFileWriteRequest extends DesktopSessionRequest {
  path: string
  content: string
  expectedSize?: number
  expectedLastModified?: number
}

export interface SystemLocalAttachmentFileWriteResult {
  path: string
  size: number
  lastModified: number
}

export interface SystemSessionBackgroundTasksTerminateRequest {
  sessionId: string
  force?: boolean
}

export interface SystemSessionBackgroundTasksTerminateResult {
  sessionId: string
  requestedCount: number
  terminatedCount: number
  results: ShellTaskTerminateReport[]
}
