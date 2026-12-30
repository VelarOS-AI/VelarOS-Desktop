export enum IpcChannel {
  // App
  App_GetUpdateState = 'app:get-update-state',
  App_SetUpdateChannel = 'app:set-update-channel',
  App_CheckForUpdates = 'app:check-for-updates',
  App_DownloadUpdate = 'app:download-update',
  App_PauseUpdate = 'app:pause-update',
  App_RestartToUpdate = 'app:restart-to-update',
  App_ReloadWindowIgnoringCache = 'app:reload-window-ignoring-cache',
  App_FocusCommandConsoleWindow = 'app:focus-command-console-window',
  App_UpdateStateChanged = 'app:update-state-changed',

  // VelarOS 账户
  Account_SignIn = 'account:sign-in',
  Account_SignInGoogle = 'account:sign-in-google',
  Account_SignOut = 'account:sign-out',
  Account_GetSnapshot = 'account:get-snapshot',
  Account_GetRewards = 'account:get-rewards',
  Account_GetPublicModelCostCatalog = 'account:get-public-model-cost-catalog',
  Account_UpdateManagedModelSelection = 'account:update-managed-model-selection',
  Account_SubmitFeedback = 'account:submit-feedback',
  Account_OpenWebsitePage = 'account:open-website-page',
  Account_OpenAccountPage = 'account:open-account-page',
  Account_SessionInvalidated = 'account:session-invalidated',
  Account_SnapshotChanged = 'account:snapshot-changed',

  // Chat
  Chat_Send = 'chat:send',
  Chat_StreamEvent = 'chat:stream-event',
  Chat_HookSendTask = 'chat:hook-send-task',
  Chat_HookFocusSession = 'chat:hook-focus-session',
  Chat_HookBridgeReady = 'chat:hook-bridge-ready',
  Chat_HookBridgePing = 'chat:hook-bridge-ping',
  Chat_HookBridgePong = 'chat:hook-bridge-pong',
  Chat_HookTaskFailed = 'chat:hook-task-failed',
  Chat_HookProvideGuidance = 'chat:hook-provide-guidance',
  Onboarding_GuideCommand = 'onboarding:guide-command',
  Onboarding_GuideResult = 'onboarding:guide-result',
  Chat_Abort = 'chat:abort',
  Chat_GenerateSuggestions = 'chat:generate-suggestions',
  Chat_GetStreamSnapshots = 'chat:get-stream-snapshots',
  /** 异步保存单个 session 完整状态到磁盘文件。 */
  Chat_SaveSessionState = 'chat:save-session-state',
  /** 删除单个成员 session 的聊天磁盘状态。 */
  Chat_DeleteSessionState = 'chat:delete-session-state',
  /** 读取单个成员 session 的磁盘存档目录，用于复制深度链接。 */
  Chat_GetSessionStoragePath = 'chat:get-session-storage-path',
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
  Chat_ForkSession = 'chat:fork-session',
  Chat_LoadOlderMessages = 'chat:load-older-messages',
  /** 按需加载子 Agent 执行线程详情。 */
  Chat_LoadWorkerThreadDetail = 'chat:load-worker-thread-detail',
  /** 改动卡的逐行补丁按需读取：补丁不进会话历史。 */
  Chat_LoadRunChangesPatch = 'chat:load-run-changes-patch',
  /** 列出当前工作区中由模型维护的受保护长期指令。 */
  Chat_ListWorkingNotes = 'chat:list-working-notes',
  Chat_ReadWorkingNote = 'chat:read-working-note',
  Chat_GetReview = 'chat:get-review',
  Chat_AnswerReview = 'chat:answer-review',
  Chat_ReviewChanged = 'chat:review-changed',
  Chat_WorkingNotesChanged = 'chat:working-notes-changed',
  /** 用户侧更新目标生命周期状态。 */
  Chat_UpdateGoalLifecycle = 'chat:update-goal-lifecycle',
  /** 读取当前目标生命周期状态，包括 completed/blocked 终态。 */
  Chat_GetGoalLifecycle = 'chat:get-goal-lifecycle',
  /** 调试面板读一个会话（或它的支线）的模型回合追踪。 */
  Chat_GetDebugTrace = 'chat:get-debug-trace',
  // Execution
  Execution_ProvideGuidance = 'execution:provide-guidance',
  Execution_AnswerInteraction = 'execution:answer-interaction',
  Execution_HasPendingInteraction = 'execution:has-pending-interaction',

  // Config
  Config_Get = 'config:get',
  Config_Set = 'config:set',
  Config_RevealFile = 'config:reveal-file',
  Config_GetWebSearchSettings = 'config:getWebSearchSettings',
  Config_UpdateWebSearchSettings = 'config:updateWebSearchSettings',
  /**
   * 主进程侧改了配置后的失效通知（renderer 收到即重读）。
   *
   * 存在的理由：renderer 只在挂载时 hydrate 一次，之后每次设置写入都用**手上那份**整块回写。
   * 主进程绕开 renderer 改了配置（hook 控制面 `config_op patch`）而不通知，下一次任意设置写入
   * 就会用陈旧快照把补丁覆盖回去——补丁静默回滚，且没有任何报错。
   */
  Config_ChangedExternally = 'config:changed-externally',

  // 能力与原生权限
  Features_List = 'features:list',
  Features_RefreshDistributions = 'features:refresh-distributions',
  Features_GetInstallProgress = 'features:get-install-progress',
  Features_InstallProgress = 'features:install-progress',
  Features_SetEnabled = 'features:set-enabled',
  Features_ReadInstructions = 'features:read-instructions',
  Features_InvokeAction = 'features:invoke-action',
  Features_Export = 'features:export',
  Features_Install = 'features:install',
  Features_SetDownloadPaused = 'features:set-download-paused',
  Features_CancelInstall = 'features:cancel-install',
  Features_Remove = 'features:remove',
  Features_Changed = 'features:changed',

  // 本机应用授权
  PublicApi_List = 'public-api:list',
  PublicApi_Issue = 'public-api:issue',
  PublicApi_SetScopes = 'public-api:set-scopes',
  PublicApi_Revoke = 'public-api:revoke',
  System_ListCapabilityPermissions = 'system:list-capability-permissions',
  System_RequestCapabilityPermission = 'system:request-capability-permission',

  // 人员管理
  People_List = 'people:list',
  People_ListTemplates = 'people:list-templates',
  People_ListImportedTemplates = 'people:list-imported-templates',
  People_ImportTemplate = 'people:import-template',
  People_Create = 'people:create',
  People_Skills = 'people:skills',
  People_Clone = 'people:clone',
  People_Update = 'people:update',
  People_Delete = 'people:delete',
  People_Changed = 'people:changed',

  // 长期记忆
  Memory_ListEntries = 'memory:list-entries',
  Memory_RemoveEntry = 'memory:remove-entry',
  Memory_VerifyApiKey = 'memory:verify-api-key',

  // Desktop 聊天页项目侧栏
  Project_ListDirectory = 'project:list-directory',
  Project_ListRecent = 'project:list-recent',
  Project_ReadFile = 'project:read-file',
  Project_WriteFile = 'project:write-file',
  Project_SetFileWatch = 'project:set-file-watch',
  Project_SearchEntries = 'project:search-entries',
  Project_SearchContent = 'project:search-content',

  // Models
  Model_ListProviderModels = 'model:list-provider-models',
  Model_ValidateProviderRuntime = 'model:validate-provider-runtime',

  // Desktop aggregate
  Desktop_GetSpaceOverview = 'desktop:get-space-overview',

  // Browser
  Browser_ToggleSessionWindow = 'browser:toggle-session-window',
  Browser_ShowPanelWindow = 'browser:show-panel-window',
  Browser_GetSessionState = 'browser:get-session-state',
  Browser_OpenHome = 'browser:open-home',
  Browser_SetViewport = 'browser:set-viewport',
  Browser_SetPageZoom = 'browser:set-page-zoom',
  Browser_CapturePageScreenshot = 'browser:capture-page-screenshot',
  Browser_ManageUserScripts = 'browser:manage-user-scripts',
  Browser_GetWorkspaceArtifacts = 'browser:get-workspace-artifacts',
  Browser_ReadWorkspaceFile = 'browser:read-workspace-file',
  Browser_NavigatePage = 'browser:navigate-page',
  Browser_EnterSite = 'browser:enter-site',
  Browser_SiteChanged = 'browser:site-changed',
  Browser_PageCaptureFreeze = 'browser:page-capture-freeze',
  Browser_PageCaptureFrozen = 'browser:page-capture-frozen',
  Project_RootsChanged = 'project:roots-changed',
  Project_FilesChanged = 'project:files-changed',

  // System
  System_RequestNotificationPermission = 'system:request-notification-permission',
  System_ReadLocalAttachmentFile = 'system:read-local-attachment-file',
  System_OpenPath = 'system:open-path',
  System_RevealPath = 'system:reveal-path',
  System_PickDirectory = 'system:pick-directory',
  System_DeleteSession = 'system:delete-session',
  ScheduledTasks_List = 'scheduled-tasks:list',
  ScheduledTasks_Command = 'scheduled-tasks:command',
  ScheduledTasks_Changed = 'scheduled-tasks:changed',
  System_ListBackgroundTasks = 'system:list-background-tasks',
  System_BackgroundTasksChanged = 'system:background-tasks-changed',
  System_TerminateBackgroundTask = 'system:terminate-background-task',
  System_TerminateSessionBackgroundTasks = 'system:terminate-session-background-tasks',
  // 命令台：带控制台的后台任务（起命令、按游标读输出、推新输出、写输入、中断、改终端尺寸）
  System_StartConsoleCommand = 'system:start-console-command',
  System_ReadConsoleOutput = 'system:read-console-output',
  System_ConsoleOutput = 'system:console-output',
  System_WriteConsoleInput = 'system:write-console-input',
  System_InterruptConsole = 'system:interrupt-console',
  System_ResizeConsole = 'system:resize-console',
  Project_AddRoot = 'project:add-root',
  Project_RemoveRoot = 'project:remove-root',
  Project_SetActiveRoot = 'project:set-active-root',
  Project_GetGitStatus = 'project:get-git-status',
}

const KnownIpcChannelValues = Object.values(IpcChannel)

/** 运行时 IPC 白名单必须从规范通道枚举派生，避免 preload 和 main 各自维护字符串集合。 */
const KnownIpcChannelSet: ReadonlySet<string> = new Set(KnownIpcChannelValues)

export function isKnownIpcChannel(channel: string): channel is IpcChannel {
  return KnownIpcChannelSet.has(channel)
}
