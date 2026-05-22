import { resolve } from 'node:path'

import { AppError } from '@shared/error'
import type {
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'

import { env } from '../env/schema'

import type { SelfIterationRunStore } from './RunStore'
import type { TargetWorkspaceStore } from './TargetWorkspace'

/**
 * 自迭代领域服务。
 *
 * 负责自迭代 run/event 账本和 session worktree 生命周期。
 * 所有入口都会先校验自迭代能力只在 development 模式启用；具体 workspace root 由调用方传入。
 */
class SelfIterationDomainService {
  constructor(
    private readonly store: SelfIterationRunStore,
    private readonly targetWorkspaceStore: TargetWorkspaceStore
  ) {}

  /** 创建一次自迭代 run，并记录 created 事件。 */
  public createRun(input: SelfIterationCreateRunRequest): SelfIterationRunRecord {
    this.assertDevelopmentMode()
    const run = this.store.createRun({
      ...input,
      objective: input.objective.trim() || 'Self-iteration pass',
    })
    this.store.appendEvent({
      runId: run.id,
      kind: 'created',
      title: 'Run created',
      summary: run.objective,
      payload: {
        sessionId: run.sessionId,
        workspaceRoot: run.workspaceRoot,
      },
    })
    return this.store.getRun(run.id) ?? run
  }

  /** 获取当前会话/工作区的自迭代快照。 */
  public getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    this.assertDevelopmentMode()
    return this.store.getSnapshot(request)
  }

  /** 追加自迭代事件。 */
  public appendEvent(input: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    const run = this.requireRun(input.runId)
    this.assertDevelopmentMode()
    return this.store.appendEvent(input)
  }

  /** 更新 run 状态，并记录状态事件。 */
  public updateRun(input: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
    const run = this.requireRun(input.runId)
    this.assertDevelopmentMode()
    const updated = this.store.updateRun(input)
    this.store.appendEvent({
      runId: updated.id,
      kind: 'status',
      title: 'Run updated',
      summary: `${updated.status} / ${updated.phase}`,
      payload: {
        status: updated.status,
        phase: updated.phase,
        currentStep: updated.currentStep,
      },
    })
    return updated
  }

  /** 外部控制面安全中止 run。 */
  public abortRun(input: SelfIterationAbortRunRequest): SelfIterationAbortRunResult {
    const run = this.requireRun(input.runId)
    this.assertDevelopmentMode()
    if (resolve(input.workspaceRoot) !== resolve(run.workspaceRoot)) {
      throw new AppError('VALIDATION', 'Abort request workspace does not match the run workspace.')
    }

    const trimmedReason = isString(input.reason) ? input.reason.trim() : (input.reason ?? '')
    const reason = trimmedReason || 'Run aborted by external control request.'
    const rawRequestedBy = isString(input.requestedBy)
      ? input.requestedBy.trim()
      : input.requestedBy
    const requestedBy =
      isString(rawRequestedBy) && rawRequestedBy.length === 0 ? null : toNullable(rawRequestedBy)

    if (this.isTerminalRunStatus(run.status)) {
      return {
        schemaVersion: 1,
        kind: 'velaros.selfIterationRunAbortResult',
        generatedAt: new Date().toISOString(),
        aborted: false,
        run,
        event: null,
        nextActions: [
          'Run was already terminal; use selfIteration.getSelfIterationRunEventTail to inspect its final events.',
        ],
      }
    }

    const updated = this.store.updateRun({
      runId: run.id,
      status: 'aborted',
      phase: 'paused',
      currentStep: reason,
      continuationBrief: `Aborted: ${reason}`,
    })
    const event = this.store.appendEvent({
      runId: run.id,
      kind: 'abort',
      title: 'Run aborted',
      summary: reason,
      payload: {
        action: 'abort-run',
        requestedBy,
        delivery: 'ledger-only',
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationRunAbortResult',
      generatedAt: new Date().toISOString(),
      aborted: true,
      run: updated,
      event,
      nextActions: [
        'Poll selfIteration.getSelfIterationRunEventTail with the returned run id to observe any remaining events.',
      ],
    }
  }

  /**
   * 确保 session 主线分支和 worktree 已初始化。
   * 由用户发第一条消息时在后台异步调用，不阻塞响应。
   */
  public async initSessionBranch(workspaceRoot: string, sessionId: string): Promise<void> {
    this.assertDevelopmentMode()
    await this.targetWorkspaceStore.ensureSessionBranch(workspaceRoot, sessionId)
  }

  /** 查询 session worktree 的存在状态及是否已合并到项目主分支。删除前由前端调用。 */
  public async getWorktreeStatus(
    workspaceRoot: string,
    sessionId: string
  ): Promise<{ exists: boolean; merged: boolean }> {
    this.assertDevelopmentMode()
    return this.targetWorkspaceStore.getSessionWorktreeStatus(workspaceRoot, sessionId)
  }

  /** 删除 session worktree 及对应本地分支。force=true 时强制跳过未合并检查。 */
  public async deleteSessionWorktree(
    workspaceRoot: string,
    sessionId: string,
    force: boolean
  ): Promise<void> {
    this.assertDevelopmentMode()
    await this.targetWorkspaceStore.deleteSessionWorktree(workspaceRoot, sessionId, force)
  }

  private isTerminalRunStatus(status: SelfIterationRunRecord['status']): boolean {
    return status === 'aborted' || status === 'completed' || status === 'failed'
  }

  /** 读取 run，不存在则抛 NOT_FOUND。 */
  private requireRun(runId: string): SelfIterationRunRecord {
    const run = this.store.getRun(runId)
    if (!run) {
      throw new AppError('NOT_FOUND', `Self-iteration run not found: ${runId}`)
    }

    return run
  }

  /** 限制自迭代只在开发模式启用；不再把任务锁定到 VelarOS 自身 cwd。 */
  private assertDevelopmentMode(): void {
    if (env.NODE_ENV !== 'development') {
      throw new AppError('PERMISSION', 'Self-iteration is only available in development mode.')
    }
  }
}

export { SelfIterationDomainService }
