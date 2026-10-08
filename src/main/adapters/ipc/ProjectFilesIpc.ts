import { IpcChannel } from '@velaros/ipc'

import type { ConversationRuntimeApi } from '../../application/runtime/ConversationRuntime'
import type { ProjectFileBrowserApi } from '../../application/services/ProjectFileBrowser'
import type { ProjectGitStatusReaderApi } from '../../application/services/ProjectGitStatusReader'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import { withResolvedDesktopSession } from '../windows/native'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

interface ProjectFilesIpcOptions {
  files: ProjectFileBrowserApi
  git: ProjectGitStatusReaderApi
  roots: Pick<
    WorkspaceRootServiceApi,
    'addProjectRootsListener' | 'getOverview' | 'getKnownActiveProjectRootPath'
  >
  conversations: Pick<ConversationRuntimeApi, 'subscribeRunSettled'>
}

/** 项目侧栏：文件树、预览、搜索与 Git 状态装饰，以及让它们跟着刷新的根变更、文件变更通知。 */
class ProjectFilesIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly options: ProjectFilesIpcOptions) {
    super()
  }

  protected registerHandlers(): void {
    const { files, git, roots, conversations } = this.options
    this.handleResult(IpcChannel.Project_ListDirectory, (event, request) =>
      files.listDirectory(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.Project_ReadFile, (event, request) =>
      files.readFile(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.Project_SearchEntries, (event, request) =>
      files.searchEntries(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.Project_SearchContent, (event, request) =>
      files.searchContent(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.Project_GetGitStatus, (event, request) =>
      git.read(withResolvedDesktopSession(event, request))
    )
    this.onRelease(
      roots.addProjectRootsListener(({ sessionIds }) => {
        for (const sessionId of sessionIds)
          typedIpc.renderer.broadcast(IpcChannel.Project_RootsChanged, {
            sessionId,
            overview: roots.getOverview(sessionId),
          })
      })
    )
    // 一轮运行可能改了项目里的文件：结束时让这个会话的文件树刷新一次。
    this.onRelease(
      conversations.subscribeRunSettled((sessionId) => {
        const rootPath = roots.getKnownActiveProjectRootPath(sessionId)
        if (!rootPath) return
        typedIpc.renderer.broadcast(IpcChannel.Project_FilesChanged, {
          kind: 'velaros.projectFilesChanged',
          source: 'file-change-transaction',
          rootPath,
          paths: [],
          sessionIds: [sessionId],
          changedAt: Date.now(),
        })
      })
    )
  }
}

/** 项目文件 IPC 由应用注册器统一安装和释放。 */
export function createProjectFilesIpc(options: ProjectFilesIpcOptions): IpcAdapter {
  return new ProjectFilesIpc(options)
}
