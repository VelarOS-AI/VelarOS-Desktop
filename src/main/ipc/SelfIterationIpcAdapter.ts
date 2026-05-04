/**
 * SelfIterationIpcAdapter — SelfIteration 相关 IPC 注册适配器
 */
import { ipcMain } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationPromoteTargetRequest,
  SelfIterationSnapshotRequest,
  SelfIterationTargetChatRequest,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetRequest,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'
import type { SelfIterationService } from '../services/selfIteration/SelfIterationService'

export class SelfIterationIpcAdapter {
  private registered = false

  constructor(private readonly selfIterationService: SelfIterationService) {}

  register(): void {
    if (this.registered) return

    ipcMain.handle(
      IpcChannel.SelfIteration_CreateRun,
      (_event, request: SelfIterationCreateRunRequest) =>
        Result.wrap(async () => this.selfIterationService.createRun(request))
    )
    ipcMain.handle(
      IpcChannel.SelfIteration_GetSnapshot,
      (_event, request: SelfIterationSnapshotRequest) =>
        Result.wrap(async () => this.selfIterationService.getSnapshot(request))
    )
    ipcMain.handle(
      IpcChannel.SelfIteration_AppendEvent,
      (_event, request: SelfIterationAppendEventRequest) =>
        Result.wrap(async () => this.selfIterationService.appendEvent(request))
    )
    ipcMain.handle(
      IpcChannel.SelfIteration_UpdateRun,
      (_event, request: SelfIterationUpdateRunRequest) =>
        Result.wrap(async () => this.selfIterationService.updateRun(request))
    )
    ipcMain.handle(
      IpcChannel.SelfIteration_StartTarget,
      (_event, request: SelfIterationTargetStartRequest) =>
        Result.wrap(async () => this.selfIterationService.startTarget(request))
    )
    ipcMain.handle(
      IpcChannel.SelfIteration_StopTarget,
      (_event, request: SelfIterationTargetStopRequest) =>
        Result.wrap(async () => this.selfIterationService.stopTarget(request))
    )
    ipcMain.handle(
      IpcChannel.SelfIteration_GetTargetState,
      (_event, request: SelfIterationTargetRequest) =>
        Result.wrap(async () => this.selfIterationService.getTargetState(request.workspaceRoot))
    )
    ipcMain.handle(
      IpcChannel.SelfIteration_DiagnoseTarget,
      (_event, request: SelfIterationTargetRequest) =>
        Result.wrap(async () => this.selfIterationService.diagnoseTarget(request))
    )
    ipcMain.handle(
      IpcChannel.SelfIteration_InspectTarget,
      (_event, request: SelfIterationTargetInspectRequest) =>
        Result.wrap(async () => this.selfIterationService.inspectTarget(request))
    )
    ipcMain.handle(
      IpcChannel.SelfIteration_ChatWithTarget,
      (_event, request: SelfIterationTargetChatRequest) =>
        Result.wrap(async () => this.selfIterationService.chatWithTarget(request))
    )
    ipcMain.handle(
      IpcChannel.SelfIteration_PromoteTarget,
      (_event, request: SelfIterationPromoteTargetRequest) =>
        Result.wrap(async () => this.selfIterationService.promoteTarget(request))
    )

    this.registered = true
  }
}
