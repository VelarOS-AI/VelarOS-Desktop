import { IpcChannel } from '@velaros/ipc'

import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import {
  openPathWithSystemDefault,
  revealPathInFileManager,
  withResolvedDesktopSession,
} from '../windows/native'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

/** 项目绑定与文件视图选择，以及按固定执行目录解析系统路径。 */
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
      const { sessionId, path } = withResolvedDesktopSession(event, request)
      this.roots.removeRoot(sessionId, path)
      return this.roots.getOverview(sessionId)
    })
    // 选中一个根：还没登记的先登记。
    this.handleResult(IpcChannel.Project_SetActiveRoot, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      this.roots.addRoot(normalized.sessionId, normalized.path, { activate: true })
      return this.roots.getOverview(normalized.sessionId)
    })
    this.handleResult(IpcChannel.Project_ClearActiveRoot, (event, request) => {
      const { sessionId } = withResolvedDesktopSession(event, request)
      this.roots.clearActiveProjectRoot(sessionId)
      return this.roots.getOverview(sessionId)
    })
    // 相对路径始终按会话固定执行目录解析。
    this.handleResult(IpcChannel.System_OpenPath, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      return openPathWithSystemDefault(
        this.roots.resolveWorkspaceRootPath(normalized.sessionId, normalized.path),
        normalized.directoryOnly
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
