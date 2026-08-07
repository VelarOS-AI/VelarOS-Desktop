import { IpcEmitter, IpcListener } from '@electron-toolkit/typed-ipc/renderer'
import type { SkillListRequest } from '@velaros-ai/agent/protocol'
import { isArray, isPresent, isString, optionalWhenLazy, toOptional } from '@velaros-ai/core'
import type { Result } from '@velaros-ai/core/result'

import type { ChatConfig, DesktopBrowserConfig, DesktopProjectConfig } from '@velaros/ipc'
import {
  type DesktopProjectRootAddOptions,
  type SystemConfig,
  type SystemOpenPathOptions,
} from '@velaros/ipc'
import { ConfigKey } from '@velaros/ipc'
import {
  IpcChannel,
  type IpcEventChannel,
  type IpcEventPayload,
  type IpcRequestArgs,
  type IpcRequestChannel,
  type IpcResponse,
  type IpcToolkitMainEvents,
  type IpcToolkitRendererEvents,
  type RendererIpcApi,
} from '@velaros/ipc'

import { installDebugIpcInvokeTap } from '@hooks/debug/debugIpcTap'
import { installDebugNetworkTrace } from '@hooks/debug/installDebugNetworkTrace'

const rendererGlobalWindow = (globalThis as { window?: Window & { electron?: unknown } }).window

export const rendererIpcAvailable = isPresent(rendererGlobalWindow?.electron)

const mainIpc = new IpcEmitter<IpcToolkitMainEvents>()
const rendererEvents = new IpcListener<IpcToolkitRendererEvents>()
const packageInvoke = installDebugIpcInvokeTap(
  mainIpc.invoke.bind(mainIpc) as (channel: string, ...args: unknown[]) => Promise<unknown>
)
installDebugNetworkTrace()
const packageOn = rendererEvents.on.bind(rendererEvents) as (
  channel: string,
  listener: (event: any, ...args: any[]) => void
) => () => void

function invokeIpc<C extends IpcRequestChannel>(
  channel: C,
  ...args: IpcRequestArgs<C>
): Promise<IpcResponse<C>> {
  return packageInvoke(channel, ...args) as Promise<IpcResponse<C>>
}

function sendSyncIpc<C extends IpcRequestChannel>(
  channel: C,
  ...args: IpcRequestArgs<C>
): IpcResponse<C> {
  return window.electron.ipcRenderer.sendSync(channel, ...args) as IpcResponse<C>
}

function sendIpc<C extends IpcRequestChannel>(channel: C, ...args: IpcRequestArgs<C>): void {
  window.electron.ipcRenderer.send(channel, ...args)
}

function onIpc<C extends IpcEventChannel>(
  channel: C,
  listener: (payload: IpcEventPayload<C>) => void
): () => void {
  return packageOn(channel, (_event, payload) => listener(payload as IpcEventPayload<C>))
}

export const rendererIpc = {
  app: {
    getVersion: () => invokeIpc(IpcChannel.App_GetVersion),
    getUpdateState: () => invokeIpc(IpcChannel.App_GetUpdateState),
    checkForUpdates: () => invokeIpc(IpcChannel.App_CheckForUpdates),
    downloadUpdate: () => invokeIpc(IpcChannel.App_DownloadUpdate),
    restartToUpdate: () => invokeIpc(IpcChannel.App_RestartToUpdate),
    reloadWindowIgnoringCache: () => invokeIpc(IpcChannel.App_ReloadWindowIgnoringCache),
    onUpdateStateChanged: (listener) => onIpc(IpcChannel.App_UpdateStateChanged, listener),
    openChatWindow: () => invokeIpc(IpcChannel.App_OpenChatWindow),
    openSettingsWindow: (request?) => invokeIpc(IpcChannel.App_OpenSettingsWindow, request),
    openPetWindow: (request?) => invokeIpc(IpcChannel.App_OpenPetWindow, request),
    petSetAuthenticationReady: (ready) => invokeIpc(IpcChannel.Pet_SetAuthenticationReady, ready),
    petDismiss: () => invokeIpc(IpcChannel.Pet_Dismiss),
    petOpenContextMenu: (request) => invokeIpc(IpcChannel.Pet_OpenContextMenu, request),
    getPetState: () => invokeIpc(IpcChannel.Pet_GetState),
    petSetExpanded: (expanded) => invokeIpc(IpcChannel.Pet_SetExpanded, expanded),
    petMove: (position) => sendIpc(IpcChannel.Pet_Move, position),
    petSetMousePassthrough: (passthrough) =>
      sendSyncIpc(IpcChannel.Pet_SetMousePassthrough, passthrough),
    petChat: (request) => invokeIpc(IpcChannel.Pet_Chat, request),
    onPetChatReply: (listener) => onIpc(IpcChannel.Pet_ChatReply, listener),
    petShowVoiceGuideFeature: (request) => invokeIpc(IpcChannel.Pet_ShowVoiceGuideFeature, request),
    onPetVoiceGuideFeature: (listener) => onIpc(IpcChannel.Onboarding_VoiceGuideFeature, listener),
    petControlOnboardingTour: (request) => invokeIpc(IpcChannel.Pet_ControlOnboardingTour, request),
    onPetVoiceTourCommand: (listener) => onIpc(IpcChannel.Onboarding_VoiceTourCommand, listener),
    petGetOnboardingTourContext: () => invokeIpc(IpcChannel.Pet_GetOnboardingTourContext),
    setPetOnboardingTourContext: (context) =>
      invokeIpc(IpcChannel.Onboarding_SetVoiceTourContext, context),
    toggleBrowserPreviewWindow: (request) =>
      invokeIpc(IpcChannel.App_ToggleBrowserPreviewWindow, request),
    getBrowserPreviewWindows: () => invokeIpc(IpcChannel.App_GetBrowserPreviewWindows),
    closeBrowserPreviewWindow: () => invokeIpc(IpcChannel.App_CloseBrowserPreviewWindow),
    setBrowserPreviewAspectRatio: (aspectRatio) =>
      invokeIpc(IpcChannel.App_SetBrowserPreviewAspectRatio, aspectRatio),
    activateBrowserPreviewWindow: () => sendIpc(IpcChannel.App_ActivateBrowserPreviewWindow),
    moveBrowserPreviewWindow: (position) =>
      sendIpc(IpcChannel.App_MoveBrowserPreviewWindow, position),
    onBrowserPreviewWindowsChanged: (listener) =>
      onIpc(IpcChannel.App_BrowserPreviewWindowsChanged, listener),
    onBackendLogNotification: (listener) => onIpc(IpcChannel.App_BackendLogNotification, listener),
    account: {
      signInCloudAccount: (request) => invokeIpc(IpcChannel.Account_SignIn, request),
      signInCloudAccountWithGoogle: (request?) =>
        invokeIpc(IpcChannel.Account_SignInGoogle, request ?? {}),
      signOutCloudAccount: () => invokeIpc(IpcChannel.Account_SignOut),
      getCloudAccountSnapshot: () => invokeIpc(IpcChannel.Account_GetSnapshot),
      getCloudAccountBenefits: () => invokeIpc(IpcChannel.Account_GetBenefits),
      getCloudModelPricing: () => invokeIpc(IpcChannel.Account_GetModelPricing),
      getCloudModelBilling: (query?) => invokeIpc(IpcChannel.Account_GetModelBilling, query ?? {}),
      updateCloudManagedModelTier: (tier) =>
        invokeIpc(IpcChannel.Account_UpdateManagedModelTier, tier),
      redeemCloudAccountCode: (code) => invokeIpc(IpcChannel.Account_RedeemCode, { code }),
      submitCloudAccountFeedback: (input) => invokeIpc(IpcChannel.Account_SubmitFeedback, input),
      askCloudAccountSupport: (input) => invokeIpc(IpcChannel.Account_AskSupport, input),
      openCloudWebsitePage: (target) => invokeIpc(IpcChannel.Account_OpenWebsitePage, target),
      openCloudAccountPage: (target) => invokeIpc(IpcChannel.Account_OpenAccountPage, target),
      onCloudAccountSessionInvalidated: (listener) =>
        onIpc(IpcChannel.Account_SessionInvalidated, listener),
    },
  },
  browser: {
    attachBrowserPage: (sessionId, browserScopeId, webContentsId, navigationHistory?) =>
      invokeIpc(IpcChannel.Browser_AttachPage, {
        sessionId,
        browserScopeId,
        webContentsId,
        navigationHistory,
      }),
    launchExternalBrowserPage: (sessionId, browserScopeId, options?) =>
      invokeIpc(IpcChannel.Browser_LaunchExternalPage, {
        sessionId,
        browserScopeId,
        ...(options ?? {}),
      }),
    detachBrowserPage: (sessionId, browserScopeId?) =>
      invokeIpc(IpcChannel.Browser_DetachPage, { sessionId, browserScopeId }),
    navigateBrowserPage: (sessionId, browserScopeId, options) =>
      invokeIpc(IpcChannel.Browser_NavigatePage, {
        sessionId,
        browserScopeId,
        ...options,
      }),
    setBrowserViewport: (sessionId, browserScopeId, viewport) =>
      invokeIpc(IpcChannel.Browser_SetViewport, {
        sessionId,
        browserScopeId,
        ...viewport,
      }),
    captureBrowserPageScreenshot: (sessionId, browserScopeId, options?) =>
      invokeIpc(IpcChannel.Browser_CapturePageScreenshot, {
        sessionId,
        browserScopeId,
        ...options,
      }),
    getBrowserWorkspaceArtifacts: (sessionId, options?) =>
      invokeIpc(IpcChannel.Browser_GetWorkspaceArtifacts, {
        sessionId,
        ...options,
      }),
    readBrowserWorkspaceFile: (sessionId, request) =>
      invokeIpc(IpcChannel.Browser_ReadWorkspaceFile, {
        sessionId,
        ...request,
      }),
    manageBrowserUserScripts: (sessionId, request) =>
      invokeIpc(IpcChannel.Browser_ManageUserScripts, {
        sessionId,
        request,
      }),
    getBrowserRecipeSkeletonPreview: (sessionId, path) =>
      invokeIpc(IpcChannel.Browser_GetRecipeSkeletonPreview, {
        sessionId,
        path,
      }),
    dryRunBrowserRecipe: (sessionId, path) =>
      invokeIpc(IpcChannel.Browser_DryRunRecipe, {
        sessionId,
        path,
      }),
    saveBrowserRecipeStepFromSelection: (sessionId, request) =>
      invokeIpc(IpcChannel.Browser_SaveRecipeStepFromSelection, {
        sessionId,
        ...request,
      }),
    onBrowserViewportChanged: (listener) => onIpc(IpcChannel.Browser_ViewportChanged, listener),
    enterBrowserSite: (sessionId, url) =>
      invokeIpc(IpcChannel.Browser_EnterSite, { sessionId, url }),
    leaveBrowserSite: (sessionId) => invokeIpc(IpcChannel.Browser_LeaveSite, { sessionId }),
    onBrowserSiteChanged: (listener) => onIpc(IpcChannel.Browser_SiteChanged, listener),
  },
  chat: {
    agentEngine: {
      probeAgentEngine: (engineId) => invokeIpc(IpcChannel.AgentEngine_Probe, { engineId }),
      loginAgentEngine: (engineId) => invokeIpc(IpcChannel.AgentEngine_Login, { engineId }),
      readAgentEngineComposerCapabilities: (engineId) =>
        invokeIpc(IpcChannel.AgentEngine_ReadComposerCapabilities, { engineId }),
      listAgentEngineModels: (engineId, refresh) =>
        invokeIpc(IpcChannel.AgentEngine_ListModels, { engineId, refresh }),
    },
    sendChat: (request) => invokeIpc(IpcChannel.Chat_Send, request),
    abortChat: (input) =>
      invokeIpc(
        IpcChannel.Chat_Abort,
        isString(input) ? { sessionId: input } : { sessionId: input.sessionId }
      ),
    translateThinking: (request) => invokeIpc(IpcChannel.Chat_TranslateThinking, request),
    summarizeSessionForHandoff: (request) =>
      invokeIpc(IpcChannel.Chat_SummarizeForHandoff, request),
    generateChatSuggestions: (request) => invokeIpc(IpcChannel.Chat_GenerateSuggestions, request),
    turnContextPeek: (request) => invokeIpc(IpcChannel.Chat_TurnContextPeek, request),
    onTurnContextChanged: (listener) => onIpc(IpcChannel.Chat_TurnContextChanged, listener),
    listFlaggedTasks: (sessionId) => invokeIpc(IpcChannel.Chat_FlaggedTaskList, { sessionId }),
    listFlaggedTasksByRoot: (workspaceRoot) =>
      invokeIpc(IpcChannel.Chat_FlaggedTaskListByRoot, { workspaceRoot }),
    getFlaggedTaskDetail: (taskId) => invokeIpc(IpcChannel.Chat_FlaggedTaskDetail, { taskId }),
    acceptFlaggedTask: (taskId) => invokeIpc(IpcChannel.Chat_FlaggedTaskAccept, { taskId }),
    acceptFlaggedTasks: (taskIds) => invokeIpc(IpcChannel.Chat_FlaggedTaskAcceptMany, { taskIds }),
    dismissFlaggedTask: (taskId) => invokeIpc(IpcChannel.Chat_FlaggedTaskDismiss, { taskId }),
    onFlaggedTaskChanged: (listener) => onIpc(IpcChannel.Chat_FlaggedTaskChanged, listener),
    saveSessionState: (request) => invokeIpc(IpcChannel.Chat_SaveSessionState, request),
    deleteSessionState: (sessionId) => invokeIpc(IpcChannel.Chat_DeleteSessionState, { sessionId }),
    saveSessionStateSync: (request) => sendSyncIpc(IpcChannel.Chat_SaveSessionStateSync, request),
    loadAllSessionStates: () => invokeIpc(IpcChannel.Chat_LoadAllSessionStates),
    loadStartupSessionState: () => invokeIpc(IpcChannel.Chat_LoadStartupSessionState),
    saveFolderRegistry: (request) => invokeIpc(IpcChannel.Chat_SaveFolderRegistry, request),
    saveFolderRegistrySync: (request) =>
      sendSyncIpc(IpcChannel.Chat_SaveFolderRegistrySync, request),
    loadFolderRegistry: () => invokeIpc(IpcChannel.Chat_LoadFolderRegistry),
    searchSessions: (request) => invokeIpc(IpcChannel.Chat_SearchSessions, request),
    loadOlderMessages: (request) => invokeIpc(IpcChannel.Chat_LoadOlderMessages, request),
    loadWorkerThreadDetail: (request) => invokeIpc(IpcChannel.Chat_LoadWorkerThreadDetail, request),
    persistChatSessionWorkspacePayloads: (request) =>
      invokeIpc(IpcChannel.Chat_PersistSessionWorkspacePayloads, request),
    persistChatSessionWorkspacePayloadsSync: (request) =>
      sendSyncIpc(IpcChannel.Chat_PersistSessionWorkspacePayloadsSync, request),
    loadChatSessionWorkspacePayloads: (sessionId) =>
      invokeIpc(IpcChannel.Chat_LoadSessionWorkspacePayloads, { sessionId }),
    getChatContextRetrievalIndexDiagnostics: (input) =>
      invokeIpc(
        IpcChannel.Chat_GetContextRetrievalIndexDiagnostics,
        isString(input) ? { sessionId: input } : { sessionId: input.sessionId }
      ),
    startBrowserPreviewStream: (request) =>
      invokeIpc(IpcChannel.Chat_StartBrowserPreviewStream, request),
    stopBrowserPreviewStream: () => invokeIpc(IpcChannel.Chat_StopBrowserPreviewStream),
    onBrowserPreviewEvent: (listener) => onIpc(IpcChannel.Chat_BrowserPreviewEvent, listener),
    listActiveContext: (sessionId) => invokeIpc(IpcChannel.Chat_ListActiveContext, { sessionId }),
    listActiveDirectives: (sessionId) =>
      invokeIpc(IpcChannel.Chat_ListActiveDirectives, { sessionId }),
    archiveActiveDirective: (request) => invokeIpc(IpcChannel.Chat_ArchiveActiveDirective, request),
    onActiveDirectivesChanged: (listener) =>
      onIpc(IpcChannel.Chat_ActiveDirectivesChanged, listener),
    assessActiveContextGovernance: (request) =>
      invokeIpc(IpcChannel.Chat_AssessActiveContextGovernance, request),
    applyActiveContextGovernance: (request) =>
      invokeIpc(IpcChannel.Chat_ApplyActiveContextGovernance, request),
    archiveActiveContext: (request) => invokeIpc(IpcChannel.Chat_ArchiveActiveContext, request),
    updateGoalLifecycle: (request) => invokeIpc(IpcChannel.Chat_UpdateGoalLifecycle, request),
    getGoalLifecycle: (request) => invokeIpc(IpcChannel.Chat_GetGoalLifecycle, request),
    provideExecutionInput: (request) => invokeIpc(IpcChannel.Execution_ProvideInput, request),
    provideExecutionGuidance: (request) => invokeIpc(IpcChannel.Execution_ProvideGuidance, request),
    resolveExecutionConfirmation: (request) =>
      invokeIpc(IpcChannel.Execution_ResolveConfirmation, request),
    hasPendingExecutionInteraction: (request) =>
      invokeIpc(IpcChannel.Execution_HasPendingInteraction, request),
    abortSubAgentWorker: (request) => invokeIpc(IpcChannel.Execution_AbortSubAgentWorker, request),
    relaySubAgentGuidance: (request) =>
      invokeIpc(IpcChannel.Execution_RelaySubAgentGuidance, request),
    onStreamDelta: (listener) => onIpc(IpcChannel.Chat_StreamDelta, listener),
    onStreamEvent: (listener) => onIpc(IpcChannel.Chat_StreamEvent, listener),
    onHookSendTask: (listener) => onIpc(IpcChannel.Chat_HookSendTask, listener),
    onHookFocusSession: (listener) => onIpc(IpcChannel.Chat_HookFocusSession, listener),
    hookBridgeReady: () => invokeIpc(IpcChannel.Chat_HookBridgeReady),
    onHookBridgePing: (listener) => onIpc(IpcChannel.Chat_HookBridgePing, listener),
    hookBridgePong: (payload) => invokeIpc(IpcChannel.Chat_HookBridgePong, payload),
    onHookProvideGuidance: (listener) => onIpc(IpcChannel.Chat_HookProvideGuidance, listener),
    onHookResolveConfirmation: (listener) =>
      onIpc(IpcChannel.Chat_HookResolveConfirmation, listener),
    onHookArmHandoff: (listener) => onIpc(IpcChannel.Chat_HookArmHandoff, listener),
    onHookResolveHandoff: (listener) => onIpc(IpcChannel.Chat_HookResolveHandoff, listener),
    getChatStreamSnapshots: (request?) => invokeIpc(IpcChannel.Chat_GetStreamSnapshots, request),
    readLocalAttachmentFile: (request) =>
      invokeIpc(IpcChannel.System_ReadLocalAttachmentFile, request),
    writeLocalAttachmentFile: (request) =>
      invokeIpc(IpcChannel.System_WriteLocalAttachmentFile, request),
    deleteSession: (sessionId) => invokeIpc(IpcChannel.System_DeleteSession, { sessionId }),
    listBackgroundTasks: (sessionIdOrSessionIds, options?) =>
      invokeIpc(
        IpcChannel.System_ListBackgroundTasks,
        isArray(sessionIdOrSessionIds)
          ? { sessionIds: sessionIdOrSessionIds, ...options }
          : { sessionId: sessionIdOrSessionIds, ...options }
      ),
    listAllBackgroundTasks: (options?) =>
      invokeIpc(IpcChannel.System_ListAllBackgroundTasks, options),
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
    externalAgent: {
      getExternalAgentBridgeStatus: (request) =>
        invokeIpc(IpcChannel.ExternalAgent_GetStatus, request),
      startExternalAgentBridgePairing: (request) =>
        invokeIpc(IpcChannel.ExternalAgent_StartPairing, request),
      disconnectExternalAgentBridge: (request) =>
        invokeIpc(IpcChannel.ExternalAgent_Disconnect, request),
      onExternalAgentBridgeEvent: (listener) =>
        onIpc(IpcChannel.ExternalAgent_BridgeEvent, listener),
    },
  },
  hooks: {
    listVelarHookEvents: (query?) => invokeIpc(IpcChannel.VelarHooks_ListEvents, query),
    invokeVelarHookCommand: (command) => invokeIpc(IpcChannel.VelarHooks_InvokeCommand, command),
    onGuideCommand: (listener) => onIpc(IpcChannel.Onboarding_GuideCommand, listener),
    submitGuideResult: (result) => invokeIpc(IpcChannel.Onboarding_GuideResult, result),
  },
  scheduler: {
    listScheduledTasks: () => invokeIpc(IpcChannel.Scheduler_ListTasks),
    getScheduledTask: (id) => invokeIpc(IpcChannel.Scheduler_GetTask, id),
    createScheduledTask: (input) => invokeIpc(IpcChannel.Scheduler_CreateTask, input),
    updateScheduledTask: (input) => invokeIpc(IpcChannel.Scheduler_UpdateTask, input),
    deleteScheduledTask: (id) => invokeIpc(IpcChannel.Scheduler_DeleteTask, id),
    runScheduledTaskNow: (id) => invokeIpc(IpcChannel.Scheduler_RunNow, id),
    terminateScheduledTaskRun: (id) => invokeIpc(IpcChannel.Scheduler_TerminateRun, id),
    listScheduledTaskRuns: (taskId, limit?) =>
      invokeIpc(IpcChannel.Scheduler_ListRuns, taskId, limit),
    loadScheduledTaskRunTranscript: (runId) =>
      invokeIpc(IpcChannel.Scheduler_LoadRunTranscript, runId),
    generateScheduleRule: (input) => invokeIpc(IpcChannel.Scheduler_GenerateRule, input),
    onScheduledTasksChanged: (listener) => onIpc(IpcChannel.Scheduler_TasksChanged, listener),
  },
  settings: {
    getSystemConfig: () =>
      invokeIpc(IpcChannel.Config_Get, ConfigKey.SYSTEM) as Promise<Result<SystemConfig>>,
    setSystemConfig: (config) => invokeIpc(IpcChannel.Config_Set, ConfigKey.SYSTEM, config),
    getProjectConfig: () =>
      invokeIpc(IpcChannel.Config_Get, ConfigKey.PROJECT) as Promise<Result<DesktopProjectConfig>>,
    setProjectConfig: (config) => invokeIpc(IpcChannel.Config_Set, ConfigKey.PROJECT, config),
    getBrowserConfig: () =>
      invokeIpc(IpcChannel.Config_Get, ConfigKey.BROWSER) as Promise<Result<DesktopBrowserConfig>>,
    setBrowserConfig: (config) => invokeIpc(IpcChannel.Config_Set, ConfigKey.BROWSER, config),
    getChatConfig: () =>
      invokeIpc(IpcChannel.Config_Get, ConfigKey.CHAT) as Promise<Result<ChatConfig>>,
    setChatConfig: (config) => invokeIpc(IpcChannel.Config_Set, ConfigKey.CHAT, config),
    getModSettings: () => invokeIpc(IpcChannel.Config_GetModSettings),
    patchModSettings: (request) => invokeIpc(IpcChannel.Config_PatchModSettings, request),
    getRealtimeAudioSettings: () => invokeIpc(IpcChannel.RealtimeAudio_GetSettings),
    updateRealtimeAudioSettings: (request) =>
      invokeIpc(IpcChannel.RealtimeAudio_UpdateSettings, request),
    createRealtimeAudioClientSecret: (request?) =>
      invokeIpc(IpcChannel.RealtimeAudio_CreateClientSecret, request),
    createRealtimeAudioWebRtcCall: (request) =>
      invokeIpc(IpcChannel.RealtimeAudio_CreateWebRtcCall, request),
    getToolOverview: () => invokeIpc(IpcChannel.Tool_GetOverview),
    listAppResourcePlugins: () => invokeIpc(IpcChannel.System_ListAppResourcePlugins),
    listMods: () => invokeIpc(IpcChannel.System_ListMods),
    setModEnabled: (request) => invokeIpc(IpcChannel.System_SetModEnabled, request),
    installModFromDirectory: (request?) =>
      invokeIpc(IpcChannel.System_InstallModFromDirectory, request ?? {}),
    uninstallMod: (request) => invokeIpc(IpcChannel.System_UninstallMod, request),
    rollbackMod: (request) => invokeIpc(IpcChannel.System_RollbackMod, request),
    revokeModPermission: (request) => invokeIpc(IpcChannel.System_RevokeModPermission, request),
    invokeModCapability: (request) => invokeIpc(IpcChannel.System_InvokeModCapability, request),
    installAppResourcePlugin: (request) =>
      invokeIpc(IpcChannel.System_InstallAppResourcePlugin, request),
    setAppResourcePluginEnabled: (request) =>
      invokeIpc(IpcChannel.System_SetAppResourcePluginEnabled, request),
    onAppResourcePluginsChanged: (listener) =>
      onIpc(IpcChannel.System_AppResourcePluginsChanged, listener),
    onConfigChangedExternally: (listener) => onIpc(IpcChannel.Config_ChangedExternally, listener),
    listCliConnectors: (request?) => invokeIpc(IpcChannel.System_ListCliConnectors, request ?? {}),
    installCliConnector: (request) => invokeIpc(IpcChannel.System_InstallCliConnector, request),
    onCliConnectorsChanged: (listener) => onIpc(IpcChannel.System_CliConnectorsChanged, listener),
    listSkills: (request?: SkillListRequest) => invokeIpc(IpcChannel.Skill_List, request),
    readSkill: (request) => invokeIpc(IpcChannel.Skill_Read, request),
    deleteSkill: (request) => invokeIpc(IpcChannel.Skill_Delete, request),
    setSkillEnabled: (request) => invokeIpc(IpcChannel.Skill_SetEnabled, request),
    importSkillFile: () => invokeIpc(IpcChannel.Skill_ImportFile),
    exportSkillFile: (request) => invokeIpc(IpcChannel.Skill_ExportFile, request),
    revealSkillInFolder: (request) => invokeIpc(IpcChannel.Skill_RevealInFolder, request),
    listSkillMarket: () => invokeIpc(IpcChannel.Skill_ListMarket),
    installSkillFromMarket: (request) => invokeIpc(IpcChannel.Skill_InstallFromMarket, request),
    uninstallSkillFromMarket: (request) => invokeIpc(IpcChannel.Skill_UninstallFromMarket, request),
    onSkillsChanged: (listener) => onIpc(IpcChannel.Skill_Changed, listener),
    onSkillMarketChanged: (listener) => onIpc(IpcChannel.Skill_MarketChanged, listener),
    reindexKnowledge: (options?) => invokeIpc(IpcChannel.Knowledge_Reindex, options),
    syncKnowledgeWorkspace: (workspaceRoot, options?) =>
      invokeIpc(IpcChannel.Knowledge_SyncWorkspace, workspaceRoot, options),
    getKnowledgeDiagnostics: () => invokeIpc(IpcChannel.Knowledge_GetDiagnostics),
    getMemoryStoreOverview: () => invokeIpc(IpcChannel.Memory_GetStoreOverview),
    getMemoryTreeDiagnostics: () => invokeIpc(IpcChannel.Memory_GetTreeDiagnostics),
    consolidateMemoryNow: () => invokeIpc(IpcChannel.Memory_ConsolidateNow),
    rebuildMemoryDerivedIndexes: () => invokeIpc(IpcChannel.Memory_RebuildDerivedIndexes),
    excludeSessionFromMemory: (sessionId) =>
      invokeIpc(IpcChannel.Memory_ExcludeSession, sessionId),
    getSessionMemoryCapture: (sessionId) =>
      invokeIpc(IpcChannel.Memory_GetSessionCapture, sessionId),
    setSessionMemoryCapture: (sessionId, override) =>
      invokeIpc(IpcChannel.Memory_SetSessionCapture, sessionId, override),
    listProviderModels: (request) => invokeIpc(IpcChannel.Model_ListProviderModels, request),
    validateProviderRuntime: (request) =>
      invokeIpc(IpcChannel.Model_ValidateProviderRuntime, request),
    listDefaultEditors: () => invokeIpc(IpcChannel.System_ListDefaultEditors),
    refreshShellEnvironment: () => invokeIpc(IpcChannel.System_RefreshShellEnvironment),
    installSystemTool: (request) => invokeIpc(IpcChannel.System_InstallTool, request),
    openMicrophoneSettings: () => invokeIpc(IpcChannel.System_OpenMicrophoneSettings),
    getMicrophonePermissionStatus: () => invokeIpc(IpcChannel.System_GetMicrophonePermissionStatus),
    requestMicrophonePermission: () => invokeIpc(IpcChannel.System_RequestMicrophonePermission),
    transcribeLocalSpeech: (request) => invokeIpc(IpcChannel.System_TranscribeLocalSpeech, request),
    requestSystemNotificationPermission: () =>
      invokeIpc(IpcChannel.System_RequestNotificationPermission),
    getScreenRecordingPermissionStatus: () =>
      invokeIpc(IpcChannel.System_GetScreenRecordingPermissionStatus),
    requestScreenRecordingPermission: () =>
      invokeIpc(IpcChannel.System_RequestScreenRecordingPermission),
    getAccessibilityPermissionStatus: () =>
      invokeIpc(IpcChannel.System_GetAccessibilityPermissionStatus),
    requestAccessibilityPermission: () =>
      invokeIpc(IpcChannel.System_RequestAccessibilityPermission),
  },
  skill: {
    listSkills: (request?: SkillListRequest) => invokeIpc(IpcChannel.Skill_List, request),
    readSkill: (request) => invokeIpc(IpcChannel.Skill_Read, request),
    deleteSkill: (request) => invokeIpc(IpcChannel.Skill_Delete, request),
    setSkillEnabled: (request) => invokeIpc(IpcChannel.Skill_SetEnabled, request),
    importSkillFile: () => invokeIpc(IpcChannel.Skill_ImportFile),
    exportSkillFile: (request) => invokeIpc(IpcChannel.Skill_ExportFile, request),
    revealSkillInFolder: (request) => invokeIpc(IpcChannel.Skill_RevealInFolder, request),
    listSkillMarket: () => invokeIpc(IpcChannel.Skill_ListMarket),
    installSkillFromMarket: (request) => invokeIpc(IpcChannel.Skill_InstallFromMarket, request),
    uninstallSkillFromMarket: (request) => invokeIpc(IpcChannel.Skill_UninstallFromMarket, request),
    onSkillsChanged: (listener) => onIpc(IpcChannel.Skill_Changed, listener),
    onSkillMarketChanged: (listener) => onIpc(IpcChannel.Skill_MarketChanged, listener),
  },
  customAgent: {
    listCustomAgents: () => invokeIpc(IpcChannel.CustomAgent_List),
    readCustomAgent: (request) => invokeIpc(IpcChannel.CustomAgent_Read, request),
    saveCustomAgent: (request) => invokeIpc(IpcChannel.CustomAgent_Save, request),
    deleteCustomAgent: (request) => invokeIpc(IpcChannel.CustomAgent_Delete, request),
    importCustomAgentFile: () => invokeIpc(IpcChannel.CustomAgent_ImportFile),
    revealCustomAgentInFolder: (request) =>
      invokeIpc(IpcChannel.CustomAgent_RevealInFolder, request),
    listCustomAgentMarket: () => invokeIpc(IpcChannel.CustomAgent_ListMarket),
    installCustomAgentFromMarket: (request) =>
      invokeIpc(IpcChannel.CustomAgent_InstallFromMarket, request),
    uninstallCustomAgentFromMarket: (request) =>
      invokeIpc(IpcChannel.CustomAgent_UninstallFromMarket, request),
    onCustomAgentsChanged: (listener) => onIpc(IpcChannel.CustomAgent_Changed, listener),
    onCustomAgentMarketChanged: (listener) => onIpc(IpcChannel.CustomAgent_MarketChanged, listener),
  },
  game: {
    getGameRuntimeState: (request) => invokeIpc(IpcChannel.Game_GetRuntimeState, request),
    attachGameRuntimePage: (request) => invokeIpc(IpcChannel.Game_AttachRuntimePage, request),
    detachGameRuntimePage: (request) => invokeIpc(IpcChannel.Game_DetachRuntimePage, request),
    reloadGameRuntimePage: (request) => invokeIpc(IpcChannel.Game_ReloadRuntimePage, request),
    onGameRuntimeStateChanged: (listener) => onIpc(IpcChannel.Game_RuntimeStateChanged, listener),
    getGameStageSnapshot: (request) => invokeIpc(IpcChannel.Game_GetStageSnapshot, request),
    runGameRuntime: (request) => invokeIpc(IpcChannel.Game_RunRuntime, request),
    stopGameRuntime: (request) => invokeIpc(IpcChannel.Game_StopRuntime, request),
    captureGameScreenshot: (request) => invokeIpc(IpcChannel.Game_CaptureScreenshot, request),
    readGameDebugSnapshot: (request) => invokeIpc(IpcChannel.Game_ReadDebugSnapshot, request),
    setGameOverlayVisible: (request) => invokeIpc(IpcChannel.Game_SetOverlayVisible, request),
  },
  desktop: {
    getDesktopSpaceOverview: (sessionId) =>
      invokeIpc(IpcChannel.Desktop_GetSpaceOverview, { sessionId }),
  },
  system: {
    pickDirectory: () => invokeIpc(IpcChannel.System_PickDirectory),
    openPath: (sessionId, path, options?: SystemOpenPathOptions) =>
      invokeIpc(IpcChannel.System_OpenPath, {
        sessionId,
        path,
        editor: options?.editor,
      }),
    revealPath: (sessionId, path) => invokeIpc(IpcChannel.System_RevealPath, { sessionId, path }),
    setSystemWorkspaceActive: (sessionId) =>
      invokeIpc(IpcChannel.System_SetSystemWorkspaceActive, { sessionId }),
  },
  project: {
    listProjectDirectory: (request) => invokeIpc(IpcChannel.Project_ListDirectory, request),
    readProjectFile: (request) => invokeIpc(IpcChannel.Project_ReadFile, request),
    searchProjectEntries: (request) => invokeIpc(IpcChannel.Project_SearchEntries, request),
    searchProjectContent: (request) => invokeIpc(IpcChannel.Project_SearchContent, request),
    runProjectCommand: (request) => invokeIpc(IpcChannel.Project_RunCommand, request),
    onProjectCommandOutput: (listener) => onIpc(IpcChannel.Project_CommandOutput, listener),
    syncProjectCodeGraph: (request) => invokeIpc(IpcChannel.Project_SyncCodeGraph, request),
    createProjectDirectory: (name) => invokeIpc(IpcChannel.Project_CreateDirectory, { name }),
    addProjectRoot: (sessionId, path, options?: DesktopProjectRootAddOptions) =>
      invokeIpc(IpcChannel.Project_AddRoot, {
        sessionId,
        path,
        activate: toOptional(options?.activate),
      }),
    removeProjectRoot: (sessionId, path) =>
      invokeIpc(IpcChannel.Project_RemoveRoot, { sessionId, path }),
    setActiveProjectRoot: (sessionId, path, scope?) =>
      invokeIpc(IpcChannel.Project_SetActiveRoot, {
        sessionId,
        path,
        scope: toOptional(scope),
      }),
    onProjectRootsChanged: (listener) => onIpc(IpcChannel.Project_RootsChanged, listener),
    onProjectFilesChanged: (listener) => onIpc(IpcChannel.Project_FilesChanged, listener),
    rescanProjectDiscovery: (sessionId?) =>
      invokeIpc(
        IpcChannel.Project_RescanDiscovery,
        optionalWhenLazy(sessionId, () => ({ sessionId: sessionId! }))
      ),
    getFileChangePreview: (sessionId, changeId, path?: string) =>
      invokeIpc(IpcChannel.Project_GetFileChangePreview, { sessionId, changeId, path }),
    restoreFileChange: (sessionId, changeId, path?: string) =>
      invokeIpc(IpcChannel.Project_RestoreFileChange, { sessionId, changeId, path }),
    rollbackFileChange: (sessionId, changeId, path?: string) =>
      invokeIpc(IpcChannel.Project_RollbackFileChange, { sessionId, changeId, path }),
    captureProjectCheckpoint: (request) => invokeIpc(IpcChannel.Project_CaptureCheckpoint, request),
    restoreProjectCheckpoint: (request) => invokeIpc(IpcChannel.Project_RestoreCheckpoint, request),
    diffProjectCheckpoint: (request) => invokeIpc(IpcChannel.Project_DiffCheckpoint, request),
    deleteProjectCheckpoint: (request) => invokeIpc(IpcChannel.Project_DeleteCheckpoint, request),
    getProjectGitSummary: (sessionId) => invokeIpc(IpcChannel.Project_GetGitSummary, { sessionId }),
    getProjectGitSummaries: (sessionId) =>
      invokeIpc(IpcChannel.Project_GetGitSummaries, { sessionId }),
    getProjectGitLineStats: (sessionId) =>
      invokeIpc(IpcChannel.Project_GetGitLineStats, { sessionId }),
    getProjectGitSummaryAtPath: (sessionId, rootPath) =>
      invokeIpc(IpcChannel.Project_GetGitSummaryAtPath, {
        sessionId,
        rootPath,
      }),
    getProjectGitDiff: (sessionId, options?) =>
      invokeIpc(IpcChannel.Project_GetGitDiff, {
        sessionId,
        ...options,
      }),
    getProjectGitFileAtCommit: (sessionId, options) =>
      invokeIpc(IpcChannel.Project_GetGitFileAtCommit, {
        sessionId,
        ...options,
      }),
    getProjectGitLog: (sessionId, options?) =>
      invokeIpc(IpcChannel.Project_GetGitLog, {
        sessionId,
        ...options,
      }),
    commitProjectGitChanges: (sessionId, locale?, message?, paths?) =>
      invokeIpc(IpcChannel.Project_CommitGitChanges, {
        sessionId,
        locale,
        message,
        paths,
      }),
    createProjectGitBranch: (sessionId, branch) =>
      invokeIpc(IpcChannel.Project_CreateGitBranch, {
        sessionId,
        branch,
      }),
    performProjectGitRemoteAction: (sessionId, action, options?) =>
      invokeIpc(IpcChannel.Project_PerformGitRemoteAction, {
        sessionId,
        action,
        githubToken: options?.githubToken,
        privateKeyPath: options?.privateKeyPath,
        sshKeyPath: options?.sshKeyPath,
      }),
    performProjectGitFileAction: (sessionId, path, action) =>
      invokeIpc(IpcChannel.Project_PerformGitFileAction, {
        sessionId,
        path,
        action,
      }),
    initializeProjectGitRepository: (sessionId) =>
      invokeIpc(IpcChannel.Project_InitializeGitRepository, { sessionId }),
    switchProjectGitBranch: (sessionId, branch, locale?, options?) =>
      invokeIpc(IpcChannel.Project_SwitchGitBranch, {
        sessionId,
        branch,
        create: options?.create,
        startPoint: options?.startPoint,
        locale,
      }),
    generateProjectGitCommitMessage: (sessionId, locale?, paths?) =>
      invokeIpc(IpcChannel.Project_GenerateGitCommitMessage, {
        sessionId,
        locale,
        paths,
      }),
  },
} satisfies RendererIpcApi
