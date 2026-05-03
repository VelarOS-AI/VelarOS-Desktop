export enum IpcChannel {
  // App
  App_GetVersion = 'app:get-version',

  // Chat
  Chat_Send = 'chat:send',
  Chat_StreamDelta = 'chat:stream-delta',
  Chat_StreamEvent = 'chat:stream-event',
  Chat_Abort = 'chat:abort',
  Chat_GetStreamSnapshots = 'chat:get-stream-snapshots',
  Chat_PersistSessionWorkspacePayloads = 'chat:persist-session-workspace-payloads',
  Chat_LoadSessionWorkspacePayloads = 'chat:load-session-workspace-payloads',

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

  // Config
  Config_Get = 'config:get',
  Config_Set = 'config:set',

  // Memory
  Memory_Upsert = 'memory:upsert',
  Memory_CreateFromChatQa = 'memory:create-from-chat-qa',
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
  System_AddWorkspaceRoot = 'system:add-workspace-root',
  System_RemoveWorkspaceRoot = 'system:remove-workspace-root',
  System_SetActiveWorkspaceRoot = 'system:set-active-workspace-root',
  System_GetWorkspaceGitSummary = 'system:get-workspace-git-summary',
  System_CommitWorkspaceGitChanges = 'system:commit-workspace-git-changes',
  System_CreateWorkspaceGitBranch = 'system:create-workspace-git-branch',
  System_SwitchWorkspaceGitBranch = 'system:switch-workspace-git-branch',
  System_PerformWorkspaceGitAction = 'system:perform-workspace-git-action',
}
