export interface WorkbenchDirectoryEntry {
  name: string
  path: string
  type: 'directory' | 'file'
  size: number | null
  modifiedAt: number | null
  hasChildren: boolean
  gitIgnored?: boolean
}

export interface WorkbenchListDirectoryRequest {
  projectRoot: string
  path?: string
  includeHidden?: boolean
  limit?: number
}

export interface WorkbenchListDirectoryResult {
  projectRoot: string
  path: string
  entries: WorkbenchDirectoryEntry[]
  truncated: boolean
}

export interface WorkbenchReadFileRequest {
  projectRoot: string
  path: string
  maxChars?: number
}

export interface WorkbenchReadFileResult {
  projectRoot: string
  path: string
  content: string
  size: number
  modifiedAt: number
  totalLines: number
  truncated: boolean
}

export interface WorkbenchIndexProjectRequest {
  projectRoot: string
  path?: string
  includeHidden?: boolean
  maxDepth?: number
  maxFiles?: number
  maxFileBytes?: number
  maxCharsPerFile?: number
}

export interface WorkbenchIndexedTextFile {
  path: string
  content: string
  size: number
  modifiedAt: number
  totalLines: number
  truncated: boolean
}

export interface WorkbenchIndexProjectResult {
  projectRoot: string
  path: string
  files: WorkbenchIndexedTextFile[]
  scannedFiles: number
  skippedFiles: number
  truncated: boolean
}

export interface WorkbenchSaveFileRequest {
  projectRoot: string
  path: string
  content: string
  expectedModifiedAt?: number
  expectedSize?: number
}

export type WorkbenchSaveFileResult = WorkbenchReadFileResult

export interface WorkbenchCreateEntryRequest {
  projectRoot: string
  parentPath?: string
  name: string
  type: 'directory' | 'file'
}

export interface WorkbenchRenameEntryRequest {
  projectRoot: string
  path: string
  newName: string
}

export interface WorkbenchMoveEntryRequest {
  projectRoot: string
  path: string
  parentPath: string
  name?: string
}

export interface WorkbenchDeleteEntryRequest {
  projectRoot: string
  path: string
}

export interface WorkbenchEntryMutationResult {
  projectRoot: string
  parentPath: string
  entry: WorkbenchDirectoryEntry
}

export interface WorkbenchDeleteEntryResult {
  projectRoot: string
  parentPath: string
  deletedPath: string
}

export interface WorkbenchMoveEntryResult extends WorkbenchEntryMutationResult {
  previousPath: string
  previousParentPath: string
}

export interface WorkbenchSearchEntriesRequest {
  projectRoot: string
  query: string
  path?: string
  includeHidden?: boolean
  limit?: number
  maxDepth?: number
}

export interface WorkbenchSearchEntriesResult {
  projectRoot: string
  query: string
  entries: WorkbenchDirectoryEntry[]
  truncated: boolean
}

export interface WorkbenchRunCommandRequest {
  projectRoot: string
  command: string
  runId?: string
  cwd?: string
  timeoutMs?: number
  maxOutputChars?: number
}

export interface WorkbenchRunCommandResult {
  projectRoot: string
  command: string
  cwd: string
  exitCode: number | null
  signal: string | null
  stdout: string
  stderr: string
  durationMs: number
  timedOut: boolean
  truncated: boolean
  success: boolean
  startedAt: number
  finishedAt: number
}

export interface WorkbenchRunCommandOutputEvent {
  runId: string
  stream: 'stderr' | 'stdout' | 'system'
  chunk: string
  closed?: boolean
  exitCode?: number | null
  signal?: string | null
}

export interface WorkbenchTerminalStartRequest {
  projectRoot: string
  cwd?: string
}

export interface WorkbenchTerminalStartResult {
  sessionId: string
  projectRoot: string
  cwd: string
  shell: string
  startedAt: number
}

export interface WorkbenchTerminalInputRequest {
  sessionId: string
  input: string
}

export interface WorkbenchTerminalStopRequest {
  sessionId: string
}

export interface WorkbenchTerminalOutputEvent {
  sessionId: string
  stream: 'stderr' | 'stdout' | 'system'
  chunk: string
  closed?: boolean
  exitCode?: number | null
  signal?: string | null
}

/** Renderer → main：同步 Workbench 当前焦点文件与选区，供 Agent prompt 轻量提示。 */
export interface WorkbenchReportAgentWorkspaceSignalsRequest {
  projectRoot: string
  /** 当前侧栏选中的 chat session；非 chat（如 dev console）可为 null，避免串会话。 */
  chatSessionId?: string | null
  focusedRelativePath?: string | null
  selection?: {
    startLine: number
    endLine: number
    startColumn?: number
    endColumn?: number
  } | null
}
