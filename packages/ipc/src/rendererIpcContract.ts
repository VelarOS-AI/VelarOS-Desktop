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
  BackendLogNotificationEvent,
  BrowserCaptureScreenshotOptions,
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPagePreviewFrame,
  BrowserPagePreviewStreamEvent,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserViewportOptions,
  BrowserViewportResult,
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactsOverview,
  ChatApplyActiveContextGovernanceRequest,
  ChatArchiveActiveContextRequest,
  ChatAssessActiveContextGovernanceRequest,
  ChatCompactContextRequest,
  ChatCompactContextResponse,
  ChatConfig,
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
  ChatWorkspaceCrewSessionClearRequest,
  ChatWorkspaceCrewSessionReconcileRequest,
  CliConnectorCatalog,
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
  CustomAgentMarketCatalog,
  CustomSubAgentDescriptor,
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
  SystemBackgroundTaskTerminateResult,
  SystemBrowserSaveRecipeStepRequest,
  SystemBrowserSaveRecipeStepResult,
  SystemBrowserSiteChangedEvent,
  SystemBrowserViewportChangedEvent,
  SystemBrowserWorkspaceFileRequest,
  SystemCaptureWorkspaceCheckpointRequest,
  SystemCaptureWorkspaceCheckpointResult,
  SystemConfig,
  SystemDefaultEditorOption,
  SystemDeleteWorkspaceCheckpointRequest,
  SystemDiffWorkspaceCheckpointRequest,
  SystemDiffWorkspaceCheckpointResult,
  SystemExternalBrowserPageLaunchRequest,
  SystemFileChangePreviewResult,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemLocalAttachmentFileWriteRequest,
  SystemLocalAttachmentFileWriteResult,
  SystemLocalSpeechTranscriptionRequest,
  SystemLocalSpeechTranscriptionResult,
  SystemNotificationPermissionStatus,
  SystemOpenPathOptions,
  SystemOpenPathResult,
  SystemOverview,
  SystemProjectRescanResult,
  SystemRelaunchAppRequest,
  SystemRestoreFileChangeResult,
  SystemRestoreWorkspaceCheckpointRequest,
  SystemRestoreWorkspaceCheckpointResult,
  SystemRevealPathResult,
  SystemRollbackFileChangeResult,
  SystemSessionBackgroundTasksTerminateResult,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemWindowScreenshotResult,
  SystemWorkspaceFilesChangedEvent,
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitActionResult,
  SystemWorkspaceGitCommitMessageResult,
  SystemWorkspaceGitCommitResult,
  SystemWorkspaceGitCreateBranchResult,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitDiffResult,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitFileActionResult,
  SystemWorkspaceGitFileAtCommitRequest,
  SystemWorkspaceGitFileAtCommitResult,
  SystemWorkspaceGitInitializeRepositoryResult,
  SystemWorkspaceGitLineStatsSnapshot,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummariesResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSwitchBranchResult,
  SystemWorkspaceRootAddOptions,
  SystemWorkspaceRootsChangedEvent,
  SystemWorkspaceRootScope,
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

import type {
  AppCrewBrowserPreviewWindowIdentity,
  AppCrewBrowserPreviewWindowMoveRequest,
  AppCrewBrowserPreviewWindowRequest,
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
  WorkbenchInstallLanguageGrammarRequest,
  WorkbenchLanguageGrammarCatalog,
} from './workbenchLanguageGrammar'

export interface RendererIpcMethodTable {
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
  openWorkbenchWindow: (request?: AppOpenWorkbenchWindowRequest) => Promise<void>
  openFileHistoryWindow: (request: AppOpenFileHistoryWindowRequest) => Promise<void>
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
  getLightOpenFiles: () => Promise<string[]>
  toggleCrewBrowserPreviewWindow: (request: AppCrewBrowserPreviewWindowRequest) => Promise<boolean>
  getCrewBrowserPreviewWindows: () => Promise<AppCrewBrowserPreviewWindowIdentity[]>
  closeCrewBrowserPreviewWindow: () => Promise<void>
  setCrewBrowserPreviewAspectRatio: (aspectRatio: number) => Promise<void>
  activateCrewBrowserPreviewWindow: () => void
  moveCrewBrowserPreviewWindow: (position: AppCrewBrowserPreviewWindowMoveRequest) => void
  onLightOpenFile: (listener: (path: string) => void) => () => void
  onCrewBrowserPreviewWindowsChanged: (
    listener: (windows: AppCrewBrowserPreviewWindowIdentity[]) => void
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

  // Chat
  sendChat: (request: ChatSendRequest) => Promise<void>
  abortChat: (input: string | { sessionId: string }) => Promise<void>
  translateThinking: (
    request: ChatTranslateThinkingRequest
  ) => Promise<Result<ChatTranslateThinkingResponse>>
  summarizeSessionForHandoff: (
    request: ChatSummarizeForHandoffRequest
  ) => Promise<Result<ChatSummarizeForHandoffResponse>>
  generateChatSuggestions: (
    request: ChatGenerateSuggestionsRequest
  ) => Promise<Result<ChatGenerateSuggestionsResponse>>
  compactChatContext: (
    request: ChatCompactContextRequest
  ) => Promise<Result<ChatCompactContextResponse>>
  turnContextPeek: (
    request: ChatTurnContextPeekRequest
  ) => Promise<Nullable<TurnContextPeekSnapshot>>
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
  saveFolderRegistrySync: (request: ChatSaveFolderRegistryRequest) => void
  loadFolderRegistry: () => Promise<Result<Nullable<ChatFolderRegistrySnapshot>>>
  searchSessions: (request: ChatSessionSearchRequest) => Promise<Result<ChatSessionSearchResponse>>
  loadOlderMessages: (
    request: ChatLoadOlderMessagesRequest
  ) => Promise<Result<ChatLoadOlderMessagesResponse>>
  loadWorkerThreadDetail: (
    request: ChatLoadWorkerThreadDetailRequest
  ) => Promise<Result<ChatLoadWorkerThreadDetailResponse>>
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
    input: string | ChatContextRetrievalIndexDiagnosticsRequest
  ) => Promise<Result<Nullable<ChatContextRetrievalIndexDiagnostics>>>
  getWorkspaceCrewPresenceSnapshot: (
    sessionId: string
  ) => Promise<Result<Nullable<Record<string, unknown>>>>
  getWorkspaceCrewDebugSnapshot: (
    request: ChatWorkspaceCrewDebugSnapshotRequest
  ) => Promise<Result<Nullable<Record<string, unknown>>>>
  captureWorkspaceCrewBrowserPreview: (
    request: ChatWorkspaceCrewBrowserPreviewRequest
  ) => Promise<Result<BrowserPagePreviewFrame>>
  startWorkspaceCrewBrowserPreviewStream: (
    request: ChatWorkspaceCrewBrowserPreviewRequest
  ) => Promise<Result<void>>
  stopWorkspaceCrewBrowserPreviewStream: () => Promise<Result<void>>
  onWorkspaceCrewBrowserPreviewEvent: (
    listener: (event: BrowserPagePreviewStreamEvent) => void
  ) => () => void
  onWorkspaceCrewDebugSnapshotChanged: (
    cb: (event: ChatWorkspaceCrewDebugSnapshotChangedEvent) => void
  ) => () => void
  cancelWorkspaceCrewInstance: (
    request: ChatWorkspaceCrewInstanceCancelRequest
  ) => Promise<Result<Array<Record<string, unknown>>>>
  retryWorkspaceCrewEnvelope: (
    request: ChatWorkspaceCrewEnvelopeRetryRequest
  ) => Promise<Result<Record<string, unknown>>>
  reconcileWorkspaceCrewSession: (
    request: ChatWorkspaceCrewSessionReconcileRequest
  ) => Promise<Result<Array<Record<string, unknown>>>>
  clearWorkspaceCrewSession: (
    request: ChatWorkspaceCrewSessionClearRequest
  ) => Promise<Result<Array<Record<string, unknown>>>>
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
    request: ExternalAgentBridgeStartPairingRequest
  ) => Promise<Result<ExternalAgentBridgeStatus>>
  disconnectExternalAgentBridge: (
    request: ExternalAgentBridgeSessionRequest
  ) => Promise<Result<ExternalAgentBridgeStatus>>
  onExternalAgentBridgeEvent: (listener: (event: ExternalAgentBridgeEvent) => void) => () => void
  listVelarHookEvents: (query?: VelarHookEventQuery) => Promise<Result<VelarHookSnapshot>>
  invokeVelarHookCommand: (command: VelarHookCommand) => Promise<Result<VelarHookCommandResult>>
  onGuideCommand: (listener: (event: OnboardingGuideCommandEvent) => void) => () => void
  submitGuideResult: (result: VelarHookGuideBubbleResult) => Promise<Result<void>>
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
  getWorkbenchCodeGraph: (
    request: WorkbenchGetCodeGraphRequest
  ) => Promise<Result<WorkbenchGetCodeGraphResult>>
  saveWorkbenchFile: (request: WorkbenchSaveFileRequest) => Promise<Result<WorkbenchSaveFileResult>>
  saveWorkbenchFileSync: (request: WorkbenchSaveFileRequest) => Result<WorkbenchSaveFileResult>
  listWorkbenchLocalHistory: (
    request: WorkbenchListLocalHistoryRequest
  ) => Promise<Result<WorkbenchListLocalHistoryResult>>
  readWorkbenchLocalHistorySnapshot: (
    request: WorkbenchReadLocalHistorySnapshotRequest
  ) => Promise<Result<WorkbenchReadLocalHistorySnapshotResult>>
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
  restoreDeletedWorkbenchEntry: (
    request: WorkbenchRestoreDeletedEntryRequest
  ) => Promise<Result<WorkbenchRestoreDeletedEntryResult>>
  searchWorkbenchEntries: (
    request: WorkbenchSearchEntriesRequest
  ) => Promise<Result<WorkbenchSearchEntriesResult>>
  searchWorkbenchContent: (
    request: WorkbenchSearchContentRequest
  ) => Promise<Result<WorkbenchSearchContentResult>>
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
  getWorkbenchLanguageServiceHover: (
    request: WorkbenchLanguageServicePositionRequest
  ) => Promise<Result<WorkbenchLanguageServiceHoverQueryResult>>
  getWorkbenchLanguageServiceReferences: (
    request: WorkbenchLanguageServicePositionRequest
  ) => Promise<Result<WorkbenchLanguageServiceReferencesResult>>
  getWorkbenchLanguageServiceSignatureHelp: (
    request: WorkbenchLanguageServicePositionRequest
  ) => Promise<Result<WorkbenchLanguageServiceSignatureHelpQueryResult>>
  getWorkbenchLanguageServiceFormat: (
    request: WorkbenchLanguageServiceRequest
  ) => Promise<Result<WorkbenchLanguageServiceFormatResult>>
  getWorkbenchLanguageServiceDocumentSymbols: (
    request: WorkbenchLanguageServiceRequest
  ) => Promise<Result<WorkbenchLanguageServiceDocumentSymbolsResult>>
  getWorkbenchLanguageServiceDocumentHighlights: (
    request: WorkbenchLanguageServicePositionRequest
  ) => Promise<Result<WorkbenchLanguageServiceDocumentHighlightsResult>>
  getWorkbenchLanguageServiceInlayHints: (
    request: WorkbenchLanguageServiceInlayHintsRequest
  ) => Promise<Result<WorkbenchLanguageServiceInlayHintsResult>>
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
  getWorkbenchInlineCompletion: (
    request: WorkbenchInlineCompletionRequest
  ) => Promise<Result<WorkbenchInlineCompletionResult>>
  onWorkbenchTerminalOutput: (cb: (event: WorkbenchTerminalOutputEvent) => void) => () => void
  onWorkbenchProjectAiIndexStatusChanged: (
    cb: (event: WorkbenchProjectAiIndexStatusChangedEvent) => void
  ) => () => void
  onWorkbenchEditorCommand: (cb: (event: WorkbenchEditorCommandEvent) => void) => () => void
  acknowledgeWorkbenchEditorCommand: (result: WorkbenchEditorCommandResult) => Promise<Result<void>>
  onWorkspaceFilesChanged: (cb: (event: SystemWorkspaceFilesChangedEvent) => void) => () => void
  onWorkspaceRootsChanged: (cb: (event: SystemWorkspaceRootsChangedEvent) => void) => () => void
  onStreamDelta: (cb: (envelope: ChatStreamDeltaEnvelope) => void) => () => void
  onStreamEvent: (cb: (envelope: ChatStreamEventEnvelope) => void) => () => void
  onHookSendTask: (cb: (event: ChatHookSendTaskEvent) => void) => () => void
  /** hook 可见性操作的会话选中通知：renderer 把目标会话切成 UI 当前选中（等价侧边栏点击）。 */
  onHookFocusSession: (cb: (event: ChatHookFocusSessionEvent) => void) => () => void
  /** hook 桥订阅就绪上报：主进程等到该信号后才向本窗口投递 hook 任务事件。 */
  hookBridgeReady: () => Promise<void>
  /** hook 桥活性 ping：主进程 bridge_ping 命令的 renderer 侧探测事件（收到即回 pong）。 */
  onHookBridgePing: (cb: (event: ChatHookBridgePingEvent) => void) => () => void
  /** hook 桥活性 pong 回执：以同 nonce 回应 ping，证明桥监听真在消费事件。 */
  hookBridgePong: (payload: ChatHookBridgePingEvent) => Promise<void>
  onHookProvideGuidance: (cb: (event: ChatHookProvideGuidanceEvent) => void) => () => void
  onHookCompactSession: (cb: (event: ChatHookCompactSessionEvent) => void) => () => void
  onHookResolveConfirmation: (cb: (event: ChatHookResolveConfirmationEvent) => void) => () => void
  onHookArmHandoff: (cb: (event: ChatHookArmHandoffEvent) => void) => () => void
  onHookResolveHandoff: (cb: (event: ChatHookResolveHandoffEvent) => void) => () => void
  getChatStreamSnapshots: (request?: ChatStreamSnapshotRequest) => Promise<ChatStreamSnapshot[]>
  onBrowserSiteChanged: (cb: (event: SystemBrowserSiteChangedEvent) => void) => () => void
  onBrowserViewportChanged: (cb: (event: SystemBrowserViewportChangedEvent) => void) => () => void

  // Config
  getConfig: <K extends ConfigKeyValue>(key: K) => Promise<Result<AppConfigMap[K]>>
  setConfig: <K extends ConfigKeyValue>(key: K, value: AppConfigMap[K]) => Promise<Result<void>>
  getChatConfig: () => Promise<Result<ChatConfig>>
  setChatConfig: (config: ChatConfig) => Promise<Result<void>>
  getSystemConfig: () => Promise<Result<SystemConfig>>
  setSystemConfig: (config: SystemConfig) => Promise<Result<void>>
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

  // Memory Tree
  getMemoryTreeDiagnostics: () => Promise<Result<MemoryTreeDiagnosticsSnapshot>>
  runMemoryDreamNow: () => Promise<Result<MemoryTreeDreamRunSummary>>

  // Tools
  getToolOverview: () => Promise<Result<ToolOverview>>

  // Models
  listProviderModels: (request: ListProviderModelsRequest) => Promise<Result<ProviderModelCatalog>>
  validateProviderRuntime: (
    request: ValidateProviderRuntimeRequest
  ) => Promise<Result<{ ok: boolean; message: Nullable<string> }>>

  // System
  getSystemOverview: (sessionId: string) => Promise<Result<SystemOverview>>
  listAppResourcePlugins: () => Promise<Result<AppResourcePluginCatalog>>
  listSkills: (request?: SkillListRequest) => Promise<Result<SkillSummary[]>>
  readSkill: (request: SkillIdRequest) => Promise<Result<string>>
  deleteSkill: (request: SkillIdRequest) => Promise<Result<SkillSummary[]>>
  setSkillEnabled: (request: SkillSetEnabledRequest) => Promise<Result<SkillSummary[]>>
  importSkillFile: () => Promise<Result<Nullable<SkillSummary>>>
  exportSkillFile: (request: SkillIdRequest) => Promise<Result<boolean>>
  revealSkillInFolder: (request: SkillIdRequest) => Promise<Result<void>>
  listSkillMarket: () => Promise<Result<SkillMarketCatalog>>
  installSkillFromMarket: (request: SkillIdRequest) => Promise<Result<void>>
  onSkillsChanged: (listener: (skills: SkillSummary[]) => void) => () => void
  onSkillMarketChanged: (listener: (catalog: SkillMarketCatalog) => void) => () => void
  listCustomAgents: () => Promise<Result<CustomSubAgentDescriptor[]>>
  readCustomAgent: (request: CustomAgentIdRequest) => Promise<Result<string>>
  saveCustomAgent: (request: CustomAgentSaveRequest) => Promise<Result<CustomSubAgentDescriptor>>
  deleteCustomAgent: (request: CustomAgentIdRequest) => Promise<Result<CustomSubAgentDescriptor[]>>
  importCustomAgentFile: () => Promise<Result<Nullable<CustomSubAgentDescriptor>>>
  revealCustomAgentInFolder: (request: CustomAgentIdRequest) => Promise<Result<void>>
  listCustomAgentMarket: () => Promise<Result<CustomAgentMarketCatalog>>
  installCustomAgentFromMarket: (request: CustomAgentIdRequest) => Promise<Result<void>>
  onCustomAgentsChanged: (listener: (agents: CustomSubAgentDescriptor[]) => void) => () => void
  onCustomAgentMarketChanged: (listener: (catalog: CustomAgentMarketCatalog) => void) => () => void
  installAppResourcePlugin: (
    request: SystemInstallAppResourcePluginRequest
  ) => Promise<Result<AppResourcePluginCatalog>>
  setAppResourcePluginEnabled: (
    request: SystemSetAppResourcePluginEnabledRequest
  ) => Promise<Result<AppResourcePluginCatalog>>
  onAppResourcePluginsChanged: (listener: (catalog: AppResourcePluginCatalog) => void) => () => void
  listWorkbenchLanguageGrammars: () => Promise<Result<WorkbenchLanguageGrammarCatalog>>
  installWorkbenchLanguageGrammar: (
    request: WorkbenchInstallLanguageGrammarRequest
  ) => Promise<Result<WorkbenchLanguageGrammarCatalog>>
  onWorkbenchLanguageGrammarsChanged: (
    listener: (catalog: WorkbenchLanguageGrammarCatalog) => void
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
    request: Omit<SystemBrowserWorkspaceFileRequest, 'sessionId'>
  ) => Promise<Result<WorkspaceReadFileResult>>
  getBrowserRecipeSkeletonPreview: (
    sessionId: string,
    path: string
  ) => Promise<Result<BrowserRecipeSkeletonPreview>>
  saveBrowserRecipeStepFromSelection: (
    sessionId: string,
    request: Omit<SystemBrowserSaveRecipeStepRequest, 'sessionId'>
  ) => Promise<Result<SystemBrowserSaveRecipeStepResult>>
  attachBrowserPage: (
    sessionId: string,
    browserScopeId: LooseOptional<string>,
    webContentsId: number,
    navigationHistory?: BrowserNavigationHistoryRestore
  ) => Promise<Result<BrowserPageWindowState>>
  launchExternalBrowserPage: (
    sessionId: string,
    browserScopeId: LooseOptional<string>,
    options?: Omit<SystemExternalBrowserPageLaunchRequest, 'sessionId' | 'browserScopeId'>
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
  enterBrowserSite: (sessionId: string, url: string) => Promise<Result<SystemOverview>>
  captureBrowserPageScreenshot: (
    sessionId: string,
    browserScopeId: LooseOptional<string>,
    options?: BrowserCaptureScreenshotOptions
  ) => Promise<Result<BrowserScreenshotArtifact>>
  leaveBrowserSite: (sessionId: string) => Promise<Result<SystemOverview>>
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
  ) => Promise<Result<SystemFileChangePreviewResult>>
  rollbackFileChange: (
    sessionId: string,
    changeId: string,
    path?: string
  ) => Promise<Result<SystemRollbackFileChangeResult>>
  restoreFileChange: (
    sessionId: string,
    changeId: string,
    path?: string
  ) => Promise<Result<SystemRestoreFileChangeResult>>
  captureWorkspaceCheckpoint: (
    request: SystemCaptureWorkspaceCheckpointRequest
  ) => Promise<Result<SystemCaptureWorkspaceCheckpointResult>>
  restoreWorkspaceCheckpoint: (
    request: SystemRestoreWorkspaceCheckpointRequest
  ) => Promise<Result<SystemRestoreWorkspaceCheckpointResult>>
  diffWorkspaceCheckpoint: (
    request: SystemDiffWorkspaceCheckpointRequest
  ) => Promise<Result<SystemDiffWorkspaceCheckpointResult>>
  deleteWorkspaceCheckpoint: (
    request: SystemDeleteWorkspaceCheckpointRequest
  ) => Promise<Result<void>>
  refreshShellEnvironment: () => Promise<Result<SystemShellEnvironmentRefreshResult>>
  installSystemTool: (request: SystemToolInstallRequest) => Promise<Result<SystemToolInstallResult>>
  pickDirectory: () => Promise<Result<Nullable<string>>>
  createProjectDirectory: (name: string) => Promise<Result<string>>
  rescanProjectDiscovery: (sessionId?: string) => Promise<Result<SystemProjectRescanResult>>
  addWorkspaceRoot: (
    sessionId: string,
    path: string,
    options?: SystemWorkspaceRootAddOptions
  ) => Promise<Result<SystemOverview>>
  removeWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
  setActiveWorkspaceRoot: (
    sessionId: string,
    path: string,
    scope?: SystemWorkspaceRootScope
  ) => Promise<Result<SystemOverview>>
  setSystemWorkspaceActive: (sessionId: string) => Promise<Result<SystemOverview>>
  getWorkspaceGitSummary: (sessionId: string) => Promise<Result<SystemWorkspaceGitSummary>>
  getWorkspaceGitSummaryAtPath: (
    sessionId: string,
    rootPath: string
  ) => Promise<Result<SystemWorkspaceGitSummary>>
  getWorkspaceGitSummaries: (
    sessionId: string
  ) => Promise<Result<SystemWorkspaceGitSummariesResult>>
  getWorkspaceGitLineStats: (
    sessionId: string
  ) => Promise<Result<SystemWorkspaceGitLineStatsSnapshot>>
  getWorkspaceGitDiff: (
    sessionId: string,
    options?: Omit<SystemWorkspaceGitDiffRequest, 'sessionId'>
  ) => Promise<Result<SystemWorkspaceGitDiffResult>>
  getWorkspaceGitFileAtCommit: (
    sessionId: string,
    options: Omit<SystemWorkspaceGitFileAtCommitRequest, 'sessionId'>
  ) => Promise<Result<SystemWorkspaceGitFileAtCommitResult>>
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
  initializeWorkspaceGitRepository: (
    sessionId: string
  ) => Promise<Result<SystemWorkspaceGitInitializeRepositoryResult>>
  switchWorkspaceGitBranch: (
    sessionId: string,
    branch: string,
    locale?: AppLocale,
    options?: { create?: boolean; startPoint?: string }
  ) => Promise<Result<SystemWorkspaceGitSwitchBranchResult>>
  createWorkspaceGitBranch: (
    sessionId: string,
    branch: string
  ) => Promise<Result<SystemWorkspaceGitCreateBranchResult>>
  performWorkspaceGitAction: (
    sessionId: string,
    action: SystemWorkspaceGitActionRequest['action'],
    options?: Pick<SystemWorkspaceGitActionRequest, 'githubToken' | 'privateKeyPath' | 'sshKeyPath'>
  ) => Promise<Result<SystemWorkspaceGitActionResult>>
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
    | 'openWorkbenchWindow'
    | 'openFileHistoryWindow'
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
    | 'getLightOpenFiles'
    | 'toggleCrewBrowserPreviewWindow'
    | 'getCrewBrowserPreviewWindows'
    | 'closeCrewBrowserPreviewWindow'
    | 'setCrewBrowserPreviewAspectRatio'
    | 'activateCrewBrowserPreviewWindow'
    | 'moveCrewBrowserPreviewWindow'
    | 'onLightOpenFile'
    | 'onCrewBrowserPreviewWindowsChanged'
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
    | 'compactChatContext'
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
    | 'getWorkspaceCrewPresenceSnapshot'
    | 'getWorkspaceCrewDebugSnapshot'
    | 'captureWorkspaceCrewBrowserPreview'
    | 'startWorkspaceCrewBrowserPreviewStream'
    | 'stopWorkspaceCrewBrowserPreviewStream'
    | 'onWorkspaceCrewBrowserPreviewEvent'
    | 'onWorkspaceCrewDebugSnapshotChanged'
    | 'cancelWorkspaceCrewInstance'
    | 'retryWorkspaceCrewEnvelope'
    | 'reconcileWorkspaceCrewSession'
    | 'clearWorkspaceCrewSession'
    | 'listActiveContext'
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
    | 'onHookCompactSession'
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
  workbench: RendererIpcMethodPick<
    | 'listWorkbenchDirectory'
    | 'readWorkbenchFile'
    | 'saveWorkbenchFile'
    | 'saveWorkbenchFileSync'
    | 'listWorkbenchLocalHistory'
    | 'readWorkbenchLocalHistorySnapshot'
    | 'createWorkbenchEntry'
    | 'renameWorkbenchEntry'
    | 'moveWorkbenchEntry'
    | 'deleteWorkbenchEntry'
    | 'restoreDeletedWorkbenchEntry'
    | 'searchWorkbenchEntries'
    | 'searchWorkbenchContent'
    | 'resolveWorkbenchLanguageService'
    | 'getWorkbenchLanguageServiceDefinition'
    | 'getWorkbenchLanguageServiceCompletions'
    | 'getWorkbenchLanguageServiceDiagnostics'
    | 'getWorkbenchLanguageServiceRename'
    | 'getWorkbenchLanguageServiceHover'
    | 'getWorkbenchLanguageServiceReferences'
    | 'getWorkbenchLanguageServiceSignatureHelp'
    | 'getWorkbenchLanguageServiceFormat'
    | 'getWorkbenchLanguageServiceDocumentSymbols'
    | 'getWorkbenchLanguageServiceDocumentHighlights'
    | 'getWorkbenchLanguageServiceInlayHints'
    | 'runWorkbenchCommand'
    | 'startWorkbenchTerminalSession'
    | 'stopWorkbenchTerminalSession'
    | 'writeWorkbenchTerminalInput'
    | 'onWorkbenchRunCommandOutput'
    | 'onWorkbenchTerminalOutput'
    | 'onWorkbenchProjectAiIndexStatusChanged'
    | 'onWorkbenchEditorCommand'
    | 'acknowledgeWorkbenchEditorCommand'
    | 'indexWorkbenchProject'
    | 'startWorkbenchProjectAiIndex'
    | 'getWorkbenchProjectAiIndexStatus'
    | 'getWorkbenchProjectAiRules'
    | 'getWorkbenchCodeGraph'
    | 'reportWorkbenchAgentWorkspaceSignals'
    | 'getWorkbenchInlineCompletion'
    | 'listWorkbenchLanguageGrammars'
    | 'installWorkbenchLanguageGrammar'
    | 'onWorkbenchLanguageGrammarsChanged'
  >
  workspace: RendererIpcMethodPick<
    | 'getSystemOverview'
    | 'pickDirectory'
    | 'createProjectDirectory'
    | 'addWorkspaceRoot'
    | 'removeWorkspaceRoot'
    | 'setActiveWorkspaceRoot'
    | 'setSystemWorkspaceActive'
    | 'enterBrowserSite'
    | 'leaveBrowserSite'
    | 'onBrowserSiteChanged'
    | 'onWorkspaceFilesChanged'
    | 'onWorkspaceRootsChanged'
    | 'rescanProjectDiscovery'
    | 'openPath'
    | 'revealPath'
    | 'getFileChangePreview'
    | 'restoreFileChange'
    | 'rollbackFileChange'
    | 'captureWorkspaceCheckpoint'
    | 'restoreWorkspaceCheckpoint'
    | 'diffWorkspaceCheckpoint'
    | 'deleteWorkspaceCheckpoint'
    | 'getWorkspaceGitSummary'
    | 'getWorkspaceGitSummaries'
    | 'getWorkspaceGitLineStats'
    | 'getWorkspaceGitSummaryAtPath'
    | 'getWorkspaceGitDiff'
    | 'getWorkspaceGitFileAtCommit'
    | 'getWorkspaceGitLog'
    | 'commitWorkspaceGitChanges'
    | 'createWorkspaceGitBranch'
    | 'initializeWorkspaceGitRepository'
    | 'performWorkspaceGitAction'
    | 'performWorkspaceGitFileAction'
    | 'switchWorkspaceGitBranch'
    | 'generateWorkspaceGitCommitMessage'
    | 'openWorkbenchWindow'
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
    | 'saveBrowserRecipeStepFromSelection'
    | 'onBrowserViewportChanged'
  >
  settings: RendererIpcMethodPick<
    | 'getSystemConfig'
    | 'setSystemConfig'
    | 'getChatConfig'
    | 'setChatConfig'
    | 'getRealtimeAudioSettings'
    | 'updateRealtimeAudioSettings'
    | 'createRealtimeAudioClientSecret'
    | 'createRealtimeAudioWebRtcCall'
    | 'getToolOverview'
    | 'listAppResourcePlugins'
    | 'installAppResourcePlugin'
    | 'setAppResourcePluginEnabled'
    | 'onAppResourcePluginsChanged'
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
    | 'onSkillsChanged'
    | 'onSkillMarketChanged'
    | 'reindexKnowledge'
    | 'syncKnowledgeWorkspace'
    | 'getKnowledgeDiagnostics'
    | 'getMemoryTreeDiagnostics'
    | 'runMemoryDreamNow'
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
    | 'onCustomAgentsChanged'
    | 'onCustomAgentMarketChanged'
  >
}
