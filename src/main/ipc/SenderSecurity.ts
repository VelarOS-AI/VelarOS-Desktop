import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'

import { AppError } from '@velaros/core/error'
import type { IpcRequestChannel } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import {
  isTrustedRendererIpcSource,
  resolveTrustedRendererIpcOrigins,
} from '../security/RendererIpcAdmission'

interface IpcSenderEventLike {
  senderFrame?: LooseOptional<{
    url?: string
  }>
  sender?: LooseOptional<{
    getURL?: () => string
  }>
}

export interface IpcSenderSecurityOptions {
  trustedOrigins?: readonly string[]
}

const HighRiskRendererIpcChannels: ReadonlySet<string> = new Set([
  IpcChannel.Chat_PersistSessionWorkspacePayloads,
  IpcChannel.Chat_PersistSessionWorkspacePayloadsSync,
  IpcChannel.Chat_CancelWorkspaceCrewInstance,
  IpcChannel.Chat_ClearWorkspaceCrewSession,
  IpcChannel.Chat_ReconcileWorkspaceCrewSession,
  IpcChannel.Chat_RetryWorkspaceCrewEnvelope,
  IpcChannel.Chat_SaveSessionState,
  IpcChannel.Chat_SaveSessionStateSync,
  IpcChannel.Chat_SaveFolderRegistry,
  IpcChannel.Chat_SaveFolderRegistrySync,
  IpcChannel.Config_Set,
  IpcChannel.DevWorkbench_AbortRun,
  IpcChannel.DevWorkbench_AppendEvent,
  IpcChannel.DevWorkbench_CreateRun,
  IpcChannel.DevWorkbench_InitSessionBranch,
  IpcChannel.DevWorkbench_UpdateRun,
  IpcChannel.Execution_AbortSubAgentWorker,
  IpcChannel.Execution_ProvideGuidance,
  IpcChannel.Execution_ProvideInput,
  IpcChannel.Execution_RelaySubAgentGuidance,
  IpcChannel.Execution_ResolveConfirmation,
  IpcChannel.Memory_ApproveCandidate,
  IpcChannel.Memory_CreateFromChatQa,
  IpcChannel.Memory_CreateFromChatQaBackground,
  IpcChannel.Memory_Delete,
  IpcChannel.Memory_DeleteAfterCheckpoint,
  IpcChannel.Memory_Optimize,
  IpcChannel.Memory_Reindex,
  IpcChannel.Memory_SetArchived,
  IpcChannel.Memory_Upsert,
  IpcChannel.Scheduler_CreateTask,
  IpcChannel.Scheduler_DeleteTask,
  IpcChannel.Scheduler_GenerateRule,
  IpcChannel.Scheduler_RunNow,
  IpcChannel.Scheduler_UpdateTask,
  IpcChannel.System_AddWorkspaceRoot,
  IpcChannel.System_CaptureWorkspaceCheckpoint,
  IpcChannel.System_CommitWorkspaceGitChanges,
  IpcChannel.System_CreateWorkspaceGitBranch,
  IpcChannel.System_DeleteSession,
  IpcChannel.System_DeleteWorkspaceCheckpoint,
  IpcChannel.System_DeleteWorktree,
  IpcChannel.System_InstallTool,
  IpcChannel.System_OpenMicrophoneSettings,
  IpcChannel.System_OpenPath,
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

export function assertTrustedIpcSender(
  channel: IpcRequestChannel,
  event: IpcSenderEventLike,
  options: IpcSenderSecurityOptions = {}
): void {
  if (!isHighRiskRendererIpcChannel(channel)) return

  const trustedOrigins = new Set(options.trustedOrigins ?? resolveTrustedRendererIpcOrigins())
  const candidateUrls = [event.senderFrame?.url, event.sender?.getURL?.()]
  const admitted = candidateUrls.some((url) => isTrustedRendererIpcSource(url, trustedOrigins))

  if (admitted) return

  throw new AppError('FORBIDDEN', '拒绝非可信 renderer 来源调用高危 IPC channel', { channel })
}

export type IpcSenderSecurityEvent = IpcMainEvent | IpcMainInvokeEvent
