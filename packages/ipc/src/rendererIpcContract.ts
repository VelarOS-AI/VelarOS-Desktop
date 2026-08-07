import type {
  ActiveContextArtifact,
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceReport,
  AppLocale,
  BackendLogNotificationEvent,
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
  BrowserCaptureScreenshotOptions,
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPagePreviewStreamEvent,
  BrowserPageWindowState,
  BrowserRecipeDryRunSummary,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserViewportOptions,
  BrowserViewportResult,
  BrowserWorkspaceArtifactKind,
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
import type {
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatSaveSessionStateRequest,
  ChatSessionStateDiskEntry,
  ChatStartupSessionStateResponse,
} from './chatPersistenceContracts'
import type {
  AppBrowserPreviewWindowMoveRequest,
  AppBrowserPreviewWindowRequest,
  AppOpenPetWindowRequest,
  AppOpenSettingsWindowRequest,
  CustomAgentIdRequest,
  CustomAgentSaveRequest,
  DesktopUpdateState,
  PetChatReplyEvent,
  PetChatSendRequest,
  PetChatSendResult,
  PetOnboardingTourCommandRequest,
  PetOnboardingTourContext,
  PetOpenContextMenuRequest,
  PetVoiceGuideFeatureRequest,
  PetWindowMoveRequest,
  PetWindowResizeResult,
  SkillIdRequest,
  SystemInstallAppResourcePluginRequest,
  SystemInstallCliConnectorRequest,
  SystemListCliConnectorsRequest,
  SystemSetAppResourcePluginEnabledRequest,
} from './contracts'
import type {
  AgentEngineComposerCapabilities,
  AgentEngineId,
  AgentEngineModelCatalog,
  AgentEngineProbeReport,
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
  ChatConfig,
  CloudAccountBenefitsSnapshot,
  CloudAccountGoogleSignInRequest,
  CloudAccountPageTarget,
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
  DesktopBrowserConfig,
  DesktopBrowserPageLaunchRequest,
  DesktopBrowserSiteChangedEvent,
  DesktopBrowserViewportChangedEvent,
  DesktopBrowserWorkspaceFileRequest,
  DesktopCustomAgentDescriptor,
  DesktopModMarketCatalog,
  DesktopProjectConfig,
  DesktopProjectFileChangePreviewResult,
  DesktopProjectFileRestoreResult,
  DesktopProjectFileRollbackResult,
  DesktopProjectFilesChangedEvent,
  DesktopProjectGitCommitMessageResult,
  DesktopProjectGitCommitResult,
  DesktopProjectGitCreateBranchResult,
  DesktopProjectGitDiffRequest,
  DesktopProjectGitDiffResult,
  DesktopProjectGitFileActionRequest,
  DesktopProjectGitFileActionResult,
  DesktopProjectGitFileAtCommitRequest,
  DesktopProjectGitFileAtCommitResult,
  DesktopProjectGitInitializeRepositoryResult,
  DesktopProjectGitLineStatsSnapshot,
  DesktopProjectGitLogRequest,
  DesktopProjectGitLogResult,
  DesktopProjectGitRemoteActionRequest,
  DesktopProjectGitRemoteActionResult,
  DesktopProjectGitSummariesResult,
  DesktopProjectGitSummary,
  DesktopProjectGitSwitchBranchResult,
  DesktopProjectRootAddOptions,
  DesktopProjectRootsChangedEvent,
  DesktopProjectRootScope,
  DesktopSkillSummary,
  DesktopSpaceOverview,
  DesktopToolOverview,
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
  SystemConfig,
  SystemDefaultEditorOption,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemLocalAttachmentFileWriteRequest,
  SystemLocalAttachmentFileWriteResult,
  SystemLocalSpeechTranscriptionRequest,
  SystemLocalSpeechTranscriptionResult,
  SystemNotificationPermissionStatus,
  SystemOpenPathOptions,
  SystemRelaunchAppRequest,
  SystemSessionBackgroundTasksTerminateResult,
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
  SystemInstallModFromDirectoryRequest,
  SystemInstallModResult,
  SystemModOverview,
  SystemRevokeModPermissionRequest,
  SystemRevokeModPermissionResult,
  SystemRollbackModRequest,
  SystemSetModEnabledRequest,
  SystemSetModEnabledResult,
  SystemUninstallModRequest,
  SystemUninstallModResult,
} from './desktopSystemContracts'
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

export interface RendererIpcMethodTable {
  probeAgentEngine: (engineId: AgentEngineId) => Promise<Result<AgentEngineProbeReport>>
  /**
   * 代跑引擎自己的登录命令：CLI 打开浏览器走 OAuth，授权完成后回一份**新的**探针报告。
   *
   * 凭据不经过这条通道——主进程既不读也不存，界面拿到的只有「现在就绪没有」。
   */
  loginAgentEngine: (engineId: AgentEngineId) => Promise<Result<AgentEngineProbeReport>>
  readAgentEngineComposerCapabilities: (
    engineId: AgentEngineId
  ) => Promise<Result<AgentEngineComposerCapabilities>>
  listAgentEngineModels: (
    engineId: AgentEngineId,
    refresh?: boolean
  ) => Promise<Result<AgentEngineModelCatalog>>
  getVersion: () => Promise<string>
  getUpdateState: () => Promise<Result<DesktopUpdateState>>
  checkForUpdates: () => Promise<Result<DesktopUpdateState>>
  downloadUpdate: () => Promise<Result<DesktopUpdateState>>
  restartToUpdate: () => Promise<Result<void>>
  /** 硬刷新当前窗口（绕过 HTTP 缓存）：用于陈旧模块 chunk 自愈，普通 reload 命中 immutable 缓存无效。 */
  reloadWindowIgnoringCache: () => Promise<void>
  onUpdateStateChanged: (listener: (state: DesktopUpdateState) => void) => () => void
  openChatWindow: () => Promise<void>
  openSettingsWindow: (request?: AppOpenSettingsWindowRequest) => Promise<void>
  openPetWindow: (request?: AppOpenPetWindowRequest) => Promise<void>
  petSetAuthenticationReady: (ready: boolean) => Promise<void>
  petDismiss: () => Promise<void>
  petOpenContextMenu: (request: PetOpenContextMenuRequest) => Promise<void>
  getPetState: () => Promise<{ enabled: boolean }>
  petSetExpanded: (expanded: boolean) => Promise<PetWindowResizeResult>
  petMove: (position: PetWindowMoveRequest) => void
  petSetMousePassthrough: (passthrough: boolean) => void
  petChat: (request: PetChatSendRequest) => Promise<PetChatSendResult>
  onPetChatReply: (listener: (event: PetChatReplyEvent) => void) => () => void
  petShowVoiceGuideFeature: (
    request: PetVoiceGuideFeatureRequest
  ) => Promise<{ dispatched: boolean }>
  onPetVoiceGuideFeature: (listener: (event: PetVoiceGuideFeatureRequest) => void) => () => void
  petControlOnboardingTour: (
    request: PetOnboardingTourCommandRequest
  ) => Promise<{ dispatched: boolean }>
  onPetVoiceTourCommand: (listener: (event: PetOnboardingTourCommandRequest) => void) => () => void
  petGetOnboardingTourContext: () => Promise<Nullable<PetOnboardingTourContext>>
  setPetOnboardingTourContext: (
    context: Nullable<PetOnboardingTourContext>
  ) => Promise<{ updated: boolean }>
  toggleBrowserPreviewWindow: (request: AppBrowserPreviewWindowRequest) => Promise<boolean>
  getBrowserPreviewWindows: () => Promise<AppBrowserPreviewWindowIdentity[]>
  closeBrowserPreviewWindow: () => Promise<void>
  setBrowserPreviewAspectRatio: (aspectRatio: number) => Promise<void>
  activateBrowserPreviewWindow: () => void
  moveBrowserPreviewWindow: (position: AppBrowserPreviewWindowMoveRequest) => void
  onBrowserPreviewWindowsChanged: (
    listener: (windows: AppBrowserPreviewWindowIdentity[]) => void
  ) => () => void
  onBackendLogNotification: (listener: (event: BackendLogNotificationEvent) => void) => () => void

  signInCloudAccount: (request: CloudAccountSignInRequest) => Promise<Result<CloudAccountSnapshot>>
  signInCloudAccountWithGoogle: (
    request?: CloudAccountGoogleSignInRequest
  ) => Promise<Result<CloudAccountSnapshot>>
  signOutCloudAccount: () => Promise<Result<void>>
  getCloudAccountSnapshot: () => Promise<Result<CloudAccountSnapshot>>
  getCloudAccountBenefits: () => Promise<Result<CloudAccountBenefitsSnapshot>>
  getCloudModelPricing: () => Promise<Result<ModelPricingCatalog>>
  getCloudModelBilling: (
    query?: CloudModelBillingQuery
  ) => Promise<Result<CloudModelBillingSummary>>
  updateCloudManagedModelTier: (
    tier: CloudManagedModelTier
  ) => Promise<Result<CloudManagedModelConfig>>
  redeemCloudAccountCode: (code: string) => Promise<Result<CloudRedeemCodeResult>>
  submitCloudAccountFeedback: (input: CloudFeedbackSubmission) => Promise<Result<{ id: string }>>
  askCloudAccountSupport: (
    input: CloudSupportChatRequest
  ) => Promise<Result<CloudSupportChatResponse>>
  openCloudWebsitePage: (target: CloudWebsitePageTarget) => Promise<Result<void>>
  openCloudAccountPage: (target: CloudAccountPageTarget) => Promise<Result<void>>
  onCloudAccountSessionInvalidated: (
    listener: (event: { readonly reason: 'session-replaced' | 'device-revoked' }) => void
  ) => () => void

  getGameRuntimeState: (request: GameRuntimeSessionRequest) => Promise<Result<GameRuntimeState>>
  attachGameRuntimePage: (
    request: GameRuntimePagePresentationRequest
  ) => Promise<Result<GameRuntimeState>>
  detachGameRuntimePage: (request: GameRuntimeSessionRequest) => Promise<Result<GameRuntimeState>>
  reloadGameRuntimePage: (request: GameStageProjectRequest) => Promise<Result<GameStageSnapshot>>
  onGameRuntimeStateChanged: (listener: (event: GameRuntimeStateChangedEvent) => void) => () => void
  getGameStageSnapshot: (request: GameStageProjectRequest) => Promise<Result<GameStageSnapshot>>
  runGameRuntime: (request: GameStageRunRequest) => Promise<Result<GameStageSnapshot>>
  stopGameRuntime: (request: GameStageStopRequest) => Promise<Result<GameStageSnapshot>>
  captureGameScreenshot: (
    request: GameStageProjectRequest
  ) => Promise<Result<GameStageScreenshotResult>>
  readGameDebugSnapshot: (
    request: GameRuntimeSessionRequest
  ) => Promise<Result<GameStageDebugSnapshot>>
  setGameOverlayVisible: (request: GameStageOverlayRequest) => Promise<Result<void>>

  // Chat
  sendChat: (request: DesktopChatSendRequest) => Promise<void>
  abortChat: (input: string | { sessionId: string }) => Promise<void>
  translateThinking: (
    request: DesktopChatTranslateThinkingRequest
  ) => Promise<Result<ChatTranslateThinkingResponse>>
  summarizeSessionForHandoff: (
    request: DesktopChatSummarizeForHandoffRequest
  ) => Promise<Result<ChatSummarizeForHandoffResponse>>
  generateChatSuggestions: (
    request: DesktopChatGenerateSuggestionsRequest
  ) => Promise<Result<DesktopChatGenerateSuggestionsResponse>>
  turnContextPeek: (
    request: DesktopChatTurnContextPeekRequest
  ) => Promise<Nullable<DesktopTurnContextPeekSnapshot>>
  onTurnContextChanged: (cb: (event: ChatTurnContextChangedEvent) => void) => () => void
  listFlaggedTasks: (sessionId: string) => Promise<Result<FlaggedTaskRecord[]>>
  listFlaggedTasksByRoot: (workspaceRoot: Nullable<string>) => Promise<Result<FlaggedTaskRecord[]>>
  getFlaggedTaskDetail: (taskId: string) => Promise<Result<FlaggedTaskDetail>>
  acceptFlaggedTask: (taskId: string) => Promise<Result<FlaggedTaskRecord>>
  acceptFlaggedTasks: (taskIds: string[]) => Promise<Result<FlaggedTaskRecord[]>>
  dismissFlaggedTask: (taskId: string) => Promise<Result<FlaggedTaskRecord>>
  onFlaggedTaskChanged: (cb: (event: FlaggedTaskChangedEvent) => void) => () => void
  saveSessionState: (request: ChatSaveSessionStateRequest) => Promise<Result<void>>
  deleteSessionState: (sessionId: string) => Promise<Result<void>>
  saveSessionStateSync: (request: ChatSaveSessionStateRequest) => void
  loadAllSessionStates: () => Promise<Result<ChatSessionStateDiskEntry[]>>
  loadStartupSessionState: () => Promise<Result<ChatStartupSessionStateResponse>>
  saveFolderRegistry: (request: ChatSaveFolderRegistryRequest) => Promise<Result<void>>
  saveFolderRegistrySync: (request: ChatSaveFolderRegistryRequest) => Result<void>
  loadFolderRegistry: () => Promise<Result<Nullable<ChatFolderRegistrySnapshot>>>
  searchSessions: (request: ChatSessionSearchRequest) => Promise<Result<ChatSessionSearchResponse>>
  loadOlderMessages: (
    request: ChatLoadOlderMessagesRequest
  ) => Promise<Result<ChatLoadOlderMessagesResponse>>
  loadWorkerThreadDetail: (
    request: ChatLoadWorkerThreadDetailRequest
  ) => Promise<Result<ChatLoadWorkerThreadDetailResponse>>
  persistChatSessionWorkspacePayloads: (
    request: ChatPersistSessionPayloadsRequest
  ) => Promise<Result<void>>
  persistChatSessionWorkspacePayloadsSync: (request: ChatPersistSessionPayloadsRequest) => void
  loadChatSessionWorkspacePayloads: (
    sessionId: string
  ) => Promise<Result<ChatSessionPayloadSnapshot>>
  getChatContextRetrievalIndexDiagnostics: (
    input: string | ChatContextRetrievalIndexDiagnosticsRequest
  ) => Promise<Result<Nullable<ChatContextRetrievalIndexDiagnostics>>>
  startBrowserPreviewStream: (
    request: ChatBrowserPreviewStreamRequest
  ) => Promise<Result<void>>
  stopBrowserPreviewStream: () => Promise<Result<void>>
  onBrowserPreviewEvent: (
    listener: (event: BrowserPagePreviewStreamEvent) => void
  ) => () => void
  listActiveContext: (sessionId: string) => Promise<Result<ActiveContextArtifact[]>>
  listActiveDirectives: (sessionId: string) => Promise<Result<ActiveContextArtifact[]>>
  archiveActiveDirective: (
    request: ChatArchiveActiveDirectiveRequest
  ) => Promise<Result<ActiveContextArtifact[]>>
  onActiveDirectivesChanged: (
    listener: (event: ChatActiveDirectivesChangedEvent) => void
  ) => () => void
  assessActiveContextGovernance: (
    request: ChatAssessActiveContextGovernanceRequest
  ) => Promise<Result<ActiveContextGovernanceReport>>
  applyActiveContextGovernance: (
    request: ChatApplyActiveContextGovernanceRequest
  ) => Promise<Result<ActiveContextGovernanceApplyResult>>
  archiveActiveContext: (
    request: ChatArchiveActiveContextRequest
  ) => Promise<Result<ActiveContextArtifact[]>>
  updateGoalLifecycle: (
    request: ChatUpdateGoalLifecycleRequest
  ) => Promise<Result<ChatUpdateGoalLifecycleResponse>>
  getGoalLifecycle: (
    request: ChatGetGoalLifecycleRequest
  ) => Promise<Result<ChatGetGoalLifecycleResponse>>
  provideExecutionInput: (request: ExecutionProvideInputRequest) => Promise<void>
  provideExecutionGuidance: (request: ExecutionProvideGuidanceRequest) => Promise<void>
  resolveExecutionConfirmation: (request: ExecutionResolveConfirmationRequest) => Promise<void>
  hasPendingExecutionInteraction: (
    request: ExecutionHasPendingInteractionRequest
  ) => Promise<Result<ExecutionHasPendingInteractionResult>>
  abortSubAgentWorker: (
    request: ExecutionAbortSubAgentWorkerRequest
  ) => Promise<Result<ExecutionAbortSubAgentWorkerResult>>
  relaySubAgentGuidance: (
    request: ExecutionRelaySubAgentGuidanceRequest
  ) => Promise<Result<ExecutionRelaySubAgentGuidanceResult>>
  getExternalAgentBridgeStatus: (
    request: ExternalAgentBridgeSessionRequest
  ) => Promise<Result<ExternalAgentBridgeStatus>>
  startExternalAgentBridgePairing: (
    request: ExternalAgentBridgeDeviceRequest
  ) => Promise<Result<ExternalAgentBridgeStatus>>
  disconnectExternalAgentBridge: (
    request: ExternalAgentBridgeDeviceRequest
  ) => Promise<Result<ExternalAgentBridgeStatus>>
  onExternalAgentBridgeEvent: (listener: (event: ExternalAgentBridgeEvent) => void) => () => void
  listVelarHookEvents: (query?: VelarHookEventQuery) => Promise<Result<VelarHookSnapshot>>
  invokeVelarHookCommand: (command: VelarHookCommand) => Promise<Result<VelarHookCommandResult>>
  onGuideCommand: (listener: (event: OnboardingGuideCommandEvent) => void) => () => void
  submitGuideResult: (result: VelarHookGuideBubbleResult) => Promise<Result<void>>
  listProjectDirectory: (
    request: WorkspaceProjectListDirectoryRequest
  ) => Promise<Result<WorkspaceProjectListDirectoryResult>>
  readProjectFile: (
    request: WorkspaceProjectReadFileRequest
  ) => Promise<Result<WorkspaceProjectReadFileResult>>
  syncProjectCodeGraph: (
    request: WorkspaceProjectCodeGraphSyncRequest
  ) => Promise<Result<WorkspaceProjectCodeGraphSyncResult>>
  searchProjectEntries: (
    request: WorkspaceProjectSearchEntriesRequest
  ) => Promise<Result<WorkspaceProjectSearchEntriesResult>>
  searchProjectContent: (
    request: WorkspaceProjectSearchContentRequest
  ) => Promise<Result<WorkspaceProjectSearchContentResult>>
  runProjectCommand: (
    request: WorkspaceProjectRunCommandRequest
  ) => Promise<Result<WorkspaceProjectRunCommandResult>>
  onProjectCommandOutput: (cb: (event: WorkspaceProjectCommandOutputEvent) => void) => () => void
  onProjectFilesChanged: (cb: (event: DesktopProjectFilesChangedEvent) => void) => () => void
  onProjectRootsChanged: (cb: (event: DesktopProjectRootsChangedEvent) => void) => () => void
  onStreamDelta: (cb: (envelope: ChatStreamDeltaEnvelope) => void) => () => void
  onStreamEvent: (cb: (envelope: ChatStreamEventEnvelope) => void) => () => void
  onHookSendTask: (cb: (event: DesktopChatHookSendTaskEvent) => void) => () => void
  /** hook 可见性操作的会话选中通知：renderer 把目标会话切成 UI 当前选中（等价侧边栏点击）。 */
  onHookFocusSession: (cb: (event: ChatHookFocusSessionEvent) => void) => () => void
  /** hook 桥订阅就绪上报：主进程等到该信号后才向本窗口投递 hook 任务事件。 */
  hookBridgeReady: () => Promise<void>
  /** hook 桥活性 ping：主进程 bridge_ping 命令的 renderer 侧探测事件（收到即回 pong）。 */
  onHookBridgePing: (cb: (event: ChatHookBridgePingEvent) => void) => () => void
  /** hook 桥活性 pong 回执：以同 nonce 回应 ping，证明桥监听真在消费事件。 */
  hookBridgePong: (payload: ChatHookBridgePingEvent) => Promise<void>
  onHookProvideGuidance: (cb: (event: ChatHookProvideGuidanceEvent) => void) => () => void
  onHookResolveConfirmation: (cb: (event: ChatHookResolveConfirmationEvent) => void) => () => void
  onHookArmHandoff: (cb: (event: ChatHookArmHandoffEvent) => void) => () => void
  onHookResolveHandoff: (cb: (event: ChatHookResolveHandoffEvent) => void) => () => void
  getChatStreamSnapshots: (request?: ChatStreamSnapshotRequest) => Promise<ChatStreamSnapshot[]>
  onBrowserSiteChanged: (cb: (event: DesktopBrowserSiteChangedEvent) => void) => () => void
  onBrowserViewportChanged: (cb: (event: DesktopBrowserViewportChangedEvent) => void) => () => void

  // Config
  getConfig: <K extends ConfigKeyValue>(key: K) => Promise<Result<AppConfigMap[K]>>
  setConfig: <K extends ConfigKeyValue>(key: K, value: AppConfigMap[K]) => Promise<Result<void>>
  getChatConfig: () => Promise<Result<ChatConfig>>
  setChatConfig: (config: ChatConfig) => Promise<Result<void>>
  getSystemConfig: () => Promise<Result<SystemConfig>>
  setSystemConfig: (config: SystemConfig) => Promise<Result<void>>
  getProjectConfig: () => Promise<Result<DesktopProjectConfig>>
  setProjectConfig: (config: DesktopProjectConfig) => Promise<Result<void>>
  getBrowserConfig: () => Promise<Result<DesktopBrowserConfig>>
  setBrowserConfig: (config: DesktopBrowserConfig) => Promise<Result<void>>
  /** mod 设置值全量分片（`mods.<modId>.*`）；值原样保真，类型归一在渲染取值那一刻。 */
  getModSettings: () => Promise<Result<ModSettingsValuesByMod>>
  /** 只合并进一个 mod 的分片，回写后的全量视图当返回值，免二次拉取。 */
  patchModSettings: (request: ModSettingsPatchRequest) => Promise<Result<ModSettingsValuesByMod>>
  getRealtimeAudioSettings: () => Promise<Result<RealtimeAudioSettingsSnapshot>>
  updateRealtimeAudioSettings: (
    request: RealtimeAudioSettingsUpdateRequest
  ) => Promise<Result<RealtimeAudioSettingsSnapshot>>
  createRealtimeAudioClientSecret: (
    request?: RealtimeAudioClientSecretRequest
  ) => Promise<Result<RealtimeAudioClientSecret>>
  createRealtimeAudioWebRtcCall: (
    request: RealtimeAudioWebRtcCallRequest
  ) => Promise<Result<RealtimeAudioWebRtcCallResponse>>

  // Scheduler（定时任务）
  listScheduledTasks: () => Promise<Result<ScheduledTask[]>>
  getScheduledTask: (id: string) => Promise<Result<ScheduledTask>>
  createScheduledTask: (input: ScheduledTaskCreateInput) => Promise<Result<ScheduledTask>>
  updateScheduledTask: (input: ScheduledTaskUpdateInput) => Promise<Result<ScheduledTask>>
  deleteScheduledTask: (id: string) => Promise<Result<void>>
  runScheduledTaskNow: (id: string) => Promise<Result<ScheduledTaskRun>>
  terminateScheduledTaskRun: (id: string) => Promise<Result<boolean>>
  listScheduledTaskRuns: (taskId: string, limit?: number) => Promise<Result<ScheduledTaskRun[]>>
  loadScheduledTaskRunTranscript: (
    runId: string
  ) => Promise<Result<Nullable<ScheduledTaskRunTranscript>>>
  generateScheduleRule: (input: GenerateScheduleRuleInput) => Promise<Result<GeneratedScheduleRule>>
  onScheduledTasksChanged: (cb: (event: ScheduledTasksChangedEvent) => void) => () => void

  // Knowledge
  getKnowledgeDiagnostics: () => Promise<Result<KnowledgeDiagnostics>>
  reindexKnowledge: (options?: KnowledgeReindexOptions) => Promise<Result<KnowledgeReindexResult>>
  syncKnowledgeWorkspace: (
    workspaceRoot: string,
    options?: KnowledgeWorkspaceSyncOptions
  ) => Promise<Result<KnowledgeWorkspaceSyncResult>>

  // 记忆（后端无关的诊断读数在前；后面三个是按后端能力才亮的动作）
  getMemoryStoreOverview: () => Promise<Result<MemoryStoreOverview>>
  /** 树档专属读数（概念/经历/关系/树节点）。只在树档是当前权威层时才该被读。 */
  getMemoryTreeDiagnostics: () => Promise<Result<MemoryTreeDiagnosticsSnapshot>>
  /** 立即整理（`dream` 动词）；后端没有整理管线时界面不该给这个按钮。 */
  consolidateMemoryNow: () => Promise<Result<MemoryTreeDreamRunSummary>>
  rebuildMemoryDerivedIndexes: () => Promise<Result<readonly MemoryDerivedIndexRebuildSummary[]>>
  /** 会话级排除（`govern` 动词）；后端不支持时回 supported: false，不抛错。 */
  excludeSessionFromMemory: (
    sessionId: string
  ) => Promise<Result<MemorySessionExclusionSummary>>
  /** 单条会话的「自动记忆」状态：全局开关 × 会话覆盖。 */
  getSessionMemoryCapture: (sessionId: string) => Promise<Result<SessionMemoryCaptureState>>
  /** 写会话覆盖；`null` = 撤销覆盖，跟回全局。 */
  setSessionMemoryCapture: (
    sessionId: string,
    override: Nullable<boolean>
  ) => Promise<Result<SessionMemoryCaptureState>>

  // Tools
  getToolOverview: () => Promise<Result<DesktopToolOverview>>

  // Models
  listProviderModels: (request: ListProviderModelsRequest) => Promise<Result<ProviderModelCatalog>>
  validateProviderRuntime: (
    request: ValidateProviderRuntimeRequest
  ) => Promise<Result<{ ok: boolean; message: Nullable<string> }>>

  // System
  getDesktopSpaceOverview: (sessionId: string) => Promise<Result<DesktopSpaceOverview>>
  listAppResourcePlugins: () => Promise<Result<AppResourcePluginCatalog>>
  listMods: () => Promise<Result<SystemModOverview>>
  setModEnabled: (request: SystemSetModEnabledRequest) => Promise<Result<SystemSetModEnabledResult>>
  installModFromDirectory: (
    request?: SystemInstallModFromDirectoryRequest
  ) => Promise<Result<SystemInstallModResult>>
  /** 两段式卸载第二段（§3.7）：clearData=false 保留产物、=true 删除。 */
  uninstallMod: (request: SystemUninstallModRequest) => Promise<Result<SystemUninstallModResult>>
  /** 回滚到前一版本（保留的版本目录切回活跃）。 */
  rollbackMod: (request: SystemRollbackModRequest) => Promise<Result<SystemInstallModResult>>
  /**
   * 撤销一个 mod 的一位 Ring 0 权限。
   *
   * 授权只在主进程发生（原生模态），渲染层这一侧只有**撤销**——给用户一条把批准收回来的路，
   * 不给渲染层任何「授予」的入口（那会成为绕过 Ring 0 的第二条授权面）。
   */
  revokeModPermission: (
    request: SystemRevokeModPermissionRequest
  ) => Promise<Result<SystemRevokeModPermissionResult>>
  /**
   * 壳 UI 贡献的能力调用出口（蓝图 10.4 `invoke-capability`）。
   *
   * **唯一**一条：主进程侧必过 Ring 0 permission broker（默认 deny）并留审计。渲染层不得为了
   * 「先跑起来」另开直连——临时直连一旦存在，审计记录就永远缺一块。
   */
  invokeModCapability: (
    request: ModCapabilityInvocationRequest
  ) => Promise<Result<ModCapabilityInvocationResult>>
  listSkills: (request?: SkillListRequest) => Promise<Result<DesktopSkillSummary[]>>
  readSkill: (request: SkillIdRequest) => Promise<Result<string>>
  deleteSkill: (request: SkillIdRequest) => Promise<Result<DesktopSkillSummary[]>>
  setSkillEnabled: (request: SkillSetEnabledRequest) => Promise<Result<DesktopSkillSummary[]>>
  importSkillFile: () => Promise<Result<Nullable<DesktopSkillSummary>>>
  exportSkillFile: (request: SkillIdRequest) => Promise<Result<boolean>>
  revealSkillInFolder: (request: SkillIdRequest) => Promise<Result<void>>
  listSkillMarket: () => Promise<Result<DesktopModMarketCatalog>>
  installSkillFromMarket: (request: SkillIdRequest) => Promise<Result<void>>
  uninstallSkillFromMarket: (request: SkillIdRequest) => Promise<Result<void>>
  onSkillsChanged: (listener: (skills: DesktopSkillSummary[]) => void) => () => void
  onSkillMarketChanged: (listener: (catalog: DesktopModMarketCatalog) => void) => () => void
  listCustomAgents: () => Promise<Result<DesktopCustomAgentDescriptor[]>>
  readCustomAgent: (request: CustomAgentIdRequest) => Promise<Result<string>>
  saveCustomAgent: (
    request: CustomAgentSaveRequest
  ) => Promise<Result<DesktopCustomAgentDescriptor>>
  deleteCustomAgent: (
    request: CustomAgentIdRequest
  ) => Promise<Result<DesktopCustomAgentDescriptor[]>>
  importCustomAgentFile: () => Promise<Result<Nullable<DesktopCustomAgentDescriptor>>>
  revealCustomAgentInFolder: (request: CustomAgentIdRequest) => Promise<Result<void>>
  listCustomAgentMarket: () => Promise<Result<DesktopModMarketCatalog>>
  installCustomAgentFromMarket: (request: CustomAgentIdRequest) => Promise<Result<void>>
  uninstallCustomAgentFromMarket: (request: CustomAgentIdRequest) => Promise<Result<void>>
  onCustomAgentsChanged: (listener: (agents: DesktopCustomAgentDescriptor[]) => void) => () => void
  onCustomAgentMarketChanged: (listener: (catalog: DesktopModMarketCatalog) => void) => () => void
  installAppResourcePlugin: (
    request: SystemInstallAppResourcePluginRequest
  ) => Promise<Result<AppResourcePluginCatalog>>
  setAppResourcePluginEnabled: (
    request: SystemSetAppResourcePluginEnabledRequest
  ) => Promise<Result<AppResourcePluginCatalog>>
  onAppResourcePluginsChanged: (listener: (catalog: AppResourcePluginCatalog) => void) => () => void
  /** 主进程侧改了配置（如 hook 控制面 config_op）后的失效通知；收到即重读，别沿用手上的快照。 */
  onConfigChangedExternally: (
    listener: (event: { key: 'chat' | 'system' }) => void
  ) => () => void
  listCliConnectors: (
    request?: SystemListCliConnectorsRequest
  ) => Promise<Result<CliConnectorCatalog>>
  installCliConnector: (
    request: SystemInstallCliConnectorRequest
  ) => Promise<Result<CliConnectorCatalog>>
  onCliConnectorsChanged: (listener: (catalog: CliConnectorCatalog) => void) => () => void
  listDefaultEditors: () => Promise<Result<SystemDefaultEditorOption[]>>
  getBrowserWorkspaceArtifacts: (
    sessionId: string,
    options?: { kind?: BrowserWorkspaceArtifactKind; limit?: number }
  ) => Promise<Result<BrowserWorkspaceArtifactsOverview>>
  manageBrowserUserScripts: (
    sessionId: string,
    request: BrowserUserScriptManageRequest
  ) => Promise<Result<BrowserUserScriptMutationResult>>
  readBrowserWorkspaceFile: (
    sessionId: string,
    request: Omit<DesktopBrowserWorkspaceFileRequest, 'sessionId'>
  ) => Promise<Result<ProjectReadFileResult>>
  getBrowserRecipeSkeletonPreview: (
    sessionId: string,
    path: string
  ) => Promise<Result<BrowserRecipeSkeletonPreview>>
  /**
   * 干跑一份 recipe skeleton（`dryRun=true` 预检，不执行页面动作、不写 run record）。
   *
   * 制品面板「干跑」按钮的落点。刻意是**结构化 IPC** 而不是往输入框塞一句提示词：
   * UI 动作与执行器之间必须是编译期关系，否则工具改名之后没有任何门拦得住那段字符串。
   */
  dryRunBrowserRecipe: (
    sessionId: string,
    path: string
  ) => Promise<Result<BrowserRecipeDryRunSummary>>
  saveBrowserRecipeStepFromSelection: (
    sessionId: string,
    request: Omit<BrowserSaveRecipeStepRequest, 'sessionId'>
  ) => Promise<Result<BrowserSaveRecipeStepResult>>
  attachBrowserPage: (
    sessionId: string,
    browserScopeId: LooseOptional<string>,
    webContentsId: number,
    navigationHistory?: BrowserNavigationHistoryRestore
  ) => Promise<Result<BrowserPageWindowState>>
  launchExternalBrowserPage: (
    sessionId: string,
    browserScopeId: LooseOptional<string>,
    options?: Omit<DesktopBrowserPageLaunchRequest, 'sessionId' | 'browserScopeId'>
  ) => Promise<Result<BrowserPageWindowState>>
  detachBrowserPage: (
    sessionId: string,
    browserScopeId?: LooseOptional<string>
  ) => Promise<Result<BrowserPageWindowState>>
  navigateBrowserPage: (
    sessionId: string,
    browserScopeId: LooseOptional<string>,
    options: BrowserPageNavigationOptions
  ) => Promise<Result<BrowserPageNavigationResult>>
  setBrowserViewport: (
    sessionId: string,
    browserScopeId: LooseOptional<string>,
    viewport: BrowserViewportOptions
  ) => Promise<Result<BrowserViewportResult>>
  enterBrowserSite: (sessionId: string, url: string) => Promise<Result<DesktopSpaceOverview>>
  captureBrowserPageScreenshot: (
    sessionId: string,
    browserScopeId: LooseOptional<string>,
    options?: BrowserCaptureScreenshotOptions
  ) => Promise<Result<BrowserScreenshotArtifact>>
  leaveBrowserSite: (sessionId: string) => Promise<Result<DesktopSpaceOverview>>
  getDevelopmentWorkspaceRoot: () => Promise<Result<Nullable<string>>>
  captureWindow: () => Promise<Result<SystemWindowScreenshotResult>>
  relaunchApp: (request?: SystemRelaunchAppRequest) => Promise<Result<void>>
  openMicrophoneSettings: () => Promise<Result<void>>
  getMicrophonePermissionStatus: () => Promise<Result<MicrophonePermissionStatus>>
  requestMicrophonePermission: () => Promise<Result<MicrophonePermissionStatus>>
  transcribeLocalSpeech: (
    request: SystemLocalSpeechTranscriptionRequest
  ) => Promise<Result<SystemLocalSpeechTranscriptionResult>>
  requestSystemNotificationPermission: () => Promise<Result<SystemNotificationPermissionStatus>>
  getScreenRecordingPermissionStatus: () => Promise<Result<ScreenRecordingPermissionStatus>>
  requestScreenRecordingPermission: () => Promise<Result<ScreenRecordingPermissionStatus>>
  getAccessibilityPermissionStatus: () => Promise<Result<boolean>>
  requestAccessibilityPermission: () => Promise<Result<boolean>>
  readLocalAttachmentFile: (
    request: SystemLocalAttachmentFileRequest
  ) => Promise<Result<SystemLocalAttachmentFileResult>>
  writeLocalAttachmentFile: (
    request: SystemLocalAttachmentFileWriteRequest
  ) => Promise<Result<SystemLocalAttachmentFileWriteResult>>
  deleteSession: (sessionId: string) => Promise<Result<void>>
  listBackgroundTasks: (
    sessionIdOrSessionIds: string | string[],
    options?: Omit<SystemBackgroundTaskQueryOptions, 'sessionId' | 'sessionIds'>
  ) => Promise<Result<SystemBackgroundTaskRecord[]>>
  listAllBackgroundTasks: (options?: {
    onlyRunning?: boolean
    limit?: number
  }) => Promise<Result<SystemBackgroundTaskRecord[]>>
  onBackgroundTasksChanged: (cb: (event: SystemBackgroundTasksChangedEvent) => void) => () => void
  terminateBackgroundTask: (
    sessionId: string,
    taskId: string,
    options?: { force?: boolean }
  ) => Promise<Result<SystemBackgroundTaskTerminateResult>>
  terminateSessionBackgroundTasks: (
    sessionId: string,
    options?: { force?: boolean }
  ) => Promise<Result<SystemSessionBackgroundTasksTerminateResult>>
  openPath: (
    sessionId: string,
    path: string,
    options?: SystemOpenPathOptions
  ) => Promise<Result<SystemOpenPathResult>>
  revealPath: (sessionId: string, path: string) => Promise<Result<SystemRevealPathResult>>
  getFileChangePreview: (
    sessionId: string,
    changeId: string,
    path?: string
  ) => Promise<Result<DesktopProjectFileChangePreviewResult>>
  rollbackFileChange: (
    sessionId: string,
    changeId: string,
    path?: string
  ) => Promise<Result<DesktopProjectFileRollbackResult>>
  restoreFileChange: (
    sessionId: string,
    changeId: string,
    path?: string
  ) => Promise<Result<DesktopProjectFileRestoreResult>>
  captureProjectCheckpoint: (
    request: DesktopProjectCheckpointCaptureRequest
  ) => Promise<Result<DesktopProjectCheckpointCaptureResult>>
  restoreProjectCheckpoint: (
    request: DesktopProjectCheckpointRestoreRequest
  ) => Promise<Result<DesktopProjectCheckpointRestoreResult>>
  diffProjectCheckpoint: (
    request: DesktopProjectCheckpointDiffRequest
  ) => Promise<Result<DesktopProjectCheckpointDiffResult>>
  deleteProjectCheckpoint: (
    request: DesktopProjectCheckpointDeleteRequest
  ) => Promise<Result<void>>
  refreshShellEnvironment: () => Promise<Result<SystemShellEnvironmentRefreshResult>>
  installSystemTool: (request: SystemToolInstallRequest) => Promise<Result<SystemToolInstallResult>>
  pickDirectory: () => Promise<Result<Nullable<string>>>
  createProjectDirectory: (name: string) => Promise<Result<string>>
  rescanProjectDiscovery: (sessionId?: string) => Promise<Result<DesktopProjectRescanResult>>
  addProjectRoot: (
    sessionId: string,
    path: string,
    options?: DesktopProjectRootAddOptions
  ) => Promise<Result<DesktopSpaceOverview>>
  removeProjectRoot: (sessionId: string, path: string) => Promise<Result<DesktopSpaceOverview>>
  setActiveProjectRoot: (
    sessionId: string,
    path: string,
    scope?: DesktopProjectRootScope
  ) => Promise<Result<DesktopSpaceOverview>>
  setSystemWorkspaceActive: (sessionId: string) => Promise<Result<DesktopSpaceOverview>>
  getProjectGitSummary: (sessionId: string) => Promise<Result<DesktopProjectGitSummary>>
  getProjectGitSummaryAtPath: (
    sessionId: string,
    rootPath: string
  ) => Promise<Result<DesktopProjectGitSummary>>
  getProjectGitSummaries: (
    sessionId: string
  ) => Promise<Result<DesktopProjectGitSummariesResult>>
  getProjectGitLineStats: (
    sessionId: string
  ) => Promise<Result<DesktopProjectGitLineStatsSnapshot>>
  getProjectGitDiff: (
    sessionId: string,
    options?: Omit<DesktopProjectGitDiffRequest, 'sessionId'>
  ) => Promise<Result<DesktopProjectGitDiffResult>>
  getProjectGitFileAtCommit: (
    sessionId: string,
    options: Omit<DesktopProjectGitFileAtCommitRequest, 'sessionId'>
  ) => Promise<Result<DesktopProjectGitFileAtCommitResult>>
  getProjectGitLog: (
    sessionId: string,
    options?: Omit<DesktopProjectGitLogRequest, 'sessionId'>
  ) => Promise<Result<DesktopProjectGitLogResult>>
  generateProjectGitCommitMessage: (
    sessionId: string,
    locale?: AppLocale,
    paths?: string[]
  ) => Promise<Result<DesktopProjectGitCommitMessageResult>>
  commitProjectGitChanges: (
    sessionId: string,
    locale?: AppLocale,
    message?: string,
    paths?: string[]
  ) => Promise<Result<DesktopProjectGitCommitResult>>
  performProjectGitFileAction: (
    sessionId: string,
    path: string,
    action: DesktopProjectGitFileActionRequest['action']
  ) => Promise<Result<DesktopProjectGitFileActionResult>>
  initializeProjectGitRepository: (
    sessionId: string
  ) => Promise<Result<DesktopProjectGitInitializeRepositoryResult>>
  switchProjectGitBranch: (
    sessionId: string,
    branch: string,
    locale?: AppLocale,
    options?: { create?: boolean; startPoint?: string }
  ) => Promise<Result<DesktopProjectGitSwitchBranchResult>>
  createProjectGitBranch: (
    sessionId: string,
    branch: string
  ) => Promise<Result<DesktopProjectGitCreateBranchResult>>
  performProjectGitRemoteAction: (
    sessionId: string,
    action: DesktopProjectGitRemoteActionRequest['action'],
    options?: Pick<DesktopProjectGitRemoteActionRequest, 'githubToken' | 'privateKeyPath' | 'sshKeyPath'>
  ) => Promise<Result<DesktopProjectGitRemoteActionResult>>
}

type RendererIpcMethodPick<K extends keyof RendererIpcMethodTable> = Pick<RendererIpcMethodTable, K>

export interface RendererIpcApi {
  app: RendererIpcMethodPick<
    | 'getVersion'
    | 'getUpdateState'
    | 'checkForUpdates'
    | 'downloadUpdate'
    | 'restartToUpdate'
    | 'reloadWindowIgnoringCache'
    | 'onUpdateStateChanged'
    | 'openChatWindow'
    | 'openSettingsWindow'
    | 'openPetWindow'
    | 'petSetAuthenticationReady'
    | 'petDismiss'
    | 'petOpenContextMenu'
    | 'getPetState'
    | 'petSetExpanded'
    | 'petMove'
    | 'petSetMousePassthrough'
    | 'petChat'
    | 'onPetChatReply'
    | 'petShowVoiceGuideFeature'
    | 'onPetVoiceGuideFeature'
    | 'petControlOnboardingTour'
    | 'onPetVoiceTourCommand'
    | 'petGetOnboardingTourContext'
    | 'setPetOnboardingTourContext'
    | 'toggleBrowserPreviewWindow'
    | 'getBrowserPreviewWindows'
    | 'closeBrowserPreviewWindow'
    | 'setBrowserPreviewAspectRatio'
    | 'activateBrowserPreviewWindow'
    | 'moveBrowserPreviewWindow'
    | 'onBrowserPreviewWindowsChanged'
    | 'onBackendLogNotification'
  > & {
    account: RendererIpcMethodPick<
      | 'signInCloudAccount'
      | 'signInCloudAccountWithGoogle'
      | 'signOutCloudAccount'
      | 'getCloudAccountSnapshot'
      | 'getCloudAccountBenefits'
      | 'getCloudModelPricing'
      | 'getCloudModelBilling'
      | 'updateCloudManagedModelTier'
      | 'redeemCloudAccountCode'
      | 'submitCloudAccountFeedback'
      | 'askCloudAccountSupport'
      | 'openCloudWebsitePage'
      | 'openCloudAccountPage'
      | 'onCloudAccountSessionInvalidated'
    >
  }
  chat: RendererIpcMethodPick<
    | 'sendChat'
    | 'abortChat'
    | 'translateThinking'
    | 'summarizeSessionForHandoff'
    | 'generateChatSuggestions'
    | 'turnContextPeek'
    | 'onTurnContextChanged'
    | 'listFlaggedTasks'
    | 'listFlaggedTasksByRoot'
    | 'getFlaggedTaskDetail'
    | 'acceptFlaggedTask'
    | 'acceptFlaggedTasks'
    | 'dismissFlaggedTask'
    | 'onFlaggedTaskChanged'
    | 'saveSessionState'
    | 'deleteSessionState'
    | 'saveSessionStateSync'
    | 'loadAllSessionStates'
    | 'loadStartupSessionState'
    | 'saveFolderRegistry'
    | 'saveFolderRegistrySync'
    | 'loadFolderRegistry'
    | 'searchSessions'
    | 'loadOlderMessages'
    | 'loadWorkerThreadDetail'
    | 'persistChatSessionWorkspacePayloads'
    | 'persistChatSessionWorkspacePayloadsSync'
    | 'loadChatSessionWorkspacePayloads'
    | 'getChatContextRetrievalIndexDiagnostics'
    | 'startBrowserPreviewStream'
    | 'stopBrowserPreviewStream'
    | 'onBrowserPreviewEvent'
    | 'listActiveContext'
    | 'listActiveDirectives'
    | 'archiveActiveDirective'
    | 'onActiveDirectivesChanged'
    | 'assessActiveContextGovernance'
    | 'applyActiveContextGovernance'
    | 'archiveActiveContext'
    | 'updateGoalLifecycle'
    | 'getGoalLifecycle'
    | 'provideExecutionInput'
    | 'provideExecutionGuidance'
    | 'resolveExecutionConfirmation'
    | 'hasPendingExecutionInteraction'
    | 'abortSubAgentWorker'
    | 'relaySubAgentGuidance'
    | 'onStreamDelta'
    | 'onStreamEvent'
    | 'onHookSendTask'
    | 'onHookFocusSession'
    | 'hookBridgeReady'
    | 'onHookBridgePing'
    | 'hookBridgePong'
    | 'onHookProvideGuidance'
    | 'onHookResolveConfirmation'
    | 'onHookArmHandoff'
    | 'onHookResolveHandoff'
    | 'getChatStreamSnapshots'
    | 'readLocalAttachmentFile'
    | 'writeLocalAttachmentFile'
    | 'deleteSession'
    | 'listBackgroundTasks'
    | 'listAllBackgroundTasks'
    | 'onBackgroundTasksChanged'
    | 'terminateBackgroundTask'
    | 'terminateSessionBackgroundTasks'
  > & {
    agentEngine: RendererIpcMethodPick<
      | 'probeAgentEngine'
      | 'loginAgentEngine'
      | 'readAgentEngineComposerCapabilities'
      | 'listAgentEngineModels'
    >
    externalAgent: RendererIpcMethodPick<
      | 'getExternalAgentBridgeStatus'
      | 'startExternalAgentBridgePairing'
      | 'disconnectExternalAgentBridge'
      | 'onExternalAgentBridgeEvent'
    >
  }
  hooks: RendererIpcMethodPick<
    'listVelarHookEvents' | 'invokeVelarHookCommand' | 'onGuideCommand' | 'submitGuideResult'
  >
  scheduler: RendererIpcMethodPick<
    | 'listScheduledTasks'
    | 'getScheduledTask'
    | 'createScheduledTask'
    | 'updateScheduledTask'
    | 'deleteScheduledTask'
    | 'runScheduledTaskNow'
    | 'terminateScheduledTaskRun'
    | 'listScheduledTaskRuns'
    | 'loadScheduledTaskRunTranscript'
    | 'generateScheduleRule'
    | 'onScheduledTasksChanged'
  >
  desktop: RendererIpcMethodPick<'getDesktopSpaceOverview'>
  system: RendererIpcMethodPick<
    'pickDirectory' | 'openPath' | 'revealPath' | 'setSystemWorkspaceActive'
  >
  project: RendererIpcMethodPick<
    | 'listProjectDirectory'
    | 'readProjectFile'
    | 'searchProjectEntries'
    | 'searchProjectContent'
    | 'runProjectCommand'
    | 'onProjectCommandOutput'
    | 'syncProjectCodeGraph'
    | 'createProjectDirectory'
    | 'addProjectRoot'
    | 'removeProjectRoot'
    | 'setActiveProjectRoot'
    | 'onProjectFilesChanged'
    | 'onProjectRootsChanged'
    | 'rescanProjectDiscovery'
    | 'getFileChangePreview'
    | 'restoreFileChange'
    | 'rollbackFileChange'
    | 'captureProjectCheckpoint'
    | 'restoreProjectCheckpoint'
    | 'diffProjectCheckpoint'
    | 'deleteProjectCheckpoint'
    | 'getProjectGitSummary'
    | 'getProjectGitSummaries'
    | 'getProjectGitLineStats'
    | 'getProjectGitSummaryAtPath'
    | 'getProjectGitDiff'
    | 'getProjectGitFileAtCommit'
    | 'getProjectGitLog'
    | 'commitProjectGitChanges'
    | 'createProjectGitBranch'
    | 'initializeProjectGitRepository'
    | 'performProjectGitRemoteAction'
    | 'performProjectGitFileAction'
    | 'switchProjectGitBranch'
    | 'generateProjectGitCommitMessage'
  >
  game: RendererIpcMethodPick<
    | 'getGameRuntimeState'
    | 'attachGameRuntimePage'
    | 'detachGameRuntimePage'
    | 'reloadGameRuntimePage'
    | 'onGameRuntimeStateChanged'
    | 'getGameStageSnapshot'
    | 'runGameRuntime'
    | 'stopGameRuntime'
    | 'captureGameScreenshot'
    | 'readGameDebugSnapshot'
    | 'setGameOverlayVisible'
  >
  browser: RendererIpcMethodPick<
    | 'attachBrowserPage'
    | 'launchExternalBrowserPage'
    | 'detachBrowserPage'
    | 'navigateBrowserPage'
    | 'setBrowserViewport'
    | 'captureBrowserPageScreenshot'
    | 'getBrowserWorkspaceArtifacts'
    | 'manageBrowserUserScripts'
    | 'readBrowserWorkspaceFile'
    | 'getBrowserRecipeSkeletonPreview'
    | 'dryRunBrowserRecipe'
    | 'saveBrowserRecipeStepFromSelection'
    | 'onBrowserViewportChanged'
    | 'enterBrowserSite'
    | 'leaveBrowserSite'
    | 'onBrowserSiteChanged'
  >
  settings: RendererIpcMethodPick<
    | 'getSystemConfig'
    | 'setSystemConfig'
    | 'getProjectConfig'
    | 'setProjectConfig'
    | 'getBrowserConfig'
    | 'setBrowserConfig'
    | 'getChatConfig'
    | 'setChatConfig'
    | 'getModSettings'
    | 'patchModSettings'
    | 'getRealtimeAudioSettings'
    | 'updateRealtimeAudioSettings'
    | 'createRealtimeAudioClientSecret'
    | 'createRealtimeAudioWebRtcCall'
    | 'getToolOverview'
    | 'listAppResourcePlugins'
    | 'listMods'
    | 'setModEnabled'
    | 'installModFromDirectory'
    | 'uninstallMod'
    | 'rollbackMod'
    | 'revokeModPermission'
    | 'invokeModCapability'
    | 'installAppResourcePlugin'
    | 'setAppResourcePluginEnabled'
    | 'onAppResourcePluginsChanged'
    | 'onConfigChangedExternally'
    | 'listCliConnectors'
    | 'installCliConnector'
    | 'onCliConnectorsChanged'
    | 'listSkills'
    | 'readSkill'
    | 'deleteSkill'
    | 'setSkillEnabled'
    | 'importSkillFile'
    | 'exportSkillFile'
    | 'revealSkillInFolder'
    | 'listSkillMarket'
    | 'installSkillFromMarket'
    | 'uninstallSkillFromMarket'
    | 'onSkillsChanged'
    | 'onSkillMarketChanged'
    | 'reindexKnowledge'
    | 'syncKnowledgeWorkspace'
    | 'getKnowledgeDiagnostics'
    | 'getMemoryStoreOverview'
    | 'getMemoryTreeDiagnostics'
    | 'consolidateMemoryNow'
    | 'rebuildMemoryDerivedIndexes'
    | 'excludeSessionFromMemory'
    | 'getSessionMemoryCapture'
    | 'setSessionMemoryCapture'
    | 'listProviderModels'
    | 'validateProviderRuntime'
    | 'listDefaultEditors'
    | 'refreshShellEnvironment'
    | 'installSystemTool'
    | 'openMicrophoneSettings'
    | 'getMicrophonePermissionStatus'
    | 'requestMicrophonePermission'
    | 'transcribeLocalSpeech'
    | 'requestSystemNotificationPermission'
    | 'getScreenRecordingPermissionStatus'
    | 'requestScreenRecordingPermission'
    | 'getAccessibilityPermissionStatus'
    | 'requestAccessibilityPermission'
  >
  skill: RendererIpcMethodPick<
    | 'listSkills'
    | 'readSkill'
    | 'deleteSkill'
    | 'setSkillEnabled'
    | 'importSkillFile'
    | 'exportSkillFile'
    | 'revealSkillInFolder'
    | 'listSkillMarket'
    | 'installSkillFromMarket'
    | 'uninstallSkillFromMarket'
    | 'onSkillsChanged'
    | 'onSkillMarketChanged'
  >
  customAgent: RendererIpcMethodPick<
    | 'listCustomAgents'
    | 'readCustomAgent'
    | 'saveCustomAgent'
    | 'deleteCustomAgent'
    | 'importCustomAgentFile'
    | 'revealCustomAgentInFolder'
    | 'listCustomAgentMarket'
    | 'installCustomAgentFromMarket'
    | 'uninstallCustomAgentFromMarket'
    | 'onCustomAgentsChanged'
    | 'onCustomAgentMarketChanged'
  >
}
