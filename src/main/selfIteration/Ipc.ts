/**
 * SelfIterationIpc — SelfIteration 相关 IPC 注册适配器
 */
import { BrowserWindow } from 'electron'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import type {
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationSupervisorEventStream,
  SelfIterationSupervisorEventStreamRequest,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskRequest,
  SelfIterationTaskRunPreparation,
  SelfIterationTaskRunPreparationRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'

import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'
import { aiManagerHistoryEventBus } from '../storage/aiManager/HistoryEvents'

import { selfIterationEventBus } from './Events'
import type { SelfIterationService } from './Service'

class SelfIterationIpc extends IpcEndpoint {
  constructor(private readonly selfIterationService: SelfIterationService) {
    super()
  }

  /** 注册自迭代账本相关通道。 */
  protected registerHandlers(): void {
    this.registerSelfIterationPushEvents()
    this.handleResult(
      IpcChannel.SelfIteration_CreateRun,
      (_event, request: SelfIterationCreateRunRequest): SelfIterationRunRecord =>
        // 创建 run 会写入账本并追加 created 事件。
        this.selfIterationService.createRun(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_BuildTaskGatewayPlan,
      (_event, request: SelfIterationTaskRequest): SelfIterationTaskGatewayPlan =>
        this.selfIterationService.buildTaskGatewayPlan(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_PrepareTaskRun,
      (_event, request: SelfIterationTaskRunPreparationRequest): SelfIterationTaskRunPreparation =>
        this.selfIterationService.prepareTaskRun(request.request, {
          taskId: request.taskId,
          sessionId: request.sessionId,
        })
    )
    this.handleResult(
      IpcChannel.SelfIteration_ExecuteTaskRun,
      (
        _event,
        request: SelfIterationTaskExecutionRequest
      ): Promise<SelfIterationTaskExecutionResult> =>
        this.selfIterationService.executeTaskRun(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_GetSnapshot,
      (_event, request: SelfIterationSnapshotRequest): SelfIterationSnapshot =>
        // snapshot 包含 activeRun、recentRuns、events 和恢复 brief。
        this.selfIterationService.getSnapshot(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_GetRunEventTail,
      (_event, request: SelfIterationRunEventTailRequest): SelfIterationRunEventTail =>
        this.selfIterationService.getRunEventTail(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_GetSupervisorEventStream,
      (
        _event,
        request: SelfIterationSupervisorEventStreamRequest
      ): SelfIterationSupervisorEventStream =>
        this.selfIterationService.getSupervisorEventStream(request)
    )
    this.handleResult(IpcChannel.SelfIteration_GetAiManagerDirectiveHistory, (_event, request) =>
      this.selfIterationService.getAiManagerDirectiveHistory(request)
    )
    this.handleResult(IpcChannel.SelfIteration_GetAiManagerActionHistory, (_event, request) =>
      this.selfIterationService.getAiManagerActionHistory(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_AbortRun,
      (_event, request: SelfIterationAbortRunRequest): SelfIterationAbortRunResult =>
        this.selfIterationService.abortRun(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_AppendEvent,
      (_event, request: SelfIterationAppendEventRequest): SelfIterationEventRecord =>
        this.selfIterationService.appendEvent(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_UpdateRun,
      (_event, request: SelfIterationUpdateRunRequest): SelfIterationRunRecord =>
        this.selfIterationService.updateRun(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_InitSessionBranch,
      (_event, request: { workspaceRoot: string; sessionId: string }): Promise<void> =>
        this.selfIterationService.initSessionBranch(request.workspaceRoot, request.sessionId)
    )
    this.handleResult(
      IpcChannel.System_GetWorktreeStatus,
      (
        _event,
        request: { workspaceRoot: string; sessionId: string }
      ): Promise<{ exists: boolean; merged: boolean }> =>
        this.selfIterationService.getWorktreeStatus(request.workspaceRoot, request.sessionId)
    )
    this.handleResult(
      IpcChannel.System_DeleteWorktree,
      (
        _event,
        request: { workspaceRoot: string; sessionId: string; force: boolean }
      ): Promise<void> =>
        this.selfIterationService.deleteSessionWorktree(
          request.workspaceRoot,
          request.sessionId,
          request.force
        )
    )
  }

  private registerSelfIterationPushEvents(): void {
    aiManagerHistoryEventBus.subscribe((event) => {
      this.sendToAllWindows(IpcChannel.SelfIteration_AiManagerHistoryChanged, event)
    })
    selfIterationEventBus.subscribeLedger((event) => {
      this.sendToAllWindows(IpcChannel.SelfIteration_LedgerChanged, event)
    })
  }

  private sendToAllWindows<C extends IpcEventChannel>(channel: C, payload: IpcEventPayload<C>): void {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        typedIpc.renderer.send(window.webContents, channel, payload)
      }
    }
  }
}

export { SelfIterationIpc, SelfIterationIpc as SelfIterationIpcAdapter }
