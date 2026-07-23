import { IpcEmitter, IpcListener } from '@electron-toolkit/typed-ipc/renderer'

import { isArray, isPresent, isString, optionalWhenLazy,toOptional } from '@velaros/core'
import { ConfigKey } from '@velaros/core/constants/config'
import type { Result } from '@velaros/core/result'
import type {
  ChatConfig,
  SkillListRequest,
  SystemConfig,
  SystemOpenPathOptions,
  SystemWorkspaceRootAddOptions,
} from '@velaros/core/types'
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
    openWorkbenchWindow: (request?) => invokeIpc(IpcChannel.App_OpenWorkbenchWindow, request),
    openFileHistoryWindow: (request) => invokeIpc(IpcChannel.App_OpenFileHistoryWindow, request),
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
    getLightOpenFiles: () => invokeIpc(IpcChannel.App_GetLightOpenFiles),
    toggleCrewBrowserPreviewWindow: (request) =>
      invokeIpc(IpcChannel.App_ToggleCrewBrowserPreviewWindow, request),
    getCrewBrowserPreviewWindows: () => invokeIpc(IpcChannel.App_GetCrewBrowserPreviewWindows),
    closeCrewBrowserPreviewWindow: () => invokeIpc(IpcChannel.App_CloseCrewBrowserPreviewWindow),
    setCrewBrowserPreviewAspectRatio: (aspectRatio) =>
      invokeIpc(IpcChannel.App_SetCrewBrowserPreviewAspectRatio, aspectRatio),
    activateCrewBrowserPreviewWindow: () =>
      sendIpc(IpcChannel.App_ActivateCrewBrowserPreviewWindow),
    moveCrewBrowserPreviewWindow: (position) =>
      sendIpc(IpcChannel.App_MoveCrewBrowserPreviewWindow, position),
    onLightOpenFile: (listener) => onIpc(IpcChannel.App_LightOpenFile, listener),
    onCrewBrowserPreviewWindowsChanged: (listener) =>
      onIpc(IpcChannel.App_CrewBrowserPreviewWindowsChanged, listener),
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
      invokeIpc(IpcChannel.System_AttachBrowserPage, {
        sessionId,
        browserScopeId,
        webContentsId,
        navigationHistory,
      }),
    launchExternalBrowserPage: (sessionId, browserScopeId, options?) =>
      invokeIpc(IpcChannel.System_LaunchExternalBrowserPage, {
        sessionId,
        browserScopeId,
        ...(options ?? {}),
      }),
    detachBrowserPage: (sessionId, browserScopeId?) =>
      invokeIpc(IpcChannel.System_DetachBrowserPage, { sessionId, browserScopeId }),
    navigateBrowserPage: (sessionId, browserScopeId, options) =>
      invokeIpc(IpcChannel.System_NavigateBrowserPage, {
        sessionId,
        browserScopeId,
        ...options,
      }),
    setBrowserViewport: (sessionId, browserScopeId, viewport) =>
      invokeIpc(IpcChannel.System_SetBrowserViewport, {
        sessionId,
        browserScopeId,
        ...viewport,
      }),
    captureBrowserPageScreenshot: (sessionId, browserScopeId, options?) =>
      invokeIpc(IpcChannel.System_CaptureBrowserPageScreenshot, {
        sessionId,
        browserScopeId,
        ...options,
      }),
    getBrowserWorkspaceArtifacts: (sessionId, options?) =>
      invokeIpc(IpcChannel.System_GetBrowserWorkspaceArtifacts, {
        sessionId,
        ...options,
      }),
    readBrowserWorkspaceFile: (sessionId, request) =>
      invokeIpc(IpcChannel.System_ReadBrowserWorkspaceFile, {
        sessionId,
        ...request,
      }),
    manageBrowserUserScripts: (sessionId, request) =>
      invokeIpc(IpcChannel.System_ManageBrowserUserScripts, {
        sessionId,
        request,
      }),
    getBrowserRecipeSkeletonPreview: (sessionId, path) =>
      invokeIpc(IpcChannel.System_GetBrowserRecipeSkeletonPreview, {
        sessionId,
        path,
      }),
    saveBrowserRecipeStepFromSelection: (sessionId, request) =>
      invokeIpc(IpcChannel.System_SaveBrowserRecipeStepFromSelection, {
        sessionId,
        ...request,
      }),
    onBrowserViewportChanged: (listener) =>
      onIpc(IpcChannel.System_BrowserViewportChanged, listener),
  },
  chat: {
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
    compactChatContext: (request) => invokeIpc(IpcChannel.Chat_CompactContext, request),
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
    getWorkspaceCrewPresenceSnapshot: (sessionId) =>
      invokeIpc(IpcChannel.Chat_GetWorkspaceCrewPresenceSnapshot, { sessionId }),
    getWorkspaceCrewDebugSnapshot: (request) =>
      invokeIpc(IpcChannel.Chat_GetWorkspaceCrewDebugSnapshot, request),
    captureWorkspaceCrewBrowserPreview: (request) =>
      invokeIpc(IpcChannel.Chat_CaptureWorkspaceCrewBrowserPreview, request),
    startWorkspaceCrewBrowserPreviewStream: (request) =>
      invokeIpc(IpcChannel.Chat_StartWorkspaceCrewBrowserPreviewStream, request),
    stopWorkspaceCrewBrowserPreviewStream: () =>
      invokeIpc(IpcChannel.Chat_StopWorkspaceCrewBrowserPreviewStream),
    onWorkspaceCrewBrowserPreviewEvent: (listener) =>
      onIpc(IpcChannel.Chat_WorkspaceCrewBrowserPreviewEvent, listener),
    onWorkspaceCrewDebugSnapshotChanged: (listener) =>
      onIpc(IpcChannel.Chat_WorkspaceCrewDebugSnapshotChanged, listener),
    cancelWorkspaceCrewInstance: (request) =>
      invokeIpc(IpcChannel.Chat_CancelWorkspaceCrewInstance, request),
    retryWorkspaceCrewEnvelope: (request) =>
      invokeIpc(IpcChannel.Chat_RetryWorkspaceCrewEnvelope, request),
    reconcileWorkspaceCrewSession: (request) =>
      invokeIpc(IpcChannel.Chat_ReconcileWorkspaceCrewSession, request),
    clearWorkspaceCrewSession: (request) =>
      invokeIpc(IpcChannel.Chat_ClearWorkspaceCrewSession, request),
    listActiveContext: (sessionId) => invokeIpc(IpcChannel.Chat_ListActiveContext, { sessionId }),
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
    onHookCompactSession: (listener) => onIpc(IpcChannel.Chat_HookCompactSession, listener),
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
    getChatConfig: () =>
      invokeIpc(IpcChannel.Config_Get, ConfigKey.CHAT) as Promise<Result<ChatConfig>>,
    setChatConfig: (config) => invokeIpc(IpcChannel.Config_Set, ConfigKey.CHAT, config),
    getRealtimeAudioSettings: () => invokeIpc(IpcChannel.RealtimeAudio_GetSettings),
    updateRealtimeAudioSettings: (request) =>
      invokeIpc(IpcChannel.RealtimeAudio_UpdateSettings, request),
    createRealtimeAudioClientSecret: (request?) =>
      invokeIpc(IpcChannel.RealtimeAudio_CreateClientSecret, request),
    createRealtimeAudioWebRtcCall: (request) =>
      invokeIpc(IpcChannel.RealtimeAudio_CreateWebRtcCall, request),
    getToolOverview: () => invokeIpc(IpcChannel.Tool_GetOverview),
    listAppResourcePlugins: () => invokeIpc(IpcChannel.System_ListAppResourcePlugins),
    installAppResourcePlugin: (request) =>
      invokeIpc(IpcChannel.System_InstallAppResourcePlugin, request),
    setAppResourcePluginEnabled: (request) =>
      invokeIpc(IpcChannel.System_SetAppResourcePluginEnabled, request),
    onAppResourcePluginsChanged: (listener) =>
      onIpc(IpcChannel.System_AppResourcePluginsChanged, listener),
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
    onSkillsChanged: (listener) => onIpc(IpcChannel.Skill_Changed, listener),
    onSkillMarketChanged: (listener) => onIpc(IpcChannel.Skill_MarketChanged, listener),
    reindexKnowledge: (options?) => invokeIpc(IpcChannel.Knowledge_Reindex, options),
    syncKnowledgeWorkspace: (workspaceRoot, options?) =>
      invokeIpc(IpcChannel.Knowledge_SyncWorkspace, workspaceRoot, options),
    getKnowledgeDiagnostics: () => invokeIpc(IpcChannel.Knowledge_GetDiagnostics),
    getMemoryTreeDiagnostics: () => invokeIpc(IpcChannel.MemoryTree_GetDiagnostics),
    runMemoryDreamNow: () => invokeIpc(IpcChannel.MemoryTree_RunDreamNow),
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
    onCustomAgentsChanged: (listener) => onIpc(IpcChannel.CustomAgent_Changed, listener),
    onCustomAgentMarketChanged: (listener) => onIpc(IpcChannel.CustomAgent_MarketChanged, listener),
  },
  workbench: {
    listWorkbenchDirectory: (request) => invokeIpc(IpcChannel.Workbench_ListDirectory, request),
    readWorkbenchFile: (request) => invokeIpc(IpcChannel.Workbench_ReadFile, request),
    saveWorkbenchFile: (request) => invokeIpc(IpcChannel.Workbench_SaveFile, request),
    saveWorkbenchFileSync: (request) => sendSyncIpc(IpcChannel.Workbench_SaveFileSync, request),
    listWorkbenchLocalHistory: (request) =>
      invokeIpc(IpcChannel.Workbench_ListLocalHistory, request),
    readWorkbenchLocalHistorySnapshot: (request) =>
      invokeIpc(IpcChannel.Workbench_ReadLocalHistorySnapshot, request),
    createWorkbenchEntry: (request) => invokeIpc(IpcChannel.Workbench_CreateEntry, request),
    renameWorkbenchEntry: (request) => invokeIpc(IpcChannel.Workbench_RenameEntry, request),
    moveWorkbenchEntry: (request) => invokeIpc(IpcChannel.Workbench_MoveEntry, request),
    deleteWorkbenchEntry: (request) => invokeIpc(IpcChannel.Workbench_DeleteEntry, request),
    restoreDeletedWorkbenchEntry: (request) =>
      invokeIpc(IpcChannel.Workbench_RestoreDeletedEntry, request),
    searchWorkbenchEntries: (request) => invokeIpc(IpcChannel.Workbench_SearchEntries, request),
    searchWorkbenchContent: (request) => invokeIpc(IpcChannel.Workbench_SearchContent, request),
    resolveWorkbenchLanguageService: (request) =>
      invokeIpc(IpcChannel.Workbench_ResolveLanguageService, request),
    getWorkbenchLanguageServiceDefinition: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceDefinition, request),
    getWorkbenchLanguageServiceCompletions: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceCompletions, request),
    getWorkbenchLanguageServiceDiagnostics: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceDiagnostics, request),
    getWorkbenchLanguageServiceRename: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceRename, request),
    getWorkbenchLanguageServiceHover: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceHover, request),
    getWorkbenchLanguageServiceReferences: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceReferences, request),
    getWorkbenchLanguageServiceSignatureHelp: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceSignatureHelp, request),
    getWorkbenchLanguageServiceFormat: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceFormat, request),
    getWorkbenchLanguageServiceDocumentSymbols: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceDocumentSymbols, request),
    getWorkbenchLanguageServiceDocumentHighlights: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceDocumentHighlights, request),
    getWorkbenchLanguageServiceInlayHints: (request) =>
      invokeIpc(IpcChannel.Workbench_GetLanguageServiceInlayHints, request),
    runWorkbenchCommand: (request) => invokeIpc(IpcChannel.Workbench_RunCommand, request),
    startWorkbenchTerminalSession: (request) =>
      invokeIpc(IpcChannel.Workbench_StartTerminalSession, request),
    stopWorkbenchTerminalSession: (request) =>
      invokeIpc(IpcChannel.Workbench_StopTerminalSession, request),
    writeWorkbenchTerminalInput: (request) =>
      invokeIpc(IpcChannel.Workbench_WriteTerminalInput, request),
    onWorkbenchRunCommandOutput: (listener) =>
      onIpc(IpcChannel.Workbench_RunCommandOutput, listener),
    onWorkbenchTerminalOutput: (listener) => onIpc(IpcChannel.Workbench_TerminalOutput, listener),
    onWorkbenchProjectAiIndexStatusChanged: (listener) =>
      onIpc(IpcChannel.Workbench_ProjectAiIndexStatusChanged, listener),
    onWorkbenchEditorCommand: (listener) => onIpc(IpcChannel.Workbench_EditorCommand, listener),
    acknowledgeWorkbenchEditorCommand: (result) =>
      invokeIpc(IpcChannel.Workbench_AcknowledgeEditorCommand, result),
    indexWorkbenchProject: (request) => invokeIpc(IpcChannel.Workbench_IndexProject, request),
    startWorkbenchProjectAiIndex: (request) =>
      invokeIpc(IpcChannel.Workbench_StartProjectAiIndex, request),
    getWorkbenchProjectAiIndexStatus: (request) =>
      invokeIpc(IpcChannel.Workbench_GetProjectAiIndexStatus, request),
    getWorkbenchProjectAiRules: (request) =>
      invokeIpc(IpcChannel.Workbench_GetProjectAiRules, request),
    getWorkbenchCodeGraph: (request) => invokeIpc(IpcChannel.Workbench_GetCodeGraph, request),
    reportWorkbenchAgentWorkspaceSignals: (request) =>
      invokeIpc(IpcChannel.Workbench_ReportAgentWorkspaceSignals, request),
    getWorkbenchInlineCompletion: (request) =>
      invokeIpc(IpcChannel.Workbench_GetInlineCompletion, request),
    listWorkbenchLanguageGrammars: () => invokeIpc(IpcChannel.Workbench_ListLanguageGrammars),
    installWorkbenchLanguageGrammar: (request) =>
      invokeIpc(IpcChannel.Workbench_InstallLanguageGrammar, request),
    onWorkbenchLanguageGrammarsChanged: (listener) =>
      onIpc(IpcChannel.Workbench_LanguageGrammarsChanged, listener),
  },
  workspace: {
    getSystemOverview: (sessionId) => invokeIpc(IpcChannel.System_GetOverview, { sessionId }),
    pickDirectory: () => invokeIpc(IpcChannel.System_PickDirectory),
    createProjectDirectory: (name) => invokeIpc(IpcChannel.System_CreateProjectDirectory, { name }),
    addWorkspaceRoot: (sessionId, path, options?: SystemWorkspaceRootAddOptions) =>
      invokeIpc(IpcChannel.System_AddWorkspaceRoot, {
        sessionId,
        path,
        activate: toOptional(options?.activate),
      }),
    removeWorkspaceRoot: (sessionId, path) =>
      invokeIpc(IpcChannel.System_RemoveWorkspaceRoot, { sessionId, path }),
    setActiveWorkspaceRoot: (sessionId, path, scope?) =>
      invokeIpc(IpcChannel.System_SetActiveWorkspaceRoot, {
        sessionId,
        path,
        scope: toOptional(scope),
      }),
    setSystemWorkspaceActive: (sessionId) =>
      invokeIpc(IpcChannel.System_SetSystemWorkspaceActive, { sessionId }),
    enterBrowserSite: (sessionId, url) =>
      invokeIpc(IpcChannel.System_EnterBrowserSite, { sessionId, url }),
    leaveBrowserSite: (sessionId) => invokeIpc(IpcChannel.System_LeaveBrowserSite, { sessionId }),
    onBrowserSiteChanged: (listener) => onIpc(IpcChannel.System_BrowserSiteChanged, listener),
    onWorkspaceRootsChanged: (listener) => onIpc(IpcChannel.System_WorkspaceRootsChanged, listener),
    onWorkspaceFilesChanged: (listener) => onIpc(IpcChannel.System_WorkspaceFilesChanged, listener),
    rescanProjectDiscovery: (sessionId?) =>
      invokeIpc(
        IpcChannel.System_RescanProjectDiscovery,
        optionalWhenLazy(sessionId, () => ({ sessionId: sessionId! }))
      ),
    openPath: (sessionId, path, options?: SystemOpenPathOptions) =>
      invokeIpc(IpcChannel.System_OpenPath, {
        sessionId,
        path,
        editor: options?.editor,
      }),
    revealPath: (sessionId, path) => invokeIpc(IpcChannel.System_RevealPath, { sessionId, path }),
    getFileChangePreview: (sessionId, changeId, path?: string) =>
      invokeIpc(IpcChannel.System_GetFileChangePreview, { sessionId, changeId, path }),
    restoreFileChange: (sessionId, changeId, path?: string) =>
      invokeIpc(IpcChannel.System_RestoreFileChange, { sessionId, changeId, path }),
    rollbackFileChange: (sessionId, changeId, path?: string) =>
      invokeIpc(IpcChannel.System_RollbackFileChange, { sessionId, changeId, path }),
    captureWorkspaceCheckpoint: (request) =>
      invokeIpc(IpcChannel.System_CaptureWorkspaceCheckpoint, request),
    restoreWorkspaceCheckpoint: (request) =>
      invokeIpc(IpcChannel.System_RestoreWorkspaceCheckpoint, request),
    diffWorkspaceCheckpoint: (request) =>
      invokeIpc(IpcChannel.System_DiffWorkspaceCheckpoint, request),
    deleteWorkspaceCheckpoint: (request) =>
      invokeIpc(IpcChannel.System_DeleteWorkspaceCheckpoint, request),
    getWorkspaceGitSummary: (sessionId) =>
      invokeIpc(IpcChannel.System_GetWorkspaceGitSummary, { sessionId }),
    getWorkspaceGitSummaries: (sessionId) =>
      invokeIpc(IpcChannel.System_GetWorkspaceGitSummaries, { sessionId }),
    getWorkspaceGitLineStats: (sessionId) =>
      invokeIpc(IpcChannel.System_GetWorkspaceGitLineStats, { sessionId }),
    getWorkspaceGitSummaryAtPath: (sessionId, rootPath) =>
      invokeIpc(IpcChannel.System_GetWorkspaceGitSummaryAtPath, {
        sessionId,
        rootPath,
      }),
    getWorkspaceGitDiff: (sessionId, options?) =>
      invokeIpc(IpcChannel.System_GetWorkspaceGitDiff, {
        sessionId,
        ...options,
      }),
    getWorkspaceGitFileAtCommit: (sessionId, options) =>
      invokeIpc(IpcChannel.System_GetWorkspaceGitFileAtCommit, {
        sessionId,
        ...options,
      }),
    getWorkspaceGitLog: (sessionId, options?) =>
      invokeIpc(IpcChannel.System_GetWorkspaceGitLog, {
        sessionId,
        ...options,
      }),
    commitWorkspaceGitChanges: (sessionId, locale?, message?, paths?) =>
      invokeIpc(IpcChannel.System_CommitWorkspaceGitChanges, {
        sessionId,
        locale,
        message,
        paths,
      }),
    createWorkspaceGitBranch: (sessionId, branch) =>
      invokeIpc(IpcChannel.System_CreateWorkspaceGitBranch, {
        sessionId,
        branch,
      }),
    performWorkspaceGitAction: (sessionId, action, options?) =>
      invokeIpc(IpcChannel.System_PerformWorkspaceGitAction, {
        sessionId,
        action,
        githubToken: options?.githubToken,
        privateKeyPath: options?.privateKeyPath,
        sshKeyPath: options?.sshKeyPath,
      }),
    performWorkspaceGitFileAction: (sessionId, path, action) =>
      invokeIpc(IpcChannel.System_PerformWorkspaceGitFileAction, {
        sessionId,
        path,
        action,
      }),
    initializeWorkspaceGitRepository: (sessionId) =>
      invokeIpc(IpcChannel.System_InitializeWorkspaceGitRepository, { sessionId }),
    switchWorkspaceGitBranch: (sessionId, branch, locale?, options?) =>
      invokeIpc(IpcChannel.System_SwitchWorkspaceGitBranch, {
        sessionId,
        branch,
        create: options?.create,
        startPoint: options?.startPoint,
        locale,
      }),
    generateWorkspaceGitCommitMessage: (sessionId, locale?, paths?) =>
      invokeIpc(IpcChannel.System_GenerateWorkspaceGitCommitMessage, {
        sessionId,
        locale,
        paths,
      }),
    openWorkbenchWindow: (request?) => invokeIpc(IpcChannel.App_OpenWorkbenchWindow, request),
  },
} satisfies RendererIpcApi
