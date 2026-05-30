import { IpcEmitter, IpcListener } from '@electron-toolkit/typed-ipc/renderer'

import { ConfigKey } from '@velaros/core/constants/config'
import type { Result } from '@velaros/core/result'
import type { ChatConfig, SystemConfig } from '@velaros/core/types'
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

export const rendererIpcAvailable = isPresent(
  (window as Window & { electron?: unknown }).electron
)

const mainIpc = new IpcEmitter<IpcToolkitMainEvents>()
const rendererEvents = new IpcListener<IpcToolkitRendererEvents>()
const packageInvoke = mainIpc.invoke.bind(mainIpc) as (
  channel: string,
  ...args: any[]
) => Promise<any>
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

function onIpc<C extends IpcEventChannel>(
  channel: C,
  listener: (payload: IpcEventPayload<C>) => void
): () => void {
  return packageOn(channel, (_event, payload) => listener(payload as IpcEventPayload<C>))
}

const selfIterationWorkspaceIpc = {
  getDevelopmentWorkspaceRoot: () => invokeIpc(IpcChannel.System_GetDevelopmentWorkspaceRoot),
  captureWindow: () => invokeIpc(IpcChannel.System_CaptureWindow),
  initSessionBranch: (request) => invokeIpc(IpcChannel.SelfIteration_InitSessionBranch, request),
  getWorktreeStatus: (request) => invokeIpc(IpcChannel.System_GetWorktreeStatus, request),
  deleteWorktree: (request) => invokeIpc(IpcChannel.System_DeleteWorktree, request),
  relaunchApp: (request?) => invokeIpc(IpcChannel.System_RelaunchApp, request),
} satisfies Pick<
  RendererIpcApi['selfIteration'],
  | 'getDevelopmentWorkspaceRoot'
  | 'captureWindow'
  | 'initSessionBranch'
  | 'getWorktreeStatus'
  | 'deleteWorktree'
  | 'relaunchApp'
>

const selfIterationLedgerIpc = {
  getSelfIterationSnapshot: (request) => invokeIpc(IpcChannel.SelfIteration_GetSnapshot, request),
  getSelfIterationRunEventTail: (request) =>
    invokeIpc(IpcChannel.SelfIteration_GetRunEventTail, request),
  appendSelfIterationEvent: (request) => invokeIpc(IpcChannel.SelfIteration_AppendEvent, request),
  createSelfIterationRun: (request) => invokeIpc(IpcChannel.SelfIteration_CreateRun, request),
  updateSelfIterationRun: (request) => invokeIpc(IpcChannel.SelfIteration_UpdateRun, request),
  onSelfIterationLedgerChanged: (listener) =>
    onIpc(IpcChannel.SelfIteration_LedgerChanged, listener),
} satisfies Pick<
  RendererIpcApi['selfIteration'],
  | 'getSelfIterationSnapshot'
  | 'getSelfIterationRunEventTail'
  | 'appendSelfIterationEvent'
  | 'createSelfIterationRun'
  | 'updateSelfIterationRun'
  | 'onSelfIterationLedgerChanged'
>

const selfIterationTaskIpc = {
  abortSelfIterationRun: (request) => invokeIpc(IpcChannel.SelfIteration_AbortRun, request),
  buildSelfIterationTaskGatewayPlan: (request) =>
    invokeIpc(IpcChannel.SelfIteration_BuildTaskGatewayPlan, request),
  prepareSelfIterationTaskRun: (request) =>
    invokeIpc(IpcChannel.SelfIteration_PrepareTaskRun, request),
  executeSelfIterationTaskRun: (request) =>
    invokeIpc(IpcChannel.SelfIteration_ExecuteTaskRun, request),
} satisfies Pick<
  RendererIpcApi['selfIteration'],
  | 'abortSelfIterationRun'
  | 'buildSelfIterationTaskGatewayPlan'
  | 'prepareSelfIterationTaskRun'
  | 'executeSelfIterationTaskRun'
>

const selfIterationSupervisorIpc = {
  getSelfIterationSupervisorEventStream: (request) =>
    invokeIpc(IpcChannel.SelfIteration_GetSupervisorEventStream, request),
  getAiManagerDirectiveHistory: (request) =>
    invokeIpc(IpcChannel.SelfIteration_GetAiManagerDirectiveHistory, request),
  getAiManagerActionHistory: (request) =>
    invokeIpc(IpcChannel.SelfIteration_GetAiManagerActionHistory, request),
  onAiManagerHistoryChanged: (listener) =>
    onIpc(IpcChannel.SelfIteration_AiManagerHistoryChanged, listener),
} satisfies Pick<
  RendererIpcApi['selfIteration'],
  | 'getSelfIterationSupervisorEventStream'
  | 'getAiManagerDirectiveHistory'
  | 'getAiManagerActionHistory'
  | 'onAiManagerHistoryChanged'
>

const selfIterationIpc = {
  ...selfIterationWorkspaceIpc,
  ...selfIterationLedgerIpc,
  ...selfIterationTaskIpc,
  ...selfIterationSupervisorIpc,
} satisfies RendererIpcApi['selfIteration']

export const rendererIpc = {
  app: {
    getVersion: () => invokeIpc(IpcChannel.App_GetVersion),
    openChatWindow: () => invokeIpc(IpcChannel.App_OpenChatWindow),
    openWorkbenchWindow: (request?) => invokeIpc(IpcChannel.App_OpenWorkbenchWindow, request),
    getLightOpenFiles: () => invokeIpc(IpcChannel.App_GetLightOpenFiles),
    onLightOpenFile: (listener) => onIpc(IpcChannel.App_LightOpenFile, listener),
    onBackendLogNotification: (listener) => onIpc(IpcChannel.App_BackendLogNotification, listener),
  },
  browser: {
    attachBrowserPage: (sessionId, webContentsId, navigationHistory?) =>
      invokeIpc(IpcChannel.System_AttachBrowserPage, {
        sessionId,
        webContentsId,
        navigationHistory,
      }),
    detachBrowserPage: (sessionId) => invokeIpc(IpcChannel.System_DetachBrowserPage, { sessionId }),
    navigateBrowserPage: (sessionId, options) =>
      invokeIpc(IpcChannel.System_NavigateBrowserPage, {
        sessionId,
        ...options,
      }),
    captureBrowserPageScreenshot: (sessionId, options?) =>
      invokeIpc(IpcChannel.System_CaptureBrowserPageScreenshot, {
        sessionId,
        ...options,
      }),
    getBrowserWorkspaceArtifacts: (sessionId, options?) =>
      invokeIpc(IpcChannel.System_GetBrowserWorkspaceArtifacts, {
        sessionId,
        ...options,
      }),
    getBrowserRecipeSkeletonPreview: (sessionId, path) =>
      invokeIpc(IpcChannel.System_GetBrowserRecipeSkeletonPreview, {
        sessionId,
        path,
      }),
  },
  chat: {
    sendChat: (request) => invokeIpc(IpcChannel.Chat_Send, request),
    abortChat: (sessionId) => invokeIpc(IpcChannel.Chat_Abort, { sessionId }),
    translateThinking: (request) => invokeIpc(IpcChannel.Chat_TranslateThinking, request),
    compactChatContext: (request) => invokeIpc(IpcChannel.Chat_CompactContext, request),
    saveSessionState: (request) => invokeIpc(IpcChannel.Chat_SaveSessionState, request),
    saveSessionStateSync: (request) => sendSyncIpc(IpcChannel.Chat_SaveSessionStateSync, request),
    loadAllSessionStates: () => invokeIpc(IpcChannel.Chat_LoadAllSessionStates),
    loadOlderMessages: (request) => invokeIpc(IpcChannel.Chat_LoadOlderMessages, request),
    persistChatSessionWorkspacePayloads: (request) =>
      invokeIpc(IpcChannel.Chat_PersistSessionWorkspacePayloads, request),
    persistChatSessionWorkspacePayloadsSync: (request) =>
      sendSyncIpc(IpcChannel.Chat_PersistSessionWorkspacePayloadsSync, request),
    loadChatSessionWorkspacePayloads: (sessionId) =>
      invokeIpc(IpcChannel.Chat_LoadSessionWorkspacePayloads, { sessionId }),
    getChatContextRetrievalIndexDiagnostics: (sessionId) =>
      invokeIpc(IpcChannel.Chat_GetContextRetrievalIndexDiagnostics, { sessionId }),
    listActiveContext: (sessionId) => invokeIpc(IpcChannel.Chat_ListActiveContext, { sessionId }),
    assessActiveContextGovernance: (request) =>
      invokeIpc(IpcChannel.Chat_AssessActiveContextGovernance, request),
    applyActiveContextGovernance: (request) =>
      invokeIpc(IpcChannel.Chat_ApplyActiveContextGovernance, request),
    archiveActiveContext: (request) => invokeIpc(IpcChannel.Chat_ArchiveActiveContext, request),
    provideExecutionInput: (request) => invokeIpc(IpcChannel.Execution_ProvideInput, request),
    resolveExecutionConfirmation: (request) =>
      invokeIpc(IpcChannel.Execution_ResolveConfirmation, request),
    onStreamDelta: (listener) => onIpc(IpcChannel.Chat_StreamDelta, listener),
    onStreamEvent: (listener) => onIpc(IpcChannel.Chat_StreamEvent, listener),
    onDevSessionUpsert: (listener) => onIpc(IpcChannel.Chat_DevSessionUpsert, listener),
    getChatStreamSnapshots: (request?) => invokeIpc(IpcChannel.Chat_GetStreamSnapshots, request),
    onMemoryBackgroundJobFinished: (listener) =>
      onIpc(IpcChannel.Memory_BackgroundJobFinished, listener),
    createMemoryFromChatQa: (input) => invokeIpc(IpcChannel.Memory_CreateFromChatQa, input),
    createMemoryFromChatQaBackground: (input) =>
      invokeIpc(IpcChannel.Memory_CreateFromChatQaBackground, input),
    deleteMemoriesAfterCheckpoint: (input) =>
      invokeIpc(IpcChannel.Memory_DeleteAfterCheckpoint, input),
    readLocalAttachmentFile: (request) =>
      invokeIpc(IpcChannel.System_ReadLocalAttachmentFile, request),
    deleteSession: (sessionId) => invokeIpc(IpcChannel.System_DeleteSession, { sessionId }),
  },
  selfIteration: {
    ...selfIterationIpc,
  },
  settings: {
    getSystemConfig: () =>
      invokeIpc(IpcChannel.Config_Get, ConfigKey.SYSTEM) as Promise<Result<SystemConfig>>,
    setSystemConfig: (config) => invokeIpc(IpcChannel.Config_Set, ConfigKey.SYSTEM, config),
    getChatConfig: () =>
      invokeIpc(IpcChannel.Config_Get, ConfigKey.CHAT) as Promise<Result<ChatConfig>>,
    setChatConfig: (config) => invokeIpc(IpcChannel.Config_Set, ConfigKey.CHAT, config),
    getToolOverview: () => invokeIpc(IpcChannel.Tool_GetOverview),
    listMemories: (options?) => invokeIpc(IpcChannel.Memory_List, options),
    searchMemories: (query, options) => invokeIpc(IpcChannel.Memory_Search, query, options),
    getMemory: (id) => invokeIpc(IpcChannel.Memory_Get, id),
    upsertMemory: (input) => invokeIpc(IpcChannel.Memory_Upsert, input),
    deleteMemory: (id) => invokeIpc(IpcChannel.Memory_Delete, id),
    setMemoryArchived: (id, archived) => invokeIpc(IpcChannel.Memory_SetArchived, id, archived),
    approveMemoryCandidate: (id) => invokeIpc(IpcChannel.Memory_ApproveCandidate, id),
    reindexMemories: (options?) => invokeIpc(IpcChannel.Memory_Reindex, options),
    optimizeMemoryStore: () => invokeIpc(IpcChannel.Memory_Optimize),
    reindexKnowledge: (options?) => invokeIpc(IpcChannel.Knowledge_Reindex, options),
    syncKnowledgeWorkspace: (workspaceRoot, options?) =>
      invokeIpc(IpcChannel.Knowledge_SyncWorkspace, workspaceRoot, options),
    getMemoryDiagnostics: () => invokeIpc(IpcChannel.Memory_GetDiagnostics),
    getKnowledgeDiagnostics: () => invokeIpc(IpcChannel.Knowledge_GetDiagnostics),
    listProviderModels: (provider) => invokeIpc(IpcChannel.Model_ListProviderModels, { provider }),
    validateProviderRuntime: (request) =>
      invokeIpc(IpcChannel.Model_ValidateProviderRuntime, request),
    listDefaultEditors: () => invokeIpc(IpcChannel.System_ListDefaultEditors),
    refreshShellEnvironment: () => invokeIpc(IpcChannel.System_RefreshShellEnvironment),
    installSystemTool: (request) => invokeIpc(IpcChannel.System_InstallTool, request),
    openMicrophoneSettings: () => invokeIpc(IpcChannel.System_OpenMicrophoneSettings),
  },
  workbench: {
    listWorkbenchDirectory: (request) => invokeIpc(IpcChannel.Workbench_ListDirectory, request),
    readWorkbenchFile: (request) => invokeIpc(IpcChannel.Workbench_ReadFile, request),
    saveWorkbenchFile: (request) => invokeIpc(IpcChannel.Workbench_SaveFile, request),
    saveWorkbenchFileSync: (request) => sendSyncIpc(IpcChannel.Workbench_SaveFileSync, request),
    createWorkbenchEntry: (request) => invokeIpc(IpcChannel.Workbench_CreateEntry, request),
    renameWorkbenchEntry: (request) => invokeIpc(IpcChannel.Workbench_RenameEntry, request),
    moveWorkbenchEntry: (request) => invokeIpc(IpcChannel.Workbench_MoveEntry, request),
    deleteWorkbenchEntry: (request) => invokeIpc(IpcChannel.Workbench_DeleteEntry, request),
    searchWorkbenchEntries: (request) => invokeIpc(IpcChannel.Workbench_SearchEntries, request),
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
  },
  workspace: {
    getSystemOverview: (sessionId) => invokeIpc(IpcChannel.System_GetOverview, { sessionId }),
    pickDirectory: () => invokeIpc(IpcChannel.System_PickDirectory),
    addWorkspaceRoot: (sessionId, path) =>
      invokeIpc(IpcChannel.System_AddWorkspaceRoot, { sessionId, path }),
    removeWorkspaceRoot: (sessionId, path) =>
      invokeIpc(IpcChannel.System_RemoveWorkspaceRoot, { sessionId, path }),
    setActiveWorkspaceRoot: (sessionId, path) =>
      invokeIpc(IpcChannel.System_SetActiveWorkspaceRoot, { sessionId, path }),
    enterBrowserSite: (sessionId, url) =>
      invokeIpc(IpcChannel.System_EnterBrowserSite, { sessionId, url }),
    leaveBrowserSite: (sessionId) => invokeIpc(IpcChannel.System_LeaveBrowserSite, { sessionId }),
    onBrowserSiteChanged: (listener) => onIpc(IpcChannel.System_BrowserSiteChanged, listener),
    onWorkspaceFilesChanged: (listener) => onIpc(IpcChannel.System_WorkspaceFilesChanged, listener),
    rescanProjectDiscovery: (sessionId?) =>
      invokeIpc(IpcChannel.System_RescanProjectDiscovery, optionalWhenLazy(sessionId, () => ({ sessionId: sessionId! }))),
    openPath: (sessionId, path) => invokeIpc(IpcChannel.System_OpenPath, { sessionId, path }),
    revealPath: (sessionId, path) => invokeIpc(IpcChannel.System_RevealPath, { sessionId, path }),
    getFileChangePreview: (sessionId, changeId) =>
      invokeIpc(IpcChannel.System_GetFileChangePreview, { sessionId, changeId }),
    restoreFileChange: (sessionId, changeId) =>
      invokeIpc(IpcChannel.System_RestoreFileChange, { sessionId, changeId }),
    rollbackFileChange: (sessionId, changeId) =>
      invokeIpc(IpcChannel.System_RollbackFileChange, { sessionId, changeId }),
    getWorkspaceGitSummary: (sessionId) =>
      invokeIpc(IpcChannel.System_GetWorkspaceGitSummary, { sessionId }),
    getWorkspaceGitSummaries: (sessionId) =>
      invokeIpc(IpcChannel.System_GetWorkspaceGitSummaries, { sessionId }),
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
        sshKeyPath: options?.sshKeyPath,
      }),
    performWorkspaceGitFileAction: (sessionId, path, action) =>
      invokeIpc(IpcChannel.System_PerformWorkspaceGitFileAction, {
        sessionId,
        path,
        action,
      }),
    switchWorkspaceGitBranch: (sessionId, branch, locale?, options?) =>
      invokeIpc(IpcChannel.System_SwitchWorkspaceGitBranch, {
        sessionId,
        branch,
        create: options?.create,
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
