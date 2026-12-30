import {
  type ChatConfig,
  ConfigKey,
  type DesktopBrowserConfig,
  type DesktopProjectRootAddOptions,
  IpcChannel,
  type IpcEventChannel,
  type IpcEventPayload,
  type IpcRequestArgs,
  type IpcRequestChannel,
  type IpcResponse,
  type RendererIpcApi,
  type SystemConfig,
} from '@velaros/ipc'

import { isArray, isPresent, isString, toOptional } from '@velaros-ai/velaros/core'
import type { Result } from '@velaros-ai/velaros/core/result'

import { loadRendererPreferences } from '@/hooks/app/preferences/rendererPreferences'
import { installDebugIpcInvokeTap } from '@/hooks/debug/debugIpcTap'

const rendererGlobalWindow = (globalThis as { window?: Partial<Window> }).window

export const rendererIpcAvailable = isPresent(rendererGlobalWindow?.electron)
export const rendererHostPlatform = rendererGlobalWindow?.electron?.hostPlatform ?? 'other'

const invokeIpc = installDebugIpcInvokeTap((channel, ...args) =>
  window.electron.ipcRenderer.invoke(channel, ...args)
)

function sendSyncIpc<C extends IpcRequestChannel>(
  channel: C,
  ...args: IpcRequestArgs<C>
): IpcResponse<C> {
  return window.electron.ipcRenderer.sendSync(channel, ...args)
}

function onIpc<C extends IpcEventChannel>(
  channel: C,
  listener: (payload: IpcEventPayload<C>) => void
): () => void {
  return window.electron.ipcRenderer.on(channel, listener)
}

/** 统一门面内的拖拽文件路径解析；业务页不直接触达 preload 全局。 */
export function resolveDroppedFilePath(file: File): string {
  return window.electron.ipcRenderer.getPathForFile(file)
}

export const rendererIpc = {
  app: {
    getUpdateState: () => invokeIpc(IpcChannel.App_GetUpdateState),
    setUpdateChannel: (channel) => invokeIpc(IpcChannel.App_SetUpdateChannel, channel),
    checkForUpdates: () => invokeIpc(IpcChannel.App_CheckForUpdates),
    downloadUpdate: () => invokeIpc(IpcChannel.App_DownloadUpdate),
    pauseUpdate: () => invokeIpc(IpcChannel.App_PauseUpdate),
    restartToUpdate: () => invokeIpc(IpcChannel.App_RestartToUpdate),
    reloadWindowIgnoringCache: () => invokeIpc(IpcChannel.App_ReloadWindowIgnoringCache),
    onUpdateStateChanged: (listener) => onIpc(IpcChannel.App_UpdateStateChanged, listener),
    focusCommandConsoleWindow: () => invokeIpc(IpcChannel.App_FocusCommandConsoleWindow),
    account: {
      signInCloudAccount: (request) => invokeIpc(IpcChannel.Account_SignIn, request),
      signInCloudAccountWithGoogle: (request?) =>
        invokeIpc(IpcChannel.Account_SignInGoogle, request ?? {}),
      signOutCloudAccount: () => invokeIpc(IpcChannel.Account_SignOut),
      getCloudAccountSnapshot: () => invokeIpc(IpcChannel.Account_GetSnapshot),
      getCloudAccountRewards: () => invokeIpc(IpcChannel.Account_GetRewards),
      getPublicModelCostCatalog: () => invokeIpc(IpcChannel.Account_GetPublicModelCostCatalog),
      updateCloudManagedModelSelection: (model) =>
        invokeIpc(IpcChannel.Account_UpdateManagedModelSelection, model),
      submitCloudAccountFeedback: (input) => invokeIpc(IpcChannel.Account_SubmitFeedback, input),
      openCloudWebsitePage: (target) => invokeIpc(IpcChannel.Account_OpenWebsitePage, target),
      openCloudAccountPage: (target) => invokeIpc(IpcChannel.Account_OpenAccountPage, target),
      onCloudAccountSessionInvalidated: (listener) =>
        onIpc(IpcChannel.Account_SessionInvalidated, listener),
      onCloudAccountSnapshotChanged: (listener) =>
        onIpc(IpcChannel.Account_SnapshotChanged, listener),
    },
  },
  browser: {
    toggleSessionWindow: (sessionId) =>
      invokeIpc(IpcChannel.Browser_ToggleSessionWindow, { sessionId }),
    showBrowserPanelWindow: (sessionId, panel) =>
      invokeIpc(IpcChannel.Browser_ShowPanelWindow, { sessionId, panel }),
    getSessionState: (sessionId) => invokeIpc(IpcChannel.Browser_GetSessionState, { sessionId }),
    openBrowserHome: (sessionId) => invokeIpc(IpcChannel.Browser_OpenHome, { sessionId }),
    setBrowserViewport: (sessionId, options) =>
      invokeIpc(IpcChannel.Browser_SetViewport, { sessionId, ...options }),
    setBrowserPageZoom: (sessionId, options) =>
      invokeIpc(IpcChannel.Browser_SetPageZoom, { sessionId, ...options }),
    captureBrowserPageScreenshot: (sessionId, options) =>
      invokeIpc(IpcChannel.Browser_CapturePageScreenshot, { sessionId, ...options }),
    manageBrowserUserScripts: (sessionId, request) =>
      invokeIpc(IpcChannel.Browser_ManageUserScripts, { sessionId, request }),
    getBrowserWorkspaceArtifacts: (sessionId, options) =>
      invokeIpc(IpcChannel.Browser_GetWorkspaceArtifacts, { sessionId, ...options }),
    readBrowserWorkspaceFile: (sessionId, options) =>
      invokeIpc(IpcChannel.Browser_ReadWorkspaceFile, { sessionId, ...options }),
    navigateBrowserPage: (sessionId, options) =>
      invokeIpc(IpcChannel.Browser_NavigatePage, {
        sessionId,
        ...options,
      }),
    onBrowserPageCaptureFreeze: (listener) => onIpc(IpcChannel.Browser_PageCaptureFreeze, listener),
    confirmBrowserPageCaptureFrozen: (freezeId) =>
      invokeIpc(IpcChannel.Browser_PageCaptureFrozen, { freezeId }),
    enterBrowserSite: (sessionId, url, present = false) =>
      invokeIpc(IpcChannel.Browser_EnterSite, { sessionId, url, present }),

    onBrowserSiteChanged: (listener) => onIpc(IpcChannel.Browser_SiteChanged, listener),
  },
  chat: {
    sendChat: (request) =>
      invokeIpc(
        IpcChannel.Chat_Send,
        loadRendererPreferences().debugFeaturesEnabled
          ? { ...request, captureDebugRequest: true }
          : request
      ),
    abortChat: (input) =>
      invokeIpc(
        IpcChannel.Chat_Abort,
        isString(input) ? { sessionId: input } : { sessionId: input.sessionId }
      ),
    generateChatSuggestions: (request) => invokeIpc(IpcChannel.Chat_GenerateSuggestions, request),
    saveSessionState: (request) => invokeIpc(IpcChannel.Chat_SaveSessionState, request),
    deleteSessionState: (sessionId) => invokeIpc(IpcChannel.Chat_DeleteSessionState, { sessionId }),
    getSessionStoragePath: (sessionId) =>
      invokeIpc(IpcChannel.Chat_GetSessionStoragePath, { sessionId }),
    saveSessionStateSync: (request) => sendSyncIpc(IpcChannel.Chat_SaveSessionStateSync, request),
    loadAllSessionStates: () => invokeIpc(IpcChannel.Chat_LoadAllSessionStates),
    loadStartupSessionState: () => invokeIpc(IpcChannel.Chat_LoadStartupSessionState),
    saveFolderRegistry: (request) => invokeIpc(IpcChannel.Chat_SaveFolderRegistry, request),
    saveFolderRegistrySync: (request) =>
      sendSyncIpc(IpcChannel.Chat_SaveFolderRegistrySync, request),
    loadFolderRegistry: () => invokeIpc(IpcChannel.Chat_LoadFolderRegistry),
    searchSessions: (request) => invokeIpc(IpcChannel.Chat_SearchSessions, request),
    forkSession: (request) => invokeIpc(IpcChannel.Chat_ForkSession, request),
    loadOlderMessages: (request) => invokeIpc(IpcChannel.Chat_LoadOlderMessages, request),
    loadWorkerThreadDetail: (request) => invokeIpc(IpcChannel.Chat_LoadWorkerThreadDetail, request),
    loadRunChangesPatch: (request) => invokeIpc(IpcChannel.Chat_LoadRunChangesPatch, request),
    getReview: (request) => invokeIpc(IpcChannel.Chat_GetReview, request),
    answerReview: (request) => invokeIpc(IpcChannel.Chat_AnswerReview, request),
    onReviewChanged: (listener) => onIpc(IpcChannel.Chat_ReviewChanged, listener),
    listWorkingNotes: (request) => invokeIpc(IpcChannel.Chat_ListWorkingNotes, request),
    readWorkingNote: (request) => invokeIpc(IpcChannel.Chat_ReadWorkingNote, request),
    onWorkingNotesChanged: (listener) => onIpc(IpcChannel.Chat_WorkingNotesChanged, listener),
    updateGoalLifecycle: (request) => invokeIpc(IpcChannel.Chat_UpdateGoalLifecycle, request),
    getGoalLifecycle: (request) => invokeIpc(IpcChannel.Chat_GetGoalLifecycle, request),
    getDebugTrace: (request) => invokeIpc(IpcChannel.Chat_GetDebugTrace, request),
    provideExecutionGuidance: (request) => invokeIpc(IpcChannel.Execution_ProvideGuidance, request),
    answerInteraction: (request) => invokeIpc(IpcChannel.Execution_AnswerInteraction, request),
    hasPendingExecutionInteraction: (request) =>
      invokeIpc(IpcChannel.Execution_HasPendingInteraction, request),
    onStreamEvent: (listener) => onIpc(IpcChannel.Chat_StreamEvent, listener),
    onHookSendTask: (listener) => onIpc(IpcChannel.Chat_HookSendTask, listener),
    onHookFocusSession: (listener) => onIpc(IpcChannel.Chat_HookFocusSession, listener),
    hookBridgeReady: () => invokeIpc(IpcChannel.Chat_HookBridgeReady),
    onHookBridgePing: (listener) => onIpc(IpcChannel.Chat_HookBridgePing, listener),
    hookBridgePong: (payload) => invokeIpc(IpcChannel.Chat_HookBridgePong, payload),
    hookTaskFailed: (payload) => invokeIpc(IpcChannel.Chat_HookTaskFailed, payload),
    onHookProvideGuidance: (listener) => onIpc(IpcChannel.Chat_HookProvideGuidance, listener),
    getChatStreamSnapshots: (request?) => invokeIpc(IpcChannel.Chat_GetStreamSnapshots, request),
    readLocalAttachmentFile: (request) =>
      invokeIpc(IpcChannel.System_ReadLocalAttachmentFile, request),
    deleteSession: (sessionId) => invokeIpc(IpcChannel.System_DeleteSession, { sessionId }),
    listBackgroundTasks: (sessionIdOrSessionIds, options?) =>
      invokeIpc(
        IpcChannel.System_ListBackgroundTasks,
        isArray(sessionIdOrSessionIds)
          ? { sessionIds: sessionIdOrSessionIds, ...options }
          : { sessionId: sessionIdOrSessionIds, ...options }
      ),
    onBackgroundTasksChanged: (listener) =>
      onIpc(IpcChannel.System_BackgroundTasksChanged, listener),
    terminateBackgroundTask: (sessionId, taskId, options?) =>
      invokeIpc(IpcChannel.System_TerminateBackgroundTask, {
        sessionId,
        taskId,
        force: options?.force,
      }),
    terminateSessionBackgroundTasks: (sessionId, options?) =>
      invokeIpc(IpcChannel.System_TerminateSessionBackgroundTasks, {
        sessionId,
        force: options?.force,
      }),
    startConsoleCommand: (request) => invokeIpc(IpcChannel.System_StartConsoleCommand, request),
    readConsoleOutput: (request) => invokeIpc(IpcChannel.System_ReadConsoleOutput, request),
    writeConsoleInput: (request) => invokeIpc(IpcChannel.System_WriteConsoleInput, request),
    interruptConsole: (request) => invokeIpc(IpcChannel.System_InterruptConsole, request),
    resizeConsole: (request) => invokeIpc(IpcChannel.System_ResizeConsole, request),
    onConsoleOutput: (listener) => onIpc(IpcChannel.System_ConsoleOutput, listener),
  },
  hooks: {
    onGuideCommand: (listener) => onIpc(IpcChannel.Onboarding_GuideCommand, listener),
    submitGuideResult: (result) => invokeIpc(IpcChannel.Onboarding_GuideResult, result),
  },
  people: {
    listPeople: () => invokeIpc(IpcChannel.People_List),
    listPersonTemplates: () => invokeIpc(IpcChannel.People_ListTemplates),
    listImportedPersonTemplates: () => invokeIpc(IpcChannel.People_ListImportedTemplates),
    importPersonTemplate: (request) => invokeIpc(IpcChannel.People_ImportTemplate, request),
    listPersonSkills: (personId) => invokeIpc(IpcChannel.People_Skills, personId),
    clonePerson: (request) => invokeIpc(IpcChannel.People_Clone, request),
    updatePerson: (request) => invokeIpc(IpcChannel.People_Update, request),
    deletePerson: (request) => invokeIpc(IpcChannel.People_Delete, request),
    createPerson: (request) => invokeIpc(IpcChannel.People_Create, request),
    onPeopleChanged: (listener) => onIpc(IpcChannel.People_Changed, listener),
  },
  settings: {
    getSystemConfig: () =>
      invokeIpc(IpcChannel.Config_Get, ConfigKey.SYSTEM) as Promise<Result<SystemConfig>>,
    setSystemConfig: (config, expected) =>
      invokeIpc(IpcChannel.Config_Set, ConfigKey.SYSTEM, config, expected) as Promise<
        Result<SystemConfig>
      >,
    getBrowserConfig: () =>
      invokeIpc(IpcChannel.Config_Get, ConfigKey.BROWSER) as Promise<Result<DesktopBrowserConfig>>,
    setBrowserConfig: (config, expected) =>
      invokeIpc(IpcChannel.Config_Set, ConfigKey.BROWSER, config, expected) as Promise<
        Result<DesktopBrowserConfig>
      >,
    revealSettingsFile: () => invokeIpc(IpcChannel.Config_RevealFile),
    getWebSearchSettings: () => invokeIpc(IpcChannel.Config_GetWebSearchSettings),
    updateWebSearchSettings: (update) =>
      invokeIpc(IpcChannel.Config_UpdateWebSearchSettings, update),
    getChatConfig: () =>
      invokeIpc(IpcChannel.Config_Get, ConfigKey.CHAT) as Promise<Result<ChatConfig>>,
    setChatConfig: (config) =>
      invokeIpc(IpcChannel.Config_Set, ConfigKey.CHAT, config) as Promise<Result<ChatConfig>>,
    onConfigChangedExternally: (listener) => onIpc(IpcChannel.Config_ChangedExternally, listener),
    listFeatures: () => invokeIpc(IpcChannel.Features_List),
    refreshFeatureDistributions: () => invokeIpc(IpcChannel.Features_RefreshDistributions),
    getInstallProgress: () => invokeIpc(IpcChannel.Features_GetInstallProgress),
    onInstallProgress: (listener) => onIpc(IpcChannel.Features_InstallProgress, listener),
    invokeFeatureAction: (request) => invokeIpc(IpcChannel.Features_InvokeAction, request),
    setFeatureEnabled: (id, enabled) => invokeIpc(IpcChannel.Features_SetEnabled, { id, enabled }),
    readFeatureInstructions: (selection) =>
      invokeIpc(IpcChannel.Features_ReadInstructions, selection),
    exportFeature: (selection) => invokeIpc(IpcChannel.Features_Export, selection),
    installFeature: (request) => invokeIpc(IpcChannel.Features_Install, request),
    setFeatureDownloadPaused: (requestId, paused) =>
      invokeIpc(IpcChannel.Features_SetDownloadPaused, { requestId, paused }),
    cancelFeatureInstall: (requestId) =>
      invokeIpc(IpcChannel.Features_CancelInstall, { requestId }),
    removeFeature: (id) => invokeIpc(IpcChannel.Features_Remove, { id }),
    onFeaturesChanged: (listener) => onIpc(IpcChannel.Features_Changed, listener),
    listCapabilityPermissions: () => invokeIpc(IpcChannel.System_ListCapabilityPermissions),
    requestCapabilityPermission: (id) =>
      invokeIpc(IpcChannel.System_RequestCapabilityPermission, { id }),
    listMemoryEntries: (request) => invokeIpc(IpcChannel.Memory_ListEntries, request),
    verifyMemoryApiKey: (apiKey) => invokeIpc(IpcChannel.Memory_VerifyApiKey, apiKey),
    removeMemoryEntry: (request) => invokeIpc(IpcChannel.Memory_RemoveEntry, request),
    listProviderModels: (request) => invokeIpc(IpcChannel.Model_ListProviderModels, request),
    validateProviderRuntime: (request) =>
      invokeIpc(IpcChannel.Model_ValidateProviderRuntime, request),
    requestSystemNotificationPermission: () =>
      invokeIpc(IpcChannel.System_RequestNotificationPermission),
  },
  desktop: {
    getDesktopSpaceOverview: (sessionId) =>
      invokeIpc(IpcChannel.Desktop_GetSpaceOverview, { sessionId }),
  },
  system: {
    pickDirectory: () => invokeIpc(IpcChannel.System_PickDirectory),
    openPath: (sessionId, path, directoryOnly = false) =>
      invokeIpc(IpcChannel.System_OpenPath, {
        sessionId,
        path,
        directoryOnly,
      }),
    revealPath: (sessionId, path) => invokeIpc(IpcChannel.System_RevealPath, { sessionId, path }),
  },
  scheduledTasks: {
    list: () => invokeIpc(IpcChannel.ScheduledTasks_List),
    command: (command) => invokeIpc(IpcChannel.ScheduledTasks_Command, command),
    onChanged: (listener) => onIpc(IpcChannel.ScheduledTasks_Changed, listener),
  },
  publicApi: {
    list: () => invokeIpc(IpcChannel.PublicApi_List),
    issue: (request) => invokeIpc(IpcChannel.PublicApi_Issue, request),
    setScopes: (request) => invokeIpc(IpcChannel.PublicApi_SetScopes, request),
    revoke: (appId) => invokeIpc(IpcChannel.PublicApi_Revoke, appId),
  },
  project: {
    listRecentProjects: () => invokeIpc(IpcChannel.Project_ListRecent),
    listProjectDirectory: (request) => invokeIpc(IpcChannel.Project_ListDirectory, request),
    readProjectFile: (request) => invokeIpc(IpcChannel.Project_ReadFile, request),
    writeProjectFile: (request) => invokeIpc(IpcChannel.Project_WriteFile, request),
    setProjectFileWatch: (request) => invokeIpc(IpcChannel.Project_SetFileWatch, request),
    searchProjectEntries: (request) => invokeIpc(IpcChannel.Project_SearchEntries, request),
    searchProjectContent: (request) => invokeIpc(IpcChannel.Project_SearchContent, request),
    addProjectRoot: (sessionId, path, options?: DesktopProjectRootAddOptions) =>
      invokeIpc(IpcChannel.Project_AddRoot, {
        sessionId,
        path,
        activate: toOptional(options?.activate),
      }),
    setActiveProjectRoot: (sessionId, path) =>
      invokeIpc(IpcChannel.Project_SetActiveRoot, {
        sessionId,
        path,
      }),
    removeProjectRoot: (sessionId, path) =>
      invokeIpc(IpcChannel.Project_RemoveRoot, { sessionId, path }),
    onProjectRootsChanged: (listener) => onIpc(IpcChannel.Project_RootsChanged, listener),
    onProjectFilesChanged: (listener) => onIpc(IpcChannel.Project_FilesChanged, listener),
    getProjectGitStatus: (request) => invokeIpc(IpcChannel.Project_GetGitStatus, request),
  },
} satisfies RendererIpcApi
