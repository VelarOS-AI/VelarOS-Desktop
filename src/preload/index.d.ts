import type {
  BrowserCaptureScreenshotOptions,
  BrowserNavigationHistoryRestore,
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactsOverview,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  AppOpenWorkbenchWindowRequest,
  AppLocale,
  ChatSendRequest,
  ChatStreamEvent,
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotRequest,
  ChatPersistSessionWorkspacePayloadsRequest,
  ChatSaveSessionStateRequest,
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatSessionStateDiskEntry,
  ChatSessionWorkspacePayloadSnapshot,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
  SerializedMessage,
  ChatConfig,
  SystemOverview,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  ProviderModelCatalog,
  SystemConfig,
  ToolOverview,
  MemoryBackgroundJobFinishedEvent,
  MemoryCreateFromChatQaBackgroundResult,
  MemoryCreateFromChatQaInput,
  MemoryCreateFromChatQaResult,
  MemoryDeleteAfterCheckpointInput,
  MemoryDeleteAfterCheckpointResult,
  MemoryDiagnostics,
  MemoryListOptions,
  MemoryOptimizeResult,
  MemoryRecord,
  MemoryReindexOptions,
  MemoryReindexResult,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchSaveFileRequest,
  WorkbenchSaveFileResult,
  WorkbenchCreateEntryRequest,
  WorkbenchRenameEntryRequest,
  WorkbenchMoveEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchEntryMutationResult,
  WorkbenchMoveEntryResult,
  WorkbenchDeleteEntryResult,
  WorkbenchSearchEntriesRequest,
  WorkbenchSearchEntriesResult,
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
  WorkbenchTerminalInputRequest,
  WorkbenchTerminalOutputEvent,
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
  WorkbenchReportAgentWorkspaceSignalsRequest,
  SystemFileChangePreviewResult,
  SystemBrowserSiteChangedEvent,
  SystemDefaultEditorOption,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemOpenPathResult,
  SystemProjectRescanResult,
  SystemRevealPathResult,
  SystemRelaunchAppRequest,
  SystemRollbackFileChangeResult,
  SystemRestoreFileChangeResult,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitDiffResult,
  SystemWindowScreenshotResult,
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitActionResult,
  SystemWorkspaceGitCommitMessageResult,
  SystemWorkspaceGitCommitResult,
  SystemWorkspaceGitCreateBranchResult,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitFileActionResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSummariesResult,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSwitchBranchResult,
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationPromotionResult,
  SelfIterationPromoteTargetRequest,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRequest,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'
import type { Result } from '@shared/result'
import type { AppConfigMap, ConfigKeyValue } from '@shared/constants/config'

declare global {
  interface Window {
    api: {
      getVersion: () => Promise<string>
      openChatWindow: () => Promise<void>
      openWorkbenchWindow: (request?: AppOpenWorkbenchWindowRequest) => Promise<void>

      // Chat
      sendChat: (request: ChatSendRequest) => Promise<void>
      abortChat: (sessionId: string) => Promise<void>
      saveSessionState: (request: ChatSaveSessionStateRequest) => Promise<Result<void>>
      saveSessionStateSync: (request: ChatSaveSessionStateRequest) => void
      loadAllSessionStates: () => Promise<Result<ChatSessionStateDiskEntry[]>>
      loadOlderMessages: (
        request: ChatLoadOlderMessagesRequest
      ) => Promise<Result<ChatLoadOlderMessagesResponse>>
      persistChatSessionWorkspacePayloads: (
        request: ChatPersistSessionWorkspacePayloadsRequest
      ) => Promise<Result<void>>
      persistChatSessionWorkspacePayloadsSync: (
        request: ChatPersistSessionWorkspacePayloadsRequest
      ) => void
      loadChatSessionWorkspacePayloads: (
        sessionId: string
      ) => Promise<Result<ChatSessionWorkspacePayloadSnapshot>>
      provideExecutionInput: (request: ExecutionProvideInputRequest) => Promise<void>
      resolveExecutionConfirmation: (request: ExecutionResolveConfirmationRequest) => Promise<void>
      listWorkbenchDirectory: (
        request: WorkbenchListDirectoryRequest
      ) => Promise<Result<WorkbenchListDirectoryResult>>
      readWorkbenchFile: (
        request: WorkbenchReadFileRequest
      ) => Promise<Result<WorkbenchReadFileResult>>
      indexWorkbenchProject: (
        request: WorkbenchIndexProjectRequest
      ) => Promise<Result<WorkbenchIndexProjectResult>>
      saveWorkbenchFile: (
        request: WorkbenchSaveFileRequest
      ) => Promise<Result<WorkbenchSaveFileResult>>
      saveWorkbenchFileSync: (request: WorkbenchSaveFileRequest) => Result<WorkbenchSaveFileResult>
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
      searchWorkbenchEntries: (
        request: WorkbenchSearchEntriesRequest
      ) => Promise<Result<WorkbenchSearchEntriesResult>>
      runWorkbenchCommand: (
        request: WorkbenchRunCommandRequest
      ) => Promise<Result<WorkbenchRunCommandResult>>
      onWorkbenchRunCommandOutput: (
        cb: (event: WorkbenchRunCommandOutputEvent) => void
      ) => () => void
      startWorkbenchTerminalSession: (
        request: WorkbenchTerminalStartRequest
      ) => Promise<Result<WorkbenchTerminalStartResult>>
      writeWorkbenchTerminalInput: (request: WorkbenchTerminalInputRequest) => Promise<Result<void>>
      stopWorkbenchTerminalSession: (request: WorkbenchTerminalStopRequest) => Promise<Result<void>>
      reportWorkbenchAgentWorkspaceSignals: (
        request: WorkbenchReportAgentWorkspaceSignalsRequest
      ) => Promise<Result<void>>
      onWorkbenchTerminalOutput: (cb: (event: WorkbenchTerminalOutputEvent) => void) => () => void
      createSelfIterationRun: (
        request: SelfIterationCreateRunRequest
      ) => Promise<Result<SelfIterationRunRecord>>
      getSelfIterationSnapshot: (
        request: SelfIterationSnapshotRequest
      ) => Promise<Result<SelfIterationSnapshot>>
      appendSelfIterationEvent: (
        request: SelfIterationAppendEventRequest
      ) => Promise<Result<SelfIterationEventRecord>>
      updateSelfIterationRun: (
        request: SelfIterationUpdateRunRequest
      ) => Promise<Result<SelfIterationRunRecord>>
      startSelfIterationTarget: (
        request: SelfIterationTargetStartRequest
      ) => Promise<Result<SelfIterationTargetProcessState>>
      stopSelfIterationTarget: (
        request: SelfIterationTargetStopRequest
      ) => Promise<Result<SelfIterationTargetProcessState>>
      getSelfIterationTargetState: (
        request: SelfIterationTargetRequest
      ) => Promise<Result<SelfIterationTargetProcessState>>
      diagnoseSelfIterationTarget: (
        request: SelfIterationTargetRequest
      ) => Promise<Result<SelfIterationTargetDiagnostic>>
      inspectSelfIterationTarget: (
        request: SelfIterationTargetInspectRequest
      ) => Promise<Result<SelfIterationTargetRuntimeSnapshot>>
      chatWithSelfIterationTarget: (
        request: SelfIterationTargetChatRequest
      ) => Promise<Result<SelfIterationTargetChatResult>>
      promoteSelfIterationTarget: (
        request: SelfIterationPromoteTargetRequest
      ) => Promise<Result<SelfIterationPromotionResult>>
      getSelfIterationTargetWorktreeHasPendingChanges: (
        request: SelfIterationTargetRequest
      ) => Promise<Result<boolean>>
      initSessionBranch: (request: {
        workspaceRoot: string
        sessionId: string
      }) => Promise<Result<void>>
      getWorktreeStatus: (request: {
        workspaceRoot: string
        sessionId: string
      }) => Promise<Result<{ exists: boolean; merged: boolean }>>
      deleteWorktree: (request: {
        workspaceRoot: string
        sessionId: string
        force: boolean
      }) => Promise<Result<void>>
      isSelfIterationTarget: boolean
      onStreamDelta: (cb: (envelope: ChatStreamDeltaEnvelope) => void) => () => void
      onStreamEvent: (cb: (envelope: ChatStreamEventEnvelope) => void) => () => void
      getChatStreamSnapshots: (request?: ChatStreamSnapshotRequest) => Promise<ChatStreamSnapshot[]>
      onBrowserSiteChanged: (cb: (event: SystemBrowserSiteChangedEvent) => void) => () => void

      // Config
      getConfig: <K extends ConfigKeyValue>(key: K) => Promise<Result<AppConfigMap[K]>>
      setConfig: <K extends ConfigKeyValue>(key: K, value: AppConfigMap[K]) => Promise<Result<void>>
      getChatConfig: () => Promise<Result<ChatConfig>>
      setChatConfig: (config: ChatConfig) => Promise<Result<void>>
      getSystemConfig: () => Promise<Result<SystemConfig>>
      setSystemConfig: (config: SystemConfig) => Promise<Result<void>>

      // Memory
      upsertMemory: (input: MemoryUpsertInput) => Promise<Result<MemoryRecord>>
      createMemoryFromChatQa: (
        input: MemoryCreateFromChatQaInput
      ) => Promise<Result<MemoryCreateFromChatQaResult>>
      createMemoryFromChatQaBackground: (
        input: MemoryCreateFromChatQaInput
      ) => Promise<Result<MemoryCreateFromChatQaBackgroundResult>>
      onMemoryBackgroundJobFinished: (
        cb: (event: MemoryBackgroundJobFinishedEvent) => void
      ) => () => void
      deleteMemoriesAfterCheckpoint: (
        input: MemoryDeleteAfterCheckpointInput
      ) => Promise<Result<MemoryDeleteAfterCheckpointResult>>
      getMemory: (id: string) => Promise<Result<MemoryRecord>>
      listMemories: (options?: MemoryListOptions) => Promise<Result<MemoryRecord[]>>
      searchMemories: (
        query: string,
        options?: MemorySearchOptions
      ) => Promise<Result<MemorySearchResult[]>>
      setMemoryArchived: (id: string, archived: boolean) => Promise<Result<MemoryRecord>>
      deleteMemory: (id: string) => Promise<Result<void>>
      getMemoryDiagnostics: () => Promise<Result<MemoryDiagnostics>>
      reindexMemories: (options?: MemoryReindexOptions) => Promise<Result<MemoryReindexResult>>
      optimizeMemoryStore: () => Promise<Result<MemoryOptimizeResult>>

      // Knowledge
      getKnowledgeDiagnostics: () => Promise<Result<KnowledgeDiagnostics>>
      reindexKnowledge: (
        options?: KnowledgeReindexOptions
      ) => Promise<Result<KnowledgeReindexResult>>
      syncKnowledgeWorkspace: (
        workspaceRoot: string,
        options?: KnowledgeWorkspaceSyncOptions
      ) => Promise<Result<KnowledgeWorkspaceSyncResult>>

      // Tools
      getToolOverview: () => Promise<Result<ToolOverview>>

      // Models
      listProviderModels: (
        provider: ChatConfig['provider']
      ) => Promise<Result<ProviderModelCatalog>>
      validateProviderRuntime: (request: {
        provider: ChatConfig['provider']
        apiKey: string
        baseURL: string
        defaultModel?: string
      }) => Promise<Result<{ ok: boolean; message: string | null }>>

      // System
      getSystemOverview: (sessionId: string) => Promise<Result<SystemOverview>>
      listDefaultEditors: () => Promise<Result<SystemDefaultEditorOption[]>>
      getBrowserWorkspaceArtifacts: (
        sessionId: string,
        options?: { kind?: BrowserWorkspaceArtifactKind; limit?: number }
      ) => Promise<Result<BrowserWorkspaceArtifactsOverview>>
      getBrowserRecipeSkeletonPreview: (
        sessionId: string,
        path: string
      ) => Promise<Result<BrowserRecipeSkeletonPreview>>
      attachBrowserPage: (
        sessionId: string,
        webContentsId: number,
        navigationHistory?: BrowserNavigationHistoryRestore
      ) => Promise<Result<BrowserPageWindowState>>
      detachBrowserPage: (sessionId: string) => Promise<Result<BrowserPageWindowState>>
      navigateBrowserPage: (
        sessionId: string,
        options: BrowserPageNavigationOptions
      ) => Promise<Result<BrowserPageNavigationResult>>
      enterBrowserSite: (sessionId: string, url: string) => Promise<Result<SystemOverview>>
      captureBrowserPageScreenshot: (
        sessionId: string,
        options?: BrowserCaptureScreenshotOptions
      ) => Promise<Result<BrowserScreenshotArtifact>>
      leaveBrowserSite: (sessionId: string) => Promise<Result<SystemOverview>>
      getDevelopmentWorkspaceRoot: () => Promise<Result<string | null>>
      captureWindow: () => Promise<Result<SystemWindowScreenshotResult>>
      relaunchApp: (request?: SystemRelaunchAppRequest) => Promise<Result<void>>
      openMicrophoneSettings: () => Promise<Result<void>>
      readLocalAttachmentFile: (
        request: SystemLocalAttachmentFileRequest
      ) => Promise<Result<SystemLocalAttachmentFileResult>>
      deleteSession: (sessionId: string) => Promise<Result<void>>
      openPath: (sessionId: string, path: string) => Promise<Result<SystemOpenPathResult>>
      revealPath: (sessionId: string, path: string) => Promise<Result<SystemRevealPathResult>>
      getFileChangePreview: (
        sessionId: string,
        changeId: string
      ) => Promise<Result<SystemFileChangePreviewResult>>
      rollbackFileChange: (
        sessionId: string,
        changeId: string
      ) => Promise<Result<SystemRollbackFileChangeResult>>
      restoreFileChange: (
        sessionId: string,
        changeId: string
      ) => Promise<Result<SystemRestoreFileChangeResult>>
      refreshShellEnvironment: () => Promise<Result<SystemShellEnvironmentRefreshResult>>
      installSystemTool: (
        request: SystemToolInstallRequest
      ) => Promise<Result<SystemToolInstallResult>>
      pickDirectory: () => Promise<Result<string | null>>
      rescanProjectDiscovery: (sessionId?: string) => Promise<Result<SystemProjectRescanResult>>
      addWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
      removeWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
      setActiveWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
      getWorkspaceGitSummary: (sessionId: string) => Promise<Result<SystemWorkspaceGitSummary>>
      getWorkspaceGitSummaryAtPath: (
        sessionId: string,
        rootPath: string
      ) => Promise<Result<SystemWorkspaceGitSummary>>
      getWorkspaceGitSummaries: (
        sessionId: string
      ) => Promise<Result<SystemWorkspaceGitSummariesResult>>
      getWorkspaceGitDiff: (
        sessionId: string,
        options?: Omit<SystemWorkspaceGitDiffRequest, 'sessionId'>
      ) => Promise<Result<SystemWorkspaceGitDiffResult>>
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
      switchWorkspaceGitBranch: (
        sessionId: string,
        branch: string,
        locale?: AppLocale,
        options?: { create?: boolean }
      ) => Promise<Result<SystemWorkspaceGitSwitchBranchResult>>
      createWorkspaceGitBranch: (
        sessionId: string,
        branch: string
      ) => Promise<Result<SystemWorkspaceGitCreateBranchResult>>
      performWorkspaceGitAction: (
        sessionId: string,
        action: SystemWorkspaceGitActionRequest['action']
      ) => Promise<Result<SystemWorkspaceGitActionResult>>
    }
  }
}

export {}
