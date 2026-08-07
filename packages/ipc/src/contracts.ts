/**
 * IPC 通道契约的规范定义。
 *
 * `IpcChannel` 负责通道名；本文件负责每个通道的请求、响应和事件载荷结构。
 * 两者必须通过架构检查保持同步。
 */

import type {
  ActiveContextArtifact,
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceReport,
  AppLocale,
  BackendLogNotificationEvent,
  ChatAbortRequest,
  ChatActiveContextRequest,
  ChatActiveDirectivesChangedEvent,
  ChatApplyActiveContextGovernanceRequest,
  ChatArchiveActiveContextRequest,
  ChatArchiveActiveDirectiveRequest,
  ChatAssessActiveContextGovernanceRequest,
  ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexDiagnosticsRequest,
  ChatFolderRegistrySnapshot,
  ChatGetGoalLifecycleRequest,
  ChatGetGoalLifecycleResponse,
  ChatHookArmHandoffEvent,
  ChatHookBridgePingEvent,
  ChatHookFocusSessionEvent,
  ChatHookProvideGuidanceEvent,
  ChatHookResolveConfirmationEvent,
  ChatHookResolveHandoffEvent,
  ChatLoadSessionPayloadRequest,
  ChatLoadWorkerThreadDetailRequest,
  ChatLoadWorkerThreadDetailResponse,
  ChatPersistSessionPayloadsRequest,
  ChatSaveFolderRegistryRequest,
  ChatSessionPayloadSnapshot,
  ChatSessionSearchRequest,
  ChatSessionSearchResponse,
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotRequest,
  ChatSummarizeForHandoffResponse,
  ChatTranslateThinkingResponse,
  ChatTurnContextChangedEvent,
  ChatUpdateGoalLifecycleRequest,
  ChatUpdateGoalLifecycleResponse,
  ExecutionAbortSubAgentWorkerRequest,
  ExecutionAbortSubAgentWorkerResult,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionRelaySubAgentGuidanceRequest,
  ExecutionRelaySubAgentGuidanceResult,
  ExecutionResolveConfirmationRequest,
  SkillListRequest,
  SkillSetEnabledRequest,
} from '@velaros-ai/agent/protocol'
import type {
  BrowserSaveRecipeStepRequest,
  BrowserSaveRecipeStepResult,
} from '@velaros-ai/browser/core/contracts'
import type {
  BrowserPageNavigationResult,
  BrowserPagePreviewStreamEvent,
  BrowserPageWindowState,
  BrowserRecipeDryRunSummary,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserUserScriptMutationResult,
  BrowserViewportResult,
  BrowserWorkspaceArtifactsOverview,
} from '@velaros-ai/browser/core/contracts'
import type { CliConnectorCatalog } from '@velaros-ai/cli'
import type { Result } from '@velaros-ai/core/result'
import type {
  MemoryDreamRunResult as MemoryTreeDreamRunSummary,
  MemoryTreeDiagnostics as MemoryTreeDiagnosticsSnapshot,
} from '@velaros-ai/memory/contracts'
import type {
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
} from '@velaros-ai/memory/knowledge/contracts'
import type { ModelPricingCatalog } from '@velaros-ai/model/contracts'
import type {
  ListProviderModelsRequest,
  ProviderModelCatalog,
  ValidateProviderRuntimeRequest,
} from '@velaros-ai/model/contracts'
import type { ProjectReadFileResult } from '@velaros-ai/project/contracts'
import type {
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemOpenPathResult,
  SystemRevealPathResult,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
} from '@velaros-ai/system/contracts'

import type { AppConfigMap, ConfigKeyValue } from './appConfigContracts'
import type {
  AppBrowserPreviewWindowIdentity,
  ChatBrowserPreviewStreamRequest,
} from './browserPreviewContracts'
import type { IpcChannel } from './channels'
import type {
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatSaveSessionStateRequest,
  ChatSessionStateDiskEntry,
  ChatStartupSessionStateResponse,
} from './chatPersistenceContracts'
import type {
  AgentEngineComposerCapabilities,
  AgentEngineComposerCapabilitiesRequest,
  AgentEngineListModelsRequest,
  AgentEngineModelCatalog,
  AgentEngineProbeReport,
  AgentEngineProbeRequest,
} from './desktopAgentEngineContracts'
import type {
  ChatGenerateSuggestionsRequest as DesktopChatGenerateSuggestionsRequest,
  ChatGenerateSuggestionsResponse as DesktopChatGenerateSuggestionsResponse,
  ChatHookSendTaskEvent as DesktopChatHookSendTaskEvent,
  ChatSendRequest as DesktopChatSendRequest,
  ChatSummarizeForHandoffRequest as DesktopChatSummarizeForHandoffRequest,
  ChatTranslateThinkingRequest as DesktopChatTranslateThinkingRequest,
  ChatTurnContextPeekRequest as DesktopChatTurnContextPeekRequest,
  TurnContextPeekSnapshot as DesktopTurnContextPeekSnapshot,
} from './desktopContracts'
import type {
  AppResourcePluginCatalog,
  AppResourcePluginId,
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
  DesktopBrowserPageLaunchRequest,
  DesktopBrowserPageNavigationRequest,
  DesktopBrowserPagePresentationRequest,
  DesktopBrowserPageRuntimeRequest,
  DesktopBrowserRecipeSkeletonPreviewRequest,
  DesktopBrowserScreenshotRequest,
  DesktopBrowserSiteChangedEvent,
  DesktopBrowserSiteRequest,
  DesktopBrowserUserScriptsRequest,
  DesktopBrowserViewportChangedEvent,
  DesktopBrowserViewportRequest,
  DesktopBrowserWorkspaceArtifactsRequest,
  DesktopBrowserWorkspaceFileRequest,
  DesktopCustomAgentDescriptor,
  DesktopModMarketCatalog,
  DesktopProjectFileChangePreviewResult,
  DesktopProjectFileChangeRequest,
  DesktopProjectFileRestoreResult,
  DesktopProjectFileRollbackResult,
  DesktopProjectFilesChangedEvent,
  DesktopProjectGitCommitMessageRequest,
  DesktopProjectGitCommitMessageResult,
  DesktopProjectGitCommitRequest,
  DesktopProjectGitCommitResult,
  DesktopProjectGitCreateBranchRequest,
  DesktopProjectGitCreateBranchResult,
  DesktopProjectGitDiffRequest,
  DesktopProjectGitDiffResult,
  DesktopProjectGitFileActionRequest,
  DesktopProjectGitFileActionResult,
  DesktopProjectGitFileAtCommitRequest,
  DesktopProjectGitFileAtCommitResult,
  DesktopProjectGitInitializeRepositoryRequest,
  DesktopProjectGitInitializeRepositoryResult,
  DesktopProjectGitLineStatsSnapshot,
  DesktopProjectGitLogRequest,
  DesktopProjectGitLogResult,
  DesktopProjectGitRemoteActionRequest,
  DesktopProjectGitRemoteActionResult,
  DesktopProjectGitSummariesResult,
  DesktopProjectGitSummary,
  DesktopProjectGitSummaryAtPathRequest,
  DesktopProjectGitSwitchBranchRequest,
  DesktopProjectGitSwitchBranchResult,
  DesktopProjectRootMutationRequest,
  DesktopProjectRootsChangedEvent,
  DesktopSessionRequest,
  DesktopSkillSummary,
  DesktopSpaceOverview,
  DesktopToolOverview,
  DesktopUpdateChannel,
  DesktopUpdatePolicy,
  FlaggedTaskChangedEvent,
  FlaggedTaskDetail,
  FlaggedTaskRecord,
  GeneratedScheduleRule,
  GenerateScheduleRuleInput,
  MemoryDerivedIndexRebuildSummary,
  MemorySessionExclusionSummary,
  MemoryStoreOverview,
  MicrophonePermissionStatus,
  ModCapabilityInvocationRequest,
  ModCapabilityInvocationResult,
  ModSettingsPatchRequest,
  ModSettingsValuesByMod,
  OnboardingGuideCommandEvent,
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
  SessionMemoryCaptureState,
  SystemBackgroundTasksChangedEvent,
  SystemDefaultEditorOption,
  SystemInstallModFromDirectoryRequest,
  SystemInstallModResult,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemLocalAttachmentFileWriteRequest,
  SystemLocalAttachmentFileWriteResult,
  SystemLocalSpeechTranscriptionRequest,
  SystemLocalSpeechTranscriptionResult,
  SystemModOverview,
  SystemNotificationPermissionStatus,
  SystemPathActionRequest,
  SystemRelaunchAppRequest,
  SystemRevokeModPermissionRequest,
  SystemRevokeModPermissionResult,
  SystemRollbackModRequest,
  SystemSessionBackgroundTasksTerminateRequest,
  SystemSessionBackgroundTasksTerminateResult,
  SystemSetModEnabledRequest,
  SystemSetModEnabledResult,
  SystemUninstallModRequest,
  SystemUninstallModResult,
  SystemWindowScreenshotResult,
  VelarHookCommand,
  VelarHookCommandResult,
  VelarHookEventQuery,
  VelarHookGuideBubbleResult,
  VelarHookSnapshot,
} from './desktopContracts'
import type {
  GameRuntimePagePresentationRequest,
  GameRuntimeSessionRequest,
  GameRuntimeState,
  GameRuntimeStateChangedEvent,
  GameStageDebugSnapshot,
  GameStageOverlayRequest,
  GameStageProjectRequest,
  GameStageRunRequest,
  GameStageScreenshotResult,
  GameStageSnapshot,
  GameStageStopRequest,
} from './desktopGameContracts'
import type { DesktopProjectRescanResult } from './desktopProjectDiscoveryContracts'
import type {
  ExternalAgentBridgeDeviceRequest,
  ExternalAgentBridgeEvent,
  ExternalAgentBridgeSessionRequest,
  ExternalAgentBridgeStatus,
} from './externalAgentContracts'
import type {
  DesktopProjectCheckpointCaptureRequest,
  DesktopProjectCheckpointCaptureResult,
  DesktopProjectCheckpointDeleteRequest,
  DesktopProjectCheckpointDiffRequest,
  DesktopProjectCheckpointDiffResult,
  DesktopProjectCheckpointRestoreRequest,
  DesktopProjectCheckpointRestoreResult,
} from './projectCheckpointContracts'
import type {
  WorkspaceProjectCodeGraphSyncRequest,
  WorkspaceProjectCodeGraphSyncResult,
  WorkspaceProjectCommandOutputEvent,
  WorkspaceProjectListDirectoryRequest,
  WorkspaceProjectListDirectoryResult,
  WorkspaceProjectReadFileRequest,
  WorkspaceProjectReadFileResult,
  WorkspaceProjectRunCommandRequest,
  WorkspaceProjectRunCommandResult,
  WorkspaceProjectSearchContentRequest,
  WorkspaceProjectSearchContentResult,
  WorkspaceProjectSearchEntriesRequest,
  WorkspaceProjectSearchEntriesResult,
} from './projectWorkspace'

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
  | 'office'
  | 'widget'
  | 'html-artifact'
  | 'velaros-control'

export interface PetVoiceGuideFeatureRequest {
  feature: PetVoiceGuideFeature
}

export type PetOnboardingTourAction =
  'open' | 'next' | 'previous' | 'skip-step' | 'exit' | 'choose' | 'activate'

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
  'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'error'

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

export interface AppBrowserPreviewWindowRequest extends AppBrowserPreviewWindowIdentity {
  title: string
  locale: AppLocale
}

export interface AppBrowserPreviewWindowMoveRequest {
  x: number
  y: number
}

export interface SystemSetAppResourcePluginEnabledRequest {
  id: AppResourcePluginId
  enabled: boolean
}

export type IpcRequestContracts = {
  [IpcChannel.AgentEngine_Probe]: IpcRequestContract<
    AgentEngineProbeRequest,
    Result<AgentEngineProbeReport>
  >
  // 请求形状与探针共用：两条都只需要「哪个引擎」，登录完回的也是一份探针报告。
  [IpcChannel.AgentEngine_Login]: IpcRequestContract<
    AgentEngineProbeRequest,
    Result<AgentEngineProbeReport>
  >
  [IpcChannel.AgentEngine_ReadComposerCapabilities]: IpcRequestContract<
    AgentEngineComposerCapabilitiesRequest,
    Result<AgentEngineComposerCapabilities>
  >
  [IpcChannel.AgentEngine_ListModels]: IpcRequestContract<
    AgentEngineListModelsRequest,
    Result<AgentEngineModelCatalog>
  >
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
  [IpcChannel.App_ToggleBrowserPreviewWindow]: IpcRequestContract<
    AppBrowserPreviewWindowRequest,
    boolean
  >
  [IpcChannel.App_GetBrowserPreviewWindows]: IpcRequestContract<
    void,
    AppBrowserPreviewWindowIdentity[]
  >
  [IpcChannel.App_CloseBrowserPreviewWindow]: IpcRequestContract<void, void>
  [IpcChannel.App_SetBrowserPreviewAspectRatio]: IpcRequestContract<number, void>
  [IpcChannel.App_ActivateBrowserPreviewWindow]: IpcRequestContract<void, void>
  [IpcChannel.App_MoveBrowserPreviewWindow]: IpcRequestContract<
    AppBrowserPreviewWindowMoveRequest,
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

  [IpcChannel.Game_GetRuntimeState]: IpcRequestContract<
    GameRuntimeSessionRequest,
    Result<GameRuntimeState>
  >
  [IpcChannel.Game_AttachRuntimePage]: IpcRequestContract<
    GameRuntimePagePresentationRequest,
    Result<GameRuntimeState>
  >
  [IpcChannel.Game_DetachRuntimePage]: IpcRequestContract<
    GameRuntimeSessionRequest,
    Result<GameRuntimeState>
  >
  [IpcChannel.Game_ReloadRuntimePage]: IpcRequestContract<
    GameStageProjectRequest,
    Result<GameStageSnapshot>
  >
  [IpcChannel.Game_GetStageSnapshot]: IpcRequestContract<
    GameStageProjectRequest,
    Result<GameStageSnapshot>
  >
  [IpcChannel.Game_RunRuntime]: IpcRequestContract<GameStageRunRequest, Result<GameStageSnapshot>>
  [IpcChannel.Game_StopRuntime]: IpcRequestContract<GameStageStopRequest, Result<GameStageSnapshot>>
  [IpcChannel.Game_CaptureScreenshot]: IpcRequestContract<
    GameStageProjectRequest,
    Result<GameStageScreenshotResult>
  >
  [IpcChannel.Game_ReadDebugSnapshot]: IpcRequestContract<
    GameRuntimeSessionRequest,
    Result<GameStageDebugSnapshot>
  >
  [IpcChannel.Game_SetOverlayVisible]: IpcRequestContract<GameStageOverlayRequest, Result<void>>

  [IpcChannel.Chat_Send]: IpcRequestContract<DesktopChatSendRequest, void>
  [IpcChannel.Chat_HookBridgeReady]: IpcRequestContract<void, void>
  [IpcChannel.Chat_HookBridgePong]: IpcRequestContract<ChatHookBridgePingEvent, void>
  [IpcChannel.Chat_Abort]: IpcRequestContract<ChatAbortRequest, void>
  [IpcChannel.Chat_TranslateThinking]: IpcRequestContract<
    DesktopChatTranslateThinkingRequest,
    Result<ChatTranslateThinkingResponse>
  >
  [IpcChannel.Chat_SummarizeForHandoff]: IpcRequestContract<
    DesktopChatSummarizeForHandoffRequest,
    Result<ChatSummarizeForHandoffResponse>
  >
  [IpcChannel.Chat_GenerateSuggestions]: IpcRequestContract<
    DesktopChatGenerateSuggestionsRequest,
    Result<DesktopChatGenerateSuggestionsResponse>
  >
  [IpcChannel.Chat_TurnContextPeek]: IpcRequestContract<
    DesktopChatTurnContextPeekRequest,
    Nullable<DesktopTurnContextPeekSnapshot>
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
    ChatPersistSessionPayloadsRequest,
    Result<void>
  >
  [IpcChannel.Chat_PersistSessionWorkspacePayloadsSync]: IpcRequestContract<
    ChatPersistSessionPayloadsRequest,
    void
  >
  [IpcChannel.Chat_LoadSessionWorkspacePayloads]: IpcRequestContract<
    ChatLoadSessionPayloadRequest,
    Result<ChatSessionPayloadSnapshot>
  >
  [IpcChannel.Chat_GetContextRetrievalIndexDiagnostics]: IpcRequestContract<
    ChatContextRetrievalIndexDiagnosticsRequest,
    Result<Nullable<ChatContextRetrievalIndexDiagnostics>>
  >
  [IpcChannel.Chat_StartBrowserPreviewStream]: IpcRequestContract<
    ChatBrowserPreviewStreamRequest,
    Result<void>
  >
  [IpcChannel.Chat_StopBrowserPreviewStream]: IpcRequestContract<void, Result<void>>
  [IpcChannel.Chat_SaveSessionState]: IpcRequestContract<ChatSaveSessionStateRequest, Result<void>>
  [IpcChannel.Chat_DeleteSessionState]: IpcRequestContract<DesktopSessionRequest, Result<void>>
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
  [IpcChannel.Chat_SaveFolderRegistrySync]: IpcRequestContract<
    ChatSaveFolderRegistryRequest,
    Result<void>
  >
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
  [IpcChannel.Chat_ListActiveDirectives]: IpcRequestContract<
    ChatActiveContextRequest,
    Result<ActiveContextArtifact[]>
  >
  [IpcChannel.Chat_ArchiveActiveDirective]: IpcRequestContract<
    ChatArchiveActiveDirectiveRequest,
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
    ExternalAgentBridgeDeviceRequest,
    Result<ExternalAgentBridgeStatus>
  >
  [IpcChannel.ExternalAgent_Disconnect]: IpcRequestContract<
    ExternalAgentBridgeDeviceRequest,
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
  [IpcChannel.Config_GetModSettings]: IpcRequestContract<void, Result<ModSettingsValuesByMod>>
  [IpcChannel.Config_PatchModSettings]: IpcRequestContract<
    ModSettingsPatchRequest,
    Result<ModSettingsValuesByMod>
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
    Result<DesktopSkillSummary[]>
  >
  [IpcChannel.Skill_Read]: IpcRequestContract<SkillIdRequest, Result<string>>
  [IpcChannel.Skill_Delete]: IpcRequestContract<SkillIdRequest, Result<DesktopSkillSummary[]>>
  [IpcChannel.Skill_SetEnabled]: IpcRequestContract<
    SkillSetEnabledRequest,
    Result<DesktopSkillSummary[]>
  >
  [IpcChannel.Skill_ImportFile]: IpcRequestContract<void, Result<Nullable<DesktopSkillSummary>>>
  [IpcChannel.Skill_ExportFile]: IpcRequestContract<SkillIdRequest, Result<boolean>>
  [IpcChannel.Skill_RevealInFolder]: IpcRequestContract<SkillIdRequest, Result<void>>
  [IpcChannel.Skill_ListMarket]: IpcRequestContract<void, Result<DesktopModMarketCatalog>>
  [IpcChannel.Skill_InstallFromMarket]: IpcRequestContract<SkillIdRequest, Result<void>>
  [IpcChannel.Skill_UninstallFromMarket]: IpcRequestContract<SkillIdRequest, Result<void>>
  [IpcChannel.CustomAgent_List]: IpcRequestContract<void, Result<DesktopCustomAgentDescriptor[]>>
  [IpcChannel.CustomAgent_Read]: IpcRequestContract<CustomAgentIdRequest, Result<string>>
  [IpcChannel.CustomAgent_Save]: IpcRequestContract<
    CustomAgentSaveRequest,
    Result<DesktopCustomAgentDescriptor>
  >
  [IpcChannel.CustomAgent_Delete]: IpcRequestContract<
    CustomAgentIdRequest,
    Result<DesktopCustomAgentDescriptor[]>
  >
  [IpcChannel.CustomAgent_ImportFile]: IpcRequestContract<
    void,
    Result<Nullable<DesktopCustomAgentDescriptor>>
  >
  [IpcChannel.CustomAgent_RevealInFolder]: IpcRequestContract<CustomAgentIdRequest, Result<void>>
  [IpcChannel.CustomAgent_ListMarket]: IpcRequestContract<void, Result<DesktopModMarketCatalog>>
  [IpcChannel.CustomAgent_InstallFromMarket]: IpcRequestContract<CustomAgentIdRequest, Result<void>>
  [IpcChannel.CustomAgent_UninstallFromMarket]: IpcRequestContract<
    CustomAgentIdRequest,
    Result<void>
  >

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

  [IpcChannel.Memory_GetStoreOverview]: IpcRequestContract<void, Result<MemoryStoreOverview>>
  [IpcChannel.Memory_GetTreeDiagnostics]: IpcRequestContract<
    void,
    Result<MemoryTreeDiagnosticsSnapshot>
  >
  [IpcChannel.Memory_ConsolidateNow]: IpcRequestContract<void, Result<MemoryTreeDreamRunSummary>>
  [IpcChannel.Memory_RebuildDerivedIndexes]: IpcRequestContract<
    void,
    Result<readonly MemoryDerivedIndexRebuildSummary[]>
  >
  [IpcChannel.Memory_ExcludeSession]: IpcRequestContract<
    [sessionId: string],
    Result<MemorySessionExclusionSummary>
  >
  [IpcChannel.Memory_GetSessionCapture]: IpcRequestContract<
    [sessionId: string],
    Result<SessionMemoryCaptureState>
  >
  [IpcChannel.Memory_SetSessionCapture]: IpcRequestContract<
    [sessionId: string, override: Nullable<boolean>],
    Result<SessionMemoryCaptureState>
  >

  [IpcChannel.Tool_GetOverview]: IpcRequestContract<void, Result<DesktopToolOverview>>

  [IpcChannel.Model_ListProviderModels]: IpcRequestContract<
    ListProviderModelsRequest,
    Result<ProviderModelCatalog>
  >
  [IpcChannel.Model_ValidateProviderRuntime]: IpcRequestContract<
    ValidateProviderRuntimeRequest,
    Result<{ ok: boolean; message: Nullable<string> }>
  >

  [IpcChannel.Project_ListDirectory]: IpcRequestContract<
    WorkspaceProjectListDirectoryRequest,
    Result<WorkspaceProjectListDirectoryResult>
  >
  [IpcChannel.Project_ReadFile]: IpcRequestContract<
    WorkspaceProjectReadFileRequest,
    Result<WorkspaceProjectReadFileResult>
  >
  [IpcChannel.Project_SyncCodeGraph]: IpcRequestContract<
    WorkspaceProjectCodeGraphSyncRequest,
    Result<WorkspaceProjectCodeGraphSyncResult>
  >
  [IpcChannel.Project_SearchEntries]: IpcRequestContract<
    WorkspaceProjectSearchEntriesRequest,
    Result<WorkspaceProjectSearchEntriesResult>
  >
  [IpcChannel.Project_SearchContent]: IpcRequestContract<
    WorkspaceProjectSearchContentRequest,
    Result<WorkspaceProjectSearchContentResult>
  >
  [IpcChannel.Project_RunCommand]: IpcRequestContract<
    WorkspaceProjectRunCommandRequest,
    Result<WorkspaceProjectRunCommandResult>
  >

  [IpcChannel.Desktop_GetSpaceOverview]: IpcRequestContract<DesktopSessionRequest, Result<DesktopSpaceOverview>>
  [IpcChannel.System_ListMods]: IpcRequestContract<void, Result<SystemModOverview>>
  [IpcChannel.System_SetModEnabled]: IpcRequestContract<
    SystemSetModEnabledRequest,
    Result<SystemSetModEnabledResult>
  >
  [IpcChannel.System_InstallModFromDirectory]: IpcRequestContract<
    SystemInstallModFromDirectoryRequest,
    Result<SystemInstallModResult>
  >
  [IpcChannel.System_UninstallMod]: IpcRequestContract<
    SystemUninstallModRequest,
    Result<SystemUninstallModResult>
  >
  [IpcChannel.System_RollbackMod]: IpcRequestContract<
    SystemRollbackModRequest,
    Result<SystemInstallModResult>
  >
  [IpcChannel.System_RevokeModPermission]: IpcRequestContract<
    SystemRevokeModPermissionRequest,
    Result<SystemRevokeModPermissionResult>
  >
  [IpcChannel.System_InvokeModCapability]: IpcRequestContract<
    ModCapabilityInvocationRequest,
    Result<ModCapabilityInvocationResult>
  >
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
  [IpcChannel.Browser_GetWorkspaceArtifacts]: IpcRequestContract<
    DesktopBrowserWorkspaceArtifactsRequest,
    Result<BrowserWorkspaceArtifactsOverview>
  >
  [IpcChannel.Browser_ManageUserScripts]: IpcRequestContract<
    DesktopBrowserUserScriptsRequest,
    Result<BrowserUserScriptMutationResult>
  >
  [IpcChannel.Browser_ReadWorkspaceFile]: IpcRequestContract<
    DesktopBrowserWorkspaceFileRequest,
    Result<ProjectReadFileResult>
  >
  [IpcChannel.Browser_GetRecipeSkeletonPreview]: IpcRequestContract<
    DesktopBrowserRecipeSkeletonPreviewRequest,
    Result<BrowserRecipeSkeletonPreview>
  >
  [IpcChannel.Browser_DryRunRecipe]: IpcRequestContract<
    DesktopBrowserRecipeSkeletonPreviewRequest,
    Result<BrowserRecipeDryRunSummary>
  >
  [IpcChannel.Browser_SaveRecipeStepFromSelection]: IpcRequestContract<
    BrowserSaveRecipeStepRequest,
    Result<BrowserSaveRecipeStepResult>
  >
  [IpcChannel.Browser_AttachPage]: IpcRequestContract<
    DesktopBrowserPagePresentationRequest,
    Result<BrowserPageWindowState>
  >
  [IpcChannel.Browser_LaunchExternalPage]: IpcRequestContract<
    DesktopBrowserPageLaunchRequest,
    Result<BrowserPageWindowState>
  >
  [IpcChannel.Browser_DetachPage]: IpcRequestContract<
    DesktopBrowserPageRuntimeRequest,
    Result<BrowserPageWindowState>
  >
  [IpcChannel.Browser_NavigatePage]: IpcRequestContract<
    DesktopBrowserPageNavigationRequest,
    Result<BrowserPageNavigationResult>
  >
  [IpcChannel.Browser_SetViewport]: IpcRequestContract<
    DesktopBrowserViewportRequest,
    Result<BrowserViewportResult>
  >
  [IpcChannel.Browser_EnterSite]: IpcRequestContract<
    DesktopBrowserSiteRequest,
    Result<DesktopSpaceOverview>
  >
  [IpcChannel.Browser_CapturePageScreenshot]: IpcRequestContract<
    DesktopBrowserScreenshotRequest,
    Result<BrowserScreenshotArtifact>
  >
  [IpcChannel.Browser_LeaveSite]: IpcRequestContract<
    DesktopSessionRequest,
    Result<DesktopSpaceOverview>
  >
  [IpcChannel.Development_GetWorkspaceRoot]: IpcRequestContract<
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
  [IpcChannel.Project_GetFileChangePreview]: IpcRequestContract<
    DesktopProjectFileChangeRequest,
    Result<DesktopProjectFileChangePreviewResult>
  >
  [IpcChannel.Project_RollbackFileChange]: IpcRequestContract<
    DesktopProjectFileChangeRequest,
    Result<DesktopProjectFileRollbackResult>
  >
  [IpcChannel.Project_RestoreFileChange]: IpcRequestContract<
    DesktopProjectFileChangeRequest,
    Result<DesktopProjectFileRestoreResult>
  >
  [IpcChannel.Project_CaptureCheckpoint]: IpcRequestContract<
    DesktopProjectCheckpointCaptureRequest,
    Result<DesktopProjectCheckpointCaptureResult>
  >
  [IpcChannel.Project_RestoreCheckpoint]: IpcRequestContract<
    DesktopProjectCheckpointRestoreRequest,
    Result<DesktopProjectCheckpointRestoreResult>
  >
  [IpcChannel.Project_DiffCheckpoint]: IpcRequestContract<
    DesktopProjectCheckpointDiffRequest,
    Result<DesktopProjectCheckpointDiffResult>
  >
  [IpcChannel.Project_DeleteCheckpoint]: IpcRequestContract<
    DesktopProjectCheckpointDeleteRequest,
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
  [IpcChannel.Project_CreateDirectory]: IpcRequestContract<{ name: string }, Result<string>>
  [IpcChannel.Project_RescanDiscovery]: IpcRequestContract<
    DesktopSessionRequest | undefined,
    Result<DesktopProjectRescanResult>
  >
  [IpcChannel.System_DeleteSession]: IpcRequestContract<DesktopSessionRequest, Result<void>>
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
  [IpcChannel.Project_AddRoot]: IpcRequestContract<
    DesktopProjectRootMutationRequest,
    Result<DesktopSpaceOverview>
  >
  [IpcChannel.Project_RemoveRoot]: IpcRequestContract<
    DesktopProjectRootMutationRequest,
    Result<DesktopSpaceOverview>
  >
  [IpcChannel.Project_SetActiveRoot]: IpcRequestContract<
    DesktopProjectRootMutationRequest,
    Result<DesktopSpaceOverview>
  >
  [IpcChannel.System_SetSystemWorkspaceActive]: IpcRequestContract<
    DesktopSessionRequest,
    Result<DesktopSpaceOverview>
  >
  [IpcChannel.Project_GetGitSummary]: IpcRequestContract<
    DesktopSessionRequest,
    Result<DesktopProjectGitSummary>
  >
  [IpcChannel.Project_GetGitSummaryAtPath]: IpcRequestContract<
    DesktopProjectGitSummaryAtPathRequest,
    Result<DesktopProjectGitSummary>
  >
  [IpcChannel.Project_GetGitSummaries]: IpcRequestContract<
    DesktopSessionRequest,
    Result<DesktopProjectGitSummariesResult>
  >
  [IpcChannel.Project_GetGitLineStats]: IpcRequestContract<
    DesktopSessionRequest,
    Result<DesktopProjectGitLineStatsSnapshot>
  >
  [IpcChannel.Project_GetGitDiff]: IpcRequestContract<
    DesktopProjectGitDiffRequest,
    Result<DesktopProjectGitDiffResult>
  >
  [IpcChannel.Project_GetGitFileAtCommit]: IpcRequestContract<
    DesktopProjectGitFileAtCommitRequest,
    Result<DesktopProjectGitFileAtCommitResult>
  >
  [IpcChannel.Project_GetGitLog]: IpcRequestContract<
    DesktopProjectGitLogRequest,
    Result<DesktopProjectGitLogResult>
  >
  [IpcChannel.Project_GenerateGitCommitMessage]: IpcRequestContract<
    DesktopProjectGitCommitMessageRequest,
    Result<DesktopProjectGitCommitMessageResult>
  >
  [IpcChannel.Project_CommitGitChanges]: IpcRequestContract<
    DesktopProjectGitCommitRequest,
    Result<DesktopProjectGitCommitResult>
  >
  [IpcChannel.Project_PerformGitFileAction]: IpcRequestContract<
    DesktopProjectGitFileActionRequest,
    Result<DesktopProjectGitFileActionResult>
  >
  [IpcChannel.Project_InitializeGitRepository]: IpcRequestContract<
    DesktopProjectGitInitializeRepositoryRequest,
    Result<DesktopProjectGitInitializeRepositoryResult>
  >
  [IpcChannel.Project_CreateGitBranch]: IpcRequestContract<
    DesktopProjectGitCreateBranchRequest,
    Result<DesktopProjectGitCreateBranchResult>
  >
  [IpcChannel.Project_SwitchGitBranch]: IpcRequestContract<
    DesktopProjectGitSwitchBranchRequest,
    Result<DesktopProjectGitSwitchBranchResult>
  >
  [IpcChannel.Project_PerformGitRemoteAction]: IpcRequestContract<
    DesktopProjectGitRemoteActionRequest,
    Result<DesktopProjectGitRemoteActionResult>
  >
}

export type IpcEventContracts = {
  [IpcChannel.App_UpdateStateChanged]: IpcEventContract<DesktopUpdateState>
  [IpcChannel.App_BrowserPreviewWindowsChanged]: IpcEventContract<
    AppBrowserPreviewWindowIdentity[]
  >
  [IpcChannel.App_BackendLogNotification]: IpcEventContract<BackendLogNotificationEvent>
  [IpcChannel.Account_SessionInvalidated]: IpcEventContract<{
    readonly reason: 'session-replaced' | 'device-revoked'
  }>
  [IpcChannel.Chat_StreamDelta]: IpcEventContract<ChatStreamDeltaEnvelope>
  [IpcChannel.Chat_StreamEvent]: IpcEventContract<ChatStreamEventEnvelope>
  [IpcChannel.Chat_HookSendTask]: IpcEventContract<DesktopChatHookSendTaskEvent>
  [IpcChannel.Chat_HookFocusSession]: IpcEventContract<ChatHookFocusSessionEvent>
  [IpcChannel.Chat_HookBridgePing]: IpcEventContract<ChatHookBridgePingEvent>
  [IpcChannel.Chat_HookProvideGuidance]: IpcEventContract<ChatHookProvideGuidanceEvent>
  [IpcChannel.Chat_HookResolveConfirmation]: IpcEventContract<ChatHookResolveConfirmationEvent>
  [IpcChannel.Chat_HookArmHandoff]: IpcEventContract<ChatHookArmHandoffEvent>
  [IpcChannel.Chat_HookResolveHandoff]: IpcEventContract<ChatHookResolveHandoffEvent>
  [IpcChannel.Onboarding_GuideCommand]: IpcEventContract<OnboardingGuideCommandEvent>
  [IpcChannel.Onboarding_VoiceGuideFeature]: IpcEventContract<PetVoiceGuideFeatureRequest>
  [IpcChannel.Onboarding_VoiceTourCommand]: IpcEventContract<PetOnboardingTourCommandRequest>
  [IpcChannel.Pet_ChatReply]: IpcEventContract<PetChatReplyEvent>
  [IpcChannel.Chat_BrowserPreviewEvent]: IpcEventContract<BrowserPagePreviewStreamEvent>
  [IpcChannel.Chat_TurnContextChanged]: IpcEventContract<ChatTurnContextChangedEvent>
  [IpcChannel.Chat_ActiveDirectivesChanged]: IpcEventContract<ChatActiveDirectivesChangedEvent>
  [IpcChannel.Chat_FlaggedTaskChanged]: IpcEventContract<FlaggedTaskChangedEvent>
  [IpcChannel.ExternalAgent_BridgeEvent]: IpcEventContract<ExternalAgentBridgeEvent>
  [IpcChannel.Scheduler_TasksChanged]: IpcEventContract<ScheduledTasksChangedEvent>
  [IpcChannel.Project_CommandOutput]: IpcEventContract<WorkspaceProjectCommandOutputEvent>
  [IpcChannel.Browser_SiteChanged]: IpcEventContract<DesktopBrowserSiteChangedEvent>
  [IpcChannel.Browser_ViewportChanged]: IpcEventContract<DesktopBrowserViewportChangedEvent>
  [IpcChannel.Project_RootsChanged]: IpcEventContract<DesktopProjectRootsChangedEvent>
  [IpcChannel.Project_FilesChanged]: IpcEventContract<DesktopProjectFilesChangedEvent>
  [IpcChannel.System_BackgroundTasksChanged]: IpcEventContract<SystemBackgroundTasksChangedEvent>
  [IpcChannel.Config_ChangedExternally]: IpcEventContract<{ key: 'chat' | 'system' }>
  [IpcChannel.System_AppResourcePluginsChanged]: IpcEventContract<AppResourcePluginCatalog>
  [IpcChannel.System_CliConnectorsChanged]: IpcEventContract<CliConnectorCatalog>
  [IpcChannel.Skill_Changed]: IpcEventContract<DesktopSkillSummary[]>
  [IpcChannel.Skill_MarketChanged]: IpcEventContract<DesktopModMarketCatalog>
  [IpcChannel.CustomAgent_Changed]: IpcEventContract<DesktopCustomAgentDescriptor[]>
  [IpcChannel.CustomAgent_MarketChanged]: IpcEventContract<DesktopModMarketCatalog>
  [IpcChannel.Game_RuntimeStateChanged]: IpcEventContract<GameRuntimeStateChangedEvent>
}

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
