/**
 * ToolIpcAdapter — Tool 相关 IPC 注册适配器
 */
import { ipcMain } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
import type { ToolService } from '../services/tool/ToolService'

export class ToolIpcAdapter {
  private registered = false

  constructor(private readonly toolService: ToolService) {}

  register(): void {
    if (this.registered) return

    ipcMain.handle(IpcChannel.Tool_GetOverview, () =>
      Result.wrap(async () => this.toolService.getOverview())
    )

    this.registered = true
  }
}
