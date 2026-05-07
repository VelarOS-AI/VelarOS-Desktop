import type { z } from 'zod'
import type { Logger } from '@shared/logger'
import type { ExecutionEventBus } from '../events/ExecutionEventBus'
import type {
  AgentConfig,
  AgentEvent,
  AgentDelegationContract,
  AgentRoleId,
  ChatPromptFeatureId,
  ChatProviderId,
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeSearchOptions,
  KnowledgeSearchResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolPermission,
  SystemActiveProjectInference,
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemCommandResult,
  SystemCommandRunQueryOptions,
  SystemCommandRunRecord,
  SystemDiscoveredProject,
  SystemDevEnvironmentSummary,
  SystemDevEnvironmentSummaryOptions,
  SystemDevRuntimeDiagnosis,
  SystemDevRuntimeDiagnosisOptions,
  SystemMetricsSnapshot,
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathResult,
  SystemProjectDiscoveryOptions,
  SystemProjectContextOptions,
  SystemProjectContextSummary,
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
  SystemOverview,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemToolInstallSuggestion,
  SystemToolPromptHint,
  SystemEnvironmentInspection,
  SystemGlobalSearchOptions,
  SystemGlobalSearchResult,
  WorkspaceApplyEditsOptions,
  WorkspaceApplyEditsResult,
  WorkspaceApplyPatchOptions,
  WorkspaceApplyPatchResult,
  MemoryListOptions,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
  WorkspaceAnalyzeImpactOptions,
  WorkspaceCodeSymbol,
  WorkspaceDeleteFileResult,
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
  WorkspaceMoveFileResult,
  WorkspaceFindFilesOptions,
  WorkspaceFileEntry,
  WorkspaceListOptions,
  WorkspaceCommandResult,
  WorkspaceProjectInfo,
  WorkspaceReadFileResult,
  WorkspaceReplaceLinesOptions,
  WorkspaceReplaceLinesResult,
  WorkspaceReplaceTextOptions,
  WorkspaceReplaceTextResult,
  WorkspaceRunCommandOptions,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
  WorkspaceSuggestVerificationOptions,
  WorkspaceRunVerificationOptions,
  WorkspaceVerificationPlan,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
  WorkspaceRootEntry,
  AppLocale,
  ToolExecutionApi,
  BrowserSiteContext,
  BrowserCaptureScreenshotOptions,
  BrowserClickCoordinatesOptions,
  BrowserClickCoordinatesResult,
  BrowserElementQueryOptions,
  BrowserElementQueryResult,
  BrowserEvaluateScriptOptions,
  BrowserEvaluateScriptResult,
  BrowserInspectPageOptions,
  BrowserPageDiagnostics,
  BrowserPageDiagnosticsOptions,
  BrowserPageInspection,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPageScrollOptions,
  BrowserPageScrollResult,
  BrowserPageStorageOptions,
  BrowserPageStorageResult,
  BrowserPressKeyOptions,
  BrowserPressKeyResult,
  BrowserMoveMouseOptions,
  BrowserMoveMouseResult,
  BrowserTypeTextOptions,
  BrowserTypeTextResult,
  BrowserViewportOptions,
  BrowserViewportResult,
  BrowserWaitForSelectorOptions,
  BrowserWaitForSelectorResult,
  BrowserPageWindowState,
  BrowserScreenshotArtifact,
  ModelRequestOptions,
  BrowserTargetActionOptions,
  BrowserTargetActionResult,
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
} from '@shared/types'

export type {
  AgentConfig,
  AgentEvent,
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolPermission,
  ToolExecutionApi,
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

export interface ToolBrowserApi {
  isActive: () => boolean
  getContext: () => BrowserSiteContext | null
  enterSite: (url: string) => Promise<BrowserSiteContext>
  leaveSite: () => Promise<void>
  showPage: () => Promise<BrowserPageWindowState>
  hidePage: () => Promise<BrowserPageWindowState>
  inspectPage: (options?: BrowserInspectPageOptions) => Promise<BrowserPageInspection>
  captureScreenshot: (
    options?: BrowserCaptureScreenshotOptions
  ) => Promise<BrowserScreenshotArtifact>
  performTargetAction: (options: BrowserTargetActionOptions) => Promise<BrowserTargetActionResult>
  navigatePage: (options: BrowserPageNavigationOptions) => Promise<BrowserPageNavigationResult>
  scrollPage: (options?: BrowserPageScrollOptions) => Promise<BrowserPageScrollResult>
  queryElements: (options: BrowserElementQueryOptions) => Promise<BrowserElementQueryResult>
  getPageDiagnostics: (options?: BrowserPageDiagnosticsOptions) => Promise<BrowserPageDiagnostics>
  typeText: (options: BrowserTypeTextOptions) => Promise<BrowserTypeTextResult>
  pressKey: (options: BrowserPressKeyOptions) => Promise<BrowserPressKeyResult>
  moveMouse: (options: BrowserMoveMouseOptions) => Promise<BrowserMoveMouseResult>
  clickCoordinates: (
    options: BrowserClickCoordinatesOptions
  ) => Promise<BrowserClickCoordinatesResult>
  waitForSelector: (options: BrowserWaitForSelectorOptions) => Promise<BrowserWaitForSelectorResult>
  setViewport: (options: BrowserViewportOptions) => Promise<BrowserViewportResult>
  readPageStorage: (options?: BrowserPageStorageOptions) => Promise<BrowserPageStorageResult>
  evaluateScript: (options: BrowserEvaluateScriptOptions) => Promise<BrowserEvaluateScriptResult>
  /** B1: 轻量页面状态查询 */
  getPageState: () => Promise<{
    url: string
    title: string
    loadState: 'loaded' | 'error' | 'unknown'
    lastNavigationError: {
      url: string
      errorCode: number
      errorDescription: string
      failedAt: number
    } | null
  }>
  listFiles: (options?: WorkspaceListOptions) => Promise<WorkspaceFileEntry[]>
  readFile: (
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<WorkspaceReadFileResult>
  writeFile: (
    path: string,
    content: string,
    options?: WorkspaceWriteFileOptions
  ) => Promise<WorkspaceWriteFileResult>
}

export interface ToolBrowserRuntimeApi {
  openPage: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<void>
  showPage: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageWindowState>
  hideSession: (sessionId: string) => Promise<BrowserPageWindowState>
  closeSession: (sessionId: string) => Promise<void>
  inspectPage: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserInspectPageOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageInspection>
  captureScreenshot: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserCaptureScreenshotOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserScreenshotArtifact>
  performTargetAction: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTargetActionOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserTargetActionResult>
  navigatePage: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageNavigationOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageNavigationResult>
  scrollPage: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserPageScrollOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageScrollResult>
  queryElements: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserElementQueryOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserElementQueryResult>
  getPageDiagnostics: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserPageDiagnosticsOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageDiagnostics>
  typeText: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTypeTextOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserTypeTextResult>
  pressKey: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPressKeyOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPressKeyResult>
  moveMouse: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserMoveMouseOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserMoveMouseResult>
  clickCoordinates: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserClickCoordinatesOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserClickCoordinatesResult>
  waitForSelector: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserWaitForSelectorOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserWaitForSelectorResult>
  setViewport: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserViewportOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserViewportResult>
  readPageStorage: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserPageStorageOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageStorageResult>
  evaluateScript: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserEvaluateScriptOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserEvaluateScriptResult>
  /** B1: 轻量页面状态查询 */
  getPageState: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<{
    url: string
    title: string
    loadState: 'loaded' | 'error' | 'unknown'
    lastNavigationError: {
      url: string
      errorCode: number
      errorDescription: string
      failedAt: number
    } | null
  }>
  dispose: () => void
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

// ─── 工具执行上下文 ───────────────────────────────────────────────────────────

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

// ─── 工具定义 ─────────────────────────────────────────────────────────────────

export interface VelaTool<TInput extends Record<string, unknown> = Record<string, unknown>> {
  description: string
  schema: z.ZodType<TInput>
  permissions: ToolPermission[]
  /**
   * 运行时可见性声明 — 用于按当前上下文动态隐藏工具。
   * 返回 false 时，工具不会出现在模型可用工具列表中。
   */
  isAvailable?: (ctx: ToolContext) => boolean
  /**
   * 并发安全声明 — 决定工具是否可以与其他工具并行执行
   * 纯读取/无副作用的工具应返回 true（list_tools、open_url 等）
   * 有副作用的工具返回 false（写文件、执行命令、控制输入等）
   */
  isConcurrencySafe?: (input: TInput) => boolean
  execute: (input: TInput, ctx: ToolContext) => Promise<unknown>
}

// ─── Loop 内部 Turn 状态（对应 Claude Code query.ts State） ───────────────────

export interface TurnState {
  /** 当前是第几轮（从 1 开始） */
  turn: number
  /** 本轮是否产生了 tool call（决定是否继续循环） */
  hasToolUse: boolean
  /** 累积的 text delta */
  accumulatedText: string
  /** 本轮是否已经向上游暴露过可见输出，避免重试导致重复内容或副作用 */
  hasVisibleOutput: boolean
}
