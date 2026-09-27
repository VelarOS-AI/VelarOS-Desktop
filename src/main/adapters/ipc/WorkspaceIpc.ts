import { IpcChannel } from '@velaros/ipc'

import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import {
  openPathWithSystemDefault,
  revealPathInFileManager,
  withResolvedDesktopSession,
} from '../windows/native'

import { type IpcAdapter, IpcEndpoint } from './'

/** 会话工作区的根目录与空间切换，以及按会话解析路径后交给系统打开或定位。 */
class WorkspaceIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly roots: WorkspaceRootServiceApi) {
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
    // 选中一个根：还没登记的先登记。
    this.handleResult(IpcChannel.Project_SetActiveRoot, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      this.roots.addRoot(normalized.sessionId, normalized.path, { activate: true })
      return this.roots.getOverview(normalized.sessionId)
    })
    this.handleResult(IpcChannel.System_SetSystemWorkspaceActive, (event, request) => {
      const { sessionId } = withResolvedDesktopSession(event, request)
      this.roots.setSystemWorkspaceActive(sessionId)
      return this.roots.getOverview(sessionId)
    })
    // 相对路径按会话的执行根解析：项目会话落在项目根，系统会话落在系统工作区。
    this.handleResult(IpcChannel.System_OpenPath, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      return openPathWithSystemDefault(
        this.roots.resolveWorkspaceRootPath(normalized.sessionId, normalized.path)
      )
    })
    this.handleResult(IpcChannel.System_RevealPath, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      return revealPathInFileManager(
        this.roots.resolveWorkspaceRootPath(normalized.sessionId, normalized.path)
      )
    })
  }
}

/** 工作区 IPC 由应用注册器统一安装和释放。 */
export function createWorkspaceIpc(roots: WorkspaceRootServiceApi): IpcAdapter {
  return new WorkspaceIpc(roots)
}
