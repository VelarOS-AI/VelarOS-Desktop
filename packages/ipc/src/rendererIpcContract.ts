import type {
  BrowserCaptureScreenshotOptions,
  BrowserPageNavigationOptions,
  BrowserPageZoomOptions,
  BrowserPageZoomResult,
  BrowserScreenshotArtifact,
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserViewportOptions,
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

import type { ConfigKeyValue } from './appConfigContracts'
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
import type {
  IpcEventChannel,
  IpcEventPayload,
  IpcRequestArgs,
  IpcRequestChannel,
  IpcResponse,
} from './contracts'
import type { DesktopUpdateState } from './desktopAppContracts'
import type { DesktopUpdateChannel } from './desktopConfigContracts'
import {
  type BrowserWorkspaceArtifactsOverview,
  type DesktopBrowserPageCaptureFreezeEvent,
  type DesktopBrowserPanel,
  type DesktopBrowserSessionState,
  type DesktopBrowserSiteChangedEvent,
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
  ChatConfig,
  DesktopBrowserConfig,
  SystemConfig,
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
  type DesktopProjectRootAddOptions,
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
import type { DesktopSpaceOverview } from './desktopSpaceContracts'
import {
  type SystemBackgroundTaskRecord,
  type SystemBackgroundTasksChangedEvent,
  type SystemConsoleCommandRequest,
  type SystemConsoleCommandStart,
  type SystemConsoleOutput,
  type SystemConsoleOutputEvent,
  type SystemLocalAttachmentFileRequest,
  type SystemLocalAttachmentFileResult,
  type SystemOpenPathResult,
  type SystemRevealPathResult,
  type SystemSessionBackgroundTasksTerminateResult,
} from './desktopSystemContracts'
import type { FeatureActionInvocation, FeatureActionReceipt } from './feature-actions'
import type {
  DesktopFeatureCatalog,
  DesktopFeatureInstallProgress,
  FeatureExportSelection,
  FeatureInstallRequest,
  FeatureSelection,
} from './features'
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
import type {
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

/** preload 与 renderer 共用的窄桥；订阅只交付产品载荷，不暴露 Electron 事件。 */
export interface RendererIpcBridge {
  /** 仅用于用户拖拽导入的文件。 */
  getPathForFile(file: File): string
  invoke<C extends IpcRequestChannel>(
    channel: C,
    ...args: IpcRequestArgs<C>
  ): Promise<IpcResponse<C>>
  send<C extends IpcRequestChannel>(channel: C, ...args: IpcRequestArgs<C>): void
  sendSync<C extends IpcRequestChannel>(channel: C, ...args: IpcRequestArgs<C>): IpcResponse<C>
  on<C extends IpcEventChannel>(
    channel: C,
    listener: (payload: IpcEventPayload<C>) => void
  ): () => void
}

interface RendererIpcMethodTable {
  listPeople: () => Promise<Result<readonly Person[]>>
  listPersonTemplates: () => Promise<Result<readonly PersonTemplate[]>>
  listImportedPersonTemplates: () => Promise<Result<readonly PersonTemplate[]>>
  importPersonTemplate: (request: PersonTemplateImportRequest) => Promise<Result<PersonTemplate>>
  listPersonSkills: (personId: string) => Promise<Result<readonly string[]>>
  clonePerson: (request: PersonCloneRequest) => Promise<Result<Person>>
  updatePerson: (request: PersonUpdateRequest) => Promise<Result<Person>>
  deletePerson: (request: PersonDeleteRequest) => Promise<Result<void>>
  createPerson: (request: PersonCreateRequest) => Promise<Result<Person>>
  onPeopleChanged: (
    listener: (change: IpcEventPayload<IpcChannel.People_Changed>) => void
  ) => () => void
  getUpdateState: () => Promise<Result<DesktopUpdateState>>
  setUpdateChannel: (channel: DesktopUpdateChannel) => Promise<Result<DesktopUpdateState>>
  checkForUpdates: () => Promise<Result<DesktopUpdateState>>
  downloadUpdate: () => Promise<Result<DesktopUpdateState>>
  pauseUpdate: () => Promise<Result<DesktopUpdateState>>
  restartToUpdate: () => Promise<Result<void>>
  /** 硬刷新当前窗口（绕过 HTTP 缓存）：用于陈旧模块 chunk 自愈，普通 reload 命中 immutable 缓存无效。 */
  reloadWindowIgnoringCache: () => Promise<void>
  onUpdateStateChanged: (listener: (state: DesktopUpdateState) => void) => () => void
  focusCommandConsoleWindow: () => Promise<boolean>

  signInCloudAccount: (request: CloudAccountSignInRequest) => Promise<Result<CloudAccountSnapshot>>
  signInCloudAccountWithGoogle: (
    request?: CloudAccountGoogleSignInRequest
  ) => Promise<Result<CloudAccountSnapshot>>
  signOutCloudAccount: () => Promise<Result<void>>
  getCloudAccountSnapshot: () => Promise<Result<CloudAccountSnapshot>>
  getCloudAccountRewards: () => Promise<Result<CloudAccountRewardsSnapshot>>
  getPublicModelCostCatalog: () => Promise<Result<ModelPricingCatalog>>
  updateCloudManagedModelSelection: (model: string) => Promise<Result<CloudVelarManagedModelConfig>>
  submitCloudAccountFeedback: (input: CloudFeedbackSubmission) => Promise<Result<{ id: string }>>
  openCloudWebsitePage: (target: CloudWebsitePageTarget) => Promise<Result<void>>
  openCloudAccountPage: (target: CloudAccountPageTarget) => Promise<Result<void>>
  onCloudAccountSessionInvalidated: (
    listener: (event: { readonly reason: 'session-replaced' | 'device-revoked' }) => void
  ) => () => void
  onCloudAccountSnapshotChanged: (listener: (snapshot: CloudAccountSnapshot) => void) => () => void

  // Chat
  sendChat: (request: ChatSendRequest) => Promise<void>
  abortChat: (input: string | { sessionId: string }) => Promise<IpcResponse<IpcChannel.Chat_Abort>>
  generateChatSuggestions: (
    request: ChatGenerateSuggestionsRequest
  ) => Promise<Result<ChatGenerateSuggestionsResponse>>
  saveSessionState: (request: ChatSaveSessionStateRequest) => Promise<Result<void>>
  deleteSessionState: (sessionId: string) => Promise<Result<void>>
  getSessionStoragePath: (sessionId: string) => Promise<Result<{ path: string }>>
  saveSessionStateSync: (request: ChatSaveSessionStateRequest) => Result<void>
  loadAllSessionStates: () => Promise<Result<ChatSessionStateDiskEntry[]>>
  loadStartupSessionState: () => Promise<Result<ChatStartupSessionStateResponse>>
  saveFolderRegistry: (request: ChatSaveFolderRegistryRequest) => Promise<Result<void>>
  saveFolderRegistrySync: (request: ChatSaveFolderRegistryRequest) => Result<void>
  loadFolderRegistry: () => Promise<Result<Nullable<ChatFolderRegistrySnapshot>>>
  searchSessions: (request: ChatSessionSearchRequest) => Promise<Result<ChatSessionSearchResponse>>
  forkSession: (request: ChatForkSessionRequest) => Promise<Result<ChatSessionStateDiskEntry>>
  loadOlderMessages: (
    request: ChatLoadOlderMessagesRequest
  ) => Promise<Result<ChatLoadOlderMessagesResponse>>
  loadWorkerThreadDetail: (
    request: ChatLoadWorkerThreadDetailRequest
  ) => Promise<Result<ChatLoadWorkerThreadDetailResponse>>
  loadRunChangesPatch: (
    request: ChatLoadRunChangesPatchRequest
  ) => Promise<Result<ChatLoadRunChangesPatchResponse>>
  getReview: (request: { sessionId: string }) => Promise<Result<ChatReview[]>>
  answerReview: (request: ChatReviewAnswer) => Promise<Result<boolean>>
  onReviewChanged: (listener: (event: { sessionId: string }) => void) => () => void
  listWorkingNotes: (request: ChatListWorkingNotesRequest) => Promise<Result<ChatWorkingNotesPage>>
  readWorkingNote: (request: ChatReadWorkingNoteRequest) => Promise<Result<RuntimeNoteContent>>
  onWorkingNotesChanged: (listener: (event: { sessionId: string }) => void) => () => void
  updateGoalLifecycle: (
    request: ChatUpdateGoalLifecycleRequest
  ) => Promise<Result<ChatUpdateGoalLifecycleResponse>>
  getGoalLifecycle: (
    request: ChatGetGoalLifecycleRequest
  ) => Promise<Result<ChatGetGoalLifecycleResponse>>
  getDebugTrace: (request: ChatDebugTraceRequest) => Promise<Result<ChatDebugTracePage>>
  provideExecutionGuidance: (request: ExecutionProvideGuidanceRequest) => Promise<void>
  answerInteraction: (request: ExecutionAnswerInteractionRequest) => Promise<void>
  hasPendingExecutionInteraction: (
    request: ExecutionHasPendingInteractionRequest
  ) => Promise<Result<ExecutionHasPendingInteractionResult>>
  onGuideCommand: (listener: (event: OnboardingGuideCommandEvent) => void) => () => void
  submitGuideResult: (result: VelarHookGuideBubbleResult) => Promise<Result<boolean>>
  listProjectDirectory: (
    request: WorkspaceProjectListDirectoryRequest
  ) => Promise<Result<WorkspaceProjectListDirectoryResult>>
  listRecentProjects: () => Promise<Result<string[]>>
  readProjectFile: (
    request: WorkspaceProjectReadFileRequest
  ) => Promise<Result<WorkspaceProjectReadFileResult>>
  writeProjectFile: (
    request: WorkspaceProjectWriteFileRequest
  ) => Promise<Result<WorkspaceProjectReadFileResult>>
  setProjectFileWatch: (request: WorkspaceProjectWatchRequest) => Promise<Result<void>>
  searchProjectEntries: (
    request: WorkspaceProjectSearchEntriesRequest
  ) => Promise<Result<WorkspaceProjectSearchEntriesResult>>
  searchProjectContent: (
    request: WorkspaceProjectSearchContentRequest
  ) => Promise<Result<WorkspaceProjectSearchContentResult>>
  onProjectFilesChanged: (cb: (event: DesktopProjectFilesChangedEvent) => void) => () => void
  onProjectRootsChanged: (cb: (event: DesktopProjectRootsChangedEvent) => void) => () => void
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
  hookTaskFailed: (payload: ChatHookTaskFailureRequest) => Promise<void>
  onHookProvideGuidance: (cb: (event: ChatHookProvideGuidanceEvent) => void) => () => void
  getChatStreamSnapshots: (request?: ChatStreamSnapshotRequest) => Promise<ChatStreamSnapshot[]>
  onBrowserSiteChanged: (cb: (event: DesktopBrowserSiteChangedEvent) => void) => () => void

  onBrowserPageCaptureFreeze: (
    cb: (event: DesktopBrowserPageCaptureFreezeEvent) => void
  ) => () => void
  /** 界面已经把这一次的定格图盖在页面上了，主进程可以开始截。 */
  confirmBrowserPageCaptureFrozen: (freezeId: string) => Promise<Result<void>>

  // Config
  getChatConfig: () => Promise<Result<ChatConfig>>
  setChatConfig: (config: ChatConfig) => Promise<Result<ChatConfig>>
  getSystemConfig: () => Promise<Result<SystemConfig>>
  setSystemConfig: (config: SystemConfig, expected?: SystemConfig) => Promise<Result<SystemConfig>>
  getBrowserConfig: () => Promise<Result<DesktopBrowserConfig>>
  setBrowserConfig: (
    config: DesktopBrowserConfig,
    expected?: DesktopBrowserConfig
  ) => Promise<Result<DesktopBrowserConfig>>
  revealSettingsFile: () => Promise<Result<void>>
  getWebSearchSettings: () => Promise<Result<WebSearchSettings>>
  updateWebSearchSettings: (update: WebSearchSettingsUpdate) => Promise<Result<WebSearchSettings>>

  // 长期记忆：有记忆的作用域、作用域里的条目、删一条
  listFeatures: () => Promise<Result<DesktopFeatureCatalog>>
  refreshFeatureDistributions: () => Promise<Result<void>>
  getInstallProgress: () => Promise<Result<readonly DesktopFeatureInstallProgress[]>>
  onInstallProgress: (listener: (progress: DesktopFeatureInstallProgress) => void) => () => void
  setFeatureEnabled: (id: string, enabled: boolean) => Promise<Result<void>>
  readFeatureInstructions: (selection: FeatureSelection) => Promise<Result<Nullable<string>>>
  invokeFeatureAction: (request: FeatureActionInvocation) => Promise<Result<FeatureActionReceipt>>
  exportFeature: (selection: FeatureExportSelection) => Promise<Result<void>>
  installFeature: (request: FeatureInstallRequest) => Promise<Result<void>>
  setFeatureDownloadPaused: (requestId: string, paused: boolean) => Promise<Result<void>>
  cancelFeatureInstall: (requestId: string) => Promise<Result<void>>
  removeFeature: (id: string) => Promise<Result<void>>
  onFeaturesChanged: (
    cb: (change: IpcEventPayload<IpcChannel.Features_Changed>) => void
  ) => () => void
  listCapabilityPermissions: () => Promise<Result<readonly PluginPermissionStatus[]>>
  requestCapabilityPermission: (id: PluginPermissionId) => Promise<Result<PluginPermissionStatus>>
  listMemoryEntries: (request: MemoryListRequest) => Promise<Result<MemoryReadResult>>
  verifyMemoryApiKey: (apiKey: string) => Promise<Result<void>>
  removeMemoryEntry: (request: MemoryRemoveRequest) => Promise<Result<MemoryWriteReceipt>>

  // Models
  listProviderModels: (request: ListProviderModelsRequest) => Promise<Result<ProviderModelCatalog>>
  validateProviderRuntime: (
    request: ValidateProviderRuntimeRequest
  ) => Promise<Result<{ ok: boolean; message: Nullable<string> }>>

  // System
  getDesktopSpaceOverview: (sessionId: string) => Promise<Result<DesktopSpaceOverview>>
  /** 主进程侧改了配置（如 hook 控制面 config_op）后的失效通知；收到即重读，别沿用手上的快照。 */
  onConfigChangedExternally: (listener: (event: { key: ConfigKeyValue }) => void) => () => void

  toggleSessionWindow: (sessionId: string) => Promise<Result<DesktopBrowserSessionState>>
  showBrowserPanelWindow: (sessionId: string, panel: DesktopBrowserPanel) => Promise<Result<void>>
  getSessionState: (sessionId: string) => Promise<Result<DesktopBrowserSessionState>>
  openBrowserHome: (sessionId: string) => Promise<Result<DesktopBrowserSessionState>>
  setBrowserViewport: (
    sessionId: string,
    options: BrowserViewportOptions
  ) => Promise<Result<BrowserViewportResult>>
  setBrowserPageZoom: (
    sessionId: string,
    options: BrowserPageZoomOptions
  ) => Promise<Result<BrowserPageZoomResult>>
  captureBrowserPageScreenshot: (
    sessionId: string,
    options: BrowserCaptureScreenshotOptions
  ) => Promise<Result<BrowserScreenshotArtifact>>
  manageBrowserUserScripts: (
    sessionId: string,
    request: BrowserUserScriptManageRequest
  ) => Promise<Result<BrowserUserScriptMutationResult>>
  getBrowserWorkspaceArtifacts: (
    sessionId: string,
    options?: { limit?: number }
  ) => Promise<Result<BrowserWorkspaceArtifactsOverview>>
  readBrowserWorkspaceFile: (
    sessionId: string,
    options: { path: string; maxChars?: number }
  ) => Promise<Result<ProjectReadFileResult>>
  navigateBrowserPage: (
    sessionId: string,
    options: BrowserPageNavigationOptions
  ) => Promise<Result<void>>

  enterBrowserSite: (
    sessionId: string,
    url: string,
    present?: boolean
  ) => Promise<Result<DesktopBrowserSessionState>>

  requestSystemNotificationPermission: () => Promise<Result<SystemNotificationPermissionStatus>>
  readLocalAttachmentFile: (
    request: SystemLocalAttachmentFileRequest
  ) => Promise<Result<SystemLocalAttachmentFileResult>>
  deleteSession: (sessionId: string) => Promise<Result<void>>
  listBackgroundTasks: (
    sessionIdOrSessionIds: string | string[],
    options?: Omit<ShellBackgroundTaskQueryOptions, 'sessionId' | 'sessionIds'>
  ) => Promise<Result<SystemBackgroundTaskRecord[]>>
  onBackgroundTasksChanged: (cb: (event: SystemBackgroundTasksChangedEvent) => void) => () => void
  terminateBackgroundTask: (
    sessionId: string,
    taskId: string,
    options?: { force?: boolean }
  ) => Promise<Result<ShellTaskTerminateReport>>
  terminateSessionBackgroundTasks: (
    sessionId: string,
    options?: { force?: boolean }
  ) => Promise<Result<SystemSessionBackgroundTasksTerminateResult>>
  startConsoleCommand: (
    request: SystemConsoleCommandRequest
  ) => Promise<Result<SystemConsoleCommandStart>>
  readConsoleOutput: (request: ShellConsoleOutputRequest) => Promise<Result<SystemConsoleOutput>>
  writeConsoleInput: (
    request: ShellConsoleInputRequest
  ) => Promise<Result<ShellConsoleControlResult>>
  interruptConsole: (
    request: ShellConsoleInterruptRequest
  ) => Promise<Result<ShellConsoleControlResult>>
  resizeConsole: (request: ShellConsoleResizeRequest) => Promise<Result<ShellConsoleControlResult>>
  onConsoleOutput: (cb: (event: SystemConsoleOutputEvent) => void) => () => void
  openPath: (
    sessionId: string,
    path: string,
    directoryOnly?: boolean
  ) => Promise<Result<SystemOpenPathResult>>
  revealPath: (sessionId: string, path: string) => Promise<Result<SystemRevealPathResult>>
  pickDirectory: () => Promise<Result<Nullable<string>>>
  addProjectRoot: (
    sessionId: string,
    path: string,
    options?: DesktopProjectRootAddOptions
  ) => Promise<Result<DesktopSpaceOverview>>
  setActiveProjectRoot: (sessionId: string, path: string) => Promise<Result<DesktopSpaceOverview>>
  removeProjectRoot: (sessionId: string, path: string) => Promise<Result<DesktopSpaceOverview>>
  getProjectGitStatus: (
    request: DesktopProjectGitStatusRequest
  ) => Promise<Result<DesktopProjectGitStatus>>
}

type RendererIpcMethodPick<K extends keyof RendererIpcMethodTable> = Pick<RendererIpcMethodTable, K>

export interface RendererIpcApi {
  people: RendererIpcMethodPick<
    | 'listPeople'
    | 'listPersonTemplates'
    | 'listImportedPersonTemplates'
    | 'importPersonTemplate'
    | 'clonePerson'
    | 'updatePerson'
    | 'deletePerson'
    | 'listPersonSkills'
    | 'createPerson'
    | 'onPeopleChanged'
  >
  app: RendererIpcMethodPick<
    | 'getUpdateState'
    | 'setUpdateChannel'
    | 'checkForUpdates'
    | 'downloadUpdate'
    | 'pauseUpdate'
    | 'restartToUpdate'
    | 'reloadWindowIgnoringCache'
    | 'onUpdateStateChanged'
    | 'focusCommandConsoleWindow'
  > & {
    account: RendererIpcMethodPick<
      | 'signInCloudAccount'
      | 'signInCloudAccountWithGoogle'
      | 'signOutCloudAccount'
      | 'getCloudAccountSnapshot'
      | 'getCloudAccountRewards'
      | 'getPublicModelCostCatalog'
      | 'updateCloudManagedModelSelection'
      | 'submitCloudAccountFeedback'
      | 'openCloudWebsitePage'
      | 'openCloudAccountPage'
      | 'onCloudAccountSessionInvalidated'
      | 'onCloudAccountSnapshotChanged'
    >
  }
  chat: RendererIpcMethodPick<
    | 'sendChat'
    | 'abortChat'
    | 'generateChatSuggestions'
    | 'saveSessionState'
    | 'deleteSessionState'
    | 'getSessionStoragePath'
    | 'saveSessionStateSync'
    | 'loadAllSessionStates'
    | 'loadStartupSessionState'
    | 'saveFolderRegistry'
    | 'saveFolderRegistrySync'
    | 'loadFolderRegistry'
    | 'searchSessions'
    | 'forkSession'
    | 'loadOlderMessages'
    | 'loadWorkerThreadDetail'
    | 'loadRunChangesPatch'
    | 'getReview'
    | 'answerReview'
    | 'onReviewChanged'
    | 'listWorkingNotes'
    | 'readWorkingNote'
    | 'onWorkingNotesChanged'
    | 'updateGoalLifecycle'
    | 'getGoalLifecycle'
    | 'getDebugTrace'
    | 'provideExecutionGuidance'
    | 'answerInteraction'
    | 'hasPendingExecutionInteraction'
    | 'onStreamEvent'
    | 'onHookSendTask'
    | 'onHookFocusSession'
    | 'hookBridgeReady'
    | 'onHookBridgePing'
    | 'hookBridgePong'
    | 'hookTaskFailed'
    | 'onHookProvideGuidance'
    | 'getChatStreamSnapshots'
    | 'readLocalAttachmentFile'
    | 'deleteSession'
    | 'listBackgroundTasks'
    | 'onBackgroundTasksChanged'
    | 'terminateBackgroundTask'
    | 'terminateSessionBackgroundTasks'
    | 'startConsoleCommand'
    | 'readConsoleOutput'
    | 'writeConsoleInput'
    | 'interruptConsole'
    | 'resizeConsole'
    | 'onConsoleOutput'
  >
  hooks: RendererIpcMethodPick<'onGuideCommand' | 'submitGuideResult'>
  desktop: RendererIpcMethodPick<'getDesktopSpaceOverview'>
  scheduledTasks: {
    list: () => Promise<Result<ScheduledTaskSnapshot>>
    command: (command: ScheduledTaskCommand) => Promise<Result<void>>
    onChanged: (listener: () => void) => () => void
  }
  publicApi: {
    list: () => Promise<Result<PublicApiSnapshot>>
    issue: (request: PublicApiIssueRequest) => Promise<Result<PublicApiIssueResult>>
    setScopes: (request: PublicApiSetScopesRequest) => Promise<Result<PublicApiApplication>>
    revoke: (appId: string) => Promise<Result<boolean>>
  }
  system: RendererIpcMethodPick<'pickDirectory' | 'openPath' | 'revealPath'>
  project: RendererIpcMethodPick<
    | 'listRecentProjects'
    | 'listProjectDirectory'
    | 'readProjectFile'
    | 'writeProjectFile'
    | 'setProjectFileWatch'
    | 'searchProjectEntries'
    | 'searchProjectContent'
    | 'addProjectRoot'
    | 'removeProjectRoot'
    | 'setActiveProjectRoot'
    | 'onProjectFilesChanged'
    | 'onProjectRootsChanged'
    | 'getProjectGitStatus'
  >
  browser: RendererIpcMethodPick<
    | 'toggleSessionWindow'
    | 'showBrowserPanelWindow'
    | 'getSessionState'
    | 'openBrowserHome'
    | 'setBrowserViewport'
    | 'setBrowserPageZoom'
    | 'captureBrowserPageScreenshot'
    | 'manageBrowserUserScripts'
    | 'getBrowserWorkspaceArtifacts'
    | 'readBrowserWorkspaceFile'
    | 'navigateBrowserPage'
    | 'onBrowserPageCaptureFreeze'
    | 'confirmBrowserPageCaptureFrozen'
    | 'enterBrowserSite'
    | 'onBrowserSiteChanged'
  >
  settings: RendererIpcMethodPick<
    | 'getSystemConfig'
    | 'setSystemConfig'
    | 'getBrowserConfig'
    | 'setBrowserConfig'
    | 'revealSettingsFile'
    | 'getWebSearchSettings'
    | 'updateWebSearchSettings'
    | 'getChatConfig'
    | 'setChatConfig'
    | 'onConfigChangedExternally'
    | 'listFeatures'
    | 'refreshFeatureDistributions'
    | 'getInstallProgress'
    | 'onInstallProgress'
    | 'setFeatureEnabled'
    | 'readFeatureInstructions'
    | 'invokeFeatureAction'
    | 'exportFeature'
    | 'installFeature'
    | 'setFeatureDownloadPaused'
    | 'cancelFeatureInstall'
    | 'removeFeature'
    | 'onFeaturesChanged'
    | 'listCapabilityPermissions'
    | 'requestCapabilityPermission'
    | 'listMemoryEntries'
    | 'verifyMemoryApiKey'
    | 'removeMemoryEntry'
    | 'listProviderModels'
    | 'validateProviderRuntime'
    | 'requestSystemNotificationPermission'
  >
}
