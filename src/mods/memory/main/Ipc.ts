import type { DesktopMemoryStoreAssembly } from '@main/bootstrap/composition/memory'
import { typedIpc } from '@main/ipc/TypedIpc'
import type { ConfigService } from '@main/config/Service'
import { IpcEndpoint } from '@main/ipc/Base'
import type {
  MemoryDreamRunResult as MemoryTreeDreamRunSummary,
  MemoryTreeDiagnostics as MemoryTreeDiagnosticsSnapshot,
} from '@velaros-ai/memory'
import type { MemoryService } from '@velaros-ai/memory/adapter-kernel'
import type { MemoryBackendDescriptor, MemoryBackendStats } from '@velaros-ai/memory/backend'
import { supportsMemoryBackendVerb } from '@velaros-ai/memory/backend'

import { userFacingError } from '@shared/errors/UserFacingError'

import type {
  MemoryDerivedIndexRebuildSummary,
  MemoryDerivedIndexView,
  MemorySessionExclusionSummary,
  MemoryStoreBackendView,
  MemoryStoreOverview,
  SessionMemoryCaptureState,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import type { SessionMemoryCaptureStore } from './storage/SessionMemoryCaptureStore'
import { requireMemoryBackendVerb } from './BackendVerbs'

/**
 * 设置页与会话菜单对记忆的最小治理入口；不重新暴露旧 Memory CRUD/UI 协议。
 *
 * **读数只有一个源**：条数/待整理/版本一律来自当前后端的 `inspect()`（窄端口），不是记忆树
 * 诊断。树诊断仍有一条通道，但那是**树档专属读数**（概念/经历/关系/树节点），界面只在树档
 * 真的在跑时才读它——否则新装机的用户会看到「Evidence 0 条」紧挨着「记忆 37 条」。
 */
class MemoryIpc extends IpcEndpoint {
  constructor(
    private readonly memoryService: Nullable<MemoryService>,
    private readonly memoryStore: DesktopMemoryStoreAssembly,
    private readonly sessionCaptureStore: SessionMemoryCaptureStore,
    private readonly configService: ConfigService
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Memory_GetTreeDiagnostics, (): MemoryTreeDiagnosticsSnapshot =>
      this.requireTreeService().getDiagnostics()
    )
    this.handleResult(IpcChannel.Memory_ConsolidateNow, (): MemoryTreeDreamRunSummary =>
      this.requireTreeService().runDreamNow()
    )
    this.handleResult(IpcChannel.Memory_GetStoreOverview, async (): Promise<MemoryStoreOverview> =>
      this.readStoreOverview()
    )
    // **只报状态不偷跑**：`hasStaleDerivedIndex` 从不触发重建，重建只由用户按这个按钮发生
    // ——否则一次召回就可能把用户拖去跑一轮全量嵌入。
    this.handleResult(
      IpcChannel.Memory_RebuildDerivedIndexes,
      async (): Promise<readonly MemoryDerivedIndexRebuildSummary[]> =>
        this.memoryStore.store.rebuildDerivedIndexes()
    )
    this.handleResult(
      IpcChannel.Memory_ExcludeSession,
      async (_event, sessionId: string): Promise<MemorySessionExclusionSummary> =>
        this.excludeSession(sessionId)
    )
    this.handleResult(
      IpcChannel.Memory_GetSessionCapture,
      (_event, sessionId: string): SessionMemoryCaptureState => this.readSessionCapture(sessionId)
    )
    this.handleResult(
      IpcChannel.Memory_SetSessionCapture,
      (
        _event,
        sessionId: string,
        override: Nullable<boolean>,
        kind: 'capture' | 'recall' = 'capture'
      ): SessionMemoryCaptureState => {
        if (kind !== 'capture' && kind !== 'recall')
          throw userFacingError('VALIDATION', '记忆偏好类型无效。', {
            key: 'errors.taskLifecycle.memoryPreferenceInvalid',
          })
        this.sessionCaptureStore.writePreference(sessionId, kind, override)
        typedIpc.renderer.broadcast(IpcChannel.Chat_TurnContextChanged, { sessionId })
        return this.readSessionCapture(sessionId)
      }
    )
  }

  private requireTreeService(): MemoryService {
    if (!this.memoryService) {
      throw userFacingError('UNAVAILABLE', '当前宿主未挂载记忆树治理服务。', {
        key: 'errors.memory.treeGovernanceUnavailable',
      })
    }
    return this.memoryService
  }

  /**
   * 会话开关的读数是**两个事实的合取**，不是一个布尔：全局采集开关 × 本会话的显式覆盖。
   * 界面要同时拿到两格才画得出「跟随全局」与「本会话已关掉」的区别——只回一个 enabled，
   * 用户关掉全局采集后会看到每条会话都显示「已关」，分不清是谁关的。
   */
  private readSessionCapture(sessionId: string): SessionMemoryCaptureState {
    const globalEnabled = this.configService.systemConfig.memory.capture.chat
    const override = this.sessionCaptureStore.read(sessionId)
    const globalRecallEnabled = this.configService.systemConfig.memory.enabled
    const recallOverride = this.sessionCaptureStore.readPreferences(sessionId).recall ?? null
    return {
      recallEnabled: globalRecallEnabled && this.sessionCaptureStore.isRecallAllowed(sessionId),
      globalRecallEnabled,
      recallOverride,
      enabled: globalEnabled && (override ?? true),
      globalEnabled,
      override,
    }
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
      version: stats.version,
    }
  }

  /**
   * 「不要记住这段对话」：把整段会话产出的记忆撤出召回。
   *
   * 后端没有 `govern` 时**不抛错**，回 `supported: false`——界面据此把入口藏掉，这是设计内的
   * 缺席（文件后端没有可用性状态机），不是一次失败。真去调了才发现不支持的路径也要留着：
   * 界面状态可能比装配旧。
   */
  private async excludeSession(sessionId: string): Promise<MemorySessionExclusionSummary> {
    const store = this.memoryStore.store
    if (!supportsMemoryBackendVerb(store, 'govern')) return { supported: false, excludedCount: 0 }
    const govern = requireMemoryBackendVerb(
      store,
      'govern',
      (backend) => backend.governSourceEligibility
    )
    const result = await govern(sessionId, 'excluded')
    return { supported: true, excludedCount: result.affectedEvidenceIds.length }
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
