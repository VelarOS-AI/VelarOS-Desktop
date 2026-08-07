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
  // 代跑 CLI 自己的登录命令（打开浏览器走 OAuth），回一份新探针报告。凭据不经过这条通道。
  AgentEngine_Login = 'agent-engine:login',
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
  /** 列出当前工作区中由模型维护的受保护长期指令。 */
  Chat_ListActiveDirectives = 'chat:list-active-directives',
  /** 用户从当前工作区保护区移除指定长期指令。 */
  Chat_ArchiveActiveDirective = 'chat:archive-active-directive',
  /** 当前工作区受保护长期指令已变更。 */
  Chat_ActiveDirectivesChanged = 'chat:active-directives-changed',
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

  // 记忆（分层装配的只读诊断面 + 三个按后端能力才亮的动作）。
  //
  // 通道名一律 `memory:*` 而不是 `memory-tree:*`：出厂权威层是文件记忆，把某一档的名字钉进
  // 通道名会让「换后端」变成「改协议」。树档专属的读数（概念/经历/关系/树节点）仍从
  // `Memory_GetTreeDiagnostics` 来，但它只在树档在跑时才被界面读。
  Memory_GetStoreOverview = 'memory:get-store-overview',
  Memory_GetTreeDiagnostics = 'memory:get-tree-diagnostics',
  Memory_ConsolidateNow = 'memory:consolidate-now',
  Memory_RebuildDerivedIndexes = 'memory:rebuild-derived-indexes',
  /** 会话级排除（govern 动词）：把一整段对话从记忆里撤出。后端不支持时如实报错。 */
  Memory_ExcludeSession = 'memory:exclude-session',
  /** 读单条会话的「自动记忆」状态（全局开关 × 会话覆盖）。 */
  Memory_GetSessionCapture = 'memory:get-session-capture',
  /** 写单条会话的「自动记忆」覆盖；传 null 撤销覆盖、跟回全局。 */
  Memory_SetSessionCapture = 'memory:set-session-capture',

  // Tools
  Tool_GetOverview = 'tool:get-overview',

  // Desktop 聊天页项目侧栏（只读查看 + 聊天命令台）
  Project_ListDirectory = 'project:list-directory',
  Project_ReadFile = 'project:read-file',
  Project_SyncCodeGraph = 'project:sync-codegraph',
  Project_SearchEntries = 'project:search-entries',
  Project_SearchContent = 'project:search-content',
  Project_RunCommand = 'project:run-command',
  Project_CommandOutput = 'project:command-output',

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

  // Desktop aggregate
  Desktop_GetSpaceOverview = 'desktop:get-space-overview',

  // System
  System_ListMods = 'system:list-mods',
  System_SetModEnabled = 'system:set-mod-enabled',
  System_InstallModFromDirectory = 'system:install-mod-from-directory',
  System_UninstallMod = 'system:uninstall-mod',
  System_RollbackMod = 'system:rollback-mod',
  /** 撤销一个 mod 的一位 Ring 0 权限（授权的反向操作，同粒度）。 */
  System_RevokeModPermission = 'system:revoke-mod-permission',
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
  // Browser
  Browser_GetWorkspaceArtifacts = 'browser:get-workspace-artifacts',
  Browser_ManageUserScripts = 'browser:manage-user-scripts',
  Browser_ReadWorkspaceFile = 'browser:read-workspace-file',
  Browser_GetRecipeSkeletonPreview = 'browser:get-recipe-skeleton-preview',
  Browser_DryRunRecipe = 'browser:dry-run-recipe',
  Browser_SaveRecipeStepFromSelection = 'browser:save-recipe-step-from-selection',
  Browser_AttachPage = 'browser:attach-page',
  Browser_LaunchExternalPage = 'browser:launch-external-page',
  Browser_DetachPage = 'browser:detach-page',
  Browser_NavigatePage = 'browser:navigate-page',
  Browser_SetViewport = 'browser:set-viewport',
  Browser_EnterSite = 'browser:enter-site',
  Browser_SiteChanged = 'browser:site-changed',
  Browser_ViewportChanged = 'browser:viewport-changed',
  Project_RootsChanged = 'project:roots-changed',
  Project_FilesChanged = 'project:files-changed',
  Browser_CapturePageScreenshot = 'browser:capture-page-screenshot',
  Browser_LeaveSite = 'browser:leave-site',

  // Development
  Development_GetWorkspaceRoot = 'development:get-workspace-root',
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
  Project_GetFileChangePreview = 'project:get-file-change-preview',
  Project_RollbackFileChange = 'project:rollback-file-change',
  Project_RestoreFileChange = 'project:restore-file-change',
  Project_CaptureCheckpoint = 'project:capture-checkpoint',
  Project_RestoreCheckpoint = 'project:restore-checkpoint',
  Project_DiffCheckpoint = 'project:diff-checkpoint',
  Project_DeleteCheckpoint = 'project:delete-checkpoint',
  System_RefreshShellEnvironment = 'system:refresh-shell-environment',
  System_InstallTool = 'system:install-tool',
  System_PickDirectory = 'system:pick-directory',
  Project_CreateDirectory = 'project:create-directory',
  Project_RescanDiscovery = 'project:rescan-discovery',
  System_DeleteSession = 'system:delete-session',
  System_ListBackgroundTasks = 'system:list-background-tasks',
  System_ListAllBackgroundTasks = 'system:list-all-background-tasks',
  System_BackgroundTasksChanged = 'system:background-tasks-changed',
  System_TerminateBackgroundTask = 'system:terminate-background-task',
  System_TerminateSessionBackgroundTasks = 'system:terminate-session-background-tasks',
  Project_AddRoot = 'project:add-root',
  Project_RemoveRoot = 'project:remove-root',
  Project_SetActiveRoot = 'project:set-active-root',
  System_SetSystemWorkspaceActive = 'system:set-system-workspace-active',
  Project_GetGitSummary = 'project:get-git-summary',
  Project_GetGitSummaryAtPath = 'project:get-git-summary-at-path',
  Project_GetGitSummaries = 'project:get-git-summaries',
  Project_GetGitLineStats = 'project:get-git-line-stats',
  Project_GetGitDiff = 'project:get-git-diff',
  Project_GetGitFileAtCommit = 'project:get-git-file-at-commit',
  Project_GetGitLog = 'project:get-git-log',
  Project_GenerateGitCommitMessage = 'project:generate-git-commit-message',
  Project_CommitGitChanges = 'project:commit-git-changes',
  Project_PerformGitFileAction = 'project:perform-git-file-action',
  Project_InitializeGitRepository = 'project:initialize-git-repository',
  Project_CreateGitBranch = 'project:create-git-branch',
  Project_SwitchGitBranch = 'project:switch-git-branch',
  Project_PerformGitRemoteAction = 'project:perform-git-remote-action',
}

const KnownIpcChannelValues = Object.values(IpcChannel)

/** 运行时 IPC 白名单必须从规范通道枚举派生，避免 preload 和 main 各自维护字符串集合。 */
export const KnownIpcChannelSet: ReadonlySet<string> = new Set(KnownIpcChannelValues)

export function isKnownIpcChannel(channel: string): channel is IpcChannel {
  return KnownIpcChannelSet.has(channel)
}
