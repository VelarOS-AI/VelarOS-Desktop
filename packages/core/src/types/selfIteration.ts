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
  completedAt: Nullable<number>
}

export interface SelfIterationEventRecord {
  id: string
  runId: string
  kind: SelfIterationEventKind
  title: string
  summary: Nullable<string>
  payload: Record<string, unknown>
  createdAt: number
}

export interface SelfIterationSnapshot {
  activeRun: Nullable<SelfIterationRunRecord>
  recentRuns: SelfIterationRunRecord[]
  events: SelfIterationEventRecord[]
  resumeBrief: Nullable<string>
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
  command: Nullable<string>
  cwd: Nullable<string>
  workspace: Nullable<SelfIterationTargetWorkspace>
  pid: Nullable<number>
  remoteDebuggingPort: Nullable<number>
  startedAt: Nullable<number>
  updatedAt: Nullable<number>
  exitedAt: Nullable<number>
  exitCode: Nullable<number>
  signal: Nullable<string>
  logPath: Nullable<string>
  recentOutput: string
  error: Nullable<string>
}

export type SelfIterationTargetWorkspaceMode = 'source' | 'worktree'

export interface SelfIterationTargetWorkspace {
  mode: SelfIterationTargetWorkspaceMode
  sourceRoot: string
  targetRoot: string
  /** 当前 run 使用的隔离分支名（per-run branch）。 */
  branchName: Nullable<string>
  /**
   * worktree 的 session 主分支名（同一 session 共用）。
   * promote 时 run 分支先合并到此分支，再由此快进到源工作区。
   */
  sessionBranchName: Nullable<string>
  baseBranch: Nullable<string>
  baseCommit: Nullable<string>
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
  processAgeMs: Nullable<number>
  idleMs: Nullable<number>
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
  webSocketDebuggerUrl: Nullable<string>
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
  role: Nullable<string>
  label: Nullable<string>
  id: Nullable<string>
  className: Nullable<string>
  clickable: boolean
  visible: boolean
  bounds: Nullable<SelfIterationTargetDomBounds>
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
  debugPort: Nullable<number>
  pages: SelfIterationTargetPageSummary[]
  selectedPageId: Nullable<string>
  title: Nullable<string>
  url: Nullable<string>
  readyState: Nullable<string>
  viewport: Nullable<SelfIterationTargetDomBounds>
  screenshot: Nullable<SelfIterationTargetScreenshot>
  domOutline: SelfIterationTargetDomOutlineEntry[]
  consoleEntries: SelfIterationTargetConsoleEntry[]
  runtimeErrors: SelfIterationTargetRuntimeError[]
  error: Nullable<string>
}

export interface SelfIterationTargetChatStatus {
  available: boolean
  version: Nullable<number>
  sessionId: Nullable<string>
  sessionKind: Nullable<string>
  runtimeStatus: string
  isStreaming: boolean
  messageCount: number
  lastUserText: Nullable<string>
  lastAssistantText: Nullable<string>
  lastTraceSummary: Nullable<string>
  updatedAt: number
}

export interface SelfIterationTargetChatResult {
  generatedAt: number
  target: SelfIterationTargetProcessState
  debugPort: Nullable<number>
  pageId: Nullable<string>
  sent: boolean
  status: Nullable<SelfIterationTargetChatStatus>
  error: Nullable<string>
}

export interface SelfIterationPromotionResult {
  sourceRoot: string
  targetRoot: string
  branchName: string
  sourceBranch: Nullable<string>
  commitSha: Nullable<string>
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
  summary?: LooseOptional<string>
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
  chatSessionId?: LooseOptional<string>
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
