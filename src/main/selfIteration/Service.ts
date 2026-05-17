import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationPromoteTargetRequest,
  SelfIterationPromotionResult,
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

import type { SelfIterationDomainService } from './Domain'

/**
 * 自迭代应用服务。
 *
 * 这是 IPC 层调用的薄封装，保持 renderer 不直接依赖领域服务实现。
 */
class SelfIterationService {
  constructor(private readonly selfIterationDomainService: SelfIterationDomainService) {}

  // ─── 纯业务方法（由 SelfIterationIpc 调用） ───────────────────────────────

  public createRun(request: SelfIterationCreateRunRequest): SelfIterationRunRecord {
    return this.selfIterationDomainService.createRun(request)
  }

  /** 获取 run、事件和恢复 brief。 */
  public getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    return this.selfIterationDomainService.getSnapshot(request)
  }

  /** 追加账本事件。 */
  public appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    return this.selfIterationDomainService.appendEvent(request)
  }

  /** 更新 run 状态/阶段/当前步骤。 */
  public updateRun(request: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
    return this.selfIterationDomainService.updateRun(request)
  }

  /** 启动隔离或 source 模式运行目标。 */
  public startTarget(request: SelfIterationTargetStartRequest): Promise<SelfIterationTargetProcessState> {
    return this.selfIterationDomainService.startTarget(request)
  }

  /** 停止运行目标。 */
  public stopTarget(request: SelfIterationTargetStopRequest): SelfIterationTargetProcessState {
    return this.selfIterationDomainService.stopTarget(request)
  }

  /** 查询运行目标状态。 */
  public getTargetState(request: SelfIterationTargetRequest): SelfIterationTargetProcessState {
    return this.selfIterationDomainService.getTargetState(request)
  }

  /** 获取运行目标诊断。 */
  public diagnoseTarget(request: SelfIterationTargetRequest): SelfIterationTargetDiagnostic {
    return this.selfIterationDomainService.diagnoseTarget(request)
  }

  /** 采集目标页面 DOM/console/screenshot 快照。 */
  public inspectTarget(
    request: SelfIterationTargetInspectRequest
  ): Promise<SelfIterationTargetRuntimeSnapshot> {
    return this.selfIterationDomainService.inspectTarget(request)
  }

  /** 向目标页面的自迭代 chat bridge 发送消息。 */
  public chatWithTarget(request: SelfIterationTargetChatRequest): Promise<SelfIterationTargetChatResult> {
    return this.selfIterationDomainService.chatWithTarget(request)
  }

  /** 推广目标 worktree 分支。 */
  public promoteTarget(request: SelfIterationPromoteTargetRequest): Promise<SelfIterationPromotionResult> {
    return this.selfIterationDomainService.promoteTarget(request)
  }

  /** 确保 session 主线分支和 worktree 已初始化。 */
  public initSessionBranch(workspaceRoot: string, sessionId: string): Promise<void> {
    return this.selfIterationDomainService.initSessionBranch(workspaceRoot, sessionId)
  }

  /** 查询 session worktree 状态。 */
  public getWorktreeStatus(
    workspaceRoot: string,
    sessionId: string
  ): Promise<{ exists: boolean; merged: boolean }> {
    return this.selfIterationDomainService.getWorktreeStatus(workspaceRoot, sessionId)
  }

  /** 当前运行目标隔离 worktree 是否仍有未合入的 git 变更（相对 HEAD 或 run 分支领先）。 */
  public getTargetWorktreeHasPendingChanges(
    request: SelfIterationTargetRequest
  ): Promise<boolean> {
    return this.selfIterationDomainService.getTargetWorktreeHasPendingChanges(request)
  }

  /** 删除 session worktree 及对应本地分支。 */
  public deleteSessionWorktree(workspaceRoot: string, sessionId: string, force: boolean): Promise<void> {
    return this.selfIterationDomainService.deleteSessionWorktree(workspaceRoot, sessionId, force)
  }

  /** 应用退出时释放运行目标。 */
  public dispose(): void {
    this.selfIterationDomainService.dispose()
  }
}

export { SelfIterationService }
