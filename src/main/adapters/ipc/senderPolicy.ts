import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { isTrustedRendererIpcSource } from './rendererPolicy'
import type { IpcSenderEventLike, IpcSenderSecurityOptions } from './types'

/** 高风险通道必须配置参数 schema。 */
export const HighRiskRendererIpcChannels: ReadonlySet<IpcRequestChannel> = new Set([
  IpcChannel.Browser_SetWorkspaceVisibility,
  IpcChannel.Chat_ListWorkingNotes,
  IpcChannel.Chat_ReadWorkingNote,
  IpcChannel.Chat_GetGoalLifecycle,
  IpcChannel.Chat_UpdateGoalLifecycle,
  IpcChannel.Chat_GetDebugTrace,
  IpcChannel.App_CheckForUpdates,
  IpcChannel.App_DownloadUpdate,
  IpcChannel.App_PauseUpdate,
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
  IpcChannel.Execution_ProvideGuidance,
  IpcChannel.Execution_AnswerInteraction,
  // 记忆是用户资产：读正文、删条目都走可信 sender 门与参数 schema。
  IpcChannel.Plugins_List,
  IpcChannel.Plugins_Install,
  IpcChannel.Plugins_CancelInstall,
  IpcChannel.Plugins_SetEnabled,
  IpcChannel.Plugins_Remove,
  IpcChannel.System_ListCapabilityPermissions,
  IpcChannel.System_RequestCapabilityPermission,
  IpcChannel.Skills_List,
  IpcChannel.Skills_Install,
  IpcChannel.Skills_Remove,
  IpcChannel.Skills_CancelInstall,
  IpcChannel.Memory_ListScopes,
  IpcChannel.Memory_ListEntries,
  IpcChannel.Memory_RemoveEntry,
  IpcChannel.Project_AddRoot,
  IpcChannel.Project_WriteFile,
  IpcChannel.Project_SetFileWatch,
  IpcChannel.System_DeleteSession,
  IpcChannel.System_OpenPath,
  IpcChannel.System_RevealPath,
  IpcChannel.Project_SetActiveRoot,
  IpcChannel.System_SetSystemWorkspaceActive,
  IpcChannel.System_TerminateBackgroundTask,
  IpcChannel.System_TerminateSessionBackgroundTasks,
  // 命令台跑用户敲的命令、读它的输出、往里写输入、改终端尺寸：都走可信 sender 门与参数 schema。
  IpcChannel.System_StartConsoleCommand,
  IpcChannel.System_ReadConsoleOutput,
  IpcChannel.System_WriteConsoleInput,
  IpcChannel.System_InterruptConsole,
  IpcChannel.System_ResizeConsole,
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
