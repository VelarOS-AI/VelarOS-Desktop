import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import type {
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchSaveFileRequest,
  WorkbenchSaveFileResult,
  WorkbenchCreateEntryRequest,
  WorkbenchRenameEntryRequest,
  WorkbenchMoveEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchEntryMutationResult,
  WorkbenchMoveEntryResult,
  WorkbenchDeleteEntryResult,
  WorkbenchSearchEntriesRequest,
  WorkbenchSearchEntriesResult,
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
  WorkbenchTerminalInputRequest,
  WorkbenchTerminalOutputEvent,
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
  WorkbenchReportAgentWorkspaceSignalsRequest,
} from '@shared/types'
import type { WorkbenchService } from './workbench/Service'
import { IpcEndpoint } from '../ipc/Base'

/**
 * Workbench IPC 适配器。
 *
 * 注册工作台文件树、文件读写、项目索引、命令运行和交互式终端通道。
 * 流式输出通过 event.sender.send 反向推送给 renderer。
 */
class WorkbenchIpc extends IpcEndpoint {
  constructor(private readonly workbenchService: WorkbenchService) {
    super()
  }

  /** 注册 Workbench_* IPC channel。 */
  protected registerHandlers(): void {
    // ─── 文件树和文件内容 ────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.Workbench_ListDirectory,
      (_event, request: WorkbenchListDirectoryRequest): Promise<WorkbenchListDirectoryResult> =>
        this.workbenchService.listDirectory(request)
    )

    this.handleResult(
      IpcChannel.Workbench_ReadFile,
      (_event, request: WorkbenchReadFileRequest): Promise<WorkbenchReadFileResult> =>
        this.workbenchService.readFile(request)
    )

    this.handleResult(
      IpcChannel.Workbench_IndexProject,
      (_event, request: WorkbenchIndexProjectRequest): Promise<WorkbenchIndexProjectResult> =>
        this.workbenchService.indexProject(request)
    )

    // ─── 文件/目录变更 ──────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.Workbench_SaveFile,
      (_event, request: WorkbenchSaveFileRequest): Promise<WorkbenchSaveFileResult> =>
        this.workbenchService.saveFile(request)
    )

    ipcMain.on(IpcChannel.Workbench_SaveFileSync, (event, request: WorkbenchSaveFileRequest) => {
      event.returnValue = Result.wrapSync(() => this.workbenchService.saveFileSync(request))
    })

    this.handleResult(
      IpcChannel.Workbench_CreateEntry,
      (_event, request: WorkbenchCreateEntryRequest): Promise<WorkbenchEntryMutationResult> =>
        this.workbenchService.createEntry(request)
    )

    this.handleResult(
      IpcChannel.Workbench_RenameEntry,
      (_event, request: WorkbenchRenameEntryRequest): Promise<WorkbenchEntryMutationResult> =>
        this.workbenchService.renameEntry(request)
    )

    this.handleResult(
      IpcChannel.Workbench_MoveEntry,
      (_event, request: WorkbenchMoveEntryRequest): Promise<WorkbenchMoveEntryResult> =>
        this.workbenchService.moveEntry(request)
    )

    this.handleResult(
      IpcChannel.Workbench_DeleteEntry,
      (_event, request: WorkbenchDeleteEntryRequest): Promise<WorkbenchDeleteEntryResult> =>
        this.workbenchService.deleteEntry(request)
    )

    this.handleResult(
      IpcChannel.Workbench_SearchEntries,
      (_event, request: WorkbenchSearchEntriesRequest): Promise<WorkbenchSearchEntriesResult> =>
        this.workbenchService.searchEntries(request)
    )

    // ─── 命令运行 ────────────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.Workbench_RunCommand,
      (
        event: IpcMainInvokeEvent,
        request: WorkbenchRunCommandRequest
      ): Promise<WorkbenchRunCommandResult> =>
        this.workbenchService.runCommand(request, (outputEvent: WorkbenchRunCommandOutputEvent) => {
          if (!event.sender.isDestroyed()) {
            // 命令 stdout/stderr 分片通过单独事件推给发起方窗口。
            event.sender.send(IpcChannel.Workbench_RunCommandOutput, outputEvent)
          }
        })
    )

    // ─── 交互式终端 ─────────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.Workbench_StartTerminalSession,
      (
        event: IpcMainInvokeEvent,
        request: WorkbenchTerminalStartRequest
      ): Promise<WorkbenchTerminalStartResult> =>
        this.workbenchService.startTerminalSession(
          request,
          (outputEvent: WorkbenchTerminalOutputEvent) => {
            if (!event.sender.isDestroyed()) {
              // 终端输出是持续流，必须检查 sender 是否已销毁。
              event.sender.send(IpcChannel.Workbench_TerminalOutput, outputEvent)
            }
          }
        )
    )

    this.handleResult(
      IpcChannel.Workbench_WriteTerminalInput,
      (_event, request: WorkbenchTerminalInputRequest): void =>
        this.workbenchService.writeTerminalInput(request)
    )

    this.handleResult(
      IpcChannel.Workbench_StopTerminalSession,
      (_event, request: WorkbenchTerminalStopRequest): void =>
        this.workbenchService.stopTerminalSession(request)
    )

    this.handleResult(
      IpcChannel.Workbench_ReportAgentWorkspaceSignals,
      (_event, request: WorkbenchReportAgentWorkspaceSignalsRequest): Promise<void> =>
        Promise.resolve(this.workbenchService.reportAgentWorkspaceSignals(request))
    )
  }
}

export { WorkbenchIpc, WorkbenchIpc as WorkbenchIpcAdapter }
