import type {
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemOpenPathResult,
  SystemRevealPathResult,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
} from '@velaros-ai/system'
import type { DesktopBackgroundTaskQueryOptions } from '@velaros/ipc'
import type {
  SystemPathActionRequest,
  SystemSessionBackgroundTasksTerminateRequest,
  SystemSessionBackgroundTasksTerminateResult,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'
import { IpcEndpoint, typedIpc } from '@main/platform/adapters/ipc'
import { withResolvedDesktopSession } from '@main/platform/adapters/windows/native'
import type { SystemDomainService } from './domain/Service'
import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'

export class SystemIpc extends IpcEndpoint {
  constructor(
    private readonly service: SystemDomainService,
    private readonly roots: WorkspaceRootServiceApi
  ) {
    super()
  }
  protected registerHandlers(): void {
    this.onRelease(
      this.service.subscribeBackgroundTaskChanges((payload) => {
        typedIpc.renderer.broadcast(IpcChannel.System_BackgroundTasksChanged, payload)
      })
    )
    this.handleResult(
      IpcChannel.System_ListBackgroundTasks,
      (
        event,
        request?: DesktopBackgroundTaskQueryOptions
      ): Promise<SystemBackgroundTaskRecord[]> => {
        const normalized = request?.sessionIds?.length
          ? request
          : withResolvedDesktopSession(event, request || undefined)
        return this.service.listBackgroundTasks(normalized)
      }
    )
    this.handleResult(
      IpcChannel.System_ListAllBackgroundTasks,
      (
        _event,
        request?: Omit<DesktopBackgroundTaskQueryOptions, 'sessionId' | 'sessionIds'>
      ): Promise<SystemBackgroundTaskRecord[]> =>
        // 不绑定会话，列出全部受管后台任务，供「任务」面板做全局视图。
        this.service.listBackgroundTasks(request)
    )
    this.handleResult(
      IpcChannel.System_TerminateBackgroundTask,
      (
        event,
        request: SystemBackgroundTaskTerminateRequest
      ): Promise<SystemBackgroundTaskTerminateResult> =>
        this.service.terminateBackgroundTask(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.System_TerminateSessionBackgroundTasks,
      (
        event,
        request?: SystemSessionBackgroundTasksTerminateRequest
      ): Promise<SystemSessionBackgroundTasksTerminateResult> =>
        this.service.terminateSessionBackgroundTasks(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.System_RefreshShellEnvironment,
      (): Promise<SystemShellEnvironmentRefreshResult> => this.service.refreshShellEnvironment()
    )
    this.handleResult(
      IpcChannel.System_InstallTool,
      (_event, request: SystemToolInstallRequest): Promise<SystemToolInstallResult> =>
        this.service.installSystemTool(request)
    )
    this.handleResult(
      IpcChannel.System_OpenPath,
      (event, request: SystemPathActionRequest): Promise<SystemOpenPathResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.service.openPath(request.path)
        )
      }
    )
    this.handleResult(
      IpcChannel.System_RevealPath,
      (event, request: SystemPathActionRequest): Promise<SystemRevealPathResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.service.revealPath(request.path)
        )
      }
    )
  }
}
