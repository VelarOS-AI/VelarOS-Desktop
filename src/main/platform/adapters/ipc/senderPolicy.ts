import { AppError } from '@velaros-ai/core/error'
import type { IpcSenderEventLike, IpcSenderSecurityOptions } from './types'
import { isTrustedRendererIpcSource } from './rendererPolicy'
import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'

/** 高风险通道必须配置参数 schema。 */
export const HighRiskRendererIpcChannels: ReadonlySet<IpcRequestChannel> = new Set([
  IpcChannel.Chat_ListWorkingNotes,
  IpcChannel.Chat_ReadWorkingNote,
  IpcChannel.Chat_SetWorkingNoteResident,
  IpcChannel.Chat_GetGoalLifecycle,
  IpcChannel.Chat_UpdateGoalLifecycle,
  IpcChannel.App_CheckForUpdates,
  IpcChannel.App_DownloadUpdate,
  IpcChannel.App_RestartToUpdate,
  IpcChannel.Account_SignIn,
  IpcChannel.Account_SignInGoogle,
  IpcChannel.Account_SignOut,
  IpcChannel.Account_GetSnapshot,
  IpcChannel.Account_GetRewards,
  IpcChannel.Account_GetPublicModelCostCatalog,
  IpcChannel.Account_UpdateManagedModelSelection,
  IpcChannel.Account_SubmitFeedback,
  IpcChannel.Account_OpenWebsitePage,
  IpcChannel.Account_OpenAccountPage,
  IpcChannel.Chat_PersistSessionWorkspacePayloads,
  IpcChannel.Chat_HookTaskFailed,
  IpcChannel.Chat_PersistSessionWorkspacePayloadsSync,
  IpcChannel.Chat_GenerateSuggestions,
  IpcChannel.Chat_TranslateThinking,
  IpcChannel.Chat_StartBrowserPreviewStream,
  IpcChannel.Chat_StopBrowserPreviewStream,
  IpcChannel.Chat_SaveSessionState,
  IpcChannel.Chat_DeleteSessionState,
  IpcChannel.Chat_SaveSessionStateSync,
  IpcChannel.Chat_SaveFolderRegistry,
  IpcChannel.Chat_SaveFolderRegistrySync,
  IpcChannel.Config_Set,
  IpcChannel.Config_PatchModSettings,
  IpcChannel.MediaGeneration_SetApiKey,
  IpcChannel.Execution_ProvideGuidance,
  IpcChannel.Execution_ProvideInput,
  IpcChannel.Execution_ResolveConfirmation,
  IpcChannel.ExternalAgent_Disconnect,
  IpcChannel.ExternalAgent_GetStatus,
  IpcChannel.ExternalAgent_StartPairing,
  IpcChannel.Memory_ConsolidateNow,
  IpcChannel.Memory_ExcludeSession,
  IpcChannel.Memory_RebuildDerivedIndexes,
  IpcChannel.Scheduler_CreateTask,
  IpcChannel.Scheduler_DeleteTask,
  IpcChannel.Scheduler_GenerateRule,
  IpcChannel.Scheduler_RunNow,
  IpcChannel.Scheduler_TerminateRun,
  IpcChannel.Scheduler_UpdateTask,
  IpcChannel.Project_AddRoot,
  IpcChannel.Project_CaptureCheckpoint,
  IpcChannel.Project_CommitGitChanges,
  IpcChannel.Project_CreateGitBranch,
  IpcChannel.System_DeleteSession,
  IpcChannel.System_DownloadOfficialMod,
  IpcChannel.Project_DeleteCheckpoint,
  // 收尾采集会在用户仓库里写 git 对象；按路径撤回直接改工作树文件：都走可信 sender 门与参数 schema。
  IpcChannel.Project_CaptureRunChanges,
  IpcChannel.Project_RestoreCheckpointPaths,
  IpcChannel.System_InstallTool,
  IpcChannel.System_OpenMicrophoneSettings,
  IpcChannel.System_GetMicrophonePermissionStatus,
  IpcChannel.System_RequestMicrophonePermission,
  IpcChannel.System_TranscribeLocalSpeech,
  IpcChannel.System_GetScreenRecordingPermissionStatus,
  IpcChannel.System_RequestScreenRecordingPermission,
  IpcChannel.System_GetAccessibilityPermissionStatus,
  IpcChannel.System_RequestAccessibilityPermission,
  IpcChannel.System_OpenPath,
  IpcChannel.Project_InitializeGitRepository,
  IpcChannel.Project_PerformGitRemoteAction,
  IpcChannel.Project_PerformGitFileAction,
  IpcChannel.System_RefreshShellEnvironment,
  IpcChannel.System_RelaunchApp,
  IpcChannel.Project_RemoveRoot,
  IpcChannel.Project_RescanDiscovery,
  IpcChannel.Project_RestoreFileChange,
  IpcChannel.Project_RestoreCheckpoint,
  IpcChannel.System_RevealPath,
  // 撤销授权是安全轴的状态变更：与 Config_PatchModSettings 同档，走可信 sender 门。
  IpcChannel.System_RevokeModPermission,
  IpcChannel.Project_RollbackFileChange,
  IpcChannel.Project_SetActiveRoot,
  IpcChannel.System_SetSystemWorkspaceActive,
  IpcChannel.Project_SwitchGitBranch,
  IpcChannel.System_TerminateBackgroundTask,
  IpcChannel.System_TerminateSessionBackgroundTasks,
  IpcChannel.System_WriteLocalAttachmentFile,
  IpcChannel.Project_RunCommand,
  IpcChannel.Project_CancelCommand,
  IpcChannel.Project_GetCommandRun,
])

/** 请求来源默认校验；豁免必须有明确理由。 */
export const SenderTrustExemptRendererIpcChannels: ReadonlyMap<IpcRequestChannel, string> = new Map<
  IpcRequestChannel,
  string
>()

/** 高风险通道要求必备的参数 schema。 */
export function isHighRiskRendererIpcChannel(channel: IpcRequestChannel): boolean {
  return HighRiskRendererIpcChannels.has(channel)
}

/** 校验主 frame 身份和显式来源，失败时拒绝请求。 */
export function assertTrustedIpcSender(
  channel: IpcRequestChannel,
  event: IpcSenderEventLike,
  options: IpcSenderSecurityOptions = {}
): void {
  if (SenderTrustExemptRendererIpcChannels.has(channel)) return
  const frame = event.senderFrame
  if (!frame || !frame.top || frame.top !== frame) {
    throw new AppError('FORBIDDEN', '拒绝非主 frame 调用 IPC channel', undefined, { channel })
  }
  const origins = new Set(options.trustedOrigins ?? [])
  if ([frame.url, event.sender?.getURL?.()].some((url) => isTrustedRendererIpcSource(url, origins)))
    return
  throw new AppError('FORBIDDEN', '拒绝非可信 renderer 来源调用 IPC channel', undefined, {
    channel,
  })
}
