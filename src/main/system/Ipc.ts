import { BrowserWindow } from 'electron'

import type {
  AppResourcePluginCatalog,
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserWorkspaceArtifactsOverview,
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemBrowserPageNavigationRequest,
  SystemBrowserPagePresentationRequest,
  SystemBrowserRecipeSkeletonPreviewRequest,
  SystemBrowserSaveRecipeStepRequest,
  SystemBrowserSaveRecipeStepResult,
  SystemBrowserScreenshotRequest,
  SystemBrowserSiteRequest,
  SystemBrowserWorkspaceArtifactsRequest,
  SystemCaptureWorkspaceCheckpointRequest,
  SystemCaptureWorkspaceCheckpointResult,
  SystemDefaultEditorOption,
  SystemDeleteWorkspaceCheckpointRequest,
  SystemDiffWorkspaceCheckpointRequest,
  SystemDiffWorkspaceCheckpointResult,
  SystemExternalBrowserPageLaunchRequest,
  SystemFileChangePreviewResult,
  SystemFileChangeRequest,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemLocalAttachmentFileWriteRequest,
  SystemLocalAttachmentFileWriteResult,
  SystemOpenPathResult,
  SystemOverview,
  SystemPathActionRequest,
  SystemProjectRescanResult,
  SystemRelaunchAppRequest,
  SystemRestoreFileChangeResult,
  SystemRestoreWorkspaceCheckpointRequest,
  SystemRestoreWorkspaceCheckpointResult,
  SystemRevealPathResult,
  SystemRollbackFileChangeResult,
  SystemSafetyAlertActionRequest,
  SystemSafetyAlertActionResult,
  SystemSafetyChatMessageRequest,
  SystemSafetyChatMessageResult,
  SystemSafetyEvaluationRequest,
  SystemSafetyEvaluationResult,
  SystemSessionBackgroundTasksTerminateRequest,
  SystemSessionBackgroundTasksTerminateResult,
  SystemSessionRequest,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemWindowScreenshotResult,
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitActionResult,
  SystemWorkspaceGitCommitMessageRequest,
  SystemWorkspaceGitCommitMessageResult,
  SystemWorkspaceGitCommitRequest,
  SystemWorkspaceGitCommitResult,
  SystemWorkspaceGitCreateBranchRequest,
  SystemWorkspaceGitCreateBranchResult,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitDiffResult,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitFileActionResult,
  SystemWorkspaceGitLineStatsSnapshot,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummariesResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSummaryAtPathRequest,
  SystemWorkspaceGitSwitchBranchRequest,
  SystemWorkspaceGitSwitchBranchResult,
  SystemWorkspaceRootMutationRequest,
} from '@velaros/core/types'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'
import type { AppResourcePluginService } from '../resources/AppResourcePluginService'

import type { SystemService } from './service/SystemService'
import {
  captureSenderWindow,
  normalizeSystemBrowserScreenshotRequest,
  openMicrophoneSettings,
  pickDirectory,
  relaunchDevelopmentApp,
  withResolvedSystemSession,
} from './IpcHelpers'

class SystemIpc extends IpcEndpoint {
  constructor(
    private readonly systemService: SystemService,
    private readonly appResourcePluginService: AppResourcePluginService
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.registerBackgroundTaskPushEvents()
    this.registerSafetyPushEvents()
    this.registerOverviewIpc()
    this.registerBrowserIpc()
    this.registerFileIpc()
    this.registerAppIpc()
    this.registerWorkspaceIpc()
    this.registerGitIpc()
  }

  private registerBackgroundTaskPushEvents(): void {
    this.systemService.subscribeBackgroundTaskChanges((payload) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed() || window.webContents.isDestroyed()) continue
        typedIpc.renderer.send(
          window.webContents,
          IpcChannel.System_BackgroundTasksChanged,
          payload
        )
      }
    })
  }

  private registerSafetyPushEvents(): void {
    this.systemService.subscribeSafetyAlerts((payload) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed() || window.webContents.isDestroyed()) continue
        typedIpc.renderer.send(window.webContents, IpcChannel.System_SafetyAlert, payload)
      }
    })
  }

  private registerOverviewIpc(): void {
    this.handleResult(
      IpcChannel.System_GetOverview,
      (event, request?: SystemSessionRequest): SystemOverview =>
        this.systemService.getOverview(withResolvedSystemSession(event, request).sessionId)
    )

    this.handleResult(
      IpcChannel.System_ListDefaultEditors,
      (): Promise<SystemDefaultEditorOption[]> => this.systemService.listDefaultEditors()
    )

    this.handleResult(
      IpcChannel.System_ListAppResourcePlugins,
      (): AppResourcePluginCatalog => this.appResourcePluginService.listCatalog()
    )

    this.handleResult(
      IpcChannel.System_RescanProjectDiscovery,
      (event, request?: LooseOptional<SystemSessionRequest>): Promise<SystemProjectRescanResult> =>
        this.systemService.rescanProjectDiscovery(
          withResolvedSystemSession(event, request || undefined).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_DeleteSession,
      (event, request?: SystemSessionRequest): Promise<void> =>
        this.systemService.deleteSession(withResolvedSystemSession(event, request).sessionId)
    )

    this.handleResult(
      IpcChannel.System_EvaluateSafety,
      (_event, request: SystemSafetyEvaluationRequest): Promise<SystemSafetyEvaluationResult> =>
        this.systemService.evaluateSystemSafety(request)
    )

    this.handleResult(
      IpcChannel.System_ApplySafetyAction,
      (_event, request: SystemSafetyAlertActionRequest): Promise<SystemSafetyAlertActionResult> =>
        this.systemService.applySystemSafetyAction(request)
    )

    this.handleResult(
      IpcChannel.System_SendSafetyChatMessage,
      (_event, request: SystemSafetyChatMessageRequest): Promise<SystemSafetyChatMessageResult> =>
        this.systemService.sendSystemSafetyChatMessage(request)
    )

    this.handleResult(
      IpcChannel.System_ListBackgroundTasks,
      (
        event,
        request?: SystemBackgroundTaskQueryOptions
      ): Promise<SystemBackgroundTaskRecord[]> => {
        const normalized = request?.sessionIds?.length
          ? request
          : withResolvedSystemSession(event, request || undefined)
        return this.systemService.listBackgroundTasks(normalized)
      }
    )

    this.handleResult(
      IpcChannel.System_ListAllBackgroundTasks,
      (
        _event,
        request?: { onlyRunning?: boolean; limit?: number }
      ): Promise<SystemBackgroundTaskRecord[]> =>
        // 不绑定会话，列出全部受管后台任务，供「任务」面板做全局视图。
        this.systemService.listBackgroundTasks({
          onlyRunning: request?.onlyRunning,
          limit: request?.limit,
        })
    )

    this.handleResult(
      IpcChannel.System_TerminateBackgroundTask,
      (event, request: SystemBackgroundTaskTerminateRequest): SystemBackgroundTaskTerminateResult =>
        this.systemService.terminateBackgroundTask(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_TerminateSessionBackgroundTasks,
      (
        event,
        request?: SystemSessionBackgroundTasksTerminateRequest
      ): Promise<SystemSessionBackgroundTasksTerminateResult> =>
        this.systemService.terminateSessionBackgroundTasks(
          withResolvedSystemSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_RefreshShellEnvironment,
      (): Promise<SystemShellEnvironmentRefreshResult> =>
        this.systemService.refreshShellEnvironment()
    )

    this.handleResult(
      IpcChannel.System_InstallTool,
      (_event, request: SystemToolInstallRequest): Promise<SystemToolInstallResult> =>
        this.systemService.installTool(request)
    )
  }

  private registerBrowserIpc(): void {
    this.handleResult(
      IpcChannel.System_GetBrowserWorkspaceArtifacts,
      async (
        event,
        request?: SystemBrowserWorkspaceArtifactsRequest
      ): Promise<BrowserWorkspaceArtifactsOverview> => {
        const normalized = withResolvedSystemSession<SystemBrowserWorkspaceArtifactsRequest>(
          event,
          request
        )
        return this.systemService.getBrowserWorkspaceArtifacts(
          normalized.sessionId,
          normalized.kind,
          normalized.limit
        )
      }
    )

    this.handleResult(
      IpcChannel.System_GetBrowserRecipeSkeletonPreview,
      (
        event,
        request: SystemBrowserRecipeSkeletonPreviewRequest
      ): Promise<BrowserRecipeSkeletonPreview> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.systemService.getBrowserRecipeSkeletonPreview(
          normalized.sessionId,
          normalized.path
        )
      }
    )

    this.handleResult(
      IpcChannel.System_SaveBrowserRecipeStepFromSelection,
      (
        event,
        request: SystemBrowserSaveRecipeStepRequest
      ): Promise<SystemBrowserSaveRecipeStepResult> =>
        this.systemService.saveBrowserRecipeStepFromSelection(
          withResolvedSystemSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_AttachBrowserPage,
      (event, request: SystemBrowserPagePresentationRequest): Promise<BrowserPageWindowState> =>
        this.systemService.attachBrowserPage(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_LaunchExternalBrowserPage,
      (event, request?: SystemExternalBrowserPageLaunchRequest): Promise<BrowserPageWindowState> =>
        this.systemService.launchExternalBrowserPage(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_DetachBrowserPage,
      (event, request?: SystemSessionRequest): Promise<BrowserPageWindowState> =>
        this.systemService.detachBrowserPage(withResolvedSystemSession(event, request).sessionId)
    )

    this.handleResult(
      IpcChannel.System_NavigateBrowserPage,
      (event, request: SystemBrowserPageNavigationRequest): Promise<BrowserPageNavigationResult> =>
        this.systemService.navigateBrowserPage(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_EnterBrowserSite,
      (event, request: SystemBrowserSiteRequest): SystemOverview =>
        this.systemService.enterBrowserSite(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_CaptureBrowserPageScreenshot,
      (event, request?: SystemBrowserScreenshotRequest): Promise<BrowserScreenshotArtifact> =>
        this.systemService.captureBrowserPageScreenshot(
          normalizeSystemBrowserScreenshotRequest(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_LeaveBrowserSite,
      (event, request?: SystemSessionRequest): Promise<SystemOverview> =>
        this.systemService.leaveBrowserSite(withResolvedSystemSession(event, request).sessionId)
    )
  }

  private registerFileIpc(): void {
    this.handleResult(
      IpcChannel.System_OpenPath,
      (event, request: SystemPathActionRequest): Promise<SystemOpenPathResult> =>
        this.systemService.openPath(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RevealPath,
      (event, request: SystemPathActionRequest): Promise<SystemRevealPathResult> =>
        this.systemService.revealPath(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_ReadLocalAttachmentFile,
      (
        event,
        request: SystemLocalAttachmentFileRequest
      ): Promise<SystemLocalAttachmentFileResult> =>
        this.systemService.readLocalAttachmentFile(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_WriteLocalAttachmentFile,
      (
        event,
        request: SystemLocalAttachmentFileWriteRequest
      ): Promise<SystemLocalAttachmentFileWriteResult> =>
        this.systemService.writeLocalAttachmentFile(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_GetFileChangePreview,
      (event, request: SystemFileChangeRequest): Promise<SystemFileChangePreviewResult> =>
        this.systemService.getFileChangePreview(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RollbackFileChange,
      (event, request: SystemFileChangeRequest): Promise<SystemRollbackFileChangeResult> =>
        this.systemService.rollbackFileChange(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RestoreFileChange,
      (event, request: SystemFileChangeRequest): Promise<SystemRestoreFileChangeResult> =>
        this.systemService.restoreFileChange(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_CaptureWorkspaceCheckpoint,
      (
        event,
        request: SystemCaptureWorkspaceCheckpointRequest
      ): Promise<SystemCaptureWorkspaceCheckpointResult> =>
        this.systemService.captureWorkspaceCheckpoint(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RestoreWorkspaceCheckpoint,
      (
        event,
        request: SystemRestoreWorkspaceCheckpointRequest
      ): Promise<SystemRestoreWorkspaceCheckpointResult> =>
        this.systemService.restoreWorkspaceCheckpoint(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_DiffWorkspaceCheckpoint,
      (
        event,
        request: SystemDiffWorkspaceCheckpointRequest
      ): Promise<SystemDiffWorkspaceCheckpointResult> =>
        this.systemService.diffWorkspaceCheckpoint(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_DeleteWorkspaceCheckpoint,
      (event, request: SystemDeleteWorkspaceCheckpointRequest): Promise<void> =>
        this.systemService.deleteWorkspaceCheckpoint(withResolvedSystemSession(event, request))
    )
  }

  private registerAppIpc(): void {
    const log = Log.tag('SystemAppIpc')

    this.handleResult(
      IpcChannel.System_GetDevelopmentWorkspaceRoot,
      (): Nullable<string> => this.systemService.getDevelopmentWorkspaceRoot()
    )

    this.handleResult(
      IpcChannel.System_CaptureWindow,
      (event): Promise<SystemWindowScreenshotResult> => captureSenderWindow(event)
    )

    this.handleResult(
      IpcChannel.System_RelaunchApp,
      (_event, request?: LooseOptional<SystemRelaunchAppRequest>): Promise<void> =>
        relaunchDevelopmentApp(log, request || undefined)
    )

    this.handleResult(
      IpcChannel.System_OpenMicrophoneSettings,
      (): Promise<void> => openMicrophoneSettings()
    )

    this.handleResult(
      IpcChannel.System_PickDirectory,
      (): Promise<Nullable<string>> => pickDirectory(log)
    )
  }

  private registerWorkspaceIpc(): void {
    this.handleResult(
      IpcChannel.System_AddWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
        this.systemService.addWorkspaceRoot(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RemoveWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
        this.systemService.removeWorkspaceRoot(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_SetActiveWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
        this.systemService.setActiveWorkspaceRoot(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_SetSystemWorkspaceActive,
      (event, request?: SystemSessionRequest): Promise<SystemOverview> =>
        this.systemService.setSystemWorkspaceActive(
          withResolvedSystemSession(event, request).sessionId
        )
    )
  }

  private registerGitIpc(): void {
    this.handleResult(
      IpcChannel.System_GetWorkspaceGitSummary,
      (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitSummary> =>
        this.systemService.getWorkspaceGitSummary(
          withResolvedSystemSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitSummaryAtPath,
      (
        event,
        request: SystemWorkspaceGitSummaryAtPathRequest
      ): Promise<SystemWorkspaceGitSummary> => {
        const { rootPath, ...normalized } = withResolvedSystemSession(event, request)
        return this.systemService.getWorkspaceGitSummaryAtPath({
          ...normalized,
          rootPath: rootPath || '',
        })
      }
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitSummaries,
      (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitSummariesResult> =>
        this.systemService.getWorkspaceGitSummaries(
          withResolvedSystemSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitLineStats,
      (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitLineStatsSnapshot> =>
        this.systemService.getWorkspaceGitLineStats(
          withResolvedSystemSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitDiff,
      (event, request: SystemWorkspaceGitDiffRequest): Promise<SystemWorkspaceGitDiffResult> =>
        this.systemService.getWorkspaceGitDiff(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitLog,
      (event, request: SystemWorkspaceGitLogRequest): Promise<SystemWorkspaceGitLogResult> =>
        this.systemService.getWorkspaceGitLog(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_GenerateWorkspaceGitCommitMessage,
      (
        event,
        request: SystemWorkspaceGitCommitMessageRequest
      ): Promise<SystemWorkspaceGitCommitMessageResult> =>
        this.systemService.getWorkspaceGitCommitMessage(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_CommitWorkspaceGitChanges,
      async (
        event,
        request?: SystemWorkspaceGitCommitRequest
      ): Promise<SystemWorkspaceGitCommitResult> => {
        const normalized = withResolvedSystemSession<SystemWorkspaceGitCommitRequest>(
          event,
          request
        )
        return this.systemService.commitWorkspaceGitChanges(
          normalized.sessionId,
          normalized.locale,
          normalized.message,
          normalized.paths
        )
      }
    )

    this.handleResult(
      IpcChannel.System_PerformWorkspaceGitFileAction,
      (
        event,
        request: SystemWorkspaceGitFileActionRequest
      ): Promise<SystemWorkspaceGitFileActionResult> =>
        this.systemService.performWorkspaceGitFileAction(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_SwitchWorkspaceGitBranch,
      async (
        event,
        request: SystemWorkspaceGitSwitchBranchRequest
      ): Promise<SystemWorkspaceGitSwitchBranchResult> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.systemService.switchWorkspaceGitBranch(
          normalized.sessionId,
          normalized.branch,
          normalized.create,
          normalized.locale
        )
      }
    )

    this.handleResult(
      IpcChannel.System_CreateWorkspaceGitBranch,
      async (
        event,
        request: SystemWorkspaceGitCreateBranchRequest
      ): Promise<SystemWorkspaceGitCreateBranchResult> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.systemService.createWorkspaceGitBranch(normalized.sessionId, normalized.branch)
      }
    )

    this.handleResult(
      IpcChannel.System_PerformWorkspaceGitAction,
      async (
        event,
        request: SystemWorkspaceGitActionRequest
      ): Promise<SystemWorkspaceGitActionResult> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.systemService.performWorkspaceGitAction(
          normalized.sessionId,
          normalized.action,
          {
            githubToken: normalized.githubToken,
            privateKeyPath: normalized.privateKeyPath,
            sshKeyPath: normalized.sshKeyPath,
          }
        )
      }
    )
  }
}

export { SystemIpc, SystemIpc as SystemIpcAdapter }
