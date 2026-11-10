import type {
  BrowserCaptureScreenshotOptions,
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPagePreviewStreamEvent,
  BrowserPageWindowState,
  BrowserScreenshotArtifact,
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserViewportOptions,
  BrowserViewportResult,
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

import type { ChatBrowserPreviewStreamRequest } from './browserPreviewContracts'
import type { IpcChannel } from './channels'
import type {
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
import type { AppBrowserPreviewWindowMoveRequest, DesktopUpdateState } from './desktopAppContracts'
import {
  type BrowserWorkspaceArtifactsOverview,
  type DesktopBrowserPageCaptureFreezeEvent,
  type DesktopBrowserSiteChangedEvent,
  type DesktopBrowserViewportChangedEvent,
  type DesktopBrowserWorkspaceFileRequest,
} from './desktopBrowserContracts'
import {
  type ChatDebugTracePage,
  type ChatDebugTraceRequest,
  type ChatGenerateSuggestionsRequest,
  type ChatGenerateSuggestionsResponse,
  type ChatHookSendTaskEvent,
  type ChatHookTaskFailureRequest,
  type ChatListWorkingNotesRequest,
  type ChatReadWorkingNoteRequest,
  type ChatSendRequest,
  type ChatTranslateThinkingRequest,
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
} from './desktopConfigContracts'
import type {
  OnboardingGuideCommandEvent,
  VelarHookGuideBubbleResult,
} from './desktopHookContracts'
import type {
  PersonMemoryListRequest,
  PersonMemoryReadResult,
  PersonMemoryRemoveRequest,
  PersonMemoryWriteReceipt,
} from './desktopMemoryContracts'
import type {
  PeopleCatalog,
  Person,
  PersonCloneRequest,
  PersonCreateRequest,
  PersonTemplate,
  PersonTemplateSaveRequest,
} from './desktopPeopleContracts'
import {
  type DesktopProjectFilesChangedEvent,
  type DesktopProjectGitStatus,
  type DesktopProjectGitStatusRequest,
  type DesktopProjectRootAddOptions,
  type DesktopProjectRootsChangedEvent,
  type ProjectReadFileResult,
} from './desktopProjectContracts'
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
import type {
  Team,
  TeamArchiveRequest,
  TeamCatalog,
  TeamCreateRequest,
  TeamDispatchReceipt,
  TeamMemberAddRequest,
  TeamMemberRemoveRequest,
  TeamRulesUpdateRequest,
  TeamTaskAssignRequest,
  TeamTaskCancelRequest,
  TeamTaskCreateRequest,
  TeamTaskDispatchRequest,
  TeamTaskReviewRequest,
} from './desktopTeamContracts'
import type { DesktopFeature, FeatureInstallRequest } from './features'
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
  ChatLoadWorkerThreadDetailRequest,
  ChatLoadWorkerThreadDetailResponse,
  ChatSaveFolderRegistryRequest,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotRequest,
  ChatTranslateThinkingResponse,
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
  getPeopleCatalog: () => Promise<Result<PeopleCatalog>>
  createPerson: (request: PersonCreateRequest) => Promise<Result<Person>>
  savePersonTemplate: (request: PersonTemplateSaveRequest) => Promise<Result<PersonTemplate>>
  clonePerson: (request: PersonCloneRequest) => Promise<Result<Person>>
  onPeopleChanged: (listener: () => void) => () => void
  getUpdateState: () => Promise<Result<DesktopUpdateState>>
  checkForUpdates: () => Promise<Result<DesktopUpdateState>>
  downloadUpdate: () => Promise<Result<DesktopUpdateState>>
  pauseUpdate: () => Promise<Result<DesktopUpdateState>>
  restartToUpdate: () => Promise<Result<void>>
  /** 硬刷新当前窗口（绕过 HTTP 缓存）：用于陈旧模块 chunk 自愈，普通 reload 命中 immutable 缓存无效。 */
  reloadWindowIgnoringCache: () => Promise<void>
  onUpdateStateChanged: (listener: (state: DesktopUpdateState) => void) => () => void
  focusCommandConsoleWindow: () => Promise<boolean>
  closeBrowserPreviewWindow: () => Promise<void>
  activateBrowserPreviewWindow: () => void
  moveBrowserPreviewWindow: (position: AppBrowserPreviewWindowMoveRequest) => void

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
  translateThinking: (
    request: ChatTranslateThinkingRequest
  ) => Promise<Result<ChatTranslateThinkingResponse>>
  generateChatSuggestions: (
    request: ChatGenerateSuggestionsRequest
  ) => Promise<Result<ChatGenerateSuggestionsResponse>>
  saveSessionState: (request: ChatSaveSessionStateRequest) => Promise<Result<void>>
  deleteSessionState: (sessionId: string) => Promise<Result<void>>
  saveSessionStateSync: (request: ChatSaveSessionStateRequest) => Result<void>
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
  startBrowserPreviewStream: (request: ChatBrowserPreviewStreamRequest) => Promise<Result<void>>
  stopBrowserPreviewStream: () => Promise<Result<void>>
  onBrowserPreviewEvent: (listener: (event: BrowserPagePreviewStreamEvent) => void) => () => void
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
  onBrowserViewportChanged: (cb: (event: DesktopBrowserViewportChangedEvent) => void) => () => void
  /** 截图要临时改动页面画面时主进程请界面盖上（frame）或拿掉（null）页面的定格图。 */
  onBrowserPageCaptureFreeze: (
    cb: (event: DesktopBrowserPageCaptureFreezeEvent) => void
  ) => () => void
  /** 界面已经把这一次的定格图盖在页面上了，主进程可以开始截。 */
  confirmBrowserPageCaptureFrozen: (freezeId: string) => Promise<Result<void>>

  // Config
  getChatConfig: () => Promise<Result<ChatConfig>>
  setChatConfig: (config: ChatConfig) => Promise<Result<ChatConfig>>
  getSystemConfig: () => Promise<Result<SystemConfig>>
  setSystemConfig: (config: SystemConfig) => Promise<Result<SystemConfig>>
  getBrowserConfig: () => Promise<Result<DesktopBrowserConfig>>
  setBrowserConfig: (config: DesktopBrowserConfig) => Promise<Result<DesktopBrowserConfig>>

  // 长期记忆：有记忆的作用域、作用域里的条目、删一条
  listFeatures: () => Promise<Result<readonly DesktopFeature[]>>
  installFeature: (request: FeatureInstallRequest) => Promise<Result<void>>
  cancelFeatureInstall: (requestId: string) => Promise<Result<void>>
  setFeatureEnabled: (id: string, enabled: boolean) => Promise<Result<void>>
  removeFeature: (id: string) => Promise<Result<void>>
  onFeaturesChanged: (cb: () => void) => () => void
  listCapabilityPermissions: () => Promise<Result<readonly PluginPermissionStatus[]>>
  requestCapabilityPermission: (id: PluginPermissionId) => Promise<Result<PluginPermissionStatus>>
  listMemoryEntries: (request: PersonMemoryListRequest) => Promise<Result<PersonMemoryReadResult>>
  removeMemoryEntry: (
    request: PersonMemoryRemoveRequest
  ) => Promise<Result<PersonMemoryWriteReceipt>>

  // Models
  listProviderModels: (request: ListProviderModelsRequest) => Promise<Result<ProviderModelCatalog>>
  validateProviderRuntime: (
    request: ValidateProviderRuntimeRequest
  ) => Promise<Result<{ ok: boolean; message: Nullable<string> }>>

  // System
  getDesktopSpaceOverview: (sessionId: string) => Promise<Result<DesktopSpaceOverview>>
  /** 主进程侧改了配置（如 hook 控制面 config_op）后的失效通知；收到即重读，别沿用手上的快照。 */
  onConfigChangedExternally: (listener: (event: { key: 'chat' | 'system' }) => void) => () => void
  getBrowserWorkspaceArtifacts: (
    sessionId: string,
    options?: { limit?: number }
  ) => Promise<Result<BrowserWorkspaceArtifactsOverview>>
  manageBrowserUserScripts: (
    sessionId: string,
    request: BrowserUserScriptManageRequest
  ) => Promise<Result<BrowserUserScriptMutationResult>>
  readBrowserWorkspaceFile: (
    sessionId: string,
    request: Omit<DesktopBrowserWorkspaceFileRequest, 'sessionId'>
  ) => Promise<Result<ProjectReadFileResult>>
  attachBrowserPage: (
    sessionId: string,
    browserScopeId: LooseOptional<string>,
    webContentsId: number,
    navigationHistory?: BrowserNavigationHistoryRestore
  ) => Promise<Result<BrowserPageWindowState>>
  detachBrowserPage: (
    sessionId: string,
    browserScopeId?: LooseOptional<string>
  ) => Promise<Result<BrowserPageWindowState>>
  setBrowserWorkspaceVisibility: (sessionId: string, visible: boolean) => Promise<Result<void>>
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
  createProjectDirectory: (name: string) => Promise<Result<string>>
  addProjectRoot: (
    sessionId: string,
    path: string,
    options?: DesktopProjectRootAddOptions
  ) => Promise<Result<DesktopSpaceOverview>>
  setActiveProjectRoot: (sessionId: string, path: string) => Promise<Result<DesktopSpaceOverview>>
  setSystemWorkspaceActive: (sessionId: string) => Promise<Result<DesktopSpaceOverview>>
  getProjectGitStatus: (
    request: DesktopProjectGitStatusRequest
  ) => Promise<Result<DesktopProjectGitStatus>>
}

type RendererIpcMethodPick<K extends keyof RendererIpcMethodTable> = Pick<RendererIpcMethodTable, K>

export interface RendererIpcApi {
  teams: {
    catalog(): Promise<Result<TeamCatalog>>
    create(request: TeamCreateRequest): Promise<Result<Team>>
    updateRules(request: TeamRulesUpdateRequest): Promise<Result<Team>>
    archive(request: TeamArchiveRequest): Promise<Result<Team>>
    addMember(request: TeamMemberAddRequest): Promise<Result<Team>>
    removeMember(request: TeamMemberRemoveRequest): Promise<Result<Team>>
    createTask(request: TeamTaskCreateRequest): Promise<Result<Team>>
    assignTask(request: TeamTaskAssignRequest): Promise<Result<Team>>
    dispatchTask(request: TeamTaskDispatchRequest): Promise<Result<TeamDispatchReceipt>>
    reviewTask(request: TeamTaskReviewRequest): Promise<Result<Team>>
    cancelTask(request: TeamTaskCancelRequest): Promise<Result<Team>>
    onChanged(listener: () => void): () => void
  }
  people: RendererIpcMethodPick<
    'getPeopleCatalog' | 'createPerson' | 'savePersonTemplate' | 'clonePerson' | 'onPeopleChanged'
  >
  app: RendererIpcMethodPick<
    | 'getUpdateState'
    | 'checkForUpdates'
    | 'downloadUpdate'
    | 'pauseUpdate'
    | 'restartToUpdate'
    | 'reloadWindowIgnoringCache'
    | 'onUpdateStateChanged'
    | 'focusCommandConsoleWindow'
    | 'closeBrowserPreviewWindow'
    | 'activateBrowserPreviewWindow'
    | 'moveBrowserPreviewWindow'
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
    | 'translateThinking'
    | 'generateChatSuggestions'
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
    | 'startBrowserPreviewStream'
    | 'stopBrowserPreviewStream'
    | 'onBrowserPreviewEvent'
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
  system: RendererIpcMethodPick<
    'pickDirectory' | 'openPath' | 'revealPath' | 'setSystemWorkspaceActive'
  >
  project: RendererIpcMethodPick<
    | 'listProjectDirectory'
    | 'readProjectFile'
    | 'writeProjectFile'
    | 'setProjectFileWatch'
    | 'searchProjectEntries'
    | 'searchProjectContent'
    | 'createProjectDirectory'
    | 'addProjectRoot'
    | 'setActiveProjectRoot'
    | 'onProjectFilesChanged'
    | 'onProjectRootsChanged'
    | 'getProjectGitStatus'
  >
  browser: RendererIpcMethodPick<
    | 'attachBrowserPage'
    | 'detachBrowserPage'
    | 'setBrowserWorkspaceVisibility'
    | 'navigateBrowserPage'
    | 'setBrowserViewport'
    | 'captureBrowserPageScreenshot'
    | 'getBrowserWorkspaceArtifacts'
    | 'manageBrowserUserScripts'
    | 'readBrowserWorkspaceFile'
    | 'onBrowserViewportChanged'
    | 'onBrowserPageCaptureFreeze'
    | 'confirmBrowserPageCaptureFrozen'
    | 'enterBrowserSite'
    | 'leaveBrowserSite'
    | 'onBrowserSiteChanged'
  >
  settings: RendererIpcMethodPick<
    | 'getSystemConfig'
    | 'setSystemConfig'
    | 'getBrowserConfig'
    | 'setBrowserConfig'
    | 'getChatConfig'
    | 'setChatConfig'
    | 'onConfigChangedExternally'
    | 'listFeatures'
    | 'installFeature'
    | 'cancelFeatureInstall'
    | 'setFeatureEnabled'
    | 'removeFeature'
    | 'onFeaturesChanged'
    | 'listCapabilityPermissions'
    | 'requestCapabilityPermission'
    | 'listMemoryEntries'
    | 'removeMemoryEntry'
    | 'listProviderModels'
    | 'validateProviderRuntime'
    | 'requestSystemNotificationPermission'
  >
}
