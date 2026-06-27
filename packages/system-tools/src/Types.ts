import {
  defineToolRuntimeSpec,
  type DefineToolRuntimeSpecInput,
  type ToolContractRuntimeSpec,
} from '@velaros/core/tool-contract'
import type {
  AgentDeveloperContext,
  SystemActiveProjectInference,
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemCommandResult,
  SystemCommandRunQueryOptions,
  SystemCommandRunRecord,
  SystemDevEnvironmentSummary,
  SystemDevEnvironmentSummaryOptions,
  SystemDevRuntimeDiagnosis,
  SystemDevRuntimeDiagnosisOptions,
  SystemDiscoveredProject,
  SystemEnvironmentInspection,
  SystemGlobalSearchOptions,
  SystemGlobalSearchResult,
  SystemMetricsSnapshot,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathResult,
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemOverview,
  SystemProcessInfo,
  SystemProcessProjectAssociation,
  SystemProcessProjectAssociationOptions,
  SystemProcessQueryOptions,
  SystemProjectContextOptions,
  SystemProjectContextSummary,
  SystemProjectDiscoveryOptions,
  SystemRecentLogEntry,
  SystemRecentLogQueryOptions,
  SystemRecentProjectEntry,
  SystemRevealPathResult,
  SystemRunCommandOptions,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemToolInstallSuggestion,
  SystemToolPromptHint,
  ToolCategoryId,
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
    options?: { action?: 'add' | 'switch'; task?: string; interactive?: boolean }
  ) => Promise<WorkspaceAuthorizationDecision>
}

export type SystemToolWorkspaceSandboxMode = 'primary' | 'shared-child' | 'isolated-child'

export interface SystemToolWorkspaceSandboxApi {
  mode: SystemToolWorkspaceSandboxMode
  current: {
    id: string
    root: string
    sourceRoot: string
    sessionId?: LooseOptional<string>
  }
}

export interface SystemToolCodingSessionApi {
  enableToolCategories?: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
  getEnabledToolCategories?: () => ToolCategoryId[]
}

export interface SystemToolSystemApi {
  getOverview: () => SystemOverview
  inspectEnvironment: (commands?: string[]) => Promise<SystemEnvironmentInspection>
  getSystemMetrics: () => Promise<SystemMetricsSnapshot>
  globalSearch: (
    options: SystemGlobalSearchOptions,
    abortSignal?: AbortSignal
  ) => Promise<SystemGlobalSearchResult>
  discoverProjects: (options?: SystemProjectDiscoveryOptions) => Promise<SystemDiscoveredProject[]>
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
  listProcesses: (options?: SystemProcessQueryOptions) => Promise<SystemProcessInfo[]>
  listOpenPorts: (options?: SystemOpenPortQueryOptions) => Promise<SystemOpenPortInfo[]>
  listCommandRuns: (options?: SystemCommandRunQueryOptions) => SystemCommandRunRecord[]
  listBackgroundTasks: (
    options?: SystemBackgroundTaskQueryOptions
  ) => Promise<SystemBackgroundTaskRecord[]>
  terminateBackgroundTask: (
    request: SystemBackgroundTaskTerminateRequest
  ) => SystemBackgroundTaskTerminateResult
  listWorkspaceRoots: () => WorkspaceRootEntry[]
  addWorkspaceRoot: (path: string) => WorkspaceRootEntry[]
  removeWorkspaceRoot: (path: string) => WorkspaceRootEntry[]
  setActiveWorkspaceRoot: (path: string) => WorkspaceRootEntry[]
  refreshShellEnvironment: () => Promise<SystemShellEnvironmentRefreshResult>
  getSystemToolPromptHints: () => Promise<SystemToolPromptHint[]>
  createSystemToolInstallSuggestion: (input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }) => Nullable<SystemToolInstallSuggestion>
  installSystemTool: (request: SystemToolInstallRequest) => Promise<SystemToolInstallResult>
  openPath: (path: string) => Promise<SystemOpenPathResult>
  revealPath: (path: string) => Promise<SystemRevealPathResult>
  openApplication: (
    application: string,
    options?: SystemOpenApplicationOptions
  ) => Promise<SystemOpenApplicationResult>
  runCommand: (
    command: string,
    options?: SystemRunCommandOptions,
    allowDangerous?: boolean,
    abortSignal?: AbortSignal
  ) => Promise<SystemCommandResult>
  canRefreshShellEnvironment: () => boolean
  canStartBackgroundCommands: () => boolean
}

export interface SystemToolContext {
  abortSignal: AbortSignal
  developerContext?: LooseOptional<AgentDeveloperContext>
  hasWorkspaceRoot?: () => boolean
  codingSession?: SystemToolCodingSessionApi
  workspaceSandboxEnabled?: boolean
  workspaceSandbox?: SystemToolWorkspaceSandboxApi
  workspace: SystemToolWorkspaceApi
  system: SystemToolSystemApi
  execution: Nullable<ToolExecutionApi>
}

export type ToolContext = SystemToolContext

export type VelaTool<TInput extends Record<string, unknown> = Record<string, unknown>> =
  ToolContractRuntimeSpec<TInput, SystemToolContext, unknown, ToolPermission>

type DefineSystemToolInput<TInput extends Record<string, unknown>> = Omit<
  DefineToolRuntimeSpecInput<TInput, SystemToolContext, unknown, ToolPermission>,
  'category'
>

export function defineSystemTool<TInput extends Record<string, unknown>>(
  input: DefineSystemToolInput<TInput>
): VelaTool<TInput> {
  return defineToolRuntimeSpec({ ...input, category: 'system-control' })
}
