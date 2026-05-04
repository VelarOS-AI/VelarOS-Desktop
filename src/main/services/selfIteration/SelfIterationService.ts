import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationPromotionResult,
  SelfIterationPromoteTargetRequest,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRequest,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'
import type { SelfIterationDomainService } from '../../domain/selfIteration'

class SelfIterationService {
  constructor(private readonly selfIterationDomainService: SelfIterationDomainService) {}

  /** @deprecated 请使用 SelfIterationIpcAdapter.register()，本方法仅保留向后兼容 */
  registerHandlers(): void {
    // no-op：IPC 注册已迁移到 SelfIterationIpcAdapter
  }

  // ─── 纯业务方法（由 SelfIterationIpcAdapter 调用） ──────────────────────────

  createRun(request: SelfIterationCreateRunRequest): SelfIterationRunRecord {
    return this.selfIterationDomainService.createRun(request)
  }

  getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    return this.selfIterationDomainService.getSnapshot(request)
  }

  appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    return this.selfIterationDomainService.appendEvent(request)
  }

  updateRun(request: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
    return this.selfIterationDomainService.updateRun(request)
  }

  startTarget(request: SelfIterationTargetStartRequest): Promise<SelfIterationTargetProcessState> {
    return this.selfIterationDomainService.startTarget(request)
  }

  stopTarget(request: SelfIterationTargetStopRequest): SelfIterationTargetProcessState {
    return this.selfIterationDomainService.stopTarget(request)
  }

  getTargetState(workspaceRoot: string): SelfIterationTargetProcessState {
    return this.selfIterationDomainService.getTargetState(workspaceRoot)
  }

  diagnoseTarget(request: SelfIterationTargetRequest): SelfIterationTargetDiagnostic {
    return this.selfIterationDomainService.diagnoseTarget(request)
  }

  inspectTarget(request: SelfIterationTargetInspectRequest): Promise<SelfIterationTargetRuntimeSnapshot> {
    return this.selfIterationDomainService.inspectTarget(request)
  }

  chatWithTarget(request: SelfIterationTargetChatRequest): Promise<SelfIterationTargetChatResult> {
    return this.selfIterationDomainService.chatWithTarget(request)
  }

  promoteTarget(request: SelfIterationPromoteTargetRequest): Promise<SelfIterationPromotionResult> {
    return this.selfIterationDomainService.promoteTarget(request)
  }

  dispose(): void {
    this.selfIterationDomainService.dispose()
  }
}

export { SelfIterationService }
