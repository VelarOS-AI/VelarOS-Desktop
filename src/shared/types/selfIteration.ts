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

export type SelfIterationTargetHealth =
  | 'idle'
  | 'starting'
  | 'healthy'
  | 'stopping'
  | 'exited'
  | 'failed'

export interface SelfIterationTargetDiagnostic {
  generatedAt: number
  health: SelfIterationTargetHealth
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
}

export interface SelfIterationTargetInspectRequest extends SelfIterationTargetRequest {
  pageId?: string
  includeScreenshot?: boolean
  includeDom?: boolean
  includeConsole?: boolean
}

export interface SelfIterationTargetStartRequest extends SelfIterationTargetRequest {
  command?: string
}

export interface SelfIterationTargetStopRequest extends SelfIterationTargetRequest {
  force?: boolean
}
