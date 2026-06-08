/**
 * DevWorkbenchIpc — DevWorkbench 相关 IPC 注册适配器
 */
import { BrowserWindow } from 'electron'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import type {
  ChatDevSessionUpsertEvent,
  DevWorkbenchAbortRunRequest,
  DevWorkbenchAbortRunResult,
  DevWorkbenchAppendEventRequest,
  DevWorkbenchCreateRunRequest,
  DevWorkbenchEventRecord,
  DevWorkbenchLedgerChangedEvent,
  DevWorkbenchRunEventTail,
  DevWorkbenchRunEventTailRequest,
  DevWorkbenchRunRecord,
  DevWorkbenchSnapshot,
  DevWorkbenchSnapshotRequest,
  DevWorkbenchUpdateRunRequest,
} from '@velaros/core/types'

import { IpcEndpoint } from '../../ipc/Base'
import { typedIpc } from '../../ipc/TypedIpc'

import { devWorkbenchEventBus } from './Events'
import type { DevWorkbenchService } from './Service'

class DevWorkbenchIpc extends IpcEndpoint {
  constructor(private readonly devWorkbenchService: DevWorkbenchService) {
    super()
  }

  /** 注册开发工作台账本相关通道。 */
  protected registerHandlers(): void {
    this.registerDevWorkbenchPushEvents()
    this.handleResult(
      IpcChannel.DevWorkbench_CreateRun,
      (_event, request: DevWorkbenchCreateRunRequest): DevWorkbenchRunRecord =>
        this.devWorkbenchService.createRun(request)
    )
    this.handleResult(
      IpcChannel.DevWorkbench_GetSnapshot,
      (_event, request: DevWorkbenchSnapshotRequest): DevWorkbenchSnapshot =>
        this.devWorkbenchService.getSnapshot(request)
    )
    this.handleResult(
      IpcChannel.DevWorkbench_GetRunEventTail,
      (_event, request: DevWorkbenchRunEventTailRequest): DevWorkbenchRunEventTail =>
        this.devWorkbenchService.getRunEventTail(request)
    )
    this.handleResult(
      IpcChannel.DevWorkbench_AbortRun,
      (_event, request: DevWorkbenchAbortRunRequest): DevWorkbenchAbortRunResult =>
        this.devWorkbenchService.abortRun(request)
    )
    this.handleResult(
      IpcChannel.DevWorkbench_AppendEvent,
      (_event, request: DevWorkbenchAppendEventRequest): DevWorkbenchEventRecord =>
        this.devWorkbenchService.appendEvent(request)
    )
    this.handleResult(
      IpcChannel.DevWorkbench_UpdateRun,
      (_event, request: DevWorkbenchUpdateRunRequest): DevWorkbenchRunRecord =>
        this.devWorkbenchService.updateRun(request)
    )
    this.handleResult(
      IpcChannel.DevWorkbench_InitSessionBranch,
      (_event, request: { workspaceRoot: string; sessionId: string }): Promise<void> =>
        this.devWorkbenchService.initSessionBranch(request.workspaceRoot, request.sessionId)
    )
    this.handleResult(
      IpcChannel.System_GetWorktreeStatus,
      (
        _event,
        request: { workspaceRoot: string; sessionId: string }
      ): Promise<{ exists: boolean; merged: boolean }> =>
        this.devWorkbenchService.getWorktreeStatus(request.workspaceRoot, request.sessionId)
    )
    this.handleResult(
      IpcChannel.System_DeleteWorktree,
      (
        _event,
        request: { workspaceRoot: string; sessionId: string; force?: boolean }
      ): Promise<void> =>
        this.devWorkbenchService.deleteSessionWorktree(
          request.workspaceRoot,
          request.sessionId,
          !!request.force
        )
    )
  }

  private registerDevWorkbenchPushEvents(): void {
    devWorkbenchEventBus.subscribeLedger((event) => {
      this.sendToAllWindows(IpcChannel.DevWorkbench_LedgerChanged, event)
      this.broadcastDevSessionUpsert(event)
    })
  }

  /**
   * 把开发工作台 `run` 投影成「`dev` 会话」推给 `renderer` 侧边栏。
   *
   * 仅在 `run` 创建/状态变化时推送（`event-appended` 噪声大且对会话条目无增量信息），
   * `renderer` 的 `upsert` 是幂等的：据 `sessionId` 建/更新一个 `kind:'dev'` 会话并维护其网关任务消息。
   * 仅在「首次创建」时激活该会话，避免后台 `run` 更新反复抢占焦点。
   */
  private broadcastDevSessionUpsert(event: DevWorkbenchLedgerChangedEvent): void {
    if (event.changeKind === 'event-appended') return
    const run = event.run
    const isStreaming = run.status === 'running' || run.status === 'awaiting-confirmation'
    const payload: ChatDevSessionUpsertEvent = {
      sessionId: run.sessionId,
      title: run.objective,
      objective: run.objective,
      workspaceRoot: run.workspaceRoot,
      taskId: run.id,
      runId: run.id,
      createdAt: run.createdAt,
      activate: event.changeKind === 'run-created',
      isStreaming,
    }
    this.sendToAllWindows(IpcChannel.Chat_DevSessionUpsert, payload)
  }

  private sendToAllWindows<C extends IpcEventChannel>(
    channel: C,
    payload: IpcEventPayload<C>
  ): void {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        typedIpc.renderer.send(window.webContents, channel, payload)
      }
    }
  }
}

export { DevWorkbenchIpc }
