import type { z } from 'zod'

import type {
  AgentDeveloperContext,
  SelfIterationPromoteTargetRequest,
  SelfIterationPromotionResult,
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SystemActiveProjectInference,
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemDevEnvironmentSummary,
  SystemDevEnvironmentSummaryOptions,
  SystemDevRuntimeDiagnosis,
  SystemDevRuntimeDiagnosisOptions,
  SystemDiscoveredProject,
  SystemGlobalSearchOptions,
  SystemGlobalSearchResult,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathResult,
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemOverview,
  SystemProcessProjectAssociation,
  SystemProcessProjectAssociationOptions,
  SystemProjectContextOptions,
  SystemProjectContextSummary,
  SystemProjectDiscoveryOptions,
  SystemProjectRescanResult,
  SystemRecentLogEntry,
  SystemRecentLogQueryOptions,
  SystemRecentProjectEntry,
  SystemRevealPathResult,
  SystemShellEnvironmentRefreshResult,
  ToolCapabilitySchema,
  ToolCategoryId,
  ToolEffectDescriptor,
  ToolExecutionApi,
  ToolPermission,
  WorkspaceRootEntry,
} from '@velaros/core/types'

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
  authorizationScope?: 'operation' | 'workspace'
}

export interface SystemToolWorkspaceApi {
  prepareWorkspaceSwitch: (
    path: string,
    reason: string,
    options?: { action?: 'add' | 'switch' }
  ) => Promise<WorkspaceAuthorizationDecision>
}

export interface SystemToolCodingSessionApi {
  enableToolCategories?: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
  getEnabledToolCategories?: () => ToolCategoryId[]
}

export interface SystemToolSystemApi {
  getOverview: () => SystemOverview
  globalSearch: (options: SystemGlobalSearchOptions) => Promise<SystemGlobalSearchResult>
  discoverProjects: (options?: SystemProjectDiscoveryOptions) => Promise<SystemDiscoveredProject[]>
  rescanProjectDiscovery: () => Promise<SystemProjectRescanResult>
  listRecentProjects: (
    options?: SystemProjectDiscoveryOptions
  ) => Promise<SystemRecentProjectEntry[]>
  inferActiveProject: (
    options?: SystemProjectDiscoveryOptions
  ) => Promise<SystemActiveProjectInference>
  getProjectContext: (
    options?: SystemProjectContextOptions
  ) => Promise<Nullable<SystemProjectContextSummary>>
  readRecentLogs: (options?: SystemRecentLogQueryOptions) => Promise<SystemRecentLogEntry[]>
  associateProcessesWithProjects: (
    options?: SystemProcessProjectAssociationOptions
  ) => Promise<SystemProcessProjectAssociation[]>
  summarizeCurrentDevEnvironment: (
    options?: SystemDevEnvironmentSummaryOptions
  ) => Promise<SystemDevEnvironmentSummary>
  diagnoseDevRuntime: (
    options?: SystemDevRuntimeDiagnosisOptions
  ) => Promise<SystemDevRuntimeDiagnosis>
  listOpenPorts: (options?: SystemOpenPortQueryOptions) => Promise<SystemOpenPortInfo[]>
  listBackgroundTasks: (
    options?: SystemBackgroundTaskQueryOptions
  ) => Promise<SystemBackgroundTaskRecord[]>
  listWorkspaceRoots: () => WorkspaceRootEntry[]
  removeWorkspaceRoot: (path: string) => WorkspaceRootEntry[]
  refreshShellEnvironment: () => Promise<SystemShellEnvironmentRefreshResult>
  openPath: (path: string) => Promise<SystemOpenPathResult>
  revealPath: (path: string) => Promise<SystemRevealPathResult>
  openApplication: (
    application: string,
    options?: SystemOpenApplicationOptions
  ) => Promise<SystemOpenApplicationResult>
  canRefreshShellEnvironment: () => boolean
  canStartBackgroundCommands: () => boolean
}

export interface SystemToolSelfIterationApi {
  getTargetState: () => SelfIterationTargetProcessState
  diagnoseTarget: () => SelfIterationTargetDiagnostic
  startTarget: (
    request?: Omit<SelfIterationTargetStartRequest, 'workspaceRoot'>
  ) => Promise<SelfIterationTargetProcessState>
  stopTarget: (
    request?: Omit<SelfIterationTargetStopRequest, 'workspaceRoot'>
  ) => SelfIterationTargetProcessState
  inspectTarget: (
    request?: Omit<SelfIterationTargetInspectRequest, 'workspaceRoot'>
  ) => Promise<SelfIterationTargetRuntimeSnapshot>
  chatWithTarget: (
    request: Omit<SelfIterationTargetChatRequest, 'workspaceRoot'>
  ) => Promise<SelfIterationTargetChatResult>
  promoteTarget: (
    request?: Omit<SelfIterationPromoteTargetRequest, 'workspaceRoot'>
  ) => Promise<SelfIterationPromotionResult>
}

export interface SystemToolContext {
  abortSignal: AbortSignal
  developerContext?: LooseOptional<AgentDeveloperContext>
  hasWorkspaceRoot?: () => boolean
  codingSession?: SystemToolCodingSessionApi
  workspace: SystemToolWorkspaceApi
  system: SystemToolSystemApi
  selfIteration?: SystemToolSelfIterationApi
  execution: Nullable<ToolExecutionApi>
}

export type ToolContext = SystemToolContext
export type ToolSelfIterationApi = SystemToolSelfIterationApi

export interface VelaTool<TInput extends Record<string, unknown> = Record<string, unknown>> {
  description: string
  schema: z.ZodType<TInput>
  permissions: ToolPermission[]
  capabilities?: ToolCapabilitySchema
  isAvailable?: (ctx: SystemToolContext) => boolean
  isConcurrencySafe?: (input: TInput) => boolean
  resolveToolEffect?: (input: TInput, ctx: SystemToolContext) => ToolEffectDescriptor
  execute: (input: TInput, ctx: SystemToolContext) => Promise<unknown>
}
