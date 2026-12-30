import type {
  BrowserPageZoomResult,
  BrowserScreenshotArtifact,
  BrowserUserScriptMutationResult,
  BrowserViewportResult,
  ProjectReadFileResult,
} from '@velaros-ai/capabilities/browser/contracts'
import type { Result } from '@velaros-ai/velaros/core/result'
import type {
  ShellBackgroundTaskQueryOptions,
  ShellConsoleControlResult,
  ShellConsoleInputRequest,
  ShellConsoleInterruptRequest,
  ShellConsoleOutputRequest,
  ShellConsoleResizeRequest,
  ShellTaskTerminateReport,
} from '@velaros-ai/velaros/execution/contracts'
import type {
  ListProviderModelsRequest,
  ModelPricingCatalog,
  ProviderModelCatalog,
  ValidateProviderRuntimeRequest,
} from '@velaros-ai/velaros/model/contracts'

import type { AppConfigMap, ConfigKeyValue } from './appConfigContracts'
import type { IpcChannel } from './channels'
import type {
  ChatForkSessionRequest,
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatSaveSessionStateRequest,
  ChatSessionSearchRequest,
  ChatSessionSearchResponse,
  ChatSessionStateDiskEntry,
  ChatStartupSessionStateResponse,
} from './chatPersistenceContracts'
import type { DesktopUpdateState } from './desktopAppContracts'
import type { DesktopUpdateChannel } from './desktopConfigContracts'
import {
  type BrowserWorkspaceArtifactsOverview,
  type DesktopBrowserPageCaptureFreezeEvent,
  type DesktopBrowserPageCaptureFrozenRequest,
  type DesktopBrowserPageNavigationRequest,
  type DesktopBrowserPageZoomRequest,
  type DesktopBrowserPanelWindowRequest,
  type DesktopBrowserScreenshotRequest,
  type DesktopBrowserSessionState,
  type DesktopBrowserSiteChangedEvent,
  type DesktopBrowserSiteRequest,
  type DesktopBrowserUserScriptsRequest,
  type DesktopBrowserViewportRequest,
  type DesktopBrowserWorkspaceArtifactsRequest,
  type DesktopBrowserWorkspaceFileRequest,
} from './desktopBrowserContracts'
import {
  type ChatDebugTracePage,
  type ChatDebugTraceRequest,
  type ChatGenerateSuggestionsRequest,
  type ChatGenerateSuggestionsResponse,
  type ChatHookSendTaskEvent,
  type ChatHookTaskFailureRequest,
  type ChatReview,
  type ChatReviewAnswer,
  type ChatListWorkingNotesRequest,
  type ChatReadWorkingNoteRequest,
  type ChatSendRequest,
  type ChatUpdateGoalLifecycleRequest,
  type ChatWorkingNotesPage,
  type RuntimeNoteContent,
} from './desktopChatContracts'
import type {
  CloudAccountGoogleSignInRequest,
  CloudAccountPageTarget,
  CloudAccountRewardsSnapshot,
  CloudAccountSignInRequest,
  CloudAccountSnapshot,
  CloudFeedbackSubmission,
  CloudVelarManagedModelConfig,
  CloudWebsitePageTarget,
} from './desktopCloudContracts'
import type {
  SystemNotificationPermissionStatus,
  WebSearchSettings,
  WebSearchSettingsUpdate,
} from './desktopConfigContracts'
import type {
  OnboardingGuideCommandEvent,
  VelarHookGuideBubbleResult,
} from './desktopHookContracts'
import type {
  MemoryListRequest,
  MemoryReadResult,
  MemoryRemoveRequest,
  MemoryWriteReceipt,
} from './desktopMemoryContracts'
import type {
  Person,
  PersonCloneRequest,
  PersonCreateRequest,
  PersonDeleteRequest,
  PersonUpdateRequest,
  PersonTemplate,
  PersonTemplateImportRequest,
} from './desktopPeopleContracts'
import {
  type DesktopProjectFilesChangedEvent,
  type DesktopProjectGitStatus,
  type DesktopProjectGitStatusRequest,
  type DesktopProjectRootAddRequest,
  type DesktopProjectRootRequest,
  type DesktopProjectRootsChangedEvent,
} from './desktopProjectContracts'
import type {
  PublicApiApplication,
  PublicApiIssueRequest,
  PublicApiIssueResult,
  PublicApiSetScopesRequest,
  PublicApiSnapshot,
} from './desktopPublicApiContracts'
import type { ScheduledTaskCommand, ScheduledTaskSnapshot } from './desktopScheduledTaskContracts'
import type { DesktopSessionRequest, DesktopSpaceOverview } from './desktopSpaceContracts'
import {
  type SystemBackgroundTaskRecord,
  type SystemBackgroundTasksChangedEvent,
  type SystemBackgroundTaskTerminateRequest,
  type SystemConsoleCommandRequest,
  type SystemConsoleCommandStart,
  type SystemConsoleOutput,
  type SystemConsoleOutputEvent,
  type SystemLocalAttachmentFileRequest,
  type SystemLocalAttachmentFileResult,
  type SystemOpenPathRequest,
  type SystemOpenPathResult,
  type SystemPathActionRequest,
  type SystemRevealPathResult,
  type SystemSessionBackgroundTasksTerminateRequest,
  type SystemSessionBackgroundTasksTerminateResult,
} from './desktopSystemContracts'
import type {
  DesktopFeatureCatalog,
  DesktopFeatureInstallProgress,
  FeatureCatalogChange,
  FeatureExportSelection,
  FeatureInstallRequest,
  FeatureSelection,
} from './features'
import type { FeatureActionInvocation, FeatureActionReceipt } from './feature-actions'
import type { PluginPermissionId, PluginPermissionStatus } from './plugins'
import type {
  WorkspaceProjectListDirectoryRequest,
  WorkspaceProjectListDirectoryResult,
  WorkspaceProjectReadFileRequest,
  WorkspaceProjectReadFileResult,
  WorkspaceProjectSearchContentRequest,
  WorkspaceProjectSearchContentResult,
  WorkspaceProjectSearchEntriesRequest,
  WorkspaceProjectSearchEntriesResult,
  WorkspaceProjectWatchRequest,
  WorkspaceProjectWriteFileRequest,
} from './projectWorkspace'
/**
 * IPC 通道契约的规范定义。
 *
 * `IpcChannel` 负责通道名；本文件负责每个通道的请求、响应和事件载荷结构。
 * 两者必须通过架构检查保持同步。
 */
import type {
  ChatAbortRequest,
  ChatFolderRegistrySnapshot,
  ChatGetGoalLifecycleRequest,
  ChatGetGoalLifecycleResponse,
  ChatHookBridgePingEvent,
  ChatHookFocusSessionEvent,
  ChatHookProvideGuidanceEvent,
  ChatLoadRunChangesPatchRequest,
  ChatLoadRunChangesPatchResponse,
  ChatLoadWorkerThreadDetailRequest,
  ChatLoadWorkerThreadDetailResponse,
  ChatSaveFolderRegistryRequest,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotRequest,
  ChatUpdateGoalLifecycleResponse,
  ExecutionAnswerInteractionRequest,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
} from './protocol'

interface IpcRequestContract<Req, Res> {
  request: Req
  response: Res
}

interface IpcEventContract<Payload> {
  payload: Payload
}

export type IpcRequestContracts = {
  [IpcChannel.PublicApi_List]: IpcRequestContract<void, Result<PublicApiSnapshot>>
  [IpcChannel.PublicApi_Issue]: IpcRequestContract<
    PublicApiIssueRequest,
    Result<PublicApiIssueResult>
  >
  [IpcChannel.PublicApi_SetScopes]: IpcRequestContract<
    PublicApiSetScopesRequest,
    Result<PublicApiApplication>
  >
  [IpcChannel.PublicApi_Revoke]: IpcRequestContract<string, Result<boolean>>
  [IpcChannel.ScheduledTasks_List]: IpcRequestContract<void, Result<ScheduledTaskSnapshot>>
  [IpcChannel.ScheduledTasks_Command]: IpcRequestContract<ScheduledTaskCommand, Result<void>>
  [IpcChannel.App_GetUpdateState]: IpcRequestContract<void, Result<DesktopUpdateState>>
  [IpcChannel.App_SetUpdateChannel]: IpcRequestContract<
    DesktopUpdateChannel,
    Result<DesktopUpdateState>
  >
  [IpcChannel.App_CheckForUpdates]: IpcRequestContract<void, Result<DesktopUpdateState>>
  [IpcChannel.App_DownloadUpdate]: IpcRequestContract<void, Result<DesktopUpdateState>>
  [IpcChannel.App_PauseUpdate]: IpcRequestContract<void, Result<DesktopUpdateState>>
  [IpcChannel.App_RestartToUpdate]: IpcRequestContract<void, Result<void>>
  [IpcChannel.App_ReloadWindowIgnoringCache]: IpcRequestContract<void, void>
  [IpcChannel.App_FocusCommandConsoleWindow]: IpcRequestContract<void, boolean>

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
  [IpcChannel.Account_GetRewards]: IpcRequestContract<void, Result<CloudAccountRewardsSnapshot>>
  [IpcChannel.Account_GetPublicModelCostCatalog]: IpcRequestContract<
    void,
    Result<ModelPricingCatalog>
  >
  [IpcChannel.Account_UpdateManagedModelSelection]: IpcRequestContract<
    string,
    Result<CloudVelarManagedModelConfig>
  >
  [IpcChannel.Account_SubmitFeedback]: IpcRequestContract<
    CloudFeedbackSubmission,
    Result<{ id: string }>
  >
  [IpcChannel.Account_OpenWebsitePage]: IpcRequestContract<CloudWebsitePageTarget, Result<void>>
  [IpcChannel.Account_OpenAccountPage]: IpcRequestContract<CloudAccountPageTarget, Result<void>>

  [IpcChannel.Chat_Send]: IpcRequestContract<ChatSendRequest, void>
  [IpcChannel.Chat_HookBridgeReady]: IpcRequestContract<void, void>
  [IpcChannel.Chat_HookBridgePong]: IpcRequestContract<ChatHookBridgePingEvent, void>
  [IpcChannel.Chat_HookTaskFailed]: IpcRequestContract<ChatHookTaskFailureRequest, void>
  [IpcChannel.Chat_Abort]: IpcRequestContract<
    ChatAbortRequest,
    {
      aborted: boolean
      retainedInputIds?: string[]
    }
  >
  [IpcChannel.Chat_GenerateSuggestions]: IpcRequestContract<
    ChatGenerateSuggestionsRequest,
    Result<ChatGenerateSuggestionsResponse>
  >
  [IpcChannel.Chat_GetStreamSnapshots]: IpcRequestContract<
    ChatStreamSnapshotRequest | undefined,
    ChatStreamSnapshot[]
  >
  [IpcChannel.Chat_SaveSessionState]: IpcRequestContract<ChatSaveSessionStateRequest, Result<void>>
  [IpcChannel.Chat_DeleteSessionState]: IpcRequestContract<DesktopSessionRequest, Result<void>>
  [IpcChannel.Chat_GetSessionStoragePath]: IpcRequestContract<
    DesktopSessionRequest,
    Result<{ path: string }>
  >
  [IpcChannel.Chat_SaveSessionStateSync]: IpcRequestContract<
    ChatSaveSessionStateRequest,
    Result<void>
  >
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
  [IpcChannel.Chat_ForkSession]: IpcRequestContract<
    ChatForkSessionRequest,
    Result<ChatSessionStateDiskEntry>
  >
  [IpcChannel.Chat_LoadOlderMessages]: IpcRequestContract<
    ChatLoadOlderMessagesRequest,
    Result<ChatLoadOlderMessagesResponse>
  >
  [IpcChannel.Chat_LoadWorkerThreadDetail]: IpcRequestContract<
    ChatLoadWorkerThreadDetailRequest,
    Result<ChatLoadWorkerThreadDetailResponse>
  >
  [IpcChannel.Chat_LoadRunChangesPatch]: IpcRequestContract<
    ChatLoadRunChangesPatchRequest,
    Result<ChatLoadRunChangesPatchResponse>
  >
  [IpcChannel.Chat_GetReview]: IpcRequestContract<{ sessionId: string }, Result<ChatReview[]>>
  [IpcChannel.Chat_AnswerReview]: IpcRequestContract<ChatReviewAnswer, Result<boolean>>
  [IpcChannel.Chat_ListWorkingNotes]: IpcRequestContract<
    ChatListWorkingNotesRequest,
    Result<ChatWorkingNotesPage>
  >
  [IpcChannel.Chat_ReadWorkingNote]: IpcRequestContract<
    ChatReadWorkingNoteRequest,
    Result<RuntimeNoteContent>
  >
  [IpcChannel.Chat_UpdateGoalLifecycle]: IpcRequestContract<
    ChatUpdateGoalLifecycleRequest,
    Result<ChatUpdateGoalLifecycleResponse>
  >
  [IpcChannel.Chat_GetGoalLifecycle]: IpcRequestContract<
    ChatGetGoalLifecycleRequest,
    Result<ChatGetGoalLifecycleResponse>
  >
  [IpcChannel.Chat_GetDebugTrace]: IpcRequestContract<
    ChatDebugTraceRequest,
    Result<ChatDebugTracePage>
  >
  [IpcChannel.Execution_ProvideGuidance]: IpcRequestContract<ExecutionProvideGuidanceRequest, void>
  [IpcChannel.Execution_AnswerInteraction]: IpcRequestContract<
    ExecutionAnswerInteractionRequest,
    void
  >
  [IpcChannel.Execution_HasPendingInteraction]: IpcRequestContract<
    ExecutionHasPendingInteractionRequest,
    Result<ExecutionHasPendingInteractionResult>
  >

  [IpcChannel.Onboarding_GuideResult]: IpcRequestContract<
    VelarHookGuideBubbleResult,
    Result<boolean>
  >
  [IpcChannel.Config_Get]: IpcRequestContract<ConfigKeyValue, Result<AppConfigMap[ConfigKeyValue]>>
  [IpcChannel.Config_Set]: IpcRequestContract<
    [
      key: ConfigKeyValue,
      value: AppConfigMap[ConfigKeyValue],
      expected?: AppConfigMap[ConfigKeyValue],
    ],
    Result<AppConfigMap[ConfigKeyValue]>
  >
  [IpcChannel.Config_RevealFile]: IpcRequestContract<void, Result<void>>
  [IpcChannel.Config_GetWebSearchSettings]: IpcRequestContract<void, Result<WebSearchSettings>>
  [IpcChannel.Config_UpdateWebSearchSettings]: IpcRequestContract<
    WebSearchSettingsUpdate,
    Result<WebSearchSettings>
  >

  [IpcChannel.Features_List]: IpcRequestContract<void, Result<DesktopFeatureCatalog>>
  [IpcChannel.Features_RefreshDistributions]: IpcRequestContract<void, Result<void>>
  [IpcChannel.Features_GetInstallProgress]: IpcRequestContract<
    void,
    Result<readonly DesktopFeatureInstallProgress[]>
  >
  [IpcChannel.Features_SetEnabled]: IpcRequestContract<
    { id: string; enabled: boolean },
    Result<void>
  >
  [IpcChannel.Features_ReadInstructions]: IpcRequestContract<
    FeatureSelection,
    Result<Nullable<string>>
  >
  [IpcChannel.Features_Export]: IpcRequestContract<FeatureExportSelection, Result<void>>
  [IpcChannel.Features_Install]: IpcRequestContract<FeatureInstallRequest, Result<void>>
  [IpcChannel.Features_InvokeAction]: IpcRequestContract<
    FeatureActionInvocation,
    Result<FeatureActionReceipt>
  >
  [IpcChannel.Features_SetDownloadPaused]: IpcRequestContract<
    { requestId: string; paused: boolean },
    Result<void>
  >
  [IpcChannel.Features_CancelInstall]: IpcRequestContract<{ requestId: string }, Result<void>>
  [IpcChannel.Features_Remove]: IpcRequestContract<{ id: string }, Result<void>>
  [IpcChannel.System_ListCapabilityPermissions]: IpcRequestContract<
    void,
    Result<readonly PluginPermissionStatus[]>
  >
  [IpcChannel.System_RequestCapabilityPermission]: IpcRequestContract<
    { id: PluginPermissionId },
    Result<PluginPermissionStatus>
  >
  [IpcChannel.People_List]: IpcRequestContract<void, Result<readonly Person[]>>
  [IpcChannel.People_ListTemplates]: IpcRequestContract<void, Result<readonly PersonTemplate[]>>
  [IpcChannel.People_ListImportedTemplates]: IpcRequestContract<
    void,
    Result<readonly PersonTemplate[]>
  >
  [IpcChannel.People_ImportTemplate]: IpcRequestContract<
    PersonTemplateImportRequest,
    Result<PersonTemplate>
  >
  [IpcChannel.People_Skills]: IpcRequestContract<string, Result<readonly string[]>>
  [IpcChannel.People_Clone]: IpcRequestContract<PersonCloneRequest, Result<Person>>
  [IpcChannel.People_Update]: IpcRequestContract<PersonUpdateRequest, Result<Person>>
  [IpcChannel.People_Delete]: IpcRequestContract<PersonDeleteRequest, Result<void>>
  [IpcChannel.People_Create]: IpcRequestContract<PersonCreateRequest, Result<Person>>
  [IpcChannel.Memory_ListEntries]: IpcRequestContract<MemoryListRequest, Result<MemoryReadResult>>
  [IpcChannel.Memory_VerifyApiKey]: IpcRequestContract<string, Result<void>>
  [IpcChannel.Memory_RemoveEntry]: IpcRequestContract<
    MemoryRemoveRequest,
    Result<MemoryWriteReceipt>
  >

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
  [IpcChannel.Project_ListRecent]: IpcRequestContract<void, Result<string[]>>
  [IpcChannel.Project_ReadFile]: IpcRequestContract<
    WorkspaceProjectReadFileRequest,
    Result<WorkspaceProjectReadFileResult>
  >
  [IpcChannel.Project_WriteFile]: IpcRequestContract<
    WorkspaceProjectWriteFileRequest,
    Result<WorkspaceProjectReadFileResult>
  >
  [IpcChannel.Project_SetFileWatch]: IpcRequestContract<WorkspaceProjectWatchRequest, Result<void>>
  [IpcChannel.Project_SearchEntries]: IpcRequestContract<
    WorkspaceProjectSearchEntriesRequest,
    Result<WorkspaceProjectSearchEntriesResult>
  >
  [IpcChannel.Project_SearchContent]: IpcRequestContract<
    WorkspaceProjectSearchContentRequest,
    Result<WorkspaceProjectSearchContentResult>
  >

  [IpcChannel.Desktop_GetSpaceOverview]: IpcRequestContract<
    DesktopSessionRequest,
    Result<DesktopSpaceOverview>
  >
  [IpcChannel.Browser_ToggleSessionWindow]: IpcRequestContract<
    DesktopSessionRequest,
    Result<DesktopBrowserSessionState>
  >
  [IpcChannel.Browser_ShowPanelWindow]: IpcRequestContract<
    DesktopBrowserPanelWindowRequest,
    Result<void>
  >
  [IpcChannel.Browser_GetSessionState]: IpcRequestContract<
    DesktopSessionRequest,
    Result<DesktopBrowserSessionState>
  >
  [IpcChannel.Browser_NavigatePage]: IpcRequestContract<
    DesktopBrowserPageNavigationRequest,
    Result<void>
  >
  [IpcChannel.Browser_OpenHome]: IpcRequestContract<
    DesktopSessionRequest,
    Result<DesktopBrowserSessionState>
  >
  [IpcChannel.Browser_SetViewport]: IpcRequestContract<
    DesktopBrowserViewportRequest,
    Result<BrowserViewportResult>
  >
  [IpcChannel.Browser_SetPageZoom]: IpcRequestContract<
    DesktopBrowserPageZoomRequest,
    Result<BrowserPageZoomResult>
  >
  [IpcChannel.Browser_CapturePageScreenshot]: IpcRequestContract<
    DesktopBrowserScreenshotRequest,
    Result<BrowserScreenshotArtifact>
  >
  [IpcChannel.Browser_ManageUserScripts]: IpcRequestContract<
    DesktopBrowserUserScriptsRequest,
    Result<BrowserUserScriptMutationResult>
  >
  [IpcChannel.Browser_GetWorkspaceArtifacts]: IpcRequestContract<
    DesktopBrowserWorkspaceArtifactsRequest,
    Result<BrowserWorkspaceArtifactsOverview>
  >
  [IpcChannel.Browser_ReadWorkspaceFile]: IpcRequestContract<
    DesktopBrowserWorkspaceFileRequest,
    Result<ProjectReadFileResult>
  >
  [IpcChannel.Browser_EnterSite]: IpcRequestContract<
    DesktopBrowserSiteRequest,
    Result<DesktopBrowserSessionState>
  >
  [IpcChannel.Browser_PageCaptureFrozen]: IpcRequestContract<
    DesktopBrowserPageCaptureFrozenRequest,
    Result<void>
  >
  [IpcChannel.System_RequestNotificationPermission]: IpcRequestContract<
    void,
    Result<SystemNotificationPermissionStatus>
  >
  [IpcChannel.System_ReadLocalAttachmentFile]: IpcRequestContract<
    SystemLocalAttachmentFileRequest,
    Result<SystemLocalAttachmentFileResult>
  >
  [IpcChannel.System_OpenPath]: IpcRequestContract<
    SystemOpenPathRequest,
    Result<SystemOpenPathResult>
  >
  [IpcChannel.System_RevealPath]: IpcRequestContract<
    SystemPathActionRequest,
    Result<SystemRevealPathResult>
  >
  [IpcChannel.System_PickDirectory]: IpcRequestContract<void, Result<Nullable<string>>>
  [IpcChannel.System_DeleteSession]: IpcRequestContract<DesktopSessionRequest, Result<void>>
  [IpcChannel.System_ListBackgroundTasks]: IpcRequestContract<
    ShellBackgroundTaskQueryOptions,
    Result<SystemBackgroundTaskRecord[]>
  >
  [IpcChannel.System_TerminateBackgroundTask]: IpcRequestContract<
    SystemBackgroundTaskTerminateRequest,
    Result<ShellTaskTerminateReport>
  >
  [IpcChannel.System_TerminateSessionBackgroundTasks]: IpcRequestContract<
    SystemSessionBackgroundTasksTerminateRequest,
    Result<SystemSessionBackgroundTasksTerminateResult>
  >
  [IpcChannel.System_StartConsoleCommand]: IpcRequestContract<
    SystemConsoleCommandRequest,
    Result<SystemConsoleCommandStart>
  >
  [IpcChannel.System_ReadConsoleOutput]: IpcRequestContract<
    ShellConsoleOutputRequest,
    Result<SystemConsoleOutput>
  >
  [IpcChannel.System_WriteConsoleInput]: IpcRequestContract<
    ShellConsoleInputRequest,
    Result<ShellConsoleControlResult>
  >
  [IpcChannel.System_InterruptConsole]: IpcRequestContract<
    ShellConsoleInterruptRequest,
    Result<ShellConsoleControlResult>
  >
  [IpcChannel.System_ResizeConsole]: IpcRequestContract<
    ShellConsoleResizeRequest,
    Result<ShellConsoleControlResult>
  >
  [IpcChannel.Project_AddRoot]: IpcRequestContract<
    DesktopProjectRootAddRequest,
    Result<DesktopSpaceOverview>
  >
  [IpcChannel.Project_SetActiveRoot]: IpcRequestContract<
    DesktopProjectRootRequest,
    Result<DesktopSpaceOverview>
  >
  [IpcChannel.Project_RemoveRoot]: IpcRequestContract<
    DesktopProjectRootRequest,
    Result<DesktopSpaceOverview>
  >
  [IpcChannel.Project_GetGitStatus]: IpcRequestContract<
    DesktopProjectGitStatusRequest,
    Result<DesktopProjectGitStatus>
  >
}

export type IpcEventContracts = {
  [IpcChannel.ScheduledTasks_Changed]: IpcEventContract<null>
  [IpcChannel.App_UpdateStateChanged]: IpcEventContract<DesktopUpdateState>
  [IpcChannel.Account_SessionInvalidated]: IpcEventContract<{
    readonly reason: 'session-replaced' | 'device-revoked'
  }>
  [IpcChannel.Account_SnapshotChanged]: IpcEventContract<CloudAccountSnapshot>
  [IpcChannel.Chat_StreamEvent]: IpcEventContract<ChatStreamEventEnvelope>
  [IpcChannel.Chat_HookSendTask]: IpcEventContract<ChatHookSendTaskEvent>
  [IpcChannel.Chat_HookFocusSession]: IpcEventContract<ChatHookFocusSessionEvent>
  [IpcChannel.Chat_HookBridgePing]: IpcEventContract<ChatHookBridgePingEvent>
  [IpcChannel.Chat_HookProvideGuidance]: IpcEventContract<ChatHookProvideGuidanceEvent>
  [IpcChannel.Onboarding_GuideCommand]: IpcEventContract<OnboardingGuideCommandEvent>
  [IpcChannel.Chat_ReviewChanged]: IpcEventContract<{ sessionId: string }>
  [IpcChannel.Chat_WorkingNotesChanged]: IpcEventContract<{ sessionId: string }>
  [IpcChannel.Browser_SiteChanged]: IpcEventContract<DesktopBrowserSiteChangedEvent>
  [IpcChannel.Browser_PageCaptureFreeze]: IpcEventContract<DesktopBrowserPageCaptureFreezeEvent>
  [IpcChannel.Project_RootsChanged]: IpcEventContract<DesktopProjectRootsChangedEvent>
  [IpcChannel.Project_FilesChanged]: IpcEventContract<DesktopProjectFilesChangedEvent>
  [IpcChannel.System_BackgroundTasksChanged]: IpcEventContract<SystemBackgroundTasksChangedEvent>
  [IpcChannel.System_ConsoleOutput]: IpcEventContract<SystemConsoleOutputEvent>
  [IpcChannel.Features_Changed]: IpcEventContract<FeatureCatalogChange>
  [IpcChannel.Features_InstallProgress]: IpcEventContract<DesktopFeatureInstallProgress>
  [IpcChannel.People_Changed]: IpcEventContract<{ removedPersonId: string } | undefined>
  [IpcChannel.Config_ChangedExternally]: IpcEventContract<{ key: ConfigKeyValue }>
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
    : IpcRequest<C> extends readonly unknown[]
      ? IpcRequest<C>
      : [IpcRequest<C>]
