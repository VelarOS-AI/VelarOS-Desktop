export enum IpcChannel {
  // App
  App_GetVersion = 'app:get-version',
  App_OpenChatWindow = 'app:open-chat-window',
  App_OpenSettingsWindow = 'app:open-settings-window',
  App_OpenWorkbenchWindow = 'app:open-workbench-window',
  App_OpenFileHistoryWindow = 'app:open-file-history-window',
  App_GetLightOpenFiles = 'app:get-light-open-files',
  App_LightOpenFile = 'app:light-open-file',
  App_BackendLogNotification = 'app:backend-log-notification',

  // Chat
  Chat_Send = 'chat:send',
  Chat_StreamDelta = 'chat:stream-delta',
  Chat_StreamEvent = 'chat:stream-event',
  Chat_HookSendTask = 'chat:hook-send-task',
  Chat_HookProvideGuidance = 'chat:hook-provide-guidance',
  Chat_Abort = 'chat:abort',
  Chat_TranslateThinking = 'chat:translate-thinking',
  Chat_SummarizeForHandoff = 'chat:summarize-for-handoff',
  Chat_CompactContext = 'chat:compact-context',
  Chat_GetStreamSnapshots = 'chat:get-stream-snapshots',
  Chat_PersistSessionWorkspacePayloads = 'chat:persist-session-workspace-payloads',
  Chat_PersistSessionWorkspacePayloadsSync = 'chat:persist-session-workspace-payloads-sync',
  Chat_LoadSessionWorkspacePayloads = 'chat:load-session-workspace-payloads',
  Chat_GetContextRetrievalIndexDiagnostics = 'chat:get-context-retrieval-index-diagnostics',
  Chat_GetWorkspaceCrewPresenceSnapshot = 'chat:get-workspace-crew-presence-snapshot',
  Chat_GetWorkspaceCrewDebugSnapshot = 'chat:get-workspace-crew-debug-snapshot',
  Chat_CaptureWorkspaceCrewBrowserPreview = 'chat:capture-workspace-crew-browser-preview',
  Chat_WorkspaceCrewDebugSnapshotChanged = 'chat:workspace-crew-debug-snapshot-changed',
  Chat_CancelWorkspaceCrewInstance = 'chat:cancel-workspace-crew-instance',
  Chat_RetryWorkspaceCrewEnvelope = 'chat:retry-workspace-crew-envelope',
  Chat_ReconcileWorkspaceCrewSession = 'chat:reconcile-workspace-crew-session',
  Chat_ClearWorkspaceCrewSession = 'chat:clear-workspace-crew-session',
  /** 异步保存单个 session 完整状态到磁盘文件。 */
  Chat_SaveSessionState = 'chat:save-session-state',
  /** 删除单个成员 session 的聊天磁盘状态。 */
  Chat_DeleteSessionState = 'chat:delete-session-state',
  /** 同步保存（beforeunload 专用），主进程用 writeFileSync 阻塞写入后才返回。 */
  Chat_SaveSessionStateSync = 'chat:save-session-state-sync',
  /** 启动时批量加载所有 session 完整状态。 */
  Chat_LoadAllSessionStates = 'chat:load-all-session-states',
  /** 启动首屏快速加载最近 session 的可显示状态。 */
  Chat_LoadStartupSessionState = 'chat:load-startup-session-state',
  /** 异步整表保存 folder 注册表（虚拟文件夹元数据唯一落盘真值）。 */
  Chat_SaveFolderRegistry = 'chat:save-folder-registry',
  /** 同步保存 folder 注册表（beforeunload 专用）。 */
  Chat_SaveFolderRegistrySync = 'chat:save-folder-registry-sync',
  /** 启动时加载 folder 注册表。 */
  Chat_LoadFolderRegistry = 'chat:load-folder-registry',
  /** 跨会话关键词搜索聊天内容。 */
  Chat_SearchSessions = 'chat:search-sessions',
  /** 启动后按需加载某个 session 的较老消息（向上翻页）。 */
  Chat_LoadOlderMessages = 'chat:load-older-messages',
  /** 按需加载子 Agent 执行线程详情。 */
  Chat_LoadWorkerThreadDetail = 'chat:load-worker-thread-detail',
  /** 列出不会随历史压缩丢失的活跃上下文。 */
  Chat_ListActiveContext = 'chat:list-active-context',
  /** 生成 ActiveContextStore 治理建议。 */
  Chat_AssessActiveContextGovernance = 'chat:assess-active-context-governance',
  /** 对 ActiveContextStore 治理建议做接受、拒绝或忽略决策。 */
  Chat_ApplyActiveContextGovernance = 'chat:apply-active-context-governance',
  /** 归档活跃上下文，后续不再注入模型。 */
  Chat_ArchiveActiveContext = 'chat:archive-active-context',
  /** 用户侧更新目标生命周期状态。 */
  Chat_UpdateGoalLifecycle = 'chat:update-goal-lifecycle',
  /** 读取当前目标生命周期状态，包括 completed/blocked 终态。 */
  Chat_GetGoalLifecycle = 'chat:get-goal-lifecycle',

  // Execution
  Execution_ProvideInput = 'execution:provide-input',
  Execution_ProvideGuidance = 'execution:provide-guidance',
  Execution_ResolveConfirmation = 'execution:resolve-confirmation',
  Execution_HasPendingInteraction = 'execution:has-pending-interaction',
  Execution_AbortSubAgentWorker = 'execution:abort-sub-agent-worker',
  Execution_RelaySubAgentGuidance = 'execution:relay-sub-agent-guidance',

  // Velar Hooks
  VelarHooks_ListEvents = 'velar-hooks:list-events',
  VelarHooks_InvokeCommand = 'velar-hooks:invoke-command',

  // Skills（文件式技能）
  Skill_List = 'skill:list',
  Skill_Read = 'skill:read',
  Skill_Delete = 'skill:delete',
  Skill_SetEnabled = 'skill:set-enabled',
  Skill_ImportFile = 'skill:import-file',
  Skill_ExportFile = 'skill:export-file',
  Skill_RevealInFolder = 'skill:reveal-in-folder',
  Skill_ListMarket = 'skill:list-market',
  Skill_InstallFromMarket = 'skill:install-from-market',
  Skill_Changed = 'skill:changed',
  Skill_MarketChanged = 'skill:market-changed',

  CustomAgent_List = 'custom-agent:list',
  CustomAgent_Read = 'custom-agent:read',
  CustomAgent_Save = 'custom-agent:save',
  CustomAgent_Delete = 'custom-agent:delete',
  CustomAgent_ImportFile = 'custom-agent:import-file',
  CustomAgent_RevealInFolder = 'custom-agent:reveal-in-folder',
  CustomAgent_ListMarket = 'custom-agent:list-market',
  CustomAgent_InstallFromMarket = 'custom-agent:install-from-market',
  CustomAgent_Changed = 'custom-agent:changed',
  CustomAgent_MarketChanged = 'custom-agent:market-changed',

  // Config
  Config_Get = 'config:get',
  Config_Set = 'config:set',

  // Memory
  Memory_Upsert = 'memory:upsert',
  Memory_ApproveCandidate = 'memory:approve-candidate',
  Memory_CreateFromChatQa = 'memory:create-from-chat-qa',
  Memory_CreateFromChatQaBackground = 'memory:create-from-chat-qa-background',
  Memory_BackgroundJobFinished = 'memory:background-job-finished',
  Memory_DeleteAfterCheckpoint = 'memory:delete-after-checkpoint',
  Memory_Get = 'memory:get',
  Memory_List = 'memory:list',
  Memory_Search = 'memory:search',
  Memory_SetArchived = 'memory:set-archived',
  Memory_Delete = 'memory:delete',
  Memory_GetDiagnostics = 'memory:get-diagnostics',
  Memory_Reindex = 'memory:reindex',
  Memory_Optimize = 'memory:optimize',

  // Scheduler（定时任务）
  Scheduler_ListTasks = 'scheduler:list-tasks',
  Scheduler_GetTask = 'scheduler:get-task',
  Scheduler_CreateTask = 'scheduler:create-task',
  Scheduler_UpdateTask = 'scheduler:update-task',
  Scheduler_DeleteTask = 'scheduler:delete-task',
  Scheduler_RunNow = 'scheduler:run-now',
  Scheduler_TerminateRun = 'scheduler:terminate-run',
  Scheduler_ListRuns = 'scheduler:list-runs',
  Scheduler_LoadRunTranscript = 'scheduler:load-run-transcript',
  Scheduler_GenerateRule = 'scheduler:generate-rule',
  Scheduler_TasksChanged = 'scheduler:tasks-changed',

  // Knowledge
  Knowledge_GetDiagnostics = 'knowledge:get-diagnostics',
  Knowledge_Reindex = 'knowledge:reindex',
  Knowledge_SyncWorkspace = 'knowledge:sync-workspace',

  // Tools
  Tool_GetOverview = 'tool:get-overview',

  // Workbench
  Workbench_ListDirectory = 'workbench:list-directory',
  Workbench_ReadFile = 'workbench:read-file',
  Workbench_IndexProject = 'workbench:index-project',
  Workbench_StartProjectAiIndex = 'workbench:start-project-ai-index',
  Workbench_GetProjectAiIndexStatus = 'workbench:get-project-ai-index-status',
  Workbench_ProjectAiIndexStatusChanged = 'workbench:project-ai-index-status-changed',
  Workbench_GetProjectAiRules = 'workbench:get-project-ai-rules',
  Workbench_GetCodeGraph = 'workbench:get-code-graph',
  Workbench_SaveFile = 'workbench:save-file',
  Workbench_SaveFileSync = 'workbench:save-file-sync',
  Workbench_CreateEntry = 'workbench:create-entry',
  Workbench_RenameEntry = 'workbench:rename-entry',
  Workbench_MoveEntry = 'workbench:move-entry',
  Workbench_DeleteEntry = 'workbench:delete-entry',
  Workbench_RestoreDeletedEntry = 'workbench:restore-deleted-entry',
  Workbench_SearchEntries = 'workbench:search-entries',
  Workbench_SearchContent = 'workbench:search-content',
  Workbench_ResolveLanguageService = 'workbench:resolve-language-service',
  Workbench_GetLanguageServiceDefinition = 'workbench:get-language-service-definition',
  Workbench_GetLanguageServiceCompletions = 'workbench:get-language-service-completions',
  Workbench_GetLanguageServiceDiagnostics = 'workbench:get-language-service-diagnostics',
  Workbench_GetLanguageServiceRename = 'workbench:get-language-service-rename',
  Workbench_GetLanguageServiceHover = 'workbench:get-language-service-hover',
  Workbench_GetLanguageServiceReferences = 'workbench:get-language-service-references',
  Workbench_GetLanguageServiceSignatureHelp = 'workbench:get-language-service-signature-help',
  Workbench_GetLanguageServiceFormat = 'workbench:get-language-service-format',
  Workbench_GetLanguageServiceDocumentSymbols = 'workbench:get-language-service-document-symbols',
  Workbench_GetLanguageServiceDocumentHighlights = 'workbench:get-language-service-document-highlights',
  Workbench_RunCommand = 'workbench:run-command',
  Workbench_RunCommandOutput = 'workbench:run-command-output',
  Workbench_StartTerminalSession = 'workbench:start-terminal-session',
  Workbench_WriteTerminalInput = 'workbench:write-terminal-input',
  Workbench_StopTerminalSession = 'workbench:stop-terminal-session',
  Workbench_TerminalOutput = 'workbench:terminal-output',
  Workbench_ReportAgentWorkspaceSignals = 'workbench:report-agent-workspace-signals',
  Workbench_GetInlineCompletion = 'workbench:get-inline-completion',
  Workbench_ListLocalHistory = 'workbench:list-local-history',
  Workbench_ReadLocalHistorySnapshot = 'workbench:read-local-history-snapshot',
  Workbench_ListLanguageGrammars = 'workbench:list-language-grammars',
  Workbench_InstallLanguageGrammar = 'workbench:install-language-grammar',
  Workbench_LanguageGrammarsChanged = 'workbench:language-grammars-changed',

  // Models
  Model_ListProviderModels = 'model:list-provider-models',
  Model_ValidateProviderRuntime = 'model:validate-provider-runtime',

  // System
  System_GetOverview = 'system:get-overview',
  System_ListAppResourcePlugins = 'system:list-app-resource-plugins',
  System_InstallAppResourcePlugin = 'system:install-app-resource-plugin',
  System_SetAppResourcePluginEnabled = 'system:set-app-resource-plugin-enabled',
  System_AppResourcePluginsChanged = 'system:app-resource-plugins-changed',
  System_ListCliConnectors = 'system:list-cli-connectors',
  System_InstallCliConnector = 'system:install-cli-connector',
  System_CliConnectorsChanged = 'system:cli-connectors-changed',
  System_ListDefaultEditors = 'system:list-default-editors',
  System_GetBrowserWorkspaceArtifacts = 'system:get-browser-workspace-artifacts',
  System_GetBrowserRecipeSkeletonPreview = 'system:get-browser-recipe-skeleton-preview',
  System_SaveBrowserRecipeStepFromSelection = 'system:save-browser-recipe-step-from-selection',
  System_AttachBrowserPage = 'system:attach-browser-page',
  System_LaunchExternalBrowserPage = 'system:launch-external-browser-page',
  System_DetachBrowserPage = 'system:detach-browser-page',
  System_NavigateBrowserPage = 'system:navigate-browser-page',
  System_EnterBrowserSite = 'system:enter-browser-site',
  System_BrowserSiteChanged = 'system:browser-site-changed',
  System_WorkspaceRootsChanged = 'system:workspace-roots-changed',
  System_WorkspaceFilesChanged = 'system:workspace-files-changed',
  System_CaptureBrowserPageScreenshot = 'system:capture-browser-page-screenshot',
  System_LeaveBrowserSite = 'system:leave-browser-site',
  System_GetDevelopmentWorkspaceRoot = 'system:get-development-workspace-root',
  System_CaptureWindow = 'system:capture-window',
  System_RelaunchApp = 'system:relaunch-app',
  System_OpenMicrophoneSettings = 'system:open-microphone-settings',
  System_RequestNotificationPermission = 'system:request-notification-permission',
  System_GetScreenRecordingPermissionStatus = 'system:get-screen-recording-permission-status',
  System_RequestScreenRecordingPermission = 'system:request-screen-recording-permission',
  System_GetAccessibilityPermissionStatus = 'system:get-accessibility-permission-status',
  System_RequestAccessibilityPermission = 'system:request-accessibility-permission',
  System_ReadLocalAttachmentFile = 'system:read-local-attachment-file',
  System_WriteLocalAttachmentFile = 'system:write-local-attachment-file',
  System_OpenPath = 'system:open-path',
  System_RevealPath = 'system:reveal-path',
  System_GetFileChangePreview = 'system:get-file-change-preview',
  System_RollbackFileChange = 'system:rollback-file-change',
  System_RestoreFileChange = 'system:restore-file-change',
  System_CaptureWorkspaceCheckpoint = 'system:capture-workspace-checkpoint',
  System_RestoreWorkspaceCheckpoint = 'system:restore-workspace-checkpoint',
  System_DiffWorkspaceCheckpoint = 'system:diff-workspace-checkpoint',
  System_DeleteWorkspaceCheckpoint = 'system:delete-workspace-checkpoint',
  System_RefreshShellEnvironment = 'system:refresh-shell-environment',
  System_InstallTool = 'system:install-tool',
  System_PickDirectory = 'system:pick-directory',
  System_RescanProjectDiscovery = 'system:rescan-project-discovery',
  System_DeleteSession = 'system:delete-session',
  System_ListBackgroundTasks = 'system:list-background-tasks',
  System_ListAllBackgroundTasks = 'system:list-all-background-tasks',
  System_BackgroundTasksChanged = 'system:background-tasks-changed',
  System_TerminateBackgroundTask = 'system:terminate-background-task',
  System_TerminateSessionBackgroundTasks = 'system:terminate-session-background-tasks',
  System_AddWorkspaceRoot = 'system:add-workspace-root',
  System_RemoveWorkspaceRoot = 'system:remove-workspace-root',
  System_SetActiveWorkspaceRoot = 'system:set-active-workspace-root',
  System_SetSystemWorkspaceActive = 'system:set-system-workspace-active',
  System_GetWorkspaceGitSummary = 'system:get-workspace-git-summary',
  System_GetWorkspaceGitSummaryAtPath = 'system:get-workspace-git-summary-at-path',
  System_GetWorkspaceGitSummaries = 'system:get-workspace-git-summaries',
  System_GetWorkspaceGitLineStats = 'system:get-workspace-git-line-stats',
  System_GetWorkspaceGitDiff = 'system:get-workspace-git-diff',
  System_GetWorkspaceGitFileAtCommit = 'system:get-workspace-git-file-at-commit',
  System_GetWorkspaceGitLog = 'system:get-workspace-git-log',
  System_GenerateWorkspaceGitCommitMessage = 'system:generate-workspace-git-commit-message',
  System_CommitWorkspaceGitChanges = 'system:commit-workspace-git-changes',
  System_PerformWorkspaceGitFileAction = 'system:perform-workspace-git-file-action',
  System_InitializeWorkspaceGitRepository = 'system:initialize-workspace-git-repository',
  System_CreateWorkspaceGitBranch = 'system:create-workspace-git-branch',
  System_SwitchWorkspaceGitBranch = 'system:switch-workspace-git-branch',
  System_PerformWorkspaceGitAction = 'system:perform-workspace-git-action',
}

const KnownIpcChannelValues = Object.values(IpcChannel)

/** 运行时 IPC 白名单必须从规范通道枚举派生，避免 preload 和 main 各自维护字符串集合。 */
export const KnownIpcChannels = KnownIpcChannelValues as readonly IpcChannel[]
export const KnownIpcChannelSet: ReadonlySet<string> = new Set(KnownIpcChannelValues)

export function isKnownIpcChannel(channel: string): channel is IpcChannel {
  return KnownIpcChannelSet.has(channel)
}
