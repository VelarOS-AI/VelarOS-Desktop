/**
 * ToolIpc — Tool 相关 IPC 注册适配器
 */
import type { ToolOverview } from '@velaros-ai/core/types'

import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'

import type { ToolService } from './Service'

class ToolIpc extends IpcEndpoint {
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

export { ToolIpc, ToolIpc as ToolIpcAdapter }
