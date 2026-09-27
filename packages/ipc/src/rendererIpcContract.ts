import type { Result } from '@velaros-ai/core/result'
import type {
  ListProviderModelsRequest,
  ModelPricingCatalog,
  ProviderModelCatalog,
  ValidateProviderRuntimeRequest,
} from '@velaros-ai/model/contracts'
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
} from '@velaros-ai/velaros/browser/contracts'
import type {
  MemoryEntry,
  MemoryRemoved,
  MemoryScopeSummary,
} from '@velaros-ai/velaros/memory/contracts'
import type {
  ShellBackgroundTaskQueryOptions,
  ShellConsoleControlResult,
  ShellConsoleInputRequest,
  ShellConsoleInterruptRequest,
  ShellConsoleOutputRequest,
  ShellConsoleResizeRequest,
  ShellTaskTerminateReport,
} from '@velaros-ai/velaros/shell/contracts'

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
  ChatSessionSearchRequest,
  ChatSessionSearchResponse,
  ChatSessionStateDiskEntry,
  ChatStartupSessionStateResponse,
} from './chatPersistenceContracts'
import type {
  AppBrowserPreviewWindowMoveRequest,
  AppBrowserPreviewWindowRequest,
  AppOpenSettingsWindowRequest,
  DesktopUpdateState,
  IpcResponse,
} from './contracts'
import type { BrowserWorkspaceArtifactsOverview } from './desktopBrowserContracts'
import type { ChatUpdateGoalLifecycleRequest } from './desktopChatContracts'
import type {
  ChatDebugTracePage,
  ChatDebugTraceRequest,
  ChatDebugTurnDetail,
  ChatDebugTurnDetailRequest,
  ChatListWorkingNotesRequest,
  ChatReadWorkingNoteRequest,
  ChatSetWorkingNoteResidentRequest,
  ChatWorkingNotesPage,
  RuntimeNoteContent,
  WorkspaceEntry,
} from './desktopChatContracts'
import type {
  ChatGenerateSuggestionsRequest as DesktopChatGenerateSuggestionsRequest,
  ChatGenerateSuggestionsResponse as DesktopChatGenerateSuggestionsResponse,
  ChatHookSendTaskEvent as DesktopChatHookSendTaskEvent,
  ChatHookTaskFailureRequest,
  ChatSendRequest as DesktopChatSendRequest,
  ChatTranslateThinkingRequest as DesktopChatTranslateThinkingRequest,
} from './desktopContracts'
import type {
  ChatConfig,
  CloudAccountGoogleSignInRequest,
  CloudAccountPageTarget,
  CloudAccountRewardsSnapshot,
  CloudAccountSignInRequest,
  CloudAccountSnapshot,
  CloudFeedbackSubmission,
  CloudVelarManagedModelConfig,
  CloudWebsitePageTarget,
  DesktopBrowserConfig,
  DesktopBrowserPageCaptureFreezeEvent,
  DesktopBrowserSiteChangedEvent,
  DesktopBrowserViewportChangedEvent,
  DesktopBrowserWorkspaceFileRequest,
  DesktopProjectConfig,
  DesktopProjectFilesChangedEvent,
  DesktopProjectGitStatus,
  DesktopProjectGitStatusRequest,
  DesktopProjectRootAddOptions,
  DesktopProjectRootsChangedEvent,
  DesktopProjectRootScope,
  DesktopSpaceOverview,
  OnboardingGuideCommandEvent,
  SystemBackgroundTasksChangedEvent,
  SystemConfig,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemLocalAttachmentFileWriteRequest,
  SystemLocalAttachmentFileWriteResult,
  SystemNotificationPermissionStatus,
  SystemRelaunchAppRequest,
  SystemSessionBackgroundTasksTerminateResult,
  SystemWindowScreenshotResult,
  VelarHookCommand,
  VelarHookCommandResult,
  VelarHookEventQuery,
  VelarHookGuideBubbleResult,
  VelarHookSnapshot,
} from './desktopContracts'
import type { ProjectReadFileResult } from './desktopProjectContracts'
import type {
  SystemBackgroundTaskRecord,
  SystemConsoleCommandRequest,
  SystemConsoleCommandStart,
  SystemConsoleOutput,
  SystemConsoleOutputEvent,
  SystemOpenPathResult,
  SystemRevealPathResult,
} from './desktopSystemContracts'
import type {
  WorkspaceProjectListDirectoryRequest,
  WorkspaceProjectListDirectoryResult,
  WorkspaceProjectReadFileRequest,
  WorkspaceProjectReadFileResult,
  WorkspaceProjectSearchContentRequest,
  WorkspaceProjectSearchContentResult,
  WorkspaceProjectSearchEntriesRequest,
  WorkspaceProjectSearchEntriesResult,
} from './projectWorkspace'
import type {
  BackendLogNotificationEvent,
  ChatFolderRegistrySnapshot,
  ChatGetGoalLifecycleRequest,
  ChatGetGoalLifecycleResponse,
  ChatHookBridgePingEvent,
  ChatHookFocusSessionEvent,
  ChatHookProvideGuidanceEvent,
  ChatLoadWorkerThreadDetailRequest,
  ChatLoadWorkerThreadDetailResponse,
  ChatPersistSessionPayloadsRequest,
  ChatSaveFolderRegistryRequest,
  ChatSessionPayloadSnapshot,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotRequest,
  ChatTranslateThinkingResponse,
  ChatUpdateGoalLifecycleResponse,
  ExecutionAnswerInteractionRequest,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
} from './protocol'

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
  focusCommandConsoleWindow: () => Promise<boolean>
  openSettingsWindow: (request?: AppOpenSettingsWindowRequest) => Promise<void>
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
  sendChat: (request: DesktopChatSendRequest) => Promise<void>
  abortChat: (input: string | { sessionId: string }) => Promise<IpcResponse<IpcChannel.Chat_Abort>>
  translateThinking: (
    request: DesktopChatTranslateThinkingRequest
  ) => Promise<Result<ChatTranslateThinkingResponse>>
  generateChatSuggestions: (
    request: DesktopChatGenerateSuggestionsRequest
  ) => Promise<Result<DesktopChatGenerateSuggestionsResponse>>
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
  startBrowserPreviewStream: (request: ChatBrowserPreviewStreamRequest) => Promise<Result<void>>
  stopBrowserPreviewStream: () => Promise<Result<void>>
  onBrowserPreviewEvent: (listener: (event: BrowserPagePreviewStreamEvent) => void) => () => void
  listWorkingNotes: (request: ChatListWorkingNotesRequest) => Promise<Result<ChatWorkingNotesPage>>
  readWorkingNote: (request: ChatReadWorkingNoteRequest) => Promise<Result<RuntimeNoteContent>>
  setWorkingNoteResident: (
    request: ChatSetWorkingNoteResidentRequest
  ) => Promise<Result<WorkspaceEntry>>
  onWorkingNotesChanged: (listener: (event: { sessionId: string }) => void) => () => void
  updateGoalLifecycle: (
    request: ChatUpdateGoalLifecycleRequest
  ) => Promise<Result<ChatUpdateGoalLifecycleResponse>>
  getGoalLifecycle: (
    request: ChatGetGoalLifecycleRequest
  ) => Promise<Result<ChatGetGoalLifecycleResponse>>
  getDebugTrace: (request: ChatDebugTraceRequest) => Promise<Result<ChatDebugTracePage>>
  getDebugTurnDetail: (request: ChatDebugTurnDetailRequest) => Promise<Result<ChatDebugTurnDetail>>
  provideExecutionInput: (request: ExecutionProvideInputRequest) => Promise<void>
  provideExecutionGuidance: (request: ExecutionProvideGuidanceRequest) => Promise<void>
  answerInteraction: (request: ExecutionAnswerInteractionRequest) => Promise<void>
  hasPendingExecutionInteraction: (
    request: ExecutionHasPendingInteractionRequest
  ) => Promise<Result<ExecutionHasPendingInteractionResult>>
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
  searchProjectEntries: (
    request: WorkspaceProjectSearchEntriesRequest
  ) => Promise<Result<WorkspaceProjectSearchEntriesResult>>
  searchProjectContent: (
    request: WorkspaceProjectSearchContentRequest
  ) => Promise<Result<WorkspaceProjectSearchContentResult>>
  onProjectFilesChanged: (cb: (event: DesktopProjectFilesChangedEvent) => void) => () => void
  onProjectRootsChanged: (cb: (event: DesktopProjectRootsChangedEvent) => void) => () => void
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

  // 长期记忆：有记忆的作用域、作用域里的条目、删一条
  listMemoryScopes: () => Promise<Result<MemoryScopeSummary[]>>
  listMemoryEntries: (scope: string) => Promise<Result<MemoryEntry[]>>
  removeMemoryEntry: (scope: string, id: string) => Promise<Result<MemoryRemoved>>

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
  requestSystemNotificationPermission: () => Promise<Result<SystemNotificationPermissionStatus>>
  readLocalAttachmentFile: (
    request: SystemLocalAttachmentFileRequest
  ) => Promise<Result<SystemLocalAttachmentFileResult>>
  writeLocalAttachmentFile: (
    request: SystemLocalAttachmentFileWriteRequest
  ) => Promise<Result<SystemLocalAttachmentFileWriteResult>>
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
  openPath: (sessionId: string, path: string) => Promise<Result<SystemOpenPathResult>>
  revealPath: (sessionId: string, path: string) => Promise<Result<SystemRevealPathResult>>
  pickDirectory: () => Promise<Result<Nullable<string>>>
  createProjectDirectory: (name: string) => Promise<Result<string>>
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
  getProjectGitStatus: (
    request: DesktopProjectGitStatusRequest
  ) => Promise<Result<DesktopProjectGitStatus>>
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
    | 'focusCommandConsoleWindow'
    | 'openSettingsWindow'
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
    | 'persistChatSessionWorkspacePayloads'
    | 'persistChatSessionWorkspacePayloadsSync'
    | 'loadChatSessionWorkspacePayloads'
    | 'startBrowserPreviewStream'
    | 'stopBrowserPreviewStream'
    | 'onBrowserPreviewEvent'
    | 'listWorkingNotes'
    | 'readWorkingNote'
    | 'setWorkingNoteResident'
    | 'onWorkingNotesChanged'
    | 'updateGoalLifecycle'
    | 'getGoalLifecycle'
    | 'getDebugTrace'
    | 'getDebugTurnDetail'
    | 'provideExecutionInput'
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
    | 'writeLocalAttachmentFile'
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
  hooks: RendererIpcMethodPick<
    'listVelarHookEvents' | 'invokeVelarHookCommand' | 'onGuideCommand' | 'submitGuideResult'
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
    | 'createProjectDirectory'
    | 'addProjectRoot'
    | 'removeProjectRoot'
    | 'setActiveProjectRoot'
    | 'onProjectFilesChanged'
    | 'onProjectRootsChanged'
    | 'getProjectGitStatus'
  >
  browser: RendererIpcMethodPick<
    | 'attachBrowserPage'
    | 'detachBrowserPage'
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
    | 'getProjectConfig'
    | 'setProjectConfig'
    | 'getBrowserConfig'
    | 'setBrowserConfig'
    | 'getChatConfig'
    | 'setChatConfig'
    | 'onConfigChangedExternally'
    | 'listMemoryScopes'
    | 'listMemoryEntries'
    | 'removeMemoryEntry'
    | 'listProviderModels'
    | 'validateProviderRuntime'
    | 'requestSystemNotificationPermission'
  >
}
