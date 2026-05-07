import { app, dialog, ipcMain, BrowserWindow, shell } from 'electron'
import { streamText } from 'ai'
import { basename } from 'path'
import { IpcChannel } from '@shared/constants/ipc'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '@shared/utils/PathContainmentHelper'
import {
  type BrowserScreenshotArtifact,
  type BrowserWorkspaceArtifactKind,
  type BrowserWorkspaceArtifactListItem,
  type BrowserWorkspaceArtifactsOverview,
  type BrowserPageNavigationResult,
  type BrowserPageWindowState,
  type BrowserRecipeSkeletonPreview,
  type AppLocale,
  type SystemFileChangePreviewResult,
  type SystemFileChangeRequest,
  type SystemBrowserPageNavigationRequest,
  type SystemBrowserPagePresentationRequest,
  type SystemBrowserSiteRequest,
  type SystemBrowserScreenshotRequest,
  type SystemBrowserWorkspaceArtifactsRequest,
  type SystemBrowserRecipeSkeletonPreviewRequest,
  type SystemDefaultEditorOption,
  type SystemOpenPathResult,
  type SystemOverview,
  type SystemPathActionRequest,
  type SystemProjectRescanResult,
  type SystemRevealPathResult,
  type SystemRelaunchAppRequest,
  type SystemRollbackFileChangeResult,
  type SystemRestoreFileChangeResult,
  type SystemShellEnvironmentRefreshResult,
  type SystemSessionRequest,
  type SystemToolInstallRequest,
  type SystemToolInstallResult,
  type SystemWindowScreenshotResult,
  type SystemWorkspaceGitActionRequest,
  type SystemWorkspaceGitActionResult,
  type SystemWorkspaceGitCommitMessageRequest,
  type SystemWorkspaceGitCommitMessageResult,
  type SystemWorkspaceGitCommitRequest,
  type SystemWorkspaceGitCommitResult,
  type SystemWorkspaceGitCreateBranchRequest,
  type SystemWorkspaceGitCreateBranchResult,
  type SystemWorkspaceGitDiffRequest,
  type SystemWorkspaceGitDiffResult,
  type SystemWorkspaceGitFileActionRequest,
  type SystemWorkspaceGitFileActionResult,
  type SystemWorkspaceGitLogRequest,
  type SystemWorkspaceGitLogResult,
  type SystemWorkspaceGitSummary,
  type SystemWorkspaceGitSwitchBranchRequest,
  type SystemWorkspaceGitSwitchBranchResult,
  type SystemWorkspaceRootMutationRequest,
  type WorkspaceGitCommitResult,
  type WorkspaceGitLineStats,
  type WorkspaceGitRemoteAction,
  type WorkspaceGitRestoreResult,
  type WorkspaceGitStatusResult,
} from '@shared/types'
import {
  BrowserWorkspaceArtifactDirectoryMap,
  BrowserWorkspaceArtifactManager,
} from '../../infrastructure/browser/BrowserWorkspaceArtifactManager'
import type { ElectronBrowserRuntime } from '../../infrastructure/browser'
import {
  assertSameBrowserOrigin,
  buildRecipeSkeletonPreview,
  normalizeBrowserRecipePath,
} from './BrowserRecipePreviewHelper'
import { SystemDomainService } from '../../domain/system'
import { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import { resolveWindowSessionId } from '../utils/WindowSessionHelper'
import { AgentModelResolver } from '../../agent/AgentModelResolver'
import type { ConfigService } from '../config/ConfigService'

const BrowserArtifactKindByDirectory = Object.fromEntries(
  Object.entries(BrowserWorkspaceArtifactDirectoryMap).map(([kind, directory]) => [
    directory,
    kind as BrowserWorkspaceArtifactKind,
  ])
) as Record<string, BrowserWorkspaceArtifactKind>
const AiSdkMaxRetries = 0
const GitCommitMessageDiffMaxChars = 60_000
const GitCommitMessageMaxFiles = 120
const GitCommitMessageSubjectMaxChars = 72
const MicrophoneSettingsUrlByPlatform: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
}

interface GitAutoSwitchSnapshot {
  commitSha: string
}

class SystemService {
  private readonly log = Log.tag('SystemService')
  private readonly modelResolver = new AgentModelResolver()
  private readonly gitAutoSwitchSnapshots = new Map<string, GitAutoSwitchSnapshot>()

  constructor(
    private readonly systemDomainService: SystemDomainService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly browserRuntime: ElectronBrowserRuntime,
    private readonly configService: ConfigService
  ) {}

  registerHandlers(): void {
    ipcMain.handle(IpcChannel.System_GetOverview, (event, request?: SystemSessionRequest) =>
      Result.wrap(async (): Promise<SystemOverview> => {
        const win = BrowserWindow.fromWebContents(event.sender)
        return this.systemDomainService.getOverview(
          resolveWindowSessionId(win?.id, request?.sessionId)
        )
      })
    )

    ipcMain.handle(IpcChannel.System_ListDefaultEditors, () =>
      Result.wrap(
        async (): Promise<SystemDefaultEditorOption[]> =>
          this.systemDomainService.listDefaultEditors()
      )
    )

    ipcMain.handle(
      IpcChannel.System_GetBrowserWorkspaceArtifacts,
      (event, request?: SystemBrowserWorkspaceArtifactsRequest) =>
        Result.wrap(async (): Promise<BrowserWorkspaceArtifactsOverview> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const sessionId = resolveWindowSessionId(win?.id, request?.sessionId)

          return this.getBrowserWorkspaceArtifacts(sessionId, request?.kind, request?.limit)
        })
    )

    ipcMain.handle(
      IpcChannel.System_GetBrowserRecipeSkeletonPreview,
      (event, request: SystemBrowserRecipeSkeletonPreviewRequest) =>
        Result.wrap(async (): Promise<BrowserRecipeSkeletonPreview> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const sessionId = resolveWindowSessionId(win?.id, request.sessionId)

          return this.getBrowserRecipeSkeletonPreview(sessionId, request.path)
        })
    )

    ipcMain.handle(
      IpcChannel.System_AttachBrowserPage,
      (event, request: SystemBrowserPagePresentationRequest) =>
        Result.wrap(async (): Promise<BrowserPageWindowState> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const sessionId = resolveWindowSessionId(win?.id, request.sessionId)
          const browserContext = this.workspaceRootService.getBrowserSiteContext(sessionId)
          if (!browserContext) {
            throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
          }

          return this.browserRuntime.presentPage(
            sessionId,
            browserContext,
            request.webContentsId,
            request.navigationHistory
          )
        })
    )

    ipcMain.handle(
      IpcChannel.System_DetachBrowserPage,
      (event, request?: SystemSessionRequest | string) =>
        Result.wrap(async (): Promise<BrowserPageWindowState> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeSessionRequest(request, win?.id)

          return this.browserRuntime.hideSession(normalized.sessionId)
        })
    )

    ipcMain.handle(
      IpcChannel.System_NavigateBrowserPage,
      (event, request: SystemBrowserPageNavigationRequest) =>
        Result.wrap(async (): Promise<BrowserPageNavigationResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const sessionId = resolveWindowSessionId(win?.id, request.sessionId)
          const browserContext = this.workspaceRootService.getBrowserSiteContext(sessionId)
          if (!browserContext) {
            throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
          }

          return this.browserRuntime.navigatePage(sessionId, browserContext, {
            action: request.action,
            url: request.url,
          })
        })
    )

    ipcMain.handle(IpcChannel.System_EnterBrowserSite, (event, request: SystemBrowserSiteRequest) =>
      Result.wrap(async (): Promise<SystemOverview> => {
        const win = BrowserWindow.fromWebContents(event.sender)
        const sessionId = resolveWindowSessionId(win?.id, request.sessionId)
        const url = request.url?.trim()
        if (!url) {
          throw new AppError('VALIDATION', '浏览器网站 URL 不能为空。')
        }

        this.workspaceRootService.enterBrowserSiteContext(sessionId, url)
        return this.systemDomainService.getOverview(sessionId)
      })
    )

    ipcMain.handle(
      IpcChannel.System_CaptureBrowserPageScreenshot,
      (event, request?: SystemBrowserScreenshotRequest | string) =>
        Result.wrap(async (): Promise<BrowserScreenshotArtifact> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeBrowserScreenshotRequest(request, win?.id)
          const browserContext = this.workspaceRootService.getBrowserSiteContext(
            normalized.sessionId
          )
          if (!browserContext) {
            throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
          }

          return this.browserRuntime.captureScreenshot(
            normalized.sessionId,
            browserContext,
            normalized
          )
        })
    )

    ipcMain.handle(
      IpcChannel.System_LeaveBrowserSite,
      (event, request?: SystemSessionRequest | string) =>
        Result.wrap(async (): Promise<SystemOverview> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeSessionRequest(request, win?.id)

          await this.browserRuntime.closeSession(normalized.sessionId)
          this.workspaceRootService.clearBrowserSiteContext(normalized.sessionId)
          return this.systemDomainService.getOverview(normalized.sessionId)
        })
    )

    ipcMain.handle(IpcChannel.System_OpenPath, (event, request: SystemPathActionRequest | string) =>
      Result.wrap(async (): Promise<SystemOpenPathResult> => {
        const win = BrowserWindow.fromWebContents(event.sender)
        const normalized = this.normalizePathRequest(request, win?.id)

        return this.workspaceRootService.runWithSessionContext(normalized.sessionId, async () =>
          this.systemDomainService.openPath(normalized.path)
        )
      })
    )

    ipcMain.handle(
      IpcChannel.System_RevealPath,
      (event, request: SystemPathActionRequest | string) =>
        Result.wrap(async (): Promise<SystemRevealPathResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizePathRequest(request, win?.id)

          return this.workspaceRootService.runWithSessionContext(normalized.sessionId, async () =>
            this.systemDomainService.revealPath(normalized.path)
          )
        })
    )

    ipcMain.handle(
      IpcChannel.System_GetFileChangePreview,
      (event, request: SystemFileChangeRequest) =>
        Result.wrap(async (): Promise<SystemFileChangePreviewResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeChangeRequest(request, win?.id)

          return this.workspaceRootService.runWithSessionContext(normalized.sessionId, () =>
            this.workspaceDomainService.getFileChangePreview(normalized.changeId)
          )
        })
    )

    ipcMain.handle(
      IpcChannel.System_RollbackFileChange,
      (event, request: SystemFileChangeRequest) =>
        Result.wrap(async (): Promise<SystemRollbackFileChangeResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeChangeRequest(request, win?.id)

          return this.workspaceRootService.runWithSessionContext(normalized.sessionId, () =>
            this.workspaceDomainService.rollbackFileChange(normalized.changeId)
          )
        })
    )

    ipcMain.handle(IpcChannel.System_RestoreFileChange, (event, request: SystemFileChangeRequest) =>
      Result.wrap(async (): Promise<SystemRestoreFileChangeResult> => {
        const win = BrowserWindow.fromWebContents(event.sender)
        const normalized = this.normalizeChangeRequest(request, win?.id)

        return this.workspaceRootService.runWithSessionContext(normalized.sessionId, () =>
          this.workspaceDomainService.restoreFileChange(normalized.changeId)
        )
      })
    )

    ipcMain.handle(IpcChannel.System_GetDevelopmentWorkspaceRoot, () =>
      Result.wrap(
        async (): Promise<string | null> => this.systemDomainService.getDevelopmentWorkspaceRoot()
      )
    )

    ipcMain.handle(IpcChannel.System_CaptureWindow, (event) =>
      Result.wrap(async (): Promise<SystemWindowScreenshotResult> => {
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
      })
    )

    ipcMain.handle(IpcChannel.System_RelaunchApp, (_event, request?: SystemRelaunchAppRequest) =>
      Result.wrap(async (): Promise<void> => {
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
      })
    )

    ipcMain.handle(IpcChannel.System_OpenMicrophoneSettings, () =>
      Result.wrap(async (): Promise<void> => {
        const settingsUrl = MicrophoneSettingsUrlByPlatform[process.platform]

        if (!settingsUrl) {
          throw new AppError('PLATFORM', '当前系统不支持直接打开麦克风权限设置')
        }

        await shell.openExternal(settingsUrl)
      })
    )

    ipcMain.handle(IpcChannel.System_PickDirectory, () =>
      Result.wrap(async (): Promise<string | null> => {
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
      })
    )

    ipcMain.handle(
      IpcChannel.System_RescanProjectDiscovery,
      (event, request?: SystemSessionRequest) =>
        Result.wrap(async (): Promise<SystemProjectRescanResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          return this.systemDomainService.rescanProjectDiscovery(
            resolveWindowSessionId(win?.id, request?.sessionId)
          )
        })
    )

    ipcMain.handle(
      IpcChannel.System_DeleteSession,
      (event, request?: SystemSessionRequest | string) =>
        Result.wrap(async (): Promise<void> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeSessionRequest(request, win?.id)
          await this.systemDomainService.deleteSession(normalized.sessionId)
        })
    )

    ipcMain.handle(IpcChannel.System_RefreshShellEnvironment, () =>
      Result.wrap(
        async (): Promise<SystemShellEnvironmentRefreshResult> =>
          this.systemDomainService.refreshShellEnvironment()
      )
    )

    ipcMain.handle(IpcChannel.System_InstallTool, (_event, request: SystemToolInstallRequest) =>
      Result.wrap(
        async (): Promise<SystemToolInstallResult> =>
          this.systemDomainService.installSystemTool(request)
      )
    )

    ipcMain.handle(
      IpcChannel.System_AddWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest | string) =>
        Result.wrap(async (): Promise<SystemOverview> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeWorkspaceRequest(request, win?.id)
          this.systemDomainService.addWorkspaceRoot(normalized.sessionId, normalized.path)
          return this.systemDomainService.getOverview(normalized.sessionId)
        })
    )

    ipcMain.handle(
      IpcChannel.System_RemoveWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest | string) =>
        Result.wrap(async (): Promise<SystemOverview> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeWorkspaceRequest(request, win?.id)
          this.systemDomainService.removeWorkspaceRoot(normalized.sessionId, normalized.path)
          return this.systemDomainService.getOverview(normalized.sessionId)
        })
    )

    ipcMain.handle(
      IpcChannel.System_SetActiveWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest | string) =>
        Result.wrap(async (): Promise<SystemOverview> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeWorkspaceRequest(request, win?.id)
          this.systemDomainService.setActiveWorkspaceRoot(normalized.sessionId, normalized.path)
          return this.systemDomainService.getOverview(normalized.sessionId)
        })
    )

    ipcMain.handle(
      IpcChannel.System_GetWorkspaceGitSummary,
      (event, request?: SystemSessionRequest | string) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitSummary> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeSessionRequest(request, win?.id)
          return this.getWorkspaceGitSummary(normalized.sessionId)
        })
    )

    ipcMain.handle(
      IpcChannel.System_GetWorkspaceGitDiff,
      (event, request: SystemWorkspaceGitDiffRequest) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitDiffResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeGitDiffRequest(request, win?.id)
          return this.getWorkspaceGitDiff(normalized)
        })
    )

    ipcMain.handle(
      IpcChannel.System_GetWorkspaceGitLog,
      (event, request: SystemWorkspaceGitLogRequest) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitLogResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeGitLogRequest(request, win?.id)
          return this.getWorkspaceGitLog(normalized)
        })
    )

    ipcMain.handle(
      IpcChannel.System_GenerateWorkspaceGitCommitMessage,
      (event, request: SystemWorkspaceGitCommitMessageRequest) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitCommitMessageResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeGitCommitMessageRequest(request, win?.id)
          return this.getWorkspaceGitCommitMessage(normalized)
        })
    )

    ipcMain.handle(
      IpcChannel.System_CommitWorkspaceGitChanges,
      (event, request?: SystemWorkspaceGitCommitRequest | string) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitCommitResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeGitCommitRequest(request, win?.id)
          return this.commitWorkspaceGitChanges(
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
        Result.wrap(async (): Promise<SystemWorkspaceGitFileActionResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeGitFileActionRequest(request, win?.id)
          return this.performWorkspaceGitFileAction(normalized)
        })
    )

    ipcMain.handle(
      IpcChannel.System_SwitchWorkspaceGitBranch,
      (event, request: SystemWorkspaceGitSwitchBranchRequest) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitSwitchBranchResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeGitSwitchBranchRequest(request, win?.id)
          return this.switchWorkspaceGitBranch(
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
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeGitCreateBranchRequest(request, win?.id)
          return this.createWorkspaceGitBranch(normalized.sessionId, normalized.branch)
        })
    )

    ipcMain.handle(
      IpcChannel.System_PerformWorkspaceGitAction,
      (event, request: SystemWorkspaceGitActionRequest) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitActionResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeGitActionRequest(request, win?.id)
          return this.performWorkspaceGitAction(normalized.sessionId, normalized.action)
        })
    )
  }

  private async getWorkspaceGitSummary(sessionId: string): Promise<SystemWorkspaceGitSummary> {
    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null
    const emptyLineStats = {
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      binaryFiles: 0,
    }

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      return {
        rootPath: overview.activeWorkspaceRoot,
        repository: false,
        checkedAt: Date.now(),
        status: null,
        branches: [],
        lineStats: emptyLineStats,
      }
    }

    try {
      const { status, branches, lineStats } = await this.workspaceRootService.runWithSessionContext(
        sessionId,
        async () => ({
          status: await this.workspaceDomainService.getGitStatus(),
          branches: await this.workspaceDomainService.listGitBranches(),
          lineStats: await this.workspaceDomainService.getGitLineStats(),
        })
      )

      return {
        rootPath: activeRoot.path,
        repository: true,
        checkedAt: Date.now(),
        status,
        branches,
        lineStats,
      }
    } catch (error) {
      const appError = AppError.from(error)
      if (appError.code === 'VALIDATION') {
        return {
          rootPath: activeRoot.path,
          repository: false,
          checkedAt: Date.now(),
          status: null,
          branches: [],
          lineStats: emptyLineStats,
        }
      }

      throw error
    }
  }

  private async getWorkspaceGitDiff(
    request: SystemWorkspaceGitDiffRequest
  ): Promise<SystemWorkspaceGitDiffResult> {
    const overview = this.systemDomainService.getOverview(request.sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      throw new AppError('VALIDATION', '当前没有可查看 Diff 的 Git 工作区。')
    }

    const diff = await this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.getGitDiff({
        commitSha: request.commitSha,
        path: request.path,
        staged: request.staged,
        maxChars: request.maxChars,
      })
    )

    return {
      rootPath: activeRoot.path,
      ...diff,
    }
  }

  private async getWorkspaceGitLog(
    request: SystemWorkspaceGitLogRequest
  ): Promise<SystemWorkspaceGitLogResult> {
    const overview = this.systemDomainService.getOverview(request.sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      throw new AppError('VALIDATION', '当前没有可查看日志的 Git 工作区。')
    }

    const commits = await this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.listGitCommits({
        branch: request.branch,
        limit: request.limit,
      })
    )

    return {
      rootPath: activeRoot.path,
      checkedAt: Date.now(),
      commits,
    }
  }

  private async commitWorkspaceGitChanges(
    sessionId: string,
    locale: AppLocale = 'zh-CN',
    message?: string,
    paths?: readonly string[]
  ): Promise<SystemWorkspaceGitCommitResult> {
    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      throw new AppError('VALIDATION', '当前没有可提交的 Git 工作区。')
    }

    const commitMessage =
      message?.trim() || (await this.generateWorkspaceGitCommitMessage(sessionId, locale, paths))
    const commit = await this.workspaceRootService.runWithSessionContext(sessionId, () =>
      this.workspaceDomainService.commitAllGitChanges(commitMessage ?? undefined, paths)
    )

    return {
      rootPath: activeRoot.path,
      commit,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  private async getWorkspaceGitCommitMessage(
    request: SystemWorkspaceGitCommitMessageRequest
  ): Promise<SystemWorkspaceGitCommitMessageResult> {
    const overview = this.systemDomainService.getOverview(request.sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      throw new AppError('VALIDATION', '当前没有可生成提交信息的 Git 工作区。')
    }

    return {
      rootPath: activeRoot.path,
      message: await this.generateWorkspaceGitCommitMessage(
        request.sessionId,
        request.locale ?? 'zh-CN',
        request.paths
      ),
    }
  }

  private async performWorkspaceGitFileAction(
    request: SystemWorkspaceGitFileActionRequest
  ): Promise<SystemWorkspaceGitFileActionResult> {
    const overview = this.systemDomainService.getOverview(request.sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      throw new AppError('VALIDATION', '当前没有可执行文件操作的 Git 工作区。')
    }

    const fileAction = await this.workspaceRootService.runWithSessionContext(
      request.sessionId,
      () => this.workspaceDomainService.performGitFileAction(request.path, request.action)
    )

    return {
      rootPath: activeRoot.path,
      fileAction,
      summary: await this.getWorkspaceGitSummary(request.sessionId),
    }
  }

  private async switchWorkspaceGitBranch(
    sessionId: string,
    branch: string,
    createBranch = false,
    locale: AppLocale = 'zh-CN'
  ): Promise<SystemWorkspaceGitSwitchBranchResult> {
    const targetBranch = branch.trim()
    if (!targetBranch) {
      throw new AppError('VALIDATION', '请选择要切换的 Git 分支。')
    }

    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      throw new AppError('VALIDATION', '当前没有可切换分支的 Git 工作区。')
    }

    const { beforeStatus, branches } = await this.workspaceRootService.runWithSessionContext(
      sessionId,
      async () => ({
        beforeStatus: await this.workspaceDomainService.getGitStatus(),
        branches: await this.workspaceDomainService.listGitBranches(),
      })
    )
    const previousBranch = beforeStatus.branch
    let autoCommit: WorkspaceGitCommitResult | null = null
    let restoredAutoCommit: WorkspaceGitRestoreResult | null = null

    if (!previousBranch) {
      throw new AppError('VALIDATION', '当前 Git 工作区没有可识别的本地分支。')
    }

    const branchExists = branches.some((entry) => entry.name === targetBranch)
    if (createBranch && branchExists) {
      throw new AppError('VALIDATION', `本地分支已存在：${targetBranch}`)
    }

    if (!createBranch && !branchExists) {
      throw new AppError('VALIDATION', `找不到本地分支：${targetBranch}`)
    }

    if (createBranch || previousBranch !== targetBranch) {
      if (!beforeStatus.isClean) {
        autoCommit = await this.workspaceRootService.runWithSessionContext(sessionId, () =>
          this.workspaceDomainService.commitAllGitChanges(
            this.buildGitSwitchAutoCommitMessage(previousBranch, targetBranch, locale)
          )
        )
        this.gitAutoSwitchSnapshots.set(
          this.getGitAutoSwitchSnapshotKey(activeRoot.path, previousBranch),
          {
            commitSha: autoCommit.commitSha,
          }
        )
      }

      await this.workspaceRootService.runWithSessionContext(sessionId, () =>
        this.workspaceDomainService.switchGitBranch(targetBranch, {
          create: createBranch,
        })
      )
    }

    restoredAutoCommit = await this.restoreGitAutoSwitchSnapshotIfCurrent(
      sessionId,
      activeRoot.path,
      targetBranch
    )

    return {
      rootPath: activeRoot.path,
      previousBranch,
      branch: targetBranch,
      autoCommit,
      restoredAutoCommit,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  private async createWorkspaceGitBranch(
    sessionId: string,
    branch: string
  ): Promise<SystemWorkspaceGitCreateBranchResult> {
    const targetBranch = branch.trim()
    if (!targetBranch) {
      throw new AppError('VALIDATION', '请输入要创建的 Git 分支。')
    }

    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      throw new AppError('VALIDATION', '当前没有可创建分支的 Git 工作区。')
    }

    const currentStatus = await this.workspaceRootService.runWithSessionContext(sessionId, () =>
      this.workspaceDomainService.getGitStatus()
    )

    await this.workspaceRootService.runWithSessionContext(sessionId, () =>
      this.workspaceDomainService.createGitBranch(targetBranch)
    )

    return {
      rootPath: activeRoot.path,
      currentBranch: currentStatus.branch,
      branch: targetBranch,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  private async performWorkspaceGitAction(
    sessionId: string,
    action: WorkspaceGitRemoteAction
  ): Promise<SystemWorkspaceGitActionResult> {
    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      throw new AppError('VALIDATION', '当前没有可执行 Git 操作的工作区。')
    }

    const result = await this.workspaceRootService.runWithSessionContext(sessionId, () => {
      switch (action) {
        case 'update':
          return this.workspaceDomainService.updateCurrentGitBranch()
        case 'upload':
          return this.workspaceDomainService.uploadCurrentGitBranch()
        default:
          throw new AppError('VALIDATION', '不支持的 Git 操作。')
      }
    })

    return {
      rootPath: activeRoot.path,
      action: result,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  private async restoreGitAutoSwitchSnapshotIfCurrent(
    sessionId: string,
    rootPath: string,
    branch: string
  ): Promise<WorkspaceGitRestoreResult | null> {
    const snapshotKey = this.getGitAutoSwitchSnapshotKey(rootPath, branch)
    const snapshot = this.gitAutoSwitchSnapshots.get(snapshotKey)
    if (!snapshot) {
      return null
    }

    const restored = await this.workspaceRootService.runWithSessionContext(sessionId, async () => {
      const status = await this.workspaceDomainService.getGitStatus()
      if (status.branch !== branch || !status.isClean) {
        return null
      }

      return this.workspaceDomainService.restoreGitCommitToWorkingTree(snapshot.commitSha)
    })

    this.gitAutoSwitchSnapshots.delete(snapshotKey)
    return restored
  }

  private getGitAutoSwitchSnapshotKey(rootPath: string, branch: string): string {
    return `${rootPath}\0${branch}`
  }

  private buildGitSwitchAutoCommitMessage(
    previousBranch: string,
    targetBranch: string,
    locale: AppLocale
  ): string {
    const message =
      locale === 'zh-CN'
        ? `切换到 ${targetBranch} 前自动保存 ${previousBranch}`
        : `Auto-save ${previousBranch} before switching to ${targetBranch}`

    return message.length <= GitCommitMessageSubjectMaxChars
      ? message
      : `${message.slice(0, GitCommitMessageSubjectMaxChars - 3).trimEnd()}...`
  }

  private async generateWorkspaceGitCommitMessage(
    sessionId: string,
    locale: AppLocale,
    paths?: readonly string[]
  ): Promise<string | null> {
    try {
      const snapshot = await this.workspaceRootService.runWithSessionContext(
        sessionId,
        async () => {
          const status = await this.workspaceDomainService.getGitStatus()
          const lineStats = await this.workspaceDomainService.getGitLineStats()
          const diff = await this.getCommitMessageDiff(paths)

          return {
            status: this.scopeCommitMessageStatus(status, paths),
            lineStats,
            diff,
          }
        }
      )

      if (snapshot.status.isClean) {
        return null
      }

      const chatConfig = this.configService.getChatConfig()
      const systemConfig = this.configService.getSystemConfig()
      const runtime = await this.modelResolver.resolve(chatConfig, systemConfig)
      return this.normalizeCommitMessage(
        await this.generateCommitMessageText({
          model: runtime.provider(runtime.model, runtime.modelRequestOptions),
          prompt: this.buildCommitMessagePrompt(snapshot, locale),
          locale,
        })
      )
    } catch (error) {
      this.log.debug('model commit message generation failed; using fallback message', {
        error: AppError.getMessage(error),
      })
      return null
    }
  }

  private async generateCommitMessageText(args: {
    model: Parameters<typeof streamText>[0]['model']
    prompt: string
    locale: AppLocale
  }): Promise<string> {
    const stream = streamText({
      model: args.model,
      system: [
        'You write concise Git commit subject lines.',
        'Return exactly one line. Do not wrap it in quotes. Do not output markdown.',
        'Use imperative mood when writing English. Keep it under 72 characters.',
        args.locale === 'zh-CN'
          ? 'Prefer concise Simplified Chinese unless the changed files are clearly English-only.'
          : 'Prefer concise English unless the changed files are clearly Chinese-only.',
      ].join('\n'),
      messages: [
        {
          role: 'user',
          content: args.prompt,
        },
      ],
      maxRetries: AiSdkMaxRetries,
      onError: () => undefined,
    })

    let text = ''
    for await (const chunk of stream.textStream) {
      text += chunk
      if (text.length > GitCommitMessageSubjectMaxChars * 3) {
        break
      }
    }

    return text
  }

  private async getCommitMessageDiff(paths?: readonly string[]): Promise<string> {
    try {
      const scopedPaths = this.normalizeCommitMessagePaths(paths)
      if (scopedPaths.length) {
        const maxCharsPerFile = Math.max(
          1000,
          Math.floor(GitCommitMessageDiffMaxChars / scopedPaths.length)
        )
        const diffs = await Promise.all(
          scopedPaths.map((path) =>
            this.workspaceDomainService
              .getGitDiff({
                path,
                maxChars: maxCharsPerFile,
              })
              .then((result) => result.diff)
              .catch(() => '')
          )
        )
        return diffs.filter(Boolean).join('\n')
      }

      return (
        await this.workspaceDomainService.getGitDiff({
          maxChars: GitCommitMessageDiffMaxChars,
        })
      ).diff
    } catch (error) {
      this.log.debug('git diff unavailable for commit message generation', {
        error: AppError.getMessage(error),
      })
      return ''
    }
  }

  private normalizeCommitMessagePaths(paths?: readonly string[]): string[] {
    if (!paths?.length) {
      return []
    }

    return [...new Set(paths.map((path) => path.trim()).filter(Boolean))]
  }

  private scopeCommitMessageStatus(
    status: WorkspaceGitStatusResult,
    paths?: readonly string[]
  ): WorkspaceGitStatusResult {
    const scopedPaths = this.normalizeCommitMessagePaths(paths)
    if (!scopedPaths.length) {
      return status
    }

    const pathSet = new Set(scopedPaths)
    const entries = status.entries.filter((entry) => pathSet.has(entry.path))
    return {
      ...status,
      isClean: entries.length === 0,
      changedFiles: entries.length,
      stagedFiles: entries.filter((entry) => entry.indexStatus !== ' ' && entry.indexStatus !== '?')
        .length,
      unstagedFiles: entries.filter(
        (entry) => entry.workTreeStatus !== ' ' && entry.workTreeStatus !== '?'
      ).length,
      untrackedFiles: entries.filter(
        (entry) => entry.indexStatus === '?' && entry.workTreeStatus === '?'
      ).length,
      entries,
    }
  }

  private buildCommitMessagePrompt(
    snapshot: {
      status: WorkspaceGitStatusResult
      lineStats: WorkspaceGitLineStats
      diff: string
    },
    locale: AppLocale
  ): string {
    const files = snapshot.status.entries
      .slice(0, GitCommitMessageMaxFiles)
      .map((entry) => `${entry.indexStatus}${entry.workTreeStatus} ${entry.path}`)
      .join('\n')
    const fileOverflow =
      snapshot.status.entries.length > GitCommitMessageMaxFiles
        ? `\n...and ${snapshot.status.entries.length - GitCommitMessageMaxFiles} more files`
        : ''
    const languageHint =
      locale === 'zh-CN' ? '请生成一行中文提交信息。' : 'Generate one English commit subject line.'

    return [
      languageHint,
      '',
      'Repository state:',
      `Branch: ${snapshot.status.branch ?? 'unknown'}`,
      `Changed files: ${snapshot.status.changedFiles}`,
      `Additions: ${snapshot.lineStats.additions}`,
      `Deletions: ${snapshot.lineStats.deletions}`,
      '',
      'Files:',
      files || '(none)',
      fileOverflow,
      '',
      'Diff:',
      snapshot.diff || '(diff unavailable; infer from file list)',
    ].join('\n')
  }

  private normalizeCommitMessage(rawText: string): string | null {
    const candidate = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('```'))

    if (!candidate) {
      return null
    }

    const normalized = candidate
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/^(commit message|subject|提交信息)[:：]\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim()

    if (!normalized) {
      return null
    }

    if (normalized.length <= GitCommitMessageSubjectMaxChars) {
      return normalized
    }

    return `${normalized.slice(0, GitCommitMessageSubjectMaxChars - 3).trimEnd()}...`
  }

  private normalizeWorkspaceRequest(
    request: SystemWorkspaceRootMutationRequest | string,
    windowId?: number
  ): SystemWorkspaceRootMutationRequest {
    if (typeof request === 'string') {
      return {
        sessionId: resolveWindowSessionId(windowId),
        path: request,
      }
    }

    return {
      sessionId: resolveWindowSessionId(windowId, request.sessionId),
      path: request.path,
    }
  }

  private async getBrowserWorkspaceArtifacts(
    sessionId: string,
    kind?: BrowserWorkspaceArtifactKind,
    limit = 80
  ): Promise<BrowserWorkspaceArtifactsOverview> {
    const browserContext = this.workspaceRootService.getBrowserSiteContext(sessionId)
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    const safeLimit = Math.min(Math.max(Math.trunc(limit || 80), 1), 300)

    return this.workspaceRootService.runWithBrowserWorkspace(
      sessionId,
      browserContext.url,
      async () => {
        const manager = new BrowserWorkspaceArtifactManager({
          readFile: (path, startLine, endLine, maxChars) =>
            this.workspaceDomainService.readFile(path, startLine, endLine, maxChars),
          writeFile: (path, content, options) =>
            this.workspaceDomainService.writeFile(path, content, options),
          listFiles: (options) => this.workspaceDomainService.listFiles(options),
        })
        const manifest = await manager.getManifest(browserContext)
        const entries = await manager.listArtifacts({
          context: browserContext,
          kind,
          limit: safeLimit,
        })
        const artifacts = entries
          .map((entry): BrowserWorkspaceArtifactListItem | null => {
            const rawRelativePath = getRelativePathInsideRoot(
              browserContext.workspaceRoot,
              entry.path
            )
            if (!rawRelativePath) {
              return null
            }
            const relativePath = toPortableRelativePath(rawRelativePath)
            const directory = relativePath.split('/')[0] ?? ''
            const artifactKind = BrowserArtifactKindByDirectory[directory]
            if (!artifactKind) {
              return null
            }

            return {
              kind: artifactKind,
              type: entry.type,
              path: entry.path,
              relativePath,
              name: basename(entry.path),
            }
          })
          .filter((entry): entry is BrowserWorkspaceArtifactListItem => !!entry)

        return {
          browserContext,
          manifest,
          artifacts,
        }
      }
    )
  }

  private async getBrowserRecipeSkeletonPreview(
    sessionId: string,
    path: string
  ): Promise<BrowserRecipeSkeletonPreview> {
    const browserContext = this.workspaceRootService.getBrowserSiteContext(sessionId)
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    const recipePath = normalizeBrowserRecipePath(path)

    return this.workspaceRootService.runWithBrowserWorkspace(
      sessionId,
      browserContext.url,
      async () => {
        const file = await this.workspaceDomainService.readFile(recipePath, 1, undefined, 500000)
        const preview = buildRecipeSkeletonPreview(recipePath, file.content)
        assertSameBrowserOrigin(preview.url, browserContext.url)
        return preview
      }
    )
  }

  private normalizeSessionRequest(
    request: SystemSessionRequest | string | undefined,
    windowId?: number
  ): SystemSessionRequest {
    if (typeof request === 'string') {
      return {
        sessionId: resolveWindowSessionId(windowId, request),
      }
    }

    return {
      sessionId: resolveWindowSessionId(windowId, request?.sessionId),
    }
  }

  private normalizeGitCommitRequest(
    request: SystemWorkspaceGitCommitRequest | string | undefined,
    windowId?: number
  ): SystemWorkspaceGitCommitRequest {
    if (typeof request === 'string') {
      return {
        sessionId: resolveWindowSessionId(windowId, request),
      }
    }

    return {
      sessionId: resolveWindowSessionId(windowId, request?.sessionId),
      locale: request?.locale,
      message: request?.message,
      paths: request?.paths,
    }
  }

  private normalizeGitCommitMessageRequest(
    request: SystemWorkspaceGitCommitMessageRequest,
    windowId?: number
  ): SystemWorkspaceGitCommitMessageRequest {
    return {
      sessionId: resolveWindowSessionId(windowId, request.sessionId),
      locale: request.locale,
      paths: request.paths,
    }
  }

  private normalizeGitDiffRequest(
    request: SystemWorkspaceGitDiffRequest,
    windowId?: number
  ): SystemWorkspaceGitDiffRequest {
    return {
      sessionId: resolveWindowSessionId(windowId, request.sessionId),
      commitSha: request.commitSha,
      path: request.path,
      staged: request.staged,
      maxChars: request.maxChars,
    }
  }

  private normalizeGitLogRequest(
    request: SystemWorkspaceGitLogRequest,
    windowId?: number
  ): SystemWorkspaceGitLogRequest {
    return {
      sessionId: resolveWindowSessionId(windowId, request.sessionId),
      branch: request.branch,
      limit: request.limit,
    }
  }

  private normalizeGitFileActionRequest(
    request: SystemWorkspaceGitFileActionRequest,
    windowId?: number
  ): SystemWorkspaceGitFileActionRequest {
    return {
      sessionId: resolveWindowSessionId(windowId, request.sessionId),
      path: request.path,
      action: request.action,
    }
  }

  private normalizeGitSwitchBranchRequest(
    request: SystemWorkspaceGitSwitchBranchRequest,
    windowId?: number
  ): SystemWorkspaceGitSwitchBranchRequest {
    return {
      sessionId: resolveWindowSessionId(windowId, request.sessionId),
      branch: request.branch,
      create: request.create,
      locale: request.locale,
    }
  }

  private normalizeGitCreateBranchRequest(
    request: SystemWorkspaceGitCreateBranchRequest,
    windowId?: number
  ): SystemWorkspaceGitCreateBranchRequest {
    return {
      sessionId: resolveWindowSessionId(windowId, request.sessionId),
      branch: request.branch,
    }
  }

  private normalizeGitActionRequest(
    request: SystemWorkspaceGitActionRequest,
    windowId?: number
  ): SystemWorkspaceGitActionRequest {
    return {
      sessionId: resolveWindowSessionId(windowId, request.sessionId),
      action: request.action,
    }
  }

  private normalizeBrowserScreenshotRequest(
    request: SystemBrowserScreenshotRequest | string | undefined,
    windowId?: number
  ): SystemBrowserScreenshotRequest {
    if (typeof request === 'string') {
      return {
        sessionId: resolveWindowSessionId(windowId, request),
      }
    }

    return {
      sessionId: resolveWindowSessionId(windowId, request?.sessionId),
      path: request?.path,
      width: this.normalizeOptionalScreenshotDimension(request?.width),
      height: this.normalizeOptionalScreenshotDimension(request?.height),
    }
  }

  private normalizeOptionalScreenshotDimension(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  }

  private normalizePathRequest(
    request: SystemPathActionRequest | string,
    windowId?: number
  ): SystemPathActionRequest {
    if (typeof request === 'string') {
      return {
        sessionId: resolveWindowSessionId(windowId),
        path: request,
      }
    }

    return {
      sessionId: resolveWindowSessionId(windowId, request.sessionId),
      path: request.path,
    }
  }

  private normalizeChangeRequest(
    request: SystemFileChangeRequest,
    windowId?: number
  ): SystemFileChangeRequest {
    return {
      sessionId: resolveWindowSessionId(windowId, request.sessionId),
      changeId: request.changeId,
    }
  }
}

export { SystemService }
