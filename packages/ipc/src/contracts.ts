/**
 * IPC 通道契约的规范定义。
 *
 * `IpcChannel` 负责通道名；本文件负责每个通道的请求、响应和事件载荷结构。
 * 两者必须通过架构检查保持同步。
 */

import type { AppConfigMap, ConfigKeyValue } from '@velaros/core/constants/config'
import type { Result } from '@velaros/core/result'
import type {
  ActiveContextArtifact,
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceReport,
  AppOpenWorkbenchWindowRequest,
  AppResourcePluginCatalog,
  BackendLogNotificationEvent,
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserWorkspaceArtifactsOverview,
  ChatAbortRequest,
  ChatActiveContextRequest,
  ChatApplyActiveContextGovernanceRequest,
  ChatArchiveActiveContextRequest,
  ChatAssessActiveContextGovernanceRequest,
  ChatCompactContextRequest,
  ChatCompactContextResponse,
  ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexDiagnosticsRequest,
  ChatDevSessionUpsertEvent,
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatLoadSessionWorkspacePayloadRequest,
  ChatLoadWorkerThreadDetailRequest,
  ChatLoadWorkerThreadDetailResponse,
  ChatPersistSessionWorkspacePayloadsRequest,
  ChatSaveSessionStateRequest,
  ChatSendRequest,
  ChatSessionSearchRequest,
  ChatSessionSearchResponse,
  ChatSessionStateDiskEntry,
  ChatSessionWorkspacePayloadSnapshot,
  ChatStartupSessionStateResponse,
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotRequest,
  ChatTranslateThinkingRequest,
  ChatTranslateThinkingResponse,
  ChatWorkspaceCrewDebugSnapshotChangedEvent,
  ChatWorkspaceCrewDebugSnapshotRequest,
  ChatWorkspaceCrewEnvelopeRetryRequest,
  ChatWorkspaceCrewInstanceCancelRequest,
  ChatWorkspaceCrewPresenceSnapshotRequest,
  ChatWorkspaceCrewSessionClearRequest,
  ChatWorkspaceCrewSessionReconcileRequest,
  DevWorkbenchAbortRunRequest,
  DevWorkbenchAbortRunResult,
  DevWorkbenchAppendEventRequest,
  DevWorkbenchCreateRunRequest,
  DevWorkbenchEventRecord,
  DevWorkbenchLedgerChangedEvent,
  DevWorkbenchRunEventTail,
  DevWorkbenchRunEventTailRequest,
  DevWorkbenchRunRecord,
  DevWorkbenchSnapshot,
  DevWorkbenchSnapshotRequest,
  DevWorkbenchUpdateRunRequest,
  ExecutionAbortSubAgentWorkerRequest,
  ExecutionAbortSubAgentWorkerResult,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionRelaySubAgentGuidanceRequest,
  ExecutionRelaySubAgentGuidanceResult,
  ExecutionResolveConfirmationRequest,
  GeneratedScheduleRule,
  GenerateScheduleRuleInput,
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
  ScheduledTask,
  ScheduledTaskCreateInput,
  ScheduledTaskRun,
  ScheduledTaskRunTranscript,
  ScheduledTasksChangedEvent,
  ScheduledTaskUpdateInput,
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemBackgroundTasksChangedEvent,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemBrowserPageNavigationRequest,
  SystemBrowserPagePresentationRequest,
  SystemBrowserRecipeSkeletonPreviewRequest,
  SystemBrowserSaveRecipeStepRequest,
  SystemBrowserSaveRecipeStepResult,
  SystemBrowserScreenshotRequest,
  SystemBrowserSiteChangedEvent,
  SystemBrowserSiteRequest,
  SystemBrowserWorkspaceArtifactsRequest,
  SystemCaptureWorkspaceCheckpointRequest,
  SystemCaptureWorkspaceCheckpointResult,
  SystemDefaultEditorOption,
  SystemDeleteWorkspaceCheckpointRequest,
  SystemDiffWorkspaceCheckpointRequest,
  SystemDiffWorkspaceCheckpointResult,
  SystemExternalBrowserPageLaunchRequest,
  SystemFileChangePreviewResult,
  SystemFileChangeRequest,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemLocalAttachmentFileWriteRequest,
  SystemLocalAttachmentFileWriteResult,
  SystemOpenPathResult,
  SystemOverview,
  SystemPathActionRequest,
  SystemProjectRescanResult,
  SystemRelaunchAppRequest,
  SystemRestoreFileChangeResult,
  SystemRestoreWorkspaceCheckpointRequest,
  SystemRestoreWorkspaceCheckpointResult,
  SystemRevealPathResult,
  SystemRollbackFileChangeResult,
  SystemSafetyAlertActionRequest,
  SystemSafetyAlertActionResult,
  SystemSafetyAlertEvent,
  SystemSafetyChatMessageRequest,
  SystemSafetyChatMessageResult,
  SystemSafetyEvaluationRequest,
  SystemSafetyEvaluationResult,
  SystemSessionBackgroundTasksTerminateRequest,
  SystemSessionBackgroundTasksTerminateResult,
  SystemSessionRequest,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemWindowScreenshotResult,
  SystemWorkspaceFilesChangedEvent,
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
  SystemWorkspaceGitLineStatsSnapshot,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummariesResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSummaryAtPathRequest,
  SystemWorkspaceGitSwitchBranchRequest,
  SystemWorkspaceGitSwitchBranchResult,
  SystemWorkspaceRootMutationRequest,
  SystemWorkspaceRootsChangedEvent,
  ToolOverview,
  ValidateProviderRuntimeRequest,
  WorkbenchCreateEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchDeleteEntryResult,
  WorkbenchEntryMutationResult,
  WorkbenchGetCodeGraphRequest,
  WorkbenchGetCodeGraphResult,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchLanguageServiceCompletionResult,
  WorkbenchLanguageServiceDefinitionResult,
  WorkbenchLanguageServiceDiagnosticsResult,
  WorkbenchLanguageServiceDocumentHighlightsResult,
  WorkbenchLanguageServiceDocumentSymbolsResult,
  WorkbenchLanguageServiceFormatResult,
  WorkbenchLanguageServiceHoverQueryResult,
  WorkbenchLanguageServicePositionRequest,
  WorkbenchLanguageServiceReferencesResult,
  WorkbenchLanguageServiceRenameRequest,
  WorkbenchLanguageServiceRenameResult,
  WorkbenchLanguageServiceRequest,
  WorkbenchLanguageServiceResolveResult,
  WorkbenchLanguageServiceSignatureHelpQueryResult,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchMoveEntryRequest,
  WorkbenchMoveEntryResult,
  WorkbenchProjectAiIndexStatus,
  WorkbenchProjectAiIndexStatusChangedEvent,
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
  WorkbenchSearchContentRequest,
  WorkbenchSearchContentResult,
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

import type { IpcChannel } from './channels'

export interface IpcRequestContract<Req, Res> {
  request: Req
  response: Res
}

export interface IpcEventContract<Payload> {
  payload: Payload
}

export interface DevWorkbenchInitSessionBranchRequest {
  workspaceRoot: string
  sessionId: string
}

export interface SystemWorktreeStatusRequest {
  workspaceRoot: string
  sessionId: string
}

export interface SystemDeleteWorktreeRequest extends SystemWorktreeStatusRequest {
  force: boolean
}

export type IpcRequestContracts = {
  [IpcChannel.App_GetVersion]: IpcRequestContract<void, string>
  [IpcChannel.App_OpenChatWindow]: IpcRequestContract<void, void>
  [IpcChannel.App_OpenWorkbenchWindow]: IpcRequestContract<
    AppOpenWorkbenchWindowRequest | undefined,
    void
  >
  [IpcChannel.App_GetLightOpenFiles]: IpcRequestContract<void, string[]>

  [IpcChannel.Chat_Send]: IpcRequestContract<ChatSendRequest, void>
  [IpcChannel.Chat_Abort]: IpcRequestContract<ChatAbortRequest, void>
  [IpcChannel.Chat_TranslateThinking]: IpcRequestContract<
    ChatTranslateThinkingRequest,
    Result<ChatTranslateThinkingResponse>
  >
  [IpcChannel.Chat_CompactContext]: IpcRequestContract<
    ChatCompactContextRequest,
    Result<ChatCompactContextResponse>
  >
  [IpcChannel.Chat_GetStreamSnapshots]: IpcRequestContract<
    ChatStreamSnapshotRequest | undefined,
    ChatStreamSnapshot[]
  >
  [IpcChannel.Chat_PersistSessionWorkspacePayloads]: IpcRequestContract<
    ChatPersistSessionWorkspacePayloadsRequest,
    Result<void>
  >
  [IpcChannel.Chat_PersistSessionWorkspacePayloadsSync]: IpcRequestContract<
    ChatPersistSessionWorkspacePayloadsRequest,
    void
  >
  [IpcChannel.Chat_LoadSessionWorkspacePayloads]: IpcRequestContract<
    ChatLoadSessionWorkspacePayloadRequest,
    Result<ChatSessionWorkspacePayloadSnapshot>
  >
  [IpcChannel.Chat_GetContextRetrievalIndexDiagnostics]: IpcRequestContract<
    ChatContextRetrievalIndexDiagnosticsRequest,
    Result<Nullable<ChatContextRetrievalIndexDiagnostics>>
  >
  [IpcChannel.Chat_GetWorkspaceCrewPresenceSnapshot]: IpcRequestContract<
    ChatWorkspaceCrewPresenceSnapshotRequest,
    Result<Nullable<Record<string, unknown>>>
  >
  [IpcChannel.Chat_GetWorkspaceCrewDebugSnapshot]: IpcRequestContract<
    ChatWorkspaceCrewDebugSnapshotRequest,
    Result<Nullable<Record<string, unknown>>>
  >
  [IpcChannel.Chat_CancelWorkspaceCrewInstance]: IpcRequestContract<
    ChatWorkspaceCrewInstanceCancelRequest,
    Result<Array<Record<string, unknown>>>
  >
  [IpcChannel.Chat_RetryWorkspaceCrewEnvelope]: IpcRequestContract<
    ChatWorkspaceCrewEnvelopeRetryRequest,
    Result<Record<string, unknown>>
  >
  [IpcChannel.Chat_ReconcileWorkspaceCrewSession]: IpcRequestContract<
    ChatWorkspaceCrewSessionReconcileRequest,
    Result<Array<Record<string, unknown>>>
  >
  [IpcChannel.Chat_ClearWorkspaceCrewSession]: IpcRequestContract<
    ChatWorkspaceCrewSessionClearRequest,
    Result<Array<Record<string, unknown>>>
  >
  [IpcChannel.Chat_SaveSessionState]: IpcRequestContract<ChatSaveSessionStateRequest, Result<void>>
  [IpcChannel.Chat_SaveSessionStateSync]: IpcRequestContract<ChatSaveSessionStateRequest, void>
  [IpcChannel.Chat_LoadAllSessionStates]: IpcRequestContract<
    void,
    Result<ChatSessionStateDiskEntry[]>
  >
  [IpcChannel.Chat_LoadStartupSessionState]: IpcRequestContract<
    void,
    Result<ChatStartupSessionStateResponse>
  >
  [IpcChannel.Chat_SearchSessions]: IpcRequestContract<
    ChatSessionSearchRequest,
    Result<ChatSessionSearchResponse>
  >
  [IpcChannel.Chat_LoadOlderMessages]: IpcRequestContract<
    ChatLoadOlderMessagesRequest,
    Result<ChatLoadOlderMessagesResponse>
  >
  [IpcChannel.Chat_LoadWorkerThreadDetail]: IpcRequestContract<
    ChatLoadWorkerThreadDetailRequest,
    Result<ChatLoadWorkerThreadDetailResponse>
  >
  [IpcChannel.Chat_ListActiveContext]: IpcRequestContract<
    ChatActiveContextRequest,
    Result<ActiveContextArtifact[]>
  >
  [IpcChannel.Chat_AssessActiveContextGovernance]: IpcRequestContract<
    ChatAssessActiveContextGovernanceRequest,
    Result<ActiveContextGovernanceReport>
  >
  [IpcChannel.Chat_ApplyActiveContextGovernance]: IpcRequestContract<
    ChatApplyActiveContextGovernanceRequest,
    Result<ActiveContextGovernanceApplyResult>
  >
  [IpcChannel.Chat_ArchiveActiveContext]: IpcRequestContract<
    ChatArchiveActiveContextRequest,
    Result<ActiveContextArtifact[]>
  >

  [IpcChannel.Execution_ProvideInput]: IpcRequestContract<ExecutionProvideInputRequest, void>
  [IpcChannel.Execution_ProvideGuidance]: IpcRequestContract<ExecutionProvideGuidanceRequest, void>
  [IpcChannel.Execution_ResolveConfirmation]: IpcRequestContract<
    ExecutionResolveConfirmationRequest,
    void
  >
  [IpcChannel.Execution_HasPendingInteraction]: IpcRequestContract<
    ExecutionHasPendingInteractionRequest,
    Result<ExecutionHasPendingInteractionResult>
  >
  [IpcChannel.Execution_AbortSubAgentWorker]: IpcRequestContract<
    ExecutionAbortSubAgentWorkerRequest,
    Result<ExecutionAbortSubAgentWorkerResult>
  >
  [IpcChannel.Execution_RelaySubAgentGuidance]: IpcRequestContract<
    ExecutionRelaySubAgentGuidanceRequest,
    Result<ExecutionRelaySubAgentGuidanceResult>
  >

  [IpcChannel.DevWorkbench_CreateRun]: IpcRequestContract<
    DevWorkbenchCreateRunRequest,
    Result<DevWorkbenchRunRecord>
  >
  [IpcChannel.DevWorkbench_GetSnapshot]: IpcRequestContract<
    DevWorkbenchSnapshotRequest,
    Result<DevWorkbenchSnapshot>
  >
  [IpcChannel.DevWorkbench_GetRunEventTail]: IpcRequestContract<
    DevWorkbenchRunEventTailRequest,
    Result<DevWorkbenchRunEventTail>
  >
  [IpcChannel.DevWorkbench_AbortRun]: IpcRequestContract<
    DevWorkbenchAbortRunRequest,
    Result<DevWorkbenchAbortRunResult>
  >
  [IpcChannel.DevWorkbench_AppendEvent]: IpcRequestContract<
    DevWorkbenchAppendEventRequest,
    Result<DevWorkbenchEventRecord>
  >
  [IpcChannel.DevWorkbench_UpdateRun]: IpcRequestContract<
    DevWorkbenchUpdateRunRequest,
    Result<DevWorkbenchRunRecord>
  >
  [IpcChannel.DevWorkbench_InitSessionBranch]: IpcRequestContract<
    DevWorkbenchInitSessionBranchRequest,
    Result<void>
  >

  [IpcChannel.Config_Get]: IpcRequestContract<ConfigKeyValue, Result<AppConfigMap[ConfigKeyValue]>>
  [IpcChannel.Config_Set]: IpcRequestContract<
    [key: ConfigKeyValue, value: AppConfigMap[ConfigKeyValue]],
    Result<void>
  >

  [IpcChannel.Memory_Upsert]: IpcRequestContract<MemoryUpsertInput, Result<MemoryRecord>>
  [IpcChannel.Memory_ApproveCandidate]: IpcRequestContract<string, Result<MemoryRecord>>
  [IpcChannel.Memory_CreateFromChatQa]: IpcRequestContract<
    MemoryCreateFromChatQaInput,
    Result<MemoryCreateFromChatQaResult>
  >
  [IpcChannel.Memory_CreateFromChatQaBackground]: IpcRequestContract<
    MemoryCreateFromChatQaInput,
    Result<MemoryCreateFromChatQaBackgroundResult>
  >
  [IpcChannel.Memory_DeleteAfterCheckpoint]: IpcRequestContract<
    MemoryDeleteAfterCheckpointInput,
    Result<MemoryDeleteAfterCheckpointResult>
  >
  [IpcChannel.Memory_Get]: IpcRequestContract<string, Result<MemoryRecord>>
  [IpcChannel.Memory_List]: IpcRequestContract<
    MemoryListOptions | undefined,
    Result<MemoryRecord[]>
  >
  [IpcChannel.Memory_Search]: IpcRequestContract<
    [query: string, options?: MemorySearchOptions],
    Result<MemorySearchResult[]>
  >
  [IpcChannel.Memory_SetArchived]: IpcRequestContract<
    [id: string, archived: boolean],
    Result<MemoryRecord>
  >
  [IpcChannel.Memory_Delete]: IpcRequestContract<string, Result<void>>
  [IpcChannel.Memory_GetDiagnostics]: IpcRequestContract<void, Result<MemoryDiagnostics>>
  [IpcChannel.Memory_Reindex]: IpcRequestContract<
    MemoryReindexOptions | undefined,
    Result<MemoryReindexResult>
  >
  [IpcChannel.Memory_Optimize]: IpcRequestContract<void, Result<MemoryOptimizeResult>>

  [IpcChannel.Scheduler_ListTasks]: IpcRequestContract<void, Result<ScheduledTask[]>>
  [IpcChannel.Scheduler_GetTask]: IpcRequestContract<string, Result<ScheduledTask>>
  [IpcChannel.Scheduler_CreateTask]: IpcRequestContract<
    ScheduledTaskCreateInput,
    Result<ScheduledTask>
  >
  [IpcChannel.Scheduler_UpdateTask]: IpcRequestContract<
    ScheduledTaskUpdateInput,
    Result<ScheduledTask>
  >
  [IpcChannel.Scheduler_DeleteTask]: IpcRequestContract<string, Result<void>>
  [IpcChannel.Scheduler_RunNow]: IpcRequestContract<string, Result<ScheduledTaskRun>>
  [IpcChannel.Scheduler_ListRuns]: IpcRequestContract<
    [taskId: string, limit?: number],
    Result<ScheduledTaskRun[]>
  >
  [IpcChannel.Scheduler_LoadRunTranscript]: IpcRequestContract<
    string,
    Result<Nullable<ScheduledTaskRunTranscript>>
  >
  [IpcChannel.Scheduler_GenerateRule]: IpcRequestContract<
    GenerateScheduleRuleInput,
    Result<GeneratedScheduleRule>
  >

  [IpcChannel.Knowledge_GetDiagnostics]: IpcRequestContract<void, Result<KnowledgeDiagnostics>>
  [IpcChannel.Knowledge_Reindex]: IpcRequestContract<
    KnowledgeReindexOptions | undefined,
    Result<KnowledgeReindexResult>
  >
  [IpcChannel.Knowledge_SyncWorkspace]: IpcRequestContract<
    [workspaceRoot: string, options?: KnowledgeWorkspaceSyncOptions],
    Result<KnowledgeWorkspaceSyncResult>
  >

  [IpcChannel.Tool_GetOverview]: IpcRequestContract<void, Result<ToolOverview>>

  [IpcChannel.Model_ListProviderModels]: IpcRequestContract<
    ListProviderModelsRequest,
    Result<ProviderModelCatalog>
  >
  [IpcChannel.Model_ValidateProviderRuntime]: IpcRequestContract<
    ValidateProviderRuntimeRequest,
    Result<{ ok: boolean; message: Nullable<string> }>
  >

  [IpcChannel.Workbench_ListDirectory]: IpcRequestContract<
    WorkbenchListDirectoryRequest,
    Result<WorkbenchListDirectoryResult>
  >
  [IpcChannel.Workbench_ReadFile]: IpcRequestContract<
    WorkbenchReadFileRequest,
    Result<WorkbenchReadFileResult>
  >
  [IpcChannel.Workbench_IndexProject]: IpcRequestContract<
    WorkbenchIndexProjectRequest,
    Result<WorkbenchIndexProjectResult>
  >
  [IpcChannel.Workbench_StartProjectAiIndex]: IpcRequestContract<
    WorkbenchStartProjectAiIndexRequest,
    Result<WorkbenchStartProjectAiIndexResult>
  >
  [IpcChannel.Workbench_GetProjectAiIndexStatus]: IpcRequestContract<
    WorkbenchProjectAiIndexStatusRequest,
    Result<WorkbenchProjectAiIndexStatus>
  >
  [IpcChannel.Workbench_GetProjectAiRules]: IpcRequestContract<
    WorkbenchProjectAiRulesRequest,
    Result<WorkbenchProjectAiRulesResult>
  >
  [IpcChannel.Workbench_GetCodeGraph]: IpcRequestContract<
    WorkbenchGetCodeGraphRequest,
    Result<WorkbenchGetCodeGraphResult>
  >
  [IpcChannel.Workbench_SaveFile]: IpcRequestContract<
    WorkbenchSaveFileRequest,
    Result<WorkbenchSaveFileResult>
  >
  [IpcChannel.Workbench_SaveFileSync]: IpcRequestContract<
    WorkbenchSaveFileRequest,
    Result<WorkbenchSaveFileResult>
  >
  [IpcChannel.Workbench_CreateEntry]: IpcRequestContract<
    WorkbenchCreateEntryRequest,
    Result<WorkbenchEntryMutationResult>
  >
  [IpcChannel.Workbench_RenameEntry]: IpcRequestContract<
    WorkbenchRenameEntryRequest,
    Result<WorkbenchEntryMutationResult>
  >
  [IpcChannel.Workbench_MoveEntry]: IpcRequestContract<
    WorkbenchMoveEntryRequest,
    Result<WorkbenchMoveEntryResult>
  >
  [IpcChannel.Workbench_DeleteEntry]: IpcRequestContract<
    WorkbenchDeleteEntryRequest,
    Result<WorkbenchDeleteEntryResult>
  >
  [IpcChannel.Workbench_SearchEntries]: IpcRequestContract<
    WorkbenchSearchEntriesRequest,
    Result<WorkbenchSearchEntriesResult>
  >
  [IpcChannel.Workbench_SearchContent]: IpcRequestContract<
    WorkbenchSearchContentRequest,
    Result<WorkbenchSearchContentResult>
  >
  [IpcChannel.Workbench_ResolveLanguageService]: IpcRequestContract<
    WorkbenchLanguageServiceRequest,
    Result<WorkbenchLanguageServiceResolveResult>
  >
  [IpcChannel.Workbench_GetLanguageServiceDefinition]: IpcRequestContract<
    WorkbenchLanguageServicePositionRequest,
    Result<WorkbenchLanguageServiceDefinitionResult>
  >
  [IpcChannel.Workbench_GetLanguageServiceCompletions]: IpcRequestContract<
    WorkbenchLanguageServicePositionRequest,
    Result<WorkbenchLanguageServiceCompletionResult>
  >
  [IpcChannel.Workbench_GetLanguageServiceDiagnostics]: IpcRequestContract<
    WorkbenchLanguageServiceRequest,
    Result<WorkbenchLanguageServiceDiagnosticsResult>
  >
  [IpcChannel.Workbench_GetLanguageServiceRename]: IpcRequestContract<
    WorkbenchLanguageServiceRenameRequest,
    Result<WorkbenchLanguageServiceRenameResult>
  >
  [IpcChannel.Workbench_GetLanguageServiceHover]: IpcRequestContract<
    WorkbenchLanguageServicePositionRequest,
    Result<WorkbenchLanguageServiceHoverQueryResult>
  >
  [IpcChannel.Workbench_GetLanguageServiceReferences]: IpcRequestContract<
    WorkbenchLanguageServicePositionRequest,
    Result<WorkbenchLanguageServiceReferencesResult>
  >
  [IpcChannel.Workbench_GetLanguageServiceSignatureHelp]: IpcRequestContract<
    WorkbenchLanguageServicePositionRequest,
    Result<WorkbenchLanguageServiceSignatureHelpQueryResult>
  >
  [IpcChannel.Workbench_GetLanguageServiceFormat]: IpcRequestContract<
    WorkbenchLanguageServiceRequest,
    Result<WorkbenchLanguageServiceFormatResult>
  >
  [IpcChannel.Workbench_GetLanguageServiceDocumentSymbols]: IpcRequestContract<
    WorkbenchLanguageServiceRequest,
    Result<WorkbenchLanguageServiceDocumentSymbolsResult>
  >
  [IpcChannel.Workbench_GetLanguageServiceDocumentHighlights]: IpcRequestContract<
    WorkbenchLanguageServicePositionRequest,
    Result<WorkbenchLanguageServiceDocumentHighlightsResult>
  >
  [IpcChannel.Workbench_RunCommand]: IpcRequestContract<
    WorkbenchRunCommandRequest,
    Result<WorkbenchRunCommandResult>
  >
  [IpcChannel.Workbench_StartTerminalSession]: IpcRequestContract<
    WorkbenchTerminalStartRequest,
    Result<WorkbenchTerminalStartResult>
  >
  [IpcChannel.Workbench_WriteTerminalInput]: IpcRequestContract<
    WorkbenchTerminalInputRequest,
    Result<void>
  >
  [IpcChannel.Workbench_StopTerminalSession]: IpcRequestContract<
    WorkbenchTerminalStopRequest,
    Result<void>
  >
  [IpcChannel.Workbench_ReportAgentWorkspaceSignals]: IpcRequestContract<
    WorkbenchReportAgentWorkspaceSignalsRequest,
    Result<void>
  >

  [IpcChannel.System_GetOverview]: IpcRequestContract<SystemSessionRequest, Result<SystemOverview>>
  [IpcChannel.System_ListAppResourcePlugins]: IpcRequestContract<
    void,
    Result<AppResourcePluginCatalog>
  >
  [IpcChannel.System_ListDefaultEditors]: IpcRequestContract<
    void,
    Result<SystemDefaultEditorOption[]>
  >
  [IpcChannel.System_GetBrowserWorkspaceArtifacts]: IpcRequestContract<
    SystemBrowserWorkspaceArtifactsRequest,
    Result<BrowserWorkspaceArtifactsOverview>
  >
  [IpcChannel.System_GetBrowserRecipeSkeletonPreview]: IpcRequestContract<
    SystemBrowserRecipeSkeletonPreviewRequest,
    Result<BrowserRecipeSkeletonPreview>
  >
  [IpcChannel.System_SaveBrowserRecipeStepFromSelection]: IpcRequestContract<
    SystemBrowserSaveRecipeStepRequest,
    Result<SystemBrowserSaveRecipeStepResult>
  >
  [IpcChannel.System_AttachBrowserPage]: IpcRequestContract<
    SystemBrowserPagePresentationRequest,
    Result<BrowserPageWindowState>
  >
  [IpcChannel.System_LaunchExternalBrowserPage]: IpcRequestContract<
    SystemExternalBrowserPageLaunchRequest,
    Result<BrowserPageWindowState>
  >
  [IpcChannel.System_DetachBrowserPage]: IpcRequestContract<
    SystemSessionRequest,
    Result<BrowserPageWindowState>
  >
  [IpcChannel.System_NavigateBrowserPage]: IpcRequestContract<
    SystemBrowserPageNavigationRequest,
    Result<BrowserPageNavigationResult>
  >
  [IpcChannel.System_EnterBrowserSite]: IpcRequestContract<
    SystemBrowserSiteRequest,
    Result<SystemOverview>
  >
  [IpcChannel.System_CaptureBrowserPageScreenshot]: IpcRequestContract<
    SystemBrowserScreenshotRequest,
    Result<BrowserScreenshotArtifact>
  >
  [IpcChannel.System_LeaveBrowserSite]: IpcRequestContract<
    SystemSessionRequest,
    Result<SystemOverview>
  >
  [IpcChannel.System_GetDevelopmentWorkspaceRoot]: IpcRequestContract<
    void,
    Result<Nullable<string>>
  >
  [IpcChannel.System_CaptureWindow]: IpcRequestContract<void, Result<SystemWindowScreenshotResult>>
  [IpcChannel.System_RelaunchApp]: IpcRequestContract<
    SystemRelaunchAppRequest | undefined,
    Result<void>
  >
  [IpcChannel.System_OpenMicrophoneSettings]: IpcRequestContract<void, Result<void>>
  [IpcChannel.System_ReadLocalAttachmentFile]: IpcRequestContract<
    SystemLocalAttachmentFileRequest,
    Result<SystemLocalAttachmentFileResult>
  >
  [IpcChannel.System_WriteLocalAttachmentFile]: IpcRequestContract<
    SystemLocalAttachmentFileWriteRequest,
    Result<SystemLocalAttachmentFileWriteResult>
  >
  [IpcChannel.System_OpenPath]: IpcRequestContract<
    SystemPathActionRequest,
    Result<SystemOpenPathResult>
  >
  [IpcChannel.System_RevealPath]: IpcRequestContract<
    SystemPathActionRequest,
    Result<SystemRevealPathResult>
  >
  [IpcChannel.System_GetFileChangePreview]: IpcRequestContract<
    SystemFileChangeRequest,
    Result<SystemFileChangePreviewResult>
  >
  [IpcChannel.System_RollbackFileChange]: IpcRequestContract<
    SystemFileChangeRequest,
    Result<SystemRollbackFileChangeResult>
  >
  [IpcChannel.System_RestoreFileChange]: IpcRequestContract<
    SystemFileChangeRequest,
    Result<SystemRestoreFileChangeResult>
  >
  [IpcChannel.System_CaptureWorkspaceCheckpoint]: IpcRequestContract<
    SystemCaptureWorkspaceCheckpointRequest,
    Result<SystemCaptureWorkspaceCheckpointResult>
  >
  [IpcChannel.System_RestoreWorkspaceCheckpoint]: IpcRequestContract<
    SystemRestoreWorkspaceCheckpointRequest,
    Result<SystemRestoreWorkspaceCheckpointResult>
  >
  [IpcChannel.System_DiffWorkspaceCheckpoint]: IpcRequestContract<
    SystemDiffWorkspaceCheckpointRequest,
    Result<SystemDiffWorkspaceCheckpointResult>
  >
  [IpcChannel.System_DeleteWorkspaceCheckpoint]: IpcRequestContract<
    SystemDeleteWorkspaceCheckpointRequest,
    Result<void>
  >
  [IpcChannel.System_RefreshShellEnvironment]: IpcRequestContract<
    void,
    Result<SystemShellEnvironmentRefreshResult>
  >
  [IpcChannel.System_InstallTool]: IpcRequestContract<
    SystemToolInstallRequest,
    Result<SystemToolInstallResult>
  >
  [IpcChannel.System_PickDirectory]: IpcRequestContract<void, Result<Nullable<string>>>
  [IpcChannel.System_RescanProjectDiscovery]: IpcRequestContract<
    SystemSessionRequest | undefined,
    Result<SystemProjectRescanResult>
  >
  [IpcChannel.System_DeleteSession]: IpcRequestContract<SystemSessionRequest, Result<void>>
  [IpcChannel.System_ListBackgroundTasks]: IpcRequestContract<
    SystemBackgroundTaskQueryOptions,
    Result<SystemBackgroundTaskRecord[]>
  >
  [IpcChannel.System_ListAllBackgroundTasks]: IpcRequestContract<
    { onlyRunning?: boolean; limit?: number } | undefined,
    Result<SystemBackgroundTaskRecord[]>
  >
  [IpcChannel.System_EvaluateSafety]: IpcRequestContract<
    SystemSafetyEvaluationRequest,
    Result<SystemSafetyEvaluationResult>
  >
  [IpcChannel.System_ApplySafetyAction]: IpcRequestContract<
    SystemSafetyAlertActionRequest,
    Result<SystemSafetyAlertActionResult>
  >
  [IpcChannel.System_SendSafetyChatMessage]: IpcRequestContract<
    SystemSafetyChatMessageRequest,
    Result<SystemSafetyChatMessageResult>
  >
  [IpcChannel.System_TerminateBackgroundTask]: IpcRequestContract<
    SystemBackgroundTaskTerminateRequest,
    Result<SystemBackgroundTaskTerminateResult>
  >
  [IpcChannel.System_TerminateSessionBackgroundTasks]: IpcRequestContract<
    SystemSessionBackgroundTasksTerminateRequest,
    Result<SystemSessionBackgroundTasksTerminateResult>
  >
  [IpcChannel.System_GetWorktreeStatus]: IpcRequestContract<
    SystemWorktreeStatusRequest,
    Result<{ exists: boolean; merged: boolean }>
  >
  [IpcChannel.System_DeleteWorktree]: IpcRequestContract<SystemDeleteWorktreeRequest, Result<void>>
  [IpcChannel.System_AddWorkspaceRoot]: IpcRequestContract<
    SystemWorkspaceRootMutationRequest,
    Result<SystemOverview>
  >
  [IpcChannel.System_RemoveWorkspaceRoot]: IpcRequestContract<
    SystemWorkspaceRootMutationRequest,
    Result<SystemOverview>
  >
  [IpcChannel.System_SetActiveWorkspaceRoot]: IpcRequestContract<
    SystemWorkspaceRootMutationRequest,
    Result<SystemOverview>
  >
  [IpcChannel.System_SetSystemWorkspaceActive]: IpcRequestContract<
    SystemSessionRequest,
    Result<SystemOverview>
  >
  [IpcChannel.System_GetWorkspaceGitSummary]: IpcRequestContract<
    SystemSessionRequest,
    Result<SystemWorkspaceGitSummary>
  >
  [IpcChannel.System_GetWorkspaceGitSummaryAtPath]: IpcRequestContract<
    SystemWorkspaceGitSummaryAtPathRequest,
    Result<SystemWorkspaceGitSummary>
  >
  [IpcChannel.System_GetWorkspaceGitSummaries]: IpcRequestContract<
    SystemSessionRequest,
    Result<SystemWorkspaceGitSummariesResult>
  >
  [IpcChannel.System_GetWorkspaceGitLineStats]: IpcRequestContract<
    SystemSessionRequest,
    Result<SystemWorkspaceGitLineStatsSnapshot>
  >
  [IpcChannel.System_GetWorkspaceGitDiff]: IpcRequestContract<
    SystemWorkspaceGitDiffRequest,
    Result<SystemWorkspaceGitDiffResult>
  >
  [IpcChannel.System_GetWorkspaceGitLog]: IpcRequestContract<
    SystemWorkspaceGitLogRequest,
    Result<SystemWorkspaceGitLogResult>
  >
  [IpcChannel.System_GenerateWorkspaceGitCommitMessage]: IpcRequestContract<
    SystemWorkspaceGitCommitMessageRequest,
    Result<SystemWorkspaceGitCommitMessageResult>
  >
  [IpcChannel.System_CommitWorkspaceGitChanges]: IpcRequestContract<
    SystemWorkspaceGitCommitRequest,
    Result<SystemWorkspaceGitCommitResult>
  >
  [IpcChannel.System_PerformWorkspaceGitFileAction]: IpcRequestContract<
    SystemWorkspaceGitFileActionRequest,
    Result<SystemWorkspaceGitFileActionResult>
  >
  [IpcChannel.System_CreateWorkspaceGitBranch]: IpcRequestContract<
    SystemWorkspaceGitCreateBranchRequest,
    Result<SystemWorkspaceGitCreateBranchResult>
  >
  [IpcChannel.System_SwitchWorkspaceGitBranch]: IpcRequestContract<
    SystemWorkspaceGitSwitchBranchRequest,
    Result<SystemWorkspaceGitSwitchBranchResult>
  >
  [IpcChannel.System_PerformWorkspaceGitAction]: IpcRequestContract<
    SystemWorkspaceGitActionRequest,
    Result<SystemWorkspaceGitActionResult>
  >
}

export type IpcEventContracts = {
  [IpcChannel.App_LightOpenFile]: IpcEventContract<string>
  [IpcChannel.App_BackendLogNotification]: IpcEventContract<BackendLogNotificationEvent>
  [IpcChannel.Chat_StreamDelta]: IpcEventContract<ChatStreamDeltaEnvelope>
  [IpcChannel.Chat_StreamEvent]: IpcEventContract<ChatStreamEventEnvelope>
  [IpcChannel.Chat_DevSessionUpsert]: IpcEventContract<ChatDevSessionUpsertEvent>
  [IpcChannel.Chat_WorkspaceCrewDebugSnapshotChanged]: IpcEventContract<ChatWorkspaceCrewDebugSnapshotChangedEvent>
  [IpcChannel.DevWorkbench_LedgerChanged]: IpcEventContract<DevWorkbenchLedgerChangedEvent>
  [IpcChannel.Memory_BackgroundJobFinished]: IpcEventContract<MemoryBackgroundJobFinishedEvent>
  [IpcChannel.Scheduler_TasksChanged]: IpcEventContract<ScheduledTasksChangedEvent>
  [IpcChannel.Workbench_RunCommandOutput]: IpcEventContract<WorkbenchRunCommandOutputEvent>
  [IpcChannel.Workbench_TerminalOutput]: IpcEventContract<WorkbenchTerminalOutputEvent>
  [IpcChannel.Workbench_ProjectAiIndexStatusChanged]: IpcEventContract<WorkbenchProjectAiIndexStatusChangedEvent>
  [IpcChannel.System_BrowserSiteChanged]: IpcEventContract<SystemBrowserSiteChangedEvent>
  [IpcChannel.System_WorkspaceRootsChanged]: IpcEventContract<SystemWorkspaceRootsChangedEvent>
  [IpcChannel.System_WorkspaceFilesChanged]: IpcEventContract<SystemWorkspaceFilesChangedEvent>
  [IpcChannel.System_BackgroundTasksChanged]: IpcEventContract<SystemBackgroundTasksChangedEvent>
  [IpcChannel.System_SafetyAlert]: IpcEventContract<SystemSafetyAlertEvent>
}

export type IpcChannelContracts = IpcRequestContracts & IpcEventContracts
export type IpcRequestChannel = keyof IpcRequestContracts & string
export type IpcEventChannel = keyof IpcEventContracts & string
export type IpcRequest<C extends IpcRequestChannel> = IpcRequestContracts[C]['request']
export type IpcResponse<C extends IpcRequestChannel> = IpcRequestContracts[C]['response']
export type IpcEventPayload<C extends IpcEventChannel> = IpcEventContracts[C]['payload']
export type IpcRequestArgs<C extends IpcRequestChannel> = [IpcRequest<C>] extends [void]
  ? []
  : undefined extends IpcRequest<C>
    ? [] | [IpcRequest<C>]
    : IpcRequest<C> extends readonly any[]
      ? IpcRequest<C>
      : [IpcRequest<C>]

export type IpcToolkitHandleEvents = {
  [C in IpcRequestChannel]: (...args: IpcRequestArgs<C>) => IpcResponse<C>
}

export type IpcToolkitListenEvents = {
  [C in IpcRequestChannel]: IpcRequestArgs<C>
}

export type IpcToolkitMainEvents = IpcToolkitHandleEvents | IpcToolkitListenEvents

export type IpcToolkitRendererEvents = {
  [C in IpcEventChannel]: [payload: IpcEventPayload<C>]
}

/** 兼容旧类型引用的别名。 */
export type IpcContract<Req, Res> = IpcRequestContract<Req, Res>
export type IpcContracts = IpcRequestContracts
