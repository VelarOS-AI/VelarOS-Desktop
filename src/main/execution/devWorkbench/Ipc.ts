/**
 * DevWorkbenchIpc — DevWorkbench 相关 IPC 注册适配器
 */
import { BrowserWindow } from 'electron'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import type {
  DevWorkbenchAbortRunRequest,
  DevWorkbenchAbortRunResult,
  DevWorkbenchAppendEventRequest,
  DevWorkbenchCreateRunRequest,
  DevWorkbenchEventRecord,
  DevWorkbenchRunEventTail,
  DevWorkbenchRunEventTailRequest,
  DevWorkbenchRunRecord,
  DevWorkbenchSnapshot,
  DevWorkbenchSnapshotRequest,
  DevWorkbenchUpdateRunRequest,
} from '@shared/types'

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
          request.force ?? false
        )
    )
  }

  private registerDevWorkbenchPushEvents(): void {
    devWorkbenchEventBus.subscribeLedger((event) => {
      this.sendToAllWindows(IpcChannel.DevWorkbench_LedgerChanged, event)
    })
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
