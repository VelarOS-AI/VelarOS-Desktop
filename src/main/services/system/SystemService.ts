import { app, dialog, ipcMain, BrowserWindow } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import {
  type SystemFileChangePreviewResult,
  type SystemFileChangeRequest,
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
  type SystemWorkspaceRootMutationRequest,
} from '@shared/types'
import { SystemDomainService } from '../../domain/system'
import { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import { resolveWindowSessionId } from '../utils/WindowSessionHelper'

class SystemService {
  private readonly log = Log.tag('SystemService')

  constructor(
    private readonly systemDomainService: SystemDomainService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService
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
