import { electronAPI } from '@electron-toolkit/preload'
import { contextBridge } from 'electron'

import { type AppConfigMap, ConfigKey, type ConfigKeyValue } from '@velaros/core/constants/config'
import type { Result } from '@velaros/core/result'
import type {
  ActiveContextArtifact,
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceReport,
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
  ChatAbortRequest,
  ChatApplyActiveContextGovernanceRequest,
  ChatArchiveActiveContextRequest,
  ChatAssessActiveContextGovernanceRequest,
  ChatCompactContextRequest,
  ChatCompactContextResponse,
  ChatConfig,
  ChatContextRetrievalIndexDiagnostics,
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatLoadSessionWorkspacePayloadRequest,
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
  ListProviderModelsRequest,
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
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationPromoteTargetRequest,
  SelfIterationPromotionResult,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRequest,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationUpdateRunRequest,
  SystemBrowserPageNavigationRequest,
  SystemBrowserPagePresentationRequest,
  SystemBrowserRecipeSkeletonPreviewRequest,
  SystemBrowserScreenshotRequest,
  SystemBrowserSiteChangedEvent,
  SystemBrowserSiteRequest,
  SystemBrowserWorkspaceArtifactsRequest,
  SystemConfig,
  SystemDefaultEditorOption,
  SystemFileChangePreviewResult,
  SystemFileChangeRequest,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemOpenPathResult,
  SystemOverview,
  SystemPathActionRequest,
  SystemProjectRescanResult,
  SystemRelaunchAppRequest,
  SystemRestoreFileChangeResult,
  SystemRevealPathResult,
  SystemRollbackFileChangeResult,
  SystemSessionRequest,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemWindowScreenshotResult,
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitActionResult,
  SystemWorkspaceGitCommitMessageRequest,
  SystemWorkspaceGitCommitMessageResult,
  SystemWorkspaceGitCommitRequest,
  SystemWorkspaceGitCommitResult,
  SystemWorkspaceGitCreateBranchRequest,
  SystemWorkspaceGitCreateBranchResult,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitDiffResult,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitFileActionResult,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummariesResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSummaryAtPathRequest,
  SystemWorkspaceGitSwitchBranchRequest,
  SystemWorkspaceGitSwitchBranchResult,
  SystemWorkspaceRootMutationRequest,
  ToolOverview,
  ValidateProviderRuntimeRequest,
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
import type {
  IpcEventChannel,
  IpcEventPayload,
  IpcRequestArgs,
  IpcRequestChannel,
  IpcResponse,
} from '@velaros/ipc'
import type { PreloadApi } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

function invokeIpc<C extends IpcRequestChannel>(
  channel: C,
  ...args: IpcRequestArgs<C>
): Promise<IpcResponse<C>> {
  return electronAPI.ipcRenderer.invoke(channel, ...args) as Promise<IpcResponse<C>>
}

function sendSyncIpc<C extends IpcRequestChannel>(
  channel: C,
  ...args: IpcRequestArgs<C>
): IpcResponse<C> {
  return electronAPI.ipcRenderer.sendSync(channel, ...args) as IpcResponse<C>
}

function onIpc<C extends IpcEventChannel>(
  channel: C,
  listener: (payload: IpcEventPayload<C>) => void
): () => void {
  const handler = (_event: Electron.IpcRendererEvent, payload: IpcEventPayload<C>): void => {
    listener(payload)
  }
  return electronAPI.ipcRenderer.on(channel, handler)
}

const api = {
  getVersion: (): Promise<string> => invokeIpc(IpcChannel.App_GetVersion),
  openChatWindow: (): Promise<void> => invokeIpc(IpcChannel.App_OpenChatWindow),
  openWorkbenchWindow: (request?: AppOpenWorkbenchWindowRequest): Promise<void> =>
    invokeIpc(IpcChannel.App_OpenWorkbenchWindow, request),
  getLightOpenFiles: (): Promise<string[]> => invokeIpc(IpcChannel.App_GetLightOpenFiles),
  onLightOpenFile: (listener: (path: string) => void): (() => void) =>
    onIpc(IpcChannel.App_LightOpenFile, listener),

  // ── Chat ────────────────────────────────────────────────────────────────
  sendChat: (request: ChatSendRequest): Promise<void> => invokeIpc(IpcChannel.Chat_Send, request),

  abortChat: (sessionId: string): Promise<void> =>
    invokeIpc(IpcChannel.Chat_Abort, {
      sessionId,
    } satisfies ChatAbortRequest),
  compactChatContext: (
    request: ChatCompactContextRequest
  ): Promise<Result<ChatCompactContextResponse>> =>
    invokeIpc(IpcChannel.Chat_CompactContext, request),
  /** 异步保存单个 session 完整状态到磁盘。 */
  saveSessionState: (request: ChatSaveSessionStateRequest): Promise<Result<void>> =>
    invokeIpc(IpcChannel.Chat_SaveSessionState, request),

  /** 同步保存，仅在 beforeunload 中调用。 */
  saveSessionStateSync: (request: ChatSaveSessionStateRequest): void =>
    sendSyncIpc(IpcChannel.Chat_SaveSessionStateSync, request),

  /** 启动时批量加载所有 session 状态。 */
  loadAllSessionStates: (): Promise<Result<ChatSessionStateDiskEntry[]>> =>
    invokeIpc(IpcChannel.Chat_LoadAllSessionStates),

  /** 加载指定 session 的更老消息（向上翻页）。 */
  loadOlderMessages: (
    request: ChatLoadOlderMessagesRequest
  ): Promise<Result<ChatLoadOlderMessagesResponse>> =>
    invokeIpc(IpcChannel.Chat_LoadOlderMessages, request),

  persistChatSessionWorkspacePayloads: (
    request: ChatPersistSessionWorkspacePayloadsRequest
  ): Promise<Result<void>> => invokeIpc(IpcChannel.Chat_PersistSessionWorkspacePayloads, request),
  /** 同步版本，供 beforeunload 使用；主进程用 writeFileSync 阻塞写入后才返回。 */
  persistChatSessionWorkspacePayloadsSync: (
    request: ChatPersistSessionWorkspacePayloadsRequest
  ): void => sendSyncIpc(IpcChannel.Chat_PersistSessionWorkspacePayloadsSync, request),
  loadChatSessionWorkspacePayloads: (
    sessionId: string
  ): Promise<Result<ChatSessionWorkspacePayloadSnapshot>> =>
    invokeIpc(IpcChannel.Chat_LoadSessionWorkspacePayloads, {
      sessionId,
    } satisfies ChatLoadSessionWorkspacePayloadRequest),
  getChatContextRetrievalIndexDiagnostics: (
    sessionId: string
  ): Promise<Result<ChatContextRetrievalIndexDiagnostics | null>> =>
    invokeIpc(IpcChannel.Chat_GetContextRetrievalIndexDiagnostics, {
      sessionId,
    }),
  listActiveContext: (sessionId: string): Promise<Result<ActiveContextArtifact[]>> =>
    invokeIpc(IpcChannel.Chat_ListActiveContext, { sessionId }),
  assessActiveContextGovernance: (
    request: ChatAssessActiveContextGovernanceRequest
  ): Promise<Result<ActiveContextGovernanceReport>> =>
    invokeIpc(IpcChannel.Chat_AssessActiveContextGovernance, request),
  applyActiveContextGovernance: (
    request: ChatApplyActiveContextGovernanceRequest
  ): Promise<Result<ActiveContextGovernanceApplyResult>> =>
    invokeIpc(IpcChannel.Chat_ApplyActiveContextGovernance, request),
  archiveActiveContext: (
    request: ChatArchiveActiveContextRequest
  ): Promise<Result<ActiveContextArtifact[]>> =>
    invokeIpc(IpcChannel.Chat_ArchiveActiveContext, request),
  provideExecutionInput: (request: ExecutionProvideInputRequest): Promise<void> =>
    invokeIpc(IpcChannel.Execution_ProvideInput, request),
  resolveExecutionConfirmation: (request: ExecutionResolveConfirmationRequest): Promise<void> =>
    invokeIpc(IpcChannel.Execution_ResolveConfirmation, request),

  // ── Workbench ───────────────────────────────────────────────────────────
  listWorkbenchDirectory: (
    request: WorkbenchListDirectoryRequest
  ): Promise<Result<WorkbenchListDirectoryResult>> =>
    invokeIpc(IpcChannel.Workbench_ListDirectory, request),

  readWorkbenchFile: (
    request: WorkbenchReadFileRequest
  ): Promise<Result<WorkbenchReadFileResult>> => invokeIpc(IpcChannel.Workbench_ReadFile, request),

  indexWorkbenchProject: (
    request: WorkbenchIndexProjectRequest
  ): Promise<Result<WorkbenchIndexProjectResult>> =>
    invokeIpc(IpcChannel.Workbench_IndexProject, request),

  startWorkbenchProjectAiIndex: (
    request: WorkbenchStartProjectAiIndexRequest
  ): Promise<Result<WorkbenchStartProjectAiIndexResult>> =>
    invokeIpc(IpcChannel.Workbench_StartProjectAiIndex, request),

  getWorkbenchProjectAiIndexStatus: (
    request: WorkbenchProjectAiIndexStatusRequest
  ): Promise<Result<WorkbenchProjectAiIndexStatus>> =>
    invokeIpc(IpcChannel.Workbench_GetProjectAiIndexStatus, request),

  getWorkbenchProjectAiRules: (
    request: WorkbenchProjectAiRulesRequest
  ): Promise<Result<WorkbenchProjectAiRulesResult>> =>
    invokeIpc(IpcChannel.Workbench_GetProjectAiRules, request),

  saveWorkbenchFile: (
    request: WorkbenchSaveFileRequest
  ): Promise<Result<WorkbenchSaveFileResult>> => invokeIpc(IpcChannel.Workbench_SaveFile, request),

  saveWorkbenchFileSync: (request: WorkbenchSaveFileRequest): Result<WorkbenchSaveFileResult> =>
    sendSyncIpc(IpcChannel.Workbench_SaveFileSync, request),

  createWorkbenchEntry: (
    request: WorkbenchCreateEntryRequest
  ): Promise<Result<WorkbenchEntryMutationResult>> =>
    invokeIpc(IpcChannel.Workbench_CreateEntry, request),

  renameWorkbenchEntry: (
    request: WorkbenchRenameEntryRequest
  ): Promise<Result<WorkbenchEntryMutationResult>> =>
    invokeIpc(IpcChannel.Workbench_RenameEntry, request),

  moveWorkbenchEntry: (
    request: WorkbenchMoveEntryRequest
  ): Promise<Result<WorkbenchMoveEntryResult>> =>
    invokeIpc(IpcChannel.Workbench_MoveEntry, request),

  deleteWorkbenchEntry: (
    request: WorkbenchDeleteEntryRequest
  ): Promise<Result<WorkbenchDeleteEntryResult>> =>
    invokeIpc(IpcChannel.Workbench_DeleteEntry, request),

  searchWorkbenchEntries: (
    request: WorkbenchSearchEntriesRequest
  ): Promise<Result<WorkbenchSearchEntriesResult>> =>
    invokeIpc(IpcChannel.Workbench_SearchEntries, request),

  resolveWorkbenchLanguageService: (
    request: WorkbenchLanguageServiceRequest
  ): Promise<Result<WorkbenchLanguageServiceResolveResult>> =>
    invokeIpc(IpcChannel.Workbench_ResolveLanguageService, request),

  getWorkbenchLanguageServiceDefinition: (
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<Result<WorkbenchLanguageServiceDefinitionResult>> =>
    invokeIpc(IpcChannel.Workbench_GetLanguageServiceDefinition, request),

  getWorkbenchLanguageServiceCompletions: (
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<Result<WorkbenchLanguageServiceCompletionResult>> =>
    invokeIpc(IpcChannel.Workbench_GetLanguageServiceCompletions, request),

  getWorkbenchLanguageServiceDiagnostics: (
    request: WorkbenchLanguageServiceRequest
  ): Promise<Result<WorkbenchLanguageServiceDiagnosticsResult>> =>
    invokeIpc(IpcChannel.Workbench_GetLanguageServiceDiagnostics, request),

  getWorkbenchLanguageServiceRename: (
    request: WorkbenchLanguageServiceRenameRequest
  ): Promise<Result<WorkbenchLanguageServiceRenameResult>> =>
    invokeIpc(IpcChannel.Workbench_GetLanguageServiceRename, request),

  runWorkbenchCommand: (
    request: WorkbenchRunCommandRequest
  ): Promise<Result<WorkbenchRunCommandResult>> =>
    invokeIpc(IpcChannel.Workbench_RunCommand, request),

  onWorkbenchRunCommandOutput: (
    cb: (event: WorkbenchRunCommandOutputEvent) => void
  ): (() => void) => onIpc(IpcChannel.Workbench_RunCommandOutput, cb),

  startWorkbenchTerminalSession: (
    request: WorkbenchTerminalStartRequest
  ): Promise<Result<WorkbenchTerminalStartResult>> =>
    invokeIpc(IpcChannel.Workbench_StartTerminalSession, request),

  writeWorkbenchTerminalInput: (request: WorkbenchTerminalInputRequest): Promise<Result<void>> =>
    invokeIpc(IpcChannel.Workbench_WriteTerminalInput, request),

  stopWorkbenchTerminalSession: (request: WorkbenchTerminalStopRequest): Promise<Result<void>> =>
    invokeIpc(IpcChannel.Workbench_StopTerminalSession, request),

  reportWorkbenchAgentWorkspaceSignals: (
    request: WorkbenchReportAgentWorkspaceSignalsRequest
  ): Promise<Result<void>> => invokeIpc(IpcChannel.Workbench_ReportAgentWorkspaceSignals, request),

  onWorkbenchTerminalOutput: (cb: (event: WorkbenchTerminalOutputEvent) => void): (() => void) =>
    onIpc(IpcChannel.Workbench_TerminalOutput, cb),

  // ── Self Iteration ──────────────────────────────────────────────────────
  createSelfIterationRun: (
    request: SelfIterationCreateRunRequest
  ): Promise<Result<SelfIterationRunRecord>> =>
    invokeIpc(IpcChannel.SelfIteration_CreateRun, request),

  getSelfIterationSnapshot: (
    request: SelfIterationSnapshotRequest
  ): Promise<Result<SelfIterationSnapshot>> =>
    invokeIpc(IpcChannel.SelfIteration_GetSnapshot, request),

  appendSelfIterationEvent: (
    request: SelfIterationAppendEventRequest
  ): Promise<Result<SelfIterationEventRecord>> =>
    invokeIpc(IpcChannel.SelfIteration_AppendEvent, request),

  updateSelfIterationRun: (
    request: SelfIterationUpdateRunRequest
  ): Promise<Result<SelfIterationRunRecord>> =>
    invokeIpc(IpcChannel.SelfIteration_UpdateRun, request),

  startSelfIterationTarget: (
    request: SelfIterationTargetStartRequest
  ): Promise<Result<SelfIterationTargetProcessState>> =>
    invokeIpc(IpcChannel.SelfIteration_StartTarget, request),

  stopSelfIterationTarget: (
    request: SelfIterationTargetStopRequest
  ): Promise<Result<SelfIterationTargetProcessState>> =>
    invokeIpc(IpcChannel.SelfIteration_StopTarget, request),

  getSelfIterationTargetState: (
    request: SelfIterationTargetRequest
  ): Promise<Result<SelfIterationTargetProcessState>> =>
    invokeIpc(IpcChannel.SelfIteration_GetTargetState, request),

  diagnoseSelfIterationTarget: (
    request: SelfIterationTargetRequest
  ): Promise<Result<SelfIterationTargetDiagnostic>> =>
    invokeIpc(IpcChannel.SelfIteration_DiagnoseTarget, request),

  inspectSelfIterationTarget: (
    request: SelfIterationTargetInspectRequest
  ): Promise<Result<SelfIterationTargetRuntimeSnapshot>> =>
    invokeIpc(IpcChannel.SelfIteration_InspectTarget, request),

  chatWithSelfIterationTarget: (
    request: SelfIterationTargetChatRequest
  ): Promise<Result<SelfIterationTargetChatResult>> =>
    invokeIpc(IpcChannel.SelfIteration_ChatWithTarget, request),

  promoteSelfIterationTarget: (
    request: SelfIterationPromoteTargetRequest
  ): Promise<Result<SelfIterationPromotionResult>> =>
    invokeIpc(IpcChannel.SelfIteration_PromoteTarget, request),

  getSelfIterationTargetWorktreeHasPendingChanges: (
    request: SelfIterationTargetRequest
  ): Promise<Result<boolean>> =>
    invokeIpc(IpcChannel.SelfIteration_GetTargetWorktreeHasPendingChanges, request),

  /** 确保 session 主线分支和 worktree 已就绪（首条消息后台异步调用）。 */
  initSessionBranch: (request: {
    workspaceRoot: string
    sessionId: string
  }): Promise<Result<void>> => invokeIpc(IpcChannel.SelfIteration_InitSessionBranch, request),

  /** 查询 session worktree 状态（是否存在、是否已合并）。 */
  getWorktreeStatus: (request: {
    workspaceRoot: string
    sessionId: string
  }): Promise<Result<{ exists: boolean; merged: boolean }>> =>
    invokeIpc(IpcChannel.System_GetWorktreeStatus, request),

  /** 删除 session worktree。force=true 时跳过未合并检查强制删除。 */
  deleteWorktree: (request: {
    workspaceRoot: string
    sessionId: string
    force: boolean
  }): Promise<Result<void>> => invokeIpc(IpcChannel.System_DeleteWorktree, request),

  isSelfIterationTarget: process.env.VELAROS_SELF_ITERATION_TARGET === '1',

  onStreamDelta: (cb: (envelope: ChatStreamDeltaEnvelope) => void): (() => void) =>
    onIpc(IpcChannel.Chat_StreamDelta, cb),

  onStreamEvent: (cb: (envelope: ChatStreamEventEnvelope) => void): (() => void) =>
    onIpc(IpcChannel.Chat_StreamEvent, cb),

  getChatStreamSnapshots: (request?: ChatStreamSnapshotRequest): Promise<ChatStreamSnapshot[]> =>
    invokeIpc(IpcChannel.Chat_GetStreamSnapshots, request),

  onBrowserSiteChanged: (cb: (event: SystemBrowserSiteChangedEvent) => void): (() => void) =>
    onIpc(IpcChannel.System_BrowserSiteChanged, cb),

  // ── Config ──────────────────────────────────────────────────────────────
  getConfig: <K extends ConfigKeyValue>(key: K): Promise<Result<AppConfigMap[K]>> =>
    invokeIpc(IpcChannel.Config_Get, key) as Promise<Result<AppConfigMap[K]>>,

  setConfig: <K extends ConfigKeyValue>(key: K, value: AppConfigMap[K]): Promise<Result<void>> =>
    invokeIpc(IpcChannel.Config_Set, key, value),

  getChatConfig: (): Promise<Result<ChatConfig>> =>
    invokeIpc(IpcChannel.Config_Get, ConfigKey.CHAT) as Promise<Result<ChatConfig>>,

  setChatConfig: (config: ChatConfig): Promise<Result<void>> =>
    invokeIpc(IpcChannel.Config_Set, ConfigKey.CHAT, config),

  getSystemConfig: (): Promise<Result<SystemConfig>> =>
    invokeIpc(IpcChannel.Config_Get, ConfigKey.SYSTEM) as Promise<Result<SystemConfig>>,

  setSystemConfig: (config: SystemConfig): Promise<Result<void>> =>
    invokeIpc(IpcChannel.Config_Set, ConfigKey.SYSTEM, config),

  // ── Memory ──────────────────────────────────────────────────────────────
  upsertMemory: (input: MemoryUpsertInput): Promise<Result<MemoryRecord>> =>
    invokeIpc(IpcChannel.Memory_Upsert, input),

  approveMemoryCandidate: (id: string): Promise<Result<MemoryRecord>> =>
    invokeIpc(IpcChannel.Memory_ApproveCandidate, id),

  createMemoryFromChatQa: (
    input: MemoryCreateFromChatQaInput
  ): Promise<Result<MemoryCreateFromChatQaResult>> =>
    invokeIpc(IpcChannel.Memory_CreateFromChatQa, input),

  createMemoryFromChatQaBackground: (
    input: MemoryCreateFromChatQaInput
  ): Promise<Result<MemoryCreateFromChatQaBackgroundResult>> =>
    invokeIpc(IpcChannel.Memory_CreateFromChatQaBackground, input),

  onMemoryBackgroundJobFinished: (
    cb: (event: MemoryBackgroundJobFinishedEvent) => void
  ): (() => void) => onIpc(IpcChannel.Memory_BackgroundJobFinished, cb),

  deleteMemoriesAfterCheckpoint: (
    input: MemoryDeleteAfterCheckpointInput
  ): Promise<Result<MemoryDeleteAfterCheckpointResult>> =>
    invokeIpc(IpcChannel.Memory_DeleteAfterCheckpoint, input),

  getMemory: (id: string): Promise<Result<MemoryRecord>> => invokeIpc(IpcChannel.Memory_Get, id),

  listMemories: (options?: MemoryListOptions): Promise<Result<MemoryRecord[]>> =>
    invokeIpc(IpcChannel.Memory_List, options),

  searchMemories: (
    query: string,
    options?: MemorySearchOptions
  ): Promise<Result<MemorySearchResult[]>> => invokeIpc(IpcChannel.Memory_Search, query, options),

  setMemoryArchived: (id: string, archived: boolean): Promise<Result<MemoryRecord>> =>
    invokeIpc(IpcChannel.Memory_SetArchived, id, archived),

  deleteMemory: (id: string): Promise<Result<void>> => invokeIpc(IpcChannel.Memory_Delete, id),

  getMemoryDiagnostics: (): Promise<Result<MemoryDiagnostics>> =>
    invokeIpc(IpcChannel.Memory_GetDiagnostics),

  reindexMemories: (options?: MemoryReindexOptions): Promise<Result<MemoryReindexResult>> =>
    invokeIpc(IpcChannel.Memory_Reindex, options),

  optimizeMemoryStore: (): Promise<Result<MemoryOptimizeResult>> =>
    invokeIpc(IpcChannel.Memory_Optimize),

  // ── Knowledge ───────────────────────────────────────────────────────────
  getKnowledgeDiagnostics: (): Promise<Result<KnowledgeDiagnostics>> =>
    invokeIpc(IpcChannel.Knowledge_GetDiagnostics),

  reindexKnowledge: (options?: KnowledgeReindexOptions): Promise<Result<KnowledgeReindexResult>> =>
    invokeIpc(IpcChannel.Knowledge_Reindex, options),

  syncKnowledgeWorkspace: (
    workspaceRoot: string,
    options?: KnowledgeWorkspaceSyncOptions
  ): Promise<Result<KnowledgeWorkspaceSyncResult>> =>
    invokeIpc(IpcChannel.Knowledge_SyncWorkspace, workspaceRoot, options),

  // ── Tools ───────────────────────────────────────────────────────────────
  getToolOverview: (): Promise<Result<ToolOverview>> => invokeIpc(IpcChannel.Tool_GetOverview),

  // ── Models ──────────────────────────────────────────────────────────────
  listProviderModels: (
    provider: ListProviderModelsRequest['provider']
  ): Promise<Result<ProviderModelCatalog>> =>
    invokeIpc(IpcChannel.Model_ListProviderModels, {
      provider,
    } satisfies ListProviderModelsRequest),

  validateProviderRuntime: (
    request: ValidateProviderRuntimeRequest
  ): Promise<Result<{ ok: boolean; message: string | null }>> =>
    invokeIpc(IpcChannel.Model_ValidateProviderRuntime, request),

  // ── System ──────────────────────────────────────────────────────────────
  getSystemOverview: (sessionId: string): Promise<Result<SystemOverview>> =>
    invokeIpc(IpcChannel.System_GetOverview, {
      sessionId,
    } satisfies SystemSessionRequest),

  listDefaultEditors: (): Promise<Result<SystemDefaultEditorOption[]>> =>
    invokeIpc(IpcChannel.System_ListDefaultEditors),

  getBrowserWorkspaceArtifacts: (
    sessionId: string,
    options?: { kind?: BrowserWorkspaceArtifactKind; limit?: number }
  ): Promise<Result<BrowserWorkspaceArtifactsOverview>> =>
    invokeIpc(IpcChannel.System_GetBrowserWorkspaceArtifacts, {
      sessionId,
      ...options,
    } satisfies SystemBrowserWorkspaceArtifactsRequest),

  getBrowserRecipeSkeletonPreview: (
    sessionId: string,
    path: string
  ): Promise<Result<BrowserRecipeSkeletonPreview>> =>
    invokeIpc(IpcChannel.System_GetBrowserRecipeSkeletonPreview, {
      sessionId,
      path,
    } satisfies SystemBrowserRecipeSkeletonPreviewRequest),

  attachBrowserPage: (
    sessionId: string,
    webContentsId: number,
    navigationHistory?: BrowserNavigationHistoryRestore
  ): Promise<Result<BrowserPageWindowState>> =>
    invokeIpc(IpcChannel.System_AttachBrowserPage, {
      sessionId,
      webContentsId,
      navigationHistory,
    } satisfies SystemBrowserPagePresentationRequest),

  detachBrowserPage: (sessionId: string): Promise<Result<BrowserPageWindowState>> =>
    invokeIpc(IpcChannel.System_DetachBrowserPage, {
      sessionId,
    } satisfies SystemSessionRequest),

  navigateBrowserPage: (
    sessionId: string,
    options: BrowserPageNavigationOptions
  ): Promise<Result<BrowserPageNavigationResult>> =>
    invokeIpc(IpcChannel.System_NavigateBrowserPage, {
      sessionId,
      ...options,
    } satisfies SystemBrowserPageNavigationRequest),

  enterBrowserSite: (sessionId: string, url: string): Promise<Result<SystemOverview>> =>
    invokeIpc(IpcChannel.System_EnterBrowserSite, {
      sessionId,
      url,
    } satisfies SystemBrowserSiteRequest),

  captureBrowserPageScreenshot: (
    sessionId: string,
    options?: BrowserCaptureScreenshotOptions
  ): Promise<Result<BrowserScreenshotArtifact>> =>
    invokeIpc(IpcChannel.System_CaptureBrowserPageScreenshot, {
      sessionId,
      ...options,
    } satisfies SystemBrowserScreenshotRequest),

  leaveBrowserSite: (sessionId: string): Promise<Result<SystemOverview>> =>
    invokeIpc(IpcChannel.System_LeaveBrowserSite, {
      sessionId,
    } satisfies SystemSessionRequest),

  getDevelopmentWorkspaceRoot: (): Promise<Result<string | null>> =>
    invokeIpc(IpcChannel.System_GetDevelopmentWorkspaceRoot),

  captureWindow: (): Promise<Result<SystemWindowScreenshotResult>> =>
    invokeIpc(IpcChannel.System_CaptureWindow),

  relaunchApp: (request?: SystemRelaunchAppRequest): Promise<Result<void>> =>
    invokeIpc(IpcChannel.System_RelaunchApp, request),

  openMicrophoneSettings: (): Promise<Result<void>> =>
    invokeIpc(IpcChannel.System_OpenMicrophoneSettings),

  readLocalAttachmentFile: (
    request: SystemLocalAttachmentFileRequest
  ): Promise<Result<SystemLocalAttachmentFileResult>> =>
    invokeIpc(IpcChannel.System_ReadLocalAttachmentFile, request),

  deleteSession: (sessionId: string): Promise<Result<void>> =>
    invokeIpc(IpcChannel.System_DeleteSession, {
      sessionId,
    } satisfies SystemSessionRequest),

  openPath: (sessionId: string, path: string): Promise<Result<SystemOpenPathResult>> =>
    invokeIpc(IpcChannel.System_OpenPath, {
      sessionId,
      path,
    } satisfies SystemPathActionRequest),

  revealPath: (sessionId: string, path: string): Promise<Result<SystemRevealPathResult>> =>
    invokeIpc(IpcChannel.System_RevealPath, {
      sessionId,
      path,
    } satisfies SystemPathActionRequest),

  getFileChangePreview: (
    sessionId: string,
    changeId: string
  ): Promise<Result<SystemFileChangePreviewResult>> =>
    invokeIpc(IpcChannel.System_GetFileChangePreview, {
      sessionId,
      changeId,
    } satisfies SystemFileChangeRequest),

  rollbackFileChange: (
    sessionId: string,
    changeId: string
  ): Promise<Result<SystemRollbackFileChangeResult>> =>
    invokeIpc(IpcChannel.System_RollbackFileChange, {
      sessionId,
      changeId,
    } satisfies SystemFileChangeRequest),

  restoreFileChange: (
    sessionId: string,
    changeId: string
  ): Promise<Result<SystemRestoreFileChangeResult>> =>
    invokeIpc(IpcChannel.System_RestoreFileChange, {
      sessionId,
      changeId,
    } satisfies SystemFileChangeRequest),

  refreshShellEnvironment: (): Promise<Result<SystemShellEnvironmentRefreshResult>> =>
    invokeIpc(IpcChannel.System_RefreshShellEnvironment),

  installSystemTool: (
    request: SystemToolInstallRequest
  ): Promise<Result<SystemToolInstallResult>> => invokeIpc(IpcChannel.System_InstallTool, request),

  pickDirectory: (): Promise<Result<string | null>> => invokeIpc(IpcChannel.System_PickDirectory),

  rescanProjectDiscovery: (sessionId?: string): Promise<Result<SystemProjectRescanResult>> =>
    invokeIpc(
      IpcChannel.System_RescanProjectDiscovery,
      sessionId ? ({ sessionId } satisfies SystemSessionRequest) : undefined
    ),

  addWorkspaceRoot: (sessionId: string, path: string): Promise<Result<SystemOverview>> =>
    invokeIpc(IpcChannel.System_AddWorkspaceRoot, {
      sessionId,
      path,
    } satisfies SystemWorkspaceRootMutationRequest),

  removeWorkspaceRoot: (sessionId: string, path: string): Promise<Result<SystemOverview>> =>
    invokeIpc(IpcChannel.System_RemoveWorkspaceRoot, {
      sessionId,
      path,
    } satisfies SystemWorkspaceRootMutationRequest),

  setActiveWorkspaceRoot: (sessionId: string, path: string): Promise<Result<SystemOverview>> =>
    invokeIpc(IpcChannel.System_SetActiveWorkspaceRoot, {
      sessionId,
      path,
    } satisfies SystemWorkspaceRootMutationRequest),

  getWorkspaceGitSummary: (sessionId: string): Promise<Result<SystemWorkspaceGitSummary>> =>
    invokeIpc(IpcChannel.System_GetWorkspaceGitSummary, {
      sessionId,
    } satisfies SystemSessionRequest),

  getWorkspaceGitSummaryAtPath: (
    sessionId: string,
    rootPath: string
  ): Promise<Result<SystemWorkspaceGitSummary>> =>
    invokeIpc(IpcChannel.System_GetWorkspaceGitSummaryAtPath, {
      sessionId,
      rootPath,
    } satisfies SystemWorkspaceGitSummaryAtPathRequest),

  getWorkspaceGitSummaries: (
    sessionId: string
  ): Promise<Result<SystemWorkspaceGitSummariesResult>> =>
    invokeIpc(IpcChannel.System_GetWorkspaceGitSummaries, {
      sessionId,
    } satisfies SystemSessionRequest),

  getWorkspaceGitDiff: (
    sessionId: string,
    options?: Omit<SystemWorkspaceGitDiffRequest, 'sessionId'>
  ): Promise<Result<SystemWorkspaceGitDiffResult>> =>
    invokeIpc(IpcChannel.System_GetWorkspaceGitDiff, {
      sessionId,
      ...options,
    } satisfies SystemWorkspaceGitDiffRequest),

  getWorkspaceGitLog: (
    sessionId: string,
    options?: Omit<SystemWorkspaceGitLogRequest, 'sessionId'>
  ): Promise<Result<SystemWorkspaceGitLogResult>> =>
    invokeIpc(IpcChannel.System_GetWorkspaceGitLog, {
      sessionId,
      ...options,
    } satisfies SystemWorkspaceGitLogRequest),

  generateWorkspaceGitCommitMessage: (
    sessionId: string,
    locale?: AppLocale,
    paths?: string[]
  ): Promise<Result<SystemWorkspaceGitCommitMessageResult>> =>
    invokeIpc(IpcChannel.System_GenerateWorkspaceGitCommitMessage, {
      sessionId,
      locale,
      paths,
    } satisfies SystemWorkspaceGitCommitMessageRequest),

  commitWorkspaceGitChanges: (
    sessionId: string,
    locale?: AppLocale,
    message?: string,
    paths?: string[]
  ): Promise<Result<SystemWorkspaceGitCommitResult>> =>
    invokeIpc(IpcChannel.System_CommitWorkspaceGitChanges, {
      sessionId,
      locale,
      message,
      paths,
    } satisfies SystemWorkspaceGitCommitRequest),

  performWorkspaceGitFileAction: (
    sessionId: string,
    path: string,
    action: SystemWorkspaceGitFileActionRequest['action']
  ): Promise<Result<SystemWorkspaceGitFileActionResult>> =>
    invokeIpc(IpcChannel.System_PerformWorkspaceGitFileAction, {
      sessionId,
      path,
      action,
    } satisfies SystemWorkspaceGitFileActionRequest),

  switchWorkspaceGitBranch: (
    sessionId: string,
    branch: string,
    locale?: AppLocale,
    options?: { create?: boolean }
  ): Promise<Result<SystemWorkspaceGitSwitchBranchResult>> =>
    invokeIpc(IpcChannel.System_SwitchWorkspaceGitBranch, {
      sessionId,
      branch,
      create: options?.create,
      locale,
    } satisfies SystemWorkspaceGitSwitchBranchRequest),

  createWorkspaceGitBranch: (
    sessionId: string,
    branch: string
  ): Promise<Result<SystemWorkspaceGitCreateBranchResult>> =>
    invokeIpc(IpcChannel.System_CreateWorkspaceGitBranch, {
      sessionId,
      branch,
    } satisfies SystemWorkspaceGitCreateBranchRequest),

  performWorkspaceGitAction: (
    sessionId: string,
    action: SystemWorkspaceGitActionRequest['action']
  ): Promise<Result<SystemWorkspaceGitActionResult>> =>
    invokeIpc(IpcChannel.System_PerformWorkspaceGitAction, {
      sessionId,
      action,
    } satisfies SystemWorkspaceGitActionRequest),
} satisfies PreloadApi

contextBridge.exposeInMainWorld('api', api)
