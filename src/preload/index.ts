import { contextBridge, ipcRenderer } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import type {
  ChatAbortRequest,
  ChatStreamEvent,
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotRequest,
  ChatLoadSessionWorkspacePayloadRequest,
  ChatPersistSessionWorkspacePayloadsRequest,
  ChatSaveSessionStateRequest,
  ChatLoadAllSessionStatesResponse,
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatSessionStateDiskEntry,
  ChatSendRequest,
  ChatSessionWorkspacePayloadSnapshot,
  BrowserCaptureScreenshotOptions,
  BrowserNavigationHistoryRestore,
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactsOverview,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  AppOpenWorkbenchWindowRequest,
  AppLocale,
  SystemFileChangePreviewResult,
  SystemFileChangeRequest,
  SystemBrowserSiteChangedEvent,
  SystemBrowserPageNavigationRequest,
  SystemBrowserPagePresentationRequest,
  SystemBrowserSiteRequest,
  SystemBrowserScreenshotRequest,
  SystemBrowserWorkspaceArtifactsRequest,
  SystemBrowserRecipeSkeletonPreviewRequest,
  SystemDefaultEditorOption,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemOverview,
  SystemOpenPathResult,
  SystemPathActionRequest,
  SystemProjectRescanResult,
  SystemRevealPathResult,
  SystemRelaunchAppRequest,
  SystemRollbackFileChangeResult,
  SystemRestoreFileChangeResult,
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
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSummaryAtPathRequest,
  SystemWorkspaceGitSummariesResult,
  SystemWorkspaceGitSwitchBranchRequest,
  SystemWorkspaceGitSwitchBranchResult,
  SystemWorkspaceRootMutationRequest,
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationPromotionResult,
  SelfIterationPromoteTargetRequest,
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
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
  SerializedMessage,
  ChatConfig,
  ListProviderModelsRequest,
  ProviderModelCatalog,
  SystemConfig,
  ToolOverview,
  ValidateProviderRuntimeRequest,
  MemoryBackgroundJobFinishedEvent,
  MemoryCreateFromChatQaBackgroundResult,
  MemoryCreateFromChatQaInput,
  MemoryCreateFromChatQaResult,
  MemoryDeleteAfterCheckpointInput,
  MemoryDeleteAfterCheckpointResult,
  MemoryListOptions,
  MemoryDiagnostics,
  MemoryOptimizeResult,
  MemoryRecord,
  MemoryReindexOptions,
  MemoryReindexResult,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchSaveFileRequest,
  WorkbenchSaveFileResult,
  WorkbenchCreateEntryRequest,
  WorkbenchRenameEntryRequest,
  WorkbenchMoveEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchEntryMutationResult,
  WorkbenchMoveEntryResult,
  WorkbenchDeleteEntryResult,
  WorkbenchSearchEntriesRequest,
  WorkbenchSearchEntriesResult,
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
  WorkbenchTerminalInputRequest,
  WorkbenchTerminalOutputEvent,
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
  WorkbenchReportAgentWorkspaceSignalsRequest,
} from '@shared/types'
import type { Result } from '@shared/result'
import { ConfigKey, type AppConfigMap, type ConfigKeyValue } from '@shared/constants/config'

const api = {
  getVersion: (): Promise<string> => ipcRenderer.invoke(IpcChannel.App_GetVersion),
  openChatWindow: (): Promise<void> => ipcRenderer.invoke(IpcChannel.App_OpenChatWindow),
  openWorkbenchWindow: (request?: AppOpenWorkbenchWindowRequest): Promise<void> =>
    ipcRenderer.invoke(IpcChannel.App_OpenWorkbenchWindow, request),

  // ── Chat ────────────────────────────────────────────────────────────────
  sendChat: (request: ChatSendRequest): Promise<void> =>
    ipcRenderer.invoke(IpcChannel.Chat_Send, request),

  abortChat: (sessionId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannel.Chat_Abort, {
      sessionId,
    } satisfies ChatAbortRequest),
  /** 异步保存单个 session 完整状态到磁盘。 */
  saveSessionState: (request: ChatSaveSessionStateRequest): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.Chat_SaveSessionState, request),

  /** 同步保存，仅在 beforeunload 中调用。 */
  saveSessionStateSync: (request: ChatSaveSessionStateRequest): void =>
    ipcRenderer.sendSync(IpcChannel.Chat_SaveSessionStateSync, request),

  /** 启动时批量加载所有 session 状态。 */
  loadAllSessionStates: (): Promise<Result<ChatSessionStateDiskEntry[]>> =>
    ipcRenderer.invoke(IpcChannel.Chat_LoadAllSessionStates),

  /** 加载指定 session 的更老消息（向上翻页）。 */
  loadOlderMessages: (
    request: ChatLoadOlderMessagesRequest
  ): Promise<Result<ChatLoadOlderMessagesResponse>> =>
    ipcRenderer.invoke(IpcChannel.Chat_LoadOlderMessages, request),

  persistChatSessionWorkspacePayloads: (
    request: ChatPersistSessionWorkspacePayloadsRequest
  ): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.Chat_PersistSessionWorkspacePayloads, request),
  /** 同步版本，供 beforeunload 使用；主进程用 writeFileSync 阻塞写入后才返回。 */
  persistChatSessionWorkspacePayloadsSync: (
    request: ChatPersistSessionWorkspacePayloadsRequest
  ): void => ipcRenderer.sendSync(IpcChannel.Chat_PersistSessionWorkspacePayloadsSync, request),
  loadChatSessionWorkspacePayloads: (
    sessionId: string
  ): Promise<Result<ChatSessionWorkspacePayloadSnapshot>> =>
    ipcRenderer.invoke(IpcChannel.Chat_LoadSessionWorkspacePayloads, {
      sessionId,
    } satisfies ChatLoadSessionWorkspacePayloadRequest),
  provideExecutionInput: (request: ExecutionProvideInputRequest): Promise<void> =>
    ipcRenderer.invoke(IpcChannel.Execution_ProvideInput, request),
  resolveExecutionConfirmation: (request: ExecutionResolveConfirmationRequest): Promise<void> =>
    ipcRenderer.invoke(IpcChannel.Execution_ResolveConfirmation, request),

  // ── Workbench ───────────────────────────────────────────────────────────
  listWorkbenchDirectory: (
    request: WorkbenchListDirectoryRequest
  ): Promise<Result<WorkbenchListDirectoryResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_ListDirectory, request),

  readWorkbenchFile: (
    request: WorkbenchReadFileRequest
  ): Promise<Result<WorkbenchReadFileResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_ReadFile, request),

  indexWorkbenchProject: (
    request: WorkbenchIndexProjectRequest
  ): Promise<Result<WorkbenchIndexProjectResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_IndexProject, request),

  saveWorkbenchFile: (
    request: WorkbenchSaveFileRequest
  ): Promise<Result<WorkbenchSaveFileResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_SaveFile, request),

  saveWorkbenchFileSync: (request: WorkbenchSaveFileRequest): Result<WorkbenchSaveFileResult> =>
    ipcRenderer.sendSync(IpcChannel.Workbench_SaveFileSync, request),

  createWorkbenchEntry: (
    request: WorkbenchCreateEntryRequest
  ): Promise<Result<WorkbenchEntryMutationResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_CreateEntry, request),

  renameWorkbenchEntry: (
    request: WorkbenchRenameEntryRequest
  ): Promise<Result<WorkbenchEntryMutationResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_RenameEntry, request),

  moveWorkbenchEntry: (
    request: WorkbenchMoveEntryRequest
  ): Promise<Result<WorkbenchMoveEntryResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_MoveEntry, request),

  deleteWorkbenchEntry: (
    request: WorkbenchDeleteEntryRequest
  ): Promise<Result<WorkbenchDeleteEntryResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_DeleteEntry, request),

  searchWorkbenchEntries: (
    request: WorkbenchSearchEntriesRequest
  ): Promise<Result<WorkbenchSearchEntriesResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_SearchEntries, request),

  runWorkbenchCommand: (
    request: WorkbenchRunCommandRequest
  ): Promise<Result<WorkbenchRunCommandResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_RunCommand, request),

  onWorkbenchRunCommandOutput: (
    cb: (event: WorkbenchRunCommandOutputEvent) => void
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      outputEvent: WorkbenchRunCommandOutputEvent
    ) => cb(outputEvent)
    ipcRenderer.on(IpcChannel.Workbench_RunCommandOutput, handler)
    return () => ipcRenderer.removeListener(IpcChannel.Workbench_RunCommandOutput, handler)
  },

  startWorkbenchTerminalSession: (
    request: WorkbenchTerminalStartRequest
  ): Promise<Result<WorkbenchTerminalStartResult>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_StartTerminalSession, request),

  writeWorkbenchTerminalInput: (request: WorkbenchTerminalInputRequest): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_WriteTerminalInput, request),

  stopWorkbenchTerminalSession: (request: WorkbenchTerminalStopRequest): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_StopTerminalSession, request),

  reportWorkbenchAgentWorkspaceSignals: (
    request: WorkbenchReportAgentWorkspaceSignalsRequest
  ): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.Workbench_ReportAgentWorkspaceSignals, request),

  onWorkbenchTerminalOutput: (cb: (event: WorkbenchTerminalOutputEvent) => void): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      outputEvent: WorkbenchTerminalOutputEvent
    ) => cb(outputEvent)
    ipcRenderer.on(IpcChannel.Workbench_TerminalOutput, handler)
    return () => ipcRenderer.removeListener(IpcChannel.Workbench_TerminalOutput, handler)
  },

  // ── Self Iteration ──────────────────────────────────────────────────────
  createSelfIterationRun: (
    request: SelfIterationCreateRunRequest
  ): Promise<Result<SelfIterationRunRecord>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_CreateRun, request),

  getSelfIterationSnapshot: (
    request: SelfIterationSnapshotRequest
  ): Promise<Result<SelfIterationSnapshot>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_GetSnapshot, request),

  appendSelfIterationEvent: (
    request: SelfIterationAppendEventRequest
  ): Promise<Result<SelfIterationEventRecord>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_AppendEvent, request),

  updateSelfIterationRun: (
    request: SelfIterationUpdateRunRequest
  ): Promise<Result<SelfIterationRunRecord>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_UpdateRun, request),

  startSelfIterationTarget: (
    request: SelfIterationTargetStartRequest
  ): Promise<Result<SelfIterationTargetProcessState>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_StartTarget, request),

  stopSelfIterationTarget: (
    request: SelfIterationTargetStopRequest
  ): Promise<Result<SelfIterationTargetProcessState>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_StopTarget, request),

  getSelfIterationTargetState: (
    request: SelfIterationTargetRequest
  ): Promise<Result<SelfIterationTargetProcessState>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_GetTargetState, request),

  diagnoseSelfIterationTarget: (
    request: SelfIterationTargetRequest
  ): Promise<Result<SelfIterationTargetDiagnostic>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_DiagnoseTarget, request),

  inspectSelfIterationTarget: (
    request: SelfIterationTargetInspectRequest
  ): Promise<Result<SelfIterationTargetRuntimeSnapshot>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_InspectTarget, request),

  chatWithSelfIterationTarget: (
    request: SelfIterationTargetChatRequest
  ): Promise<Result<SelfIterationTargetChatResult>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_ChatWithTarget, request),

  promoteSelfIterationTarget: (
    request: SelfIterationPromoteTargetRequest
  ): Promise<Result<SelfIterationPromotionResult>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_PromoteTarget, request),

  getSelfIterationTargetWorktreeHasPendingChanges: (
    request: SelfIterationTargetRequest
  ): Promise<Result<boolean>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_GetTargetWorktreeHasPendingChanges, request),

  /** 确保 session 主线分支和 worktree 已就绪（首条消息后台异步调用）。 */
  initSessionBranch: (request: {
    workspaceRoot: string
    sessionId: string
  }): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.SelfIteration_InitSessionBranch, request),

  /** 查询 session worktree 状态（是否存在、是否已合并）。 */
  getWorktreeStatus: (request: {
    workspaceRoot: string
    sessionId: string
  }): Promise<Result<{ exists: boolean; merged: boolean }>> =>
    ipcRenderer.invoke(IpcChannel.System_GetWorktreeStatus, request),

  /** 删除 session worktree。force=true 时跳过未合并检查强制删除。 */
  deleteWorktree: (request: {
    workspaceRoot: string
    sessionId: string
    force: boolean
  }): Promise<Result<void>> => ipcRenderer.invoke(IpcChannel.System_DeleteWorktree, request),

  isSelfIterationTarget: process.env.VELAROS_SELF_ITERATION_TARGET === '1',

  onStreamDelta: (cb: (envelope: ChatStreamDeltaEnvelope) => void): (() => void) => {
    const handler = (_: unknown, envelope: ChatStreamDeltaEnvelope): void => cb(envelope)
    ipcRenderer.on(IpcChannel.Chat_StreamDelta, handler)
    return () => ipcRenderer.removeListener(IpcChannel.Chat_StreamDelta, handler)
  },

  onStreamEvent: (cb: (envelope: ChatStreamEventEnvelope) => void): (() => void) => {
    const handler = (_: unknown, envelope: ChatStreamEventEnvelope): void => cb(envelope)
    ipcRenderer.on(IpcChannel.Chat_StreamEvent, handler)
    return () => ipcRenderer.removeListener(IpcChannel.Chat_StreamEvent, handler)
  },

  getChatStreamSnapshots: (request?: ChatStreamSnapshotRequest): Promise<ChatStreamSnapshot[]> =>
    ipcRenderer.invoke(IpcChannel.Chat_GetStreamSnapshots, request),

  onBrowserSiteChanged: (cb: (event: SystemBrowserSiteChangedEvent) => void): (() => void) => {
    const handler = (_: unknown, event: SystemBrowserSiteChangedEvent): void => cb(event)
    ipcRenderer.on(IpcChannel.System_BrowserSiteChanged, handler)
    return () => ipcRenderer.removeListener(IpcChannel.System_BrowserSiteChanged, handler)
  },

  // ── Config ──────────────────────────────────────────────────────────────
  getConfig: <K extends ConfigKeyValue>(key: K): Promise<Result<AppConfigMap[K]>> =>
    ipcRenderer.invoke(IpcChannel.Config_Get, key),

  setConfig: <K extends ConfigKeyValue>(key: K, value: AppConfigMap[K]): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.Config_Set, key, value),

  getChatConfig: (): Promise<Result<ChatConfig>> =>
    ipcRenderer.invoke(IpcChannel.Config_Get, ConfigKey.CHAT),

  setChatConfig: (config: ChatConfig): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.Config_Set, ConfigKey.CHAT, config),

  getSystemConfig: (): Promise<Result<SystemConfig>> =>
    ipcRenderer.invoke(IpcChannel.Config_Get, ConfigKey.SYSTEM),

  setSystemConfig: (config: SystemConfig): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.Config_Set, ConfigKey.SYSTEM, config),

  // ── Memory ──────────────────────────────────────────────────────────────
  upsertMemory: (input: MemoryUpsertInput): Promise<Result<MemoryRecord>> =>
    ipcRenderer.invoke(IpcChannel.Memory_Upsert, input),

  createMemoryFromChatQa: (
    input: MemoryCreateFromChatQaInput
  ): Promise<Result<MemoryCreateFromChatQaResult>> =>
    ipcRenderer.invoke(IpcChannel.Memory_CreateFromChatQa, input),

  createMemoryFromChatQaBackground: (
    input: MemoryCreateFromChatQaInput
  ): Promise<Result<MemoryCreateFromChatQaBackgroundResult>> =>
    ipcRenderer.invoke(IpcChannel.Memory_CreateFromChatQaBackground, input),

  onMemoryBackgroundJobFinished: (
    cb: (event: MemoryBackgroundJobFinishedEvent) => void
  ): (() => void) => {
    const handler = (_: unknown, event: MemoryBackgroundJobFinishedEvent): void => cb(event)
    ipcRenderer.on(IpcChannel.Memory_BackgroundJobFinished, handler)
    return () => ipcRenderer.removeListener(IpcChannel.Memory_BackgroundJobFinished, handler)
  },

  deleteMemoriesAfterCheckpoint: (
    input: MemoryDeleteAfterCheckpointInput
  ): Promise<Result<MemoryDeleteAfterCheckpointResult>> =>
    ipcRenderer.invoke(IpcChannel.Memory_DeleteAfterCheckpoint, input),

  getMemory: (id: string): Promise<Result<MemoryRecord>> =>
    ipcRenderer.invoke(IpcChannel.Memory_Get, id),

  listMemories: (options?: MemoryListOptions): Promise<Result<MemoryRecord[]>> =>
    ipcRenderer.invoke(IpcChannel.Memory_List, options),

  searchMemories: (
    query: string,
    options?: MemorySearchOptions
  ): Promise<Result<MemorySearchResult[]>> =>
    ipcRenderer.invoke(IpcChannel.Memory_Search, query, options),

  setMemoryArchived: (id: string, archived: boolean): Promise<Result<MemoryRecord>> =>
    ipcRenderer.invoke(IpcChannel.Memory_SetArchived, id, archived),

  deleteMemory: (id: string): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.Memory_Delete, id),

  getMemoryDiagnostics: (): Promise<Result<MemoryDiagnostics>> =>
    ipcRenderer.invoke(IpcChannel.Memory_GetDiagnostics),

  reindexMemories: (options?: MemoryReindexOptions): Promise<Result<MemoryReindexResult>> =>
    ipcRenderer.invoke(IpcChannel.Memory_Reindex, options),

  optimizeMemoryStore: (): Promise<Result<MemoryOptimizeResult>> =>
    ipcRenderer.invoke(IpcChannel.Memory_Optimize),

  // ── Knowledge ───────────────────────────────────────────────────────────
  getKnowledgeDiagnostics: (): Promise<Result<KnowledgeDiagnostics>> =>
    ipcRenderer.invoke(IpcChannel.Knowledge_GetDiagnostics),

  reindexKnowledge: (options?: KnowledgeReindexOptions): Promise<Result<KnowledgeReindexResult>> =>
    ipcRenderer.invoke(IpcChannel.Knowledge_Reindex, options),

  syncKnowledgeWorkspace: (
    workspaceRoot: string,
    options?: KnowledgeWorkspaceSyncOptions
  ): Promise<Result<KnowledgeWorkspaceSyncResult>> =>
    ipcRenderer.invoke(IpcChannel.Knowledge_SyncWorkspace, workspaceRoot, options),

  // ── Tools ───────────────────────────────────────────────────────────────
  getToolOverview: (): Promise<Result<ToolOverview>> =>
    ipcRenderer.invoke(IpcChannel.Tool_GetOverview),

  // ── Models ──────────────────────────────────────────────────────────────
  listProviderModels: (
    provider: ListProviderModelsRequest['provider']
  ): Promise<Result<ProviderModelCatalog>> =>
    ipcRenderer.invoke(IpcChannel.Model_ListProviderModels, {
      provider,
    } satisfies ListProviderModelsRequest),

  validateProviderRuntime: (
    request: ValidateProviderRuntimeRequest
  ): Promise<Result<{ ok: boolean; message: string | null }>> =>
    ipcRenderer.invoke(IpcChannel.Model_ValidateProviderRuntime, request),

  // ── System ──────────────────────────────────────────────────────────────
  getSystemOverview: (sessionId: string): Promise<Result<SystemOverview>> =>
    ipcRenderer.invoke(IpcChannel.System_GetOverview, {
      sessionId,
    } satisfies SystemSessionRequest),

  listDefaultEditors: (): Promise<Result<SystemDefaultEditorOption[]>> =>
    ipcRenderer.invoke(IpcChannel.System_ListDefaultEditors),

  getBrowserWorkspaceArtifacts: (
    sessionId: string,
    options?: { kind?: BrowserWorkspaceArtifactKind; limit?: number }
  ): Promise<Result<BrowserWorkspaceArtifactsOverview>> =>
    ipcRenderer.invoke(IpcChannel.System_GetBrowserWorkspaceArtifacts, {
      sessionId,
      ...options,
    } satisfies SystemBrowserWorkspaceArtifactsRequest),

  getBrowserRecipeSkeletonPreview: (
    sessionId: string,
    path: string
  ): Promise<Result<BrowserRecipeSkeletonPreview>> =>
    ipcRenderer.invoke(IpcChannel.System_GetBrowserRecipeSkeletonPreview, {
      sessionId,
      path,
    } satisfies SystemBrowserRecipeSkeletonPreviewRequest),

  attachBrowserPage: (
    sessionId: string,
    webContentsId: number,
    navigationHistory?: BrowserNavigationHistoryRestore
  ): Promise<Result<BrowserPageWindowState>> =>
    ipcRenderer.invoke(IpcChannel.System_AttachBrowserPage, {
      sessionId,
      webContentsId,
      navigationHistory,
    } satisfies SystemBrowserPagePresentationRequest),

  detachBrowserPage: (sessionId: string): Promise<Result<BrowserPageWindowState>> =>
    ipcRenderer.invoke(IpcChannel.System_DetachBrowserPage, {
      sessionId,
    } satisfies SystemSessionRequest),

  navigateBrowserPage: (
    sessionId: string,
    options: BrowserPageNavigationOptions
  ): Promise<Result<BrowserPageNavigationResult>> =>
    ipcRenderer.invoke(IpcChannel.System_NavigateBrowserPage, {
      sessionId,
      ...options,
    } satisfies SystemBrowserPageNavigationRequest),

  enterBrowserSite: (sessionId: string, url: string): Promise<Result<SystemOverview>> =>
    ipcRenderer.invoke(IpcChannel.System_EnterBrowserSite, {
      sessionId,
      url,
    } satisfies SystemBrowserSiteRequest),

  captureBrowserPageScreenshot: (
    sessionId: string,
    options?: BrowserCaptureScreenshotOptions
  ): Promise<Result<BrowserScreenshotArtifact>> =>
    ipcRenderer.invoke(IpcChannel.System_CaptureBrowserPageScreenshot, {
      sessionId,
      ...options,
    } satisfies SystemBrowserScreenshotRequest),

  leaveBrowserSite: (sessionId: string): Promise<Result<SystemOverview>> =>
    ipcRenderer.invoke(IpcChannel.System_LeaveBrowserSite, {
      sessionId,
    } satisfies SystemSessionRequest),

  getDevelopmentWorkspaceRoot: (): Promise<Result<string | null>> =>
    ipcRenderer.invoke(IpcChannel.System_GetDevelopmentWorkspaceRoot),

  captureWindow: (): Promise<Result<SystemWindowScreenshotResult>> =>
    ipcRenderer.invoke(IpcChannel.System_CaptureWindow),

  relaunchApp: (request?: SystemRelaunchAppRequest): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.System_RelaunchApp, request),

  openMicrophoneSettings: (): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.System_OpenMicrophoneSettings),

  readLocalAttachmentFile: (
    request: SystemLocalAttachmentFileRequest
  ): Promise<Result<SystemLocalAttachmentFileResult>> =>
    ipcRenderer.invoke(IpcChannel.System_ReadLocalAttachmentFile, request),

  deleteSession: (sessionId: string): Promise<Result<void>> =>
    ipcRenderer.invoke(IpcChannel.System_DeleteSession, {
      sessionId,
    } satisfies SystemSessionRequest),

  openPath: (sessionId: string, path: string): Promise<Result<SystemOpenPathResult>> =>
    ipcRenderer.invoke(IpcChannel.System_OpenPath, {
      sessionId,
      path,
    } satisfies SystemPathActionRequest),

  revealPath: (sessionId: string, path: string): Promise<Result<SystemRevealPathResult>> =>
    ipcRenderer.invoke(IpcChannel.System_RevealPath, {
      sessionId,
      path,
    } satisfies SystemPathActionRequest),

  getFileChangePreview: (
    sessionId: string,
    changeId: string
  ): Promise<Result<SystemFileChangePreviewResult>> =>
    ipcRenderer.invoke(IpcChannel.System_GetFileChangePreview, {
      sessionId,
      changeId,
    } satisfies SystemFileChangeRequest),

  rollbackFileChange: (
    sessionId: string,
    changeId: string
  ): Promise<Result<SystemRollbackFileChangeResult>> =>
    ipcRenderer.invoke(IpcChannel.System_RollbackFileChange, {
      sessionId,
      changeId,
    } satisfies SystemFileChangeRequest),

  restoreFileChange: (
    sessionId: string,
    changeId: string
  ): Promise<Result<SystemRestoreFileChangeResult>> =>
    ipcRenderer.invoke(IpcChannel.System_RestoreFileChange, {
      sessionId,
      changeId,
    } satisfies SystemFileChangeRequest),

  refreshShellEnvironment: (): Promise<Result<SystemShellEnvironmentRefreshResult>> =>
    ipcRenderer.invoke(IpcChannel.System_RefreshShellEnvironment),

  installSystemTool: (
    request: SystemToolInstallRequest
  ): Promise<Result<SystemToolInstallResult>> =>
    ipcRenderer.invoke(IpcChannel.System_InstallTool, request),

  pickDirectory: (): Promise<Result<string | null>> =>
    ipcRenderer.invoke(IpcChannel.System_PickDirectory),

  rescanProjectDiscovery: (sessionId?: string): Promise<Result<SystemProjectRescanResult>> =>
    ipcRenderer.invoke(
      IpcChannel.System_RescanProjectDiscovery,
      sessionId ? ({ sessionId } satisfies SystemSessionRequest) : undefined
    ),

  addWorkspaceRoot: (sessionId: string, path: string): Promise<Result<SystemOverview>> =>
    ipcRenderer.invoke(IpcChannel.System_AddWorkspaceRoot, {
      sessionId,
      path,
    } satisfies SystemWorkspaceRootMutationRequest),

  removeWorkspaceRoot: (sessionId: string, path: string): Promise<Result<SystemOverview>> =>
    ipcRenderer.invoke(IpcChannel.System_RemoveWorkspaceRoot, {
      sessionId,
      path,
    } satisfies SystemWorkspaceRootMutationRequest),

  setActiveWorkspaceRoot: (sessionId: string, path: string): Promise<Result<SystemOverview>> =>
    ipcRenderer.invoke(IpcChannel.System_SetActiveWorkspaceRoot, {
      sessionId,
      path,
    } satisfies SystemWorkspaceRootMutationRequest),

  getWorkspaceGitSummary: (sessionId: string): Promise<Result<SystemWorkspaceGitSummary>> =>
    ipcRenderer.invoke(IpcChannel.System_GetWorkspaceGitSummary, {
      sessionId,
    } satisfies SystemSessionRequest),

  getWorkspaceGitSummaryAtPath: (
    sessionId: string,
    rootPath: string
  ): Promise<Result<SystemWorkspaceGitSummary>> =>
    ipcRenderer.invoke(IpcChannel.System_GetWorkspaceGitSummaryAtPath, {
      sessionId,
      rootPath,
    } satisfies SystemWorkspaceGitSummaryAtPathRequest),

  getWorkspaceGitSummaries: (
    sessionId: string
  ): Promise<Result<SystemWorkspaceGitSummariesResult>> =>
    ipcRenderer.invoke(IpcChannel.System_GetWorkspaceGitSummaries, {
      sessionId,
    } satisfies SystemSessionRequest),

  getWorkspaceGitDiff: (
    sessionId: string,
    options?: Omit<SystemWorkspaceGitDiffRequest, 'sessionId'>
  ): Promise<Result<SystemWorkspaceGitDiffResult>> =>
    ipcRenderer.invoke(IpcChannel.System_GetWorkspaceGitDiff, {
      sessionId,
      ...options,
    } satisfies SystemWorkspaceGitDiffRequest),

  getWorkspaceGitLog: (
    sessionId: string,
    options?: Omit<SystemWorkspaceGitLogRequest, 'sessionId'>
  ): Promise<Result<SystemWorkspaceGitLogResult>> =>
    ipcRenderer.invoke(IpcChannel.System_GetWorkspaceGitLog, {
      sessionId,
      ...options,
    } satisfies SystemWorkspaceGitLogRequest),

  generateWorkspaceGitCommitMessage: (
    sessionId: string,
    locale?: AppLocale,
    paths?: string[]
  ): Promise<Result<SystemWorkspaceGitCommitMessageResult>> =>
    ipcRenderer.invoke(IpcChannel.System_GenerateWorkspaceGitCommitMessage, {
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
    ipcRenderer.invoke(IpcChannel.System_CommitWorkspaceGitChanges, {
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
    ipcRenderer.invoke(IpcChannel.System_PerformWorkspaceGitFileAction, {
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
    ipcRenderer.invoke(IpcChannel.System_SwitchWorkspaceGitBranch, {
      sessionId,
      branch,
      create: options?.create,
      locale,
    } satisfies SystemWorkspaceGitSwitchBranchRequest),

  createWorkspaceGitBranch: (
    sessionId: string,
    branch: string
  ): Promise<Result<SystemWorkspaceGitCreateBranchResult>> =>
    ipcRenderer.invoke(IpcChannel.System_CreateWorkspaceGitBranch, {
      sessionId,
      branch,
    } satisfies SystemWorkspaceGitCreateBranchRequest),

  performWorkspaceGitAction: (
    sessionId: string,
    action: SystemWorkspaceGitActionRequest['action']
  ): Promise<Result<SystemWorkspaceGitActionResult>> =>
    ipcRenderer.invoke(IpcChannel.System_PerformWorkspaceGitAction, {
      sessionId,
      action,
    } satisfies SystemWorkspaceGitActionRequest),
}

contextBridge.exposeInMainWorld('api', api)
