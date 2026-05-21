import type { AppConfigMap, ConfigKeyValue } from '@velaros/core/constants/config'
import type { Result } from '@velaros/core/result'
import type {
  ActiveContextArtifact,
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceReport,
  AiManagerActionHistory,
  AiManagerDirectiveHistory,
  AiManagerHistoryChangedEvent,
  AiManagerHistoryRequest,
  AppLocale,
  AppOpenWorkbenchWindowRequest,
  BrowserCaptureScreenshotOptions,
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactsOverview,
  BackendLogNotificationEvent,
  ChatApplyActiveContextGovernanceRequest,
  ChatArchiveActiveContextRequest,
  ChatAssessActiveContextGovernanceRequest,
  ChatCompactContextRequest,
  ChatCompactContextResponse,
  ChatConfig,
  ChatContextRetrievalIndexDiagnostics,
  ChatDevSessionUpsertEvent,
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatPersistSessionWorkspacePayloadsRequest,
  ChatSaveSessionStateRequest,
  ChatSendRequest,
  ChatSessionStateDiskEntry,
  ChatSessionWorkspacePayloadSnapshot,
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotRequest,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
  MemoryBackgroundJobFinishedEvent,
  MemoryCreateFromChatQaBackgroundResult,
  MemoryCreateFromChatQaInput,
  MemoryCreateFromChatQaResult,
  MemoryDeleteAfterCheckpointInput,
  MemoryDeleteAfterCheckpointResult,
  MemoryDiagnostics,
  MemoryListOptions,
  MemoryOptimizeResult,
  MemoryRecord,
  MemoryReindexOptions,
  MemoryReindexResult,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
  ProviderModelCatalog,
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationLedgerChangedEvent,
  SelfIterationPromoteTargetRequest,
  SelfIterationPromotionResult,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationSupervisorEventStream,
  SelfIterationSupervisorEventStreamRequest,
  SelfIterationTargetChangedEvent,
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRequest,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskRequest,
  SelfIterationTaskRunPreparation,
  SelfIterationTaskRunPreparationRequest,
  SelfIterationUpdateRunRequest,
  SystemBrowserSiteChangedEvent,
  SystemConfig,
  SystemDefaultEditorOption,
  SystemFileChangePreviewResult,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemOpenPathResult,
  SystemOverview,
  SystemProjectRescanResult,
  SystemRelaunchAppRequest,
  SystemRestoreFileChangeResult,
  SystemRevealPathResult,
  SystemRollbackFileChangeResult,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemWindowScreenshotResult,
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitActionResult,
  SystemWorkspaceGitCommitMessageResult,
  SystemWorkspaceGitCommitResult,
  SystemWorkspaceGitCreateBranchResult,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitDiffResult,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitFileActionResult,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummariesResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSwitchBranchResult,
  ToolOverview,
  WorkbenchCreateEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchDeleteEntryResult,
  WorkbenchEntryMutationResult,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchLanguageServiceCompletionResult,
  WorkbenchLanguageServiceDefinitionResult,
  WorkbenchLanguageServiceDiagnosticsResult,
  WorkbenchLanguageServicePositionRequest,
  WorkbenchLanguageServiceRenameRequest,
  WorkbenchLanguageServiceRenameResult,
  WorkbenchLanguageServiceRequest,
  WorkbenchLanguageServiceResolveResult,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchMoveEntryRequest,
  WorkbenchMoveEntryResult,
  WorkbenchProjectAiIndexStatus,
  WorkbenchProjectAiIndexStatusRequest,
  WorkbenchProjectAiRulesRequest,
  WorkbenchProjectAiRulesResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchRenameEntryRequest,
  WorkbenchReportAgentWorkspaceSignalsRequest,
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
  WorkbenchSaveFileRequest,
  WorkbenchSaveFileResult,
  WorkbenchSearchEntriesRequest,
  WorkbenchSearchEntriesResult,
  WorkbenchStartProjectAiIndexRequest,
  WorkbenchStartProjectAiIndexResult,
  WorkbenchTerminalInputRequest,
  WorkbenchTerminalOutputEvent,
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
} from '@velaros/core/types'

export interface RendererIpcMethodTable {
  getVersion: () => Promise<string>
  openChatWindow: () => Promise<void>
  openWorkbenchWindow: (request?: AppOpenWorkbenchWindowRequest) => Promise<void>
  getLightOpenFiles: () => Promise<string[]>
  onLightOpenFile: (listener: (path: string) => void) => () => void
  onBackendLogNotification: (listener: (event: BackendLogNotificationEvent) => void) => () => void

  // Chat
  sendChat: (request: ChatSendRequest) => Promise<void>
  abortChat: (sessionId: string) => Promise<void>
  compactChatContext: (
    request: ChatCompactContextRequest
  ) => Promise<Result<ChatCompactContextResponse>>
  saveSessionState: (request: ChatSaveSessionStateRequest) => Promise<Result<void>>
  saveSessionStateSync: (request: ChatSaveSessionStateRequest) => void
  loadAllSessionStates: () => Promise<Result<ChatSessionStateDiskEntry[]>>
  loadOlderMessages: (
    request: ChatLoadOlderMessagesRequest
  ) => Promise<Result<ChatLoadOlderMessagesResponse>>
  persistChatSessionWorkspacePayloads: (
    request: ChatPersistSessionWorkspacePayloadsRequest
  ) => Promise<Result<void>>
  persistChatSessionWorkspacePayloadsSync: (
    request: ChatPersistSessionWorkspacePayloadsRequest
  ) => void
  loadChatSessionWorkspacePayloads: (
    sessionId: string
  ) => Promise<Result<ChatSessionWorkspacePayloadSnapshot>>
  getChatContextRetrievalIndexDiagnostics: (
    sessionId: string
  ) => Promise<Result<Nullable<ChatContextRetrievalIndexDiagnostics>>>
  listActiveContext: (sessionId: string) => Promise<Result<ActiveContextArtifact[]>>
  assessActiveContextGovernance: (
    request: ChatAssessActiveContextGovernanceRequest
  ) => Promise<Result<ActiveContextGovernanceReport>>
  applyActiveContextGovernance: (
    request: ChatApplyActiveContextGovernanceRequest
  ) => Promise<Result<ActiveContextGovernanceApplyResult>>
  archiveActiveContext: (
    request: ChatArchiveActiveContextRequest
  ) => Promise<Result<ActiveContextArtifact[]>>
  provideExecutionInput: (request: ExecutionProvideInputRequest) => Promise<void>
  resolveExecutionConfirmation: (request: ExecutionResolveConfirmationRequest) => Promise<void>
  listWorkbenchDirectory: (
    request: WorkbenchListDirectoryRequest
  ) => Promise<Result<WorkbenchListDirectoryResult>>
  readWorkbenchFile: (request: WorkbenchReadFileRequest) => Promise<Result<WorkbenchReadFileResult>>
  indexWorkbenchProject: (
    request: WorkbenchIndexProjectRequest
  ) => Promise<Result<WorkbenchIndexProjectResult>>
  startWorkbenchProjectAiIndex: (
    request: WorkbenchStartProjectAiIndexRequest
  ) => Promise<Result<WorkbenchStartProjectAiIndexResult>>
  getWorkbenchProjectAiIndexStatus: (
    request: WorkbenchProjectAiIndexStatusRequest
  ) => Promise<Result<WorkbenchProjectAiIndexStatus>>
  getWorkbenchProjectAiRules: (
    request: WorkbenchProjectAiRulesRequest
  ) => Promise<Result<WorkbenchProjectAiRulesResult>>
  saveWorkbenchFile: (request: WorkbenchSaveFileRequest) => Promise<Result<WorkbenchSaveFileResult>>
  saveWorkbenchFileSync: (request: WorkbenchSaveFileRequest) => Result<WorkbenchSaveFileResult>
  createWorkbenchEntry: (
    request: WorkbenchCreateEntryRequest
  ) => Promise<Result<WorkbenchEntryMutationResult>>
  renameWorkbenchEntry: (
    request: WorkbenchRenameEntryRequest
  ) => Promise<Result<WorkbenchEntryMutationResult>>
  moveWorkbenchEntry: (
    request: WorkbenchMoveEntryRequest
  ) => Promise<Result<WorkbenchMoveEntryResult>>
  deleteWorkbenchEntry: (
    request: WorkbenchDeleteEntryRequest
  ) => Promise<Result<WorkbenchDeleteEntryResult>>
  searchWorkbenchEntries: (
    request: WorkbenchSearchEntriesRequest
  ) => Promise<Result<WorkbenchSearchEntriesResult>>
  resolveWorkbenchLanguageService: (
    request: WorkbenchLanguageServiceRequest
  ) => Promise<Result<WorkbenchLanguageServiceResolveResult>>
  getWorkbenchLanguageServiceDefinition: (
    request: WorkbenchLanguageServicePositionRequest
  ) => Promise<Result<WorkbenchLanguageServiceDefinitionResult>>
  getWorkbenchLanguageServiceCompletions: (
    request: WorkbenchLanguageServicePositionRequest
  ) => Promise<Result<WorkbenchLanguageServiceCompletionResult>>
  getWorkbenchLanguageServiceDiagnostics: (
    request: WorkbenchLanguageServiceRequest
  ) => Promise<Result<WorkbenchLanguageServiceDiagnosticsResult>>
  getWorkbenchLanguageServiceRename: (
    request: WorkbenchLanguageServiceRenameRequest
  ) => Promise<Result<WorkbenchLanguageServiceRenameResult>>
  runWorkbenchCommand: (
    request: WorkbenchRunCommandRequest
  ) => Promise<Result<WorkbenchRunCommandResult>>
  onWorkbenchRunCommandOutput: (cb: (event: WorkbenchRunCommandOutputEvent) => void) => () => void
  startWorkbenchTerminalSession: (
    request: WorkbenchTerminalStartRequest
  ) => Promise<Result<WorkbenchTerminalStartResult>>
  writeWorkbenchTerminalInput: (request: WorkbenchTerminalInputRequest) => Promise<Result<void>>
  stopWorkbenchTerminalSession: (request: WorkbenchTerminalStopRequest) => Promise<Result<void>>
  reportWorkbenchAgentWorkspaceSignals: (
    request: WorkbenchReportAgentWorkspaceSignalsRequest
  ) => Promise<Result<void>>
  onWorkbenchTerminalOutput: (cb: (event: WorkbenchTerminalOutputEvent) => void) => () => void
  createSelfIterationRun: (
    request: SelfIterationCreateRunRequest
  ) => Promise<Result<SelfIterationRunRecord>>
  buildSelfIterationTaskGatewayPlan: (
    request: SelfIterationTaskRequest
  ) => Promise<Result<SelfIterationTaskGatewayPlan>>
  prepareSelfIterationTaskRun: (
    request: SelfIterationTaskRunPreparationRequest
  ) => Promise<Result<SelfIterationTaskRunPreparation>>
  executeSelfIterationTaskRun: (
    request: SelfIterationTaskExecutionRequest
  ) => Promise<Result<SelfIterationTaskExecutionResult>>
  getAiManagerDirectiveHistory: (
    request: AiManagerHistoryRequest
  ) => Promise<Result<AiManagerDirectiveHistory>>
  getAiManagerActionHistory: (
    request: AiManagerHistoryRequest
  ) => Promise<Result<AiManagerActionHistory>>
  onAiManagerHistoryChanged: (cb: (event: AiManagerHistoryChangedEvent) => void) => () => void
  onSelfIterationLedgerChanged: (cb: (event: SelfIterationLedgerChangedEvent) => void) => () => void
  onSelfIterationTargetChanged: (cb: (event: SelfIterationTargetChangedEvent) => void) => () => void
  getSelfIterationSnapshot: (
    request: SelfIterationSnapshotRequest
  ) => Promise<Result<SelfIterationSnapshot>>
  getSelfIterationRunEventTail: (
    request: SelfIterationRunEventTailRequest
  ) => Promise<Result<SelfIterationRunEventTail>>
  getSelfIterationSupervisorEventStream: (
    request: SelfIterationSupervisorEventStreamRequest
  ) => Promise<Result<SelfIterationSupervisorEventStream>>
  abortSelfIterationRun: (
    request: SelfIterationAbortRunRequest
  ) => Promise<Result<SelfIterationAbortRunResult>>
  appendSelfIterationEvent: (
    request: SelfIterationAppendEventRequest
  ) => Promise<Result<SelfIterationEventRecord>>
  updateSelfIterationRun: (
    request: SelfIterationUpdateRunRequest
  ) => Promise<Result<SelfIterationRunRecord>>
  startSelfIterationTarget: (
    request: SelfIterationTargetStartRequest
  ) => Promise<Result<SelfIterationTargetProcessState>>
  stopSelfIterationTarget: (
    request: SelfIterationTargetStopRequest
  ) => Promise<Result<SelfIterationTargetProcessState>>
  getSelfIterationTargetState: (
    request: SelfIterationTargetRequest
  ) => Promise<Result<SelfIterationTargetProcessState>>
  diagnoseSelfIterationTarget: (
    request: SelfIterationTargetRequest
  ) => Promise<Result<SelfIterationTargetDiagnostic>>
  inspectSelfIterationTarget: (
    request: SelfIterationTargetInspectRequest
  ) => Promise<Result<SelfIterationTargetRuntimeSnapshot>>
  chatWithSelfIterationTarget: (
    request: SelfIterationTargetChatRequest
  ) => Promise<Result<SelfIterationTargetChatResult>>
  promoteSelfIterationTarget: (
    request: SelfIterationPromoteTargetRequest
  ) => Promise<Result<SelfIterationPromotionResult>>
  getSelfIterationTargetWorktreeHasPendingChanges: (
    request: SelfIterationTargetRequest
  ) => Promise<Result<boolean>>
  initSessionBranch: (request: {
    workspaceRoot: string
    sessionId: string
  }) => Promise<Result<void>>
  getWorktreeStatus: (request: {
    workspaceRoot: string
    sessionId: string
  }) => Promise<Result<{ exists: boolean; merged: boolean }>>
  deleteWorktree: (request: {
    workspaceRoot: string
    sessionId: string
    force: boolean
  }) => Promise<Result<void>>
  isSelfIterationTarget: boolean
  onStreamDelta: (cb: (envelope: ChatStreamDeltaEnvelope) => void) => () => void
  onStreamEvent: (cb: (envelope: ChatStreamEventEnvelope) => void) => () => void
  onDevSessionUpsert: (cb: (event: ChatDevSessionUpsertEvent) => void) => () => void
  getChatStreamSnapshots: (request?: ChatStreamSnapshotRequest) => Promise<ChatStreamSnapshot[]>
  onBrowserSiteChanged: (cb: (event: SystemBrowserSiteChangedEvent) => void) => () => void

  // Config
  getConfig: <K extends ConfigKeyValue>(key: K) => Promise<Result<AppConfigMap[K]>>
  setConfig: <K extends ConfigKeyValue>(key: K, value: AppConfigMap[K]) => Promise<Result<void>>
  getChatConfig: () => Promise<Result<ChatConfig>>
  setChatConfig: (config: ChatConfig) => Promise<Result<void>>
  getSystemConfig: () => Promise<Result<SystemConfig>>
  setSystemConfig: (config: SystemConfig) => Promise<Result<void>>

  // Memory
  upsertMemory: (input: MemoryUpsertInput) => Promise<Result<MemoryRecord>>
  approveMemoryCandidate: (id: string) => Promise<Result<MemoryRecord>>
  createMemoryFromChatQa: (
    input: MemoryCreateFromChatQaInput
  ) => Promise<Result<MemoryCreateFromChatQaResult>>
  createMemoryFromChatQaBackground: (
    input: MemoryCreateFromChatQaInput
  ) => Promise<Result<MemoryCreateFromChatQaBackgroundResult>>
  onMemoryBackgroundJobFinished: (
    cb: (event: MemoryBackgroundJobFinishedEvent) => void
  ) => () => void
  deleteMemoriesAfterCheckpoint: (
    input: MemoryDeleteAfterCheckpointInput
  ) => Promise<Result<MemoryDeleteAfterCheckpointResult>>
  getMemory: (id: string) => Promise<Result<MemoryRecord>>
  listMemories: (options?: MemoryListOptions) => Promise<Result<MemoryRecord[]>>
  searchMemories: (
    query: string,
    options?: MemorySearchOptions
  ) => Promise<Result<MemorySearchResult[]>>
  setMemoryArchived: (id: string, archived: boolean) => Promise<Result<MemoryRecord>>
  deleteMemory: (id: string) => Promise<Result<void>>
  getMemoryDiagnostics: () => Promise<Result<MemoryDiagnostics>>
  reindexMemories: (options?: MemoryReindexOptions) => Promise<Result<MemoryReindexResult>>
  optimizeMemoryStore: () => Promise<Result<MemoryOptimizeResult>>

  // Knowledge
  getKnowledgeDiagnostics: () => Promise<Result<KnowledgeDiagnostics>>
  reindexKnowledge: (options?: KnowledgeReindexOptions) => Promise<Result<KnowledgeReindexResult>>
  syncKnowledgeWorkspace: (
    workspaceRoot: string,
    options?: KnowledgeWorkspaceSyncOptions
  ) => Promise<Result<KnowledgeWorkspaceSyncResult>>

  // Tools
  getToolOverview: () => Promise<Result<ToolOverview>>

  // Models
  listProviderModels: (provider: ChatConfig['provider']) => Promise<Result<ProviderModelCatalog>>
  validateProviderRuntime: (request: {
    provider: ChatConfig['provider']
    apiKey: string
    baseURL: string
    defaultModel?: string
  }) => Promise<Result<{ ok: boolean; message: Nullable<string> }>>

  // System
  getSystemOverview: (sessionId: string) => Promise<Result<SystemOverview>>
  listDefaultEditors: () => Promise<Result<SystemDefaultEditorOption[]>>
  getBrowserWorkspaceArtifacts: (
    sessionId: string,
    options?: { kind?: BrowserWorkspaceArtifactKind; limit?: number }
  ) => Promise<Result<BrowserWorkspaceArtifactsOverview>>
  getBrowserRecipeSkeletonPreview: (
    sessionId: string,
    path: string
  ) => Promise<Result<BrowserRecipeSkeletonPreview>>
  attachBrowserPage: (
    sessionId: string,
    webContentsId: number,
    navigationHistory?: BrowserNavigationHistoryRestore
  ) => Promise<Result<BrowserPageWindowState>>
  detachBrowserPage: (sessionId: string) => Promise<Result<BrowserPageWindowState>>
  navigateBrowserPage: (
    sessionId: string,
    options: BrowserPageNavigationOptions
  ) => Promise<Result<BrowserPageNavigationResult>>
  enterBrowserSite: (sessionId: string, url: string) => Promise<Result<SystemOverview>>
  captureBrowserPageScreenshot: (
    sessionId: string,
    options?: BrowserCaptureScreenshotOptions
  ) => Promise<Result<BrowserScreenshotArtifact>>
  leaveBrowserSite: (sessionId: string) => Promise<Result<SystemOverview>>
  getDevelopmentWorkspaceRoot: () => Promise<Result<Nullable<string>>>
  captureWindow: () => Promise<Result<SystemWindowScreenshotResult>>
  relaunchApp: (request?: SystemRelaunchAppRequest) => Promise<Result<void>>
  openMicrophoneSettings: () => Promise<Result<void>>
  readLocalAttachmentFile: (
    request: SystemLocalAttachmentFileRequest
  ) => Promise<Result<SystemLocalAttachmentFileResult>>
  deleteSession: (sessionId: string) => Promise<Result<void>>
  openPath: (sessionId: string, path: string) => Promise<Result<SystemOpenPathResult>>
  revealPath: (sessionId: string, path: string) => Promise<Result<SystemRevealPathResult>>
  getFileChangePreview: (
    sessionId: string,
    changeId: string
  ) => Promise<Result<SystemFileChangePreviewResult>>
  rollbackFileChange: (
    sessionId: string,
    changeId: string
  ) => Promise<Result<SystemRollbackFileChangeResult>>
  restoreFileChange: (
    sessionId: string,
    changeId: string
  ) => Promise<Result<SystemRestoreFileChangeResult>>
  refreshShellEnvironment: () => Promise<Result<SystemShellEnvironmentRefreshResult>>
  installSystemTool: (request: SystemToolInstallRequest) => Promise<Result<SystemToolInstallResult>>
  pickDirectory: () => Promise<Result<Nullable<string>>>
  rescanProjectDiscovery: (sessionId?: string) => Promise<Result<SystemProjectRescanResult>>
  addWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
  removeWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
  setActiveWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
  getWorkspaceGitSummary: (sessionId: string) => Promise<Result<SystemWorkspaceGitSummary>>
  getWorkspaceGitSummaryAtPath: (
    sessionId: string,
    rootPath: string
  ) => Promise<Result<SystemWorkspaceGitSummary>>
  getWorkspaceGitSummaries: (
    sessionId: string
  ) => Promise<Result<SystemWorkspaceGitSummariesResult>>
  getWorkspaceGitDiff: (
    sessionId: string,
    options?: Omit<SystemWorkspaceGitDiffRequest, 'sessionId'>
  ) => Promise<Result<SystemWorkspaceGitDiffResult>>
  getWorkspaceGitLog: (
    sessionId: string,
    options?: Omit<SystemWorkspaceGitLogRequest, 'sessionId'>
  ) => Promise<Result<SystemWorkspaceGitLogResult>>
  generateWorkspaceGitCommitMessage: (
    sessionId: string,
    locale?: AppLocale,
    paths?: string[]
  ) => Promise<Result<SystemWorkspaceGitCommitMessageResult>>
  commitWorkspaceGitChanges: (
    sessionId: string,
    locale?: AppLocale,
    message?: string,
    paths?: string[]
  ) => Promise<Result<SystemWorkspaceGitCommitResult>>
  performWorkspaceGitFileAction: (
    sessionId: string,
    path: string,
    action: SystemWorkspaceGitFileActionRequest['action']
  ) => Promise<Result<SystemWorkspaceGitFileActionResult>>
  switchWorkspaceGitBranch: (
    sessionId: string,
    branch: string,
    locale?: AppLocale,
    options?: { create?: boolean }
  ) => Promise<Result<SystemWorkspaceGitSwitchBranchResult>>
  createWorkspaceGitBranch: (
    sessionId: string,
    branch: string
  ) => Promise<Result<SystemWorkspaceGitCreateBranchResult>>
  performWorkspaceGitAction: (
    sessionId: string,
    action: SystemWorkspaceGitActionRequest['action']
  ) => Promise<Result<SystemWorkspaceGitActionResult>>
}

type RendererIpcMethodPick<K extends keyof RendererIpcMethodTable> = Pick<RendererIpcMethodTable, K>

export interface RendererIpcApi {
  app: RendererIpcMethodPick<
    | 'getVersion'
    | 'openChatWindow'
    | 'openWorkbenchWindow'
    | 'getLightOpenFiles'
    | 'onLightOpenFile'
    | 'onBackendLogNotification'
  >
  chat: RendererIpcMethodPick<
    | 'sendChat'
    | 'abortChat'
    | 'compactChatContext'
    | 'saveSessionState'
    | 'saveSessionStateSync'
    | 'loadAllSessionStates'
    | 'loadOlderMessages'
    | 'persistChatSessionWorkspacePayloads'
    | 'persistChatSessionWorkspacePayloadsSync'
    | 'loadChatSessionWorkspacePayloads'
    | 'getChatContextRetrievalIndexDiagnostics'
    | 'listActiveContext'
    | 'assessActiveContextGovernance'
    | 'applyActiveContextGovernance'
    | 'archiveActiveContext'
    | 'provideExecutionInput'
    | 'resolveExecutionConfirmation'
    | 'onStreamDelta'
    | 'onStreamEvent'
    | 'onDevSessionUpsert'
    | 'getChatStreamSnapshots'
    | 'onMemoryBackgroundJobFinished'
    | 'createMemoryFromChatQa'
    | 'createMemoryFromChatQaBackground'
    | 'deleteMemoriesAfterCheckpoint'
    | 'readLocalAttachmentFile'
    | 'deleteSession'
  >
  workbench: RendererIpcMethodPick<
    | 'listWorkbenchDirectory'
    | 'readWorkbenchFile'
    | 'saveWorkbenchFile'
    | 'saveWorkbenchFileSync'
    | 'createWorkbenchEntry'
    | 'renameWorkbenchEntry'
    | 'moveWorkbenchEntry'
    | 'deleteWorkbenchEntry'
    | 'searchWorkbenchEntries'
    | 'resolveWorkbenchLanguageService'
    | 'getWorkbenchLanguageServiceDefinition'
    | 'getWorkbenchLanguageServiceCompletions'
    | 'getWorkbenchLanguageServiceDiagnostics'
    | 'getWorkbenchLanguageServiceRename'
    | 'runWorkbenchCommand'
    | 'startWorkbenchTerminalSession'
    | 'stopWorkbenchTerminalSession'
    | 'writeWorkbenchTerminalInput'
    | 'onWorkbenchRunCommandOutput'
    | 'onWorkbenchTerminalOutput'
    | 'indexWorkbenchProject'
    | 'startWorkbenchProjectAiIndex'
    | 'getWorkbenchProjectAiIndexStatus'
    | 'getWorkbenchProjectAiRules'
    | 'reportWorkbenchAgentWorkspaceSignals'
  >
  workspace: RendererIpcMethodPick<
    | 'getSystemOverview'
    | 'pickDirectory'
    | 'addWorkspaceRoot'
    | 'removeWorkspaceRoot'
    | 'setActiveWorkspaceRoot'
    | 'enterBrowserSite'
    | 'leaveBrowserSite'
    | 'onBrowserSiteChanged'
    | 'rescanProjectDiscovery'
    | 'openPath'
    | 'revealPath'
    | 'getFileChangePreview'
    | 'restoreFileChange'
    | 'rollbackFileChange'
    | 'getWorkspaceGitSummary'
    | 'getWorkspaceGitSummaries'
    | 'getWorkspaceGitSummaryAtPath'
    | 'getWorkspaceGitDiff'
    | 'getWorkspaceGitLog'
    | 'commitWorkspaceGitChanges'
    | 'createWorkspaceGitBranch'
    | 'performWorkspaceGitAction'
    | 'performWorkspaceGitFileAction'
    | 'switchWorkspaceGitBranch'
    | 'generateWorkspaceGitCommitMessage'
    | 'openWorkbenchWindow'
  >
  browser: RendererIpcMethodPick<
    | 'attachBrowserPage'
    | 'detachBrowserPage'
    | 'navigateBrowserPage'
    | 'captureBrowserPageScreenshot'
    | 'getBrowserWorkspaceArtifacts'
    | 'getBrowserRecipeSkeletonPreview'
  >
  settings: RendererIpcMethodPick<
    | 'getSystemConfig'
    | 'setSystemConfig'
    | 'getChatConfig'
    | 'setChatConfig'
    | 'getToolOverview'
    | 'listMemories'
    | 'searchMemories'
    | 'getMemory'
    | 'upsertMemory'
    | 'deleteMemory'
    | 'setMemoryArchived'
    | 'approveMemoryCandidate'
    | 'reindexMemories'
    | 'optimizeMemoryStore'
    | 'reindexKnowledge'
    | 'syncKnowledgeWorkspace'
    | 'getMemoryDiagnostics'
    | 'getKnowledgeDiagnostics'
    | 'listProviderModels'
    | 'validateProviderRuntime'
    | 'listDefaultEditors'
    | 'refreshShellEnvironment'
    | 'installSystemTool'
    | 'openMicrophoneSettings'
  >
  selfIteration: RendererIpcMethodPick<
    | 'isSelfIterationTarget'
    | 'getDevelopmentWorkspaceRoot'
    | 'captureWindow'
    | 'getSelfIterationSnapshot'
    | 'getSelfIterationRunEventTail'
    | 'getSelfIterationSupervisorEventStream'
    | 'abortSelfIterationRun'
    | 'appendSelfIterationEvent'
    | 'createSelfIterationRun'
    | 'buildSelfIterationTaskGatewayPlan'
    | 'prepareSelfIterationTaskRun'
    | 'executeSelfIterationTaskRun'
    | 'getAiManagerDirectiveHistory'
    | 'getAiManagerActionHistory'
    | 'onAiManagerHistoryChanged'
    | 'onSelfIterationLedgerChanged'
    | 'onSelfIterationTargetChanged'
    | 'updateSelfIterationRun'
    | 'getSelfIterationTargetState'
    | 'diagnoseSelfIterationTarget'
    | 'startSelfIterationTarget'
    | 'stopSelfIterationTarget'
    | 'inspectSelfIterationTarget'
    | 'chatWithSelfIterationTarget'
    | 'promoteSelfIterationTarget'
    | 'getSelfIterationTargetWorktreeHasPendingChanges'
    | 'initSessionBranch'
    | 'getWorktreeStatus'
    | 'deleteWorktree'
    | 'relaunchApp'
  >
}
