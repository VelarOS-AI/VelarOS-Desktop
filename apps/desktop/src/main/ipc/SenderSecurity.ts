import { AppError } from '@velaros-ai/core/error'

import type { IpcRequestChannel } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import {
  isTrustedRendererIpcSource,
  resolveTrustedRendererIpcOrigins,
} from '../security/RendererIpcAdmission'

interface IpcSenderEventLike {
  senderFrame?: LooseOptional<IpcSenderFrameLike>
  sender?: LooseOptional<{
    getURL?: () => string
  }>
}

interface IpcSenderFrameLike {
  url?: string
  top?: LooseOptional<{
    url?: string
  }>
}

export interface IpcSenderSecurityOptions {
  trustedOrigins?: readonly string[]
}

const HighRiskRendererIpcChannels: ReadonlySet<IpcRequestChannel> = new Set([
  IpcChannel.App_CheckForUpdates,
  IpcChannel.App_DownloadUpdate,
  IpcChannel.App_RestartToUpdate,
  IpcChannel.Account_SignIn,
  IpcChannel.Account_SignInGoogle,
  IpcChannel.Account_SignOut,
  IpcChannel.Account_GetSnapshot,
  IpcChannel.Account_GetBenefits,
  IpcChannel.Account_GetModelBilling,
  IpcChannel.Account_UpdateManagedModelTier,
  IpcChannel.Account_RedeemCode,
  IpcChannel.Account_SubmitFeedback,
  IpcChannel.Account_AskSupport,
  IpcChannel.Account_OpenWebsitePage,
  IpcChannel.Account_OpenAccountPage,
  IpcChannel.Chat_PersistSessionWorkspacePayloads,
  IpcChannel.Chat_PersistSessionWorkspacePayloadsSync,
  IpcChannel.Chat_GenerateSuggestions,
  IpcChannel.Chat_StartBrowserPreviewStream,
  IpcChannel.Chat_StopBrowserPreviewStream,
  IpcChannel.Chat_ArchiveActiveDirective,
  IpcChannel.Chat_SaveSessionState,
  IpcChannel.Chat_DeleteSessionState,
  IpcChannel.Chat_SaveSessionStateSync,
  IpcChannel.Chat_SaveFolderRegistry,
  IpcChannel.Chat_SaveFolderRegistrySync,
  IpcChannel.Config_Set,
  IpcChannel.Config_PatchModSettings,
  IpcChannel.RealtimeAudio_UpdateSettings,
  IpcChannel.RealtimeAudio_CreateClientSecret,
  IpcChannel.RealtimeAudio_CreateWebRtcCall,
  IpcChannel.Execution_AbortSubAgentWorker,
  IpcChannel.Execution_ProvideGuidance,
  IpcChannel.Execution_ProvideInput,
  IpcChannel.Execution_RelaySubAgentGuidance,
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
  IpcChannel.Project_DeleteCheckpoint,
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
])

export function isHighRiskRendererIpcChannel(channel: IpcRequestChannel): boolean {
  return HighRiskRendererIpcChannels.has(channel)
}

function isMainIpcSenderFrame(frame: LooseOptional<IpcSenderFrameLike>): boolean {
  if (!frame) return false
  if (!frame.top) return true
  return frame.top === frame
}

export function assertTrustedIpcSender(
  channel: IpcRequestChannel,
  event: IpcSenderEventLike,
  options: IpcSenderSecurityOptions = {}
): void {
  if (!isHighRiskRendererIpcChannel(channel)) return
  if (!isMainIpcSenderFrame(event.senderFrame)) {
    throw new AppError('FORBIDDEN', '拒绝非主 frame 调用高危 IPC channel', undefined, {
      channel,
    })
  }

  const trustedOrigins = new Set(options.trustedOrigins ?? resolveTrustedRendererIpcOrigins())
  const candidateUrls = [event.senderFrame?.url, event.sender?.getURL?.()]
  const admitted = candidateUrls.some((url) => isTrustedRendererIpcSource(url, trustedOrigins))

  if (admitted) return

  throw new AppError('FORBIDDEN', '拒绝非可信 renderer 来源调用高危 IPC channel', undefined, {
    channel,
  })
}
