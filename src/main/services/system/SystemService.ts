import { app, dialog, ipcMain, BrowserWindow } from 'electron'
import { basename, relative, sep } from 'path'
import { IpcChannel } from '@shared/constants/ipc'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import {
  type BrowserScreenshotArtifact,
  type BrowserWorkspaceArtifactKind,
  type BrowserWorkspaceArtifactListItem,
  type BrowserWorkspaceArtifactsOverview,
  type BrowserPageWindowState,
  type BrowserRecipeSkeletonPreview,
  type SystemFileChangePreviewResult,
  type SystemFileChangeRequest,
  type SystemBrowserPagePresentationRequest,
  type SystemBrowserSiteRequest,
  type SystemBrowserScreenshotRequest,
  type SystemBrowserWorkspaceArtifactsRequest,
  type SystemBrowserRecipeSkeletonPreviewRequest,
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
  type SystemWindowScreenshotResult,
  type SystemWorkspaceGitCommitResult,
  type SystemWorkspaceGitSummary,
  type SystemWorkspaceRootMutationRequest,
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

const BrowserArtifactKindByDirectory = Object.fromEntries(
  Object.entries(BrowserWorkspaceArtifactDirectoryMap).map(([kind, directory]) => [
    directory,
    kind as BrowserWorkspaceArtifactKind,
  ])
) as Record<string, BrowserWorkspaceArtifactKind>

class SystemService {
  private readonly log = Log.tag('SystemService')

  constructor(
    private readonly systemDomainService: SystemDomainService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly browserRuntime: ElectronBrowserRuntime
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

    ipcMain.handle(
      IpcChannel.System_GetBrowserWorkspaceArtifacts,
      (event, request?: SystemBrowserWorkspaceArtifactsRequest) =>
        Result.wrap(async (): Promise<BrowserWorkspaceArtifactsOverview> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const sessionId = resolveWindowSessionId(win?.id, request?.sessionId)

          return this.getBrowserWorkspaceArtifacts(
            sessionId,
            request?.kind,
            request?.limit
          )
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
          if (!win) {
            throw new AppError('VALIDATION', '当前窗口不可用，无法嵌入浏览器页面。')
          }

          const sessionId = resolveWindowSessionId(win.id, request.sessionId)
          const browserContext = this.workspaceRootService.getBrowserSiteContext(sessionId)
          if (!browserContext) {
            throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
          }

          return this.browserRuntime.presentPage(sessionId, browserContext, win, request.bounds)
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

    ipcMain.handle(
      IpcChannel.System_RestoreFileChange,
      (event, request: SystemFileChangeRequest) =>
        Result.wrap(async (): Promise<SystemRestoreFileChangeResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeChangeRequest(request, win?.id)

          return this.workspaceRootService.runWithSessionContext(normalized.sessionId, () =>
            this.workspaceDomainService.restoreFileChange(normalized.changeId)
          )
        })
    )

    ipcMain.handle(IpcChannel.System_GetDevelopmentWorkspaceRoot, () =>
      Result.wrap(async (): Promise<string | null> =>
        this.systemDomainService.getDevelopmentWorkspaceRoot()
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
      IpcChannel.System_CommitWorkspaceGitChanges,
      (event, request?: SystemSessionRequest | string) =>
        Result.wrap(async (): Promise<SystemWorkspaceGitCommitResult> => {
          const win = BrowserWindow.fromWebContents(event.sender)
          const normalized = this.normalizeSessionRequest(request, win?.id)
          return this.commitWorkspaceGitChanges(normalized.sessionId)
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
        lineStats: emptyLineStats,
      }
    }

    try {
      const { status, lineStats } = await this.workspaceRootService.runWithSessionContext(
        sessionId,
        async () => ({
          status: await this.workspaceDomainService.getGitStatus(),
          lineStats: await this.workspaceDomainService.getGitLineStats(),
        })
      )

      return {
        rootPath: activeRoot.path,
        repository: true,
        checkedAt: Date.now(),
        status,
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
          lineStats: emptyLineStats,
        }
      }

      throw error
    }
  }

  private async commitWorkspaceGitChanges(
    sessionId: string
  ): Promise<SystemWorkspaceGitCommitResult> {
    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      throw new AppError('VALIDATION', '当前没有可提交的 Git 工作区。')
    }

    const commit = await this.workspaceRootService.runWithSessionContext(sessionId, () =>
      this.workspaceDomainService.commitAllGitChanges()
    )

    return {
      rootPath: activeRoot.path,
      commit,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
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
            const relativePath = relative(browserContext.workspaceRoot, entry.path)
              .split(sep)
              .join('/')
            const directory = relativePath.split('/')[0] ?? ''
            const artifactKind = BrowserArtifactKindByDirectory[directory]
            if (!artifactKind || relativePath.startsWith('../') || relativePath === '..') {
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
