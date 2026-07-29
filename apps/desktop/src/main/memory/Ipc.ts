import type {
  MemoryDreamRunResult as MemoryTreeDreamRunSummary,
  MemoryTreeDiagnostics as MemoryTreeDiagnosticsSnapshot,
} from '@velaros-ai/memory'
import type { MemoryService } from '@velaros-ai/memory/adapter-kernel'

import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'

/** 设置页对记忆树内核的最小治理入口；不重新暴露旧 Memory CRUD/UI 协议。 */
class MemoryIpc extends IpcEndpoint {
  constructor(private readonly memoryService: MemoryService) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.MemoryTree_GetDiagnostics,
      (): MemoryTreeDiagnosticsSnapshot => this.memoryService.getDiagnostics()
    )
    this.handleResult(
      IpcChannel.MemoryTree_RunDreamNow,
      (): MemoryTreeDreamRunSummary => this.memoryService.runDreamNow()
    )
  }
}

export { MemoryIpc }
