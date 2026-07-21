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
  AppLocale,
  AppOpenFileHistoryWindowRequest,
  AppOpenWorkbenchWindowRequest,
  AppResourcePluginCatalog,
  AppResourcePluginId,
  BackendLogNotificationEvent,
  BrowserPageNavigationResult,
  BrowserPagePreviewFrame,
  BrowserPagePreviewStreamEvent,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserUserScriptMutationResult,
  BrowserViewportResult,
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
  ChatFolderRegistrySnapshot,
  ChatGenerateSuggestionsRequest,
  ChatGenerateSuggestionsResponse,
  ChatGetGoalLifecycleRequest,
  ChatGetGoalLifecycleResponse,
  ChatHookArmHandoffEvent,
  ChatHookBridgePingEvent,
  ChatHookCompactSessionEvent,
  ChatHookFocusSessionEvent,
  ChatHookProvideGuidanceEvent,
  ChatHookResolveConfirmationEvent,
  ChatHookResolveHandoffEvent,
  ChatHookSendTaskEvent,
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatLoadSessionWorkspacePayloadRequest,
  ChatLoadWorkerThreadDetailRequest,
  ChatLoadWorkerThreadDetailResponse,
  ChatPersistSessionWorkspacePayloadsRequest,
  ChatSaveFolderRegistryRequest,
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
  ChatSummarizeForHandoffRequest,
  ChatSummarizeForHandoffResponse,
  ChatTranslateThinkingRequest,
  ChatTranslateThinkingResponse,
  ChatTurnContextChangedEvent,
  ChatTurnContextPeekRequest,
  ChatUpdateGoalLifecycleRequest,
  ChatUpdateGoalLifecycleResponse,
  ChatWorkspaceCrewBrowserPreviewRequest,
  ChatWorkspaceCrewDebugSnapshotChangedEvent,
  ChatWorkspaceCrewDebugSnapshotRequest,
  ChatWorkspaceCrewEnvelopeRetryRequest,
  ChatWorkspaceCrewInstanceCancelRequest,
  ChatWorkspaceCrewPresenceSnapshotRequest,
  ChatWorkspaceCrewSessionClearRequest,
  ChatWorkspaceCrewSessionReconcileRequest,
  CliConnectorCatalog,
  CloudAccountBenefitsSnapshot,
  CloudAccountGoogleSignInRequest,
  CloudAccountPageTarget,
  CloudAccountRedeemRequest,
  CloudAccountSignInRequest,
  CloudAccountSnapshot,
  CloudFeedbackSubmission,
  CloudManagedModelConfig,
  CloudManagedModelTier,
  CloudModelBillingQuery,
  CloudModelBillingSummary,
  CloudRedeemCodeResult,
  CloudSupportChatRequest,
  CloudSupportChatResponse,
  CloudWebsitePageTarget,
  CustomAgentMarketCatalog,
  CustomSubAgentDescriptor,
  DesktopUpdateChannel,
  DesktopUpdatePolicy,
  ExecutionAbortSubAgentWorkerRequest,
  ExecutionAbortSubAgentWorkerResult,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionRelaySubAgentGuidanceRequest,
  ExecutionRelaySubAgentGuidanceResult,
  ExecutionResolveConfirmationRequest,
  ExternalAgentBridgeEvent,
  ExternalAgentBridgeSessionRequest,
  ExternalAgentBridgeStartPairingRequest,
  ExternalAgentBridgeStatus,
  FlaggedTaskChangedEvent,
  FlaggedTaskDetail,
  FlaggedTaskRecord,
  GeneratedScheduleRule,
  GenerateScheduleRuleInput,
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
  ListProviderModelsRequest,
  MemoryTreeDiagnosticsSnapshot,
  MemoryTreeDreamRunSummary,
  MicrophonePermissionStatus,
  ModelPricingCatalog,
  OnboardingGuideCommandEvent,
  ProviderModelCatalog,
  RealtimeAudioClientSecret,
  RealtimeAudioClientSecretRequest,
  RealtimeAudioSettingsSnapshot,
  RealtimeAudioSettingsUpdateRequest,
  RealtimeAudioWebRtcCallRequest,
  RealtimeAudioWebRtcCallResponse,
  ScheduledTask,
  ScheduledTaskCreateInput,
  ScheduledTaskRun,
  ScheduledTaskRunTranscript,
  ScheduledTasksChangedEvent,
  ScheduledTaskUpdateInput,
  ScreenRecordingPermissionStatus,
  SkillListRequest,
  SkillMarketCatalog,
  SkillSetEnabledRequest,
  SkillSummary,
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemBackgroundTasksChangedEvent,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemBrowserPageNavigationRequest,
  SystemBrowserPagePresentationRequest,
  SystemBrowserPageRuntimeRequest,
  SystemBrowserRecipeSkeletonPreviewRequest,
  SystemBrowserSaveRecipeStepRequest,
  SystemBrowserSaveRecipeStepResult,
  SystemBrowserScreenshotRequest,
  SystemBrowserSiteChangedEvent,
  SystemBrowserSiteRequest,
  SystemBrowserUserScriptsRequest,
  SystemBrowserViewportChangedEvent,
  SystemBrowserViewportRequest,
  SystemBrowserWorkspaceArtifactsRequest,
  SystemBrowserWorkspaceFileRequest,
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
  SystemLocalSpeechTranscriptionRequest,
  SystemLocalSpeechTranscriptionResult,
  SystemNotificationPermissionStatus,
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
  SystemWorkspaceGitFileAtCommitRequest,
  SystemWorkspaceGitFileAtCommitResult,
  SystemWorkspaceGitInitializeRepositoryRequest,
  SystemWorkspaceGitInitializeRepositoryResult,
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
  TurnContextPeekSnapshot,
  ValidateProviderRuntimeRequest,
  VelarHookCommand,
  VelarHookCommandResult,
  VelarHookEventQuery,
  VelarHookGuideBubbleResult,
  VelarHookSnapshot,
  WorkbenchCreateEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchDeleteEntryResult,
  WorkbenchEditorCommandEvent,
  WorkbenchEditorCommandResult,
  WorkbenchEntryMutationResult,
  WorkbenchGetCodeGraphRequest,
  WorkbenchGetCodeGraphResult,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchInlineCompletionRequest,
  WorkbenchInlineCompletionResult,
  WorkbenchLanguageServiceCompletionResult,
  WorkbenchLanguageServiceDefinitionResult,
  WorkbenchLanguageServiceDiagnosticsResult,
  WorkbenchLanguageServiceDocumentHighlightsResult,
  WorkbenchLanguageServiceDocumentSymbolsResult,
  WorkbenchLanguageServiceFormatResult,
  WorkbenchLanguageServiceHoverQueryResult,
  WorkbenchLanguageServiceInlayHintsRequest,
  WorkbenchLanguageServiceInlayHintsResult,
  WorkbenchLanguageServicePositionRequest,
  WorkbenchLanguageServiceReferencesResult,
  WorkbenchLanguageServiceRenameRequest,
  WorkbenchLanguageServiceRenameResult,
  WorkbenchLanguageServiceRequest,
  WorkbenchLanguageServiceResolveResult,
  WorkbenchLanguageServiceSignatureHelpQueryResult,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchListLocalHistoryRequest,
  WorkbenchListLocalHistoryResult,
  WorkbenchMoveEntryRequest,
  WorkbenchMoveEntryResult,
  WorkbenchProjectAiIndexStatus,
  WorkbenchProjectAiIndexStatusChangedEvent,
  WorkbenchProjectAiIndexStatusRequest,
  WorkbenchProjectAiRulesRequest,
  WorkbenchProjectAiRulesResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchReadLocalHistorySnapshotRequest,
  WorkbenchReadLocalHistorySnapshotResult,
  WorkbenchRenameEntryRequest,
  WorkbenchReportAgentWorkspaceSignalsRequest,
  WorkbenchRestoreDeletedEntryRequest,
  WorkbenchRestoreDeletedEntryResult,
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
  WorkspaceReadFileResult,
} from '@velaros/core/types'

import type { IpcChannel } from './channels'
import type {
  WorkbenchInstallLanguageGrammarRequest,
  WorkbenchLanguageGrammarCatalog,
} from './workbenchLanguageGrammar'

export interface IpcRequestContract<Req, Res> {
  request: Req
  response: Res
}

export interface IpcEventContract<Payload> {
  payload: Payload
}

export interface SystemInstallAppResourcePluginRequest {
  id: AppResourcePluginId
}

export interface SystemInstallCliConnectorRequest {
  id: string
}

export interface SystemListCliConnectorsRequest {
  /** 显式刷新：重探全部连接器；缺省则复用缓存（首次会自动探一次）。 */
  refresh?: boolean
}

export interface SkillIdRequest {
  id: string
}

export interface CustomAgentIdRequest {
  id: string
}

export interface CustomAgentSaveRequest {
  /** 覆盖保存已有 agent 时传 id；缺省时从 frontmatter name 派生 slug。 */
  id?: string
  /** 完整 markdown 内容（含 frontmatter）。 */
  content: string
}

export interface AppOpenSettingsWindowRequest {
  tab?: string
  focus?: string
  request?: number
}

/** 打开桌面宠物窗口；可附带一条立即显示的问候气泡。 */
export interface AppOpenPetWindowRequest {
  locale?: string
  greeting?: string
  /** 展示问候前先唤醒正在睡觉的宠物。 */
  wakeBeforeGreeting?: boolean
  /** 问候气泡自动收起时间；普通管家回复仍使用自己的默认时长。 */
  greetingAutoDismissMs?: number
  /** 使用 Chromium 本地 TTS 播放问候；不会建立云端语音会话或打开麦克风。 */
  speakGreeting?: boolean
  /** 宠物窗就绪后直接进入哈基米实时语音新手引导。 */
  startRealtimeOnboarding?: boolean
}

/** 宠物窗请求主进程弹出原生右键菜单；文案由当前 renderer locale 统一提供。 */
export interface PetOpenContextMenuRequest {
  dismissLabel: string
}

/** 宠物窗收放后的左上角位移；renderer 用它校准同一屏幕光标的新 client 坐标。 */
export interface PetWindowResizeResult {
  deltaX: number
  deltaY: number
}

/** 用户按住宠物本体拖动时发送的原生窗口左上角坐标。 */
export interface PetWindowMoveRequest {
  x: number
  y: number
}

/** 桌宠管家聊天：发送即受理（临时对话窗口，纯内存），回复经 Pet_ChatReply 事件推回宠物窗。 */
export interface PetChatSendRequest {
  message: string
}

export interface PetChatSendResult {
  accepted: boolean
  /** 未受理原因：busy=管家正在想上一件事；unavailable=运行时未接线。 */
  reason?: 'busy' | 'unavailable'
}

export type PetVoiceGuideFeature =
  | 'memory'
  | 'skills'
  | 'tasks'
  | 'plugins'
  | 'models'
  | 'workbench'
  | 'office'
  | 'widget'
  | 'html-artifact'
  | 'velaros-control'

export interface PetVoiceGuideFeatureRequest {
  feature: PetVoiceGuideFeature
}

export type PetOnboardingTourAction =
  | 'open'
  | 'next'
  | 'previous'
  | 'skip-step'
  | 'exit'
  | 'choose'
  | 'activate'

export interface PetOnboardingTourCommandRequest {
  action: PetOnboardingTourAction
  /** choose 时传用户说出的可见选项文字；其他动作忽略。 */
  option?: string
}

/** 主界面提供给哈基米的当前引导快照；只包含引导层文案，不采集页面业务内容。 */
export interface PetOnboardingTourContext {
  stepId: string
  stepNumber: number
  totalSteps: number
  title: string
  body: string
  visibleText: string
  visibleOptions: readonly string[]
  /** visibleOptions 中当前已经处于选中状态的选项。 */
  selectedOptions: readonly string[]
  availableActions: readonly PetOnboardingTourAction[]
  anchorLabel?: string
}

/** 主进程 → 宠物窗的管家回复推送；error 走错误码由渲染层 i18n 成状态提示。 */
export type PetChatReplyEvent =
  | { kind: 'wake' }
  | { kind: 'start-realtime-onboarding' }
  | { kind: 'debug-realtime-input'; text: string; repeat: boolean }
  | { kind: 'reply'; text: string; autoDismissMs?: number; speak?: boolean }
  | { kind: 'error'; code: 'model-missing' | 'failed' }

export type DesktopUpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface DesktopUpdateState {
  revision: number
  phase: DesktopUpdatePhase
  channel: DesktopUpdateChannel
  currentVersion: string
  updatePolicy?: DesktopUpdatePolicy
  targetVersion?: string
  percent?: number
  transferredBytes?: number
  totalBytes?: number
  bytesPerSecond?: number
  error?: string
}

export interface AppCrewBrowserPreviewWindowIdentity {
  parentCrewSessionId: string
  instanceId: string
}

export interface AppCrewBrowserPreviewWindowRequest extends AppCrewBrowserPreviewWindowIdentity {
  title: string
  locale: AppLocale
}

export interface AppCrewBrowserPreviewWindowMoveRequest {
  x: number
  y: number
}

export interface SystemSetAppResourcePluginEnabledRequest {
  id: AppResourcePluginId
  enabled: boolean
}

export type IpcRequestContracts = {
  [IpcChannel.App_GetVersion]: IpcRequestContract<void, string>
  [IpcChannel.App_GetUpdateState]: IpcRequestContract<void, Result<DesktopUpdateState>>
  [IpcChannel.App_CheckForUpdates]: IpcRequestContract<void, Result<DesktopUpdateState>>
  [IpcChannel.App_DownloadUpdate]: IpcRequestContract<void, Result<DesktopUpdateState>>
  [IpcChannel.App_RestartToUpdate]: IpcRequestContract<void, Result<void>>
  [IpcChannel.App_ReloadWindowIgnoringCache]: IpcRequestContract<void, void>
  [IpcChannel.App_OpenChatWindow]: IpcRequestContract<void, void>
  [IpcChannel.App_OpenSettingsWindow]: IpcRequestContract<
    AppOpenSettingsWindowRequest | undefined,
    void
  >
  [IpcChannel.App_OpenWorkbenchWindow]: IpcRequestContract<
    AppOpenWorkbenchWindowRequest | undefined,
    void
  >
  [IpcChannel.App_OpenFileHistoryWindow]: IpcRequestContract<AppOpenFileHistoryWindowRequest, void>
  [IpcChannel.App_GetLightOpenFiles]: IpcRequestContract<void, string[]>
  [IpcChannel.App_ToggleCrewBrowserPreviewWindow]: IpcRequestContract<
    AppCrewBrowserPreviewWindowRequest,
    boolean
  >
  [IpcChannel.App_GetCrewBrowserPreviewWindows]: IpcRequestContract<
    void,
    AppCrewBrowserPreviewWindowIdentity[]
  >
  [IpcChannel.App_CloseCrewBrowserPreviewWindow]: IpcRequestContract<void, void>
  [IpcChannel.App_SetCrewBrowserPreviewAspectRatio]: IpcRequestContract<number, void>
  [IpcChannel.App_ActivateCrewBrowserPreviewWindow]: IpcRequestContract<void, void>
  [IpcChannel.App_MoveCrewBrowserPreviewWindow]: IpcRequestContract<
    AppCrewBrowserPreviewWindowMoveRequest,
    void
  >

  [IpcChannel.Account_SignIn]: IpcRequestContract<
    CloudAccountSignInRequest,
    Result<CloudAccountSnapshot>
  >
  [IpcChannel.Account_SignInGoogle]: IpcRequestContract<
    CloudAccountGoogleSignInRequest,
    Result<CloudAccountSnapshot>
  >
  [IpcChannel.Account_SignOut]: IpcRequestContract<void, Result<void>>
  [IpcChannel.Account_GetSnapshot]: IpcRequestContract<void, Result<CloudAccountSnapshot>>
  [IpcChannel.Account_GetBenefits]: IpcRequestContract<void, Result<CloudAccountBenefitsSnapshot>>
  [IpcChannel.Account_GetModelPricing]: IpcRequestContract<void, Result<ModelPricingCatalog>>
  [IpcChannel.Account_GetModelBilling]: IpcRequestContract<
    CloudModelBillingQuery,
    Result<CloudModelBillingSummary>
  >
  [IpcChannel.Account_UpdateManagedModelTier]: IpcRequestContract<
    CloudManagedModelTier,
    Result<CloudManagedModelConfig>
  >
  [IpcChannel.Account_RedeemCode]: IpcRequestContract<
    CloudAccountRedeemRequest,
    Result<CloudRedeemCodeResult>
  >
  [IpcChannel.Account_SubmitFeedback]: IpcRequestContract<
    CloudFeedbackSubmission,
    Result<{ id: string }>
  >
  [IpcChannel.Account_AskSupport]: IpcRequestContract<
    CloudSupportChatRequest,
    Result<CloudSupportChatResponse>
  >
  [IpcChannel.Account_OpenWebsitePage]: IpcRequestContract<CloudWebsitePageTarget, Result<void>>
  [IpcChannel.Account_OpenAccountPage]: IpcRequestContract<CloudAccountPageTarget, Result<void>>

  [IpcChannel.Chat_Send]: IpcRequestContract<ChatSendRequest, void>
  [IpcChannel.Chat_HookBridgeReady]: IpcRequestContract<void, void>
  [IpcChannel.Chat_HookBridgePong]: IpcRequestContract<ChatHookBridgePingEvent, void>
  [IpcChannel.Chat_Abort]: IpcRequestContract<ChatAbortRequest, void>
  [IpcChannel.Chat_TranslateThinking]: IpcRequestContract<
    ChatTranslateThinkingRequest,
    Result<ChatTranslateThinkingResponse>
  >
  [IpcChannel.Chat_SummarizeForHandoff]: IpcRequestContract<
    ChatSummarizeForHandoffRequest,
    Result<ChatSummarizeForHandoffResponse>
  >
  [IpcChannel.Chat_GenerateSuggestions]: IpcRequestContract<
    ChatGenerateSuggestionsRequest,
    Result<ChatGenerateSuggestionsResponse>
  >
  [IpcChannel.Chat_CompactContext]: IpcRequestContract<
    ChatCompactContextRequest,
    Result<ChatCompactContextResponse>
  >
  [IpcChannel.Chat_TurnContextPeek]: IpcRequestContract<
    ChatTurnContextPeekRequest,
    Nullable<TurnContextPeekSnapshot>
  >
  [IpcChannel.Chat_FlaggedTaskList]: IpcRequestContract<
    { sessionId: string },
    Result<FlaggedTaskRecord[]>
  >
  [IpcChannel.Chat_FlaggedTaskListByRoot]: IpcRequestContract<
    { workspaceRoot: Nullable<string> },
    Result<FlaggedTaskRecord[]>
  >
  [IpcChannel.Chat_FlaggedTaskDetail]: IpcRequestContract<
    { taskId: string },
    Result<FlaggedTaskDetail>
  >
  [IpcChannel.Chat_FlaggedTaskAccept]: IpcRequestContract<
    { taskId: string },
    Result<FlaggedTaskRecord>
  >
  [IpcChannel.Chat_FlaggedTaskAcceptMany]: IpcRequestContract<
    { taskIds: string[] },
    Result<FlaggedTaskRecord[]>
  >
  [IpcChannel.Chat_FlaggedTaskDismiss]: IpcRequestContract<
    { taskId: string },
    Result<FlaggedTaskRecord>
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
  [IpcChannel.Chat_CaptureWorkspaceCrewBrowserPreview]: IpcRequestContract<
    ChatWorkspaceCrewBrowserPreviewRequest,
    Result<BrowserPagePreviewFrame>
  >
  [IpcChannel.Chat_StartWorkspaceCrewBrowserPreviewStream]: IpcRequestContract<
    ChatWorkspaceCrewBrowserPreviewRequest,
    Result<void>
  >
  [IpcChannel.Chat_StopWorkspaceCrewBrowserPreviewStream]: IpcRequestContract<void, Result<void>>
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
  [IpcChannel.Chat_DeleteSessionState]: IpcRequestContract<SystemSessionRequest, Result<void>>
  [IpcChannel.Chat_SaveSessionStateSync]: IpcRequestContract<ChatSaveSessionStateRequest, void>
  [IpcChannel.Chat_LoadAllSessionStates]: IpcRequestContract<
    void,
    Result<ChatSessionStateDiskEntry[]>
  >
  [IpcChannel.Chat_LoadStartupSessionState]: IpcRequestContract<
    void,
    Result<ChatStartupSessionStateResponse>
  >
  [IpcChannel.Chat_SaveFolderRegistry]: IpcRequestContract<
    ChatSaveFolderRegistryRequest,
    Result<void>
  >
  [IpcChannel.Chat_SaveFolderRegistrySync]: IpcRequestContract<ChatSaveFolderRegistryRequest, void>
  [IpcChannel.Chat_LoadFolderRegistry]: IpcRequestContract<
    void,
    Result<Nullable<ChatFolderRegistrySnapshot>>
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
  [IpcChannel.Chat_UpdateGoalLifecycle]: IpcRequestContract<
    ChatUpdateGoalLifecycleRequest,
    Result<ChatUpdateGoalLifecycleResponse>
  >
  [IpcChannel.Chat_GetGoalLifecycle]: IpcRequestContract<
    ChatGetGoalLifecycleRequest,
    Result<ChatGetGoalLifecycleResponse>
  >
  [IpcChannel.ExternalAgent_GetStatus]: IpcRequestContract<
    ExternalAgentBridgeSessionRequest,
    Result<ExternalAgentBridgeStatus>
  >
  [IpcChannel.ExternalAgent_StartPairing]: IpcRequestContract<
    ExternalAgentBridgeStartPairingRequest,
    Result<ExternalAgentBridgeStatus>
  >
  [IpcChannel.ExternalAgent_Disconnect]: IpcRequestContract<
    ExternalAgentBridgeSessionRequest,
    Result<ExternalAgentBridgeStatus>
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

  [IpcChannel.VelarHooks_ListEvents]: IpcRequestContract<
    VelarHookEventQuery | undefined,
    Result<VelarHookSnapshot>
  >
  [IpcChannel.VelarHooks_InvokeCommand]: IpcRequestContract<
    VelarHookCommand,
    Result<VelarHookCommandResult>
  >
  [IpcChannel.Onboarding_GuideResult]: IpcRequestContract<VelarHookGuideBubbleResult, Result<void>>
  [IpcChannel.App_OpenPetWindow]: IpcRequestContract<AppOpenPetWindowRequest | undefined, void>
  [IpcChannel.Pet_SetAuthenticationReady]: IpcRequestContract<boolean, void>
  [IpcChannel.Pet_Dismiss]: IpcRequestContract<undefined, void>
  [IpcChannel.Pet_OpenContextMenu]: IpcRequestContract<PetOpenContextMenuRequest, void>
  [IpcChannel.Pet_GetState]: IpcRequestContract<undefined, { enabled: boolean }>
  [IpcChannel.Pet_SetExpanded]: IpcRequestContract<boolean, PetWindowResizeResult>
  [IpcChannel.Pet_Move]: IpcRequestContract<PetWindowMoveRequest, void>
  [IpcChannel.Pet_SetMousePassthrough]: IpcRequestContract<boolean, void>
  [IpcChannel.Pet_Chat]: IpcRequestContract<PetChatSendRequest, PetChatSendResult>
  [IpcChannel.Pet_ShowVoiceGuideFeature]: IpcRequestContract<
    PetVoiceGuideFeatureRequest,
    { dispatched: boolean }
  >
  [IpcChannel.Pet_ControlOnboardingTour]: IpcRequestContract<
    PetOnboardingTourCommandRequest,
    { dispatched: boolean }
  >
  [IpcChannel.Pet_GetOnboardingTourContext]: IpcRequestContract<
    undefined,
    Nullable<PetOnboardingTourContext>
  >
  [IpcChannel.Onboarding_SetVoiceTourContext]: IpcRequestContract<
    Nullable<PetOnboardingTourContext>,
    { updated: boolean }
  >

  [IpcChannel.Config_Get]: IpcRequestContract<ConfigKeyValue, Result<AppConfigMap[ConfigKeyValue]>>
  [IpcChannel.Config_Set]: IpcRequestContract<
    [key: ConfigKeyValue, value: AppConfigMap[ConfigKeyValue]],
    Result<void>
  >
  [IpcChannel.RealtimeAudio_GetSettings]: IpcRequestContract<
    undefined,
    Result<RealtimeAudioSettingsSnapshot>
  >
  [IpcChannel.RealtimeAudio_UpdateSettings]: IpcRequestContract<
    RealtimeAudioSettingsUpdateRequest,
    Result<RealtimeAudioSettingsSnapshot>
  >
  [IpcChannel.RealtimeAudio_CreateClientSecret]: IpcRequestContract<
    RealtimeAudioClientSecretRequest | undefined,
    Result<RealtimeAudioClientSecret>
  >
  [IpcChannel.RealtimeAudio_CreateWebRtcCall]: IpcRequestContract<
    RealtimeAudioWebRtcCallRequest,
    Result<RealtimeAudioWebRtcCallResponse>
  >

  [IpcChannel.Skill_List]: IpcRequestContract<
    LooseOptional<SkillListRequest>,
    Result<SkillSummary[]>
  >
  [IpcChannel.Skill_Read]: IpcRequestContract<SkillIdRequest, Result<string>>
  [IpcChannel.Skill_Delete]: IpcRequestContract<SkillIdRequest, Result<SkillSummary[]>>
  [IpcChannel.Skill_SetEnabled]: IpcRequestContract<SkillSetEnabledRequest, Result<SkillSummary[]>>
  [IpcChannel.Skill_ImportFile]: IpcRequestContract<void, Result<Nullable<SkillSummary>>>
  [IpcChannel.Skill_ExportFile]: IpcRequestContract<SkillIdRequest, Result<boolean>>
  [IpcChannel.Skill_RevealInFolder]: IpcRequestContract<SkillIdRequest, Result<void>>
  [IpcChannel.Skill_ListMarket]: IpcRequestContract<void, Result<SkillMarketCatalog>>
  [IpcChannel.Skill_InstallFromMarket]: IpcRequestContract<SkillIdRequest, Result<void>>
  [IpcChannel.CustomAgent_List]: IpcRequestContract<void, Result<CustomSubAgentDescriptor[]>>
  [IpcChannel.CustomAgent_Read]: IpcRequestContract<CustomAgentIdRequest, Result<string>>
  [IpcChannel.CustomAgent_Save]: IpcRequestContract<
    CustomAgentSaveRequest,
    Result<CustomSubAgentDescriptor>
  >
  [IpcChannel.CustomAgent_Delete]: IpcRequestContract<
    CustomAgentIdRequest,
    Result<CustomSubAgentDescriptor[]>
  >
  [IpcChannel.CustomAgent_ImportFile]: IpcRequestContract<
    void,
    Result<Nullable<CustomSubAgentDescriptor>>
  >
  [IpcChannel.CustomAgent_RevealInFolder]: IpcRequestContract<CustomAgentIdRequest, Result<void>>
  [IpcChannel.CustomAgent_ListMarket]: IpcRequestContract<void, Result<CustomAgentMarketCatalog>>
  [IpcChannel.CustomAgent_InstallFromMarket]: IpcRequestContract<CustomAgentIdRequest, Result<void>>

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
  [IpcChannel.Scheduler_TerminateRun]: IpcRequestContract<string, Result<boolean>>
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

  [IpcChannel.MemoryTree_GetDiagnostics]: IpcRequestContract<
    void,
    Result<MemoryTreeDiagnosticsSnapshot>
  >
  [IpcChannel.MemoryTree_RunDreamNow]: IpcRequestContract<void, Result<MemoryTreeDreamRunSummary>>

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
  [IpcChannel.Workbench_AcknowledgeEditorCommand]: IpcRequestContract<
    WorkbenchEditorCommandResult,
    Result<void>
  >
  [IpcChannel.Workbench_RestoreDeletedEntry]: IpcRequestContract<
    WorkbenchRestoreDeletedEntryRequest,
    Result<WorkbenchRestoreDeletedEntryResult>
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
  [IpcChannel.Workbench_GetLanguageServiceInlayHints]: IpcRequestContract<
    WorkbenchLanguageServiceInlayHintsRequest,
    Result<WorkbenchLanguageServiceInlayHintsResult>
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
  [IpcChannel.Workbench_GetInlineCompletion]: IpcRequestContract<
    WorkbenchInlineCompletionRequest,
    Result<WorkbenchInlineCompletionResult>
  >
  [IpcChannel.Workbench_ListLocalHistory]: IpcRequestContract<
    WorkbenchListLocalHistoryRequest,
    Result<WorkbenchListLocalHistoryResult>
  >
  [IpcChannel.Workbench_ReadLocalHistorySnapshot]: IpcRequestContract<
    WorkbenchReadLocalHistorySnapshotRequest,
    Result<WorkbenchReadLocalHistorySnapshotResult>
  >
  [IpcChannel.Workbench_ListLanguageGrammars]: IpcRequestContract<
    void,
    Result<WorkbenchLanguageGrammarCatalog>
  >
  [IpcChannel.Workbench_InstallLanguageGrammar]: IpcRequestContract<
    WorkbenchInstallLanguageGrammarRequest,
    Result<WorkbenchLanguageGrammarCatalog>
  >

  [IpcChannel.System_GetOverview]: IpcRequestContract<SystemSessionRequest, Result<SystemOverview>>
  [IpcChannel.System_ListAppResourcePlugins]: IpcRequestContract<
    void,
    Result<AppResourcePluginCatalog>
  >
  [IpcChannel.System_InstallAppResourcePlugin]: IpcRequestContract<
    SystemInstallAppResourcePluginRequest,
    Result<AppResourcePluginCatalog>
  >
  [IpcChannel.System_SetAppResourcePluginEnabled]: IpcRequestContract<
    SystemSetAppResourcePluginEnabledRequest,
    Result<AppResourcePluginCatalog>
  >
  [IpcChannel.System_ListCliConnectors]: IpcRequestContract<
    SystemListCliConnectorsRequest,
    Result<CliConnectorCatalog>
  >
  [IpcChannel.System_InstallCliConnector]: IpcRequestContract<
    SystemInstallCliConnectorRequest,
    Result<CliConnectorCatalog>
  >
  [IpcChannel.System_ListDefaultEditors]: IpcRequestContract<
    void,
    Result<SystemDefaultEditorOption[]>
  >
  [IpcChannel.System_GetBrowserWorkspaceArtifacts]: IpcRequestContract<
    SystemBrowserWorkspaceArtifactsRequest,
    Result<BrowserWorkspaceArtifactsOverview>
  >
  [IpcChannel.System_ManageBrowserUserScripts]: IpcRequestContract<
    SystemBrowserUserScriptsRequest,
    Result<BrowserUserScriptMutationResult>
  >
  [IpcChannel.System_ReadBrowserWorkspaceFile]: IpcRequestContract<
    SystemBrowserWorkspaceFileRequest,
    Result<WorkspaceReadFileResult>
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
    SystemBrowserPageRuntimeRequest,
    Result<BrowserPageWindowState>
  >
  [IpcChannel.System_NavigateBrowserPage]: IpcRequestContract<
    SystemBrowserPageNavigationRequest,
    Result<BrowserPageNavigationResult>
  >
  [IpcChannel.System_SetBrowserViewport]: IpcRequestContract<
    SystemBrowserViewportRequest,
    Result<BrowserViewportResult>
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
  [IpcChannel.System_GetMicrophonePermissionStatus]: IpcRequestContract<
    void,
    Result<MicrophonePermissionStatus>
  >
  [IpcChannel.System_RequestMicrophonePermission]: IpcRequestContract<
    void,
    Result<MicrophonePermissionStatus>
  >
  [IpcChannel.System_TranscribeLocalSpeech]: IpcRequestContract<
    SystemLocalSpeechTranscriptionRequest,
    Result<SystemLocalSpeechTranscriptionResult>
  >
  [IpcChannel.System_RequestNotificationPermission]: IpcRequestContract<
    void,
    Result<SystemNotificationPermissionStatus>
  >
  [IpcChannel.System_GetScreenRecordingPermissionStatus]: IpcRequestContract<
    void,
    Result<ScreenRecordingPermissionStatus>
  >
  [IpcChannel.System_RequestScreenRecordingPermission]: IpcRequestContract<
    void,
    Result<ScreenRecordingPermissionStatus>
  >
  [IpcChannel.System_GetAccessibilityPermissionStatus]: IpcRequestContract<void, Result<boolean>>
  [IpcChannel.System_RequestAccessibilityPermission]: IpcRequestContract<void, Result<boolean>>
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
  [IpcChannel.System_CreateProjectDirectory]: IpcRequestContract<{ name: string }, Result<string>>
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
  [IpcChannel.System_TerminateBackgroundTask]: IpcRequestContract<
    SystemBackgroundTaskTerminateRequest,
    Result<SystemBackgroundTaskTerminateResult>
  >
  [IpcChannel.System_TerminateSessionBackgroundTasks]: IpcRequestContract<
    SystemSessionBackgroundTasksTerminateRequest,
    Result<SystemSessionBackgroundTasksTerminateResult>
  >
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
  [IpcChannel.System_GetWorkspaceGitFileAtCommit]: IpcRequestContract<
    SystemWorkspaceGitFileAtCommitRequest,
    Result<SystemWorkspaceGitFileAtCommitResult>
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
  [IpcChannel.System_InitializeWorkspaceGitRepository]: IpcRequestContract<
    SystemWorkspaceGitInitializeRepositoryRequest,
    Result<SystemWorkspaceGitInitializeRepositoryResult>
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
  [IpcChannel.App_UpdateStateChanged]: IpcEventContract<DesktopUpdateState>
  [IpcChannel.App_CrewBrowserPreviewWindowsChanged]: IpcEventContract<
    AppCrewBrowserPreviewWindowIdentity[]
  >
  [IpcChannel.App_BackendLogNotification]: IpcEventContract<BackendLogNotificationEvent>
  [IpcChannel.Account_SessionInvalidated]: IpcEventContract<{
    readonly reason: 'session-replaced' | 'device-revoked'
  }>
  [IpcChannel.Chat_StreamDelta]: IpcEventContract<ChatStreamDeltaEnvelope>
  [IpcChannel.Chat_StreamEvent]: IpcEventContract<ChatStreamEventEnvelope>
  [IpcChannel.Chat_HookSendTask]: IpcEventContract<ChatHookSendTaskEvent>
  [IpcChannel.Chat_HookFocusSession]: IpcEventContract<ChatHookFocusSessionEvent>
  [IpcChannel.Chat_HookBridgePing]: IpcEventContract<ChatHookBridgePingEvent>
  [IpcChannel.Chat_HookProvideGuidance]: IpcEventContract<ChatHookProvideGuidanceEvent>
  [IpcChannel.Chat_HookCompactSession]: IpcEventContract<ChatHookCompactSessionEvent>
  [IpcChannel.Chat_HookResolveConfirmation]: IpcEventContract<ChatHookResolveConfirmationEvent>
  [IpcChannel.Chat_HookArmHandoff]: IpcEventContract<ChatHookArmHandoffEvent>
  [IpcChannel.Chat_HookResolveHandoff]: IpcEventContract<ChatHookResolveHandoffEvent>
  [IpcChannel.Onboarding_GuideCommand]: IpcEventContract<OnboardingGuideCommandEvent>
  [IpcChannel.Onboarding_VoiceGuideFeature]: IpcEventContract<PetVoiceGuideFeatureRequest>
  [IpcChannel.Onboarding_VoiceTourCommand]: IpcEventContract<PetOnboardingTourCommandRequest>
  [IpcChannel.Pet_ChatReply]: IpcEventContract<PetChatReplyEvent>
  [IpcChannel.Chat_WorkspaceCrewDebugSnapshotChanged]: IpcEventContract<ChatWorkspaceCrewDebugSnapshotChangedEvent>
  [IpcChannel.Chat_WorkspaceCrewBrowserPreviewEvent]: IpcEventContract<BrowserPagePreviewStreamEvent>
  [IpcChannel.Chat_TurnContextChanged]: IpcEventContract<ChatTurnContextChangedEvent>
  [IpcChannel.Chat_FlaggedTaskChanged]: IpcEventContract<FlaggedTaskChangedEvent>
  [IpcChannel.ExternalAgent_BridgeEvent]: IpcEventContract<ExternalAgentBridgeEvent>
  [IpcChannel.Scheduler_TasksChanged]: IpcEventContract<ScheduledTasksChangedEvent>
  [IpcChannel.Workbench_RunCommandOutput]: IpcEventContract<WorkbenchRunCommandOutputEvent>
  [IpcChannel.Workbench_TerminalOutput]: IpcEventContract<WorkbenchTerminalOutputEvent>
  [IpcChannel.Workbench_ProjectAiIndexStatusChanged]: IpcEventContract<WorkbenchProjectAiIndexStatusChangedEvent>
  [IpcChannel.Workbench_EditorCommand]: IpcEventContract<WorkbenchEditorCommandEvent>
  [IpcChannel.System_BrowserSiteChanged]: IpcEventContract<SystemBrowserSiteChangedEvent>
  [IpcChannel.System_BrowserViewportChanged]: IpcEventContract<SystemBrowserViewportChangedEvent>
  [IpcChannel.System_WorkspaceRootsChanged]: IpcEventContract<SystemWorkspaceRootsChangedEvent>
  [IpcChannel.System_WorkspaceFilesChanged]: IpcEventContract<SystemWorkspaceFilesChangedEvent>
  [IpcChannel.System_BackgroundTasksChanged]: IpcEventContract<SystemBackgroundTasksChangedEvent>
  [IpcChannel.System_AppResourcePluginsChanged]: IpcEventContract<AppResourcePluginCatalog>
  [IpcChannel.Workbench_LanguageGrammarsChanged]: IpcEventContract<WorkbenchLanguageGrammarCatalog>
  [IpcChannel.System_CliConnectorsChanged]: IpcEventContract<CliConnectorCatalog>
  [IpcChannel.Skill_Changed]: IpcEventContract<SkillSummary[]>
  [IpcChannel.Skill_MarketChanged]: IpcEventContract<SkillMarketCatalog>
  [IpcChannel.CustomAgent_Changed]: IpcEventContract<CustomSubAgentDescriptor[]>
  [IpcChannel.CustomAgent_MarketChanged]: IpcEventContract<CustomAgentMarketCatalog>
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
