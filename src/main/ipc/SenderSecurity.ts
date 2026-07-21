import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'

import { AppError } from '@velaros/core/error'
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
  IpcChannel.Chat_CaptureWorkspaceCrewBrowserPreview,
  IpcChannel.Chat_StartWorkspaceCrewBrowserPreviewStream,
  IpcChannel.Chat_StopWorkspaceCrewBrowserPreviewStream,
  IpcChannel.Chat_CancelWorkspaceCrewInstance,
  IpcChannel.Chat_ClearWorkspaceCrewSession,
  IpcChannel.Chat_ReconcileWorkspaceCrewSession,
  IpcChannel.Chat_RetryWorkspaceCrewEnvelope,
  IpcChannel.Chat_SaveSessionState,
  IpcChannel.Chat_DeleteSessionState,
  IpcChannel.Chat_SaveSessionStateSync,
  IpcChannel.Chat_SaveFolderRegistry,
  IpcChannel.Chat_SaveFolderRegistrySync,
  IpcChannel.Config_Set,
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
  IpcChannel.MemoryTree_RunDreamNow,
  IpcChannel.Scheduler_CreateTask,
  IpcChannel.Scheduler_DeleteTask,
  IpcChannel.Scheduler_GenerateRule,
  IpcChannel.Scheduler_RunNow,
  IpcChannel.Scheduler_TerminateRun,
  IpcChannel.Scheduler_UpdateTask,
  IpcChannel.System_AddWorkspaceRoot,
  IpcChannel.System_CaptureWorkspaceCheckpoint,
  IpcChannel.System_CommitWorkspaceGitChanges,
  IpcChannel.System_CreateWorkspaceGitBranch,
  IpcChannel.System_DeleteSession,
  IpcChannel.System_DeleteWorkspaceCheckpoint,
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
  IpcChannel.System_InitializeWorkspaceGitRepository,
  IpcChannel.System_PerformWorkspaceGitAction,
  IpcChannel.System_PerformWorkspaceGitFileAction,
  IpcChannel.System_RefreshShellEnvironment,
  IpcChannel.System_RelaunchApp,
  IpcChannel.System_RemoveWorkspaceRoot,
  IpcChannel.System_RescanProjectDiscovery,
  IpcChannel.System_RestoreFileChange,
  IpcChannel.System_RestoreWorkspaceCheckpoint,
  IpcChannel.System_RevealPath,
  IpcChannel.System_RollbackFileChange,
  IpcChannel.System_SetActiveWorkspaceRoot,
  IpcChannel.System_SetSystemWorkspaceActive,
  IpcChannel.System_SwitchWorkspaceGitBranch,
  IpcChannel.System_TerminateBackgroundTask,
  IpcChannel.System_TerminateSessionBackgroundTasks,
  IpcChannel.System_WriteLocalAttachmentFile,
  IpcChannel.Workbench_CreateEntry,
  IpcChannel.Workbench_DeleteEntry,
  IpcChannel.Workbench_MoveEntry,
  IpcChannel.Workbench_RenameEntry,
  IpcChannel.Workbench_RestoreDeletedEntry,
  IpcChannel.Workbench_RunCommand,
  IpcChannel.Workbench_SaveFile,
  IpcChannel.Workbench_SaveFileSync,
  IpcChannel.Workbench_StartTerminalSession,
  IpcChannel.Workbench_StopTerminalSession,
  IpcChannel.Workbench_WriteTerminalInput,
])

export function isHighRiskRendererIpcChannel(channel: IpcRequestChannel): boolean {
  return HighRiskRendererIpcChannels.has(channel)
}

export function listHighRiskRendererIpcChannels(): readonly IpcRequestChannel[] {
  return Array.from(HighRiskRendererIpcChannels)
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

export type IpcSenderSecurityEvent = IpcMainEvent | IpcMainInvokeEvent
