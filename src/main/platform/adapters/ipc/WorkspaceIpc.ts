import { IpcChannel } from '@velaros/ipc'
import { IpcEndpoint, type IpcAdapter } from './'
import { withResolvedDesktopSession } from '../windows/native'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'

/** 工作区操作只借用浏览器释放端口，页面运行由宿主拥有。 */
class WorkspaceIpc extends IpcEndpoint implements IpcAdapter {
  constructor(
    private readonly roots: WorkspaceRootServiceApi,
    private readonly leaveSite: (sessionId: string) => Promise<unknown>
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Desktop_GetSpaceOverview, (event, request) =>
      this.roots.getOverview(withResolvedDesktopSession(event, request).sessionId)
    )
    this.handleResult(IpcChannel.System_DeleteSession, (event, request) =>
      this.roots.deleteSession(withResolvedDesktopSession(event, request).sessionId)
    )
    this.handleResult(IpcChannel.Project_AddRoot, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      this.roots.addRoot(normalized.sessionId, normalized.path, { activate: normalized.activate })
      return this.roots.getOverview(normalized.sessionId)
    })
    this.handleResult(IpcChannel.Project_RemoveRoot, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      this.roots.removeRoot(normalized.sessionId, normalized.path)
      return this.roots.getOverview(normalized.sessionId)
    })
    this.handleResult(IpcChannel.Project_SetActiveRoot, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      this.roots.setActiveRoot(normalized.sessionId, normalized.path)
      return this.roots.getOverview(normalized.sessionId)
    })
    this.handleResult(IpcChannel.System_SetSystemWorkspaceActive, async (event, request) => {
      const { sessionId } = withResolvedDesktopSession(event, request)
      if (this.roots.isBrowserModeActive(sessionId)) await this.leaveSite(sessionId)
      this.roots.setSystemWorkspaceActive(sessionId)
      return this.roots.getOverview(sessionId)
    })
  }
}

/** 工作区 IPC 由应用注册器统一安装和释放。 */
export function createWorkspaceIpc(
  roots: WorkspaceRootServiceApi,
  leaveSite: (sessionId: string) => Promise<unknown>
): IpcAdapter {
  return new WorkspaceIpc(roots, leaveSite)
}
