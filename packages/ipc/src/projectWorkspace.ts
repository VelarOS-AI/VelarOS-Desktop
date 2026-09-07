import type {
  SystemCommandOutputCapture,
  SystemProcessConfinementEvidence,
  SystemShellDescriptor,
} from '@velaros-ai/system/contracts'

/**
 * Desktop 聊天页项目侧栏的窄 IPC 契约。
 *
 * 这里只描述文件树、只读预览、搜索、聊天命令台和既有 CodeGraph 同步。
 * IDE 编辑、语言服务、Git 工具窗、终端会话和本地历史不属于 Desktop。
 */
export interface WorkspaceProjectDirectoryEntry {
  name: string
  path: string
  type: 'directory' | 'file'
  size: Nullable<number>
  modifiedAt: Nullable<number>
  hasChildren: boolean
  gitIgnored?: boolean
}

interface WorkspaceProjectRequest {
  sessionId: string
  projectRoot: string
}

export interface WorkspaceProjectListDirectoryRequest extends WorkspaceProjectRequest {
  path?: string
  includeHidden?: boolean
  limit?: number
}

export interface WorkspaceProjectListDirectoryResult {
  projectRoot: string
  path: string
  entries: WorkspaceProjectDirectoryEntry[]
  truncated: boolean
}

export interface WorkspaceProjectReadFileRequest extends WorkspaceProjectRequest {
  path: string
  maxChars?: number
}

export interface WorkspaceProjectReadFileResult {
  projectRoot: string
  path: string
  content: string
  size: number
  modifiedAt: number
  totalLines: number
  truncated: boolean
}

export interface WorkspaceProjectSearchEntriesRequest extends WorkspaceProjectRequest {
  query: string
  path?: string
  includeHidden?: boolean
  limit?: number
  maxDepth?: number
}

export interface WorkspaceProjectSearchEntriesResult {
  projectRoot: string
  query: string
  entries: WorkspaceProjectDirectoryEntry[]
  truncated: boolean
}

export interface WorkspaceProjectContentSearchMatch {
  path: string
  line: number
  column: number
  excerpt: string
}

export interface WorkspaceProjectSearchContentRequest extends WorkspaceProjectRequest {
  query: string
  path?: string
  includeHidden?: boolean
  limit?: number
  maxDepth?: number
  maxResultsPerFile?: number
}

export interface WorkspaceProjectSearchContentResult {
  projectRoot: string
  query: string
  matches: WorkspaceProjectContentSearchMatch[]
  truncated: boolean
}

export interface WorkspaceProjectRunCommandRequest {
  sessionId: string
  /** 缺省时由主进程解析当前会话执行根；renderer 不需要知道隐藏系统工作区路径。 */
  projectRoot?: string
  command: string
  runId?: string
  cwd?: string
  timeoutMs?: number
  maxOutputChars?: number
}

export interface WorkspaceProjectRunCommandResult {
  runId: string
  projectRoot: string
  command: string
  cwd: string
  exitCode: Nullable<number>
  signal: Nullable<string>
  stdout: string
  stderr: string
  durationMs: number
  timedOut: boolean
  aborted: boolean
  truncated: boolean
  success: boolean
  startedAt: number
  finishedAt: number
  logPath?: string
  capture?: SystemCommandOutputCapture
  shell?: SystemShellDescriptor
  confinement?: SystemProcessConfinementEvidence
  cleanupIncomplete?: boolean
  error?: string
}

export interface WorkspaceProjectCommandRunRequest {
  sessionId: string
  runId?: string
  afterSequence?: number
  acknowledgeSequence?: number
}

export interface WorkspaceProjectCancelCommandRequest {
  sessionId: string
  runId: string
}

export interface WorkspaceProjectCommandRunSnapshot {
  sessionId: string
  runId: string
  sequence: number
  command: string
  cwd: string
  startedAt: number
  stdout: string
  stderr: string
  stdoutOmittedChars: number
  stderrOmittedChars: number
  running: boolean
  shell?: SystemShellDescriptor
  result: Nullable<WorkspaceProjectRunCommandResult>
}

export interface WorkspaceProjectCommandOutputEvent {
  runId: string
  stream: 'stderr' | 'stdout' | 'system'
  chunk: string
  closed?: boolean
  exitCode?: LooseOptional<number>
  signal?: LooseOptional<string>
  sessionId?: string
  sequence?: number
  snapshot?: WorkspaceProjectCommandRunSnapshot
}

export interface WorkspaceProjectCodeGraphSyncRequest extends WorkspaceProjectRequest {}

export interface WorkspaceProjectCodeGraphSyncResult {
  projectRoot: string
  scheduled: boolean
}
