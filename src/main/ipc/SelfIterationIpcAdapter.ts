/**
 * SelfIterationIpcAdapter — SelfIteration 相关 IPC 注册适配器
 */
import { IpcChannel } from '@shared/constants/ipc'
import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationPromotionResult,
  SelfIterationPromoteTargetRequest,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRequest,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'
import type { SelfIterationService } from '../services/selfIteration/SelfIterationService'
import { BaseIpcAdapter } from './BaseIpcAdapter'

export class SelfIterationIpcAdapter extends BaseIpcAdapter {
  constructor(private readonly selfIterationService: SelfIterationService) {
    super()
  }

  /** 注册自迭代账本、运行目标检查和推广相关通道。 */
  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.SelfIteration_CreateRun,
      (_event, request: SelfIterationCreateRunRequest): SelfIterationRunRecord =>
        // 创建 run 会写入账本并追加 created 事件。
        this.selfIterationService.createRun(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_GetSnapshot,
      (_event, request: SelfIterationSnapshotRequest): SelfIterationSnapshot =>
        // snapshot 包含 activeRun、recentRuns、events 和恢复 brief。
        this.selfIterationService.getSnapshot(request)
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
      IpcChannel.SelfIteration_StartTarget,
      (
        _event,
        request: SelfIterationTargetStartRequest
      ): Promise<SelfIterationTargetProcessState> =>
        // 启动目标可能创建 worktree、spawn Electron 进程，必须用 Result 捕获错误。
        this.selfIterationService.startTarget(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_StopTarget,
      (_event, request: SelfIterationTargetStopRequest): SelfIterationTargetProcessState =>
        this.selfIterationService.stopTarget(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_GetTargetState,
      (_event, request: SelfIterationTargetRequest): SelfIterationTargetProcessState =>
        // getTargetState 只需要 workspaceRoot，服务层会做 development workspace 校验。
        this.selfIterationService.getTargetState(request.workspaceRoot)
    )
    this.handleResult(
      IpcChannel.SelfIteration_DiagnoseTarget,
      (_event, request: SelfIterationTargetRequest): SelfIterationTargetDiagnostic =>
        this.selfIterationService.diagnoseTarget(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_InspectTarget,
      (
        _event,
        request: SelfIterationTargetInspectRequest
      ): Promise<SelfIterationTargetRuntimeSnapshot> =>
        // inspectTarget 会通过 CDP 采集 DOM/console/screenshot。
        this.selfIterationService.inspectTarget(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_ChatWithTarget,
      (_event, request: SelfIterationTargetChatRequest): Promise<SelfIterationTargetChatResult> =>
        this.selfIterationService.chatWithTarget(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_PromoteTarget,
      (_event, request: SelfIterationPromoteTargetRequest): Promise<SelfIterationPromotionResult> =>
        // promote 会 squash merge 到 session 主线分支，失败要完整返回给 UI。
        this.selfIterationService.promoteTarget(request)
    )
    this.handleResult(
      IpcChannel.SelfIteration_GetTargetWorktreeHasPendingChanges,
      (_event, request: SelfIterationTargetRequest): Promise<boolean> =>
        this.selfIterationService.getTargetWorktreeHasPendingChanges(request.workspaceRoot)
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
}
