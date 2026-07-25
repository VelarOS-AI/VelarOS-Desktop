import type { IpcMainInvokeEvent } from 'electron'

import type {
  WorkspaceProjectCodeGraphSyncRequest,
  WorkspaceProjectCodeGraphSyncResult,
  WorkspaceProjectCommandOutputEvent,
  WorkspaceProjectListDirectoryRequest,
  WorkspaceProjectListDirectoryResult,
  WorkspaceProjectReadFileRequest,
  WorkspaceProjectReadFileResult,
  WorkspaceProjectRunCommandRequest,
  WorkspaceProjectRunCommandResult,
  WorkspaceProjectSearchContentRequest,
  WorkspaceProjectSearchContentResult,
  WorkspaceProjectSearchEntriesRequest,
  WorkspaceProjectSearchEntriesResult,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'
import { withResolvedSystemSession } from '../system/IpcHelpers'

import type { ProjectSurfaceService } from './project/Service'

/**
 * Desktop 聊天页项目表面的窄 IPC 适配器。
 *
 * 只保留轻量代码查看侧边栏、聊天命令台和既有 CodeGraph 同步。
 */
class ProjectSurfaceIpc extends IpcEndpoint {
  constructor(private readonly projectSurfaceService: ProjectSurfaceService) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.Workspace_ProjectListDirectory,
      (
        event,
        request: WorkspaceProjectListDirectoryRequest
      ): Promise<WorkspaceProjectListDirectoryResult> =>
        this.projectSurfaceService.listDirectory(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.Workspace_ProjectReadFile,
      (event, request: WorkspaceProjectReadFileRequest): Promise<WorkspaceProjectReadFileResult> =>
        this.projectSurfaceService.readFile(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.Workspace_ProjectSearchEntries,
      (
        event,
        request: WorkspaceProjectSearchEntriesRequest
      ): Promise<WorkspaceProjectSearchEntriesResult> =>
        this.projectSurfaceService.searchEntries(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.Workspace_ProjectSearchContent,
      (
        event,
        request: WorkspaceProjectSearchContentRequest
      ): Promise<WorkspaceProjectSearchContentResult> =>
        this.projectSurfaceService.searchContent(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.Workspace_ProjectSyncCodeGraph,
      (
        event,
        request: WorkspaceProjectCodeGraphSyncRequest
      ): Promise<WorkspaceProjectCodeGraphSyncResult> =>
        this.projectSurfaceService.syncCodeGraph(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.Workspace_ProjectRunCommand,
      (
        event: IpcMainInvokeEvent,
        request: WorkspaceProjectRunCommandRequest
      ): Promise<WorkspaceProjectRunCommandResult> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.projectSurfaceService.runCommand(
          normalized,
          (outputEvent: WorkspaceProjectCommandOutputEvent) => {
            if (!event.sender.isDestroyed()) {
              typedIpc.renderer.send(
                event.sender,
                IpcChannel.Workspace_ProjectCommandOutput,
                outputEvent
              )
            }
          }
        )
      }
    )
  }
}

export { ProjectSurfaceIpc }
