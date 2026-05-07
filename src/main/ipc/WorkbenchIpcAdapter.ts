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
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
} from '@shared/types'
import type { WorkbenchService } from '../services/workbench/WorkbenchService'

class WorkbenchIpcAdapter {
  private registered = false

  constructor(private readonly workbenchService: WorkbenchService) {}

  register(): void {
    if (this.registered) return

    ipcMain.handle(
      IpcChannel.Workbench_ListDirectory,
      (_event, request: WorkbenchListDirectoryRequest) =>
        Result.wrap(
          async (): Promise<WorkbenchListDirectoryResult> =>
            this.workbenchService.listDirectory(request)
        )
    )

    ipcMain.handle(IpcChannel.Workbench_ReadFile, (_event, request: WorkbenchReadFileRequest) =>
      Result.wrap(
        async (): Promise<WorkbenchReadFileResult> => this.workbenchService.readFile(request)
      )
    )

    ipcMain.handle(
      IpcChannel.Workbench_IndexProject,
      (_event, request: WorkbenchIndexProjectRequest) =>
        Result.wrap(
          async (): Promise<WorkbenchIndexProjectResult> =>
            this.workbenchService.indexProject(request)
        )
    )

    ipcMain.handle(IpcChannel.Workbench_SaveFile, (_event, request: WorkbenchSaveFileRequest) =>
      Result.wrap(
        async (): Promise<WorkbenchSaveFileResult> => this.workbenchService.saveFile(request)
      )
    )

    ipcMain.handle(
      IpcChannel.Workbench_CreateEntry,
      (_event, request: WorkbenchCreateEntryRequest) =>
        Result.wrap(
          async (): Promise<WorkbenchEntryMutationResult> =>
            this.workbenchService.createEntry(request)
        )
    )

    ipcMain.handle(
      IpcChannel.Workbench_RenameEntry,
      (_event, request: WorkbenchRenameEntryRequest) =>
        Result.wrap(
          async (): Promise<WorkbenchEntryMutationResult> =>
            this.workbenchService.renameEntry(request)
        )
    )

    ipcMain.handle(IpcChannel.Workbench_MoveEntry, (_event, request: WorkbenchMoveEntryRequest) =>
      Result.wrap(
        async (): Promise<WorkbenchMoveEntryResult> => this.workbenchService.moveEntry(request)
      )
    )

    ipcMain.handle(
      IpcChannel.Workbench_DeleteEntry,
      (_event, request: WorkbenchDeleteEntryRequest) =>
        Result.wrap(
          async (): Promise<WorkbenchDeleteEntryResult> =>
            this.workbenchService.deleteEntry(request)
        )
    )

    ipcMain.handle(
      IpcChannel.Workbench_SearchEntries,
      (_event, request: WorkbenchSearchEntriesRequest) =>
        Result.wrap(
          async (): Promise<WorkbenchSearchEntriesResult> =>
            this.workbenchService.searchEntries(request)
        )
    )

    ipcMain.handle(
      IpcChannel.Workbench_RunCommand,
      (event: IpcMainInvokeEvent, request: WorkbenchRunCommandRequest) =>
        Result.wrap(
          async (): Promise<WorkbenchRunCommandResult> =>
            this.workbenchService.runCommand(request, (outputEvent: WorkbenchRunCommandOutputEvent) => {
              if (!event.sender.isDestroyed()) {
                event.sender.send(IpcChannel.Workbench_RunCommandOutput, outputEvent)
              }
            })
        )
    )

    ipcMain.handle(
      IpcChannel.Workbench_StartTerminalSession,
      (event: IpcMainInvokeEvent, request: WorkbenchTerminalStartRequest) =>
        Result.wrap(
          async (): Promise<WorkbenchTerminalStartResult> =>
            this.workbenchService.startTerminalSession(request, (outputEvent) => {
              if (!event.sender.isDestroyed()) {
                event.sender.send(IpcChannel.Workbench_TerminalOutput, outputEvent)
              }
            })
        )
    )

    ipcMain.handle(
      IpcChannel.Workbench_WriteTerminalInput,
      (_event, request: WorkbenchTerminalInputRequest) =>
        Result.wrap(async (): Promise<void> => this.workbenchService.writeTerminalInput(request))
    )

    ipcMain.handle(
      IpcChannel.Workbench_StopTerminalSession,
      (_event, request: WorkbenchTerminalStopRequest) =>
        Result.wrap(async (): Promise<void> => this.workbenchService.stopTerminalSession(request))
    )

    this.registered = true
  }
}

export { WorkbenchIpcAdapter }
