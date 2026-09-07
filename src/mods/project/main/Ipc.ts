import type { IpcMainInvokeEvent } from 'electron'

import type {
  WorkspaceProjectCodeGraphSyncRequest,
  WorkspaceProjectCodeGraphSyncResult,
  WorkspaceProjectCommandOutputEvent,
  WorkspaceProjectCancelCommandRequest,
  WorkspaceProjectCommandRunRequest,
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

import { withResolvedDesktopSession } from '../../../main/desktop/IpcHelpers'
import { IpcEndpoint } from '../../../main/ipc/Base'
import { typedIpc } from '../../../main/ipc/TypedIpc'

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
      IpcChannel.Project_ListDirectory,
      (
        event,
        request: WorkspaceProjectListDirectoryRequest
      ): Promise<WorkspaceProjectListDirectoryResult> =>
        this.projectSurfaceService.listDirectory(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_ReadFile,
      (event, request: WorkspaceProjectReadFileRequest): Promise<WorkspaceProjectReadFileResult> =>
        this.projectSurfaceService.readFile(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_SearchEntries,
      (
        event,
        request: WorkspaceProjectSearchEntriesRequest
      ): Promise<WorkspaceProjectSearchEntriesResult> =>
        this.projectSurfaceService.searchEntries(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_SearchContent,
      (
        event,
        request: WorkspaceProjectSearchContentRequest
      ): Promise<WorkspaceProjectSearchContentResult> =>
        this.projectSurfaceService.searchContent(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_SyncCodeGraph,
      (
        event,
        request: WorkspaceProjectCodeGraphSyncRequest
      ): Promise<WorkspaceProjectCodeGraphSyncResult> =>
        this.projectSurfaceService.syncCodeGraph(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_CancelCommand,
      (event, request: WorkspaceProjectCancelCommandRequest) =>
        this.projectSurfaceService.cancelCommand(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Project_GetCommandRun,
      (event, request: WorkspaceProjectCommandRunRequest) =>
        this.projectSurfaceService.getCommandRun(
          withResolvedDesktopSession(event, request),
          (outputEvent) => {
            if (!event.sender.isDestroyed())
              typedIpc.renderer.send(event.sender, IpcChannel.Project_CommandOutput, outputEvent)
          }
        )
    )
    this.handleResult(
      IpcChannel.Project_RunCommand,
      (
        event: IpcMainInvokeEvent,
        request: WorkspaceProjectRunCommandRequest
      ): Promise<WorkspaceProjectRunCommandResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.projectSurfaceService.runCommand(
          normalized,
          (outputEvent: WorkspaceProjectCommandOutputEvent) => {
            if (!event.sender.isDestroyed()) {
              typedIpc.renderer.send(event.sender, IpcChannel.Project_CommandOutput, outputEvent)
            }
          }
        )
      }
    )
  }
}

export { ProjectSurfaceIpc }
