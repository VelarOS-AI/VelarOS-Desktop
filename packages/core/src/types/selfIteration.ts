export type SelfIterationRunStatus =
  | 'running'
  | 'awaiting-confirmation'
  | 'paused'
  | 'aborted'
  | 'completed'
  | 'failed'

export type SelfIterationRunPhase =
  | 'discover'
  | 'plan'
  | 'mutate'
  | 'verify'
  | 'repair'
  | 'review'
  | 'paused'

export type SelfIterationEventKind =
  | 'created'
  | 'user-command'
  | 'chat-dispatched'
  | 'trace'
  | 'status'
  | 'verification'
  | 'resume'
  | 'abort'
  | 'note'
  | 'error'

export interface SelfIterationRunRecord {
  id: string
  sessionId: string
  workspaceRoot: string
  objective: string
  status: SelfIterationRunStatus
  phase: SelfIterationRunPhase
  currentStep: string
  continuationBrief: string
  createdAt: number
  updatedAt: number
  completedAt: number | null
}

export interface SelfIterationEventRecord {
  id: string
  runId: string
  kind: SelfIterationEventKind
  title: string
  summary: string | null
  payload: Record<string, unknown>
  createdAt: number
}

export interface SelfIterationSnapshot {
  activeRun: SelfIterationRunRecord | null
  recentRuns: SelfIterationRunRecord[]
  events: SelfIterationEventRecord[]
  resumeBrief: string | null
}

export type SelfIterationTargetStatus =
  | 'idle'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'exited'
  | 'failed'

export interface SelfIterationTargetProcessState {
  status: SelfIterationTargetStatus
  command: string | null
  cwd: string | null
  workspace: SelfIterationTargetWorkspace | null
  pid: number | null
  remoteDebuggingPort: number | null
  startedAt: number | null
  updatedAt: number | null
  exitedAt: number | null
  exitCode: number | null
  signal: string | null
  logPath: string | null
  recentOutput: string
  error: string | null
}

export type SelfIterationTargetWorkspaceMode = 'source' | 'worktree'

export interface SelfIterationTargetWorkspace {
  mode: SelfIterationTargetWorkspaceMode
  sourceRoot: string
  targetRoot: string
  /** 当前 run 使用的隔离分支名（per-run branch）。 */
  branchName: string | null
  /**
   * worktree 的 session 主分支名（同一 session 共用）。
   * promote 时 run 分支先合并到此分支，再由此快进到源工作区。
   */
  sessionBranchName: string | null
  baseBranch: string | null
  baseCommit: string | null
  dirtySource: boolean
  reused: boolean
  createdAt: number
}

export type SelfIterationTargetHealth =
  | 'idle'
  | 'starting'
  | 'healthy'
  | 'stopping'
  | 'exited'
  | 'failed'

export type SelfIterationTargetWatchdogStatus =
  | 'ok'
  | 'warning'
  | 'stale'
  | 'unavailable'

export interface SelfIterationTargetWatchdogReport {
  status: SelfIterationTargetWatchdogStatus
  headline: string
  issues: string[]
  processAgeMs: number | null
  idleMs: number | null
  canRestart: boolean
  generatedAt: number
}

export interface SelfIterationTargetDiagnostic {
  generatedAt: number
  health: SelfIterationTargetHealth
  watchdog: SelfIterationTargetWatchdogReport
  headline: string
  target: SelfIterationTargetProcessState
  risks: string[]
  suggestedNextStep: string
  resumePrompt: string
}

export interface SelfIterationTargetPageSummary {
  id: string
  type: string
  title: string
  url: string
  webSocketDebuggerUrl: string | null
}

export interface SelfIterationTargetDomBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface SelfIterationTargetDomOutlineEntry {
  depth: number
  tag: string
  role: string | null
  label: string | null
  id: string | null
  className: string | null
  clickable: boolean
  visible: boolean
  bounds: SelfIterationTargetDomBounds | null
}

export interface SelfIterationTargetConsoleEntry {
  id: string
  level: 'debug' | 'info' | 'log' | 'warn' | 'error' | 'exception'
  message: string
  timestamp: number
}

export interface SelfIterationTargetRuntimeError {
  message: string
  timestamp: number
}

export interface SelfIterationTargetScreenshot {
  dataUrl: string
  width: number
  height: number
  capturedAt: number
}

export interface SelfIterationTargetRuntimeSnapshot {
  generatedAt: number
  target: SelfIterationTargetProcessState
  debugPort: number | null
  pages: SelfIterationTargetPageSummary[]
  selectedPageId: string | null
  title: string | null
  url: string | null
  readyState: string | null
  viewport: SelfIterationTargetDomBounds | null
  screenshot: SelfIterationTargetScreenshot | null
  domOutline: SelfIterationTargetDomOutlineEntry[]
  consoleEntries: SelfIterationTargetConsoleEntry[]
  runtimeErrors: SelfIterationTargetRuntimeError[]
  error: string | null
}

export interface SelfIterationTargetChatStatus {
  available: boolean
  version: number | null
  sessionId: string | null
  sessionKind: string | null
  runtimeStatus: string
  isStreaming: boolean
  messageCount: number
  lastUserText: string | null
  lastAssistantText: string | null
  lastTraceSummary: string | null
  updatedAt: number
}

export interface SelfIterationTargetChatResult {
  generatedAt: number
  target: SelfIterationTargetProcessState
  debugPort: number | null
  pageId: string | null
  sent: boolean
  status: SelfIterationTargetChatStatus | null
  error: string | null
}

export interface SelfIterationPromotionResult {
  sourceRoot: string
  targetRoot: string
  branchName: string
  sourceBranch: string | null
  commitSha: string | null
  changedFiles: string[]
  mergeOutput: string
  promotedAt: number
}

export interface SelfIterationCreateRunRequest {
  sessionId: string
  workspaceRoot: string
  objective: string
}

export interface SelfIterationSnapshotRequest {
  sessionId: string
  workspaceRoot: string
  runId?: string
  eventLimit?: number
  runLimit?: number
}

export interface SelfIterationAppendEventRequest {
  runId: string
  kind: SelfIterationEventKind
  title: string
  summary?: string | null
  payload?: Record<string, unknown>
}

export interface SelfIterationUpdateRunRequest {
  runId: string
  status?: SelfIterationRunStatus
  phase?: SelfIterationRunPhase
  currentStep?: string
  continuationBrief?: string
}

export interface SelfIterationTargetRequest {
  workspaceRoot: string
  /**
   * 发起请求的 chat session（Dev Console 当前会话）。
   * 用于把分身运行目标进程状态限定在所属会话，避免跨会话误显示或误操作。
   */
  chatSessionId?: string | null
}

export interface SelfIterationTargetInspectRequest extends SelfIterationTargetRequest {
  pageId?: string
  includeScreenshot?: boolean
  includeDom?: boolean
  includeConsole?: boolean
}

export interface SelfIterationTargetChatRequest extends SelfIterationTargetRequest {
  pageId?: string
  message: string
  waitForCompletion?: boolean
  timeoutMs?: number
}

export interface SelfIterationTargetStartRequest extends SelfIterationTargetRequest {
  command?: string
  runId?: string
  objective?: string
  useWorktree?: boolean
}

export interface SelfIterationTargetStopRequest extends SelfIterationTargetRequest {
  force?: boolean
}

export interface SelfIterationPromoteTargetRequest extends SelfIterationTargetRequest {
  runId?: string
  commitMessage?: string
}
