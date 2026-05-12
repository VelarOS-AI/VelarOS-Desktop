import { app, BrowserWindow, dialog, shell, type IpcMainInvokeEvent } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { AppError } from '@shared/error'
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
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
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
  SystemWorkspaceGitSummaryAtPathRequest,
  SystemWorkspaceGitSummariesResult,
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
  normalizeSystemWorkspaceGitSummaryAtPathRequest,
  normalizeSystemWorkspaceGitSwitchBranchRequest,
  normalizeSystemWorkspaceRootMutationRequest,
  resolveSystemIpcSessionId,
} from './SystemIpcRequestNormalizer'
import { BaseIpcAdapter } from './BaseIpcAdapter'

/** 各平台麦克风权限设置页 URL。 */
const MicrophoneSettingsUrlByPlatform: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
}

/**
 * 系统 IPC 适配器。
 *
 * 聚合系统概览、浏览器页面、路径操作、文件变更、工作区 root、git 和系统工具等通道。
 * 这层只负责 session 归一化、Electron 原生能力调用和 Result 包装，具体业务委托给 SystemService。
 */
export class SystemIpcAdapter extends BaseIpcAdapter {
  private readonly log = Log.tag('SystemIpcAdapter')

  constructor(private readonly systemService: SystemService) {
    super()
  }

  /** 注册所有 System_* IPC channel。 */
  protected registerHandlers(): void {
    // ─── 系统概览与设置选项 ───────────────────────────────────────────────
    this.handleResult(
      IpcChannel.System_GetOverview,
      (event, request?: SystemSessionRequest): SystemOverview =>
        this.systemService.getOverview(resolveSystemIpcSessionId(event, request?.sessionId))
    )

    this.handleResult(
      IpcChannel.System_ListDefaultEditors,
      (): Promise<SystemDefaultEditorOption[]> => this.systemService.listDefaultEditors()
    )

    // ─── Browser workspace / browser page ────────────────────────────────
    this.handleResult(
      IpcChannel.System_GetBrowserWorkspaceArtifacts,
      async (
        event,
        request?: SystemBrowserWorkspaceArtifactsRequest
      ): Promise<BrowserWorkspaceArtifactsOverview> => {
        const sessionId = resolveSystemIpcSessionId(event, request?.sessionId)
        // artifacts 按会话隔离，kind/limit 只作为可选过滤条件。
        return this.systemService.getBrowserWorkspaceArtifacts(
          sessionId,
          request?.kind,
          request?.limit
        )
      }
    )

    this.handleResult(
      IpcChannel.System_GetBrowserRecipeSkeletonPreview,
      (
        event,
        request: SystemBrowserRecipeSkeletonPreviewRequest
      ): Promise<BrowserRecipeSkeletonPreview> =>
        this.systemService.getBrowserRecipeSkeletonPreview(
          resolveSystemIpcSessionId(event, request.sessionId),
          request.path
        )
    )

    this.handleResult(
      IpcChannel.System_AttachBrowserPage,
      (event, request: SystemBrowserPagePresentationRequest): Promise<BrowserPageWindowState> =>
        this.systemService.attachBrowserPage({
          ...request,
          // renderer 可能省略 sessionId，统一回退到发送窗口绑定的 session。
          sessionId: resolveSystemIpcSessionId(event, request.sessionId),
        })
    )

    this.handleResult(
      IpcChannel.System_DetachBrowserPage,
      (event, request?: SystemSessionRequest): Promise<BrowserPageWindowState> =>
        this.systemService.detachBrowserPage(
          normalizeSystemSessionRequest(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_NavigateBrowserPage,
      (event, request: SystemBrowserPageNavigationRequest): Promise<BrowserPageNavigationResult> =>
        this.systemService.navigateBrowserPage({
          ...request,
          // 浏览器页面操作必须归属到同一个 session。
          sessionId: resolveSystemIpcSessionId(event, request.sessionId),
        })
    )

    this.handleResult(
      IpcChannel.System_EnterBrowserSite,
      (event, request: SystemBrowserSiteRequest): SystemOverview =>
        this.systemService.enterBrowserSite({
          ...request,
          // 进入 browser site 会更新系统概览中的页面状态。
          sessionId: resolveSystemIpcSessionId(event, request.sessionId),
        })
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
        this.systemService.leaveBrowserSite(normalizeSystemSessionRequest(event, request).sessionId)
    )

    // ─── 路径和文件变更 ──────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.System_OpenPath,
      (event, request: SystemPathActionRequest): Promise<SystemOpenPathResult> =>
        this.systemService.openPath(normalizeSystemPathActionRequest(event, request))
    )

    this.handleResult(
      IpcChannel.System_RevealPath,
      (event, request: SystemPathActionRequest): Promise<SystemRevealPathResult> =>
        this.systemService.revealPath(normalizeSystemPathActionRequest(event, request))
    )

    this.handleResult(
      IpcChannel.System_ReadLocalAttachmentFile,
      (
        event,
        request: SystemLocalAttachmentFileRequest
      ): Promise<SystemLocalAttachmentFileResult> =>
        this.systemService.readLocalAttachmentFile({
          ...request,
          sessionId: resolveSystemIpcSessionId(event, request.sessionId),
        })
    )

    this.handleResult(
      IpcChannel.System_GetFileChangePreview,
      (event, request: SystemFileChangeRequest): Promise<SystemFileChangePreviewResult> =>
        this.systemService.getFileChangePreview(normalizeSystemFileChangeRequest(event, request))
    )

    this.handleResult(
      IpcChannel.System_RollbackFileChange,
      (event, request: SystemFileChangeRequest): Promise<SystemRollbackFileChangeResult> =>
        this.systemService.rollbackFileChange(normalizeSystemFileChangeRequest(event, request))
    )

    this.handleResult(
      IpcChannel.System_RestoreFileChange,
      (event, request: SystemFileChangeRequest): Promise<SystemRestoreFileChangeResult> =>
        this.systemService.restoreFileChange(normalizeSystemFileChangeRequest(event, request))
    )

    // ─── 本机/应用级操作 ─────────────────────────────────────────────────
    this.handleResult(IpcChannel.System_GetDevelopmentWorkspaceRoot, (): string | null =>
      this.systemService.getDevelopmentWorkspaceRoot()
    )

    this.handleResult(
      IpcChannel.System_CaptureWindow,
      (event): Promise<SystemWindowScreenshotResult> => this.captureSenderWindow(event)
    )

    this.handleResult(
      IpcChannel.System_RelaunchApp,
      (_event, request?: SystemRelaunchAppRequest): Promise<void> =>
        this.relaunchDevelopmentApp(request)
    )

    this.handleResult(
      IpcChannel.System_OpenMicrophoneSettings,
      (): Promise<void> => this.openMicrophoneSettings()
    )

    this.handleResult(
      IpcChannel.System_PickDirectory,
      (): Promise<string | null> => this.pickDirectory()
    )

    // ─── 项目发现、会话和 shell 环境 ─────────────────────────────────────
    this.handleResult(
      IpcChannel.System_RescanProjectDiscovery,
      (event, request?: SystemSessionRequest): Promise<SystemProjectRescanResult> =>
        this.systemService.rescanProjectDiscovery(
          resolveSystemIpcSessionId(event, request?.sessionId)
        )
    )

    this.handleResult(
      IpcChannel.System_DeleteSession,
      (event, request?: SystemSessionRequest): Promise<void> =>
        this.systemService.deleteSession(normalizeSystemSessionRequest(event, request).sessionId)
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

    // ─── 工作区 roots ────────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.System_AddWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
        this.systemService.addWorkspaceRoot(
          normalizeSystemWorkspaceRootMutationRequest(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_RemoveWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
        this.systemService.removeWorkspaceRoot(
          normalizeSystemWorkspaceRootMutationRequest(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_SetActiveWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
        this.systemService.setActiveWorkspaceRoot(
          normalizeSystemWorkspaceRootMutationRequest(event, request)
        )
    )

    // ─── Git ─────────────────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.System_GetWorkspaceGitSummary,
      (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitSummary> =>
        this.systemService.getWorkspaceGitSummary(
          normalizeSystemSessionRequest(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitSummaryAtPath,
      (event, request: SystemWorkspaceGitSummaryAtPathRequest): Promise<SystemWorkspaceGitSummary> =>
        this.systemService.getWorkspaceGitSummaryAtPath(
          normalizeSystemWorkspaceGitSummaryAtPathRequest(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitSummaries,
      (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitSummariesResult> =>
        this.systemService.getWorkspaceGitSummaries(
          normalizeSystemSessionRequest(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitDiff,
      (event, request: SystemWorkspaceGitDiffRequest): Promise<SystemWorkspaceGitDiffResult> =>
        this.systemService.getWorkspaceGitDiff(
          normalizeSystemWorkspaceGitDiffRequest(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitLog,
      (event, request: SystemWorkspaceGitLogRequest): Promise<SystemWorkspaceGitLogResult> =>
        this.systemService.getWorkspaceGitLog(normalizeSystemWorkspaceGitLogRequest(event, request))
    )

    this.handleResult(
      IpcChannel.System_GenerateWorkspaceGitCommitMessage,
      (
        event,
        request: SystemWorkspaceGitCommitMessageRequest
      ): Promise<SystemWorkspaceGitCommitMessageResult> =>
        this.systemService.getWorkspaceGitCommitMessage(
          normalizeSystemWorkspaceGitCommitMessageRequest(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_CommitWorkspaceGitChanges,
      async (
        event,
        request?: SystemWorkspaceGitCommitRequest
      ): Promise<SystemWorkspaceGitCommitResult> => {
        const normalized = normalizeSystemWorkspaceGitCommitRequest(event, request)
        // commit 需要拆开传参以兼容 SystemService 现有方法签名。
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
        this.systemService.performWorkspaceGitFileAction(
          normalizeSystemWorkspaceGitFileActionRequest(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_SwitchWorkspaceGitBranch,
      async (
        event,
        request: SystemWorkspaceGitSwitchBranchRequest
      ): Promise<SystemWorkspaceGitSwitchBranchResult> => {
        const normalized = normalizeSystemWorkspaceGitSwitchBranchRequest(event, request)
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
        const normalized = normalizeSystemWorkspaceGitCreateBranchRequest(event, request)
        return this.systemService.createWorkspaceGitBranch(normalized.sessionId, normalized.branch)
      }
    )

    this.handleResult(
      IpcChannel.System_PerformWorkspaceGitAction,
      async (
        event,
        request: SystemWorkspaceGitActionRequest
      ): Promise<SystemWorkspaceGitActionResult> => {
        const normalized = normalizeSystemWorkspaceGitActionRequest(event, request)
        return this.systemService.performWorkspaceGitAction(normalized.sessionId, normalized.action)
      }
    )
  }

  /** 截取发送方窗口画面。 */
  private async captureSenderWindow(
    event: IpcMainInvokeEvent
  ): Promise<SystemWindowScreenshotResult> {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) {
      throw new Error('当前窗口不可用，无法截图。')
    }

    const image = await win.capturePage()
    const size = image.getSize()

    // 返回 dataUrl，renderer 可直接展示或保存。
    return {
      dataUrl: image.toDataURL(),
      width: size.width,
      height: size.height,
      capturedAt: Date.now(),
    }
  }

  /** 开发模式下重启应用。 */
  private async relaunchDevelopmentApp(request?: SystemRelaunchAppRequest): Promise<void> {
    if (process.env.NODE_ENV !== 'development') {
      throw new Error('应用自身重启只允许在开发模式使用。')
    }

    this.log.info('development app relaunch requested', {
      reason: request?.reason ?? null,
    })
    // 稍微延迟，确保 IPC result 有机会回到 renderer 后再 quit。
    setTimeout(() => {
      app.relaunch()
      app.quit()
    }, 120)
  }

  /** 打开平台对应的麦克风权限设置。 */
  private async openMicrophoneSettings(): Promise<void> {
    const settingsUrl = MicrophoneSettingsUrlByPlatform[process.platform]

    if (!settingsUrl) {
      throw new AppError('PLATFORM', '当前系统不支持直接打开麦克风权限设置')
    }

    await shell.openExternal(settingsUrl)
  }

  /** 打开目录选择器，返回用户选中的工作区目录。 */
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
