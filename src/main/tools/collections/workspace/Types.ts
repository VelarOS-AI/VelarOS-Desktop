import type { z } from 'zod'

import type {
  SystemToolInstallSuggestion,
  ToolCapabilitySchema,
  ToolEffectDescriptor,
  ToolExecutionApi,
  ToolExposurePolicy,
  ToolPermission,
  ToolSurfaceProfileId,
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
  workspaceSwitchSuggestion?: unknown
  workspaceAutoApprovalNotice?: unknown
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
  activeVerificationFailure: unknown
}

export interface WorkspaceToolCodingSessionApi {
  getSnapshot: () => CodingSessionSnapshot
  getRecentFileChanges?: () => Array<{
    toolName: string
    path: string
    created: boolean
    added: number
    removed: number
    changeId: string
  }>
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
  }) => Promise<unknown[]>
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

export interface VelaToolSurface<
  TSurfaceInput extends Record<string, unknown> = Record<string, unknown>,
  TBaseInput extends Record<string, unknown> = Record<string, unknown>,
> {
  description: string
  schema: z.ZodType<TSurfaceInput>
  normalize?: (input: TSurfaceInput, ctx: WorkspaceToolContext) => TBaseInput
}

export interface VelaTool<TInput extends Record<string, unknown> = Record<string, unknown>> {
  description: string
  schema: z.ZodType<TInput>
  surfaces?: Partial<Record<ToolSurfaceProfileId, VelaToolSurface<any, TInput>>>
  permissions: ToolPermission[]
  capabilities?: ToolCapabilitySchema
  exposure?: ToolExposurePolicy
  isAvailable?: (ctx: WorkspaceToolContext) => boolean
  isConcurrencySafe?: (input: TInput) => boolean
  resolveToolEffect?: (input: TInput, ctx: WorkspaceToolContext) => ToolEffectDescriptor
  execute: (input: TInput, ctx: WorkspaceToolContext) => Promise<unknown>
}
