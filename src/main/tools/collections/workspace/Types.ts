import type { ToolContractRuntimeSpec, ToolContractSurface } from '@velaros/core/tool-contract'
import type {
  SystemToolInstallSuggestion,
  ToolExecutionApi,
  ToolPermission,
  WorkspaceCommandResult,
  WorkspaceFileEntry,
  WorkspaceFindFilesOptions,
  WorkspaceGitDiffOptions,
  WorkspaceGitDiffResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitStatusResult,
  WorkspaceListOptions,
  WorkspaceProjectInfo,
  WorkspaceRunCommandOptions,
  WorkspaceRunVerificationOptions,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
} from '@velaros/core/types'
import type { WorkspaceKernel } from '@velaros/workspace'

interface WorkspaceMutationAuthorizationInput {
  cwd?: string
  operation: string
  targetPath?: LooseOptional<string>
  activate?: boolean
  /** @deprecated 进入工作区后不再区分单次编辑授权；保留字段仅兼容旧调用方。 */
  allowOperationScope?: boolean
}

type WorkspaceMutationAuthorizationScope = 'operation' | 'workspace'

export interface WorkspaceAuthorizationDecision {
  approved: boolean
  rootPath: string
  switched: boolean
  alreadyAuthorized: boolean
  rejectionMessage: Nullable<string>
  message: string
  deferred?: boolean
  workspaceSwitchSuggestion?: any
  workspaceAutoApprovalNotice?: any
  autoApproved?: boolean
  authorizationScope?: WorkspaceMutationAuthorizationScope
}

export interface CodingSessionSnapshot {
  modifiedPaths: string[]
  hasWorkspaceEdits: boolean
  hasWorkspaceInspection: boolean
  needsChangeInspection: boolean
  needsVerificationCommand: boolean
  reminderIssuedForCurrentEdits: boolean
  verificationReminderIssuedForCurrentEdits?: boolean
  latestVerificationStatus: Nullable<WorkspaceVerificationStatus>
  activeVerificationFailure: any
}

export interface WorkspaceToolCodingSessionApi {
  getSnapshot: () => CodingSessionSnapshot
  getRecentFileChanges: () => Array<{
    toolName: string
    path: string
    created: boolean
    added: number
    removed: number
    changeId: string
  }>
  /** 本轮模型输入侧可用窗口（token）；未知时为 null。供 commit_edit 编辑预算门控读取。 */
  getUsableContextWindowTokens?: () => Nullable<number>
}

export interface WorkspaceToolWorkspaceApi {
  getRootPath: () => string
  runInDirectory: <T>(path: string, action: () => Promise<T>) => Promise<T>
  kernel: () => Promise<WorkspaceKernel>
  prepareMutationWorkspace: (
    input: WorkspaceMutationAuthorizationInput
  ) => Promise<WorkspaceAuthorizationDecision>
  listFiles: (options?: WorkspaceListOptions) => Promise<WorkspaceFileEntry[]>
  findFiles: (options: WorkspaceFindFilesOptions) => Promise<WorkspaceFileEntry[]>
  getProjectInfo: () => Promise<WorkspaceProjectInfo>
  runVerificationPlan: (
    options?: WorkspaceRunVerificationOptions,
    abortSignal?: AbortSignal
  ) => Promise<WorkspaceVerificationRunResult>
  searchInFiles: (options: WorkspaceSearchOptions) => Promise<WorkspaceSearchMatch[]>
  getGitStatus: () => Promise<WorkspaceGitStatusResult>
  listChangedFiles: () => Promise<WorkspaceGitFileStatusEntry[]>
  getGitDiff: (options?: WorkspaceGitDiffOptions) => Promise<WorkspaceGitDiffResult>
  runCommand: (
    command: string,
    options?: WorkspaceRunCommandOptions,
    allowDangerous?: boolean
  ) => Promise<WorkspaceCommandResult>
}

export interface WorkspaceToolSystemApi {
  listWorkspaceRoots: () => Array<{ path?: string; active: boolean; source?: string }>
  discoverProjects?: (options?: {
    rootPaths?: string[]
    maxDepth?: number
    limit?: number
    refresh?: boolean
  }) => Promise<any[]>
  canStartBackgroundCommands: () => boolean
  createSystemToolInstallSuggestion?: (input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }) => Nullable<SystemToolInstallSuggestion>
}

export interface WorkspaceToolContext {
  abortSignal: AbortSignal
  codingSession: WorkspaceToolCodingSessionApi
  workspace: WorkspaceToolWorkspaceApi
  system: WorkspaceToolSystemApi
  execution: Nullable<ToolExecutionApi>
}

export type ToolContext = WorkspaceToolContext

export type VelaToolSurface<
  TSurfaceInput extends Record<string, any> = Record<string, any>,
  TBaseInput extends Record<string, any> = Record<string, any>,
> = ToolContractSurface<TSurfaceInput, TBaseInput, WorkspaceToolContext>

export type VelaTool<TInput extends Record<string, any> = Record<string, any>> =
  ToolContractRuntimeSpec<TInput, WorkspaceToolContext, any, ToolPermission>
