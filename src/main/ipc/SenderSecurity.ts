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

interface IpcSenderSecurityOptions {
  trustedOrigins?: readonly string[]
}

/**
 * **高危通道名单 = 「必须有 zod 参数 schema」的名单**（见 `validateIpcRequestArgs`）。
 *
 * 注意它**不再**决定要不要校验发送方来源：来源校验已经反转成默认开启（见
 * {@link assertTrustedIpcSender}），名单外的通道同样过门。这里只保留「参数 schema
 * 缺失即 fail-closed」这一档更严的要求，漏登记的后果退化成「少一道参数校验」，
 * 而不是「整条通道对任意来源敞开」。
 */
export const HighRiskRendererIpcChannels: ReadonlySet<IpcRequestChannel> = new Set([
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
  IpcChannel.Chat_StartBrowserPreviewStream,
  IpcChannel.Chat_StopBrowserPreviewStream,
  IpcChannel.Chat_ArchiveActiveDirective,
  IpcChannel.Chat_TaskApprovals,
  IpcChannel.Chat_RevokeTaskApproval,
  IpcChannel.Chat_SetTurnContextSourcePaused,
  IpcChannel.Chat_TransferHandoffContext,
  IpcChannel.Chat_SaveSessionState,
  IpcChannel.Chat_DeleteSessionState,
  IpcChannel.Chat_SaveSessionStateSync,
  IpcChannel.Chat_SaveFolderRegistry,
  IpcChannel.Chat_SaveFolderRegistrySync,
  IpcChannel.Config_Set,
  IpcChannel.Config_PatchModSettings,
  IpcChannel.MediaGeneration_SetApiKey,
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

/**
 * 来源校验的**显式豁免表**：key 是通道，value 是写死在代码里的豁免理由。
 *
 * 默认值是「校验」——任何 renderer request 通道都要过主 frame + 可信来源两道门；
 * 想跳过就必须往这张表里写一条带理由的记录。旧实现的默认值是反的（名单外一律放行），
 * 于是「新增会改状态的通道时记得登记」变成一条纯人肉规约，漏登记时没有任何信号。
 *
 * 目前为空，也应当尽量保持为空：webview 的 preload 在 `will-attach-webview` 里被摘掉，
 * 全部合法 IPC 都来自应用窗口的主 frame（`file:` / `app:` / dev server origin），
 * 没有任何已知的合法调用会被这两道门拒绝。
 */
export const SenderTrustExemptRendererIpcChannels: ReadonlyMap<IpcRequestChannel, string> = new Map<
  IpcRequestChannel,
  string
>()

export function isHighRiskRendererIpcChannel(channel: IpcRequestChannel): boolean {
  return HighRiskRendererIpcChannels.has(channel)
}

function isMainIpcSenderFrame(frame: LooseOptional<IpcSenderFrameLike>): boolean {
  if (!frame) return false
  // `top` 读不到通常意味着帧已被销毁/分离（Electron 各版本行为不一致）。这条分支必须
  // fail-closed：宁可拒绝一次竞态期的合法调用，也不能把「来源无法判定」当成「来源可信」。
  if (!frame.top) return false
  return frame.top === frame
}

export function assertTrustedIpcSender(
  channel: IpcRequestChannel,
  event: IpcSenderEventLike,
  options: IpcSenderSecurityOptions = {}
): void {
  if (SenderTrustExemptRendererIpcChannels.has(channel)) return
  if (!isMainIpcSenderFrame(event.senderFrame)) {
    throw new AppError('FORBIDDEN', '拒绝非主 frame 调用 IPC channel', undefined, {
      channel,
    })
  }

  const trustedOrigins = new Set(options.trustedOrigins ?? resolveTrustedRendererIpcOrigins())
  const candidateUrls = [event.senderFrame?.url, event.sender?.getURL?.()]
  const admitted = candidateUrls.some((url) => isTrustedRendererIpcSource(url, trustedOrigins))

  if (admitted) return

  throw new AppError('FORBIDDEN', '拒绝非可信 renderer 来源调用 IPC channel', undefined, {
    channel,
  })
}
