import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserWorkspaceArtifactsOverview,
  SystemBrowserPageNavigationRequest,
  SystemBrowserPagePresentationRequest,
  SystemBrowserRecipeSkeletonPreviewRequest,
  SystemBrowserScreenshotRequest,
  SystemBrowserSiteRequest,
  SystemBrowserWorkspaceArtifactsRequest,
  SystemDefaultEditorOption,
  SystemFileChangePreviewResult,
  SystemFileChangeRequest,
  SystemOpenPathResult,
  SystemOverview,
  SystemPathActionRequest,
  SystemProjectRescanResult,
  SystemRelaunchAppRequest,
  SystemRevealPathResult,
  SystemRollbackFileChangeResult,
  SystemRestoreFileChangeResult,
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
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSwitchBranchRequest,
  SystemWorkspaceGitSwitchBranchResult,
  SystemWorkspaceRootMutationRequest,
} from '@shared/types'
import type { SystemService } from '../services/system/SystemService'
import {
  normalizeSystemBrowserScreenshotRequest,
  normalizeSystemFileChangeRequest,
  normalizeSystemPathActionRequest,
  normalizeSystemSessionRequest,
  normalizeSystemWorkspaceGitActionRequest,
  normalizeSystemWorkspaceGitCommitMessageRequest,
  normalizeSystemWorkspaceGitCommitRequest,
  normalizeSystemWorkspaceGitCreateBranchRequest,
  normalizeSystemWorkspaceGitDiffRequest,
  normalizeSystemWorkspaceGitFileActionRequest,
  normalizeSystemWorkspaceGitLogRequest,
  normalizeSystemWorkspaceGitSwitchBranchRequest,
  normalizeSystemWorkspaceRootMutationRequest,
  resolveSystemIpcSessionId,
} from './SystemIpcRequestNormalizer'

const MicrophoneSettingsUrlByPlatform: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
}

export class SystemIpcAdapter {
  private readonly log = Log.tag('SystemIpcAdapter')
  private registered = false

  constructor(private readonly systemService: SystemService) {}

  register(): void {
    if (this.registered) return

    ipcMain.handle(IpcChannel.System_GetOverview, (event, request?: SystemSessionRequest) =>
      Result.wrap(
        async (): Promise<SystemOverview> =>
          this.systemService.getOverview(resolveSystemIpcSessionId(event, request?.sessionId))
      )
    )

    ipcMain.handle(IpcChannel.System_ListDefaultEditors, () =>
      Result.wrap(
        async (): Promise<SystemDefaultEditorOption[]> => this.systemService.listDefaultEditors()
      )
    )

    ipcMain.handle(
      IpcChannel.System_GetBrowserWorkspaceArtifacts,
      (event, request?: SystemBrowserWorkspaceArtifactsRequest) =>
        Result.wrap(async (): Promise<BrowserWorkspaceArtifactsOverview> => {
          const sessionId = resolveSystemIpcSessionId(event, request?.sessionId)
          return this.systemService.getBrowserWorkspaceArtifacts(
            sessionId,
            request?.kind,
            request?.limit
          )
        })
    )

    ipcMain.handle(
      IpcChannel.System_GetBrowserRecipeSkeletonPreview,
      (event, request: SystemBrowserRecipeSkeletonPreviewRequest) =>
        Result.wrap(
          async (): Promise<BrowserRecipeSkeletonPreview> =>
            this.systemService.getBrowserRecipeSkeletonPreview(
              resolveSystemIpcSessionId(event, request.sessionId),
              request.path
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_AttachBrowserPage,
      (event, request: SystemBrowserPagePresentationRequest) =>
        Result.wrap(
          async (): Promise<BrowserPageWindowState> =>
            this.systemService.attachBrowserPage({
              ...request,
              sessionId: resolveSystemIpcSessionId(event, request.sessionId),
            })
        )
    )

    ipcMain.handle(
      IpcChannel.System_DetachBrowserPage,
      (event, request?: SystemSessionRequest | string) =>
        Result.wrap(
          async (): Promise<BrowserPageWindowState> =>
            this.systemService.detachBrowserPage(
              normalizeSystemSessionRequest(event, request).sessionId
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_NavigateBrowserPage,
      (event, request: SystemBrowserPageNavigationRequest) =>
        Result.wrap(
          async (): Promise<BrowserPageNavigationResult> =>
            this.systemService.navigateBrowserPage({
              ...request,
              sessionId: resolveSystemIpcSessionId(event, request.sessionId),
            })
        )
    )

    ipcMain.handle(IpcChannel.System_EnterBrowserSite, (event, request: SystemBrowserSiteRequest) =>
      Result.wrap(
        async (): Promise<SystemOverview> =>
          this.systemService.enterBrowserSite({
            ...request,
            sessionId: resolveSystemIpcSessionId(event, request.sessionId),
          })
      )
    )

    ipcMain.handle(
      IpcChannel.System_CaptureBrowserPageScreenshot,
      (event, request?: SystemBrowserScreenshotRequest | string) =>
        Result.wrap(
          async (): Promise<BrowserScreenshotArtifact> =>
            this.systemService.captureBrowserPageScreenshot(
              normalizeSystemBrowserScreenshotRequest(event, request)
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_LeaveBrowserSite,
      (event, request?: SystemSessionRequest | string) =>
        Result.wrap(
          async (): Promise<SystemOverview> =>
            this.systemService.leaveBrowserSite(
              normalizeSystemSessionRequest(event, request).sessionId
            )
        )
    )

    ipcMain.handle(IpcChannel.System_OpenPath, (event, request: SystemPathActionRequest | string) =>
      Result.wrap(
        async (): Promise<SystemOpenPathResult> =>
          this.systemService.openPath(normalizeSystemPathActionRequest(event, request))
      )
    )

    ipcMain.handle(
      IpcChannel.System_RevealPath,
      (event, request: SystemPathActionRequest | string) =>
        Result.wrap(
          async (): Promise<SystemRevealPathResult> =>
            this.systemService.revealPath(normalizeSystemPathActionRequest(event, request))
        )
    )

    ipcMain.handle(
      IpcChannel.System_GetFileChangePreview,
      (event, request: SystemFileChangeRequest) =>
        Result.wrap(
          async (): Promise<SystemFileChangePreviewResult> =>
            this.systemService.getFileChangePreview(
              normalizeSystemFileChangeRequest(event, request)
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_RollbackFileChange,
      (event, request: SystemFileChangeRequest) =>
        Result.wrap(
          async (): Promise<SystemRollbackFileChangeResult> =>
            this.systemService.rollbackFileChange(
              normalizeSystemFileChangeRequest(event, request)
            )
        )
    )

    ipcMain.handle(IpcChannel.System_RestoreFileChange, (event, request: SystemFileChangeRequest) =>
      Result.wrap(
        async (): Promise<SystemRestoreFileChangeResult> =>
          this.systemService.restoreFileChange(normalizeSystemFileChangeRequest(event, request))
      )
    )

    ipcMain.handle(IpcChannel.System_GetDevelopmentWorkspaceRoot, () =>
      Result.wrap(
        async (): Promise<string | null> => this.systemService.getDevelopmentWorkspaceRoot()
      )
    )

    ipcMain.handle(IpcChannel.System_CaptureWindow, (event) =>
      Result.wrap(
        async (): Promise<SystemWindowScreenshotResult> => this.captureSenderWindow(event)
      )
    )

    ipcMain.handle(IpcChannel.System_RelaunchApp, (_event, request?: SystemRelaunchAppRequest) =>
      Result.wrap(async (): Promise<void> => this.relaunchDevelopmentApp(request))
    )

    ipcMain.handle(IpcChannel.System_OpenMicrophoneSettings, () =>
      Result.wrap(async (): Promise<void> => this.openMicrophoneSettings())
    )

    ipcMain.handle(IpcChannel.System_PickDirectory, () =>
      Result.wrap(async (): Promise<string | null> => this.pickDirectory())
    )

    ipcMain.handle(
      IpcChannel.System_RescanProjectDiscovery,
      (event, request?: SystemSessionRequest) =>
        Result.wrap(
          async (): Promise<SystemProjectRescanResult> =>
            this.systemService.rescanProjectDiscovery(
              resolveSystemIpcSessionId(event, request?.sessionId)
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_DeleteSession,
      (event, request?: SystemSessionRequest | string) =>
        Result.wrap(
          async (): Promise<void> =>
            this.systemService.deleteSession(
              normalizeSystemSessionRequest(event, request).sessionId
            )
        )
    )

    ipcMain.handle(IpcChannel.System_RefreshShellEnvironment, () =>
      Result.wrap(
        async (): Promise<SystemShellEnvironmentRefreshResult> =>
          this.systemService.refreshShellEnvironment()
      )
    )

    ipcMain.handle(IpcChannel.System_InstallTool, (_event, request: SystemToolInstallRequest) =>
      Result.wrap(
        async (): Promise<SystemToolInstallResult> => this.systemService.installTool(request)
      )
    )

    ipcMain.handle(
      IpcChannel.System_AddWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest | string) =>
        Result.wrap(
          async (): Promise<SystemOverview> =>
            this.systemService.addWorkspaceRoot(
              normalizeSystemWorkspaceRootMutationRequest(event, request)
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_RemoveWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest | string) =>
        Result.wrap(
          async (): Promise<SystemOverview> =>
            this.systemService.removeWorkspaceRoot(
              normalizeSystemWorkspaceRootMutationRequest(event, request)
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_SetActiveWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest | string) =>
        Result.wrap(
          async (): Promise<SystemOverview> =>
            this.systemService.setActiveWorkspaceRoot(
              normalizeSystemWorkspaceRootMutationRequest(event, request)
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_GetWorkspaceGitSummary,
      (event, request?: SystemSessionRequest | string) =>
        Result.wrap(
          async (): Promise<SystemWorkspaceGitSummary> =>
            this.systemService.getWorkspaceGitSummary(
              normalizeSystemSessionRequest(event, request).sessionId
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_GetWorkspaceGitDiff,
      (event, request: SystemWorkspaceGitDiffRequest) =>
        Result.wrap(
          async (): Promise<SystemWorkspaceGitDiffResult> =>
            this.systemService.getWorkspaceGitDiff(
              normalizeSystemWorkspaceGitDiffRequest(event, request)
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_GetWorkspaceGitLog,
      (event, request: SystemWorkspaceGitLogRequest) =>
        Result.wrap(
          async (): Promise<SystemWorkspaceGitLogResult> =>
            this.systemService.getWorkspaceGitLog(
              normalizeSystemWorkspaceGitLogRequest(event, request)
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_GenerateWorkspaceGitCommitMessage,
      (event, request: SystemWorkspaceGitCommitMessageRequest) =>
        Result.wrap(
          async (): Promise<SystemWorkspaceGitCommitMessageResult> =>
            this.systemService.getWorkspaceGitCommitMessage(
              normalizeSystemWorkspaceGitCommitMessageRequest(event, request)
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_CommitWorkspaceGitChanges,
      (event, request?: SystemWorkspaceGitCommitRequest | string) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitCommitResult> => {
          const normalized = normalizeSystemWorkspaceGitCommitRequest(event, request)
          return this.systemService.commitWorkspaceGitChanges(
            normalized.sessionId,
            normalized.locale,
            normalized.message,
            normalized.paths
          )
        })
    )

    ipcMain.handle(
      IpcChannel.System_PerformWorkspaceGitFileAction,
      (event, request: SystemWorkspaceGitFileActionRequest) =>
        Result.wrap(
          async (): Promise<SystemWorkspaceGitFileActionResult> =>
            this.systemService.performWorkspaceGitFileAction(
              normalizeSystemWorkspaceGitFileActionRequest(event, request)
            )
        )
    )

    ipcMain.handle(
      IpcChannel.System_SwitchWorkspaceGitBranch,
      (event, request: SystemWorkspaceGitSwitchBranchRequest) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitSwitchBranchResult> => {
          const normalized = normalizeSystemWorkspaceGitSwitchBranchRequest(event, request)
          return this.systemService.switchWorkspaceGitBranch(
            normalized.sessionId,
            normalized.branch,
            normalized.create,
            normalized.locale
          )
        })
    )

    ipcMain.handle(
      IpcChannel.System_CreateWorkspaceGitBranch,
      (event, request: SystemWorkspaceGitCreateBranchRequest) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitCreateBranchResult> => {
          const normalized = normalizeSystemWorkspaceGitCreateBranchRequest(event, request)
          return this.systemService.createWorkspaceGitBranch(
            normalized.sessionId,
            normalized.branch
          )
        })
    )

    ipcMain.handle(
      IpcChannel.System_PerformWorkspaceGitAction,
      (event, request: SystemWorkspaceGitActionRequest) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitActionResult> => {
          const normalized = normalizeSystemWorkspaceGitActionRequest(event, request)
          return this.systemService.performWorkspaceGitAction(
            normalized.sessionId,
            normalized.action
          )
        })
    )

    this.registered = true
  }

  private async captureSenderWindow(
    event: IpcMainInvokeEvent
  ): Promise<SystemWindowScreenshotResult> {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) {
      throw new Error('当前窗口不可用，无法截图。')
    }

    const image = await win.capturePage()
    const size = image.getSize()

    return {
      dataUrl: image.toDataURL(),
      width: size.width,
      height: size.height,
      capturedAt: Date.now(),
    }
  }

  private async relaunchDevelopmentApp(request?: SystemRelaunchAppRequest): Promise<void> {
    if (process.env.NODE_ENV !== 'development') {
      throw new Error('应用自身重启只允许在开发模式使用。')
    }

    this.log.info('development app relaunch requested', {
      reason: request?.reason ?? null,
    })
    setTimeout(() => {
      app.relaunch()
      app.quit()
    }, 120)
  }

  private async openMicrophoneSettings(): Promise<void> {
    const settingsUrl = MicrophoneSettingsUrlByPlatform[process.platform]

    if (!settingsUrl) {
      throw new AppError('PLATFORM', '当前系统不支持直接打开麦克风权限设置')
    }

    await shell.openExternal(settingsUrl)
  }

  private async pickDirectory(): Promise<string | null> {
    const result = await dialog.showOpenDialog({
      title: '选择工作区目录',
      properties: ['openDirectory', 'createDirectory'],
    })

    const selectedPath = result.canceled ? null : (result.filePaths[0] ?? null)
    this.log.info('system directory picker completed', {
      canceled: result.canceled,
      selectedPath,
    })
    return selectedPath
  }
}
