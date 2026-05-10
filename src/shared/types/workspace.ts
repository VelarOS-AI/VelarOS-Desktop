import type { SystemToolInstallSuggestion } from './systemTool'

export interface WorkspaceSwitchSuggestion {
  id: string
  path: string
  reason: string
  currentRoot: string | null
  requestedAt: number
}

export interface WorkspaceSwitchSuggestionBlock {
  type: 'workspace-switch-suggestion'
  suggestion: WorkspaceSwitchSuggestion
}

export interface WorkspaceAutoApprovalNotice {
  id: string
  path: string
  reason: string
  action: 'add' | 'switch' | 'mutation'
  message: string
  approvedAt: number
}

export interface WorkspaceAutoApprovalNoticeBlock {
  type: 'workspace-auto-approval'
  notice: WorkspaceAutoApprovalNotice
}

export interface WorkspaceFileEntry {
  path: string
  type: 'file' | 'directory'
}

export interface WorkspaceListOptions {
  path?: string
  recursive?: boolean
  maxDepth?: number
  limit?: number
}

export interface WorkspaceFindFilesOptions {
  query?: string
  path?: string
  glob?: string
  limit?: number
  maxDepth?: number
  entryTypes?: WorkspaceFileEntry['type'][]
  pathMatchMode?: WorkspacePathMatchMode
  extensions?: string[]
}

export type WorkspacePathMatchMode = 'contains' | 'exact' | 'fuzzy'

export interface WorkspaceReadFileResult {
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
  nextStartLine?: number | null
}

export interface WorkspaceSearchMatch {
  path: string
  line: number
  column: number
  excerpt: string
}

export interface WorkspaceSearchOptions {
  query: string
  path?: string
  limit?: number
  caseSensitive?: boolean
  regex?: boolean
  glob?: string
  contextLines?: number
  extensions?: string[]
  maxResultsPerFile?: number
}

export type WorkspaceCodeSymbolKind =
  | 'class'
  | 'enum'
  | 'export'
  | 'function'
  | 'interface'
  | 'type'
  | 'variable'

export interface WorkspaceCodeSymbol {
  path: string
  name: string
  kind: WorkspaceCodeSymbolKind
  line: number
  column: number
  exported: boolean
}

export interface WorkspaceFindSymbolsOptions {
  query?: string
  path?: string
  limit?: number
  exportedOnly?: boolean
  kinds?: WorkspaceCodeSymbolKind[]
  extensions?: string[]
}

export interface WorkspaceFindReferencesOptions {
  symbol: string
  path?: string
  limit?: number
  exactWord?: boolean
  extensions?: string[]
}

export type WorkspaceImportKind = 'dynamic-import' | 'export-from' | 'import' | 'require'

export interface WorkspaceImportRecord {
  path: string
  line: number
  column: number
  kind: WorkspaceImportKind
  specifier: string
  isRelative: boolean
}

export interface WorkspaceFindImportsOptions {
  path: string
  includeExternal?: boolean
}

export interface WorkspaceFindImportersOptions {
  targetPath: string
  path?: string
  limit?: number
  extensions?: string[]
}

export interface WorkspaceWriteFileResult {
  path: string
  bytes: number
  created: boolean
  changed: boolean
  message?: string
  change?: WorkspaceFileChangeDescriptor | null
  coordination?: WorkspaceMutationCoordinationInfo
}

export interface WorkspaceWriteFileOptions {
  overwrite?: boolean
}

export interface WorkspaceMutationCoordinationInfo {
  queued: boolean
  waitedMs: number
  paths: string[]
  sessionId: string
  waitedForSessions: string[]
  message?: string
}

export interface WorkspaceFileChangeDescriptor {
  changeId: string
  path: string
  created: boolean
  /** 本次变更新增的行数（仅对文本文件有效，二进制文件为 0）*/
  added: number
  /** 本次变更删除的行数（仅对文本文件有效，二进制文件为 0）*/
  removed: number
}

export interface WorkspaceDeleteFileResult {
  path: string
  deleted: true
  coordination?: WorkspaceMutationCoordinationInfo
}

export interface WorkspaceMoveFileResult {
  fromPath: string
  toPath: string
  overwritten: boolean
  coordination?: WorkspaceMutationCoordinationInfo
}

export interface WorkspaceApplyPatchOptions {
  dryRun?: boolean
}

export type WorkspaceApplyPatchFileAction = 'added' | 'deleted' | 'moved' | 'updated'

export interface WorkspaceApplyPatchFileResult {
  path: string
  action: WorkspaceApplyPatchFileAction
  operations: number
  replacements: number
  toPath?: string
  bytes: number
  changed: boolean
  change?: WorkspaceFileChangeDescriptor | null
}

export interface WorkspaceApplyPatchResult extends WorkspaceWriteFileResult {
  operations: number
  replacements: number
  dryRun: boolean
  changed: boolean
  files?: WorkspaceApplyPatchFileResult[]
}

export interface WorkspaceReplaceTextOptions {
  path: string
  search: string
  replace: string
  replaceAll?: boolean
  dryRun?: boolean
}

export interface WorkspaceReplaceTextResult extends WorkspaceWriteFileResult {
  replacements: number
  dryRun: boolean
  changed: boolean
}

export interface WorkspaceReplaceLinesOptions {
  path: string
  startLine: number
  endLine: number
  content: string
  dryRun?: boolean
}

export interface WorkspaceReplaceLinesResult extends WorkspaceWriteFileResult {
  startLine: number
  endLine: number
  dryRun: boolean
  changed: boolean
}

export interface WorkspaceBatchReplaceTextEdit {
  kind: 'replace_text'
  path: string
  search: string
  replace: string
  replaceAll?: boolean
}

export interface WorkspaceBatchReplaceLinesEdit {
  kind: 'replace_lines'
  path: string
  startLine: number
  endLine: number
  content: string
}

export interface WorkspaceBatchExactTextEdit {
  kind: 'exact_text'
  path: string
  oldText: string
  newText: string
}

export type WorkspaceBatchEdit =
  | WorkspaceBatchReplaceTextEdit
  | WorkspaceBatchReplaceLinesEdit
  | WorkspaceBatchExactTextEdit

export interface WorkspaceApplyEditsOptions {
  edits: WorkspaceBatchEdit[]
  dryRun?: boolean
}

export interface WorkspaceApplyEditsFileResult {
  path: string
  edits: number
  replacements: number
  bytes: number
  changed: boolean
  change?: WorkspaceFileChangeDescriptor | null
}

export interface WorkspaceApplyEditsResult {
  dryRun: boolean
  editCount: number
  changedFiles: number
  files: WorkspaceApplyEditsFileResult[]
  coordination?: WorkspaceMutationCoordinationInfo
}

export interface WorkspaceRunCommandOptions {
  cwd?: string
  timeoutMs?: number
  background?: boolean
  maxOutputChars?: number
}

export interface WorkspaceBackgroundProcessInfo {
  pid: number | null
  logPath: string | null
  ports: number[]
  reason: string | null
  terminateCommand: string | null
  forceTerminateCommand: string | null
  fallbackTerminateCommand: string | null
  requested: boolean
  autoStarted: boolean
}

export interface WorkspaceCommandResult {
  command: string
  cwd: string
  exitCode: number | null
  signal: string | null
  stdout: string
  stderr: string
  logPath?: string | null
  durationMs: number
  timedOut: boolean
  truncated: boolean
  success: boolean
  backgroundProcess?: WorkspaceBackgroundProcessInfo | null
  verification: WorkspaceVerificationSummary
  systemToolSuggestion?: SystemToolInstallSuggestion | null
}

export type WorkspaceVerificationKind = 'build' | 'lint' | 'test' | 'typecheck' | 'unknown'

export type WorkspaceVerificationStatus = 'failed' | 'passed' | 'timed-out' | 'unknown'

export interface WorkspaceVerificationSummary {
  kind: WorkspaceVerificationKind
  status: WorkspaceVerificationStatus
  issues: string[]
}

export type WorkspacePackageManager = 'bun' | 'npm' | 'pnpm' | 'unknown' | 'yarn'

export interface WorkspaceProjectScript {
  name: string
  command: string
}

export type WorkspaceProjectKind =
  | 'cpp'
  | 'go'
  | 'java'
  | 'javascript'
  | 'make'
  | 'php'
  | 'python'
  | 'ruby'
  | 'rust'
  | 'unknown'

export interface WorkspaceProjectMarker {
  path: string
  kind: WorkspaceProjectKind | 'container' | 'task-runner'
  label: string
}

export interface WorkspaceProjectInfo {
  rootPath: string
  projectKinds: WorkspaceProjectKind[]
  markers: WorkspaceProjectMarker[]
  packageManager: WorkspacePackageManager
  packageName?: string
  scripts: WorkspaceProjectScript[]
}

export type WorkspaceVerificationGoal = 'quick' | 'standard' | 'thorough'

export interface WorkspaceVerificationSuggestion {
  command: string
  scriptName?: string
  kind: WorkspaceVerificationKind
  priority: number
  reason: string
}

export interface WorkspaceSuggestVerificationOptions {
  changedPaths?: string[]
  goal?: WorkspaceVerificationGoal
}

export interface WorkspaceVerificationPlan {
  changedPaths: string[]
  goal: WorkspaceVerificationGoal
  notes: string[]
  project: WorkspaceProjectInfo
  suggestions: WorkspaceVerificationSuggestion[]
}

export interface WorkspaceImpactImporter {
  targetPath: string
  importerPath: string
  depth: number
}

export interface WorkspaceAnalyzeImpactOptions {
  changedPaths?: string[]
  maxDepth?: number
}

export interface WorkspaceImpactAnalysis {
  changedPaths: string[]
  affectedPaths: string[]
  importers: WorkspaceImpactImporter[]
  relatedTestPaths: string[]
  maxDepth: number
}

export interface WorkspaceRunVerificationOptions {
  changedPaths?: string[]
  goal?: WorkspaceVerificationGoal
  maxCommands?: number
  stopOnFailure?: boolean
}

export interface WorkspaceVerificationRunStep {
  suggestion: WorkspaceVerificationSuggestion
  result: WorkspaceCommandResult
}

export interface WorkspaceVerificationRunResult {
  plan: WorkspaceVerificationPlan
  steps: WorkspaceVerificationRunStep[]
  overallStatus: WorkspaceVerificationStatus
  stoppedEarly: boolean
}

export interface WorkspaceGitFileStatusEntry {
  path: string
  indexStatus: string
  workTreeStatus: string
}

export interface WorkspaceGitStatusResult {
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  isClean: boolean
  changedFiles: number
  stagedFiles: number
  unstagedFiles: number
  untrackedFiles: number
  entries: WorkspaceGitFileStatusEntry[]
}

export interface WorkspaceGitBranch {
  name: string
  current: boolean
  upstream: string | null
}

export interface WorkspaceGitLogEntry {
  sha: string
  shortSha: string
  subject: string
  authorName: string
  authorEmail: string | null
  authoredAt: number
  refs: string[]
}

export interface WorkspaceGitLogOptions {
  branch?: string
  limit?: number
}

export interface WorkspaceGitLineStats {
  additions: number
  deletions: number
  changedFiles: number
  binaryFiles: number
}

export interface WorkspaceGitCommitResult {
  commitSha: string
  message: string
  changedFiles: number
  lineStats: WorkspaceGitLineStats
}

export type WorkspaceGitRemoteAction = 'update' | 'upload'

export type WorkspaceGitFileAction = 'discard' | 'stage' | 'unstage'

export interface WorkspaceGitRemoteActionResult {
  action: WorkspaceGitRemoteAction
  branch: string
  upstream: string | null
  output: string
}

export interface WorkspaceGitFileActionResult {
  action: WorkspaceGitFileAction
  path: string
  status: WorkspaceGitStatusResult
}

export interface WorkspaceGitRestoreResult {
  commitSha: string
  changedFiles: number
}

export interface WorkspaceGitDiffOptions {
  commitSha?: string
  staged?: boolean
  path?: string
  maxChars?: number
}

export interface WorkspaceGitDiffResult {
  scope: 'commit' | 'working' | 'staged'
  path?: string
  diff: string
  truncated: boolean
}
