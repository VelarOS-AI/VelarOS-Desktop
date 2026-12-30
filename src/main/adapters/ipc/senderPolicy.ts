import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { isTrustedRendererIpcSource } from './rendererPolicy'
import type { IpcSenderEventLike, IpcSenderSecurityOptions } from './types'

/** 高风险通道必须配置参数 schema。 */
export const HighRiskRendererIpcChannels: ReadonlySet<IpcRequestChannel> = new Set([
  IpcChannel.Browser_ToggleSessionWindow,
  IpcChannel.Browser_ShowPanelWindow,
  IpcChannel.Browser_GetSessionState,
  IpcChannel.Browser_OpenHome,
  IpcChannel.Browser_SetViewport,
  IpcChannel.Browser_SetPageZoom,
  IpcChannel.Browser_CapturePageScreenshot,
  IpcChannel.Browser_ManageUserScripts,
  IpcChannel.Browser_GetWorkspaceArtifacts,
  IpcChannel.Browser_ReadWorkspaceFile,
  IpcChannel.Browser_NavigatePage,
  IpcChannel.Browser_EnterSite,
  IpcChannel.Browser_PageCaptureFrozen,
  IpcChannel.Chat_GetReview,
  IpcChannel.Chat_AnswerReview,
  IpcChannel.Chat_ListWorkingNotes,
  IpcChannel.Chat_ReadWorkingNote,
  IpcChannel.Chat_GetGoalLifecycle,
  IpcChannel.Chat_UpdateGoalLifecycle,
  IpcChannel.Chat_GetDebugTrace,
  IpcChannel.App_SetUpdateChannel,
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
  IpcChannel.Chat_HookTaskFailed,
  IpcChannel.Chat_GenerateSuggestions,
  IpcChannel.Chat_SaveSessionState,
  IpcChannel.Chat_DeleteSessionState,
  IpcChannel.Chat_GetSessionStoragePath,
  IpcChannel.Chat_ForkSession,
  IpcChannel.Chat_SaveSessionStateSync,
  IpcChannel.Chat_SaveFolderRegistry,
  IpcChannel.Chat_SaveFolderRegistrySync,
  IpcChannel.Config_Set,
  IpcChannel.Config_RevealFile,
  IpcChannel.Config_GetWebSearchSettings,
  IpcChannel.Config_UpdateWebSearchSettings,
  IpcChannel.Execution_ProvideGuidance,
  IpcChannel.Execution_AnswerInteraction,
  // 记忆是用户资产：读正文、删条目都走可信 sender 门与参数 schema。
  IpcChannel.Features_List,
  IpcChannel.Features_RefreshDistributions,
  IpcChannel.Features_GetInstallProgress,
  IpcChannel.Features_SetEnabled,
  IpcChannel.Features_ReadInstructions,
  IpcChannel.Features_InvokeAction,
  IpcChannel.People_List,
  IpcChannel.People_ListTemplates,
  IpcChannel.People_ListImportedTemplates,
  IpcChannel.People_ImportTemplate,
  IpcChannel.People_Skills,
  IpcChannel.People_Clone,
  IpcChannel.People_Update,
  IpcChannel.People_Delete,
  IpcChannel.People_Create,
  IpcChannel.Features_Export,
  IpcChannel.Features_Install,
  IpcChannel.Features_SetDownloadPaused,
  IpcChannel.Features_CancelInstall,
  IpcChannel.Features_Remove,
  IpcChannel.System_ListCapabilityPermissions,
  IpcChannel.System_RequestCapabilityPermission,
  IpcChannel.Memory_ListEntries,
  IpcChannel.Memory_VerifyApiKey,
  IpcChannel.Memory_RemoveEntry,
  IpcChannel.Project_AddRoot,
  IpcChannel.Project_ListRecent,
  IpcChannel.Project_RemoveRoot,
  IpcChannel.Project_WriteFile,
  IpcChannel.Project_SetFileWatch,
  IpcChannel.System_DeleteSession,
  IpcChannel.System_OpenPath,
  IpcChannel.System_RevealPath,
  IpcChannel.Project_SetActiveRoot,
  IpcChannel.ScheduledTasks_List,
  IpcChannel.ScheduledTasks_Command,
  IpcChannel.PublicApi_List,
  IpcChannel.PublicApi_Issue,
  IpcChannel.PublicApi_SetScopes,
  IpcChannel.PublicApi_Revoke,
  IpcChannel.System_TerminateBackgroundTask,
  IpcChannel.System_TerminateSessionBackgroundTasks,
  // 命令台跑用户敲的命令、读它的输出、往里写输入、改终端尺寸：都走可信 sender 门与参数 schema。
  IpcChannel.System_StartConsoleCommand,
  IpcChannel.System_ReadConsoleOutput,
  IpcChannel.System_WriteConsoleInput,
  IpcChannel.System_InterruptConsole,
  IpcChannel.System_ResizeConsole,
])

/** 校验主 frame 身份和显式来源，失败时拒绝请求。 */
export function assertTrustedIpcSender(
  channel: IpcRequestChannel,
  event: IpcSenderEventLike,
  options: IpcSenderSecurityOptions = {}
): void {
  const frame = event.senderFrame
  if (!frame || !frame.top || frame.top !== frame) {
    throw new AppError('FORBIDDEN', '拒绝非主 frame 调用 IPC channel', undefined, { channel })
  }
  const origins = new Set(options.trustedOrigins ?? [])
  if (isTrustedRendererIpcSource(frame.url, origins)) return
  throw new AppError('FORBIDDEN', '拒绝非可信 renderer 来源调用 IPC channel', undefined, {
    channel,
  })
}
