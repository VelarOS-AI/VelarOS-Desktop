import { ipcMain } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationPromotionResult,
  SelfIterationPromoteTargetRequest,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRequest,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'
import type { SelfIterationDomainService } from '../../domain/selfIteration'

class SelfIterationService {
  constructor(private readonly selfIterationDomainService: SelfIterationDomainService) {}

  registerHandlers(): void {
    ipcMain.handle(
      IpcChannel.SelfIteration_CreateRun,
      (_event, request: SelfIterationCreateRunRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationRunRecord> =>
            this.selfIterationDomainService.createRun(request)
        )
    )

    ipcMain.handle(
      IpcChannel.SelfIteration_GetSnapshot,
      (_event, request: SelfIterationSnapshotRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationSnapshot> =>
            this.selfIterationDomainService.getSnapshot(request)
        )
    )

    ipcMain.handle(
      IpcChannel.SelfIteration_AppendEvent,
      (_event, request: SelfIterationAppendEventRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationEventRecord> =>
            this.selfIterationDomainService.appendEvent(request)
        )
    )

    ipcMain.handle(
      IpcChannel.SelfIteration_UpdateRun,
      (_event, request: SelfIterationUpdateRunRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationRunRecord> =>
            this.selfIterationDomainService.updateRun(request)
        )
    )

    ipcMain.handle(
      IpcChannel.SelfIteration_StartTarget,
      (_event, request: SelfIterationTargetStartRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationTargetProcessState> =>
            this.selfIterationDomainService.startTarget(request)
        )
    )

    ipcMain.handle(
      IpcChannel.SelfIteration_StopTarget,
      (_event, request: SelfIterationTargetStopRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationTargetProcessState> =>
            this.selfIterationDomainService.stopTarget(request)
        )
    )

    ipcMain.handle(
      IpcChannel.SelfIteration_GetTargetState,
      (_event, request: SelfIterationTargetRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationTargetProcessState> =>
            this.selfIterationDomainService.getTargetState(request.workspaceRoot)
        )
    )

    ipcMain.handle(
      IpcChannel.SelfIteration_DiagnoseTarget,
      (_event, request: SelfIterationTargetRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationTargetDiagnostic> =>
            this.selfIterationDomainService.diagnoseTarget(request)
        )
    )

    ipcMain.handle(
      IpcChannel.SelfIteration_InspectTarget,
      (_event, request: SelfIterationTargetInspectRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationTargetRuntimeSnapshot> =>
            this.selfIterationDomainService.inspectTarget(request)
        )
    )

    ipcMain.handle(
      IpcChannel.SelfIteration_ChatWithTarget,
      (_event, request: SelfIterationTargetChatRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationTargetChatResult> =>
            this.selfIterationDomainService.chatWithTarget(request)
        )
    )

    ipcMain.handle(
      IpcChannel.SelfIteration_PromoteTarget,
      (_event, request: SelfIterationPromoteTargetRequest) =>
        Result.wrap(
          async (): Promise<SelfIterationPromotionResult> =>
            this.selfIterationDomainService.promoteTarget(request)
        )
    )
  }

  dispose(): void {
    this.selfIterationDomainService.dispose()
  }
}

export { SelfIterationService }
