import type {
  MemoryDreamRunResult as MemoryTreeDreamRunSummary,
  MemoryTreeDiagnostics as MemoryTreeDiagnosticsSnapshot,
} from '@velaros-ai/memory'
import type { MemoryService } from '@velaros-ai/memory/adapter-kernel'
import type { MemoryBackendDescriptor, MemoryBackendStats } from '@velaros-ai/memory/backend'

import type {
  MemoryDerivedIndexRebuildSummary,
  MemoryDerivedIndexView,
  MemoryStoreBackendView,
  MemoryStoreOverview,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import type { DesktopMemoryStoreAssembly } from '../bootstrap/composition/memory'
import { IpcEndpoint } from '../ipc/Base'

/** 设置页对记忆树内核的最小治理入口；不重新暴露旧 Memory CRUD/UI 协议。 */
class MemoryIpc extends IpcEndpoint {
  constructor(
    private readonly memoryService: MemoryService,
    private readonly memoryStore: DesktopMemoryStoreAssembly
  ) {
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
    this.handleResult(
      IpcChannel.MemoryStore_GetOverview,
      async (): Promise<MemoryStoreOverview> => this.readStoreOverview()
    )
    // **只报状态不偷跑**：`hasStaleDerivedIndex` 从不触发重建，重建只由用户按这个按钮发生
    // ——否则一次召回就可能把用户拖去跑一轮全量嵌入。
    this.handleResult(
      IpcChannel.MemoryStore_RebuildDerivedIndexes,
      async (): Promise<readonly MemoryDerivedIndexRebuildSummary[]> =>
        this.memoryStore.store.rebuildDerivedIndexes()
    )
  }

  private async readStoreOverview(): Promise<MemoryStoreOverview> {
    const { store, registered, canRebuildDerivedIndexes } = this.memoryStore
    const stats = await store.inspect()
    return {
      active: toBackendView(store.descriptor),
      registered: registered.map(toBackendView),
      derived: store.derivedDescriptors.map((descriptor) =>
        toDerivedView(descriptor, stats.details)
      ),
      hasStaleDerivedIndex: store.hasStaleDerivedIndex(),
      canRebuildDerivedIndexes,
      itemCount: stats.itemCount,
      pendingCount: stats.pendingCount,
    }
  }
}

function toBackendView(descriptor: MemoryBackendDescriptor): MemoryStoreBackendView {
  return {
    id: descriptor.id,
    role: descriptor.role,
    displayName: descriptor.displayName,
    verbs: [...descriptor.verbs],
  }
}

/**
 * 派生索引的运行读数只有一个来源：叠加体 `inspect()` 投出来的 `derived:<id>` /
 * `derived:<id>:stale` 两格（包侧写死的键）。
 *
 * 不第二次去问派生后端：那会让设置页看到的数与权威读数来自两次不同的采样，
 * 而「索引里有多少条」正是最容易因为采样时刻不同而对不上的数。
 */
function toDerivedView(
  descriptor: MemoryBackendDescriptor,
  details: MemoryBackendStats['details']
): MemoryDerivedIndexView {
  const count = details?.[`derived:${descriptor.id}`]
  return {
    id: descriptor.id,
    displayName: descriptor.displayName,
    // 包侧用 -1 表示「这一格读数失败」；对外如实说成「读不到」，不冒充成 0 条。
    itemCount: typeof count === 'number' && count >= 0 ? count : null,
    stale: details?.[`derived:${descriptor.id}:stale`] === 'yes',
  }
}

export { MemoryIpc }
