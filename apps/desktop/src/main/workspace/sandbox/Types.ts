interface WorkspaceSandboxCreateInput {
  sourceRoot: string
  sessionId: string
  ownerExecutionId: string
  ownerAgentId?: LooseOptional<string>
  ownerTaskId?: LooseOptional<string>
  parentSandboxId?: LooseOptional<string>
}

interface WorkspaceSandboxBaseFingerprint {
  sourceRoot: string
  sourceHead: Nullable<string>
  baseCommit: string
  pathHashes: Record<string, string>
  capturedAt: number
}

interface WorkspaceSandbox {
  id: string
  branchKey: string
  root: string
  sourceRoot: string
  sourceBranch: Nullable<string>
  sessionId: string
  ownerExecutionId: string
  ownerAgentId: Nullable<string>
  ownerTaskId: Nullable<string>
  parentSandboxId: Nullable<string>
  baseCommit: string
  baseFingerprint: WorkspaceSandboxBaseFingerprint
  createdAt: number
}

interface WorkspaceSandboxChanges {
  sandboxId: string
  sandboxRoot: string
  sourceRoot: string
  baseCommit: string
  changedPaths: string[]
  diff: string
  hasChanges: boolean
}

interface WorkspaceWritebackVerificationContext {
  sourceRoot: string
  sandbox: WorkspaceSandbox
  changedPaths: string[]
}

interface WorkspaceWritebackVerificationResult {
  passed: boolean
  summary?: string
  logs?: string[]
}

interface WorkspaceWritebackInput {
  sandbox: WorkspaceSandbox
  verify?: (
    context: WorkspaceWritebackVerificationContext
  ) => Promise<WorkspaceWritebackVerificationResult>
}

interface WorkspaceWritebackConflict {
  path: string
  baseHash: Nullable<string>
  sourceHash: Nullable<string>
  reason: 'source-changed-since-sandbox-base'
}

type WorkspaceWritebackStatus =
  | 'applied'
  | 'noop'
  | 'conflict'
  | 'apply_failed'
  | 'verification_failed'

interface WorkspaceWritebackResult {
  status: WorkspaceWritebackStatus
  changedPaths: string[]
  conflicts: WorkspaceWritebackConflict[]
  verification?: WorkspaceWritebackVerificationResult
  errorMessage?: string
}

export type {
  WorkspaceSandbox,
  WorkspaceSandboxBaseFingerprint,
  WorkspaceSandboxChanges,
  WorkspaceSandboxCreateInput,
  WorkspaceWritebackConflict,
  WorkspaceWritebackInput,
  WorkspaceWritebackResult,
  WorkspaceWritebackStatus,
  WorkspaceWritebackVerificationContext,
  WorkspaceWritebackVerificationResult,
}
