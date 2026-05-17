export enum IpcChannel {
  // App
  App_GetVersion = 'app:get-version',
  App_OpenChatWindow = 'app:open-chat-window',
  App_OpenWorkbenchWindow = 'app:open-workbench-window',
  App_GetLightOpenFiles = 'app:get-light-open-files',
  App_LightOpenFile = 'app:light-open-file',

  // Chat
  Chat_Send = 'chat:send',
  Chat_StreamDelta = 'chat:stream-delta',
  Chat_StreamEvent = 'chat:stream-event',
  Chat_Abort = 'chat:abort',
  Chat_CompactContext = 'chat:compact-context',
  Chat_GetStreamSnapshots = 'chat:get-stream-snapshots',
  Chat_PersistSessionWorkspacePayloads = 'chat:persist-session-workspace-payloads',
  Chat_PersistSessionWorkspacePayloadsSync = 'chat:persist-session-workspace-payloads-sync',
  Chat_LoadSessionWorkspacePayloads = 'chat:load-session-workspace-payloads',
  Chat_GetContextRetrievalIndexDiagnostics = 'chat:get-context-retrieval-index-diagnostics',
  /** 异步保存单个 session 完整状态到磁盘文件。 */
  Chat_SaveSessionState = 'chat:save-session-state',
  /** 同步保存（beforeunload 专用），主进程用 writeFileSync 阻塞写入后才返回。 */
  Chat_SaveSessionStateSync = 'chat:save-session-state-sync',
  /** 启动时批量加载所有 session 完整状态。 */
  Chat_LoadAllSessionStates = 'chat:load-all-session-states',
  /** 启动后按需加载某个 session 的较老消息（向上翻页）。 */
  Chat_LoadOlderMessages = 'chat:load-older-messages',
  /** 列出不会随历史压缩丢失的活跃上下文。 */
  Chat_ListActiveContext = 'chat:list-active-context',
  /** 生成 ActiveContextStore 治理建议。 */
  Chat_AssessActiveContextGovernance = 'chat:assess-active-context-governance',
  /** 对 ActiveContextStore 治理建议做接受、拒绝或忽略决策。 */
  Chat_ApplyActiveContextGovernance = 'chat:apply-active-context-governance',
  /** 归档活跃上下文，后续不再注入模型。 */
  Chat_ArchiveActiveContext = 'chat:archive-active-context',

  // Execution
  Execution_ProvideInput = 'execution:provide-input',
  Execution_ResolveConfirmation = 'execution:resolve-confirmation',

  // Self Iteration
  SelfIteration_CreateRun = 'self-iteration:create-run',
  SelfIteration_GetSnapshot = 'self-iteration:get-snapshot',
  SelfIteration_AppendEvent = 'self-iteration:append-event',
  SelfIteration_UpdateRun = 'self-iteration:update-run',
  SelfIteration_StartTarget = 'self-iteration:start-target',
  SelfIteration_StopTarget = 'self-iteration:stop-target',
  SelfIteration_GetTargetState = 'self-iteration:get-target-state',
  SelfIteration_DiagnoseTarget = 'self-iteration:diagnose-target',
  SelfIteration_InspectTarget = 'self-iteration:inspect-target',
  SelfIteration_ChatWithTarget = 'self-iteration:chat-with-target',
  SelfIteration_PromoteTarget = 'self-iteration:promote-target',
  SelfIteration_InitSessionBranch = 'self-iteration:init-session-branch',
  SelfIteration_GetTargetWorktreeHasPendingChanges = 'self-iteration:get-target-worktree-has-pending-changes',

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
  Workbench_GetProjectAiRules = 'workbench:get-project-ai-rules',
  Workbench_SaveFile = 'workbench:save-file',
  Workbench_SaveFileSync = 'workbench:save-file-sync',
  Workbench_CreateEntry = 'workbench:create-entry',
  Workbench_RenameEntry = 'workbench:rename-entry',
  Workbench_MoveEntry = 'workbench:move-entry',
  Workbench_DeleteEntry = 'workbench:delete-entry',
  Workbench_SearchEntries = 'workbench:search-entries',
  Workbench_ResolveLanguageService = 'workbench:resolve-language-service',
  Workbench_GetLanguageServiceDefinition = 'workbench:get-language-service-definition',
  Workbench_GetLanguageServiceCompletions = 'workbench:get-language-service-completions',
  Workbench_GetLanguageServiceDiagnostics = 'workbench:get-language-service-diagnostics',
  Workbench_GetLanguageServiceRename = 'workbench:get-language-service-rename',
  Workbench_RunCommand = 'workbench:run-command',
  Workbench_RunCommandOutput = 'workbench:run-command-output',
  Workbench_StartTerminalSession = 'workbench:start-terminal-session',
  Workbench_WriteTerminalInput = 'workbench:write-terminal-input',
  Workbench_StopTerminalSession = 'workbench:stop-terminal-session',
  Workbench_TerminalOutput = 'workbench:terminal-output',
  Workbench_ReportAgentWorkspaceSignals = 'workbench:report-agent-workspace-signals',

  // Models
  Model_ListProviderModels = 'model:list-provider-models',
  Model_ValidateProviderRuntime = 'model:validate-provider-runtime',

  // System
  System_GetOverview = 'system:get-overview',
  System_ListDefaultEditors = 'system:list-default-editors',
  System_GetBrowserWorkspaceArtifacts = 'system:get-browser-workspace-artifacts',
  System_GetBrowserRecipeSkeletonPreview = 'system:get-browser-recipe-skeleton-preview',
  System_AttachBrowserPage = 'system:attach-browser-page',
  System_DetachBrowserPage = 'system:detach-browser-page',
  System_NavigateBrowserPage = 'system:navigate-browser-page',
  System_EnterBrowserSite = 'system:enter-browser-site',
  System_BrowserSiteChanged = 'system:browser-site-changed',
  System_CaptureBrowserPageScreenshot = 'system:capture-browser-page-screenshot',
  System_LeaveBrowserSite = 'system:leave-browser-site',
  System_GetDevelopmentWorkspaceRoot = 'system:get-development-workspace-root',
  System_CaptureWindow = 'system:capture-window',
  System_RelaunchApp = 'system:relaunch-app',
  System_OpenMicrophoneSettings = 'system:open-microphone-settings',
  System_ReadLocalAttachmentFile = 'system:read-local-attachment-file',
  System_OpenPath = 'system:open-path',
  System_RevealPath = 'system:reveal-path',
  System_GetFileChangePreview = 'system:get-file-change-preview',
  System_RollbackFileChange = 'system:rollback-file-change',
  System_RestoreFileChange = 'system:restore-file-change',
  System_RefreshShellEnvironment = 'system:refresh-shell-environment',
  System_InstallTool = 'system:install-tool',
  System_PickDirectory = 'system:pick-directory',
  System_RescanProjectDiscovery = 'system:rescan-project-discovery',
  System_DeleteSession = 'system:delete-session',
  System_GetWorktreeStatus = 'system:get-worktree-status',
  System_DeleteWorktree = 'system:delete-worktree',
  System_AddWorkspaceRoot = 'system:add-workspace-root',
  System_RemoveWorkspaceRoot = 'system:remove-workspace-root',
  System_SetActiveWorkspaceRoot = 'system:set-active-workspace-root',
  System_GetWorkspaceGitSummary = 'system:get-workspace-git-summary',
  System_GetWorkspaceGitSummaryAtPath = 'system:get-workspace-git-summary-at-path',
  System_GetWorkspaceGitSummaries = 'system:get-workspace-git-summaries',
  System_GetWorkspaceGitDiff = 'system:get-workspace-git-diff',
  System_GetWorkspaceGitLog = 'system:get-workspace-git-log',
  System_GenerateWorkspaceGitCommitMessage = 'system:generate-workspace-git-commit-message',
  System_CommitWorkspaceGitChanges = 'system:commit-workspace-git-changes',
  System_PerformWorkspaceGitFileAction = 'system:perform-workspace-git-file-action',
  System_CreateWorkspaceGitBranch = 'system:create-workspace-git-branch',
  System_SwitchWorkspaceGitBranch = 'system:switch-workspace-git-branch',
  System_PerformWorkspaceGitAction = 'system:perform-workspace-git-action',
}
