type CollaborationActorKind =
  | 'main-agent'
  | 'sub-agent'
  | 'workbench'
  | 'workspace-command'
  | 'system-command'
  | 'git-ui'
  | 'file-change-transaction'
  | 'external'

type CollaborationActorStatus =
  'active' | 'planning' | 'reading' | 'mutating' | 'verifying' | 'waiting' | 'completed' | 'stale'

type CollaborationLeaseMode = 'shared-read' | 'intent' | 'exclusive'

type CollaborationResourceKind =
  | 'path-write'
  | 'project-mutate'
  | 'git-index'
  | 'git-head'
  | 'git-history'
  | 'worktree'
  | 'external-path'

type CollaborationConflictPolicy = 'fail-fast' | 'wait'

interface CollaborationActorInput {
  actorId?: string
  kind: CollaborationActorKind
  rootPath?: LooseOptional<string>
  /**
   * Platform 执行域登记主 Agent 时用执行资源 id 表达它在哪个根上干活（`ExecutionCollaborationActorInput`），
   * 没有 `rootPath` 时按它认根。
   */
  resourceId?: LooseOptional<string>
  sessionId?: LooseOptional<string>
  executionId?: LooseOptional<string>
  threadId?: LooseOptional<string>
  model?: LooseOptional<string>
  role?: LooseOptional<string>
  summary?: LooseOptional<string>
  status?: CollaborationActorStatus
}

interface CollaborationActorSnapshot extends Required<
  Pick<CollaborationActorInput, 'actorId' | 'kind'>
> {
  rootPath: Nullable<string>
  sessionId: Nullable<string>
  executionId: Nullable<string>
  threadId: Nullable<string>
  model: Nullable<string>
  role: Nullable<string>
  summary: Nullable<string>
  status: CollaborationActorStatus
  startedAt: number
  updatedAt: number
}

interface CollaborationActorHandle {
  actorId: string
  update: (input: Partial<Omit<CollaborationActorInput, 'actorId'>>) => void
  complete: () => void
}

interface CollaborationLeaseRequest {
  actorId: string
  rootPath: string
  resourceKind: CollaborationResourceKind
  operation: string
  mode?: CollaborationLeaseMode
  paths?: readonly string[]
  conflictPolicy?: CollaborationConflictPolicy
  metadata?: Record<string, unknown>
}

interface CollaborationLeaseSnapshot {
  leaseId: string
  actorId: string
  rootPath: string
  resourceKind: CollaborationResourceKind
  operation: string
  mode: CollaborationLeaseMode
  paths: readonly string[]
  acquiredAt: number
  metadata: Record<string, unknown>
}

interface CollaborationLeaseHandle {
  leaseId: string
  release: () => void
  snapshot: () => CollaborationLeaseSnapshot
}

interface CollaborationAcquireOk {
  ok: true
  lease: CollaborationLeaseHandle
}

interface CollaborationLeaseBatchHandle {
  leases: CollaborationLeaseHandle[]
  release: () => void
  snapshots: () => CollaborationLeaseSnapshot[]
}

interface CollaborationAcquireBatchOk extends CollaborationLeaseBatchHandle {
  ok: true
}

interface CollaborationAcquireBlocked {
  ok: false
  code: 'COLLABORATION_CONFLICT'
  reason: string
  blockingLeases: CollaborationLeaseSnapshot[]
}

type CollaborationAcquireResult = CollaborationAcquireOk | CollaborationAcquireBlocked
type CollaborationAcquireBatchResult = CollaborationAcquireBatchOk | CollaborationAcquireBlocked

interface CollaborationSnapshot {
  rootPath: Nullable<string>
  actors: CollaborationActorSnapshot[]
  leases: CollaborationLeaseSnapshot[]
}

interface CollaborationPromptHintRequest {
  rootPath: string
  requesterActorId?: LooseOptional<string>
}

interface CollaborationActiveActorRequest {
  rootPath: string
  operation: string
  requesterActorId?: LooseOptional<string>
  sessionId?: LooseOptional<string>
  kinds?: readonly CollaborationActorKind[]
}

type CollaborationOperationInput = Omit<CollaborationLeaseRequest, 'actorId'>

interface ShellCollaborationClassificationInput {
  command: string
  cwd: string
  rootPath: string
}

export type {
  CollaborationAcquireBatchOk,
  CollaborationAcquireBatchResult,
  CollaborationAcquireBlocked,
  CollaborationAcquireOk,
  CollaborationAcquireResult,
  CollaborationActiveActorRequest,
  CollaborationActorHandle,
  CollaborationActorInput,
  CollaborationActorKind,
  CollaborationActorSnapshot,
  CollaborationActorStatus,
  CollaborationConflictPolicy,
  CollaborationLeaseBatchHandle,
  CollaborationLeaseHandle,
  CollaborationLeaseMode,
  CollaborationLeaseRequest,
  CollaborationLeaseSnapshot,
  CollaborationOperationInput,
  CollaborationPromptHintRequest,
  CollaborationResourceKind,
  CollaborationSnapshot,
  ShellCollaborationClassificationInput,
}
