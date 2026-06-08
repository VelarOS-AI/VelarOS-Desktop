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
} from '@velaros/core/types'

import type { DevWorkbenchDomainService } from './Domain'

/**
 * 开发工作台应用服务。
 *
 * 这是 IPC 层调用的薄封装，保持 renderer 不直接依赖领域服务实现。
 */
class DevWorkbenchService {
  constructor(private readonly devWorkbenchDomainService: DevWorkbenchDomainService) {}

  public createRun(request: DevWorkbenchCreateRunRequest): DevWorkbenchRunRecord {
    return this.devWorkbenchDomainService.createRun(request)
  }

  /** 获取 run、事件和恢复 brief。 */
  public getSnapshot(request: DevWorkbenchSnapshotRequest): DevWorkbenchSnapshot {
    return this.devWorkbenchDomainService.getSnapshot(request)
  }

  /** 获取 run 事件尾部。 */
  public getRunEventTail(request: DevWorkbenchRunEventTailRequest): DevWorkbenchRunEventTail {
    return this.buildRunEventTail(request, this.getSnapshot(request))
  }

  /** 安全中止 run。 */
  public abortRun(request: DevWorkbenchAbortRunRequest): DevWorkbenchAbortRunResult {
    return this.devWorkbenchDomainService.abortRun(request)
  }

  /** 追加账本事件。 */
  public appendEvent(request: DevWorkbenchAppendEventRequest): DevWorkbenchEventRecord {
    return this.devWorkbenchDomainService.appendEvent(request)
  }

  /** 更新 run 状态/阶段/当前步骤。 */
  public updateRun(request: DevWorkbenchUpdateRunRequest): DevWorkbenchRunRecord {
    return this.devWorkbenchDomainService.updateRun(request)
  }

  /** 确保 session 主线分支和 worktree 已初始化。 */
  public initSessionBranch(workspaceRoot: string, sessionId: string): Promise<void> {
    return this.devWorkbenchDomainService.initSessionBranch(workspaceRoot, sessionId)
  }

  /** 查询 session worktree 状态。 */
  public getWorktreeStatus(
    workspaceRoot: string,
    sessionId: string
  ): Promise<{ exists: boolean; merged: boolean }> {
    return this.devWorkbenchDomainService.getWorktreeStatus(workspaceRoot, sessionId)
  }

  /** 删除 session worktree 及对应本地分支。 */
  public deleteSessionWorktree(
    workspaceRoot: string,
    sessionId: string,
    force: boolean
  ): Promise<void> {
    return this.devWorkbenchDomainService.deleteSessionWorktree(workspaceRoot, sessionId, force)
  }

  /** 释放开发工作台服务占用的资源。 */
  public dispose(): void {}

  private buildRunEventTail(
    request: DevWorkbenchRunEventTailRequest,
    snapshot: DevWorkbenchSnapshot
  ): DevWorkbenchRunEventTail {
    const afterEventCreatedAt = request.afterEventCreatedAt
    const events = isNumber(afterEventCreatedAt)
      ? snapshot.events.filter((event) => event.createdAt > afterEventCreatedAt)
      : snapshot.events
    const latestEventCreatedAt = snapshot.events.reduce<Nullable<number>>(
      (latest, event) => (isNull(latest) || event.createdAt > latest ? event.createdAt : latest),
      null
    )
    const nextPollRequest: DevWorkbenchRunEventTailRequest = {
      ...request,
      afterEventCreatedAt: toOptional(latestEventCreatedAt ?? afterEventCreatedAt),
    }

    return {
      schemaVersion: 1,
      kind: 'velaros.devWorkbenchRunEventTail',
      generatedAt: new Date().toISOString(),
      request,
      activeRun: snapshot.activeRun,
      recentRuns: snapshot.recentRuns,
      events,
      eventCount: events.length,
      latestEventCreatedAt,
      resumeBrief: snapshot.resumeBrief,
      nextPollRequest,
    }
  }
}

export { DevWorkbenchService }
