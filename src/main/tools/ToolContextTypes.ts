import type { Logger } from '@shared/logger'
import type {
  AgentConfig,
  AgentDelegationContract,
  AgentEvent,
  AgentRoleId,
  AppLocale,
  ChatPromptFeatureId,
  ChatProviderId,
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeSearchOptions,
  KnowledgeSearchResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
  MemoryListOptions,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
  ModelRequestOptions,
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
  SystemProjectContextOptions,
  SystemProjectContextSummary,
  SystemProjectDiscoveryOptions,
  SystemProjectRescanResult,
  SystemProcessInfo,
  SystemProcessProjectAssociation,
  SystemProcessProjectAssociationOptions,
  SystemProcessQueryOptions,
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
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolExecutionApi,
  ToolPermission,
  WorkspaceAnalyzeImpactOptions,
  WorkspaceApplyEditsOptions,
  WorkspaceApplyEditsResult,
  WorkspaceApplyPatchOptions,
  WorkspaceApplyPatchResult,
  WorkspaceCodeSymbol,
  WorkspaceCommandResult,
  WorkspaceDeleteFileResult,
  WorkspaceFileEntry,
  WorkspaceFindFilesOptions,
  WorkspaceFindImportersOptions,
  WorkspaceFindImportsOptions,
  WorkspaceFindReferencesOptions,
  WorkspaceFindSymbolsOptions,
  WorkspaceGitDiffOptions,
  WorkspaceGitDiffResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitStatusResult,
  WorkspaceImpactAnalysis,
  WorkspaceImportRecord,
  WorkspaceListOptions,
  WorkspaceMoveFileResult,
  WorkspaceProjectInfo,
  WorkspaceReadFileResult,
  WorkspaceReplaceLinesOptions,
  WorkspaceReplaceLinesResult,
  WorkspaceReplaceTextOptions,
  WorkspaceReplaceTextResult,
  WorkspaceRootEntry,
  WorkspaceRunCommandOptions,
  WorkspaceRunVerificationOptions,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
  WorkspaceSuggestVerificationOptions,
  WorkspaceVerificationPlan,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@shared/types'
import type { ExecutionEventBus } from '../events/ExecutionEventBus'
import type { ToolBrowserApi } from './ToolBrowserTypes'

export type { BrowserPageState, ToolBrowserApi, ToolBrowserRuntimeApi } from './ToolBrowserTypes'

export type {
  AgentConfig,
  AgentEvent,
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolExecutionApi,
  ToolPermission,
} from '@shared/types'

export interface ToolMemoryApi {
  upsertMemory: (input: MemoryUpsertInput) => Promise<MemoryRecord>
  getMemory: (id: string) => Promise<MemoryRecord>
  listMemories: (options?: MemoryListOptions) => Promise<MemoryRecord[]>
  searchMemories: (query: string, options?: MemorySearchOptions) => Promise<MemorySearchResult[]>
}

export interface ToolKnowledgeApi {
  getDiagnostics: () => Promise<KnowledgeDiagnostics>
  reindexKnowledge: (options?: KnowledgeReindexOptions) => Promise<KnowledgeReindexResult>
  ensureWorkspaceSynced: (
    workspaceRoot: string,
    options?: KnowledgeWorkspaceSyncOptions
  ) => Promise<KnowledgeWorkspaceSyncResult>
  searchKnowledge: (
    query: string,
    options: KnowledgeSearchOptions
  ) => Promise<KnowledgeSearchResult[]>
}

export interface CodingVerificationFailure {
  command: string
  status: Extract<WorkspaceVerificationStatus, 'failed' | 'timed-out'>
  issues: string[]
}

export interface CodingSessionSnapshot {
  modifiedPaths: string[]
  hasWorkspaceEdits: boolean
  hasWorkspaceInspection: boolean
  needsChangeInspection: boolean
  needsVerificationCommand: boolean
  reminderIssuedForCurrentEdits: boolean
  verificationReminderIssuedForCurrentEdits?: boolean
  latestVerificationStatus: WorkspaceVerificationStatus | null
  activeVerificationFailure: CodingVerificationFailure | null
}

export interface ToolCodingSessionApi {
  recordToolResult: (toolName: string, result: unknown) => void
  recordToolCallResult?: (toolName: string, args: Record<string, unknown>, result: unknown) => void
  getRedundantToolCallMessage?: (toolName: string, args: Record<string, unknown>) => string | null
  consumePostEditReminderMessage: () => string | null
  consumeFailedVerificationReminderMessage: () => string | null
  recordVerificationReminderIssued?: () => void
  recordVerificationPlanResult: (result: WorkspaceVerificationRunResult) => void
  recordVerificationFailure: (
    command: string,
    status: Extract<WorkspaceVerificationStatus, 'failed' | 'timed-out'>,
    issues: string[]
  ) => void
  getSnapshot: () => CodingSessionSnapshot
  enableToolCategories: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
  hasToolCategoryAccess: (category: ToolCategoryId) => boolean
  getEnabledToolCategories: () => ToolCategoryId[]
  grantSessionToolCategoryApproval?: (category: ToolCategoryId, reason?: string) => ToolCategoryId[]
  hasSessionToolCategoryApproval?: (category: ToolCategoryId) => boolean
  getSessionApprovedToolCategories?: () => ToolCategoryId[]
  enablePromptFeatures?: (features: ChatPromptFeatureId[], reason?: string) => ChatPromptFeatureId[]
  hasPromptFeatureAccess?: (feature: ChatPromptFeatureId) => boolean
  getEnabledPromptFeatures?: () => ChatPromptFeatureId[]
}

export interface ToolWorkspaceApi {
  getRootPath: () => string
  runInDirectory: <T>(path: string, action: () => Promise<T>) => Promise<T>
  prepareWorkspaceSwitch: (path: string, reason: string) => Promise<WorkspaceAuthorizationDecision>
  prepareMutationWorkspace: (
    input: WorkspaceMutationAuthorizationInput
  ) => Promise<WorkspaceAuthorizationDecision>
  listFiles: (options?: WorkspaceListOptions) => Promise<WorkspaceFileEntry[]>
  findFiles: (options: WorkspaceFindFilesOptions) => Promise<WorkspaceFileEntry[]>
  findSymbols: (options?: WorkspaceFindSymbolsOptions) => Promise<WorkspaceCodeSymbol[]>
  listExports: (
    options?: Omit<WorkspaceFindSymbolsOptions, 'exportedOnly'>
  ) => Promise<WorkspaceCodeSymbol[]>
  findReferences: (options: WorkspaceFindReferencesOptions) => Promise<WorkspaceSearchMatch[]>
  findImports: (options: WorkspaceFindImportsOptions) => Promise<WorkspaceImportRecord[]>
  findImporters: (options: WorkspaceFindImportersOptions) => Promise<WorkspaceImportRecord[]>
  analyzeImpact: (options?: WorkspaceAnalyzeImpactOptions) => Promise<WorkspaceImpactAnalysis>
  getProjectInfo: () => Promise<WorkspaceProjectInfo>
  suggestVerification: (
    options?: WorkspaceSuggestVerificationOptions
  ) => Promise<WorkspaceVerificationPlan>
  runVerificationPlan: (
    options?: WorkspaceRunVerificationOptions
  ) => Promise<WorkspaceVerificationRunResult>
  readFile: (
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<WorkspaceReadFileResult>
  readFiles: (
    paths: string[],
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<WorkspaceReadFileResult[]>
  searchInFiles: (options: WorkspaceSearchOptions) => Promise<WorkspaceSearchMatch[]>
  getGitStatus: () => Promise<WorkspaceGitStatusResult>
  listChangedFiles: () => Promise<WorkspaceGitFileStatusEntry[]>
  getGitDiff: (options?: WorkspaceGitDiffOptions) => Promise<WorkspaceGitDiffResult>
  writeFile: (
    path: string,
    content: string,
    options?: WorkspaceWriteFileOptions
  ) => Promise<WorkspaceWriteFileResult>
  deleteFile: (path: string) => Promise<WorkspaceDeleteFileResult>
  moveFile: (
    fromPath: string,
    toPath: string,
    overwrite?: boolean
  ) => Promise<WorkspaceMoveFileResult>
  applyPatch: (
    patch: string,
    options?: WorkspaceApplyPatchOptions
  ) => Promise<WorkspaceApplyPatchResult>
  replaceText: (options: WorkspaceReplaceTextOptions) => Promise<WorkspaceReplaceTextResult>
  replaceLines: (options: WorkspaceReplaceLinesOptions) => Promise<WorkspaceReplaceLinesResult>
  applyEdits: (options: WorkspaceApplyEditsOptions) => Promise<WorkspaceApplyEditsResult>
  runCommand: (
    command: string,
    options?: WorkspaceRunCommandOptions,
    allowDangerous?: boolean
  ) => Promise<WorkspaceCommandResult>
}

export interface WorkspaceMutationAuthorizationInput {
  cwd?: string
  operation: string
  targetPath?: string | null
  activate?: boolean
}

export interface WorkspaceAuthorizationDecision {
  approved: boolean
  rootPath: string
  switched: boolean
  alreadyAuthorized: boolean
  rejectionMessage: string | null
  message: string
}

export interface ToolRoleApi {
  readonly id: AgentRoleId
  readonly label: string
  readonly description: string
  readonly nextAllowedRoles: AgentRoleId[]
}

export interface ToolSystemApi {
  getOverview: () => SystemOverview
  inspectEnvironment: (commands?: string[]) => Promise<SystemEnvironmentInspection>
  globalSearch: (options: SystemGlobalSearchOptions) => Promise<SystemGlobalSearchResult>
  getSystemMetrics: () => Promise<SystemMetricsSnapshot>
  discoverProjects: (options?: SystemProjectDiscoveryOptions) => Promise<SystemDiscoveredProject[]>
  listRecentProjects: (
    options?: SystemProjectDiscoveryOptions
  ) => Promise<SystemRecentProjectEntry[]>
  inferActiveProject: (
    options?: SystemProjectDiscoveryOptions
  ) => Promise<SystemActiveProjectInference>
  getProjectContext: (
    options?: SystemProjectContextOptions
  ) => Promise<SystemProjectContextSummary | null>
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
  rescanProjectDiscovery: () => Promise<SystemProjectRescanResult>
  listProcesses: (options?: SystemProcessQueryOptions) => Promise<SystemProcessInfo[]>
  listOpenPorts: (options?: SystemOpenPortQueryOptions) => Promise<SystemOpenPortInfo[]>
  listCommandRuns: (options?: SystemCommandRunQueryOptions) => SystemCommandRunRecord[]
  listBackgroundTasks: (
    options?: SystemBackgroundTaskQueryOptions
  ) => Promise<SystemBackgroundTaskRecord[]>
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
  }) => SystemToolInstallSuggestion | null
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
    allowDangerous?: boolean
  ) => Promise<SystemCommandResult>
  canRefreshShellEnvironment: () => boolean
  canStartBackgroundCommands: () => boolean
}

export interface ToolSelfIterationApi {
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

export interface DelegationInspectionInput {
  currentRoleId: AgentRoleId
  targetRoleId: AgentRoleId
  allowedNextRoles: AgentRoleId[]
  title?: string
  task: string
  context?: string
  identity?: string
  requestedToolCategories: ToolCategoryId[]
  hasWorkspaceRoot: boolean
}

export interface DelegationInspectionResult {
  allowed: boolean
  reason: string
  confidence: number
  suggestedRoleId: AgentRoleId | null
  suggestedToolCategories: ToolCategoryId[]
  guidance: string | null
}

export interface ToolGovernanceApi {
  inspectDelegation: (input: DelegationInspectionInput) => Promise<DelegationInspectionResult>
}

export interface ToolContext {
  abortSignal: AbortSignal
  log: Logger
  windowId: number
  sessionId: string
  locale: AppLocale
  selectedSkillIds: string[]
  grantedPermissions: ReadonlySet<ToolPermission>
  hasWorkspaceRoot: () => boolean
  isBrowserModeActive: () => boolean
  isToolSystemEnabled: (toolName: string) => boolean
  codingSession: ToolCodingSessionApi
  memory: ToolMemoryApi
  knowledge: ToolKnowledgeApi
  workspace: ToolWorkspaceApi
  browser: ToolBrowserApi
  system: ToolSystemApi
  selfIteration?: ToolSelfIterationApi
  governance: ToolGovernanceApi
  role: ToolRoleApi
  execution: ToolExecutionApi | null
  listTools: (scope?: ToolAvailabilityScope) => ToolDescriptor[]
  listToolCategories: (scope?: ToolAvailabilityScope) => ToolCategoryOverview[]
  getEnabledToolCategories: () => ToolCategoryId[]
  query: (task: string, opts?: SubAgentOptions) => Promise<string>
}

export interface SubAgentOptions {
  toolCategories?: ToolCategoryId[]
  identity?: string
  context?: string
  maxSteps?: number
  roleId?: AgentRoleId
  delegation?: AgentDelegationContract
  runtimeOverride?: SubAgentRuntimeOverride
  events?: ExecutionEventBus
}

export interface SubAgentRuntimeOverride {
  provider: ChatProviderId
  model: string
  modelRequestOptions?: ModelRequestOptions
  apiKey: string
  baseURL: string
}
