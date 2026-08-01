export enum IpcChannel {
  // App
  App_GetVersion = 'app:get-version',
  App_GetUpdateState = 'app:get-update-state',
  App_CheckForUpdates = 'app:check-for-updates',
  App_DownloadUpdate = 'app:download-update',
  App_RestartToUpdate = 'app:restart-to-update',
  App_ReloadWindowIgnoringCache = 'app:reload-window-ignoring-cache',
  App_OpenChatWindow = 'app:open-chat-window',
  App_OpenSettingsWindow = 'app:open-settings-window',
  App_ToggleBrowserPreviewWindow = 'app:toggle-browser-preview-window',
  App_GetBrowserPreviewWindows = 'app:get-browser-preview-windows',
  App_CloseBrowserPreviewWindow = 'app:close-browser-preview-window',
  App_SetBrowserPreviewAspectRatio = 'app:set-browser-preview-aspect-ratio',
  App_ActivateBrowserPreviewWindow = 'app:activate-browser-preview-window',
  App_MoveBrowserPreviewWindow = 'app:move-browser-preview-window',
  App_BrowserPreviewWindowsChanged = 'app:browser-preview-windows-changed',
  App_BackendLogNotification = 'app:backend-log-notification',
  App_UpdateStateChanged = 'app:update-state-changed',

  // VelarOS 账户
  Account_SignIn = 'account:sign-in',
  Account_SignInGoogle = 'account:sign-in-google',
  Account_SignOut = 'account:sign-out',
  Account_GetSnapshot = 'account:get-snapshot',
  Account_GetBenefits = 'account:get-benefits',
  Account_GetModelPricing = 'account:get-model-pricing',
  Account_GetModelBilling = 'account:get-model-billing',
  Account_UpdateManagedModelTier = 'account:update-managed-model-tier',
  Account_RedeemCode = 'account:redeem-code',
  Account_SubmitFeedback = 'account:submit-feedback',
  Account_AskSupport = 'account:ask-support',
  Account_OpenWebsitePage = 'account:open-website-page',
  Account_OpenAccountPage = 'account:open-account-page',
  Account_SessionInvalidated = 'account:session-invalidated',

  // 外部 Agent 引擎（不要使用已归浏览器扩展桥占用的 ExternalAgent 前缀）
  AgentEngine_Probe = 'agent-engine:probe',
  // 静态能力声明（同步、纯数据）与运行态模型目录（可能起进程）刻意分成两条：
  // 输入区首帧不能等一次 CLI spawn。
  AgentEngine_ReadComposerCapabilities = 'agent-engine:read-composer-capabilities',
  AgentEngine_ListModels = 'agent-engine:list-models',

  // Chat
  Chat_Send = 'chat:send',
  Chat_StreamDelta = 'chat:stream-delta',
  Chat_StreamEvent = 'chat:stream-event',
  Chat_HookSendTask = 'chat:hook-send-task',
  Chat_HookFocusSession = 'chat:hook-focus-session',
  Chat_HookBridgeReady = 'chat:hook-bridge-ready',
  Chat_HookBridgePing = 'chat:hook-bridge-ping',
  Chat_HookBridgePong = 'chat:hook-bridge-pong',
  Chat_HookProvideGuidance = 'chat:hook-provide-guidance',
  Chat_HookResolveConfirmation = 'chat:hook-resolve-confirmation',
  Chat_HookArmHandoff = 'chat:hook-arm-handoff',
  Chat_HookResolveHandoff = 'chat:hook-resolve-handoff',
  App_OpenPetWindow = 'app:open-pet-window',
  Pet_SetAuthenticationReady = 'pet:set-authentication-ready',
  Pet_Dismiss = 'pet:dismiss',
  Pet_OpenContextMenu = 'pet:open-context-menu',
  Pet_GetState = 'pet:get-state',
  Pet_SetExpanded = 'pet:set-expanded',
  Pet_Move = 'pet:move',
  Pet_SetMousePassthrough = 'pet:set-mouse-passthrough',
  Pet_Chat = 'pet:chat',
  Pet_ChatReply = 'pet:chat-reply',
  Pet_ShowVoiceGuideFeature = 'pet:show-voice-guide-feature',
  Pet_ControlOnboardingTour = 'pet:control-onboarding-tour',
  Pet_GetOnboardingTourContext = 'pet:get-onboarding-tour-context',
  Onboarding_GuideCommand = 'onboarding:guide-command',
  Onboarding_GuideResult = 'onboarding:guide-result',
  Onboarding_VoiceGuideFeature = 'onboarding:voice-guide-feature',
  Onboarding_VoiceTourCommand = 'onboarding:voice-tour-command',
  Onboarding_SetVoiceTourContext = 'onboarding:set-voice-tour-context',
  Chat_Abort = 'chat:abort',
  Chat_TranslateThinking = 'chat:translate-thinking',
  Chat_SummarizeForHandoff = 'chat:summarize-for-handoff',
  Chat_GenerateSuggestions = 'chat:generate-suggestions',
  Chat_TurnContextPeek = 'chat:turn-context-peek',
  Chat_TurnContextChanged = 'chat:turn-context-changed',
  Chat_FlaggedTaskList = 'chat:flagged-task-list',
  Chat_FlaggedTaskListByRoot = 'chat:flagged-task-list-by-root',
  Chat_FlaggedTaskDetail = 'chat:flagged-task-detail',
  Chat_FlaggedTaskAccept = 'chat:flagged-task-accept',
  Chat_FlaggedTaskAcceptMany = 'chat:flagged-task-accept-many',
  Chat_FlaggedTaskDismiss = 'chat:flagged-task-dismiss',
  Chat_FlaggedTaskChanged = 'chat:flagged-task-changed',
  Chat_GetStreamSnapshots = 'chat:get-stream-snapshots',
  Chat_PersistSessionWorkspacePayloads = 'chat:persist-session-workspace-payloads',
  Chat_PersistSessionWorkspacePayloadsSync = 'chat:persist-session-workspace-payloads-sync',
  Chat_LoadSessionWorkspacePayloads = 'chat:load-session-workspace-payloads',
  Chat_GetContextRetrievalIndexDiagnostics = 'chat:get-context-retrieval-index-diagnostics',
  Chat_StartBrowserPreviewStream = 'chat:start-browser-preview-stream',
  Chat_StopBrowserPreviewStream = 'chat:stop-browser-preview-stream',
  Chat_BrowserPreviewEvent = 'chat:browser-preview-event',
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

  // External web Agent bridge (local extension transport)
  ExternalAgent_GetStatus = 'external-agent:get-status',
  ExternalAgent_StartPairing = 'external-agent:start-pairing',
  ExternalAgent_Disconnect = 'external-agent:disconnect',
  ExternalAgent_BridgeEvent = 'external-agent:bridge-event',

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
  Skill_UninstallFromMarket = 'skill:uninstall-from-market',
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
  CustomAgent_UninstallFromMarket = 'custom-agent:uninstall-from-market',
  CustomAgent_Changed = 'custom-agent:changed',
  CustomAgent_MarketChanged = 'custom-agent:market-changed',

  // Config
  Config_Get = 'config:get',
  Config_Set = 'config:set',
  // mod 设置值分片（`mods.<modId>.*`）：整读一次、按 mod 分片写，
  // 免得两个 mod 的写入互相覆盖（chat/system 那种整块替换在这里会丢别人的值）。
  Config_GetModSettings = 'config:get-mod-settings',
  Config_PatchModSettings = 'config:patch-mod-settings',
  /**
   * 主进程侧改了配置后的失效通知（renderer 收到即重读）。
   *
   * 存在的理由：renderer 只在挂载时 hydrate 一次，之后每次设置写入都用**手上那份**整块回写。
   * 主进程绕开 renderer 改了配置（hook 控制面 `config_op patch`）而不通知，下一次任意设置写入
   * 就会用陈旧快照把补丁覆盖回去——补丁静默回滚，且没有任何报错。
   */
  Config_ChangedExternally = 'config:changed-externally',

  // 哈基米 OpenAI Realtime 语音（长期 Key 只在主进程）
  RealtimeAudio_GetSettings = 'realtime-audio:get-settings',
  RealtimeAudio_UpdateSettings = 'realtime-audio:update-settings',
  RealtimeAudio_CreateClientSecret = 'realtime-audio:create-client-secret',
  RealtimeAudio_CreateWebRtcCall = 'realtime-audio:create-webrtc-call',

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

  // Memory Tree（第一版只开放设置治理，不开放记忆页面）
  MemoryTree_GetDiagnostics = 'memory-tree:get-diagnostics',
  MemoryTree_RunDreamNow = 'memory-tree:run-dream-now',

  // 记忆后端（分层装配的只读诊断面 + 派生索引手动重建）
  MemoryStore_GetOverview = 'memory-store:get-overview',
  MemoryStore_RebuildDerivedIndexes = 'memory-store:rebuild-derived-indexes',

  // Tools
  Tool_GetOverview = 'tool:get-overview',

  // Desktop 聊天页项目侧栏（只读查看 + 聊天命令台）
  Workspace_ProjectListDirectory = 'workspace:project-list-directory',
  Workspace_ProjectReadFile = 'workspace:project-read-file',
  Workspace_ProjectSyncCodeGraph = 'workspace:project-sync-codegraph',
  Workspace_ProjectSearchEntries = 'workspace:project-search-entries',
  Workspace_ProjectSearchContent = 'workspace:project-search-content',
  Workspace_ProjectRunCommand = 'workspace:project-run-command',
  Workspace_ProjectCommandOutput = 'workspace:project-command-output',

  // Models
  Model_ListProviderModels = 'model:list-provider-models',
  Model_ValidateProviderRuntime = 'model:validate-provider-runtime',

  // AI Game Engine
  Game_GetRuntimeState = 'game:get-runtime-state',
  Game_AttachRuntimePage = 'game:attach-runtime-page',
  Game_DetachRuntimePage = 'game:detach-runtime-page',
  Game_ReloadRuntimePage = 'game:reload-runtime-page',
  Game_RuntimeStateChanged = 'game:runtime-state-changed',
  Game_GetStageSnapshot = 'game:get-stage-snapshot',
  Game_RunRuntime = 'game:run-runtime',
  Game_StopRuntime = 'game:stop-runtime',
  Game_CaptureScreenshot = 'game:capture-screenshot',
  Game_ReadDebugSnapshot = 'game:read-debug-snapshot',
  Game_SetOverlayVisible = 'game:set-overlay-visible',

  // System
  System_GetOverview = 'system:get-overview',
  System_ListMods = 'system:list-mods',
  System_SetModEnabled = 'system:set-mod-enabled',
  System_InstallModFromDirectory = 'system:install-mod-from-directory',
  System_UninstallMod = 'system:uninstall-mod',
  System_RollbackMod = 'system:rollback-mod',
  /** 壳 UI 贡献的 `invoke-capability` 意图出口（唯一一条，必过 Ring 0 permission broker）。 */
  System_InvokeModCapability = 'system:invoke-mod-capability',
  System_ListAppResourcePlugins = 'system:list-app-resource-plugins',
  System_InstallAppResourcePlugin = 'system:install-app-resource-plugin',
  System_SetAppResourcePluginEnabled = 'system:set-app-resource-plugin-enabled',
  System_AppResourcePluginsChanged = 'system:app-resource-plugins-changed',
  System_ListCliConnectors = 'system:list-cli-connectors',
  System_InstallCliConnector = 'system:install-cli-connector',
  System_CliConnectorsChanged = 'system:cli-connectors-changed',
  System_ListDefaultEditors = 'system:list-default-editors',
  System_GetBrowserWorkspaceArtifacts = 'system:get-browser-workspace-artifacts',
  System_ManageBrowserUserScripts = 'system:manage-browser-user-scripts',
  System_ReadBrowserWorkspaceFile = 'system:read-browser-workspace-file',
  System_GetBrowserRecipeSkeletonPreview = 'system:get-browser-recipe-skeleton-preview',
  System_SaveBrowserRecipeStepFromSelection = 'system:save-browser-recipe-step-from-selection',
  System_AttachBrowserPage = 'system:attach-browser-page',
  System_LaunchExternalBrowserPage = 'system:launch-external-browser-page',
  System_DetachBrowserPage = 'system:detach-browser-page',
  System_NavigateBrowserPage = 'system:navigate-browser-page',
  System_SetBrowserViewport = 'system:set-browser-viewport',
  System_EnterBrowserSite = 'system:enter-browser-site',
  System_BrowserSiteChanged = 'system:browser-site-changed',
  System_BrowserViewportChanged = 'system:browser-viewport-changed',
  System_WorkspaceRootsChanged = 'system:workspace-roots-changed',
  System_WorkspaceFilesChanged = 'system:workspace-files-changed',
  System_CaptureBrowserPageScreenshot = 'system:capture-browser-page-screenshot',
  System_LeaveBrowserSite = 'system:leave-browser-site',
  System_GetDevelopmentWorkspaceRoot = 'system:get-development-workspace-root',
  System_CaptureWindow = 'system:capture-window',
  System_RelaunchApp = 'system:relaunch-app',
  System_OpenMicrophoneSettings = 'system:open-microphone-settings',
  System_GetMicrophonePermissionStatus = 'system:get-microphone-permission-status',
  System_RequestMicrophonePermission = 'system:request-microphone-permission',
  System_TranscribeLocalSpeech = 'system:transcribe-local-speech',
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
  System_CreateProjectDirectory = 'system:create-project-directory',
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
export const KnownIpcChannelSet: ReadonlySet<string> = new Set(KnownIpcChannelValues)

export function isKnownIpcChannel(channel: string): channel is IpcChannel {
  return KnownIpcChannelSet.has(channel)
}
