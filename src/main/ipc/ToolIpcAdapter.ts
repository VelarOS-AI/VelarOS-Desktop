/**
 * ToolIpcAdapter — Tool 相关 IPC 注册适配器
 */
import { IpcChannel } from '@shared/constants/ipc'
import type { ToolOverview } from '@shared/types'
import type { ToolService } from '../services/tool/ToolService'
import { BaseIpcAdapter } from './BaseIpcAdapter'

export class ToolIpcAdapter extends BaseIpcAdapter {
  constructor(private readonly toolService: ToolService) {
    super()
  }

  /** 注册工具概览通道。 */
  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.Tool_GetOverview,
      (): ToolOverview =>
        // ToolService 会汇总工具目录、权限策略和可见性信息。
        this.toolService.getOverview()
    )
  }
}
