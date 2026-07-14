import { randomUUID } from 'node:crypto'

import { BrowserWindow } from 'electron'

import { AppError } from '@velaros/core/error'
import type {
  WorkbenchEditorCommand,
  WorkbenchEditorCommandEvent,
  WorkbenchEditorCommandResult,
} from '@velaros/core/types'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'
import { IpcChannel } from '@velaros/ipc'

import { typedIpc } from '../../ipc/TypedIpc'

interface PendingWorkbenchEditorCommand {
  webContentsId: number
  resolve: (result: WorkbenchEditorCommandResult) => void
  reject: (error: Error) => void
  timeout: TimerLease
}

const COMMAND_TIMEOUT_MS = 15_000

/**
 * Workbench AI 与真实编辑器控制器之间的请求/回执桥。
 *
 * 工具只向发起执行的 Workbench 窗口投递命令，并等待 renderer 完成真实 UI 操作；
 * renderer 不回执时工具会超时失败，避免把“已排队”误报成“已同步”。
 */
class WorkbenchEditorCommandBridge {
  private readonly pending = new Map<string, PendingWorkbenchEditorCommand>()
  private readonly timers = new TimerScope({ name: 'WorkbenchEditorCommandBridge' })

  public execute(input: {
    windowId: number
    sessionId: string
    projectRoot: string
    command: WorkbenchEditorCommand
  }): Promise<WorkbenchEditorCommandResult> {
    const window = BrowserWindow.fromId(input.windowId)
    if (!window || window.isDestroyed()) {
      throw new AppError('NOT_FOUND', '当前 Workbench 窗口不可用，无法同步编辑器操作。')
    }

    const commandId = randomUUID()
    const event: WorkbenchEditorCommandEvent = {
      kind: 'velaros.workbenchEditorCommand',
      commandId,
      sessionId: input.sessionId,
      projectRoot: input.projectRoot,
      command: input.command,
    }

    return new Promise<WorkbenchEditorCommandResult>((resolve, reject) => {
      const timeout = this.timers.after(COMMAND_TIMEOUT_MS, () => {
        this.pending.delete(commandId)
        reject(new AppError('TIMEOUT', 'Workbench 编辑器没有在限定时间内完成该命令。'))
      }, { label: `editor-command:${commandId}`, unref: true })

      this.pending.set(commandId, {
        webContentsId: window.webContents.id,
        resolve,
        reject,
        timeout,
      })

      try {
        typedIpc.renderer.send(window.webContents, IpcChannel.Workbench_EditorCommand, event)
      } catch (error) {
        timeout.cancel()
        this.pending.delete(commandId)
        reject(AppError.from(error))
      }
    })
  }

  public acknowledge(result: WorkbenchEditorCommandResult, webContentsId: number): void {
    const pending = this.pending.get(result.commandId)
    if (!pending) return
    if (pending.webContentsId !== webContentsId) {
      throw new AppError('PERMISSION', '编辑器命令回执来自错误的 Workbench 窗口。')
    }

    pending.timeout.cancel()
    this.pending.delete(result.commandId)
    if (result.success) {
      pending.resolve(result)
      return
    }

    pending.reject(new AppError('INTERNAL', result.message || 'Workbench 编辑器命令执行失败。'))
  }
}

const workbenchEditorCommandBridge = new WorkbenchEditorCommandBridge()

export { WorkbenchEditorCommandBridge,workbenchEditorCommandBridge }
